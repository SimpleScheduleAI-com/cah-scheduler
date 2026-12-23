/**
 * The one schedule record every per-diem availability row is tied to
 * (`prn_availability.schedule_id` must name a schedule). Takes the database as a
 * parameter and never opens one, so the development seed can use it too.
 */
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { eq } from "drizzle-orm";
import * as schema from "../../db/schema";
import { PRN_TEMPLATE_SCHEDULE_ID } from "../prn-availability";

/**
 * Makes sure the template record exists and returns its id. Safe to call any
 * number of times. Call it inside the transaction that writes the availability
 * row. The record is archived, so no page shows it as a schedule, and its unit
 * and dates mean nothing.
 */
export function ensurePrnTemplateSchedule(
  db: BetterSQLite3Database<typeof schema>,
): string {
  const existing = db
    .select({ id: schema.schedule.id })
    .from(schema.schedule)
    .where(eq(schema.schedule.id, PRN_TEMPLATE_SCHEDULE_ID))
    .get();
  if (!existing) {
    db.insert(schema.schedule)
      .values({
        id: PRN_TEMPLATE_SCHEDULE_ID,
        name: "PRN Import Template",
        startDate: "2026-01-01",
        endDate: "2027-12-31",
        unit: db.select().from(schema.unit).all()[0]?.name ?? "ICU",
        status: "archived",
      })
      .run();
  }
  return PRN_TEMPLATE_SCHEDULE_ID;
}
