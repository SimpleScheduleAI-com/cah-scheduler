/**
 * The night before leave (1.32.0). Leave blocks a shift by the date the shift
 * STARTS, so a 19:00-07:00 night the evening before leave is allowed and ends
 * at 7 a.m. on the first leave day. Founder, 2026-12-22: avoid it, do not
 * forbid it. The hard leave rule is unchanged; three places ask whether a
 * shift is such a night, and all ask here:
 *  - the closing phase's last goal, which exchanges it away (closing-phase.ts);
 *  - the final fill's order of choice, between equals (choice.ts);
 *  - the manager's flag on one that stays (rules/preference-match.ts).
 */
import type { StaffLeaveInfo } from "@/lib/engine/rules/types";
import { addDays } from "@/lib/date/week";

/** What the question needs of a shift or an assignment. */
interface ShiftTimes {
  date: string; // YYYY-MM-DD, the day it starts
  startTime: string; // HH:mm
  durationHours: number;
}

/**
 * True when the shift starts the day before an approved leave of this nurse
 * and ends after midnight, on the first day of that leave. A shift ending
 * exactly at midnight does not touch the leave day.
 */
export function endsOnLeave(
  staffId: string,
  shift: ShiftTimes,
  leaves: readonly StaffLeaveInfo[],
): boolean {
  const own = leaves.filter(
    (l) => l.staffId === staffId && l.status === "approved",
  );
  if (own.length === 0) return false;
  const [hours, minutes] = shift.startTime.split(":").map(Number);
  if (hours + minutes / 60 + shift.durationHours <= 24) return false;
  const endDate = addDays(shift.date, 1);
  return own.some((l) => l.startDate === endDate);
}
