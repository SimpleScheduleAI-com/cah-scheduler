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
 * The group: `groupForSchedule` finds the draft schedules with exactly the
 * same dates as one schedule, tightest unit first; `runGenerationGroup` runs
 * the per-schedule job for each in that order. The tightness is computed once,
 * up front, from staff and grids only; each member's context is built by its
 * own job, after the members before it were written.
 */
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
import { and, eq } from "drizzle-orm";
import { loadStaffingInputs, needForShiftRow } from "@/lib/staffing/load";
import {
  isQualifiedForUnit,
  resolveQualificationUnits,
} from "@/lib/staffing/unit-qualification";
import { weeklyContractHours } from "./contract";
import { mulberry32 } from "./local-search";
import { runGenerationJob } from "./runner";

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

/** Lets pending I/O (status polls) run; used between phases and between members. */
export function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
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

/**
 * Draft schedules with exactly the same start and end date as `scheduleId`
 * (itself included), tightest unit first. Published and archived schedules are
 * never members; when `scheduleId` is not a draft (or does not exist) the group
 * is empty.
 */
export function groupForSchedule(
  scheduleId: string,
): { scheduleId: string; unit: string; tightness: number }[] {
  const start = db
    .select()
    .from(schedule)
    .where(eq(schedule.id, scheduleId))
    .get();
  if (!start || start.status !== "draft") return [];

  const members = db
    .select()
    .from(schedule)
    .where(
      and(
        eq(schedule.status, "draft"),
        eq(schedule.startDate, start.startDate),
        eq(schedule.endDate, start.endDate),
      ),
    )
    .all();

  const byUnit = new Map<string, number>();
  return orderTightestFirst(
    members.map((m) => {
      if (!byUnit.has(m.unit))
        byUnit.set(m.unit, loadUnitTightness(m.unit).tightness);
      return {
        scheduleId: m.id,
        unit: m.unit,
        tightness: byUnit.get(m.unit)!,
      };
    }),
  );
}

/**
 * What the result list says about a unit generated before the last one: its
 * other variants were made before the later units were generated.
 */
export const EARLIER_UNIT_NOTE =
  "Its other variants were made before the later units were generated; applying one re-checks it against them.";

export interface GroupOutcome {
  scheduleId: string;
  status: "completed" | "failed";
  error?: string;
  /** Set for every member except the last one generated. */
  note?: string;
}

/**
 * Runs the per-schedule generation job for each member in order. A member that
 * fails does not stop the rest. Every job goes through the generation lock, and
 * its context is built when its turn comes, after the members before it were
 * written. `opts.seed` (tests) gives each member its own seed derived from it.
 */
export async function runGenerationGroup(
  members: { scheduleId: string; jobId: string }[],
  opts?: { seed?: number },
): Promise<GroupOutcome[]> {
  const seeds = mulberry32(opts?.seed ?? 0);
  const outcomes: GroupOutcome[] = [];
  for (let i = 0; i < members.length; i++) {
    const { scheduleId, jobId } = members[i];
    const seed =
      opts?.seed === undefined ? undefined : Math.floor(seeds() * 0x7fffffff);
    try {
      await runGenerationJob(jobId, scheduleId, { seed });
    } catch (err) {
      // runGenerationJob records its own failures; this is for anything else.
      db.update(generationJob)
        .set({
          status: "failed",
          error: String(err),
          completedAt: new Date().toISOString(),
        })
        .where(eq(generationJob.id, jobId))
        .run();
    }
    const job = db
      .select()
      .from(generationJob)
      .where(eq(generationJob.id, jobId))
      .get();
    const outcome: GroupOutcome =
      job?.status === "completed"
        ? { scheduleId, status: "completed" }
        : {
            scheduleId,
            status: "failed",
            error: job?.error ?? "Generation did not complete",
          };
    if (i < members.length - 1) outcome.note = EARLIER_UNIT_NOTE;
    outcomes.push(outcome);
    // Let status polls be answered before the next member starts.
    await yieldToEventLoop();
  }
  return outcomes;
}
