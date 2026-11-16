/**
 * The stored overtime flag of a hand fill (a callout replacement, a filled
 * open shift, a manual assignment), from hours: the hours the person already
 * works in her Monday-to-Sunday week on earlier dates, plus this shift, more
 * than 40. That is what the generator's flag means (`recomputeOvertimeFlags`
 * walks a week in date order), so the badge agrees with the overtime dollars
 * (`scheduleCost`): the shift that crosses 40 hours is the one flagged. It never
 * reads the candidate's source ("overtime", "per_diem"): a nurse at 24 hours is
 * not in overtime however she was found.
 *
 * One function for every fill. No dependency on the scheduling engine.
 */
import { db } from "@/db";
import { assignment, shift, shiftDefinition } from "@/db/schema";
import { and, eq, gte, lte, ne } from "drizzle-orm";
import { weekBounds } from "@/lib/date/week";
import { WEEKLY_OVERTIME_THRESHOLD } from "@/lib/cost/labor-cost";

/** Hours `staffId` works in the Monday-to-Sunday week of `shiftDate`, on dates before it. */
export function weekHoursBefore(staffId: string, shiftDate: string): number {
  const { weekStart, weekEnd } = weekBounds(shiftDate);
  const rows = db
    .select({
      date: shift.date,
      durationHours: shiftDefinition.durationHours,
    })
    .from(assignment)
    .innerJoin(shift, eq(assignment.shiftId, shift.id))
    .innerJoin(shiftDefinition, eq(shift.shiftDefinitionId, shiftDefinition.id))
    .where(
      and(
        eq(assignment.staffId, staffId),
        gte(shift.date, weekStart),
        lte(shift.date, weekEnd),
        // Hours she is no longer working do not count toward overtime.
        ne(assignment.status, "called_out"),
        ne(assignment.status, "cancelled"),
        ne(assignment.status, "swapped"),
      ),
    )
    .all();
  return rows
    .filter((r) => r.date < shiftDate)
    .reduce((sum, r) => sum + r.durationHours, 0);
}

/** Whether a shift of `durationHours` on `shiftDate` is overtime for `staffId`. */
export function overtimeFlagForFill(
  staffId: string,
  shiftDate: string,
  durationHours: number,
): boolean {
  return (
    weekHoursBefore(staffId, shiftDate) + durationHours >
    WEEKLY_OVERTIME_THRESHOLD
  );
}
