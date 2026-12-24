/**
 * Reads the weekends worked after a schedule from the database (1.37.2), once
 * per generation. `buildLaterWeekends` decides which of them count.
 */
import { and, eq, gt, lte, notInArray } from "drizzle-orm";
import { db } from "@/db";
import { assignment, shift } from "@/db/schema";
import { addDays, isWeekend } from "@/lib/date/week";
import { WORKING_STATUS_EXCLUDED } from "@/lib/staffing/working-status";
import {
  buildLaterWeekends,
  laterWindowEnd,
  type LaterWeekends,
} from "./later-weekends";
import { loadHistorySchedules } from "./load-real-work";
import type { WorkingOn } from "./record-schedules";

/** Undefined when nobody works a weekend after it: then there is nothing to count. */
export function loadLaterWeekends(
  target: WorkingOn,
): LaterWeekends | undefined {
  const rows = db
    .select({
      staffId: assignment.staffId,
      date: shift.date,
      scheduleId: assignment.scheduleId,
    })
    .from(assignment)
    .innerJoin(shift, eq(assignment.shiftId, shift.id))
    .where(
      and(
        gt(shift.date, target.endDate),
        // The Sunday of the last weekend read.
        lte(shift.date, addDays(laterWindowEnd(target.endDate), 1)),
        notInArray(assignment.status, [...WORKING_STATUS_EXCLUDED]),
      ),
    )
    .all()
    .filter((r) => isWeekend(r.date));
  if (rows.length === 0) return undefined;
  const later = buildLaterWeekends(target, loadHistorySchedules(), rows);
  return later.worked.size > 0 ? later : undefined;
}
