import { db } from "@/db";
import { schedule } from "@/db/schema";
import { ne } from "drizzle-orm";
import { currentScheduleForUnit, localToday } from "@/lib/schedules/current";

/** The current schedule of a unit (null: every unit), read from the database. */
export function loadCurrentSchedule(
  unitName: string | null,
  today: string = localToday(),
) {
  const rows = db
    .select()
    .from(schedule)
    .where(ne(schedule.status, "archived"))
    .all();
  return currentScheduleForUnit(unitName, rows, today);
}
