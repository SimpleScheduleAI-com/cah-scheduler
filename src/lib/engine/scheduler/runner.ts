import { db } from "@/db";
import {
  assignment,
  scenario,
  generationJob,
  exceptionLog,
  schedule,
} from "@/db/schema";
import { and, eq } from "drizzle-orm";
import { preferenceChecks } from "@/lib/scenarios/preference-misses";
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
import { replaceAgencyShifts, replaceStaffOvertimeWithAgency } from "./agency";
import { relieveOvertime } from "./overtime-relief";
import { levelAndRelieve } from "./level-and-relieve";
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
import { weekendShareFairness, weekendTallies } from "./weekend-share";
import { checkForUnexplainedUnderstaffing } from "./validate-output";
import { countCoverFlags, describeUnderstaffed } from "./understaffed";
import { shiftNeed } from "@/lib/staffing/need";
import { computeCoverage } from "@/lib/staffing/coverage";
import {
  SCENARIO_NAMES,
  SAME_AS_BALANCED_SENTENCE,
  chooseCandidate,
  comparePairs,
  coverageSentence,
  coversAsWellAs,
  isKinder,
  notOfferedReason,
  type CandidateMeasure,
  type CoverageGaps,
  type NotOfferedReason,
  type ChoosableCandidate,
  type CandidateSource as ChosenCandidateSource,
} from "@/lib/scenarios/variants";
import type {
  AssignmentDraft,
  GenerationResult,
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

/** The unrounded scores, with the preference misses their `preference` is made of. */
interface RawScoreBreakdown extends ScoreBreakdown {
  /** Preference checks the assignments fail (the numerator of `preference`). */
  preferenceMisses: number;
}

/** The scores stored and shown with a schedule: rawScoreFromDrafts, rounded to two decimals. */
export function scoreFromDrafts(
  drafts: AssignmentDraft[],
  context: SchedulerContext,
): ScoreBreakdown {
  return roundScores(rawScoreFromDrafts(drafts, context));
}

/**
 * The scores unrounded. The variant verdict compares these (final review
 * m-c): rounded first, a difference of 0.0002 across a rounding boundary read
 * as 0.01 and passed SCORE_EPSILON (0.005).
 */
export function rawScoreFromDrafts(
  drafts: AssignmentDraft[],
  context: SchedulerContext,
): RawScoreBreakdown {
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

  // Fairness (1.21.0): how evenly regular nurses' weekend share is spread
  // (weekendShareFairness). The rows are this schedule's drafts and the
  // nurse's shifts in other units inside the period (outside rows), for
  // nurses who hold at least one draft here.
  const period = periodInfo(context);
  const here = new Set(drafts.map((d) => d.staffId));
  const outsideRows = (context.priorAssignments ?? []).filter(
    (p) =>
      p.outside &&
      here.has(p.staffId) &&
      p.date >= period.start &&
      p.date <= period.end,
  );
  const fairness = weekendShareFairness(
    weekendTallies([...drafts, ...outsideRows], context.staffMap),
  );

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

  // Preference: mismatch ratio (the count is shared with the variant cards)
  let prefChecks = 0;
  let mismatches = 0;
  for (const d of drafts) {
    const { checks, misses } = preferenceChecks(
      context.staffMap.get(d.staffId)?.preferences,
      d.date,
      d.shiftType,
    );
    prefChecks += checks;
    mismatches += misses;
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

  return {
    overall,
    coverage,
    fairness,
    cost,
    preference,
    skillMix,
    preferenceMisses: mismatches,
  };
}

function roundScores(s: ScoreBreakdown): ScoreBreakdown {
  const r = (n: number) => Math.round(n * 100) / 100;
  return {
    overall: r(s.overall),
    coverage: r(s.coverage),
    fairness: r(s.fairness),
    cost: r(s.cost),
    preference: r(s.preference),
    skillMix: r(s.skillMix),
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
export interface VariantCandidate extends ChoosableCandidate {
  source: CandidateSource;
  assignments: AssignmentDraft[];
  understaffed: UnderstaffedShift[];
  score: ScoreBreakdown;
  short: { shortShifts: number; shortPlaces: number; placesFilled: number };
  /** What the coverage sentence counts: short shifts, missing charge nurses and supervisors. */
  coverGaps: CoverageGaps;
}

/**
 * The overtime and agency counts a candidate is judged on: all overtime, the
 * overtime of staff who are not agency, the overtime on charge places, and the
 * assignments held by agency staff.
 */
function countOvertimeAndAgency(
  drafts: AssignmentDraft[],
  context: SchedulerContext,
) {
  const isAgency = (d: AssignmentDraft) =>
    context.staffMap.get(d.staffId)?.employmentType === "agency";
  const overtime = drafts.filter((d) => d.isOvertime);
  return {
    overtime: overtime.length,
    staffOvertime: overtime.filter((d) => !isAgency(d)).length,
    chargeOvertime: overtime.filter((d) => d.isChargeNurse).length,
    agency: drafts.filter(isAgency).length,
  };
}

/** The verdict stored with a variant: offered, or not and why. */
function verdict(offered: boolean, reason: NotOfferedReason) {
  return { offered, notOfferedReason: offered ? null : reason };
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
 * in the Fairness choice. The scores the verdict compares (goalScore,
 * weekendScore, preferenceScore) are unrounded; `score`, what is stored, is
 * rounded. Balanced itself is measured here too (source "balanced").
 */
export function measureCandidate(
  source: CandidateSource,
  assignments: AssignmentDraft[],
  understaffed: UnderstaffedShift[],
  goal: "fairness" | "cost",
  context: SchedulerContext,
  balancedAssignments: AssignmentDraft[],
  rates?: Map<string, CostStaff>,
): VariantCandidate {
  const raw = rawScoreFromDrafts(assignments, context);
  const score = roundScores(raw);
  const short = countShortShifts(assignments, context);
  const cover = countCoverFlags(assignments, context);
  return {
    source,
    assignments,
    understaffed,
    score,
    short,
    placesFilled: short.placesFilled,
    ...countOvertimeAndAgency(assignments, context),
    chargeCovered: cover.chargeCovered,
    supervisorCovered: cover.supervisorCovered,
    coverGaps: {
      shortShifts: short.shortShifts,
      chargeMissing: cover.chargeMissing,
      supervisorMissing: cover.supervisorMissing,
    },
    goalScore: raw[goal],
    weekendScore: raw.fairness,
    preferenceScore: raw.preference,
    preferenceMisses: raw.preferenceMisses,
    ...(rates ? { dollars: draftsDollars(assignments, context, rates) } : {}),
    // The same count the scenarios API reads from the stored snapshots.
    changedPairs: comparePairs(balancedAssignments, assignments).changed,
  };
}

/**
 * The guarded Fairness weekend sweep: the weekend sweep under FAIR weights
 * with `protectPreferences` (no exchange after which the two nurses together
 * miss more preferences; it also never adds overtime, `wouldAddOvertime`).
 * One definition for its two users: the Fairness candidate derived from
 * Balanced, and, with `equalHoursOnly` (only shifts of the same length and
 * kind, so everybody's paid hours stay the same), Balanced's free exchanges
 * (`takeFreeFairnessExchanges`). Works on a copy.
 */
export function guardedFairnessSweep(
  assignments: AssignmentDraft[],
  context: SchedulerContext,
  opts: { equalHoursOnly?: boolean } = {},
): AssignmentDraft[] {
  return weekendRedistributionSweep(
    assignments.map((a) => ({ ...a })),
    context,
    { ...FAIR, protectPreferences: true, ...opts },
  );
}

/** The sweep Balanced's free exchanges use. */
function freeExchangeSweep(
  assignments: AssignmentDraft[],
  context: SchedulerContext,
): AssignmentDraft[] {
  return guardedFairnessSweep(assignments, context, { equalHoursOnly: true });
}

/**
 * Each nurse's paid hours and overtime premium on this schedule, by the app's
 * own cost rule (`laborCost`, with the shifts built exactly as `draftsDollars`
 * builds them: on-call not costed, her hours in other schedules counted toward
 * 40 and never costed) at a rate of 1 for everybody. Two schedules that agree
 * on both for every nurse cost the same at any rates.
 */
function paidHoursAndPremium(
  assignments: AssignmentDraft[],
  context: SchedulerContext,
): Map<string, { paid: number; premium: number }> {
  const byStaff = new Map<string, CostShift[]>();
  const push = (staffId: string, s: CostShift) => {
    const list = byStaff.get(staffId) ?? [];
    list.push(s);
    byStaff.set(staffId, list);
  };
  for (const d of assignments)
    push(d.staffId, {
      staffId: d.staffId,
      date: d.date,
      startTime: d.startTime,
      durationHours: d.durationHours,
      own: true,
      costed: d.shiftType !== "on_call",
    });
  const holders = new Set(assignments.map((a) => a.staffId));
  for (const p of context.priorAssignments ?? []) {
    if (p.countsTowardStaffing === false || !holders.has(p.staffId)) continue;
    push(p.staffId, {
      staffId: p.staffId,
      date: p.date,
      startTime: p.startTime,
      durationHours: p.durationHours,
      own: false,
    });
  }
  const out = new Map<string, { paid: number; premium: number }>();
  for (const [staffId, shifts] of byStaff) {
    const cost = laborCost(
      shifts,
      new Map([
        [staffId, { hourlyRate: 1, role: "RN", employmentType: "full_time" }],
      ]),
    );
    out.set(staffId, {
      paid: cost.straightTime,
      premium: cost.overtimePremium,
    });
  }
  return out;
}

/** Shifts that hold a Level 1 nurse and no Level 5 to precept her. */
function orphanedLevel1Shifts(
  assignments: AssignmentDraft[],
  context: SchedulerContext,
): number {
  const levels = new Map<string, number[]>();
  for (const a of assignments) {
    const list = levels.get(a.shiftId) ?? [];
    list.push(context.staffMap.get(a.staffId)?.icuCompetencyLevel ?? 0);
    levels.set(a.shiftId, list);
  }
  let n = 0;
  for (const list of levels.values())
    if (list.includes(1) && !list.includes(5)) n++;
  return n;
}

/** What `takeFreeFairnessExchanges` decided. */
export interface FreeExchangeOutcome {
  /** The schedule to use as Balanced: the exchanged one when taken, else the input itself. */
  result: GenerationResult;
  taken: boolean;
  /** (shift, nurse) pairs of the result that Balanced did not have (two per exchange); 0 when not taken. */
  changed: number;
  /** Why nothing was taken; null when taken. For the audit entry and the tests. */
  reason: FreeExchangeRefusal | null;
}

/** Why Balanced kept its schedule as generated. */
export type FreeExchangeRefusal =
  | "nothing_found" // the sweep changed nothing
  | "paid_hours" // somebody's paid hours or overtime premium would change
  | "preceptor" // a Level 1 nurse would lose her Level 5
  | "relievable_overtime" // overtime relief would find a move again
  | "coverage" // fewer places, charge nurses or supervisors
  | "not_kinder"; // not better for staff, or more overtime or agency shifts

/**
 * Balanced takes the weekend exchanges that cost nothing (founder,
 * 2026-12-06). Balanced's own weekend sweep judges an exchange by its weighted
 * penalty, in which weekend evenness counts for little, so it left undone
 * exchanges that made weekends more even at no price a manager can see; the
 * Fairness card then offered them "at the same cost", and a Cost schedule
 * could come out more even than Balanced. Now the generation job runs the
 * guarded Fairness sweep on the finished Balanced schedule, restricted to
 * shifts of the same length and kind (`equalHoursOnly`, so one exchange that
 * would change somebody's hours does not cost Balanced the others), and keeps
 * the result, all or nothing, only when it is free:
 *  - every nurse has exactly the paid hours she had and no more overtime
 *    premium, by the app's own cost rule (`paidHoursAndPremium`), so the
 *    estimated cost cannot rise whatever anybody's rate;
 *  - it covers as well as before (places filled, charge nurse, supervisor),
 *    and no more shifts hold a Level 1 nurse without a Level 5;
 *  - overtime relief still finds nothing to do on it (an exchange changes who
 *    is free when; Balanced must keep "no overtime a move could relieve");
 *  - it is kinder by the Fairness test (`isKinder`: better on staff overtime,
 *    weekends or preferences, worse on none), with no more overtime or agency
 *    shifts. Preferences are counted in total, as on the card: one nurse can
 *    lose a wish that another gains.
 * Otherwise Balanced stays exactly as generated. `sweep` is a parameter for
 * the tests; the job uses `freeExchangeSweep`.
 */
export function takeFreeFairnessExchanges(
  balanced: GenerationResult,
  context: SchedulerContext,
  sweep: (
    assignments: AssignmentDraft[],
    context: SchedulerContext,
  ) => AssignmentDraft[] = freeExchangeSweep,
): FreeExchangeOutcome {
  const kept = (reason: FreeExchangeRefusal): FreeExchangeOutcome => ({
    result: balanced,
    taken: false,
    changed: 0,
    reason,
  });
  const prior = context.priorAssignments ?? [];
  const swept = sweep(balanced.assignments, context).map((a) => ({ ...a }));
  const changed = comparePairs(balanced.assignments, swept);
  if (changed.identical) return kept("nothing_found");
  recomputeOvertimeFlags(swept, prior);
  // Balanced as given, with its overtime flags read the same way.
  const given = balanced.assignments.map((a) => ({ ...a }));
  recomputeOvertimeFlags(given, prior);

  // Free in money: the same paid hours for everyone, and no more premium.
  const before = paidHoursAndPremium(given, context);
  const after = paidHoursAndPremium(swept, context);
  if (before.size !== after.size) return kept("paid_hours");
  const EPS = 1e-6;
  for (const [staffId, b] of before) {
    const a = after.get(staffId);
    if (!a || Math.abs(a.paid - b.paid) > EPS || a.premium > b.premium + EPS)
      return kept("paid_hours");
  }

  if (
    orphanedLevel1Shifts(swept, context) > orphanedLevel1Shifts(given, context)
  )
    return kept("preceptor");

  // Overtime relief must still have nothing to do.
  if (!comparePairs(swept, relieveOvertime(swept, context, BALANCED)).identical)
    return kept("relievable_overtime");

  const understaffed = describeUnderstaffed(swept, context);
  const was = measureCandidate(
    "balanced",
    given,
    balanced.understaffed,
    "fairness",
    context,
    given,
  );
  const now = measureCandidate(
    "balanced",
    swept,
    understaffed,
    "fairness",
    context,
    given,
  );
  if (!coversAsWellAs(now, was)) return kept("coverage");
  if (
    !isKinder(now, was) ||
    now.overtime > was.overtime ||
    now.agency > was.agency
  )
    return kept("not_kinder");

  return {
    result: { assignments: swept, understaffed },
    taken: true,
    changed: changed.changed,
    reason: null,
  };
}

/** The numbers of a candidate that go in the audit entry. */
function candidateSummary(c: VariantCandidate) {
  return {
    goalScore: c.goalScore,
    changedPairs: c.changedPairs,
    placesFilled: c.placesFilled,
    overtime: c.overtime,
    staffOvertime: c.staffOvertime,
    agency: c.agency,
    weekendScore: c.weekendScore,
    preferenceScore: c.preferenceScore,
    preferenceMisses: c.preferenceMisses,
    chargeCovered: c.chargeCovered,
    supervisorCovered: c.supervisorCovered,
    dollars: c.dollars ?? null,
  };
}

/**
 * The description a stored Fairness or Cost variant carries: no lead (the card
 * prints the variant's focus line above it), only the coverage sentence when
 * it was offered, or, when it was not (it holds Balanced's schedule), the
 * sentence that says no better schedule was found.
 */
function variantText(c: VariantCandidate): string {
  return c.source === "balanced"
    ? SAME_AS_BALANCED_SENTENCE
    : coverageSentence(c.coverGaps);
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
    const balancedGenerated = generateSchedule(
      scheduleId,
      BALANCED,
      1500,
      undefined,
      balancedSeed,
    );
    // Balanced takes the weekend exchanges that cost nothing (same hours and
    // no more overtime for everyone, coverage kept, no preference lost): see
    // takeFreeFairnessExchanges. What is written, scored and compared below is
    // the result.
    const freeExchanges = takeFreeFairnessExchanges(balancedGenerated, context);
    const balancedResult = freeExchanges.result;

    setProgress(jobId, 38, "Writing Balanced schedule to database");
    writeAssignments(balancedResult.assignments, scheduleId);

    // Update schedule status to draft
    db.update(schedule)
      .set({ status: "draft", updatedAt: new Date().toISOString() })
      .where(eq(schedule.id, scheduleId))
      .run();

    setProgress(jobId, 42, "Scoring Balanced schedule");
    // Balanced measured as the variants are: what a variant that is not
    // offered stores (Balanced's own schedule and scores, so its card shows
    // Balanced's numbers) and what the Fairness verdict compares against.
    const balancedAsVariant = measureCandidate(
      "balanced",
      balancedResult.assignments,
      balancedResult.understaffed,
      "fairness",
      context,
      balancedResult.assignments,
    );
    const balancedScore = balancedAsVariant.score;
    const balancedShort = balancedAsVariant.short;

    await yieldToEventLoop();

    // ── 3. Generate FAIR variant: two candidates, the chosen one stored ──
    // Own run: the full pipeline (construction, repair, local search, sweeps,
    // levelling) under FAIR weights and its own seed.
    // Derived: Balanced's assignments plus the guarded Fairness sweep
    // (guardedFairnessSweep; since Balanced takes the free exchanges itself,
    // this usually finds nothing more), then overtime relief, the step that
    // gives staff overtime to agency, the agency pass, and levelling and
    // relief in turn (levelAndRelieve): what is left for the Fairness card is
    // what costs something. Kept as the second
    // candidate because independent FAIR runs have lost to it before: an
    // independent FAIR run can produce a worse weekend distribution, because
    // its high preference weight (2.0) honours avoidWeekends flags and
    // concentrates weekends on fewer staff. Starting from Balanced avoids that
    // failure mode. The sweep here takes no exchange that adds a missed
    // preference (protectPreferences): a Fairness candidate that misses more
    // preferences than Balanced is not offered (isKinder), so without the guard
    // the sweep could cost the whole schedule. The own run keeps plain FAIR.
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
    // covers no fewer shifts with a valid charge nurse or an RN supervisor, and
    // is kinder to staff (isKinder: fewer overtime shifts for staff, a lower
    // weekend or preference score, and worse on none); it may cost more or use
    // more agency. Of two, the one with fewer staff overtime shifts, then the
    // lower weekend plus preference score, wins. If none is, Balanced's own
    // schedule and scores are stored under this variant's name, with the
    // reason. See chooseCandidate in @/lib/scenarios/variants.
    const balancedMeasure: CandidateMeasure = balancedAsVariant;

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
    const fairSwept = guardedFairnessSweep(balancedResult.assignments, context);
    recomputeOvertimeFlags(fairSwept, context.priorAssignments ?? []);
    // Same steps as a full run (generateSchedule): overtime relief, the agency
    // pass, then levelling and relief in turn; and, only here, the step that
    // gives staff overtime to agency where agency can take it (Fairness asks
    // nobody to stay while agency can work).
    const fairRelieved = relieveOvertime(fairSwept, context, FAIR);
    recomputeOvertimeFlags(fairRelieved, context.priorAssignments ?? []);
    const fairHanded = replaceStaffOvertimeWithAgency(fairRelieved, context);
    recomputeOvertimeFlags(fairHanded, context.priorAssignments ?? []);
    const fairAgency = replaceAgencyShifts(fairHanded, context, FAIR);
    recomputeOvertimeFlags(fairAgency, context.priorAssignments ?? []);
    const fairFinal = levelAndRelieve(fairAgency, context, FAIR);
    const fairDerived = measureCandidate(
      "derived from Balanced",
      fairFinal,
      describeUnderstaffed(fairFinal, context),
      "fairness",
      context,
      balancedResult.assignments,
    );

    setProgress(jobId, 62, "Scoring Fairness-Optimized schedule");
    const fairPick = chooseCandidate(
      fairDerived,
      fairOwn,
      balancedMeasure,
      "fairness",
    );
    const fairChosen = fairPick ?? balancedAsVariant;
    const fairVerdict = verdict(
      fairPick !== null,
      notOfferedReason("fairness", balancedMeasure),
    );
    const fairFinalResult = fairChosen;
    const fairScore = fairChosen.score;
    const fairShort = fairChosen.short;

    await yieldToEventLoop();

    // ── 4. Generate COST variant: two candidates, the chosen one stored ──
    // Own run: the full pipeline under COST_OPTIMIZED weights and its own seed,
    // constructed with BALANCED weights (the greedy's job is a well-distributed
    // feasible schedule; a high OT weight at that stage depletes low-hour staff
    // early and paradoxically creates more structural OT — the cost personality
    // is applied in the local search and sweeps).
    // Derived: Balanced's assignments, then overtimeReductionSweep and
    // weekendRedistributionSweep under COST_OPTIMIZED weights (OT=3.0,
    // agency=5.0, float=2.0), then overtime relief, the agency pass, and
    // levelling and relief in turn (levelAndRelieve). Nothing here keeps
    // Cost's overtime at or below Balanced's: under dollars the agency pass
    // may give an agency shift to a staff nurse as an extra shift (up to the
    // 60-hour rule) when that is cheaper, so Cost may hold one more overtime
    // shift than Balanced. What protects the manager is the choice below:
    // coversAsWellAs, and a saving of at least $50 (isCheaper).
    // The Cost choice is judged on estimated dollars (isCheaper): a candidate
    // is offered only when it covers as well as Balanced and costs at least
    // $50 less, whatever its overtime or agency; the cheaper of two wins. Rates
    // are read once, for the whole roster.
    const costRates = loadCostStaff(context.staffList.map((s) => s.id));
    // The generator's rates (staff id -> hourly rate): for the Cost candidates
    // only. Balanced and Fairness never see them.
    const hourlyRates = new Map<string, number | null>(
      [...costRates].map(([id, c]) => [id, c.hourlyRate]),
    );
    const costContext: SchedulerContext = { ...context, hourlyRates };
    const costMeasureBase: CandidateMeasure = measureCandidate(
      "balanced",
      balancedResult.assignments,
      balancedResult.understaffed,
      "cost",
      context,
      balancedResult.assignments,
      costRates,
    );

    setProgress(jobId, 65, "Building Cost-Optimized schedule (own run)");
    const costOwnRun = generateSchedule(
      scheduleId,
      COST_OPTIMIZED,
      1500,
      BALANCED,
      costSeed,
      { hourlyRates },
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
      costContext,
      COST_OPTIMIZED,
    );
    recomputeOvertimeFlags(afterCostOTSweep, context.priorAssignments ?? []);
    const costSwept = weekendRedistributionSweep(
      afterCostOTSweep,
      costContext,
      COST_OPTIMIZED,
    );
    recomputeOvertimeFlags(costSwept, context.priorAssignments ?? []);
    const costRelieved = relieveOvertime(
      costSwept,
      costContext,
      COST_OPTIMIZED,
    );
    recomputeOvertimeFlags(costRelieved, context.priorAssignments ?? []);
    const costAgency = replaceAgencyShifts(
      costRelieved,
      costContext,
      COST_OPTIMIZED,
    );
    recomputeOvertimeFlags(costAgency, context.priorAssignments ?? []);
    const costFinal = levelAndRelieve(costAgency, costContext, COST_OPTIMIZED);
    const costDerived = measureCandidate(
      "derived from Balanced",
      costFinal,
      describeUnderstaffed(costFinal, context),
      "cost",
      context,
      balancedResult.assignments,
      costRates,
    );

    setProgress(jobId, 82, "Scoring Cost-Optimized schedule");
    const costPick = chooseCandidate(
      costDerived,
      costOwn,
      costMeasureBase,
      "cost",
    );
    const costChosen = costPick ?? balancedAsVariant;
    const costVerdict = verdict(
      costPick !== null,
      notOfferedReason("cost", costMeasureBase),
    );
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
          coverageSentence(balancedAsVariant.coverGaps),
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
        description: variantText(fairChosen),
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
        })),
        ...fairVerdict,
        hardViolations: [],
        softViolations: [],
        status: "draft",
      })
      .run();

    db.insert(scenario)
      .values({
        scheduleId,
        name: SCENARIO_NAMES.cost,
        description: variantText(costChosen),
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
        })),
        ...costVerdict,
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
          `${balancedShort.shortShifts} shifts short of a required role, ` +
          `${balancedAsVariant.coverGaps.chargeMissing} shifts without a charge nurse, ` +
          `${balancedAsVariant.coverGaps.supervisorMissing} ICU/ER shifts without an RN supervisor` +
          (suspicious.length > 0
            ? `, ${suspicious.length} SUSPICIOUS understaffed (possible scheduler bug — check suspiciousUnderstaffing in newState)`
            : ""),
        newState: {
          variant: "balanced",
          assignmentCount: balancedResult.assignments.length,
          understaffedCount: balancedResult.understaffed.length,
          shortShifts: balancedShort.shortShifts,
          shortPlaces: balancedShort.shortPlaces,
          chargeMissing: balancedAsVariant.coverGaps.chargeMissing,
          supervisorMissing: balancedAsVariant.coverGaps.supervisorMissing,
          scores: balancedScore,
          baseSeed,
          seed: balancedSeed,
          // Assignments Balanced holds through the weekend exchanges that
          // cost nothing (takeFreeFairnessExchanges; two per exchange);
          // 0 = none were taken.
          freeExchangeAssignments: freeExchanges.changed,
          freeExchangeRefusal: freeExchanges.reason,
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
          ...fairVerdict,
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
          ...costVerdict,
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
