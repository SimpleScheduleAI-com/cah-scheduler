import { GENERATION_FAILED } from "@/lib/plain-error";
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
  replaceAssignments,
  tellClosedRequests,
  type ClosedRequests,
} from "@/lib/schedules/replace-assignments";
import { GENERATED_AGAIN } from "@/lib/schedules/replace-reasons";
import { failureWords } from "@/lib/schedules/failure-words";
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
import {
  handOffCount,
  handOffExtraWeekends,
  weekendsKeptWithAgency,
  replaceAgencyShifts,
  replaceStaffOvertimeWithAgency,
  type WeekendHandOffs,
} from "./agency";
import { relieveOvertime } from "./overtime-relief";
import { levelAndRelieve } from "./level-and-relieve";
import {
  closingObjectives,
  closingPhase,
  compareGoalObjective,
} from "./closing-phase";
import { ensureChargeFlags } from "./charge-flag";
import {
  finishWithBothTrades,
  withTradeRefusal,
  type WeekendShareOutcome,
} from "./weekend-share-step";
import { withWeekendReasons } from "./weekend-reasons";
import { approvedLeaveCheck } from "@/lib/leave/approved-leave";
import { withExchangeRefusal } from "./holiday-exchange-step";
import { holidayShareFigures } from "./holiday-share";
import { weekendShareFigures, weekendTargets } from "./weekend-fair-number";
import {
  extraContractHours,
  pastContractHours,
  settlePastContract,
} from "./past-contract";
import { fillOpenGaps, type FinalFillReport } from "./repair";
import { baseSeedFor } from "./base-seed";
import {
  laborCost,
  type CostShift,
  type CostStaff,
} from "@/lib/cost/labor-cost";
import {
  incomingRun,
  recentWeekends,
  type FairnessHistory,
} from "@/lib/history/fairness-history";
import { outgoingRun } from "@/lib/history/later-weekends";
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
import { belowContractOf, contractHours, periodInfo } from "./contract";
import { weekendShareFairness, weekendTallies } from "./weekend-share";
import { decidingFigureOptions, shownFigureOptions } from "./weekends-worked";
import { checkForUnexplainedUnderstaffing } from "./validate-output";
import {
  buildStateFrom,
  countCoverFlags,
  describeUnderstaffed,
} from "./understaffed";
import { shiftNeed } from "@/lib/staffing/need";
import { computeCoverage, type RoleCounts } from "@/lib/staffing/coverage";
import {
  SCENARIO_NAMES,
  COST_LEAD,
  SAME_AS_FAIRNESS_SENTENCE,
  runsLeftOut,
  SHARE_NOT_COUNTED,
  comparePairs,
  coverageSentence,
  coversAsWellAs,
  cutBelowContract,
  decideCost,
  eligiblePool,
  poolHasDollars,
  isKinder,
  notOfferedSentence,
  pickFairest,
  type BuildSource,
  type RunsLeftOut,
  type BuildWay,
  type CoverageGaps,
  type PoolCandidate,
} from "@/lib/scenarios/variants";
import {
  fairnessFigures,
  weekendRunFigures,
  type FairnessFigures,
} from "@/lib/scenarios/fairness-order";
import {
  weekendDaysOffLine,
  weekendHandOffLine,
  weekendKeptWithAgencyLine,
  finalFillLine,
  contractCutLine,
  contractCutsHeading,
  extraHoursNote,
  noteText,
  pastContractNote,
  sortedContractCuts,
} from "@/lib/scenarios/variant-wording";
import type {
  AssignmentDraft,
  GenerationResult,
  UnderstaffedShift,
  SchedulerContext,
  WeightProfile,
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
 * total and by kind of place, and how many places are filled, from the same
 * need and coverage the score uses. The generator's own `understaffed` list is
 * headcount-only and cannot see a missing RN.
 */
function countShortShifts(
  drafts: AssignmentDraft[],
  context: SchedulerContext,
): {
  shortShifts: number;
  shortPlaces: number;
  placesFilled: number;
  shortByRole: RoleCounts;
} {
  let shortShifts = 0;
  let shortPlaces = 0;
  let placesFilled = 0;
  const shortByRole: RoleCounts = { rn: 0, lvn: 0, cna: 0, anyRole: 0 };
  const byShift = new Map<string, string[]>();
  for (const d of drafts) {
    const roles = byShift.get(d.shiftId) ?? [];
    roles.push(context.staffMap.get(d.staffId)?.role ?? "");
    byShift.set(d.shiftId, roles);
  }
  for (const shift of context.shifts) {
    if (shift.countsTowardStaffing === false) continue;
    const need = shiftNeed(shift, { unitConfig: context.unitConfig });
    const { short, shortTotal } = computeCoverage(
      byShift.get(shift.id) ?? [],
      need,
    );
    placesFilled += need.total - shortTotal;
    shortByRole.rn += short.rn;
    shortByRole.lvn += short.lvn;
    shortByRole.cna += short.cna;
    shortByRole.anyRole += short.anyRole;
    if (shortTotal > 0) {
      shortShifts++;
      shortPlaces += shortTotal;
    }
  }
  return { shortShifts, shortPlaces, placesFilled, shortByRole };
}

/** One of the run's five builds, measured for the pool and the stored rows. */
export interface VariantCandidate extends PoolCandidate {
  assignments: AssignmentDraft[];
  understaffed: UnderstaffedShift[];
  score: ScoreBreakdown;
  short: {
    shortShifts: number;
    shortPlaces: number;
    placesFilled: number;
    shortByRole: RoleCounts;
  };
  /** What the coverage sentence counts: short shifts, missing charge nurses and supervisors. */
  coverGaps: CoverageGaps;
  /** What the weekend trade did on this build (1.33.0); absent when it was not run. */
  weekendTrade?: WeekendShareOutcome;
}

/**
 * The overtime and agency counts a build is measured on: all overtime, the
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

/** A final-fill report with nothing counted yet, for one build (1.27.1). */
function emptyFinalFill(): FinalFillReport {
  return { gaveUpPlace: 0, keptExtra: 0 };
}

/** The (shift, nurse) pairs of a schedule as one string: sorted, so equal schedules give equal strings. */
function pairsKeyOf(drafts: AssignmentDraft[]): string {
  return drafts
    .map((d) => `${d.shiftId}|${d.staffId}`)
    .sort()
    .join(",");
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
 * A build's figures as its card stores them (1.37.0). The builds are compared
 * on `figures`, whose weekends in a row go on into a later schedule that exists
 * already; a card looks back only, as the schedule page does.
 */
const shownFigures = (
  c: VariantCandidate,
  context: SchedulerContext,
): FairnessFigures => ({
  ...c.figures,
  weekendRuns: weekendRunFigures(
    c.assignments,
    context.staffMap,
    shownFigureOptions(context),
  ),
});

/**
 * A build measured for the pool and the stored rows. The scores the picks and
 * the free-exchange guard read (costScore, weekendScore, preferenceScore) are
 * unrounded; `score`, what is stored, is rounded. `figures` are the six
 * figures of the fairness order, from the drafts and the staff facts of the
 * context, so `figures.staffOvertime` is `staffOvertime` and
 * `figures.unmetPreferences` is `preferenceMisses`. With `rates` the build
 * also carries its dollars (null when anybody's hours are uncosted); the job
 * measures all five builds with them. Without (the free-exchange guard) it
 * carries none.
 */
export function measureCandidate(
  source: BuildSource,
  assignments: AssignmentDraft[],
  understaffed: UnderstaffedShift[],
  context: SchedulerContext,
  rates?: Map<string, CostStaff>,
  handedOff?: WeekendHandOffs,
  finalFill?: FinalFillReport,
  weekendTrade?: WeekendShareOutcome,
): VariantCandidate {
  const raw = rawScoreFromDrafts(assignments, context);
  const figures = fairnessFigures(
    assignments,
    context.staffMap,
    decidingFigureOptions(context),
  );
  // What the final fill's last resort did on full shifts (1.27.1): every
  // build, stored only when it did something.
  if (finalFill && finalFill.gaveUpPlace + finalFill.keptExtra > 0)
    figures.finalFill = {
      gaveUpPlace: finalFill.gaveUpPlace,
      keptExtra: finalFill.keptExtra,
    };
  if (figures.weekendLimit && handOffCount(handedOff) > 0)
    figures.weekendLimit = { ...figures.weekendLimit, handedOff };
  // Weekend shifts that stay with agency only for the weekend limits: the
  // Fairness builds only (the only ones where the limits refuse a hand-back).
  if (figures.weekendLimit && source.startsWith("fairness")) {
    const kept = weekendsKeptWithAgency(assignments, context, "fairness");
    if (kept.limit + kept.run > 0)
      figures.weekendLimit = { ...figures.weekendLimit, keptWithAgency: kept };
  }
  // Weekends per nurse and who is far below her fair number (1.33.0): every
  // build, stored with the option so a later edit of a nurse does not change
  // what its card says.
  const share = weekendShareFigures(assignments, context);
  if (share)
    figures.weekendShare = withTradeRefusal(
      withWeekendReasons(share, assignments, context),
      weekendTrade,
    );
  // Holidays over twelve months (1.36.0), stored for the same reason.
  const holidays = holidayShareFigures(assignments, context);
  if (holidays)
    figures.holidayShare = withExchangeRefusal(holidays, weekendTrade);
  const score = roundScores(raw);
  const short = countShortShifts(assignments, context);
  const cover = countCoverFlags(assignments, context);
  const contract = contractHours(buildStateFrom(assignments, context), context);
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
    shortByRole: short.shortByRole,
    chargeMissing: cover.chargeMissing,
    supervisorMissing: cover.supervisorMissing,
    belowContract: belowContractOf(contract),
    contractHours: contract,
    coverGaps: {
      shortShifts: short.shortShifts,
      chargeMissing: cover.chargeMissing,
      supervisorMissing: cover.supervisorMissing,
    },
    costScore: raw.cost,
    weekendScore: raw.fairness,
    preferenceScore: raw.preference,
    preferenceMisses: raw.preferenceMisses,
    figures,
    pairsKey: pairsKeyOf(assignments),
    ...(rates ? { dollars: draftsDollars(assignments, context, rates) } : {}),
    ...(weekendTrade ? { weekendTrade } : {}),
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

/**
 * A generated result after the closing phase (`closingPhase`), and its list
 * of short shifts read from the new list. The same result when the phase
 * makes no move.
 */
function afterClosingPhase(
  result: GenerationResult,
  context: SchedulerContext,
  weights: WeightProfile,
): GenerationResult {
  const assignments = closingPhase(result.assignments, context, weights);
  if (comparePairs(result.assignments, assignments).identical) return result;
  return {
    assignments,
    understaffed: describeUnderstaffed(assignments, context),
  };
}

/**
 * The build picked as Fairness Optimized as it is shown (1.41.0): each shift a
 * per-diem nurse can take from a regular nurse past contract hours is given to
 * one (`settlePastContract`), and the schedule is measured again. `shown` is
 * `picked` itself when nothing moved. It is no worse than `picked` on any step
 * of the fairness order or on cover, so it still comes before every build of
 * the pool.
 */
function asShownInFairness(
  picked: VariantCandidate,
  context: SchedulerContext,
  rates: Map<string, CostStaff>,
) {
  const { assignments, moves } = settlePastContract(
    picked.assignments,
    context,
  );
  if (moves.length === 0) return { shown: picked, moves };
  const shown = measureCandidate(
    picked.source,
    assignments,
    describeUnderstaffed(assignments, context),
    context,
    rates,
    picked.figures.weekendLimit?.handedOff,
    picked.figures.finalFill,
    picked.weekendTrade,
  );
  return { shown, moves };
}

/** At most this many rounds of free exchanges and the closing phase on the baseline. */
const FREE_EXCHANGE_ROUNDS = 5;

/**
 * The baseline's last steps: the weekend exchanges that cost nothing
 * (`takeFreeFairnessExchanges`), then the closing phase (`closingPhase`), in
 * rounds. The closing phase moves shifts, weekend shifts included, so the free
 * sweep can find new exchanges on its result (measured 2026-12-13, with the
 * run step alone: on 14 of 26 builds of the default sample and the vacancy
 * roster, seeds 1 to 10 and 1 to 3, the exchanges took something after the
 * first round). Another round runs while the closing phase moved something,
 * at most `FREE_EXCHANGE_ROUNDS` rounds. The exchanges never make runs worse
 * (`weekend_runs`, compared in order: longest over, then staff over, then
 * weekends over), so a round's closing phase has only what the exchanges left
 * to break. Every round ends with the closing phase, so it stays the last
 * step that moves shifts.
 * `changed` counts the pairs every taken round changed; `reason` is the first
 * round's (null when it was taken), as before 1.24.0.
 */
async function freeExchangesAndRuns(
  generated: GenerationResult,
  context: SchedulerContext,
  breathe: () => Promise<void>,
): Promise<{
  result: GenerationResult;
  changed: number;
  reason: FreeExchangeRefusal | null;
}> {
  let current = generated;
  let changed = 0;
  let reason: FreeExchangeRefusal | null = null;
  for (let round = 0; round < FREE_EXCHANGE_ROUNDS; round++) {
    const free = takeFreeFairnessExchanges(current, context);
    if (round === 0) reason = free.reason;
    if (free.taken) changed += free.changed;
    await breathe();
    current = afterClosingPhase(free.result, context, BALANCED);
    // afterClosingPhase returns its input itself when it moved nothing; then
    // the exchanges have already seen this schedule.
    if (current === free.result) break;
    await breathe();
  }
  return { result: current, changed, reason };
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
  | "weekend_runs" // runs of weekends in a row worse (1.24.0)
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
 *  - the weekend measures are no worse (1.24.0 runs; 1.26.0 the closing
 *    phase's whole weekend goal): runs over the maximum (longest over, staff
 *    over, weekends over), then weekends over the limit (most on one nurse,
 *    total), then single-day weekends, compared lexicographically in that
 *    order (`compareGoalObjective("weekendRuns", ...)`);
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
    "baseline",
    given,
    balanced.understaffed,
    context,
  );
  const now = measureCandidate("baseline", swept, understaffed, context);
  if (!coversAsWellAs(now, was)) return kept("coverage");
  // The weekend measures may not get worse (1.24.0 runs; 1.26.0 also
  // weekends over the limit and single-day weekends, the closing phase's
  // weekend goal compared in its order): the weekend sweep judges weekend
  // share, which a batch can improve while giving a nurse a longer run, an
  // extra weekend or a lone Saturday.
  if (
    compareGoalObjective(
      "weekendRuns",
      closingObjectives(swept, context),
      closingObjectives(given, context),
    ) > 0
  )
    return kept("weekend_runs");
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

/** The numbers of a build that go in the audit entry, and whether it was in the pool. */
function candidateSummary(c: VariantCandidate, inPool: boolean) {
  return {
    inPool,
    assignmentCount: c.assignments.length,
    dollars: c.dollars ?? null,
    figures: c.figures,
    placesFilled: c.placesFilled,
    chargeCovered: c.chargeCovered,
    supervisorCovered: c.supervisorCovered,
    // What the pool is judged on (compareCoverage, 1.25.1).
    placesShort:
      c.shortByRole.rn +
      c.shortByRole.lvn +
      c.shortByRole.cna +
      c.shortByRole.anyRole,
    chargeMissing: c.chargeMissing,
    supervisorMissing: c.supervisorMissing,
    overtime: c.overtime,
    staffOvertime: c.staffOvertime,
    agency: c.agency,
    costScore: c.costScore,
    weekendScore: c.weekendScore,
    preferenceScore: c.preferenceScore,
    preferenceMisses: c.preferenceMisses,
    // Whether weekends were traded in this build, and why not when the
    // finished build would have been worse for it (1.33.0).
    weekendTrade: c.weekendTrade ?? null,
  };
}

/** The pairs a scenario row stores. */
function snapshotOf(c: VariantCandidate) {
  return c.assignments.map((a) => ({
    shiftId: a.shiftId,
    staffId: a.staffId,
    isChargeNurse: a.isChargeNurse,
    isOvertime: a.isOvertime,
  }));
}

/** The scores a scenario row stores, rounded. */
function storedScores(c: VariantCandidate) {
  return {
    overallScore: c.score.overall,
    coverageScore: c.score.coverage,
    fairnessScore: c.score.fairness,
    costScore: c.score.cost,
    preferenceScore: c.score.preference,
    skillMixScore: c.score.skillMix,
  };
}

/**
 * The description a stored row carries: a lead that says how it was chosen,
 * then the coverage sentence; for a Cost row that is not offered (it holds the
 * Fairness pick's schedule) the sentence that says so.
 */
function variantText(
  kind: "fair" | "cost",
  c: VariantCandidate,
  offered = true,
): string {
  if (!offered) return SAME_AS_FAIRNESS_SENTENCE;
  const lead =
    kind === "fair"
      ? "The fairest of the schedules built: staff overtime first, then preferences, then weekends."
      : COST_LEAD;
  return `${lead} ${coverageSentence(c.coverGaps)}`;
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

// ─── Write the Fairness pick's assignments to the assignment table ───────────
// Called inside the job's one write transaction (runLockedJob, step 4).

function writeAssignments(
  drafts: AssignmentDraft[],
  scheduleId: string,
): ClosedRequests {
  return db.transaction(() => {
    const closed = replaceAssignments(
      scheduleId,
      drafts.map((draft) => ({
        shiftId: draft.shiftId,
        staffId: draft.staffId,
        status: "assigned" as const,
        isChargeNurse: draft.isChargeNurse,
        isOvertime: draft.isOvertime,
        assignmentSource: "auto_generated" as const,
      })),
      GENERATED_AGAIN,
    );

    // Annual holiday ledger: rebuilt from the assignments just written, in the
    // same transaction. (Pre-v1.11.1 this inserted per draft and swallowed the
    // unique-index error, so a nurse who held a holiday in an earlier
    // generation kept the credit after regeneration gave it to someone else.)
    syncScheduleHolidayRows(scheduleId);
    return closed;
  });
}

/**
 * Throws when an assignment row of `scheduleId` names a shift, a nurse or a
 * schedule that does not exist. The job's foreign keys are checked at the commit
 * (see the write in runLockedJob); this check comes first, so the manager reads
 * what is wrong. The throw rolls the write back. Only this schedule's rows are
 * judged.
 */
function assertWrittenAssignmentsResolve(scheduleId: string): void {
  const broken = db.$client
    .prepare("PRAGMA foreign_key_check(assignment)")
    .all() as { rowid: number }[];
  if (broken.length === 0) return;
  const mine = new Set(
    db.$client
      .prepare("SELECT rowid FROM assignment WHERE schedule_id = ?")
      .pluck()
      .all(scheduleId) as number[],
  );
  const count = broken.filter((b) => mine.has(b.rowid)).length;
  if (count > 0)
    throw new NotGenerated(
      `Not generated: ${count} new assignment(s) name a nurse or shift that no longer exists. Generate again.`,
    );
}

/** A refusal the manager reads as it is written. */
class NotGenerated extends Error {}

/**
 * Throws when one of the two options puts a nurse on a day of a leave approved
 * since the generation read it (1.36.0; to-do 129b). Read inside the write
 * transaction, so no leave can be approved in between. Nothing is written: the
 * schedule and its options stay as they were, and a new generation covers those
 * days with somebody else. Dropping her shifts instead would leave places open
 * that another nurse could have taken.
 */
function assertNobodyOnNewLeave(
  options: readonly AssignmentDraft[][],
  context: SchedulerContext,
): void {
  const drafts = options.flat();
  const onLeave = approvedLeaveCheck([
    ...new Set(drafts.map((d) => d.staffId)),
  ]);
  const knownAtStart = (d: AssignmentDraft) =>
    context.staffLeaves.some(
      (l) =>
        l.staffId === d.staffId &&
        l.status === "approved" &&
        l.startDate <= d.date &&
        d.date <= l.endDate,
    );
  const names = new Set<string>();
  for (const d of drafts)
    if (onLeave(d.staffId, d.date) && !knownAtStart(d)) {
      const s = context.staffMap.get(d.staffId);
      names.add(s ? `${s.firstName} ${s.lastName}` : "a nurse");
    }
  if (names.size > 0)
    throw new NotGenerated(
      `Not generated: leave was approved for ${[...names].sort().join(", ")} while the schedule was being made. Nothing was changed. Generate again.`,
    );
}

// ─── The five builds ─────────────────────────────────────────────────────────

/** What the five ways of building a schedule are made from. */
interface FiveBuildsInput {
  scheduleId: string;
  /** What the builds read: with the record of earlier schedules, or without. */
  context: SchedulerContext;
  /** What every build is measured with: always with the record. */
  measured: SchedulerContext;
  costRates: Map<string, CostStaff>;
  seeds: { baseline: number; fairness: number; cost: number };
  source: (way: BuildWay) => BuildSource;
  /**
   * Reports that build `n` of these five starts, `percent` as for five builds
   * in all, and lets the server answer before it does.
   */
  progress: (percent: number, n: number) => Promise<void>;
}

/** The pause before the first build: the answer to the click and the page's first look. */
const FIRST_PAUSE_MS = 250;
/** Within a build the server is let to answer between two steps this long after the last time. */
const PAUSE_EVERY_MS = 500;

/**
 * The five builds of a run, by the same steps, with the same seeds and in the
 * same order whether or not the runs nurses arrive with are counted. The
 * generator itself sees the rates only in the two Cost builds (`hourlyRates`
 * on their context).
 */
async function makeFiveBuilds({
  scheduleId,
  context,
  measured,
  costRates,
  seeds,
  source,
  progress,
}: FiveBuildsInput) {
  // Both records as this set of builds reads them, for `generateSchedule`,
  // which makes a context of its own.
  const records = {
    fairnessHistory: context.fairnessHistory ?? null,
    laterWeekends: context.laterWeekends ?? null,
  };
  const { baseline: balancedSeed, fairness: fairSeed, cost: costSeed } = seeds;
  const hourlyRates = new Map<string, number | null>(
    [...costRates].map(([id, c]) => [id, c.hourlyRate]),
  );
  const costContext: SchedulerContext = { ...context, hourlyRates };
  const { recentWeekends } = context;
  // Every build ends with the weekend trade over six months, also one made
  // without them (finishWithBothTrades): its guard compares the finished
  // builds, and the cards may then say that no trade was possible.
  const tradeRecords = {
    fairnessHistory: measured.fairnessHistory,
    laterWeekends: measured.laterWeekends,
  };

  // (1) The baseline build: BALANCED weights, then the weekend exchanges
  // that cost nothing (same hours and no more overtime for everyone,
  // coverage kept, no preference lost; see takeFreeFairnessExchanges), then
  // the closing phase (closingPhase: missed preferences, runs of weekends,
  // quick turnarounds). It is the pool's coverage reference and its first
  // member.
  let made = 0;
  let answered = 0;
  const step = async (percent: number) => {
    await progress(percent, ++made);
    answered = performance.now();
  };
  // Between two steps of a build, when the last pause is a while ago. It only
  // waits: every step reads what the one before it returned, as without it.
  const breathe = async () => {
    if (performance.now() - answered < PAUSE_EVERY_MS) return;
    await yieldToEventLoop();
    answered = performance.now();
  };
  await step(10);
  // The closing phase runs after the free exchanges, not before them
  // (`callerRunsClosingPhase`): the exchanges then see the build they saw
  // before 1.24.0, and the closing phase stays the last step that moves
  // shifts. Breaking runs first changed which exchanges were found and left
  // a nurse with more unmet preferences (docs/KNOWN-TRAPS.md).
  const balancedGenerated = generateSchedule(
    scheduleId,
    BALANCED,
    1500,
    undefined,
    balancedSeed,
    { callerRunsClosingPhase: true, ...records, recentWeekends },
  );
  await breathe();
  const freeExchanges = await freeExchangesAndRuns(
    balancedGenerated,
    context,
    breathe,
  );
  await breathe();
  // The build ends with the final fill (fillOpenGaps, 1.27.0: an open place
  // a person is free and legal for is filled, by repair's own steps) and
  // the charge flag (ensureChargeFlags, 1.25.1), as every build does; its
  // list of short shifts is read again when either changes anything.
  // Before them, the weekend trade (1.33.0), kept only when the finished
  // build is no worse for it (finishWithBothTrades). `balancedResult`, the
  // baseline without the trade, is what the two derived builds start from:
  // each makes its own trades at its own end, so each is compared with the
  // build it would have been, and no trade here can make them worse.
  const balancedEnded = finishWithBothTrades(
    freeExchanges.result.assignments,
    context,
    measured,
    BALANCED,
    (closed) => {
      const fill = emptyFinalFill();
      const assignments = ensureChargeFlags(
        fillOpenGaps(closed, context, BALANCED.costPolicy, fill),
        context,
      );
      return { assignments, fill };
    },
  );
  const balancedResult = balancedEnded.plain;
  const baseline = measureCandidate(
    source("baseline"),
    balancedEnded.result.assignments,
    balancedEnded.result.assignments === freeExchanges.result.assignments
      ? freeExchanges.result.understaffed
      : describeUnderstaffed(balancedEnded.result.assignments, context),
    measured,
    costRates,
    undefined,
    balancedEnded.result.fill,
    balancedEnded.outcome,
  );

  const fairnessBuilds = async () => {
    // (2) The Fairness own run: the full pipeline (construction, repair,
    // local search, sweeps, levelling) under FAIR weights and its own seed.
    await step(45);
    const fairOwnRun = generateSchedule(
      scheduleId,
      FAIR,
      1500,
      undefined,
      fairSeed,
      { ...records, tradeRecords, recentWeekends },
    );
    const fairOwn = measureCandidate(
      source("fairness own run"),
      fairOwnRun.assignments,
      fairOwnRun.understaffed,
      measured,
      costRates,
      fairOwnRun.weekendHandOffs,
      fairOwnRun.finalFill,
      fairOwnRun.weekendTrade,
    );

    // (3) The Fairness build derived from the baseline: the guarded Fairness
    // sweep (guardedFairnessSweep: no exchange that adds a missed preference,
    // none that adds overtime; since the baseline takes the free exchanges
    // itself, it usually finds nothing more), then overtime relief, the step
    // that gives staff overtime to agency where agency can take it, the
    // agency pass, levelling and relief in turn (levelAndRelieve), and the
    // closing phase (closingPhase). Kept
    // beside the own run because an independent FAIR run can produce a worse
    // weekend distribution (its high preference weight honours avoidWeekends
    // flags and concentrates weekends on fewer staff); starting from the
    // baseline avoids that.
    //
    // No local-search pass is run here (v1.7.10). The 300-iteration pass with
    // FAIR weights (added v1.7.5) was harmful after v1.7.9:
    // staffConsecWeekendDelta made the local-search accept far more swaps
    // under FAIR's high consecutiveWeekends weight, but FAIR's preference
    // weight (2.0) simultaneously moved avoidWeekends nurses below their
    // weekend minimum — a shortfall the scoring function has no penalty for
    // and the sweep had no signal to repair. Since v1.7.9 the sweep's
    // computeSwapDeltaPenalty already includes staffConsecWeekendDelta, so
    // consecutive-weekend streak repair under FAIR's consecutiveWeekends: 15.0
    // weight is handled by the sweep directly.
    await step(53);
    const fairSwept = guardedFairnessSweep(balancedResult.assignments, context);
    recomputeOvertimeFlags(fairSwept, context.priorAssignments ?? []);
    const fairRelieved = relieveOvertime(fairSwept, context, FAIR);
    recomputeOvertimeFlags(fairRelieved, context.priorAssignments ?? []);
    const fairHanded = replaceStaffOvertimeWithAgency(fairRelieved, context);
    recomputeOvertimeFlags(fairHanded, context.priorAssignments ?? []);
    const fairAgency = replaceAgencyShifts(fairHanded, context, FAIR);
    recomputeOvertimeFlags(fairAgency, context.priorAssignments ?? []);
    // Last before the charge flag, as in generateSchedule: a regular nurse
    // still over the weekend limit gives a whole weekend to per-diem, a
    // regular nurse with room, or agency (handOffExtraWeekends).
    // The weekend trade before it, as in generateSchedule.
    const fairClosed = closingPhase(
      levelAndRelieve(fairAgency, context, FAIR),
      context,
      FAIR,
    );
    await breathe();
    const fairEnded = finishWithBothTrades(
      fairClosed,
      context,
      measured,
      FAIR,
      (closed) => {
        const handOff = handOffExtraWeekends(closed, context, FAIR);
        const fill = emptyFinalFill();
        const assignments = ensureChargeFlags(
          replaceStaffOvertimeWithAgency(
            fillOpenGaps(handOff.assignments, context, FAIR.costPolicy, fill),
            context,
            true,
          ),
          context,
        );
        return { assignments, handedOff: handOff.handedOff, fill };
      },
    );
    const fairFinal = fairEnded.result.assignments;
    const fairDerived = measureCandidate(
      source("fairness derived"),
      fairFinal,
      describeUnderstaffed(fairFinal, context),
      measured,
      costRates,
      fairEnded.result.handedOff,
      fairEnded.result.fill,
      fairEnded.outcome,
    );
    return [fairOwn, fairDerived];
  };
  const fairBuilds = await fairnessBuilds();

  // (4) The Cost own run: the full pipeline under COST_OPTIMIZED weights,
  // its own seed and the rates, constructed with BALANCED weights (the
  // greedy's job is a well-distributed feasible schedule; a high OT weight
  // at that stage depletes low-hour staff early and paradoxically creates
  // more structural OT — the cost personality is applied in the local
  // search and sweeps).
  await step(65);
  const costOwnRun = generateSchedule(
    scheduleId,
    COST_OPTIMIZED,
    1500,
    BALANCED,
    costSeed,
    { hourlyRates, ...records, tradeRecords, recentWeekends },
  );
  const costOwn = measureCandidate(
    source("cost own run"),
    costOwnRun.assignments,
    costOwnRun.understaffed,
    measured,
    costRates,
    undefined,
    costOwnRun.finalFill,
    costOwnRun.weekendTrade,
  );

  // (5) The Cost build derived from the baseline: overtimeReductionSweep and
  // weekendRedistributionSweep under COST_OPTIMIZED weights (OT=3.0,
  // agency=5.0, float=2.0) with the rates, then overtime relief, the agency
  // pass, levelling and relief in turn (levelAndRelieve), and the closing
  // phase (closingPhase). Under dollars
  // the agency pass may give an agency shift to a staff nurse as an extra
  // shift (up to the 60-hour rule) when that is cheaper, so this build may
  // hold more overtime than the baseline; the picks judge it on the
  // fairness order and dollars like any other build.
  await step(73);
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
  const costRelieved = relieveOvertime(costSwept, costContext, COST_OPTIMIZED);
  recomputeOvertimeFlags(costRelieved, context.priorAssignments ?? []);
  const costAgency = replaceAgencyShifts(
    costRelieved,
    costContext,
    COST_OPTIMIZED,
  );
  recomputeOvertimeFlags(costAgency, context.priorAssignments ?? []);
  const costClosed = closingPhase(
    levelAndRelieve(costAgency, costContext, COST_OPTIMIZED),
    costContext,
    COST_OPTIMIZED,
  );
  await breathe();
  const costEnded = finishWithBothTrades(
    costClosed,
    costContext,
    { ...measured, hourlyRates },
    COST_OPTIMIZED,
    (closed) => {
      const fill = emptyFinalFill();
      const assignments = ensureChargeFlags(
        fillOpenGaps(closed, costContext, COST_OPTIMIZED.costPolicy, fill),
        context,
      );
      return { assignments, fill };
    },
  );
  const costFinal = costEnded.result.assignments;
  const costDerived = measureCandidate(
    source("cost derived"),
    costFinal,
    describeUnderstaffed(costFinal, context),
    measured,
    costRates,
    undefined,
    costEnded.result.fill,
    costEnded.outcome,
  );

  return {
    builds: [baseline, ...fairBuilds, costOwn, costDerived],
    freeExchanges,
  };
}

// ─── Main runner ──────────────────────────────────────────────────────────────

/**
 * Runs the full generation job in the background: five builds, one pool, two
 * picks, two stored rows (Fairness Optimized and Cost Optimized).
 * Called via setImmediate after the API returns the job ID.
 *
 * Phases:
 *  0–10%   Setup
 *  10–82%  The five builds (baseline, Fairness own run and derived, Cost own
 *          run and derived)
 *  82–85%  The pool and the two picks
 *  85–100% One transaction: replace the schedule's assignments, holiday-ledger
 *          rows and two option rows, and write the audit log. Until then the
 *          previous draft stays as it was; a failed run leaves it in place.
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
export function reasonNotToRun(
  jobId: string,
  scheduleId: string,
): string | null {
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

/** The seed of a run nobody gave one: from the schedule's unit and dates. */
function baseSeedOf(scheduleId: string): number {
  const row = db
    .select({
      unit: schedule.unit,
      startDate: schedule.startDate,
      endDate: schedule.endDate,
    })
    .from(schedule)
    .where(eq(schedule.id, scheduleId))
    .get();
  if (!row)
    throw new NotGenerated("Not generated: the schedule no longer exists.");
  return baseSeedFor(row);
}

async function runLockedJob(
  jobId: string,
  scheduleId: string,
  opts?: { seed?: number },
): Promise<void> {
  const reason = reasonNotToRun(jobId, scheduleId);
  if (reason) {
    const refusal = failureWords(jobId, reason);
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

    setProgress(jobId, 5, "Reading staff and shifts");
    // The answer to the click goes out before the work starts. The run pauses
    // here, before every build and between the long steps of one, so that status
    // polls and pages are answered (yieldToEventLoop); safe because the
    // generation lock keeps any other job out meanwhile.
    await yieldToEventLoop();

    // ── 0. Seed generation ────────────────────────────────────────────────
    // One base seed per job; three build seeds derived from it, in this order
    // (the baseline first, so its schedule for a given seed never depends on
    // the others). Record baseSeed in the audit log — sufficient to reproduce
    // all of them. It comes from the unit and the dates (base-seed.ts, 1.40.0),
    // so the same data gives the same schedule and cards on every press;
    // opts.seed (tests) replaces it.
    const baseSeed = opts?.seed ?? baseSeedOf(scheduleId);
    const seedGen = mulberry32(baseSeed);
    const balancedSeed = Math.floor(seedGen() * 0x7fffffff);
    const fairSeed = Math.floor(seedGen() * 0x7fffffff);
    const costSeed = Math.floor(seedGen() * 0x7fffffff);

    // ── 1. Build context once (shared across all five builds) ─────────────
    // The schedule's previous draft (its assignments, its two stored options
    // and its holiday-ledger rows) stays in place until the new one is
    // written in one transaction (step 4), so a failed run leaves it as it
    // was. No build reads those rows: the context drops this schedule's own
    // assignments, the outside rows skip this schedule, the record of earlier
    // schedules never reads this one and ends the day before it starts (the
    // count of earlier weekends seven days before), and nothing in the builds
    // reads the stored options or the holiday ledger (docs/KNOWN-TRAPS.md,
    // "Two cards").
    const context = buildSchedulerContext(scheduleId);
    // It holds the one record of earlier schedules and the weekends of later
    // ones, loaded here.

    // ── 2. The five builds ────────────────────────────────────────────────
    // Built by the same steps, with the same seeds and in the same order as
    // before the two-card design. Nothing is written to the schedule until the
    // picks are made (step 4): no build reads this schedule's own assignments
    // (the context starts empty, the outside rows skip this schedule).
    //
    // Every build is measured with the rates, so each carries its dollars
    // (null when somebody's hours are uncosted). The rates are read once, for
    // the whole roster. The generator itself sees them only in the two Cost
    // builds (`hourlyRates` on their context).
    const costRates = loadCostStaff(context.staffList.map((s) => s.id));

    // When a nurse arrives with a run of weekends from an earlier schedule,
    // the five are made a second time without counting it (1.34.1). Passing
    // her over for one weekend, among nurses who were equal at that moment,
    // sends the rest of the build another way, and on a tight unit that way
    // can end with a shift without a charge nurse, more overtime or more
    // missed preferences; nothing at the moment of the choice can tell. So
    // the finished schedules are compared: every build is measured with the
    // runs counted, and the pool and the one fairness order (cover, then
    // overtime, then preferences, then weekends) decide between the ten.
    // Fairness is therefore never worse than it would have been without the
    // record on any step above weekends in a row.
    // The same goes for the weekends over six months, which steer the
    // placement too (1.35.0): the second five are made without them, and when
    // nurses also arrive with a run, a third set counts the runs alone. The
    // builds of those two sets are the builds of 1.34.2, tie-break and trade
    // included, each with the six-month trade tried on top (1.35.1): neither
    // card is then worse than without the six-month share on any step above
    // it. The third set is always whole (1.36.0): however good the fairest of
    // the ten, a build left out could still equal it on the gap and be better
    // on a step after.
    const history = context.fairnessHistory;
    // The same for the weekends that wait for a nurse in a later schedule that
    // exists already (1.37.3): counting them further than the 7 days after the
    // end turns nurses away in the same manner, so the builds without the
    // records are there to be compared with. They still see those 7 days.
    const active = context.staffList.filter((s) => s.isActive);
    const earlierRun = active.some(
      (s) => incomingRun(history, s.id).length > 0,
    );
    const laterRun = active.some(
      (s) => outgoingRun(context.laterWeekends, s.id).length > 0,
    );
    const arrivesWithRun = earlierRun || laterRun;
    const placesByShare = weekendTargets(context).size > 0;
    const again = placesByShare || arrivesWithRun;
    const third = placesByShare && arrivesWithRun;
    const total = third ? 15 : again ? 10 : 5;
    const seeds = {
      baseline: balancedSeed,
      fairness: fairSeed,
      cost: costSeed,
    };
    const reportFrom =
      (first: number) => async (percent: number, n: number) => {
        const share = (percent - 10) / (82 - 10);
        const build = first + n;
        setProgress(
          jobId,
          Math.round(10 + ((first + share * 5) / total) * (82 - 10)),
          `Building schedule ${build} of ${total}`,
        );
        await yieldToEventLoop(build === 1 ? FIRST_PAUSE_MS : undefined);
      };
    const counted = await makeFiveBuilds({
      scheduleId,
      context,
      measured: context,
      costRates,
      seeds,
      source: (way) => way,
      progress: reportFrom(0),
    });
    const { freeExchanges } = counted;
    const builds = [...counted.builds];
    // The builds without the six-month share: on the runs or on nothing.
    const withoutShare = async (
      fairnessHistory: FairnessHistory | undefined,
      suffix: RunsLeftOut | typeof SHARE_NOT_COUNTED,
    ) => {
      const made = await makeFiveBuilds({
        scheduleId,
        context: {
          ...context,
          fairnessHistory,
          laterWeekends: fairnessHistory ? context.laterWeekends : undefined,
          recentWeekends: recentWeekends(
            history!,
            context.unitConfig?.schedulePeriodWeeks ?? 6,
          ),
        },
        measured: context,
        costRates,
        seeds,
        source: (way) => `${way}${suffix}`,
        progress: reportFrom(builds.length),
      });
      builds.push(...made.builds);
    };
    if (again) await withoutShare(undefined, runsLeftOut(earlierRun, laterRun));
    if (third)
      await withoutShare({ ...history!, shareOff: true }, SHARE_NOT_COUNTED);

    // ── 3. The pool and the two picks ─────────────────────────────────────
    // The pool: the best-covered builds (1.25.1, coverage before fairness):
    // those whose total gaps (places short plus shifts without a charge nurse
    // plus ICU/ER shifts without an RN supervisor; coverageGaps) equal the
    // smallest of the five, one per set of (shift, nurse) pairs, in build
    // order. Equal totals with a different mix are all in.
    // The baseline is in it only when it is among them; the pool is never
    // empty.
    // Fairness Optimized is the pool's first build on the one fairness order
    // (staff overtime, then preferences, then weekends; ties to the cheaper,
    // then the baseline). Cost Optimized is its cheapest build, offered when
    // it costs at least $50 less than the Fairness pick; an offered Cost pick
    // is therefore always behind the Fairness pick on the order. A build may
    // be the Cost pick only when it covers no less than the Fairness pick (no
    // more places short of any kind, no more shifts without a charge nurse
    // or supervisor; costRefusal, 1.25.1); when the only cheaper builds
    // cover less, Cost is not offered, with its own reason. A build that
    // gives a nurse below contract fewer hours than the Fairness pick is
    // offered only when no cheaper build cuts nobody, and then with those
    // nurses recorded (1.28.0, the founder's option B; applying it needs a
    // reason). Without dollars for every build, Cost is chosen on the cost
    // score by the rule without dollars. See eligiblePool, pickFairest and
    // decideCost in @/lib/scenarios/variants.
    setProgress(jobId, 82, "Choosing the fairest and the cheapest");
    await yieldToEventLoop();
    const pool = eligiblePool(builds);
    // Then, on the Fairness pick alone, a per-diem nurse goes before a regular
    // nurse past contract (1.41.0). After the pick, so the builds, the pool and
    // the pick are what they were; before the Cost decision, so its saving is
    // judged against the schedule shown. The build as picked stays a schedule
    // Cost may offer: it is as fair or less fair, and cheaper by the
    // difference between a per-diem and a part-time hour.
    const picked = pickFairest(pool);
    const { shown: fairest, moves: perDiemMoves } = asShownInFairness(
      picked,
      context,
      costRates,
    );
    const costPool = fairest === picked ? pool : [...pool, fairest];
    // Cost is the cheapest of all of them, the builds that do not count the runs
    // included (1.34.2: left out, the card could cost more than a cheaper build
    // that was no less fair on overtime and preferences).
    const costDecision = decideCost(costPool, fairest);
    const cheapest = costDecision.pick;
    const cuts = costDecision.cuts;

    // ── 4. Write the run: one transaction ─────────────────────────────────
    // Everything the run stores is written together, here, after the builds:
    // the old assignments, options and holiday-ledger rows go, and the
    // Fairness pick's assignments, its holiday-ledger rows, the schedule's
    // status, the two option rows and the two audit entries come in. A throw
    // anywhere in it rolls all of it back, so a failed regeneration leaves the
    // previous draft and its options exactly as they were.
    setProgress(jobId, 85, "Saving the two options");

    // A Cost row that is not offered holds the Fairness pick's schedule,
    // scores and figures, with the reason.
    const costStored = cheapest ?? fairest;
    // Not offered: when the build Cost would have been on price alone covers
    // less than the Fairness pick (costRefusal, 1.25.1), that is the reason;
    // otherwise the reason from the Fairness pick's own measure.
    const costVerdict = {
      offered: cheapest !== null,
      notOfferedReason: costDecision.reason,
    };
    const refused = costDecision.refused;
    // An offered Cost pick that cuts nurses below contract stores them with
    // its figures (1.28.0): the card names them and applying it needs a
    // reason. Every Cost row stores what it was judged on (1.32.9), for the
    // card's words when pay rates are filled in later.
    const pastContract = pastContractHours(fairest.assignments, context);
    const fairFigures: FairnessFigures = {
      ...shownFigures(fairest, context),
      ...(pastContract.length > 0 ? { pastContract } : {}),
    };
    const extraHours =
      cheapest &&
      extraContractHours(
        cheapest.assignments,
        fairest.assignments,
        context,
        (id) => costRates.get(id)?.hourlyRate,
      );
    const costFigures: FairnessFigures = {
      ...(cheapest ? shownFigures(cheapest, context) : fairFigures),
      ...(extraHours ? { extraHours } : {}),
      ...(cuts.length > 0 ? { contractCuts: cuts } : {}),
      pickedOn: poolHasDollars(costPool) ? "price" : "counts",
    };
    // The nurses' names for the change log, whose lists are in the card's order.
    const nameOf = (id: string) => {
      const p = context.staffMap.get(id);
      return p ? `${p.firstName} ${p.lastName}` : id;
    };
    const cutNames = Object.fromEntries(
      cuts.map((c) => [c.staffId, nameOf(c.staffId)]),
    );
    const named = <N extends { staffId: string }>(list: readonly N[]) =>
      list.map((n) => ({ ...n, name: nameOf(n.staffId) }));
    const namesOf = (list: readonly { staffId: string }[]) =>
      Object.fromEntries(list.map((n) => [n.staffId, nameOf(n.staffId)]));
    const pastNote = pastContractNote(fairFigures, namesOf(pastContract));
    const extraNote = extraHoursNote(
      costFigures,
      namesOf(extraHours?.nurses ?? []),
    );
    const cutsListed = sortedContractCuts(cuts, cutNames);

    // Check for unexplained understaffing in the schedule written: shifts that
    // are short without any documented hard-rule reason AND despite enough
    // available staff. A non-empty list indicates a scheduler logic bug (not a
    // constraint or shortage issue).
    const suspicious = checkForUnexplainedUnderstaffing(
      fairest.understaffed,
      context,
    );

    const now = new Date().toISOString();
    const inPool = new Set<VariantCandidate>(pool);
    const candidates = Object.fromEntries(
      builds.map((c) => [c.source, candidateSummary(c, inPool.has(c))]),
    ) as Partial<Record<BuildSource, ReturnType<typeof candidateSummary>>>;

    // Foreign keys stay on; their check waits for the commit, so that a new
    // assignment naming a nurse or shift that is gone is reported in words
    // (`assertWrittenAssignmentsResolve`). What swap requests, callouts and open
    // shifts name is kept as history (`replaceAssignments`, 1.32.10).
    const closedRequests = db.transaction(() => {
      db.$client.pragma("defer_foreign_keys = ON");
      assertNobodyOnNewLeave(
        [fairest.assignments, costStored.assignments],
        context,
      );
      db.delete(scenario).where(eq(scenario.scheduleId, scheduleId)).run();
      // Replaces the old assignments with the Fairness pick and rebuilds this
      // schedule's holiday-ledger rows from it (dropping the old run's).
      const closed = writeAssignments(fairest.assignments, scheduleId);
      assertWrittenAssignmentsResolve(scheduleId);
      db.update(schedule)
        .set({ status: "draft", updatedAt: new Date().toISOString() })
        .where(eq(schedule.id, scheduleId))
        .run();

      // ── 5. The two rows (Fairness selected, Cost a draft alternative) ─
      db.insert(scenario)
        .values({
          scheduleId,
          name: SCENARIO_NAMES.fair,
          description: variantText("fair", fairest),
          ...storedScores(fairest),
          assignmentSnapshot: snapshotOf(fairest),
          fairnessFigures: fairFigures,
          offered: null,
          notOfferedReason: null,
          hardViolations: [],
          softViolations: [],
          status: "selected",
        })
        .run();
      db.insert(scenario)
        .values({
          scheduleId,
          name: SCENARIO_NAMES.cost,
          description: variantText("cost", costStored, cheapest !== null),
          ...storedScores(costStored),
          assignmentSnapshot: snapshotOf(costStored),
          fairnessFigures: costFigures,
          ...costVerdict,
          hardViolations: [],
          softViolations: [],
          status: "draft",
        })
        .run();

      // ── 6. Audit log entries (one per row) ────────────────────────────
      db.insert(exceptionLog)
        .values({
          entityType: "schedule",
          entityId: scheduleId,
          action: "schedule_auto_generated",
          description:
            `Fairness Optimized schedule auto-generated: ${fairest.assignments.length} assignments, ` +
            `${fairest.short.shortShifts} shifts short of a required role, ` +
            `${fairest.coverGaps.chargeMissing} shifts without a charge nurse, ` +
            `${fairest.coverGaps.supervisorMissing} ICU/ER shifts without an RN supervisor` +
            (suspicious.length > 0
              ? `, ${suspicious.length} SUSPICIOUS understaffed (possible scheduler bug — check suspiciousUnderstaffing in newState)`
              : "") +
            // Regular nurses' Saturday or Sunday days off that gave way
            // (1.26.0), in the card's words.
            (weekendDaysOffLine(fairest.figures)
              ? `. ${weekendDaysOffLine(fairest.figures)}`
              : "") +
            // Weekends of nurses over the limit given to per-diem, other
            // staff or agency (handOffExtraWeekends), in the card's words.
            (weekendHandOffLine(fairest.figures)
              ? `. ${weekendHandOffLine(fairest.figures)}`
              : "") +
            // Weekend shifts kept with agency for the weekend limits.
            (weekendKeptWithAgencyLine(fairest.figures)
              ? `. ${weekendKeptWithAgencyLine(fairest.figures)}`
              : "") +
            // A charge nurse or supervisor added to a full shift in the
            // final check (1.27.1), in the card's words.
            (finalFillLine(fairest.figures)
              ? `. ${finalFillLine(fairest.figures)}`
              : "") +
            // Shifts past contract given to per-diem nurses, and who is still
            // past contract, in the card's words (1.41.0).
            (perDiemMoves.length > 0
              ? `. ${perDiemMoves.length} ${perDiemMoves.length === 1 ? "shift" : "shifts"} past contract hours given to per-diem nurses`
              : "") +
            (pastNote ? `. ${noteText(pastNote)}` : ""),
          newState: {
            variant: "fair",
            storedCandidate: fairest.source,
            assignmentCount: fairest.assignments.length,
            understaffedCount: fairest.understaffed.length,
            shortShifts: fairest.short.shortShifts,
            shortPlaces: fairest.short.shortPlaces,
            chargeMissing: fairest.coverGaps.chargeMissing,
            supervisorMissing: fairest.coverGaps.supervisorMissing,
            scores: fairest.score,
            baseSeed,
            seeds,
            // Assignments the baseline build holds through the weekend
            // exchanges that cost nothing (takeFreeFairnessExchanges; two per
            // exchange); 0 = none were taken.
            freeExchangeAssignments: freeExchanges.changed,
            freeExchangeRefusal: freeExchanges.reason,
            // Empty array = scheduler is working correctly.
            // Non-empty = shifts were under-filled without a documented reason despite
            // having enough staff — investigate validate-output.ts for the root cause.
            suspiciousUnderstaffingCount: suspicious.length,
            suspiciousUnderstaffing: suspicious.length > 0 ? suspicious : [],
            // Every build, by source: its six figures, dollars and whether it
            // was in the pool.
            candidates,
            // The shifts moved from nurses past contract to per-diem nurses
            // on the build picked, and the numbers of the schedule after them
            // (1.41.0; none and null when nothing moved: it is then the build
            // `storedCandidate` as listed).
            perDiemMoves: perDiemMoves.map((m) => ({
              ...m,
              from: nameOf(m.from),
              to: nameOf(m.to),
            })),
            asShown:
              fairest === picked ? null : candidateSummary(fairest, false),
            pastContract: named(pastContract),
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
          description: cheapest
            ? (cuts.length > 0
                ? "Cost Optimized offered with contract cuts"
                : "Cost Optimized offered") +
              `: ${cheapest.assignments.length} assignments` +
              (finalFillLine(cheapest.figures)
                ? `. ${finalFillLine(cheapest.figures)}`
                : "") +
              // The nurses it gives fewer hours while below contract
              // (1.28.0), every one of them, in the card's words.
              (cuts.length > 0
                ? `. ${contractCutsHeading(cuts)} ` +
                  cutsListed
                    .map((c) => contractCutLine(c, cutNames))
                    .join("; ") +
                  "."
                : "") +
              // Whom it gives more hours past contract (1.41.0).
              (extraNote
                ? `${cuts.length > 0 ? " " : ". "}${noteText(extraNote)}`
                : "")
            : `Cost Optimized not offered: ${notOfferedSentence(costVerdict.notOfferedReason!)}`,
          newState: {
            variant: "cost",
            storedCandidate: costStored.source,
            ...costVerdict,
            assignmentCount: costStored.assignments.length,
            understaffedCount: costStored.understaffed.length,
            shortShifts: costStored.short.shortShifts,
            scores: costStored.score,
            baseSeed,
            seeds,
            dollars: costStored.dollars ?? null,
            fairnessDollars: fairest.dollars ?? null,
            // The build refused as the Cost pick because it covers less
            // (1.25.1), with what it would have cost; null when none was.
            refusedCandidate: refused
              ? { source: refused.source, dollars: refused.dollars ?? null }
              : null,
            // The nurses the offered Cost pick cuts below contract, with
            // their hours and names (1.28.0); empty when none.
            contractCuts: named(cutsListed),
            // Whom it gives more hours past contract than the Fairness
            // schedule (1.41.0); empty when nobody.
            extraHours: named(extraHours?.nurses ?? []),
            // The nurses each pool build cuts below contract against the
            // Fairness pick (cutBelowContract, by id; 1.28.0): what the
            // Cost decision read. Kept here, not with the builds in the
            // Fairness entry, because it depends on the Fairness pick.
            cutsBySource: Object.fromEntries(
              pool.map((c) => [c.source, cutBelowContract(c, fairest)]),
            ),
          },
          performedBy: "system",
          createdAt: now,
        })
        .run();

      // ── 7. Mark job complete ────────────────────────────────────────────
      // In the same transaction (1.40.1): a job says "Done" exactly when its
      // schedule was saved, also when the server stops right after.
      const allUnderstaffed: UnderstaffedShift[] = fairest.understaffed.map(
        (u) => ({ ...u, variant: "fair" }),
      );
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
      return closed;
    });
    // The schedule is saved: a notice that cannot be sent does not undo that.
    try {
      tellClosedRequests(closedRequests);
    } catch (err) {
      console.error("[generate] could not tell the nurses", err);
    }
  } catch (err) {
    console.error("[generate] job failed", err);
    db.update(generationJob)
      .set({
        status: "failed",
        // The page shows this text: never the database driver's own words.
        error: failureWords(
          jobId,
          err instanceof Error && err.name === "SqliteError"
            ? "The schedule could not be saved. Nothing was changed. Generate again."
            : err instanceof NotGenerated
              ? err.message
              : GENERATION_FAILED,
        ),
        completedAt: new Date().toISOString(),
      })
      .where(eq(generationJob.id, jobId))
      .run();
  } finally {
    jobEnded(jobId, scheduleId);
  }
}
