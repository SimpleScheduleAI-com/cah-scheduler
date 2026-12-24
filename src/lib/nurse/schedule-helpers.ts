/**
 * Pure, DB-free helpers for the nurse portal (Phase 2). Extracted so the
 * next-shift selection and calendar grouping logic are unit-testable without
 * rendering React. No side effects.
 *
 * The schedule endpoint (GET /api/staff/[id]/schedule) returns day-bucketed
 * data: `{ days: DayData[] }` where each day has a `shifts` array and an
 * optional `leave`. These helpers flatten and select from that shape.
 */
import { isWorkingStatus } from "@/lib/staffing/working-status";

export interface NurseShift {
  assignmentId: string;
  shiftId: string;
  date: string; // YYYY-MM-DD
  shiftType: string; // "day" | "night" | "evening" | ...
  shiftName: string;
  startTime: string; // HH:MM
  endTime: string; // HH:MM
  durationHours: number;
  unit: string;
  isChargeNurse: boolean;
  isOvertime: boolean;
  isFloat: boolean;
  floatFromUnit: string | null;
  status: string; // "assigned" | "called_out" | ...
  scheduleName: string;
  scheduleId: string;
  /** Whether a swap can be asked for it (`swapShiftRule`), from the server. */
  canSwap?: boolean;
  /** Why a "cancelled" shift was cancelled; null for any other status. */
  cancelled?: {
    by: "leave" | "manager" | "other";
    /** What her manager wrote when taking her off, as in her notification. */
    reason: string | null;
  } | null;
}

export interface NurseLeave {
  id: string;
  leaveType: string;
  startDate: string;
  endDate: string;
  status: string;
  notes: string | null;
}

export interface NurseDay {
  date: string;
  shifts: NurseShift[];
  leave: NurseLeave | null;
}

/** What a nurse is told about a shift that was cancelled for her. */
export function cancelledShiftText(
  shift: Pick<NurseShift, "cancelled">,
): string {
  switch (shift.cancelled?.by) {
    case "leave":
      return "You're released from this shift. Your approved time off covers this date, and your manager is arranging coverage.";
    case "manager":
      return `Your manager took you off this shift.${shift.cancelled.reason ? ` Reason: ${shift.cancelled.reason}` : ""}`;
    default:
      return "You're no longer on this shift. Ask your manager if you have a question about it.";
  }
}

/**
 * The badge and the sentence for a shift that is not hers any more; null for one
 * she works.
 */
export function leftShiftNote(
  shift: Pick<NurseShift, "status" | "cancelled">,
): { badge: string; text: string } | null {
  switch (shift.status) {
    case "called_out":
      return {
        badge: "Called out",
        text: "You've already called out of this shift. Your manager is arranging coverage.",
      };
    case "swapped":
      return {
        badge: "Given away",
        text: "You gave this shift away in a swap your manager approved. You do not work it.",
      };
    case "cancelled":
      return {
        badge: shift.cancelled?.by === "leave" ? "Released" : "Taken off",
        text: cancelledShiftText(shift),
      };
    default:
      return null;
  }
}

export interface CalendarMark<S> {
  shift: S;
  /** "shift" is worked; the others are a word on the day, not a shift. */
  kind: "shift" | keyof typeof MARK_WORDS;
}

/** The word on the day for a shift she does not work. */
export const MARK_WORDS = {
  calledOut: "Called out",
  givenAway: "Given away",
  takenOff: "Taken off",
} as const;

/**
 * What a calendar shows of a day's assignments. Only a shift she works is drawn as
 * one, and it comes first. A call-out is named. A shift given away in an open swap,
 * or one her manager took her off, is named too, unless leave covers the day: the
 * leave says it.
 */
export function calendarMarks<S extends { status: string }>(day: {
  shifts: S[];
  leave: unknown;
}): CalendarMark<S>[] {
  const of = (
    kind: CalendarMark<S>["kind"],
    test: (status: string) => boolean,
  ) =>
    day.shifts
      .filter((s) => test(s.status))
      .map((shift) => ({ shift, kind }) as const);
  return [
    ...of("shift", isWorkingStatus),
    ...of("calledOut", (status) => status === "called_out"),
    ...(day.leave
      ? []
      : [
          ...of("givenAway", (status) => status === "swapped"),
          ...of("takenOff", (status) => status === "cancelled"),
        ]),
  ];
}

/** Flatten day buckets into a single date-sorted list of shifts. */
export function flattenShifts(days: NurseDay[]): NurseShift[] {
  const all: NurseShift[] = [];
  for (const d of days) {
    for (const s of d.shifts) all.push(s);
  }
  return all.sort(
    (a, b) =>
      a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime),
  );
}

/**
 * Upcoming shifts (today or later), soonest first, excluding those the nurse
 * has already called out of or that were cancelled/swapped away. `todayStr` is
 * an injectable YYYY-MM-DD so the selection is deterministic in tests.
 */
export function upcomingShifts(
  days: NurseDay[],
  todayStr: string,
  limit?: number,
): NurseShift[] {
  const upcoming = flattenShifts(days).filter(
    (s) =>
      s.date >= todayStr && s.status !== "cancelled" && s.status !== "swapped",
  );
  return typeof limit === "number" ? upcoming.slice(0, limit) : upcoming;
}

/**
 * The single soonest upcoming shift the nurse is still on the hook for (not
 * called out / cancelled / swapped). Returns null when there is none.
 */
export function nextShift(
  days: NurseDay[],
  todayStr: string,
): NurseShift | null {
  const upcoming = flattenShifts(days).filter(
    (s) =>
      s.date >= todayStr &&
      s.status !== "called_out" &&
      s.status !== "cancelled" &&
      s.status !== "swapped",
  );
  return upcoming.length > 0 ? upcoming[0] : null;
}

/**
 * Whole-day difference between two YYYY-MM-DD strings (b - a), computed in UTC
 * to avoid DST drift. Used for the "in N days" countdown on the next-shift hero.
 */
export function daysBetween(aStr: string, bStr: string): number {
  const a = Date.parse(aStr + "T00:00:00Z");
  const b = Date.parse(bStr + "T00:00:00Z");
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.round((b - a) / 86_400_000);
}

/**
 * Friendly relative label for a shift date given today: "Today", "Tomorrow",
 * "in N days", or "" for anything in the past (shouldn't happen for upcoming).
 */
export function countdownLabel(todayStr: string, dateStr: string): string {
  const n = daysBetween(todayStr, dateStr);
  if (n <= 0) return n === 0 ? "Today" : "";
  if (n === 1) return "Tomorrow";
  return `in ${n} days`;
}
