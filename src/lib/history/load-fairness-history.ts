/**
 * Reads the record of earlier schedules from the database (1.34.0): the
 * schedules, the working shifts of the look-back window and of the holidays of
 * the last twelve months (1.36.0), the holiday list and approved leave, once per
 * generation and once per rule evaluation. `buildFairnessHistory` and
 * `buildHolidayHistory` decide what they mean.
 */
import { and, eq, gte, inArray, lt, lte, notInArray, or } from "drizzle-orm";
import { db } from "@/db";
import {
  assignment,
  publicHoliday,
  schedule,
  shift,
  staffLeave,
} from "@/db/schema";
import { addDays } from "@/lib/date/week";
import { WORKING_STATUS_EXCLUDED } from "@/lib/staffing/working-status";
import {
  buildFairnessHistory,
  historyWindowStart,
  type FairnessHistory,
  type HistoryStaff,
} from "./fairness-history";
import { buildHolidayHistory, holidayReadFrom } from "./holiday-history";
import { loadHistorySchedules } from "./load-real-work";

export function loadFairnessHistory(
  target: { id: string; unit: string; startDate: string; endDate: string },
  staff: Iterable<HistoryStaff>,
): FairnessHistory {
  const from = historyWindowStart(target.startDate);
  const holidaysFrom = holidayReadFrom(target.startDate, target.endDate);
  const schedules = loadHistorySchedules();
  const holidays = db
    .select({ date: publicHoliday.date, name: publicHoliday.name })
    .from(publicHoliday)
    .where(
      and(
        eq(publicHoliday.isActive, true),
        gte(publicHoliday.date, holidaysFrom),
        lte(publicHoliday.date, target.endDate),
      ),
    )
    .all();
  const rows = db
    .select({
      staffId: assignment.staffId,
      date: shift.date,
      scheduleId: assignment.scheduleId,
      unit: schedule.unit,
    })
    .from(assignment)
    .innerJoin(shift, eq(assignment.shiftId, shift.id))
    .innerJoin(schedule, eq(assignment.scheduleId, schedule.id))
    .where(
      and(
        or(
          gte(shift.date, from),
          inArray(
            shift.date,
            holidays.map((h) => h.date),
          ),
        ),
        lt(shift.date, target.startDate),
        notInArray(assignment.status, [...WORKING_STATUS_EXCLUDED]),
      ),
    )
    .all();
  const leaves = db
    .select()
    .from(staffLeave)
    .where(
      and(
        eq(staffLeave.status, "approved"),
        // The Sunday of a weekend the start splits is still one of its days.
        gte(staffLeave.endDate, from < holidaysFrom ? from : holidaysFrom),
        lt(staffLeave.startDate, addDays(target.startDate, 1)),
      ),
    )
    .all();
  const people = [...staff];
  return {
    ...buildFairnessHistory(target, schedules, rows, people, leaves),
    holidays: buildHolidayHistory(
      target,
      holidays,
      schedules,
      rows,
      people,
      leaves,
    ),
  };
}
