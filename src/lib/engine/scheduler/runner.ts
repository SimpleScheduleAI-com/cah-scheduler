import { db } from "@/db";
import {
  assignment,
  scenario,
  generationJob,
  exceptionLog,
  schedule,
} from "@/db/schema";
import { and, eq } from "drizzle-orm";
import { isWeekend } from "@/lib/date/week";
import { syncScheduleHolidayRows } from "@/lib/holidays/holiday-tracking";
import {
  generateSchedule,
  buildSchedulerContext,
  BALANCED,
  FAIR,
  COST_OPTIMIZED,
} from "./index";
import {
  mulberry32,
  localSearch,
  overtimeReductionSweep,
  weekendRedistributionSweep,
  recomputeOvertimeFlags,
} from "./local-search";
import { levelHours } from "./levelling";
import {
  laborCost,
  type CostShift,
  type CostStaff,
} from "@/lib/cost/labor-cost";
import { loadCostStaff } from "@/lib/cost/schedule-cost";
import {
  markJobQueued,
  unmarkJobQueued,
} from "@/lib/schedules/generation-status";
import {
  WAITING_PHASE,
  jobEnded,
  jobStarted,
  withGenerationLock,
  yieldToEventLoop,
} from "./group";
import { periodInfo } from "./contract";
import { checkForUnexplainedUnderstaffing } from "./validate-output";
import { countCoverFlags, describeUnderstaffed } from "./understaffed";
import { shiftNeed } from "@/lib/staffing/need";
import { computeCoverage } from "@/lib/staffing/coverage";
import {
  SCENARIO_NAMES,
  SAME_AS_BALANCED_SENTENCE,
  chooseCandidate,
  comparePairs,
  costUnits,
  type CandidateMeasure,
  type ChoosableCandidate,
  type CandidateSource as ChosenCandidateSource,
} from "@/lib/scenarios/variants";
import type {
  AssignmentDraft,
  UnderstaffedShift,
  SchedulerContext,
} from "./types";

// ─── In-memory scoring (for FAIR/COST variants without writing to DB) ────────

interface ScoreBreakdown {
  overall: number;
  coverage: number;
  fairness: number;
  cost: number;
  preference: number;
  skillMix: number;
}

export function scoreFromDrafts(
  drafts: AssignmentDraft[],
  context: SchedulerContext,
): ScoreBreakdown {
  // Coverage: places filled by the right kind of person / places needed.
  // The need comes from the one shared calculation (shifts carry it from buildContext).
  let totalSlots = 0;
  let filledSlots = 0;
  let chargeSlots = 0;
  let chargesFilled = 0;
  for (const shift of context.shifts) {
    // Shifts that do not count toward staffing (on-call) are left out of the
    // staff-fill part, as in every other reader; charge fill is unchanged.
    if (shift.countsTowardStaffing !== false) {
      const need = shiftNeed(shift, { unitConfig: context.unitConfig });
      const roles = drafts
        .filter((d) => d.shiftId === shift.id)
        .map((d) => context.staffMap.get(d.staffId)?.role ?? "");
      const coverage = computeCoverage(roles, need);
      totalSlots += need.total;
      filledSlots += need.total - coverage.shortTotal;
    }
    if (shift.requiresChargeNurse) {
      chargeSlots++;
      if (drafts.some((d) => d.shiftId === shift.id && d.isChargeNurse))
        chargesFilled++;
    }
  }
  const staffFill = totalSlots > 0 ? filledSlots / totalSlots : 1;
  const chargeFill = chargeSlots > 0 ? chargesFilled / chargeSlots : 1;
  const coverage = 1 - (staffFill * 0.7 + chargeFill * 0.3);

  // Fairness: std dev of weekend shifts per staff. Weekend-exempt staff are
  // left out (they hold no weekend shifts by design, which would set a floor
  // under the score); a draft whose staff is unknown is counted. It counts
  // shifts, not distinct weekends, and is not scaled by FTE.
  const weekendCounts = new Map<string, number>();
  const isExempt = (staffId: string) =>
    context.staffMap.get(staffId)?.weekendExempt === true;
  const activeIds = new Set(
    drafts.filter((d) => !isExempt(d.staffId)).map((d) => d.staffId),
  );
  for (const d of drafts) {
    if (isExempt(d.staffId)) continue;
    if (isWeekend(d.date))
      weekendCounts.set(d.staffId, (weekendCounts.get(d.staffId) ?? 0) + 1);
  }
  for (const id of activeIds) {
    if (!weekendCounts.has(id)) weekendCounts.set(id, 0);
  }
  // Weekend shifts a nurse works in other units' schedules inside the period
  // count too (outside assignments), for nurses who are in the measure.
  const period = periodInfo(context);
  for (const p of context.priorAssignments ?? []) {
    if (
      p.outside &&
      weekendCounts.has(p.staffId) &&
      !isExempt(p.staffId) &&
      p.date >= period.start &&
      p.date <= period.end &&
      isWeekend(p.date)
    )
      weekendCounts.set(p.staffId, (weekendCounts.get(p.staffId) ?? 0) + 1);
  }
  const counts = [...weekendCounts.values()];
  let fairness = 0;
  if (counts.length >= 2) {
    const mean = counts.reduce((a, b) => a + b, 0) / counts.length;
    const variance =
      counts.reduce((s, c) => s + (c - mean) ** 2, 0) / counts.length;
    fairness = Math.min(Math.sqrt(variance) / 3, 1);
  }

  // Cost: composite labor cost — agency (2–3× base pay), overtime (1.5× base pay), float differential
  // Weighted by real cost premium above base pay so COST_OPTIMIZED (which penalises all three)
  // reliably scores better than BALANCED on this metric.
  const otCount = drafts.filter((d) => d.isOvertime).length;
  const agencyCount = drafts.filter(
    (d) => context.staffMap.get(d.staffId)?.employmentType === "agency",
  ).length;
  const floatCount = drafts.filter((d) => d.isFloat).length;
  const costPenalty =
    drafts.length > 0
      ? (agencyCount * 4.0 + otCount * 1.0 + floatCount * 0.2) /
        (drafts.length * 4.0)
      : 0;
  const cost = Math.min(costPenalty, 1);

  // Preference: mismatch ratio
  let prefChecks = 0;
  let mismatches = 0;
  for (const d of drafts) {
    const s = context.staffMap.get(d.staffId);
    if (!s?.preferences) continue;
    const { preferredShift, preferredDaysOff, avoidWeekends } = s.preferences;
    prefChecks++;
    if (preferredShift !== "any" && preferredShift !== d.shiftType)
      mismatches++;
    if (preferredDaysOff.length > 0) {
      prefChecks++;
      const dayName = new Date(d.date).toLocaleDateString("en-US", {
        weekday: "long",
      });
      if (preferredDaysOff.includes(dayName)) mismatches++;
    }
    if (avoidWeekends) {
      const day = new Date(d.date).getDay();
      if (day === 0 || day === 6) {
        prefChecks++;
        mismatches++;
      }
    }
  }
  const preference = prefChecks > 0 ? mismatches / prefChecks : 0;

  // Skill mix: shifts with all-same competency level
  let totalShifts = 0;
  let poorMix = 0;
  for (const shift of context.shifts) {
    const assigned = drafts.filter((d) => d.shiftId === shift.id);
    if (assigned.length < 2) continue;
    totalShifts++;
    const levels = assigned
      .map((d) => context.staffMap.get(d.staffId)?.icuCompetencyLevel ?? 0)
      .filter((l) => l > 0);
    if (levels.length >= 2 && Math.max(...levels) - Math.min(...levels) === 0)
      poorMix++;
  }
  const skillMix = totalShifts > 0 ? poorMix / totalShifts : 0;

  const weights = {
    coverage: 3,
    fairness: 2,
    cost: 2,
    preference: 1.5,
    skillMix: 1,
  };
  const tw = Object.values(weights).reduce((a, b) => a + b, 0);
  const overall =
    (coverage * weights.coverage +
      fairness * weights.fairness +
      cost * weights.cost +
      preference * weights.preference +
      skillMix * weights.skillMix) /
    tw;

  const r = (n: number) => Math.round(n * 100) / 100;
  return {
    overall: r(overall),
    coverage: r(coverage),
    fairness: r(fairness),
    cost: r(cost),
    preference: r(preference),
    skillMix: r(skillMix),
  };
}

/**
 * How many shifts are short of a required role, how many places are short in
 * total, and how many places are filled, from the same need and coverage the
 * score uses. The generator's own `understaffed` list is headcount-only and
 * cannot see a missing RN.
 */
function countShortShifts(
  drafts: AssignmentDraft[],
  context: SchedulerContext,
): { shortShifts: number; shortPlaces: number; placesFilled: number } {
  let shortShifts = 0;
  let shortPlaces = 0;
  let placesFilled = 0;
  for (const shift of context.shifts) {
    if (shift.countsTowardStaffing === false) continue;
    const need = shiftNeed(shift, { unitConfig: context.unitConfig });
    const roles = drafts
      .filter((d) => d.shiftId === shift.id)
      .map((d) => context.staffMap.get(d.staffId)?.role ?? "");
    const { shortTotal } = computeCoverage(roles, need);
    placesFilled += need.total - shortTotal;
    if (shortTotal > 0) {
      shortShifts++;
      shortPlaces += shortTotal;
    }
  }
  return { shortShifts, shortPlaces, placesFilled };
}

/** Where a stored variant's schedule came from: a candidate, or Balanced itself. */
type CandidateSource = ChosenCandidateSource | "balanced";

/** A candidate schedule for Fairness or Cost, measured for the choice. */
interface VariantCandidate extends ChoosableCandidate {
  source: CandidateSource;
  assignments: AssignmentDraft[];
  understaffed: UnderstaffedShift[];
  score: ScoreBreakdown;
  short: { shortShifts: number; shortPlaces: number; placesFilled: number };
}

/**
 * Estimated labour dollars of a candidate, by the one cost rule: its drafts as
 * own shifts (an on-call draft walks the week but costs nothing) and the
 * context's outside rows as hours in other schedules, filtered as
 * `scheduleCost` and `recomputeOvertimeFlags` filter them. Null when any hour
 * is uncosted (a person with no rate), so a total that covers only some of the
 * hours is never compared.
 */
function draftsDollars(
  drafts: AssignmentDraft[],
  context: SchedulerContext,
  rates: Map<string, CostStaff>,
): number | null {
  const shifts: CostShift[] = [
    ...drafts.map((d) => ({
      staffId: d.staffId,
      date: d.date,
      startTime: d.startTime,
      durationHours: d.durationHours,
      own: true,
      costed: d.shiftType !== "on_call",
    })),
    ...(context.priorAssignments ?? [])
      .filter((p) => p.countsTowardStaffing !== false)
      .map((p) => ({
        staffId: p.staffId,
        date: p.date,
        startTime: p.startTime,
        durationHours: p.durationHours,
        own: false,
      })),
  ];
  const cost = laborCost(shifts, rates);
  return cost.uncosted.hours > 0 ? null : cost.total;
}

/**
 * `rates` given (the Cost goal only): the candidate also carries its dollars.
 * The Fairness candidates are measured without it, so dollars never take part
 * in the Fairness choice.
 */
function measureCandidate(
  source: CandidateSource,
  assignments: AssignmentDraft[],
  understaffed: UnderstaffedShift[],
  goal: "fairness" | "cost",
  context: SchedulerContext,
  balancedAssignments: AssignmentDraft[],
  rates?: Map<string, CostStaff>,
): VariantCandidate {
  const score = scoreFromDrafts(assignments, context);
  const short = countShortShifts(assignments, context);
  const cover = countCoverFlags(assignments, context);
  return {
    source,
    assignments,
    understaffed,
    score,
    short,
    placesFilled: short.placesFilled,
    overtime: assignments.filter((d) => d.isOvertime).length,
    agency: assignments.filter(
      (d) => context.staffMap.get(d.staffId)?.employmentType === "agency",
    ).length,
    chargeCovered: cover.chargeCovered,
    supervisorCovered: cover.supervisorCovered,
    goalScore: score[goal],
    ...(rates ? { dollars: draftsDollars(assignments, context, rates) } : {}),
    ...(goal === "cost"
      ? { costUnits: draftsCostUnits(assignments, context) }
      : {}),
    // The same count the scenarios API reads from the stored snapshots.
    changedPairs: comparePairs(balancedAssignments, assignments).changed,
  };
}

/**
 * Exact cost units of a schedule (costUnits in @/lib/scenarios/variants): the
 * cost score's numerator, so a removed overtime shift is never lost to rounding.
 */
function draftsCostUnits(
  assignments: AssignmentDraft[],
  context: SchedulerContext,
): number {
  return costUnits({
    overtime: assignments.filter((d) => d.isOvertime).length,
    agency: assignments.filter(
      (d) => context.staffMap.get(d.staffId)?.employmentType === "agency",
    ).length,
    float: assignments.filter((d) => d.isFloat).length,
  });
}

/** The numbers of a candidate that go in the audit entry. */
function candidateSummary(c: VariantCandidate) {
  return {
    goalScore: c.goalScore,
    costUnits: c.costUnits ?? null,
    changedPairs: c.changedPairs,
    placesFilled: c.placesFilled,
    overtime: c.overtime,
    agency: c.agency,
    chargeCovered: c.chargeCovered,
    supervisorCovered: c.supervisorCovered,
    dollars: c.dollars ?? null,
  };
}

/**
 * The description a stored variant carries. A variant that was offered ends
 * with its coverage sentence; one that was not (it holds Balanced's schedule)
 * ends with the sentence that says no better schedule was found.
 */
function variantText(lead: string, c: VariantCandidate): string {
  return c.source === "balanced"
    ? `${lead} ${SAME_AS_BALANCED_SENTENCE}`
    : `${lead} ${coverageSentence(c.short.shortShifts)}`;
}

function coverageSentence(shortShifts: number): string {
  return shortShifts > 0
    ? `${shortShifts} shift(s) short of a required role.`
    : "Full coverage achieved.";
}

// ─── Progress helpers ─────────────────────────────────────────────────────────

function setProgress(jobId: string, progress: number, phase: string) {
  db.update(generationJob)
    .set({ progress, currentPhase: phase })
    .where(eq(generationJob.id, jobId))
    .run();
}

/**
 * The text of a job that has to wait for the lock. Only a row that is still
 * pending is written: one already reclaimed or failed keeps what it says.
 */
function setWaitingText(jobId: string) {
  db.update(generationJob)
    .set({ progress: 0, currentPhase: WAITING_PHASE })
    .where(
      and(eq(generationJob.id, jobId), eq(generationJob.status, "pending")),
    )
    .run();
}

// ─── Write BALANCED assignments to the assignment table ───────────────────────

function writeAssignments(drafts: AssignmentDraft[], scheduleId: string): void {
  db.transaction(() => {
    for (const draft of drafts) {
      db.insert(assignment)
        .values({
          shiftId: draft.shiftId,
          staffId: draft.staffId,
          scheduleId,
          status: "assigned",
          isChargeNurse: draft.isChargeNurse,
          isOvertime: draft.isOvertime,
          isFloat: draft.isFloat,
          floatFromUnit: draft.floatFromUnit,
          assignmentSource: "auto_generated",
        })
        .run();
    }

    // Annual holiday ledger: rebuilt from the assignments just written, in the
    // same transaction. (Pre-v1.11.1 this inserted per draft and swallowed the
    // unique-index error, so a nurse who held a holiday in an earlier
    // generation kept the credit after regeneration gave it to someone else.)
    syncScheduleHolidayRows(scheduleId);
  });
}

// ─── Main runner ──────────────────────────────────────────────────────────────

/**
 * Runs the full 3-variant generation job in the background.
 * Called via setImmediate after the API returns the job ID.
 *
 * Phases:
 *  0–10%   Setup
 *  10–40%  Balanced variant (greedy + local search)
 *  40–45%  Write Balanced to DB
 *  45–65%  Fair variant (its own run, and Balanced adjusted; the better
 *          acceptable one is stored if it beats Balanced, else Balanced's)
 *  65–85%  Cost-Optimized variant (same two candidates)
 *  85–100% Score, save scenarios, audit log
 */
export async function runGenerationJob(
  jobId: string,
  scheduleId: string,
  opts?: { seed?: number },
): Promise<void> {
  // One generation at a time in the whole process (see group.ts): a job builds
  // its context from the other units' schedules and then rewrites its own, so
  // two jobs may not interleave. A job that has to wait says so on its status.
  markJobQueued(jobId);
  try {
    await withGenerationLock(
      () => runLockedJob(jobId, scheduleId, opts),
      () => setWaitingText(jobId),
    );
  } finally {
    unmarkJobQueued(jobId);
  }
}

/**
 * Why a job that has just got the lock must not run, or null. It may have
 * waited behind a whole group, so what it was created for is checked again: it
 * is still the pending job (not reclaimed or replaced), and its schedule still
 * exists and is a draft (not published or archived meanwhile).
 */
function reasonNotToRun(jobId: string, scheduleId: string): string | null {
  const job = db
    .select({ status: generationJob.status })
    .from(generationJob)
    .where(eq(generationJob.id, jobId))
    .get();
  if (!job || job.status !== "pending")
    return "Not generated: this job was replaced by a newer one.";
  const sched = db
    .select({ status: schedule.status })
    .from(schedule)
    .where(eq(schedule.id, scheduleId))
    .get();
  if (!sched) return "Not generated: the schedule no longer exists.";
  if (sched.status === "published")
    return "Not generated: the schedule was published while this job was waiting.";
  if (sched.status === "archived")
    return "Not generated: the schedule was archived while this job was waiting.";
  return null;
}

async function runLockedJob(
  jobId: string,
  scheduleId: string,
  opts?: { seed?: number },
): Promise<void> {
  const refusal = reasonNotToRun(jobId, scheduleId);
  if (refusal) {
    // Only a still-pending job row is marked; one already failed, replaced or
    // finished keeps what it says.
    db.update(generationJob)
      .set({
        status: "failed",
        error: refusal,
        currentPhase: refusal,
        completedAt: new Date().toISOString(),
      })
      .where(
        and(eq(generationJob.id, jobId), eq(generationJob.status, "pending")),
      )
      .run();
    return;
  }

  try {
    jobStarted(jobId, scheduleId);

    db.update(generationJob)
      .set({ status: "running", startedAt: new Date().toISOString() })
      .where(eq(generationJob.id, jobId))
      .run();

    setProgress(jobId, 5, "Preparing schedule context");
    // Phase boundaries yield to the event loop so status polls are answered;
    // safe because the generation lock keeps any other job out meanwhile.
    await yieldToEventLoop();

    // ── 0. Seed generation ────────────────────────────────────────────────
    // One base seed per job; three variant seeds derived from it, in this
    // order (Balanced first, so its schedule for a given seed never depends on
    // the variants). Record baseSeed in the audit log — sufficient to reproduce
    // all 3 variants. opts.seed (tests) replaces the clock-derived base seed so
    // runs repeat.
    const baseSeed = opts?.seed ?? Date.now() & 0x7fffffff;
    const seedGen = mulberry32(baseSeed);
    const balancedSeed = Math.floor(seedGen() * 0x7fffffff);
    const fairSeed = Math.floor(seedGen() * 0x7fffffff);
    const costSeed = Math.floor(seedGen() * 0x7fffffff);

    // ── 1. Build context once (shared across all 3 variants) ──────────────
    const context = buildSchedulerContext(scheduleId);

    // ── 1. Clear existing assignments ─────────────────────────────────────
    setProgress(jobId, 8, "Clearing existing assignments");
    // Temporarily disable FK enforcement so that historical callout and
    // shift-swap-request records (which reference assignment.id with no
    // CASCADE / SET NULL) do not block the deletion of old assignments.
    // The stale IDs in those records remain as audit trail; they simply
    // no longer point to a live row.
    // try/finally guarantees FK enforcement is restored even if a delete
    // throws — otherwise the connection would silently accept FK-violating
    // writes for the rest of the process lifetime. The transaction makes the
    // two deletes atomic so a crash can't leave scenarios pointing at
    // deleted assignments.
    try {
      db.$client.pragma("foreign_keys = OFF");
      db.transaction(() => {
        db.delete(assignment)
          .where(eq(assignment.scheduleId, scheduleId))
          .run();
        db.delete(scenario).where(eq(scenario.scheduleId, scheduleId)).run();
        // Drop this schedule's holiday-ledger rows with its assignments, so a
        // failed generation can't leave credit for assignments that no longer
        // exist. Rewritten from the new assignments in writeAssignments().
        syncScheduleHolidayRows(scheduleId);
      });
    } finally {
      db.$client.pragma("foreign_keys = ON");
    }

    // ── 2. Generate BALANCED variant ──────────────────────────────────────
    setProgress(jobId, 10, "Building Balanced schedule");
    const balancedResult = generateSchedule(
      scheduleId,
      BALANCED,
      1500,
      undefined,
      balancedSeed,
    );

    setProgress(jobId, 38, "Writing Balanced schedule to database");
    writeAssignments(balancedResult.assignments, scheduleId);

    // Update schedule status to draft
    db.update(schedule)
      .set({ status: "draft", updatedAt: new Date().toISOString() })
      .where(eq(schedule.id, scheduleId))
      .run();

    setProgress(jobId, 42, "Scoring Balanced schedule");
    const balancedScore = scoreFromDrafts(balancedResult.assignments, context);
    const balancedShort = countShortShifts(balancedResult.assignments, context);

    await yieldToEventLoop();

    // ── 3. Generate FAIR variant: two candidates, the chosen acceptable one stored ──
    // Own run: the full pipeline (construction, repair, local search, sweeps,
    // levelling) under FAIR weights and its own seed.
    // Derived: Balanced's assignments plus weekendRedistributionSweep under
    // FAIR weights (weekendCount=3.0), then levelling. Kept as the second
    // candidate because independent FAIR runs have lost to it before: an
    // independent FAIR run can produce a worse weekend distribution, because
    // its high preference weight (2.0) honours avoidWeekends flags and
    // concentrates weekends on fewer staff. Starting from Balanced avoids that
    // failure mode.
    //
    // No local-search pass is run for the derived FAIR candidate (v1.7.10). The
    // 300-iteration pass with FAIR weights (added v1.7.5) was harmful after
    // v1.7.9: staffConsecWeekendDelta made the local-search accept far more
    // swaps under FAIR's high consecutiveWeekends weight, but FAIR's preference
    // weight (2.0) simultaneously moved avoidWeekends nurses below their weekend
    // minimum — a shortfall the scoring function has no penalty for and the
    // sweep had no signal to repair. Since v1.7.9 the sweep's
    // computeSwapDeltaPenalty already includes staffConsecWeekendDelta, so
    // consecutive-weekend streak repair under FAIR's consecutiveWeekends: 15.0
    // weight is handled by the sweep directly.
    //
    // A candidate is considered only if it fills no fewer places than Balanced,
    // has no more overtime or agency assignments, and covers no fewer shifts
    // with a valid charge nurse or an RN supervisor; the lower fairness score
    // wins (the one that differs in more pairs when they are within 0.005), and
    // it is offered only if it is better than Balanced by at least 0.005. If
    // none is, Balanced's own schedule and scores are stored under this
    // variant's name. See chooseCandidate in @/lib/scenarios/variants.
    const balancedCover = countCoverFlags(balancedResult.assignments, context);
    const balancedMeasure: CandidateMeasure = {
      placesFilled: balancedShort.placesFilled,
      chargeCovered: balancedCover.chargeCovered,
      supervisorCovered: balancedCover.supervisorCovered,
      overtime: balancedResult.assignments.filter((d) => d.isOvertime).length,
      agency: balancedResult.assignments.filter(
        (d) => context.staffMap.get(d.staffId)?.employmentType === "agency",
      ).length,
      goalScore: balancedScore.fairness,
    };

    // What a variant that is not offered stores: Balanced's own schedule and
    // scores, so its card shows Balanced's numbers.
    const balancedAsVariant: VariantCandidate = {
      ...balancedMeasure,
      source: "balanced",
      assignments: balancedResult.assignments,
      understaffed: balancedResult.understaffed,
      score: balancedScore,
      short: balancedShort,
      changedPairs: 0,
    };

    setProgress(jobId, 45, "Building Fairness-Optimized schedule (own run)");
    const fairOwnRun = generateSchedule(
      scheduleId,
      FAIR,
      1500,
      undefined,
      fairSeed,
    );
    const fairOwn = measureCandidate(
      "own run",
      fairOwnRun.assignments,
      fairOwnRun.understaffed,
      "fairness",
      context,
      balancedResult.assignments,
    );

    setProgress(
      jobId,
      53,
      "Building Fairness-Optimized schedule (adjusting Balanced)",
    );
    const fairBase = balancedResult.assignments.map((a) => ({ ...a }));
    const fairSwept = weekendRedistributionSweep(fairBase, context, FAIR);
    recomputeOvertimeFlags(fairSwept, context.priorAssignments ?? []);
    const fairLevelled = levelHours(fairSwept, context);
    recomputeOvertimeFlags(fairLevelled, context.priorAssignments ?? []);
    const fairDerived = measureCandidate(
      "derived from Balanced",
      fairLevelled,
      describeUnderstaffed(fairLevelled, context),
      "fairness",
      context,
      balancedResult.assignments,
    );

    setProgress(jobId, 62, "Scoring Fairness-Optimized schedule");
    const fairChosen =
      chooseCandidate(fairDerived, fairOwn, balancedMeasure) ??
      balancedAsVariant;
    const fairFinalResult = fairChosen;
    const fairScore = fairChosen.score;
    const fairShort = fairChosen.short;

    await yieldToEventLoop();

    // ── 4. Generate COST variant: two candidates, the chosen acceptable one stored ──
    // Own run: the full pipeline under COST_OPTIMIZED weights and its own seed,
    // constructed with BALANCED weights (the greedy's job is a well-distributed
    // feasible schedule; a high OT weight at that stage depletes low-hour staff
    // early and paradoxically creates more structural OT — the cost personality
    // is applied in the local search and sweeps).
    // Derived: Balanced's assignments, then overtimeReductionSweep and
    // weekendRedistributionSweep under COST_OPTIMIZED weights (OT=3.0,
    // agency=5.0, float=2.0), then levelling. Starting from Balanced's
    // assignments guarantees Cost ≤ Balanced on OT count: the sweeps can only
    // reduce OT/agency/float further — the high OT penalty outweighs any
    // weekend or preference benefit.
    // The choice is the same as for FAIR, on the cost score.
    // The Cost choice also compares dollars (isAcceptable): a candidate that
    // costs more than Balanced is not offered. Read once, for the whole roster.
    const costRates = loadCostStaff(context.staffList.map((s) => s.id));
    const costMeasureBase: CandidateMeasure = {
      ...balancedMeasure,
      goalScore: balancedScore.cost,
      dollars: draftsDollars(balancedResult.assignments, context, costRates),
      costUnits: draftsCostUnits(balancedResult.assignments, context),
    };

    setProgress(jobId, 65, "Building Cost-Optimized schedule (own run)");
    const costOwnRun = generateSchedule(
      scheduleId,
      COST_OPTIMIZED,
      1500,
      BALANCED,
      costSeed,
    );
    const costOwn = measureCandidate(
      "own run",
      costOwnRun.assignments,
      costOwnRun.understaffed,
      "cost",
      context,
      balancedResult.assignments,
      costRates,
    );

    setProgress(
      jobId,
      73,
      "Building Cost-Optimized schedule (adjusting Balanced)",
    );
    const costBase = balancedResult.assignments.map((a) => ({ ...a }));
    const afterCostOTSweep = overtimeReductionSweep(
      costBase,
      context,
      COST_OPTIMIZED,
    );
    recomputeOvertimeFlags(afterCostOTSweep, context.priorAssignments ?? []);
    const costSwept = weekendRedistributionSweep(
      afterCostOTSweep,
      context,
      COST_OPTIMIZED,
    );
    recomputeOvertimeFlags(costSwept, context.priorAssignments ?? []);
    const costLevelled = levelHours(costSwept, context);
    recomputeOvertimeFlags(costLevelled, context.priorAssignments ?? []);
    const costDerived = measureCandidate(
      "derived from Balanced",
      costLevelled,
      describeUnderstaffed(costLevelled, context),
      "cost",
      context,
      balancedResult.assignments,
      costRates,
    );

    setProgress(jobId, 82, "Scoring Cost-Optimized schedule");
    const costChosen =
      chooseCandidate(costDerived, costOwn, costMeasureBase) ??
      balancedAsVariant;
    const costResult = costChosen;
    const costScore = costChosen.score;
    const costShort = costChosen.short;

    await yieldToEventLoop();

    // ── 5. Save all 3 scenarios (Balanced as selected, Fair/Cost as draft alternatives) ──
    setProgress(jobId, 85, "Saving scenarios");

    // BALANCED — already applied to assignment table; save as a scenario so the
    // Scenarios page can display its score alongside the two alternatives.
    db.insert(scenario)
      .values({
        scheduleId,
        name: SCENARIO_NAMES.balanced,
        description:
          "Optimised across all dimensions (coverage, fairness, cost, preferences). " +
          coverageSentence(balancedShort.shortShifts),
        overallScore: balancedScore.overall,
        coverageScore: balancedScore.coverage,
        fairnessScore: balancedScore.fairness,
        costScore: balancedScore.cost,
        preferenceScore: balancedScore.preference,
        skillMixScore: balancedScore.skillMix,
        assignmentSnapshot: balancedResult.assignments.map((a) => ({
          shiftId: a.shiftId,
          staffId: a.staffId,
          isChargeNurse: a.isChargeNurse,
          isOvertime: a.isOvertime,
          isFloat: a.isFloat,
        })),
        hardViolations: [],
        softViolations: [],
        status: "selected",
      })
      .run();

    db.insert(scenario)
      .values({
        scheduleId,
        name: SCENARIO_NAMES.fair,
        description: variantText(
          "Maximises weekend equity by redistributing shifts for balanced staff coverage.",
          fairChosen,
        ),
        overallScore: fairScore.overall,
        coverageScore: fairScore.coverage,
        fairnessScore: fairScore.fairness,
        costScore: fairScore.cost,
        preferenceScore: fairScore.preference,
        skillMixScore: fairScore.skillMix,
        assignmentSnapshot: fairFinalResult.assignments.map((a) => ({
          shiftId: a.shiftId,
          staffId: a.staffId,
          isChargeNurse: a.isChargeNurse,
          isOvertime: a.isOvertime,
          isFloat: a.isFloat,
        })),
        hardViolations: [],
        softViolations: [],
        status: "draft",
      })
      .run();

    db.insert(scenario)
      .values({
        scheduleId,
        name: SCENARIO_NAMES.cost,
        description: variantText(
          "Minimises overtime and float/agency use.",
          costChosen,
        ),
        overallScore: costScore.overall,
        coverageScore: costScore.coverage,
        fairnessScore: costScore.fairness,
        costScore: costScore.cost,
        preferenceScore: costScore.preference,
        skillMixScore: costScore.skillMix,
        assignmentSnapshot: costResult.assignments.map((a) => ({
          shiftId: a.shiftId,
          staffId: a.staffId,
          isChargeNurse: a.isChargeNurse,
          isOvertime: a.isOvertime,
          isFloat: a.isFloat,
        })),
        hardViolations: [],
        softViolations: [],
        status: "draft",
      })
      .run();

    // ── 6. Audit log entries (one per variant) ────────────────────────────
    setProgress(jobId, 92, "Writing audit log");

    // Check for unexplained understaffing in the Balanced result: shifts that are
    // short without any documented hard-rule reason AND despite enough available staff.
    // A non-empty list indicates a scheduler logic bug (not a constraint or shortage issue).
    const suspicious = checkForUnexplainedUnderstaffing(
      balancedResult.understaffed,
      context,
    );

    const now = new Date().toISOString();

    db.insert(exceptionLog)
      .values({
        entityType: "schedule",
        entityId: scheduleId,
        action: "schedule_auto_generated",
        description:
          `Balanced schedule auto-generated: ${balancedResult.assignments.length} assignments, ` +
          `${balancedShort.shortShifts} shifts short of a required role` +
          (suspicious.length > 0
            ? `, ${suspicious.length} SUSPICIOUS understaffed (possible scheduler bug — check suspiciousUnderstaffing in newState)`
            : ""),
        newState: {
          variant: "balanced",
          assignmentCount: balancedResult.assignments.length,
          understaffedCount: balancedResult.understaffed.length,
          shortShifts: balancedShort.shortShifts,
          shortPlaces: balancedShort.shortPlaces,
          scores: balancedScore,
          baseSeed,
          seed: balancedSeed,
          // Empty array = scheduler is working correctly.
          // Non-empty = shifts were under-filled without a documented reason despite
          // having enough staff — investigate validate-output.ts for the root cause.
          suspiciousUnderstaffingCount: suspicious.length,
          suspiciousUnderstaffing: suspicious.length > 0 ? suspicious : [],
        },
        performedBy: "system",
        createdAt: now,
      })
      .run();

    db.insert(exceptionLog)
      .values({
        entityType: "schedule",
        entityId: scheduleId,
        action: "schedule_auto_generated",
        description: `Fairness-Optimized scenario generated: ${fairFinalResult.assignments.length} assignments`,
        newState: {
          variant: "fair",
          assignmentCount: fairFinalResult.assignments.length,
          understaffedCount: fairFinalResult.understaffed.length,
          shortShifts: fairShort.shortShifts,
          scores: fairScore,
          baseSeed,
          // `seed` is the Balanced seed the derived candidate starts from;
          // `variantSeed` is the seed of the variant's own run.
          seed: balancedSeed,
          variantSeed: fairSeed,
          storedCandidate: fairChosen.source,
          candidates: {
            ownRun: candidateSummary(fairOwn),
            derivedFromBalanced: candidateSummary(fairDerived),
          },
        },
        performedBy: "system",
        createdAt: now,
      })
      .run();

    db.insert(exceptionLog)
      .values({
        entityType: "schedule",
        entityId: scheduleId,
        action: "schedule_auto_generated",
        description: `Cost-Optimized scenario generated: ${costResult.assignments.length} assignments`,
        newState: {
          variant: "cost",
          assignmentCount: costResult.assignments.length,
          understaffedCount: costResult.understaffed.length,
          shortShifts: costShort.shortShifts,
          scores: costScore,
          baseSeed,
          // `seed` is the Balanced seed the derived candidate starts from;
          // `variantSeed` is the seed of the variant's own run.
          seed: balancedSeed,
          variantSeed: costSeed,
          storedCandidate: costChosen.source,
          balancedDollars: costMeasureBase.dollars ?? null,
          candidates: {
            ownRun: candidateSummary(costOwn),
            derivedFromBalanced: candidateSummary(costDerived),
          },
        },
        performedBy: "system",
        createdAt: now,
      })
      .run();

    // ── 7. Mark job complete ──────────────────────────────────────────────
    const allUnderstaffed: UnderstaffedShift[] = [
      ...balancedResult.understaffed.map((u) => ({
        ...u,
        variant: "balanced",
      })),
    ];

    db.update(generationJob)
      .set({
        status: "completed",
        progress: 100,
        currentPhase: "Done",
        // A finished row never carries an old failure text.
        error: null,
        completedAt: new Date().toISOString(),
        warnings: allUnderstaffed,
      })
      .where(eq(generationJob.id, jobId))
      .run();
  } catch (err) {
    db.update(generationJob)
      .set({
        status: "failed",
        error: String(err),
        completedAt: new Date().toISOString(),
      })
      .where(eq(generationJob.id, jobId))
      .run();
  } finally {
    jobEnded(jobId, scheduleId);
  }
}
