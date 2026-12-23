/**
 * Per-diem (PRN) staff who have offered no date for the period being prepared:
 * the one answer for the dashboard, the menu's badge and the PRN Availability
 * page. Dates offered for an earlier period do not make somebody ready for the
 * next one.
 *
 * The period is the unit's next schedule to start; without one, what is left of
 * the schedule that covers today. With neither there is nothing to offer dates
 * for, and nobody is missing. Reads only.
 */
import { db } from "@/db";
import { staff } from "@/db/schema";
import { and, eq } from "drizzle-orm";
import { hospitalToday } from "@/lib/date/hospital-time";
import { isCurrentCandidate } from "@/lib/schedules/current";
import { loadSchedules } from "@/lib/schedules/current-db";
import { loadPrnDatesByStaff } from "@/lib/staffing/prn-dates";

export interface PrnMissing {
  id: string;
  firstName: string;
  lastName: string;
  /** The dates nobody heard about, both included. */
  from: string;
  to: string;
}

export function prnWithoutDates(today: string = hospitalToday()): PrnMissing[] {
  const people = db
    .select({
      id: staff.id,
      firstName: staff.firstName,
      lastName: staff.lastName,
      homeUnit: staff.homeUnit,
    })
    .from(staff)
    .where(and(eq(staff.isActive, true), eq(staff.employmentType, "per_diem")))
    .all();
  if (people.length === 0) return [];
  const schedules = loadSchedules().filter(isCurrentCandidate);
  const offered = loadPrnDatesByStaff();

  const periodFor = (unitName: string | null) => {
    const own = schedules.filter((s) => !unitName || s.unit === unitName);
    const next = own
      .filter((s) => s.startDate > today)
      .sort((a, b) => a.startDate.localeCompare(b.startDate))[0];
    if (next) return { from: next.startDate, to: next.endDate };
    const now = own
      .filter((s) => s.startDate <= today && today <= s.endDate)
      .sort((a, b) => b.endDate.localeCompare(a.endDate))[0];
    return now ? { from: today, to: now.endDate } : null;
  };

  return people.flatMap(({ homeUnit, ...person }) => {
    const period = periodFor(homeUnit);
    if (!period) return [];
    const has = [...(offered.get(person.id) ?? [])].some(
      (d) => period.from <= d && d <= period.to,
    );
    return has ? [] : [{ ...person, ...period }];
  });
}
