import type { AssignmentDraft } from "./types";
import {
  addDays,
  utcDayOfWeek,
  getWeekStart,
  getWeekEnd,
  getWeekendId,
} from "@/lib/date/week";
import {
  incomingRun,
  type EarlierWeekends,
} from "@/lib/history/fairness-history";
import { outgoingRun, type LaterWeekends } from "@/lib/history/later-weekends";

// Canonical Mon–Sun, UTC-safe week helpers live in @/lib/date/week. Re-exported
// here so existing importers of these names from this module keep working.
export { addDays, utcDayOfWeek, getWeekStart, getWeekendId };

// ─── Date / time helpers ─────────────────────────────────────────────────────

export function toDateTime(date: string, time: string): Date {
  const [year, month, day] = numbersOf(date, "-");
  const [hours, minutes] = numbersOf(time, ":");
  return new Date(year, month - 1, day, hours, minutes);
}

/** The numbers of a date or a time, remembered (1.34.2): read millions of times in a generation. */
const readNumbers = new Map<string, readonly number[]>();
function numbersOf(text: string, separator: "-" | ":"): readonly number[] {
  let numbers = readNumbers.get(text);
  if (!numbers) {
    numbers = text.split(separator).map(Number);
    if (readNumbers.size >= 20_000) readNumbers.clear();
    readNumbers.set(text, numbers);
  }
  return numbers;
}

export function shiftEndDateTime(
  date: string,
  startTime: string,
  durationHours: number,
): Date {
  const start = toDateTime(date, startTime);
  return new Date(start.getTime() + durationHours * 60 * 60 * 1000);
}

/** Outside rows other than the 7 days before the period. */
function countsApartFromTotal(draft: AssignmentDraft): boolean {
  return !!draft.outside && draft.outsideWindow !== "before";
}

// ─── SchedulerState ──────────────────────────────────────────────────────────

/**
 * Mutable state maintained during greedy construction.
 * All lookups are O(1) or O(assignments per staff), avoiding full scans.
 */
export class SchedulerState {
  private assignmentsByStaff = new Map<string, AssignmentDraft[]>();
  private assignmentsByShift = new Map<string, AssignmentDraft[]>();
  private workedDatesByStaff = new Map<string, Set<string>>();
  private _totalCount = 0;
  /** Outside rows that are not in the 7 days before the period (see totalAssignmentCount). */
  private _outsideCount = 0;
  /** The records of earlier (1.34.0) and later schedules (1.37.3); see useHistory. */
  private history: EarlierWeekends | undefined;
  private later: LaterWeekends | undefined;

  /**
   * Gives the state the records of earlier and later schedules. They answer the
   * questions about whole weekends below for the days before and after the
   * schedule; they add no rows, so hours, rest and days in a row see nothing of
   * them. `buildStateFrom` calls it; clones share them.
   */
  useHistory(
    history: EarlierWeekends | undefined,
    later?: LaterWeekends,
  ): void {
    this.history = history;
    this.later = later;
  }

  addAssignment(draft: AssignmentDraft): void {
    // Staff list — maintain sorted order by date then startTime for predictable retrieval
    const staffList = this.assignmentsByStaff.get(draft.staffId) ?? [];
    staffList.push(draft);
    staffList.sort((x, y) =>
      x.date < y.date
        ? -1
        : x.date > y.date
          ? 1
          : x.startTime < y.startTime
            ? -1
            : x.startTime > y.startTime
              ? 1
              : 0,
    );
    this.assignmentsByStaff.set(draft.staffId, staffList);

    // Shift list
    const shiftList = this.assignmentsByShift.get(draft.shiftId) ?? [];
    shiftList.push(draft);
    this.assignmentsByShift.set(draft.shiftId, shiftList);

    // Worked dates set
    const dates =
      this.workedDatesByStaff.get(draft.staffId) ?? new Set<string>();
    dates.add(draft.date);
    this.workedDatesByStaff.set(draft.staffId, dates);

    this._totalCount++;
    if (countsApartFromTotal(draft)) this._outsideCount++;
  }

  removeAssignment(draft: AssignmentDraft): void {
    // Remove from assignmentsByStaff
    const staffList = this.assignmentsByStaff.get(draft.staffId);
    if (staffList) {
      const idx = staffList.findIndex(
        (a) =>
          a.shiftId === draft.shiftId &&
          a.date === draft.date &&
          a.startTime === draft.startTime,
      );
      if (idx !== -1) {
        const [removed] = staffList.splice(idx, 1);
        this._totalCount--;
        if (countsApartFromTotal(removed)) this._outsideCount--;
      }
    }

    // Remove from assignmentsByShift
    const shiftList = this.assignmentsByShift.get(draft.shiftId);
    if (shiftList) {
      const idx = shiftList.findIndex((a) => a.staffId === draft.staffId);
      if (idx !== -1) shiftList.splice(idx, 1);
    }

    // Update workedDatesByStaff — only remove the date if no other assignment
    // for this staff on this date remains
    const remaining = this.assignmentsByStaff.get(draft.staffId) ?? [];
    if (!remaining.some((a) => a.date === draft.date)) {
      this.workedDatesByStaff.get(draft.staffId)?.delete(draft.date);
    }
  }

  getStaffAssignments(staffId: string): AssignmentDraft[] {
    return this.assignmentsByStaff.get(staffId) ?? [];
  }

  getShiftAssignments(shiftId: string): AssignmentDraft[] {
    return this.assignmentsByShift.get(shiftId) ?? [];
  }

  /**
   * Returns the end Date of the last shift for `staffId` that finishes
   * before the given new shift starts (needed for rest-hours check).
   */
  getLastShiftEndBefore(staffId: string, newShiftStart: Date): Date | null {
    const list = this.assignmentsByStaff.get(staffId) ?? [];
    let lastEnd: Date | null = null;
    for (const a of list) {
      const end = shiftEndDateTime(a.date, a.startTime, a.durationHours);
      if (end.getTime() <= newShiftStart.getTime()) {
        if (!lastEnd || end > lastEnd) lastEnd = end;
      }
    }
    return lastEnd;
  }

  /**
   * Returns true if adding an assignment on `targetDate` would result in
   * a consecutive run longer than `maxConsecutive` days.
   */
  wouldExceedConsecutiveDays(
    staffId: string,
    targetDate: string,
    maxConsecutive: number,
  ): boolean {
    const dates = this.workedDatesByStaff.get(staffId) ?? new Set<string>();
    let count = 1; // the target day itself

    // Count backwards
    for (let i = 1; i <= maxConsecutive; i++) {
      if (dates.has(addDays(targetDate, -i))) count++;
      else break;
    }
    // Count forwards
    for (let i = 1; i <= maxConsecutive; i++) {
      if (dates.has(addDays(targetDate, i))) count++;
      else break;
    }

    return count > maxConsecutive;
  }

  /**
   * Days in the run of consecutive worked days that `date` would belong to if
   * she worked it (the day itself counts; her days in other schedules count,
   * as in `wouldExceedConsecutiveDays`).
   */
  consecutiveRunWith(staffId: string, date: string): number {
    const dates = this.workedDatesByStaff.get(staffId) ?? new Set<string>();
    let count = 1;
    for (let i = 1; dates.has(addDays(date, -i)); i++) count++;
    for (let i = 1; dates.has(addDays(date, i)); i++) count++;
    return count;
  }

  /** Hours already worked during the calendar week (Mon–Sun) containing `date`. */
  getWeeklyHours(staffId: string, date: string): number {
    const weekStart = getWeekStart(date);
    const weekEnd = getWeekEnd(weekStart);
    return (this.assignmentsByStaff.get(staffId) ?? [])
      .filter((a) => a.date >= weekStart && a.date <= weekEnd)
      .reduce((sum, a) => sum + a.durationHours, 0);
  }

  /**
   * Same as getWeeklyHours but excludes the assignment on `excludeShiftId`.
   *
   * Used in softPenalty when rescoring assignments that are already in state
   * (e.g. during swap/replacement delta calculations). Without this exclusion,
   * the shift being scored is counted in `weekHours` AND added again as
   * `durationHours`, causing a phantom OT double-count that makes the
   * replacement pass systematically reject beneficial OT-reducing moves.
   *
   * In the greedy phase the candidate is not yet in state, so excluding a
   * shiftId that doesn't exist has no effect — behaviour is unchanged.
   */
  getWeeklyHoursExcluding(
    staffId: string,
    date: string,
    excludeShiftId: string,
  ): number {
    const weekStart = getWeekStart(date);
    const weekEnd = getWeekEnd(weekStart);
    return (this.assignmentsByStaff.get(staffId) ?? [])
      .filter(
        (a) =>
          a.date >= weekStart &&
          a.date <= weekEnd &&
          a.shiftId !== excludeShiftId,
      )
      .reduce((sum, a) => sum + a.durationHours, 0);
  }

  /** Hours worked in the rolling 7-day window ending on (and including) `date`. */
  getRolling7DayHours(staffId: string, date: string): number {
    const startStr = addDays(date, -6);
    return (this.assignmentsByStaff.get(staffId) ?? [])
      .filter((a) => a.date >= startStr && a.date <= date)
      .reduce((sum, a) => sum + a.durationHours, 0);
  }

  /**
   * Returns true if adding a shift of `durationHours` on `date` would push ANY of
   * the 7 rolling windows that contain `date` over `limit` hours.
   *
   * Why 7 windows?  The existing single-window backward check (ending at `date`) misses
   * violations in windows that START before `date` and extend past it. Because the
   * scheduler processes ICU shifts first, future shifts can already be in the state
   * when an earlier date is checked — the backward window sees nothing, but the forward
   * window [date … date+6] would expose the violation.
   */
  wouldExceed7DayHours(
    staffId: string,
    date: string,
    durationHours: number,
    limit: number,
  ): boolean {
    const assignments = this.assignmentsByStaff.get(staffId) ?? [];

    // Windows containing `date` start from (date − 6) through date itself
    for (let offset = 0; offset <= 6; offset++) {
      const startStr = addDays(date, -offset);
      const endStr = addDays(startStr, 6);

      const existing = assignments
        .filter((a) => a.date >= startStr && a.date <= endStr)
        .reduce((sum, a) => sum + a.durationHours, 0);

      if (existing + durationHours > limit) return true;
    }
    return false;
  }

  /**
   * Charge-protection look-ahead helper.
   *
   * Returns true if adding a shift of `newDuration` on `newDate` to this
   * nurse's assignments would cause them to fail the 60h eligibility check for
   * a future shift of `futureDuration` on `futureDate`.
   *
   * Used in greedy.ts to detect when a charge-qualified nurse would be
   * "used up" by a regular slot before a critical ICU/ER charge shift.
   */
  wouldExceed7DayHoursAfterAdding(
    staffId: string,
    newDate: string,
    newDuration: number,
    futureDate: string,
    futureDuration: number,
    limit: number,
  ): boolean {
    const assignments = this.assignmentsByStaff.get(staffId) ?? [];

    for (let offset = 0; offset <= 6; offset++) {
      const startStr = addDays(futureDate, -offset);
      const endStr = addDays(startStr, 6);

      const existing = assignments
        .filter((a) => a.date >= startStr && a.date <= endStr)
        .reduce((sum, a) => sum + a.durationHours, 0);

      // Count the current (proposed) assignment if it falls inside this window
      const currentExtra =
        newDate >= startStr && newDate <= endStr ? newDuration : 0;

      if (existing + currentExtra + futureDuration > limit) return true;
    }
    return false;
  }

  /**
   * Returns the peak hours in any rolling 7-day window containing `date`.
   * Used to build human-readable rejection messages.
   */
  getPeak7DayHours(staffId: string, date: string): number {
    const assignments = this.assignmentsByStaff.get(staffId) ?? [];
    let peak = 0;

    for (let offset = 0; offset <= 6; offset++) {
      const startStr = addDays(date, -offset);
      const endStr = addDays(startStr, 6);

      const hours = assignments
        .filter((a) => a.date >= startStr && a.date <= endStr)
        .reduce((sum, a) => sum + a.durationHours, 0);

      if (hours > peak) peak = hours;
    }
    return peak;
  }

  /** O(1) check: did this staff member work on this specific date? */
  hasWorkedDate(staffId: string, date: string): boolean {
    return this.workedDatesByStaff.get(staffId)?.has(date) ?? false;
  }

  /**
   * Whether she works on `date`, for a weekend measure: the record of earlier
   * schedules answers for a weekend day before the schedule (a Sunday start
   * asks about the Saturday before), the record of later ones for a day after
   * it, her rows for every other day. Without a record this is `hasWorkedDate`.
   */
  worksWeekendDay(staffId: string, date: string): boolean {
    if (this.history && date < this.history.before)
      return (
        this.history.earlierWeekends.get(staffId)?.has(getWeekendId(date)) ??
        false
      );
    if (this.later && date > this.later.after)
      return this.later.worked.get(staffId)?.has(getWeekendId(date)) ?? false;
    return this.hasWorkedDate(staffId, date);
  }

  /**
   * True when she works a day of the weekend whose Saturday is `saturday`. The
   * one way to ask it: the rows seeded for the 7 days before the schedule are
   * and after it are for hours and rest, and do not hold the weekends further
   * away (src/lib/history).
   */
  worksWeekend(staffId: string, saturday: string): boolean {
    return (
      this.worksWeekendDay(staffId, saturday) ||
      this.worksWeekendDay(staffId, addDays(saturday, 1))
    );
  }

  /** Weekends in a row she works just before the one of `saturday`, looking at most `most` back. */
  weekendsInARowBefore(
    staffId: string,
    saturday: string,
    most: number,
  ): number {
    let n = 0;
    while (
      n < most &&
      this.worksWeekend(staffId, addDays(saturday, -7 * (n + 1)))
    )
      n++;
    return n;
  }

  /**
   * How long a run of weekends the one of `saturday` would be in if she worked
   * it (itself counted), looking at most `most` weekends to either side.
   */
  weekendRunWith(staffId: string, saturday: string, most: number): number {
    let after = 0;
    while (
      after < most &&
      this.worksWeekend(staffId, addDays(saturday, 7 * (after + 1)))
    )
      after++;
    return 1 + this.weekendsInARowBefore(staffId, saturday, most) + after;
  }

  /**
   * The weekends in a row after the one of `saturday` when they go on into a
   * later schedule, looking at most `most` ahead; 0 when they end in this one.
   */
  weekendsInARowIntoLater(
    staffId: string,
    saturday: string,
    most: number,
  ): number {
    if (!this.later) return 0;
    let n = 0;
    let last = saturday;
    while (n < most && this.worksWeekend(staffId, addDays(last, 7))) {
      last = addDays(last, 7);
      n++;
    }
    return addDays(last, 1) > this.later.after ? n : 0;
  }

  /** The weekends that wait for her in later schedules (`outgoingRun`), and the date they start after; null without a record. */
  weekendsAfterSchedule(
    staffId: string,
  ): { after: string; weekends: readonly string[] } | null {
    return this.later
      ? { after: this.later.after, weekends: outgoingRun(this.later, staffId) }
      : null;
  }

  /**
   * The weekends she arrives with from earlier schedules (`incomingRun`), and
   * the date they end before; null when the state has no record.
   */
  weekendsBeforeSchedule(
    staffId: string,
  ): { before: string; weekends: readonly string[] } | null {
    return this.history
      ? {
          before: this.history.before,
          weekends: incomingRun(this.history, staffId),
        }
      : null;
  }

  /**
   * The weekends `staffId` works in the period so far: distinct
   * Saturday-anchored weekends (Saturday + Sunday = one weekend) of her rows in
   * this schedule and her other units' rows inside the period. The 7 days
   * before and after the period are other periods' weekends (1.26.0: the 7 days
   * before were counted until then, against a limit that is this period's;
   * the weekends before the period reach the scorer as history instead).
   */
  getWeekendCount(staffId: string): number {
    const weekendIds = new Set<string>();
    for (const a of this.assignmentsByStaff.get(staffId) ?? []) {
      if (a.outsideWindow === "after" || a.outsideWindow === "before") continue;
      const day = utcDayOfWeek(a.date);
      if (day === 0 || day === 6) {
        weekendIds.add(getWeekendId(a.date));
      }
    }
    return weekendIds.size;
  }

  /** Count on-call shifts this calendar week for `staffId`. */
  getOnCallCountThisWeek(staffId: string, date: string): number {
    const weekStart = getWeekStart(date);
    const weekEnd = getWeekEnd(weekStart);
    return (this.assignmentsByStaff.get(staffId) ?? []).filter(
      (a) =>
        a.date >= weekStart && a.date <= weekEnd && a.shiftType === "on_call",
    ).length;
  }

  /** Count distinct weekends in the current month where `staffId` is on-call. */
  getOnCallWeekendsThisMonth(staffId: string, date: string): number {
    const month = date.slice(0, 7); // YYYY-MM
    const weekendIds = new Set<string>();
    for (const a of this.assignmentsByStaff.get(staffId) ?? []) {
      if (!a.date.startsWith(month) || a.shiftType !== "on_call") continue;
      const d = utcDayOfWeek(a.date);
      if (d === 0 || d === 6) weekendIds.add(getWeekendId(a.date));
    }
    return weekendIds.size;
  }

  /**
   * Returns the start Date of the earliest existing assignment for `staffId`
   * that begins at or after `newShiftEnd` (needed for forward rest-hours check).
   */
  getNextShiftStartAfter(staffId: string, newShiftEnd: Date): Date | null {
    const list = this.assignmentsByStaff.get(staffId) ?? [];
    let nextStart: Date | null = null;
    for (const a of list) {
      const aStart = toDateTime(a.date, a.startTime);
      if (aStart.getTime() >= newShiftEnd.getTime()) {
        if (!nextStart || aStart < nextStart) nextStart = aStart;
      }
    }
    return nextStart;
  }

  /** True if `staffId` has any existing assignment whose time overlaps [start, end). */
  hasOverlapWith(staffId: string, newStart: Date, newEnd: Date): boolean {
    for (const a of this.assignmentsByStaff.get(staffId) ?? []) {
      const aStart = toDateTime(a.date, a.startTime);
      const aEnd = shiftEndDateTime(a.date, a.startTime, a.durationHours);
      if (aStart < newEnd && aEnd > newStart) return true;
    }
    return false;
  }

  /** Total number of assignments for `staffId`. */
  getAssignmentCount(staffId: string): number {
    return (this.assignmentsByStaff.get(staffId) ?? []).length;
  }

  /**
   * Total number of assignments across all staff. O(1) — maintained by counter.
   * Outside rows inside or after the period (other units' schedules) are left
   * out, so an average built on this total does not depend on how much the
   * other units hold; a nurse's own count (getAssignmentCount) still includes
   * hers. The 7 days before the period are counted, as they always were.
   */
  totalAssignmentCount(): number {
    return this._totalCount - this._outsideCount;
  }

  /** Shallow clone for local-search swap evaluation. */
  clone(): SchedulerState {
    const copy = new SchedulerState();
    copy._totalCount = this._totalCount;
    copy._outsideCount = this._outsideCount;
    copy.history = this.history;
    copy.later = this.later;
    for (const [id, list] of this.assignmentsByStaff) {
      copy.assignmentsByStaff.set(id, [...list]);
    }
    for (const [id, list] of this.assignmentsByShift) {
      copy.assignmentsByShift.set(id, [...list]);
    }
    for (const [id, dates] of this.workedDatesByStaff) {
      copy.workedDatesByStaff.set(id, new Set(dates));
    }
    return copy;
  }
}
