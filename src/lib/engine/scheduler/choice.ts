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
import {
  addDays,
  getWeekStart,
  getWeekendId,
  isWeekend,
  utcDayOfWeek,
} from "@/lib/date/week";
import {
  splitMisses,
  weekendDayOffMiss,
} from "@/lib/scenarios/preference-misses";
import type { ShiftInfo, StaffInfo } from "@/lib/engine/rules/types";
import { shiftCostFor } from "@/lib/cost/labor-cost";
import type { CostPolicy, SchedulerContext } from "./types";
import type { SchedulerState } from "./state";
import { endsOnLeave } from "./night-before-leave";
import {
  buildTargets,
  isRegularStaff,
  periodInfo,
  weeklyContractHours,
  withinContract,
  type PeriodInfo,
} from "./contract";

/** Per-generation inputs, built once per call and reused for every place. */
export interface ChoiceInputs {
  targets: Map<string, number>;
  period: PeriodInfo;
  /** Set by the final fill only (finalFillInputs). */
  avoidNightBeforeLeave?: boolean;
}

export function choiceInputs(context: SchedulerContext): ChoiceInputs {
  return { targets: buildTargets(context), period: periodInfo(context) };
}

/**
 * The inputs of the final fill (fillOpenGaps): the same, and between nurses the
 * order of choice leaves equal, one for whom the shift does not end on the
 * first day of her leave comes first (1.32.0). Construction and repair do not
 * ask: tried there, one ICU shift ended without its charge nurse
 * (docs/DECISIONS.md, 2026-12-22); the closing phase moves those nights.
 */
export function finalFillInputs(context: SchedulerContext): ChoiceInputs {
  return { ...choiceInputs(context), avoidNightBeforeLeave: true };
}

/**
 * What the "cost" policy needs to rank candidates in dollars: the context (its
 * hourlyRates) and the contract inputs. Passed as the last argument of
 * preferByCost and preferForPlace; without it, or without rates, "cost" is
 * "balanced".
 */
export interface CostChoice {
  context: SchedulerContext;
  inputs: ChoiceInputs;
}

/**
 * The rates the dollar order reads: the context's hourlyRates under the "cost"
 * policy, otherwise null (every other policy, and a run without rates).
 */
export function costRatesFor(
  policy: CostPolicy,
  context: SchedulerContext,
): Map<string, number | null> | null {
  return policy === "cost" ? (context.hourlyRates ?? null) : null;
}

/** The rate on file as a usable number, null when there is none (or it is not finite). */
export function rateOf(
  rates: Map<string, number | null>,
  staffId: string,
): number | null {
  const rate = rates.get(staffId);
  return typeof rate === "number" && Number.isFinite(rate) ? rate : null;
}

/**
 * What this shift costs if `staff` works it: her rate, the shift's hours and
 * her hours already in the shift's week (`state`, other units included) through
 * the one cost rule (shiftCostFor). Null when she has no rate.
 */
export function shiftCostOf(
  staff: StaffInfo,
  shift: ShiftInfo,
  state: SchedulerState,
  rates: Map<string, number | null>,
): number | null {
  const cost = shiftCostFor(
    rateOf(rates, staff.id),
    shift.durationHours,
    state.getWeeklyHours(staff.id, shift.date),
  );
  return cost && Number.isFinite(cost.cost) ? cost.cost : null;
}

/**
 * The candidates whose shift costs the fewest dollars (within 1 cent, so a tie
 * keeps everyone in it), in input order. When any candidate has no rate the
 * list is returned unchanged: an unknown rate is not a dear one, so no one is
 * dropped for it (dollarRatesFor is how the callers keep this case on the
 * Balanced order). Never narrows a non-empty list to nothing.
 */
export function cheapestByDollars(
  candidates: StaffInfo[],
  shift: ShiftInfo,
  state: SchedulerState,
  rates: Map<string, number | null>,
): StaffInfo[] {
  const priced = candidates.map((s) => ({
    s,
    cost: shiftCostOf(s, shift, state, rates),
  }));
  if (priced.some((p) => p.cost === null)) return candidates;
  const lowest = Math.min(...priced.map((p) => p.cost!));
  return priced.filter((p) => p.cost! <= lowest + 0.01 + 1e-9).map((p) => p.s);
}

/**
 * The "cost" policy's choice for a place, in dollars: candidates that are not a
 * weekend-exempt nurse on a weekend (all of them when only such are left).
 * Among those, the staff with no overtime (week at 40 hours or under with the
 * shift: costTier 0, or 3 for a weekend-exempt nurse when only such are left)
 * keep Balanced's shape when there are any: the lowest license rank (`rankOf`,
 * for a role place), then those within contract, otherwise the cheapest shift
 * (cheapestByDollars). Only when every candidate is overtime or agency do the
 * dollars come first: the cheapest shift, then the lowest license rank.
 */
function dollarChoice(
  candidates: StaffInfo[],
  shift: ShiftInfo,
  state: SchedulerState,
  rates: Map<string, number | null>,
  cost: CostChoice,
  rankOf?: (s: StaffInfo) => number,
): StaffInfo[] {
  const weekend = isWeekend(shift.date);
  const list = tier(candidates, (s) => !(s.weekendExempt && weekend));
  const lowestRank = (l: StaffInfo[]) => {
    if (!rankOf) return l;
    const lowest = Math.min(...l.map(rankOf));
    return l.filter((s) => rankOf(s) === lowest);
  };
  const noOvertime = list.filter((s) => {
    const t = costTier(s, shift, state);
    return t === 0 || t === 3;
  });
  if (noOvertime.length === 0) {
    return lowestRank(cheapestByDollars(list, shift, state, rates));
  }
  const exact = lowestRank(noOvertime);
  const within = exact.filter((s) =>
    withinContract(s, shift, state, cost.inputs.targets, cost.inputs.period),
  );
  return within.length > 0
    ? within
    : cheapestByDollars(exact, shift, state, rates);
}

/**
 * The rates when the dollar order decides a choice among `candidates`: the
 * "cost" policy, rates on the context, and EVERY candidate with a (finite)
 * rate. Otherwise null, and the choice uses the Balanced order (an unrated
 * candidate is not treated as the dearest). The one place that decides this.
 */
export function dollarRatesFor(
  candidates: StaffInfo[],
  policy: CostPolicy,
  context: SchedulerContext,
): Map<string, number | null> | null {
  const rates = costRatesFor(policy, context);
  return rates && candidates.every((s) => rateOf(rates, s.id) !== null)
    ? rates
    : null;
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

/** The last step of the order of choice, in the final fill only (finalFillInputs). */
function preferNotBeforeLeave(
  list: StaffInfo[],
  shift: ShiftInfo,
  context: SchedulerContext,
  inputs: ChoiceInputs,
): StaffInfo[] {
  if (!inputs.avoidNightBeforeLeave) return list;
  return tier(list, (s) => !endsOnLeave(s.id, shift, context.staffLeaves));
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
 * "balanced" (and "cost" where it has no rates to rank by, see preferByCost):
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
 * repair back-fills, the agency pass and overtime relief; a role place uses
 * preferForPlace; the overtime sweep's replacement pass filters and orders by
 * costTier, or under dollars orders by this function's groups. The order
 * comes from the weight profile's cost policy (see costTier).
 *
 * Under "cost", with `cost` given, `cost.context.hourlyRates` present and every
 * candidate with a rate, dollars enter the order (dollarChoice): among staff
 * with no overtime a nurse within contract first, otherwise the cheapest shift;
 * when everyone is overtime or agency, the cheapest shift. Otherwise "cost" is
 * "balanced".
 */
export function preferByCost(
  candidates: StaffInfo[],
  shift: ShiftInfo,
  state: SchedulerState,
  policy: CostPolicy = "balanced",
  cost?: CostChoice,
): StaffInfo[] {
  if (candidates.length <= 1) return candidates;
  const rates = cost && dollarRatesFor(candidates, policy, cost.context);
  if (cost && rates) return dollarChoice(candidates, shift, state, rates, cost);
  const tiers = candidates.map((s) => costTier(s, shift, state, policy));
  const lowest = Math.min(...tiers);
  return candidates.filter((_, i) => tiers[i] === lowest);
}

/**
 * The cost order for a role place (construction and repair's direct fill):
 * the lowest cost group, then the lowest license rank inside it (`rankOf`:
 * overRank, 0 for the exact role). One exception to costTier, under "balanced"
 * (and "cost" where it ranks by tiers): a higher license working an extra shift
 * (not agency, week over 40 hours and at most OVERTIME_BEFORE_AGENCY_MAX_HOURS)
 * comes after an exact-role agency nurse with no overtime. The extra shift is
 * the cheaper choice only against agency of her own role: an RN on overtime in
 * a CNA place costs more than an agency CNA and uses up the RN's hours for RN
 * and charge places. Under "fairness" agency is already before every extra
 * shift (tier 1 before tier 2), so a higher license on an extra shift simply
 * stays in tier 2.
 *
 * Under "cost" with rates (see preferByCost) dollarChoice decides and the
 * exception does not apply. Among staff with no overtime the shape is
 * Balanced's (the lowest license rank, then within contract, then the cheapest
 * shift), so an RN within contract does not take a CNA place from a CNA with
 * no overtime. When everyone is overtime or agency, dollars rank an RN on
 * overtime in a CNA place against an agency CNA, and the lowest license rank
 * breaks a tie.
 */
export function preferForPlace(
  candidates: StaffInfo[],
  shift: ShiftInfo,
  state: SchedulerState,
  rankOf: (s: StaffInfo) => number,
  policy: CostPolicy = "balanced",
  cost?: CostChoice,
): StaffInfo[] {
  if (candidates.length <= 1) return candidates;
  const rates = cost && dollarRatesFor(candidates, policy, cost.context);
  if (cost && rates) {
    return dollarChoice(candidates, shift, state, rates, cost, rankOf);
  }
  const keyed = candidates.map((s) => {
    const tier = costTier(s, shift, state, policy);
    const rank = rankOf(s);
    const week = state.getWeeklyHours(s.id, shift.date) + shift.durationHours;
    const higherLicenseOnExtraShift =
      policy !== "fairness" &&
      rank > 0 &&
      s.employmentType !== "agency" &&
      !(s.weekendExempt && isWeekend(shift.date)) &&
      week > 40 &&
      week <= OVERTIME_BEFORE_AGENCY_MAX_HOURS;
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
 * tier) by the design's preferences, in order: weekend-exempt staff last on
 * weekend shifts, extra shifts spread among those left (spreadExtraShifts),
 * within contract, shift preference fits, and charge-qualified nurses held
 * back only when one is already on the shift. In the final fill, last, a nurse
 * whose leave does not start as the shift ends (preferNotBeforeLeave).
 */
export function narrowForPlace(
  candidates: StaffInfo[],
  shift: ShiftInfo,
  state: SchedulerState,
  context: SchedulerContext,
  inputs: ChoiceInputs,
): StaffInfo[] {
  if (candidates.length <= 1) return candidates;
  let list = candidates;

  if (isWeekend(shift.date)) {
    list = tier(list, (s) => !s.weekendExempt);
  }
  list = spreadExtraShifts(list, shift, state);
  list = tier(list, (s) =>
    withinContract(s, shift, state, inputs.targets, inputs.period),
  );
  list = tier(list, (s) => shiftPreferenceFits(s, shift));
  list = preferWeekendRoom(list, shift, state, context);

  const chargeAlready = state
    .getShiftAssignments(shift.id)
    .some((a) => context.staffMap.get(a.staffId)?.isChargeNurseQualified);
  if (chargeAlready) {
    list = tier(list, (s) => !s.isChargeNurseQualified);
  }
  return preferNotBeforeLeave(list, shift, context, inputs);
}

/**
 * The same for the charge place: the cost order (preferByCost), within
 * contract, shift preference fits, Level 5 before Level 4, and in the final
 * fill a nurse whose leave does not start as the shift ends.
 *
 * The charge place is not spread (spreadExtraShifts is not called here). What
 * was observed: on the short-roster gate (fair-hours.test.ts, seeds 1-3)
 * spreading the charge place, at any position, lost one filled place and one
 * charge shift.
 */
export function narrowForCharge(
  candidates: StaffInfo[],
  shift: ShiftInfo,
  state: SchedulerState,
  context: SchedulerContext,
  inputs: ChoiceInputs,
  policy: CostPolicy = "balanced",
): StaffInfo[] {
  if (candidates.length <= 1) return candidates;
  let list = candidates;

  list = preferByCost(list, shift, state, policy, { context, inputs });
  list = tier(list, (s) =>
    withinContract(s, shift, state, inputs.targets, inputs.period),
  );
  list = tier(list, (s) => shiftPreferenceFits(s, shift));
  list = preferWeekendRoom(list, shift, state, context);
  list = tier(list, (s) => s.icuCompetencyLevel === 5);
  return preferNotBeforeLeave(list, shift, context, inputs);
}

/**
 * True when `staff` already works the other day of this shift's weekend on the
 * same shift type (day+day or night+night): giving her this shift makes the
 * weekend a pair and adds no weekend to anybody (1.26.0). Weekend-exempt
 * nurses, and nurses who asked to avoid weekends (an ordinary preference the
 * pair never beats), are never preferred for it.
 */
export function makesWeekendPair(
  staff: StaffInfo,
  shift: ShiftInfo,
  state: SchedulerState,
): boolean {
  if (!isWeekend(shift.date) || staff.weekendExempt) return false;
  if (staff.preferences?.avoidWeekends) return false;
  const saturday = getWeekendId(shift.date);
  const other =
    utcDayOfWeek(shift.date) === 6 ? addDays(saturday, 1) : saturday;
  if (!state.hasWorkedDate(staff.id, other)) return false;
  return state
    .getStaffAssignments(staff.id)
    .some(
      (a) =>
        a.date === other &&
        a.shiftType === shift.shiftType &&
        a.shiftId !== shift.id,
    );
}

/**
 * True when this weekend shift costs `staff` nothing against the weekend
 * measures (1.26.0): it makes a pair (no new weekend), or she is not held to
 * the limit (per-diem, agency), or it opens a weekend that keeps her within
 * the unit's weekend limit (weekends-worked.ts; the limit as the context
 * stores it) and within the weekends-in-a-row maximum, and she has not asked
 * to avoid weekends.
 */
export function hasWeekendRoom(
  staff: StaffInfo,
  shift: ShiftInfo,
  state: SchedulerState,
  context: Pick<SchedulerContext, "unitConfig">,
): boolean {
  if (makesWeekendPair(staff, shift, state)) return true;
  if (!isRegularStaff(staff)) return true;
  if (staff.weekendExempt || staff.preferences?.avoidWeekends) return false;
  const saturday = getWeekendId(shift.date);
  const works = (sat: string) =>
    state.hasWorkedDate(staff.id, sat) ||
    state.hasWorkedDate(staff.id, addDays(sat, 1));
  if (works(saturday)) return true; // a weekend she already works
  const limit = Math.max(1, context.unitConfig?.weekendShiftsRequired ?? 3);
  if (state.getWeekendCount(staff.id) + 1 > limit) return false;
  const max = Math.max(1, context.unitConfig?.maxConsecutiveWeekends ?? 2);
  let run = 1;
  for (let i = 1; i <= max && works(addDays(saturday, -7 * i)); i++) run++;
  for (let i = 1; i <= max && works(addDays(saturday, 7 * i)); i++) run++;
  return run <= max;
}

/**
 * True when this shift misses none of `staff`'s ordinary preferences (shift
 * type, a day off, avoid weekends; a regular, non-exempt nurse's Saturday or
 * Sunday day off is not ordinary: it gives way, `weekendDayOffMiss`).
 */
export function noOrdinaryMiss(
  staff: StaffInfo,
  shift: Pick<ShiftInfo, "date" | "shiftType">,
): boolean {
  return (
    splitMisses(
      staff.preferences,
      shift.date,
      shift.shiftType,
      isRegularStaff(staff) && !staff.weekendExempt,
    ).ordinary === 0
  );
}

/**
 * The weekend tiers of the order of choice (1.26.0), after the shift-type
 * preference: nurses with room for this weekend shift (hasWeekendRoom) first,
 * then among them preferThePair. Neither tier ever keeps a nurse whose
 * ordinary preference this shift misses over one whose it does not (1.27.0):
 * a nurse with an ordinary miss on the shift (a per-diem nurse who avoids
 * weekends, say) gets no room or pair advantage; scoring weighs her then.
 */
function preferWeekendRoom(
  list: StaffInfo[],
  shift: ShiftInfo,
  state: SchedulerState,
  context: Pick<SchedulerContext, "unitConfig">,
): StaffInfo[] {
  if (!isWeekend(shift.date) || list.length <= 1) return list;
  return preferThePair(
    tier(
      list,
      (s) =>
        noOrdinaryMiss(s, shift) && hasWeekendRoom(s, shift, state, context),
    ),
    shift,
    state,
  );
}

/**
 * Whoever works the weekend works Saturday and Sunday together (founder,
 * 2026-12-19): among candidates already in the same cost tier, within
 * contract and fitting their shift type, a nurse who would make the weekend a
 * pair comes first; among those, one for whom this day is not a preferred
 * Saturday/Sunday day off. A strong preference, never a rule: a nurse who
 * cannot take the second day (leave, rest, her own days in a row, hours) is
 * not a candidate at all, and the list is never narrowed to nothing. A
 * regular nurse's weekend day off gives way here because the alternative is a
 * weekend opened for somebody else (a single day she did not ask for).
 */
function preferThePair(
  list: StaffInfo[],
  shift: ShiftInfo,
  state: SchedulerState,
): StaffInfo[] {
  if (!isWeekend(shift.date) || list.length <= 1) return list;
  const pairs = tier(
    list,
    (s) => noOrdinaryMiss(s, shift) && makesWeekendPair(s, shift, state),
  );
  if (pairs === list) return list;
  return tier(
    pairs,
    (s) =>
      weekendDayOffMiss(
        s.preferences,
        shift.date,
        isRegularStaff(s) && !s.weekendExempt,
      ) === 0,
  );
}
