import { db } from "@/db";
import { schedule } from "@/db/schema";
import { ne } from "drizzle-orm";
import { hospitalToday } from "@/lib/date/hospital-time";
import { shownSchedule, type ShownSchedule } from "@/lib/schedules/current";

export type ScheduleRow = typeof schedule.$inferSelect;

/** Every schedule that is not archived. */
export function loadSchedules(): ScheduleRow[] {
  return db
    .select()
    .from(schedule)
    .where(ne(schedule.status, "archived"))
    .all();
}

/** With the archived ones too: for a reader of the past. */
export function loadAllSchedules(): ScheduleRow[] {
  return db.select().from(schedule).all();
}

/** The schedule a unit shows today (null: every unit), read from the database. */
export function loadShownSchedule(
  unitName: string | null,
  today: string = hospitalToday(),
): ShownSchedule<ScheduleRow> | null {
  return shownSchedule(unitName, loadSchedules(), today);
}
