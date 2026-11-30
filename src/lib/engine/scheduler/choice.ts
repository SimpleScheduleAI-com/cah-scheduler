/**
 * The one order in which candidates are preferred for a place.
 *
 * Used wherever the generator picks a new person: construction (greedy),
 * repair's direct fill and back-fill, and the overtime sweep's replacement
 * pass. Each step is a tier: the preferred group wins when it is not empty,
 * otherwise the step changes nothing, so a non-empty input never narrows to
 * nothing (coverage always wins: a preference is never a reason to leave a
 * place empty).
 *
 * Not called from isSwapValid, softPenalty or the local-search swap loop.
 */
import { getWeekStart, isWeekend } from "@/lib/date/week";
import type { ShiftInfo, StaffInfo } from "@/lib/engine/rules/types";
import type { CostPolicy, SchedulerContext } from "./types";
import type { SchedulerState } from "./state";
import {
  buildTargets,
  periodInfo,
  weeklyContractHours,
  withinContract,
  type PeriodInfo,
} from "./contract";

/** Per-generation inputs, built once per call and reused for every place. */
export interface ChoiceInputs {
  targets: Map<string, number>;
  period: PeriodInfo;
}

export function choiceInputs(context: SchedulerContext): ChoiceInputs {
  return { targets: buildTargets(context), period: periodInfo(context) };
}

/** True when the nurse prefers this shift type or has no preference ("any" or none). */
export function shiftPreferenceFits(
  staff: StaffInfo,
  shift: ShiftInfo,
): boolean {
  const preferred = staff.preferences?.preferredShift;
  return !preferred || preferred === "any" || preferred === shift.shiftType;
}

/** The preferred group when it is not empty, otherwise the list as given. */
function tier(list: StaffInfo[], keep: (s: StaffInfo) => boolean): StaffInfo[] {
  const preferred = list.filter(keep);
  return preferred.length > 0 ? preferred : list;
}

/**
 * How far a staff nurse may be taken into overtime before an agency nurse is
 * preferred: one extra 12-hour shift on top of a 36-hour week (founder's call,
 * 2026-11-29). An extra shift costs about $600 at the sample rates (8 of its 12
 * hours at time and a half); an agency RN costs about $1,020.
 */
export const OVERTIME_BEFORE_AGENCY_MAX_HOURS = 48;

/**
 * Where a candidate stands in the cost order for this shift (lower first).
 * "Staff" is anyone who is not agency: full-time, part-time, float, per-diem.
 * Hours are read from `state` (other units' shifts included).
 *
 * "balanced" (and "cost", which uses the same tiers for now):
 *  0 staff whose week stays at 40 hours or under with it;
 *  1 staff whose week stays at OVERTIME_BEFORE_AGENCY_MAX_HOURS or under (one
 *    extra shift);
 *  2 an agency nurse whose week stays at 40 hours or under;
 *  3 a weekend-exempt nurse on a weekend shift, at 40 hours or under (she is
 *    the last resort after any other nurse who could work without overtime,
 *    but still before heavier overtime);
 *  4 everyone else (staff past the limit, agency in overtime, a weekend-exempt
 *    nurse in overtime on a weekend).
 *
 * "fairness": agency comes before any staff overtime, so tiers 1 and 2 swap:
 *  0 staff with no overtime; 1 agency with no overtime; 2 staff up to
 *  OVERTIME_BEFORE_AGENCY_MAX_HOURS; 3 and 4 as above.
 */
export function costTier(
  staff: StaffInfo,
  shift: ShiftInfo,
  state: SchedulerState,
  policy: CostPolicy = "balanced",
): number {
  const week = state.getWeeklyHours(staff.id, shift.date) + shift.durationHours;
  const noOvertime = week <= 40;
  const fairness = policy === "fairness";
  if (staff.employmentType === "agency") {
    return noOvertime ? (fairness ? 1 : 2) : 4;
  }
  if (staff.weekendExempt && isWeekend(shift.date)) return noOvertime ? 3 : 4;
  if (noOvertime) return 0;
  if (week > OVERTIME_BEFORE_AGENCY_MAX_HOURS) return 4;
  return fairness ? 2 : 1;
}

/**
 * The cost order, written once: the candidates in the lowest costTier present,
 * in input order. A non-empty input never narrows to nothing (coverage wins:
 * overtime and agency are used only when nobody cheaper can work). Used for
 * the charge place and the ICU/ER supervisor (construction and repair), the
 * repair back-fills, and the agency pass; a role place uses preferForPlace;
 * the overtime sweep's replacement pass filters and orders by costTier. The
 * order comes from the weight profile's cost policy (see costTier).
 */
export function preferByCost(
  candidates: StaffInfo[],
  shift: ShiftInfo,
  state: SchedulerState,
  policy: CostPolicy = "balanced",
): StaffInfo[] {
  if (candidates.length <= 1) return candidates;
  const tiers = candidates.map((s) => costTier(s, shift, state, policy));
  const lowest = Math.min(...tiers);
  return candidates.filter((_, i) => tiers[i] === lowest);
}

/**
 * The cost order for a role place (construction and repair's direct fill):
 * the lowest cost group, then the lowest license rank inside it (`rankOf`:
 * overRank, 0 for the exact role). One exception to costTier, under "balanced"
 * and "cost": a higher license working an extra shift (group 1) comes after an
 * exact-role agency nurse with no overtime. The extra shift is the cheaper
 * choice only against agency of her own role: an RN on overtime in a CNA place
 * costs more than an agency CNA and uses up the RN's hours for RN and charge
 * places. Under "fairness" agency is already before every extra shift (tier 1
 * before tier 2), so a higher license on an extra shift simply stays in tier 2.
 */
export function preferForPlace(
  candidates: StaffInfo[],
  shift: ShiftInfo,
  state: SchedulerState,
  rankOf: (s: StaffInfo) => number,
  policy: CostPolicy = "balanced",
): StaffInfo[] {
  if (candidates.length <= 1) return candidates;
  const keyed = candidates.map((s) => {
    const tier = costTier(s, shift, state, policy);
    const rank = rankOf(s);
    const higherLicenseOnExtraShift =
      policy !== "fairness" && tier === 1 && rank > 0;
    return { s, rank, group: higherLicenseOnExtraShift ? 2.5 : tier };
  });
  const group = Math.min(...keyed.map((k) => k.group));
  const inGroup = keyed.filter((k) => k.group === group);
  const rank = Math.min(...inGroup.map((k) => k.rank));
  return inGroup.filter((k) => k.rank === rank).map((k) => k.s);
}

/** Weeks (Monday to Sunday) in which her assignments in `state` total more than 40 hours. */
function weeksOverForty(staffId: string, state: SchedulerState): number {
  const hoursByWeek = new Map<string, number>();
  for (const a of state.getStaffAssignments(staffId)) {
    const week = getWeekStart(a.date);
    hoursByWeek.set(week, (hoursByWeek.get(week) ?? 0) + a.durationHours);
  }
  let weeks = 0;
  for (const hours of hoursByWeek.values()) if (hours > 40) weeks++;
  return weeks;
}

/**
 * Spreads unavoidable extra shifts. When every candidate is staff (not agency)
 * and would pass 40 hours this week with `shift`, keeps those with the fewest
 * weeks over 40 hours so far in `state`; among them, those whose week now
 * (without this shift) is furthest below, or least above, her weekly contract
 * (smallest `weekHours - weeklyContractHours` first). Otherwise, and for a
 * single candidate, returns the list unchanged: this only decides who takes an
 * extra shift that someone must take. Never narrows a non-empty list to
 * nothing.
 */
export function spreadExtraShifts(
  candidates: StaffInfo[],
  shift: ShiftInfo,
  state: SchedulerState,
): StaffInfo[] {
  if (candidates.length <= 1) return candidates;
  const allExtra = candidates.every(
    (s) =>
      s.employmentType !== "agency" &&
      state.getWeeklyHours(s.id, shift.date) + shift.durationHours > 40,
  );
  if (!allExtra) return candidates;

  const fewestWeeks = candidates.map((s) => weeksOverForty(s.id, state));
  const lowestWeeks = Math.min(...fewestWeeks);
  const fewest = candidates.filter((_, i) => fewestWeeks[i] === lowestWeeks);

  const gap = (s: StaffInfo) =>
    state.getWeeklyHours(s.id, shift.date) - weeklyContractHours(s);
  const smallest = Math.min(...fewest.map(gap));
  return fewest.filter((s) => gap(s) === smallest);
}

/**
 * Narrows `candidates` (already hard-rule eligible and already inside one role
 * tier) by the design's preferences, in order: extra shifts spread
 * (spreadExtraShifts), weekend-exempt staff last
 * on weekend shifts, within contract, shift preference fits, and charge-
 * qualified nurses held back only when one is already on the shift.
 */
export function narrowForPlace(
  candidates: StaffInfo[],
  shift: ShiftInfo,
  state: SchedulerState,
  context: SchedulerContext,
  inputs: ChoiceInputs,
): StaffInfo[] {
  if (candidates.length <= 1) return candidates;
  let list = spreadExtraShifts(candidates, shift, state);

  if (isWeekend(shift.date)) {
    list = tier(list, (s) => !s.weekendExempt);
  }
  list = tier(list, (s) =>
    withinContract(s, shift, state, inputs.targets, inputs.period),
  );
  list = tier(list, (s) => shiftPreferenceFits(s, shift));

  const chargeAlready = state
    .getShiftAssignments(shift.id)
    .some((a) => context.staffMap.get(a.staffId)?.isChargeNurseQualified);
  if (chargeAlready) {
    list = tier(list, (s) => !s.isChargeNurseQualified);
  }
  return list;
}

/**
 * The same for the charge place: the cost order (preferByCost), within
 * contract, shift preference fits, Level 5 before Level 4.
 *
 * The charge place is not spread (spreadExtraShifts is not called here): on the
 * short-roster gate (fair-hours.test.ts, seeds 1-3) spreading it lost one
 * filled place and one charge shift, because charge-capable nurses are scarce
 * and which of them takes the extra shift decides later charge coverage.
 */
export function narrowForCharge(
  candidates: StaffInfo[],
  shift: ShiftInfo,
  state: SchedulerState,
  _context: SchedulerContext,
  inputs: ChoiceInputs,
  policy: CostPolicy = "balanced",
): StaffInfo[] {
  if (candidates.length <= 1) return candidates;
  let list = candidates;

  list = preferByCost(list, shift, state, policy);
  list = tier(list, (s) =>
    withinContract(s, shift, state, inputs.targets, inputs.period),
  );
  list = tier(list, (s) => shiftPreferenceFits(s, shift));
  list = tier(list, (s) => s.icuCompetencyLevel === 5);
  return list;
}
