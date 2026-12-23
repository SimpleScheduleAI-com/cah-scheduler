import type {
  StaffInfo,
  ShiftInfo,
  UnitConfig,
} from "@/lib/engine/rules/types";
import type { AssignmentDraft, WeightProfile } from "./types";
import { SchedulerState, addDays, getWeekendId, utcDayOfWeek } from "./state";
import { weekdayName } from "@/lib/date/week";
import { isICUUnit } from "./eligibility";
import { canSupervise } from "@/lib/staffing/qualifications";
import { isRegularStaff, weeklyContractHours } from "./contract";
import {
  preferenceChecks,
  splitMisses,
  weekendDayOffMiss,
} from "@/lib/scenarios/preference-misses";

/** The pair's bonus, times the weekend weight (section 3c). */
export const PAIR_BONUS = 1.5;
/** A regular nurse's Saturday/Sunday day off, times the weekend weight (below a weekend over the limit, 0.4). */
export const WEEKEND_DAY_OFF = 0.3;

/**
 * One weekend still owed to her fair number over six months, times the weekend
 * weight, and how many of them count (1.35.0). On Fairness (weight 3) 0.165 a
 * weekend and at most 0.495, on the other weights (1) at most 0.165. As a
 * number that is more than 8 hours over 40 (0.333), and more than a missed
 * Saturday/Sunday day off (0.9) when two shifts move, so it is never added to
 * them (1.35.2): it is kept apart (`PenaltyParts.share`) and read only between
 * choices that are equal on overtime and on missed preferences
 * (`pickByPenalty`; `judged` in local-search.ts).
 */
export const OWED_WEEKEND = 0.055;
export const OWED_WEEKENDS_COUNTED = 3;

/** A penalty, with what is owed from earlier schedules kept apart. */
export interface PenaltyParts {
  base: number;
  /** 0 or below; read only between choices equal on overtime and preferences. */
  share: number;
}

/**
 * True when the weekend of `saturday`, with the weekends she works just before
 * and after it, makes a run longer than the unit's maximum.
 */
function inRunOverMaximum(
  staffId: string,
  saturday: string,
  state: SchedulerState,
  unitConfig: UnitConfig | null,
): boolean {
  const max = Math.max(1, unitConfig?.maxConsecutiveWeekends ?? 2);
  return state.weekendRunWith(staffId, saturday, max) > max;
}

/**
 * Computes the soft-rule penalty score for assigning `staffInfo` to `shiftInfo`
 * given the current scheduler state.
 *
 * Lower score = better candidate.
 * Negative values are valid and used to incentivize needed assignments
 * (e.g., weekends for staff below their minimum).
 */
export function softPenalty(...args: Parameters<typeof penaltyParts>): number {
  const { base, share } = penaltyParts(...args);
  return base + share;
}

/** `softPenalty` in its two parts. */
export function penaltyParts(
  staffInfo: StaffInfo,
  shiftInfo: ShiftInfo,
  state: SchedulerState,
  weights: WeightProfile,
  currentShiftAssignments: AssignmentDraft[],
  staffMap: Map<string, StaffInfo>,
  isChargeCandidate: boolean,
  unitConfig: UnitConfig | null,
  weekendTargets: ReadonlyMap<string, number> = new Map(),
  publicHolidays: string[] = [],
  precomputedHolidayAvg?: number,
  recentWeekends?: ReadonlyMap<string, number>,
): PenaltyParts {
  let penalty = 0;
  let share = 0;

  // ── 1. Overtime ─────────────────────────────────────────────────────────────
  // Exclude this shift's own hours from the weekly total so that re-scoring
  // an existing assignment (already in state) does not double-count its
  // duration. In the greedy phase the candidate is not yet in state, so
  // excluding shiftInfo.id that isn't there has no effect — behaviour unchanged.
  const weekHours = state.getWeeklyHoursExcluding(
    staffInfo.id,
    shiftInfo.date,
    shiftInfo.id,
  );
  const fteTargetHours =
    (staffInfo.preferences?.maxHoursPerWeek ?? 40) * staffInfo.fte;
  const newTotal = weekHours + shiftInfo.durationHours;

  if (newTotal > 40) {
    // Hours above 40 = overtime (high penalty)
    const otHours = newTotal - Math.max(40, weekHours);
    penalty += weights.overtime * (otHours / 12); // normalise per 12-h shift
  } else if (newTotal > fteTargetHours && fteTargetHours < 40) {
    // Hours above FTE target but still ≤40 = extra (low penalty)
    const extraHours = newTotal - Math.max(fteTargetHours, weekHours);
    if (extraHours > 0) penalty += weights.overtime * 0.3 * (extraHours / 12);
  }

  // Capacity-spreading bonus: give a small incentive to prefer the nurse furthest
  // below her own weekly contract. Acts as a tiebreaker that mirrors real
  // charge-nurse behaviour ("ask whoever has worked the least this week") — the
  // role tiers and the choice order (choice.ts) do the real ordering.
  // Measured against the nurse's contract (max(contract, 12) keeps a tiny FTE from
  // inflating the ratio), not against 40. Staff with no contract (per_diem, agency)
  // get no bonus. Coefficient (0.1) is unchanged: at most 0.15 points on Balanced,
  // against 0.75 for a shift-type mismatch.
  const contractHours = weeklyContractHours(staffInfo);
  if (contractHours > 0) {
    const remaining = Math.max(0, contractHours - weekHours);
    penalty -=
      weights.overtime * 0.1 * (remaining / Math.max(contractHours, 12));
  }

  // The weekend this shift is on, and whether she already works its other day.
  const dayOfWeek = utcDayOfWeek(shiftInfo.date);
  const isWeekendShift = dayOfWeek === 0 || dayOfWeek === 6;
  const regular = isRegularStaff(staffInfo);
  const saturday = isWeekendShift ? getWeekendId(shiftInfo.date) : "";
  const otherDay = !isWeekendShift
    ? ""
    : dayOfWeek === 6
      ? addDays(saturday, 1)
      : saturday;
  const worksOtherDay =
    isWeekendShift && state.hasWorkedDate(staffInfo.id, otherDay);
  // Rescoring a row already in the state sees its own date: only the other
  // day says the weekend was already hers before this shift.
  const worksThisWeekend =
    isWeekendShift && state.worksWeekendDay(staffInfo.id, otherDay);
  const pairsSameType =
    worksOtherDay &&
    state
      .getStaffAssignments(staffInfo.id)
      .some(
        (a) =>
          a.date === otherDay &&
          a.shiftType === shiftInfo.shiftType &&
          a.shiftId !== shiftInfo.id,
      );

  // ── 2. Preference mismatch ──────────────────────────────────────────────────
  if (staffInfo.preferences) {
    const { preferredShift, preferredDaysOff, avoidWeekends } =
      staffInfo.preferences;

    if (
      preferredShift &&
      preferredShift !== "any" &&
      preferredShift !== shiftInfo.shiftType
    ) {
      penalty += weights.preference * 0.5;
    }

    // Read in UTC, as the preference count does (preference-misses.ts).
    // A regular nurse's Saturday or Sunday day off gives way when honouring
    // it costs another nurse a weekend (founder, 2026-12-19): it weighs less
    // than a weekend over the limit (section 3) and nothing when she already
    // works the other day of this weekend (the pair, section 3c), so the
    // weekend terms decide; among nurses it costs nothing it still steers
    // away from her.
    if (preferredDaysOff.includes(weekdayName(shiftInfo.date))) {
      if (
        weekendDayOffMiss(
          staffInfo.preferences,
          shiftInfo.date,
          regular && !staffInfo.weekendExempt,
        )
      ) {
        if (!worksOtherDay) penalty += weights.weekendCount * WEEKEND_DAY_OFF;
      } else {
        penalty += weights.preference * 0.7;
      }
    }

    if (avoidWeekends) {
      const d = utcDayOfWeek(shiftInfo.date);
      if (d === 0 || d === 6) penalty += weights.preference * 0.6;
    }
  }

  // ── 3. Weekends against the limit (1.26.0) ─────────────────────────────────
  // A weekend is Saturday + Sunday (weekends-worked.ts). A shift on a weekend
  // she already works adds no weekend: no count term (section 3c rewards the
  // pair instead). Otherwise her weekends in this period (state.getWeekendCount:
  // this schedule and other units inside the period) are compared with the
  // limit for this period (the unit's number scaled, unitConfig as
  // buildSchedulerContext stored it): under it a bonus, at or over it a
  // penalty that grows with every weekend over. Weekends of earlier schedules
  // are never compared with this period's limit (until 1.25.1 they were, which
  // put every nurse with any history over it from the first day): they set her
  // target here.
  // UTC day-of-week — local getDay() shifts a day back on servers west of UTC
  if (isWeekendShift && !staffInfo.weekendExempt && !worksThisWeekend) {
    const weekendCount = state.getWeekendCount(staffInfo.id);
    const required = Math.max(1, unitConfig?.weekendShiftsRequired ?? 3);
    if (weekendCount < required) {
      // Below the limit: a bonus so weekends go to nurses with room first
      penalty -= weights.weekendCount * 0.5;
    } else {
      // At or above the limit: this shift would be a weekend over it
      const excess = weekendCount - required;
      penalty += weights.weekendCount * (0.4 + excess * 0.3);
    }
    // Weekends over six months (1.35.0): the further she is below what she
    // should work in this schedule (weekendTargets), the sooner it is hers.
    const owed = (weekendTargets.get(staffInfo.id) ?? 0) - weekendCount;
    share -=
      weights.weekendCount *
      OWED_WEEKEND *
      Math.min(OWED_WEEKENDS_COUNTED, Math.max(0, owed));
    // Without the six-month share: a tie-break on the weekends just before.
    penalty +=
      weights.weekendCount * 0.05 * (recentWeekends?.get(staffInfo.id) ?? 0);
  }

  // ── 3c. The pair (1.26.0) ────────────────────────────────────────────────────
  // Whoever works the weekend works Saturday and Sunday together (founder,
  // 2026-12-19): a nurse who works the other day of this weekend on the same
  // shift type gets a bonus larger than the room-under-the-limit bonus, so the
  // second day goes to her before it opens a weekend for somebody else.
  // No bonus when this weekend is part of a run longer than the unit allows:
  // the pair must never pay for a run (local search weighed two bonuses
  // against one run penalty and built a run of five weekends under the
  // Balanced and Cost weights). Nor may it pay for an ordinary preference
  // missed or an hour of overtime (the coordinator's order check,
  // 2026-12-19): under the Fairness weights the bonus (4.5) outweighed a
  // shift-type miss (1.0) and an overtime shift (0.5), and ordinary misses
  // rose on stress rosters. A Saturday/Sunday day off that gives way is not
  // ordinary (section 2).
  const ordinaryMissHere =
    isWeekendShift &&
    splitMisses(
      staffInfo.preferences,
      shiftInfo.date,
      shiftInfo.shiftType,
      regular && !staffInfo.weekendExempt,
    ).ordinary > 0;
  if (
    isWeekendShift &&
    !staffInfo.weekendExempt &&
    pairsSameType &&
    !ordinaryMissHere &&
    newTotal <= 40 &&
    !inRunOverMaximum(staffInfo.id, saturday, state, unitConfig)
  ) {
    penalty -= weights.weekendCount * PAIR_BONUS;
  }

  // ── 3a. Weekend-exempt deterrent ─────────────────────────────────────────────
  // Product decision (Jun 2026): weekendExempt is a quota exemption, not a hard
  // ban — but assigning these staff to weekends is a soft violation. A positive
  // penalty (scaled by the preference weight) makes them the LAST resort: any
  // non-exempt alternative scores better, yet a critically short weekend shift
  // can still be covered. Mirrored post-hoc by the weekend-exempt evaluator.
  if (isWeekendShift && staffInfo.weekendExempt) {
    penalty += weights.preference * 1.5;
  }

  // ── 3b. Consecutive weekend penalty ─────────────────────────────────────────
  // Penalise assigning a weekend shift that would push this staff member's
  // consecutive-weekend streak past the unit maximum (default 2).
  //
  // The quota gate (weekendCount >= required) was removed in v1.7.5. With the
  // FAIR weight now at 15.0, the streak-3 penalty (15 × 1.0 = 15 pts) far
  // outweighs the quota-fill bonus from Section 3 (−1.5 pts), so the penalty
  // wins decisively. Keeping the gate silenced this weight during the greedy
  // phase — streaks of 4–5 consecutive weekends formed before quota was ever
  // reached, and the local search had no signal to repair them. Removing the
  // gate lets the penalty fire from the very first consecutive-weekend violation
  // regardless of quota status.
  //
  // For BALANCED (weight=1.0) the net effect at streak=3 is +0.5 (1.0 penalty
  // − 0.5 quota bonus), a mild deterrence that does not break quota filling.
  //
  // Implementation: bounded backward/forward checks, each an O(1) Set lookup
  // (state.weekendRunWith, which also sees the weekends of earlier schedules),
  // not the O(n) full-assignment scan that caused the 14.7× regression on
  // 28-day schedules.
  if (isWeekendShift && !staffInfo.weekendExempt) {
    const maxConsecutive = unitConfig?.maxConsecutiveWeekends ?? 2;

    // Skip if staff already works this same weekend (Sat or Sun already assigned)
    if (!state.worksWeekend(staffInfo.id, saturday)) {
      // Streak look-back/forward bound: use schedule period length, not maxConsecutive.
      // maxConsecutive = the LIMIT (e.g. 2); streakLookBound = how far to scan.
      // The old bound (maxConsecutive=2) meant streak=4 and streak=5 both appeared
      // as streak=3 — underestimating the penalty by 33–50%.
      const streakLookBound = unitConfig?.schedulePeriodWeeks ?? 6;

      const streak = state.weekendRunWith(
        staffInfo.id,
        saturday,
        streakLookBound,
      );
      if (streak > maxConsecutive) {
        const excess = streak - maxConsecutive;
        penalty += weights.consecutiveWeekends * (0.5 + excess * 0.5);
      }
    }
  }

  // ── 4. Float penalty ────────────────────────────────────────────────────────
  if (staffInfo.homeUnit && staffInfo.homeUnit !== shiftInfo.unit) {
    const isCrossTrained = (staffInfo.crossTrainedUnits ?? []).includes(
      shiftInfo.unit,
    );
    penalty += weights.float * (isCrossTrained ? 0.3 : 1.0);
  }

  // ── 5. Skill mix ────────────────────────────────────────────────────────────
  const existingLevels = currentShiftAssignments
    .map((a) => staffMap.get(a.staffId)?.icuCompetencyLevel ?? 0)
    .filter((l) => l > 0);

  if (existingLevels.length > 0) {
    const alreadyHasLevel = existingLevels.includes(
      staffInfo.icuCompetencyLevel,
    );
    if (alreadyHasLevel) {
      const allSame = existingLevels.every(
        (l) => l === staffInfo.icuCompetencyLevel,
      );
      if (allSame) penalty += weights.skillMix * 0.6;
      else penalty += weights.skillMix * 0.1; // slight penalty for any duplicate
    }
    // else: adding a new competency level to the mix → no penalty
  }

  // ── 6. Competency pairing incentives ────────────────────────────────────────
  // Incentivise assigning a Level 5 when a Level 1 is already on the shift
  const hasLevel1 = currentShiftAssignments.some(
    (a) => staffMap.get(a.staffId)?.icuCompetencyLevel === 1,
  );
  if (hasLevel1 && staffInfo.icuCompetencyLevel === 5) {
    penalty -= weights.skillMix * 0.8; // strongly incentivise preceptor
  }

  // Incentivise an RN at Level 4+ (canSupervise) when a Level 2 is already on
  // an ICU/ER shift; an LVN or CNA at Level 4+ cannot supervise, so gets none
  const hasLevel2OnICU =
    isICUUnit(shiftInfo.unit) &&
    currentShiftAssignments.some(
      (a) => staffMap.get(a.staffId)?.icuCompetencyLevel === 2,
    );
  if (hasLevel2OnICU && canSupervise(staffInfo)) {
    penalty -= weights.skillMix * 0.6;
  }

  // ── 7. Charge clustering ────────────────────────────────────────────────────
  // Penalise clustering multiple charge-qualified nurses on the same shift.
  // Each shift needs exactly one charge nurse; having 2+ charge-qualified staff
  // on the same shift wastes scarce leadership capacity that other understaffed
  // shifts may need. Count ALL charge-qualified nurses (designated or regular
  // slot) so that partial clustering (charge slot filled + CQ nurse in regular
  // slot) is also detected and discouraged.
  //
  // The !isChargeCandidate guard is preserved: when filling the charge slot
  // itself (hard requirement), no penalty is applied so the greedy pass is
  // never blocked from satisfying the charge requirement.
  if (!isChargeCandidate && staffInfo.isChargeNurseQualified) {
    const existingChargeQualifiedCount = currentShiftAssignments.filter(
      (a) => staffMap.get(a.staffId)?.isChargeNurseQualified,
    ).length;
    if (existingChargeQualifiedCount >= 1) {
      // Scale: 1 already present → +0.8×weight, 2 present → +1.3×weight, etc.
      const excess = existingChargeQualifiedCount;
      penalty += weights.chargeClustering * (0.8 + (excess - 1) * 0.5);
    }
  }

  // ── 8. Agency penalty ───────────────────────────────────────────────────────
  // Agency nurses cost 2–3× the base hourly rate (agency markup + premium pay).
  // Apply a flat penalty so the scheduler treats them as last resort — used only
  // when the regular, float, and PRN pools cannot fill the slot.
  if (staffInfo.employmentType === "agency") {
    penalty += weights.agency * 1.0;
  }

  // ── 9. Holiday fairness ──────────────────────────────────────────────────────
  // Penalise assigning a holiday shift to a nurse who already has more holidays
  // than average. This steers the scheduler toward nurses who have worked fewer
  // holidays so far in the current schedule — crucial for the FAIR variant
  // (holidayFairness weight 3.0) and mild for BALANCED (1.0).
  //
  // Only fires when the shift date is a public holiday and publicHolidays is
  // provided. Penalty is proportional to how far above the current average the
  // nurse already is (excess measured in whole holidays).
  if (publicHolidays.length > 0 && publicHolidays.includes(shiftInfo.date)) {
    // Count holidays this nurse has been assigned so far this schedule
    let nurseholidayCount = 0;
    for (const a of state.getStaffAssignments(staffInfo.id)) {
      if (publicHolidays.includes(a.date)) nurseholidayCount++;
    }

    // Average holiday assignments across all staff.
    // When a precomputed value is provided by the caller (computed once per
    // local-search iteration), use it directly — avoids O(staff × assignments)
    // per softPenalty call. Staleness is negligible: the average changes by
    // at most 1/staffCount per swap, which is < 0.03 for a 33-person team.
    let avgHolidays: number;
    if (precomputedHolidayAvg !== undefined) {
      avgHolidays = precomputedHolidayAvg;
    } else {
      let totalHolidayAssignments = 0;
      let staffWithAny = 0;
      for (const [sid] of staffMap) {
        let count = 0;
        for (const a of state.getStaffAssignments(sid)) {
          // The average is of this schedule's own places; a nurse's own count
          // above includes her outside rows.
          if (!a.outside && publicHolidays.includes(a.date)) count++;
        }
        totalHolidayAssignments += count;
        staffWithAny++;
      }
      avgHolidays =
        staffWithAny > 0 ? totalHolidayAssignments / staffWithAny : 0;
    }
    const holidayExcess = nurseholidayCount - avgHolidays;
    if (holidayExcess > 0.5) {
      // Penalise each holiday above average; scale with the profile's holidayFairness weight
      penalty += weights.holidayFairness * 0.5 * holidayExcess;
    }
  }

  // ── 10. Per-nurse load fairness ──────────────────────────────────────────────
  // Penalise assigning to nurses who already have significantly more total
  // assignments than their peers. Spreads shift count across the team so that
  // a single high-competency nurse does not accumulate disproportionate shifts.
  //
  // Only active when the profile emphasises fairness (weekendCount weight > 1.0,
  // i.e. FAIR variant). BALANCED and COST get a near-zero penalty here.
  if (weights.weekendCount > 1.0) {
    const totalAssigned = state.getAssignmentCount(staffInfo.id);
    const totalCount = state.totalAssignmentCount();
    const staffCount = staffMap.size;
    const averageAssigned = staffCount > 0 ? totalCount / staffCount : 0;
    const loadExcess = totalAssigned - averageAssigned;
    if (loadExcess > 1) {
      penalty += weights.weekendCount * 0.2 * loadExcess;
    }
  }

  return { base: penalty, share };
}

/** The hours over 40 this shift would add to her week. */
function addedOvertime(
  staff: StaffInfo,
  shift: ShiftInfo,
  state: SchedulerState,
): number {
  const before = state.getWeeklyHoursExcluding(staff.id, shift.date, shift.id);
  return (
    Math.max(0, before + shift.durationHours - 40) - Math.max(0, before - 40)
  );
}

/**
 * The nurse with the lowest penalty, the first of equals. What is owed from
 * earlier schedules decides only between her and the nurses who, like her, add
 * the same overtime and miss as many preferences on this shift (1.35.2). When
 * the shift is a miss for them, nor may it leave one of them with more misses
 * than it would leave her: the most on one nurse counts before the total
 * (1.36.0).
 */
export function pickByPenalty(
  list: readonly StaffInfo[],
  shift: ShiftInfo,
  state: SchedulerState,
  partsOf: (staff: StaffInfo) => PenaltyParts,
): StaffInfo {
  const scored = list.map((staff) => ({ staff, ...partsOf(staff) }));
  const lowest = (from: typeof scored, of: (x: PenaltyParts) => number) =>
    from.reduce((best, x) => (of(x) < of(best) ? x : best));
  const best = lowest(scored, (x) => x.base);
  if (scored.every((x) => x.share === 0)) return best.staff;
  const misses = (s: StaffInfo) =>
    preferenceChecks(s.preferences, shift.date, shift.shiftType).misses;
  const overtime = addedOvertime(best.staff, shift, state);
  const here = misses(best.staff);
  const missedSoFar = (s: StaffInfo) =>
    state
      .getStaffAssignments(s.id)
      .reduce(
        (n, a) =>
          n + preferenceChecks(s.preferences, a.date, a.shiftType).misses,
        0,
      );
  const most = here > 0 ? missedSoFar(best.staff) : 0;
  return lowest(
    scored.filter(
      ({ staff }) =>
        misses(staff) === here &&
        (here === 0 || missedSoFar(staff) <= most) &&
        Math.abs(addedOvertime(staff, shift, state) - overtime) < 1e-6,
    ),
    (x) => x.base + x.share,
  ).staff;
}
