import type { AssignmentDraft } from "./types";
import {
  addDays,
  utcDayOfWeek,
  getWeekStart,
  getWeekEnd,
  getWeekendId,
} from "@/lib/date/week";

// Canonical Mon–Sun, UTC-safe week helpers live in @/lib/date/week. Re-exported
// here so existing importers of these names from this module keep working.
export { addDays, utcDayOfWeek, getWeekStart, getWeekendId };

// ─── Date / time helpers ─────────────────────────────────────────────────────

export function toDateTime(date: string, time: string): Date {
  const [year, month, day] = date.split("-").map(Number);
  const [hours, minutes] = time.split(":").map(Number);
  return new Date(year, month - 1, day, hours, minutes);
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
   * Returns the number of distinct weekend units worked by `staffId` so far.
   *
   * Industry standard: Saturday + Sunday of the same calendar week = ONE weekend,
   * not two. A nurse who works both days accumulates a count of 1, not 2.
   * This matches how "weekendShiftsRequired" is intended: 3 means three complete
   * weekend rotations per period, not three individual weekend-day shifts.
   *
   * Uses the existing `getWeekendId()` helper which anchors Sunday back to its
   * Saturday date so both days share the same weekend identifier.
   */
  getWeekendCount(staffId: string): number {
    const weekendIds = new Set<string>();
    for (const a of this.assignmentsByStaff.get(staffId) ?? []) {
      // The 7 days after the period are not this period's weekends (the 7 days
      // before always were counted, so the weekend quota sees them).
      if (a.outsideWindow === "after") continue;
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
