/**
 * The stored overtime flag after a hand change (a call-out logged, a call-out or
 * open shift filled, a swap approved, a manual assignment added or removed). The
 * nurse's whole Monday-to-Sunday week in THAT schedule is re-flagged from the cost
 * rule, and a shift she no longer works (called out, cancelled, swapped away) is
 * never overtime:
 * `isOvertime` is set to whether the shift has premium hours in
 * `scheduleCost(scheduleId)`. So the stored flag equals the cost by construction
 * (same week, same walk order, same view of other schedules as the generator's
 * `recomputeOvertimeFlags`), whichever shift of the week crosses 40 hours and
 * however the change was made. Not the candidate's source ("overtime",
 * "per_diem"): a nurse at 24 hours is not in overtime however she was found.
 *
 * One function for every hand change. No dependency on the scheduling engine.
 * A swap calls it for each nurse and week, in every schedule she has that week
 * (`reflagOvertimeForSwap`); the other hand changes re-flag their own schedule only.
 */
import { db } from "@/db";
import { assignment, shift, shiftDefinition } from "@/db/schema";
import { and, eq, gte, lte } from "drizzle-orm";
import { weekBounds } from "@/lib/date/week";
import { isWorkingStatus } from "@/lib/staffing/load";
import { scheduleCost } from "@/lib/cost/schedule-cost";

/**
 * Re-flag `staffId`'s assignments of `scheduleId`, whatever their status, whose
 * date is in the Monday-to-Sunday week of `date`. Other nurses, other weeks and other schedules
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
    // `overtimeHoursByShift` is keyed without the shift id. Two own shifts of one
    // nurse with the same date and start time cannot exist (the overlap rule), so
    // the key is unique for one nurse in one schedule.
    const premiumHours =
      cost.overtimeHoursByShift.get(`${staffId}|${r.date}|${r.startTime}`) ?? 0;
    const flag = isWorkingStatus(r.status) && premiumHours > 0;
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
 * in it, in EVERY schedule where she has a row that week, not only the swap's
 * own. Hours that leave a Med-Surg week can end the overtime of a shift in the
 * ICU schedule. Call it after the shifts have moved, inside the same transaction.
 */
export function reflagOvertimeForSwap(
  staffIds: string[],
  shiftDates: string[],
): void {
  const weeks = new Set(shiftDates.map((d) => weekBounds(d).weekStart));
  for (const staffId of new Set(staffIds)) {
    for (const week of weeks) {
      const { weekStart, weekEnd } = weekBounds(week);
      const schedules = db
        .selectDistinct({ id: assignment.scheduleId })
        .from(assignment)
        .innerJoin(shift, eq(assignment.shiftId, shift.id))
        .where(
          and(
            eq(assignment.staffId, staffId),
            gte(shift.date, weekStart),
            lte(shift.date, weekEnd),
          ),
        )
        .all();
      for (const s of schedules) {
        reflagOvertimeForStaffWeek(s.id, staffId, week);
      }
    }
  }
}
