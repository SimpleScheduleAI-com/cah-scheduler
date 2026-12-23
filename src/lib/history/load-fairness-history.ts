/**
 * Reads the record of earlier schedules from the database (1.34.0): three
 * things (schedules, the window's working shifts, approved leave), once per
 * generation and once per rule evaluation. `buildFairnessHistory` decides what
 * they mean.
 */
import { and, eq, gte, lt, notInArray } from "drizzle-orm";
import { db } from "@/db";
import { assignment, schedule, shift, staffLeave } from "@/db/schema";
import { addDays } from "@/lib/date/week";
import { WORKING_STATUS_EXCLUDED } from "@/lib/staffing/working-status";
import {
  buildFairnessHistory,
  historyWindowStart,
  type FairnessHistory,
  type HistoryStaff,
} from "./fairness-history";
import { loadHistorySchedules } from "./load-real-work";

export function loadFairnessHistory(
  target: { id: string; unit: string; startDate: string },
  staff: Iterable<HistoryStaff>,
): FairnessHistory {
  const from = historyWindowStart(target.startDate);
  const schedules = loadHistorySchedules();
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
        gte(shift.date, from),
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
        gte(staffLeave.endDate, from),
        lt(staffLeave.startDate, addDays(target.startDate, 1)),
      ),
    )
    .all();
  return buildFairnessHistory(target, schedules, rows, staff, leaves);
}
