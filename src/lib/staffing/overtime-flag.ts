/**
 * The stored overtime flag after a hand change (a call-out logged, a call-out or
 * open shift filled, a swap approved, a manual assignment added or removed). The nurse's whole
 * Monday-to-Sunday week in THAT schedule is re-flagged from the cost rule:
 * `isOvertime` is set to whether the shift has premium hours in
 * `scheduleCost(scheduleId)`. So the stored flag equals the cost by construction
 * (same week, same walk order, same view of other schedules as the generator's
 * `recomputeOvertimeFlags`), whichever shift of the week crosses 40 hours and
 * however the change was made. Not the candidate's source ("overtime",
 * "per_diem"): a nurse at 24 hours is not in overtime however she was found.
 *
 * One function for every hand change. No dependency on the scheduling engine.
 * A swap calls it for each nurse, week and schedule (`reflagOvertimeForSwap`).
 */
import { db } from "@/db";
import { assignment, shift, shiftDefinition } from "@/db/schema";
import { and, eq, gte, lte } from "drizzle-orm";
import { weekBounds } from "@/lib/date/week";
import { isWorkingStatus } from "@/lib/staffing/load";
import { scheduleCost } from "@/lib/cost/schedule-cost";

/**
 * Re-flag `staffId`'s working assignments of `scheduleId` whose date is in the
 * Monday-to-Sunday week of `date`. Other nurses, other weeks and other schedules
 * are never touched. Call it after the write, inside the same transaction where
 * there is one.
 */
export function reflagOvertimeForStaffWeek(
  scheduleId: string,
  staffId: string,
  date: string,
): void {
  const cost = scheduleCost(scheduleId);
  const { weekStart, weekEnd } = weekBounds(date);
  const rows = db
    .select({
      id: assignment.id,
      status: assignment.status,
      isOvertime: assignment.isOvertime,
      date: shift.date,
      startTime: shiftDefinition.startTime,
    })
    .from(assignment)
    .innerJoin(shift, eq(assignment.shiftId, shift.id))
    .innerJoin(shiftDefinition, eq(shift.shiftDefinitionId, shiftDefinition.id))
    .where(
      and(
        eq(assignment.scheduleId, scheduleId),
        eq(assignment.staffId, staffId),
        gte(shift.date, weekStart),
        lte(shift.date, weekEnd),
      ),
    )
    .all();
  for (const r of rows) {
    if (!isWorkingStatus(r.status)) continue;
    // `overtimeHoursByShift` is keyed without the shift id. Two own shifts of one
    // nurse with the same date and start time cannot exist (the overlap rule), so
    // the key is unique for one nurse in one schedule.
    const premiumHours =
      cost.overtimeHoursByShift.get(`${staffId}|${r.date}|${r.startTime}`) ?? 0;
    const flag = premiumHours > 0;
    if (flag !== r.isOvertime) {
      db.update(assignment)
        .set({ isOvertime: flag })
        .where(eq(assignment.id, r.id))
        .run();
    }
  }
}

/**
 * After an approved swap: re-flag every nurse in it, for the week of every shift
 * in it, in every schedule in it. All combinations, because hours that move into
 * or out of one schedule also change which shift crosses 40 hours in the other.
 * Call it after the shifts have moved, inside the same transaction.
 */
export function reflagOvertimeForSwap(
  staffIds: string[],
  shifts: { scheduleId: string; date: string }[],
): void {
  const scheduleIds = new Set(shifts.map((s) => s.scheduleId));
  const weeks = new Set(shifts.map((s) => weekBounds(s.date).weekStart));
  for (const scheduleId of scheduleIds) {
    for (const staffId of new Set(staffIds)) {
      for (const week of weeks) {
        reflagOvertimeForStaffWeek(scheduleId, staffId, week);
      }
    }
  }
}
