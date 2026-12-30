/**
 * Generating several units' schedules for the same dates, and the one lock
 * every generation goes through.
 *
 * The lock: one generation at a time in the whole process. A job reads the
 * other units' schedules as outside assignments when it builds its context and
 * then clears and rewrites its own schedule; if a second job built its context
 * between the first job's clear and write, both would generate blind to each
 * other. `runGenerationJob` (runner.ts) runs inside `withGenerationLock`, so
 * this holds for single-schedule jobs and group members alike, and it is what
 * makes it safe for a job to yield to the event loop between phases.
 *
 * The group: `groupForSchedule` finds one draft schedule per unit among those
 * with exactly the same dates as one schedule, tightest unit first (a unit's
 * other drafts with those dates are left alone); `runGenerationGroup` runs
 * the per-schedule job for each in that order. The tightness is computed once,
 * up front, from staff and grids only; each member's context is built by its
 * own job, after the members before it were written.
 */
import { performance } from "node:perf_hooks";
import { GENERATION_FAILED } from "@/lib/plain-error";
import { db } from "@/db";
import {
  schedule,
  shiftDefinition,
  censusBand,
  staff,
  staffPreferences,
  unit,
  generationJob,
} from "@/db/schema";
import { and, desc, eq, sql } from "drizzle-orm";
import { loadStaffingInputs, needForShiftRow } from "@/lib/staffing/load";
import {
  isQualifiedForUnit,
  resolveQualificationUnits,
} from "@/lib/staffing/unit-qualification";
import {
  markJobQueued,
  unmarkJobQueued,
} from "@/lib/schedules/generation-status";
import { clearDrafts } from "@/lib/schedules/clear-drafts";
import { failureWords } from "@/lib/schedules/failure-words";
import { weeklyContractHours } from "./contract";
import { mulberry32 } from "./local-search";
import { reasonNotToRun, runGenerationJob } from "./runner";

// ─── Process-wide generation lock ─────────────────────────────────────────────

/**
 * Shown on a job's status while it waits for another generation to finish.
 */
export const WAITING_PHASE = "Waiting for another generation to finish";

interface LockState {
  /** Settles when the job that holds the lock (the last in the queue) is done. */
  tail: Promise<void>;
  /** Jobs holding or waiting for the lock. */
  holders: number;
}

// The state lives on globalThis so it is one per process even when the bundler
// gives several routes their own copy of this module.
const LOCK_KEY = Symbol.for("cah-scheduler.generation-lock");

function lockState(): LockState {
  const g = globalThis as unknown as Record<symbol, LockState | undefined>;
  return (g[LOCK_KEY] ??= { tail: Promise.resolve(), holders: 0 });
}

/**
 * Runs `fn` when every generation that asked before it has finished, and holds
 * the lock until `fn` settles (also when it throws). `onWait` is called, before
 * waiting, when another generation holds the lock.
 */
export async function withGenerationLock<T>(
  fn: () => Promise<T>,
  onWait?: () => void,
): Promise<T> {
  const state = lockState();
  const mustWait = state.holders > 0;
  state.holders++;
  const previous = state.tail;
  let release!: () => void;
  state.tail = new Promise<void>((resolve) => {
    release = resolve;
  });
  try {
    // onWait only reports; if it throws, this job must still wait for the
    // holder before it: releasing early would let the next job overlap it.
    if (mustWait) {
      try {
        onWait?.();
      } catch (err) {
        console.error("[generation lock] onWait failed", err);
      }
    }
    await previous;
    return await fn();
  } finally {
    state.holders--;
    release();
  }
}

/** How long the server is left to itself at least, and at most while it is busy. */
const QUIET_MS = 20;
const MOST_MS = 500;

/**
 * Lets the server answer what is waiting (status polls, a page that is loaded
 * again); used before every job, before every build and between its steps. An
 * answer takes several turns of the event loop, each step of it queued by the
 * one before, so a single turn (`setImmediate`) answers nobody: this waits
 * `atLeast` ms on a timer, and goes on while the server is still busy
 * answering, for half a second at most (docs/KNOWN-TRAPS.md).
 */
export async function yieldToEventLoop(atLeast = QUIET_MS): Promise<void> {
  const until = performance.now() + MOST_MS;
  for (let wait = atLeast; ; wait = QUIET_MS) {
    const before = performance.eventLoopUtilization();
    await new Promise((resolve) => setTimeout(resolve, wait));
    const { utilization } = performance.eventLoopUtilization(before);
    if (utilization < 0.2 || performance.now() >= until) return;
  }
}

// ─── Test seam ────────────────────────────────────────────────────────────────

/** What a test can observe or inject; a no-op unless set. */
export interface GroupTestHooks {
  /** Called inside the lock when a job starts and again when it ends. */
  onPhase?: (event: {
    phase: "start" | "end";
    jobId: string;
    scheduleId: string;
  }) => void;
  /** Schedules whose job throws as soon as it starts (reported as failed). */
  failFor?: string[];
  /** Schedules whose job row cannot be created (the insert throws). */
  failJobInsertFor?: string[];
  /** Schedules whose run is followed by a bookkeeping step that throws. */
  failBookkeepingFor?: string[];
  /** The run goes no further after this schedule, as when the server stops there. */
  stopAfter?: { scheduleId: string; reached: () => void };
}

let testHooks: GroupTestHooks = {};

export function __setGroupTestHooks(hooks: GroupTestHooks): void {
  testHooks = hooks;
}

/** Called by the runner inside the lock; throws for a schedule a test marked. */
export function jobStarted(jobId: string, scheduleId: string): void {
  testHooks.onPhase?.({ phase: "start", jobId, scheduleId });
  if (testHooks.failFor?.includes(scheduleId))
    throw new Error(`Injected test failure for schedule ${scheduleId}`);
}

/** Called by the runner inside the lock, last. */
export function jobEnded(jobId: string, scheduleId: string): void {
  testHooks.onPhase?.({ phase: "end", jobId, scheduleId });
}

// ─── Tightness ────────────────────────────────────────────────────────────────

export interface TightnessInput {
  /** The unit's grid: each active shift (daily), its hours and its need at normal census. */
  grid: { hours: number; needTotal: number }[];
  /** Weekly contract hours of each active regular nurse qualified for the unit. */
  staffWeeklyHours: number[];
}

export interface Tightness {
  /** Weekly hours the grid needs: sum of need × hours × 7 over its shifts. */
  needHours: number;
  /** Weekly contract hours of the qualified regular staff. */
  capacityHours: number;
  /** needHours ÷ capacityHours; infinite when there is need and no capacity. */
  tightness: number;
}

/** The arithmetic of a unit's tightness, on plain data. */
export function computeTightness(input: TightnessInput): Tightness {
  const needHours = input.grid.reduce(
    (sum, s) => sum + s.needTotal * s.hours * 7,
    0,
  );
  const capacityHours = input.staffWeeklyHours.reduce((a, b) => a + b, 0);
  const tightness =
    capacityHours > 0
      ? needHours / capacityHours
      : needHours > 0
        ? Number.POSITIVE_INFINITY
        : 0;
  return { needHours, capacityHours, tightness };
}

/** Tightest first; ties by unit name, then schedule id. */
export function orderTightestFirst<
  T extends { scheduleId: string; unit: string; tightness: number },
>(members: T[]): T[] {
  return [...members].sort((a, b) => {
    if (a.tightness !== b.tightness) return b.tightness - a.tightness;
    return (
      a.unit.localeCompare(b.unit) || a.scheduleId.localeCompare(b.scheduleId)
    );
  });
}

/** Reads a unit's grid and qualified staff from the db. */
export function loadUnitTightness(unitName: string): Tightness {
  const inputs = loadStaffingInputs();
  const greenBand = db
    .select()
    .from(censusBand)
    .where(
      and(
        eq(censusBand.unit, unitName),
        eq(censusBand.color, "green"),
        eq(censusBand.isActive, true),
      ),
    )
    .get();
  // The grid a new schedule is built with: every active definition, once a
  // day, seeded with the unit's green band. On-call does not count toward
  // staffing, so it is left out of the need.
  const grid = db
    .select()
    .from(shiftDefinition)
    .where(
      and(
        eq(shiftDefinition.unit, unitName),
        eq(shiftDefinition.isActive, true),
      ),
    )
    .all()
    .filter((d) => d.countsTowardStaffing && d.shiftType !== "on_call")
    .map((d) => ({
      hours: d.durationHours,
      needTotal: needForShiftRow(
        {
          shiftType: d.shiftType,
          unit: unitName,
          requiredStaffCount: null,
          defRequiredStaffCount: d.requiredStaffCount,
          acuityExtraStaff: null,
          censusBandId: greenBand?.id ?? null,
          acuityLevel: "green",
          actualCensus: null,
          requiresChargeNurse: null,
          defRequiresChargeNurse: d.requiresChargeNurse,
        },
        inputs,
      ).total,
    }));

  const unitNames = db
    .select({ name: unit.name })
    .from(unit)
    .all()
    .map((u) => u.name);
  const prefs = new Map(
    db
      .select()
      .from(staffPreferences)
      .all()
      .map((p) => [p.staffId, p]),
  );
  const staffWeeklyHours = db
    .select()
    .from(staff)
    .where(eq(staff.isActive, true))
    .all()
    .filter((s) =>
      isQualifiedForUnit(resolveQualificationUnits(s, unitNames), unitName),
    )
    .map((s) =>
      weeklyContractHours({
        employmentType: s.employmentType,
        fte: s.fte,
        preferences: prefs.has(s.id)
          ? { maxHoursPerWeek: prefs.get(s.id)!.maxHoursPerWeek ?? 40 }
          : null,
      }),
    );

  return computeTightness({ grid, staffWeeklyHours });
}

// ─── The group ────────────────────────────────────────────────────────────────

export interface GroupMemberRow {
  scheduleId: string;
  name: string;
  unit: string;
  tightness: number;
}

/** A draft of the same dates that is not generated by the run for all units. */
export interface LeftAloneDraft {
  scheduleId: string;
  name: string;
  unit: string;
}

/**
 * The draft schedules with exactly the same start and end date as `scheduleId`,
 * split into the members of a run for all units and the drafts left alone.
 * One member per unit: `scheduleId` itself for its own unit, and for every
 * other unit its most recently created draft with those dates. A unit's other
 * drafts are `leftAlone`. Members are tightest unit first. Published and
 * archived schedules are never members; when `scheduleId` is not a draft (or
 * does not exist) both lists are empty.
 */
export function groupDetailForSchedule(scheduleId: string): {
  members: GroupMemberRow[];
  leftAlone: LeftAloneDraft[];
} {
  const start = db
    .select()
    .from(schedule)
    .where(eq(schedule.id, scheduleId))
    .get();
  if (!start || start.status !== "draft") return { members: [], leftAlone: [] };

  // Newest first; the rowid breaks a tie within the same second.
  const drafts = db
    .select()
    .from(schedule)
    .where(
      and(
        eq(schedule.status, "draft"),
        eq(schedule.startDate, start.startDate),
        eq(schedule.endDate, start.endDate),
      ),
    )
    .orderBy(desc(schedule.createdAt), desc(sql`rowid`))
    .all();

  const chosen = new Map<string, (typeof drafts)[number]>();
  chosen.set(start.unit, start);
  for (const d of drafts) if (!chosen.has(d.unit)) chosen.set(d.unit, d);
  const chosenIds = new Set([...chosen.values()].map((d) => d.id));

  const members = orderTightestFirst(
    [...chosen.values()].map((m) => ({
      scheduleId: m.id,
      name: m.name,
      unit: m.unit,
      tightness: loadUnitTightness(m.unit).tightness,
    })),
  );
  const leftAlone = drafts
    .filter((d) => !chosenIds.has(d.id))
    .map((d) => ({ scheduleId: d.id, name: d.name, unit: d.unit }))
    .sort((a, b) => a.unit.localeCompare(b.unit));
  return { members, leftAlone };
}

/** The members of the run for all units that starts from `scheduleId` (see groupDetailForSchedule). */
export function groupForSchedule(scheduleId: string): GroupMemberRow[] {
  return groupDetailForSchedule(scheduleId).members;
}

/**
 * What the result list says about a unit whose latest job completed, other
 * than the one that completed last: its other variants were made before the
 * later units were generated. The group GET (`generate/group/route.ts`) works
 * out which units get it; nothing in the run itself does.
 */
export const EARLIER_UNIT_NOTE =
  "Its other options were made before the later units were generated; applying one re-checks it against them.";

/** Written on a member's job when the run for all units stopped before its turn. */
export const RUN_STOPPED_TEXT =
  "Not generated: the run for all units stopped before this unit's turn.";

export interface GroupOutcome {
  scheduleId: string;
  status: "completed" | "failed";
  error?: string;
}

/**
 * Creates one pending job row for each schedule of a group, all in one
 * transaction (either every row exists or none does), and only then records
 * them as queued: a failure while creating leaves nothing behind to lock a
 * schedule.
 */
export function createGroupJobs(
  scheduleIds: string[],
  phase: string = WAITING_PHASE,
): { scheduleId: string; jobId: string }[] {
  const created = db.transaction(() =>
    scheduleIds.map((scheduleId) => {
      if (testHooks.failJobInsertFor?.includes(scheduleId))
        throw new Error(
          `Injected test failure creating the job for ${scheduleId}`,
        );
      const job = db
        .insert(generationJob)
        .values({
          scheduleId,
          status: "pending",
          progress: 0,
          currentPhase: phase,
        })
        .returning()
        .get();
      return { scheduleId, jobId: job.id };
    }),
  );
  for (const m of created) markJobQueued(m.jobId);
  return created;
}

/**
 * Cleans up after a run for all units that is over or never started: every
 * member's queued mark is cleared and any job row still pending is marked
 * failed, so no schedule stays locked. Each member is handled on its own; one
 * failure does not stop the others.
 */
export function abandonGroupJobs(members: { jobId: string }[]): void {
  for (const { jobId } of members) {
    try {
      unmarkJobQueued(jobId);
      const text = failureWords(jobId, RUN_STOPPED_TEXT);
      db.update(generationJob)
        .set({
          status: "failed",
          error: text,
          currentPhase: text,
          completedAt: new Date().toISOString(),
        })
        .where(
          and(eq(generationJob.id, jobId), eq(generationJob.status, "pending")),
        )
        .run();
    } catch (err) {
      console.error("[generation group] cleanup failed for job", jobId, err);
    }
  }
}

/** A member's outcome from its job row. */
function outcomeFromJob(
  scheduleId: string,
  jobId: string,
): Omit<GroupOutcome, "note"> {
  const job = db
    .select()
    .from(generationJob)
    .where(eq(generationJob.id, jobId))
    .get();
  return job?.status === "completed"
    ? { scheduleId, status: "completed" }
    : {
        scheduleId,
        status: "failed",
        error: job?.error ?? "Generation did not complete",
      };
}

/**
 * Runs the per-schedule generation job for each member in order. A member that
 * fails does not stop the rest, and neither does an unexpected throw in the
 * bookkeeping around it. Every job goes through the generation lock, and its
 * context is built when its turn comes, after the members before it were
 * written. Before the first one, the old drafts of all of them are cleared
 * (`clearDrafts`, 1.40.1): no unit is built around a draft that is about to go,
 * so pressing again gives the same, and none is built as if a draft were gone
 * that stays when its unit fails or the server stops. When they cannot be
 * cleared nothing runs and nothing was changed. `opts.seed` (tests) gives each
 * member its own seed derived from it. However the run ends, no member is left
 * marked as queued or pending.
 */
export async function runGenerationGroup(
  members: { scheduleId: string; jobId: string }[],
  opts?: { seed?: number },
): Promise<GroupOutcome[]> {
  const seeds = mulberry32(opts?.seed ?? 0);
  const outcomes: GroupOutcome[] = [];
  try {
    await withGenerationLock(async () =>
      clearDrafts(
        members.filter((m) => reasonNotToRun(m.jobId, m.scheduleId) === null),
      ),
    );
    for (const { scheduleId, jobId } of members) {
      const seed =
        opts?.seed === undefined ? undefined : Math.floor(seeds() * 0x7fffffff);
      let outcome: Omit<GroupOutcome, "note">;
      try {
        try {
          await runGenerationJob(jobId, scheduleId, { seed });
        } catch (err) {
          // runGenerationJob records its own failures; this is for anything else.
          console.error("[generate all] job failed", err);
          db.update(generationJob)
            .set({
              status: "failed",
              error: failureWords(jobId, GENERATION_FAILED),
              completedAt: new Date().toISOString(),
            })
            .where(eq(generationJob.id, jobId))
            .run();
        }
        if (testHooks.failBookkeepingFor?.includes(scheduleId))
          throw new Error(
            `Injected test failure in the bookkeeping for ${scheduleId}`,
          );
        outcome = outcomeFromJob(scheduleId, jobId);
      } catch (err) {
        // The member's own bookkeeping failed: say what the job row says if it
        // can be read, else that this step failed; go on with the next member.
        console.error("[generate all] bookkeeping failed", err);
        try {
          outcome = outcomeFromJob(scheduleId, jobId);
        } catch {
          outcome = {
            scheduleId,
            status: "failed",
            error: "The result of this unit could not be read.",
          };
        }
      }
      outcomes.push(outcome);
      // For a test, the server stops here: nothing after this line runs.
      if (testHooks.stopAfter?.scheduleId === scheduleId) {
        testHooks.stopAfter.reached();
        await new Promise(() => {});
      }
    }
  } finally {
    abandonGroupJobs(members);
  }
  return outcomes;
}
