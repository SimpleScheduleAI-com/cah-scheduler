import type { StaffInfo, ShiftInfo } from "@/lib/engine/rules/types";
import type { SchedulerContext } from "./types";
import { canSupervise } from "@/lib/staffing/qualifications";
import { isQualifiedForUnit } from "@/lib/staffing/unit-qualification";
import { notYetHired, startsOn } from "@/lib/staffing/hire-date";
import {
  conflictKinds,
  otherShiftLabels,
  othersInFullestWeek,
  othersInRun,
  outsideConflictReasons,
} from "@/lib/staffing/outside-conflicts";
import { SchedulerState, toDateTime, shiftEndDateTime } from "./state";

import { isICUUnit } from "@/lib/engine/unit-utils";
import { isWeekend } from "@/lib/date/week";

// Re-exported so existing imports keep working; the implementation now lives
// in unit-utils.ts and is shared with the rule evaluators.
export { isICUUnit };

/** The hospital's limit on days worked in a row: the hard rule's default, and
 *  the most the generator ever schedules. */
export const HOSPITAL_MAX_CONSECUTIVE_DAYS = 5;

export interface HardRuleOptions {
  /**
   * The nurse's own days-in-a-row limit (a staff preference, 3 by default)
   * gives way to the hospital's limit: 5, or the lower number the Rules page
   * stores (`context.hospitalMaxConsecutiveDays`), so the run can never be one
   * the checker reports as a compliance issue. Her own limit is a preference,
   * the hospital's is the hard rule. Set by one caller only: repair's last resort
   * for a shift that would otherwise have no charge nurse, or no RN supervisor
   * in the ICU/ER (`tryPastOwnLimit`; founder, 2026-12-02). Everything else,
   * and every manual list of who can work a shift, keeps her own limit.
   */
  personalConsecutiveGivesWay?: boolean;
}

/** One hard rule an assignment would break, with the numbers a message needs. */
export type HardRuleBlock =
  | {
      rule:
        | "unit"
        | "leave"
        | "prn"
        | "icuLevel"
        | "preceptor"
        | "supervisor"
        | "overlap";
    }
  | { rule: "notHired"; starts: string }
  | { rule: "restBefore" | "restAfter"; hours: number }
  | {
      rule: "consecutiveDays" | "hours7Days" | "onCallWeek" | "onCallWeekend";
      limit: number;
    };

/** What the hard rules read of a person, a shift and the context. */
export type HardRuleStaff = Pick<
  StaffInfo,
  | "id"
  | "role"
  | "employmentType"
  | "icuCompetencyLevel"
  | "homeUnit"
  | "crossTrainedUnits"
  | "hireDate"
> & { preferences?: StaffInfo["preferences"] };
export type HardRuleShift = Pick<
  ShiftInfo,
  "id" | "date" | "startTime" | "durationHours" | "unit" | "shiftType"
>;
export interface HardRuleContext {
  staffLeaves: SchedulerContext["staffLeaves"];
  prnAvailability: Pick<
    SchedulerContext["prnAvailability"][number],
    "staffId" | "availableDates"
  >[];
  staffMap: ReadonlyMap<string, Pick<StaffInfo, "role" | "icuCompetencyLevel">>;
  unitConfig: Pick<
    NonNullable<SchedulerContext["unitConfig"]>,
    "maxOnCallPerWeek" | "maxOnCallWeekendsPerMonth"
  > | null;
  hospitalMaxConsecutiveDays?: number;
}

/** Hours a person may work in any 7 days in a row. */
const MAX_HOURS_IN_7_DAYS = 60;

/**
 * Returns true if assigning `staffInfo` to `shiftInfo` passes every hard rule.
 */
export function passesHardRules(
  staffInfo: StaffInfo,
  shiftInfo: ShiftInfo,
  state: SchedulerState,
  context: SchedulerContext,
  options: HardRuleOptions = {},
): boolean {
  return (
    hardRuleBlocks(staffInfo, shiftInfo, state, context, options, true)
      .length === 0
  );
}

/**
 * The hard rules assigning `staffInfo` to `shiftInfo` would break: all of them,
 * or only the first (`firstOnly`, for the generator, which needs a yes or no).
 * The one definition of each rule: the generator reads it through
 * `passesHardRules`, coverage after posting through
 * `src/lib/coverage/place-check.ts`.
 * Checks are ordered by cost, cheapest first, most expensive last.
 */
export function hardRuleBlocks(
  staffInfo: HardRuleStaff,
  shiftInfo: HardRuleShift,
  state: SchedulerState,
  context: HardRuleContext,
  options: HardRuleOptions = {},
  firstOnly = false,
): HardRuleBlock[] {
  const blocks: HardRuleBlock[] = [];
  const newStart = toDateTime(shiftInfo.date, shiftInfo.startTime);
  const newEnd = shiftEndDateTime(
    shiftInfo.date,
    shiftInfo.startTime,
    shiftInfo.durationHours,
  );

  // 0. Unit qualification: home unit or cross-trained (agency staff exempt)
  if (
    staffInfo.employmentType !== "agency" &&
    !isQualifiedForUnit(staffInfo, shiftInfo.unit)
  ) {
    blocks.push({ rule: "unit" });
    if (firstOnly) return blocks;
  }

  // 0b. Not before her hire date (1.35.1)
  if (notYetHired(staffInfo, shiftInfo.date)) {
    blocks.push({ rule: "notHired", starts: staffInfo.hireDate! });
    if (firstOnly) return blocks;
  }

  // 1. Approved leave blocks assignment
  const onLeave = context.staffLeaves.some(
    (l) =>
      l.staffId === staffInfo.id &&
      l.status === "approved" &&
      l.startDate <= shiftInfo.date &&
      l.endDate >= shiftInfo.date,
  );
  if (onLeave) {
    blocks.push({ rule: "leave" });
    if (firstOnly) return blocks;
  }

  // 2. PRN availability (per-diem must have submitted this date)
  if (staffInfo.employmentType === "per_diem") {
    const avail = context.prnAvailability.find(
      (a) => a.staffId === staffInfo.id,
    );
    if (!avail || !avail.availableDates.includes(shiftInfo.date)) {
      blocks.push({ rule: "prn" });
      if (firstOnly) return blocks;
    }
  }

  // 3. ICU/ER competency (level ≥ 2)
  if (isICUUnit(shiftInfo.unit) && staffInfo.icuCompetencyLevel < 2) {
    blocks.push({ rule: "icuLevel" });
    if (firstOnly) return blocks;
  }

  // 3b. Level 1 staff require a Level 5 preceptor already on the same shift.
  //     Prevents assigning a Level 1 novice unless a preceptor is confirmed first.
  if (staffInfo.icuCompetencyLevel === 1) {
    const hasLevel5 = state
      .getShiftAssignments(shiftInfo.id)
      .some(
        (a) => (context.staffMap.get(a.staffId)?.icuCompetencyLevel ?? 0) === 5,
      );
    if (!hasLevel5) {
      blocks.push({ rule: "preceptor" });
      if (firstOnly) return blocks;
    }
  }

  // 3c. Level 2 staff on ICU/ER require a Level 4+ RN supervisor already on the same shift.
  //     The greedy pre-pass fills that Level 4+ slot first; if it couldn't, Level 2
  //     staff are also excluded from regular slots, leaving the shift understaffed.
  if (isICUUnit(shiftInfo.unit) && staffInfo.icuCompetencyLevel === 2) {
    const hasLevel4Plus = state
      .getShiftAssignments(shiftInfo.id)
      .some((a) => canSupervise(context.staffMap.get(a.staffId)));
    if (!hasLevel4Plus) {
      blocks.push({ rule: "supervisor" });
      if (firstOnly) return blocks;
    }
  }

  // 4. No overlapping shifts
  if (state.hasOverlapWith(staffInfo.id, newStart, newEnd)) {
    blocks.push({ rule: "overlap" });
    if (firstOnly) return blocks;
  }

  // 5a. Min rest before this shift — previous shift must have ended ≥ 10h ago
  const lastEnd = state.getLastShiftEndBefore(staffInfo.id, newStart);
  if (lastEnd) {
    const restHours =
      (newStart.getTime() - lastEnd.getTime()) / (1000 * 60 * 60);
    if (restHours < 10) {
      blocks.push({ rule: "restBefore", hours: restHours });
      if (firstOnly) return blocks;
    }
  }

  // 5b. Min rest after this shift — next existing shift must start ≥ 10h after newEnd.
  //     This catches the case where all nights are processed before days (by difficulty
  //     ordering) and a staff already has a same-day night shift starting after newEnd.
  const nextStart = state.getNextShiftStartAfter(staffInfo.id, newEnd);
  if (nextStart) {
    const restHoursAfter =
      (nextStart.getTime() - newEnd.getTime()) / (1000 * 60 * 60);
    if (restHoursAfter < 10) {
      blocks.push({ rule: "restAfter", hours: restHoursAfter });
      if (firstOnly) return blocks;
    }
  }

  // 6. Max consecutive days: the hospital's 5, or her own limit when it is
  //    lower (her own limit gives way only when the caller asks, see
  //    HardRuleOptions)
  const maxConsec = options.personalConsecutiveGivesWay
    ? Math.min(
        context.hospitalMaxConsecutiveDays ?? HOSPITAL_MAX_CONSECUTIVE_DAYS,
        HOSPITAL_MAX_CONSECUTIVE_DAYS,
      )
    : Math.min(
        staffInfo.preferences?.maxConsecutiveDays ??
          HOSPITAL_MAX_CONSECUTIVE_DAYS,
        HOSPITAL_MAX_CONSECUTIVE_DAYS,
      );
  if (
    state.wouldExceedConsecutiveDays(staffInfo.id, shiftInfo.date, maxConsec)
  ) {
    blocks.push({ rule: "consecutiveDays", limit: maxConsec });
    if (firstOnly) return blocks;
  }

  // 7. Max 60 hours in any rolling 7-day window.
  // Checks all 7 windows containing shiftInfo.date — not just the backward window —
  // to catch cases where already-assigned future shifts (placed first by the
  // most-constrained-first ordering) would create an over-limit window.
  if (
    state.wouldExceed7DayHours(
      staffInfo.id,
      shiftInfo.date,
      shiftInfo.durationHours,
      MAX_HOURS_IN_7_DAYS,
    )
  ) {
    blocks.push({ rule: "hours7Days", limit: MAX_HOURS_IN_7_DAYS });
    if (firstOnly) return blocks;
  }

  // 8. On-call limits
  if (shiftInfo.shiftType === "on_call") {
    const maxPerWeek = context.unitConfig?.maxOnCallPerWeek ?? 1;
    if (
      state.getOnCallCountThisWeek(staffInfo.id, shiftInfo.date) >= maxPerWeek
    ) {
      blocks.push({ rule: "onCallWeek", limit: maxPerWeek });
      if (firstOnly) return blocks;
    }

    if (isWeekend(shiftInfo.date)) {
      const maxWeekendsPerMonth =
        context.unitConfig?.maxOnCallWeekendsPerMonth ?? 1;
      if (
        state.getOnCallWeekendsThisMonth(staffInfo.id, shiftInfo.date) >=
        maxWeekendsPerMonth
      ) {
        blocks.push({ rule: "onCallWeekend", limit: maxWeekendsPerMonth });
        if (firstOnly) return blocks;
      }
    }
  }

  return blocks;
}

/**
 * Returns human-readable reasons why `staffInfo` cannot be assigned to `shiftInfo`.
 * Used for understaffed-shift reporting.
 */
export function getRejectionReasons(
  staffInfo: StaffInfo,
  shiftInfo: ShiftInfo,
  state: SchedulerState,
  context: SchedulerContext,
): string[] {
  const reasons: string[] = [];
  if (
    staffInfo.employmentType !== "agency" &&
    !isQualifiedForUnit(staffInfo, shiftInfo.unit)
  )
    reasons.push(`not trained for ${shiftInfo.unit}`);
  if (notYetHired(staffInfo, shiftInfo.date))
    reasons.push(`not yet hired: ${startsOn(staffInfo.hireDate!)}`);
  const newStart = toDateTime(shiftInfo.date, shiftInfo.startTime);
  const newEnd = shiftEndDateTime(
    shiftInfo.date,
    shiftInfo.startTime,
    shiftInfo.durationHours,
  );

  const onLeave = context.staffLeaves.some(
    (l) =>
      l.staffId === staffInfo.id &&
      l.status === "approved" &&
      l.startDate <= shiftInfo.date &&
      l.endDate >= shiftInfo.date,
  );
  if (onLeave) reasons.push("on approved leave");

  if (staffInfo.employmentType === "per_diem") {
    const avail = context.prnAvailability.find(
      (a) => a.staffId === staffInfo.id,
    );
    if (!avail || !avail.availableDates.includes(shiftInfo.date))
      reasons.push("PRN not available this date");
  }

  if (isICUUnit(shiftInfo.unit) && staffInfo.icuCompetencyLevel < 2)
    reasons.push("competency level too low for ICU/ER");

  if (staffInfo.icuCompetencyLevel === 1) {
    const hasLevel5 = state
      .getShiftAssignments(shiftInfo.id)
      .some(
        (a) => (context.staffMap.get(a.staffId)?.icuCompetencyLevel ?? 0) === 5,
      );
    if (!hasLevel5)
      reasons.push(
        "Level 1 novice needs a Level 5 preceptor on the shift first",
      );
  }

  if (isICUUnit(shiftInfo.unit) && staffInfo.icuCompetencyLevel === 2) {
    const hasLevel4Plus = state
      .getShiftAssignments(shiftInfo.id)
      .some((a) => canSupervise(context.staffMap.get(a.staffId)));
    if (!hasLevel4Plus)
      reasons.push(
        "Level 2 on ICU/ER needs a Level 4+ supervisor on the shift first",
      );
  }

  // A conflict caused by a shift in ANOTHER schedule (an outside row in the
  // state) is named with its schedule (otherShiftLabel) instead of the generic
  // wording; one caused by a shift in this schedule keeps the generic wording.
  const held = state.getStaffAssignments(staffInfo.id);
  const isOther = (r: (typeof held)[number]) => r.outside === true;
  const countingOthers = (rows: typeof held) =>
    rows.length > 0 ? `, counting ${otherShiftLabels(rows)}` : "";
  const outsideHeld = held.filter(isOther);
  const named =
    outsideHeld.length > 0
      ? outsideConflictReasons(shiftInfo, outsideHeld)
      : null;
  const ownKinds =
    named === null
      ? null
      : conflictKinds(
          shiftInfo,
          held.filter((r) => !r.outside),
        );
  const onlyOutside = (kind: "overlap" | "restBefore" | "restAfter") =>
    named !== null &&
    named[kind].length > 0 &&
    !(ownKinds as Set<string>).has(kind);

  if (
    state.hasOverlapWith(staffInfo.id, newStart, newEnd) &&
    !onlyOutside("overlap")
  )
    reasons.push("overlapping shift already assigned");

  const lastEnd = state.getLastShiftEndBefore(staffInfo.id, newStart);
  if (lastEnd) {
    const restHours =
      (newStart.getTime() - lastEnd.getTime()) / (1000 * 60 * 60);
    if (restHours < 10 && !onlyOutside("restBefore"))
      reasons.push(`insufficient rest (${restHours.toFixed(1)}h, need 10h)`);
  }

  const nextStart = state.getNextShiftStartAfter(staffInfo.id, newEnd);
  if (nextStart) {
    const restHoursAfter =
      (nextStart.getTime() - newEnd.getTime()) / (1000 * 60 * 60);
    if (restHoursAfter < 10 && !onlyOutside("restAfter"))
      reasons.push(
        `next shift starts too soon after this one (${restHoursAfter.toFixed(1)}h gap, need 10h)`,
      );
  }
  if (named)
    reasons.push(...named.overlap, ...named.restBefore, ...named.restAfter);

  const maxConsec = Math.min(staffInfo.preferences?.maxConsecutiveDays ?? 5, 5);
  if (state.wouldExceedConsecutiveDays(staffInfo.id, shiftInfo.date, maxConsec))
    reasons.push(
      `would exceed ${maxConsec} consecutive days${countingOthers(othersInRun(shiftInfo.date, held, isOther))}`,
    );

  if (
    state.wouldExceed7DayHours(
      staffInfo.id,
      shiftInfo.date,
      shiftInfo.durationHours,
      60,
    )
  ) {
    const peak = state.getPeak7DayHours(staffInfo.id, shiftInfo.date);
    reasons.push(
      `would exceed 60h in 7 days (peak window currently ${peak}h)${countingOthers(
        othersInFullestWeek(shiftInfo.date, held, isOther),
      )}`,
    );
  }

  if (shiftInfo.shiftType === "on_call") {
    const maxPerWeek = context.unitConfig?.maxOnCallPerWeek ?? 1;
    if (
      state.getOnCallCountThisWeek(staffInfo.id, shiftInfo.date) >= maxPerWeek
    )
      reasons.push("on-call weekly limit reached");
  }

  return reasons;
}
