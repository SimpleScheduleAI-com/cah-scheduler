/** Reads the schedules the record rule is asked about (record-schedules.ts). */
import { notInArray } from "drizzle-orm";
import { db } from "@/db";
import { assignment, schedule } from "@/db/schema";
import { WORKING_STATUS_EXCLUDED } from "@/lib/staffing/working-status";
import {
  realWorkSeenFrom,
  type HistorySchedule,
  type RealWork,
  type WorkingOn,
} from "./record-schedules";

/** Every schedule, with whether anybody works in it. */
export function loadHistorySchedules(): HistorySchedule[] {
  const worked = new Set(
    db
      .selectDistinct({ id: assignment.scheduleId })
      .from(assignment)
      .where(notInArray(assignment.status, [...WORKING_STATUS_EXCLUDED]))
      .all()
      .map((r) => r.id),
  );
  return db
    .select()
    .from(schedule)
    .all()
    .map((s) => ({ ...s, hasWork: worked.has(s.id) }));
}

/** Which shifts are real work, seen from the schedule being worked on. */
export function loadRealWork(workingOn?: WorkingOn): RealWork {
  return realWorkSeenFrom(loadHistorySchedules(), workingOn);
}
