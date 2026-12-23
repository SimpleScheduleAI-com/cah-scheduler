/**
 * The dates PRN (per-diem) staff have offered: every submission of a person,
 * across all schedules, merged. The one loader for the rule context (and so the
 * rule and the generator) and for swap validation.
 */
import { db } from "@/db";
import { prnAvailability } from "@/db/schema";

export function loadPrnDatesByStaff(): Map<string, Set<string>> {
  const datesByStaff = new Map<string, Set<string>>();
  for (const p of db.select().from(prnAvailability).all()) {
    const dates = datesByStaff.get(p.staffId) ?? new Set<string>();
    for (const d of (p.availableDates as string[]) ?? []) {
      dates.add(d);
    }
    datesByStaff.set(p.staffId, dates);
  }
  return datesByStaff;
}

/**
 * Whether PRN availability allows this person to work `date`: a per-diem nurse
 * only on a date she offered; everyone else (agency included) always.
 */
export function prnMayWork(
  person: { id: string; employmentType: string },
  date: string,
): boolean {
  if (person.employmentType !== "per_diem") return true;
  return loadPrnDatesByStaff().get(person.id)?.has(date) ?? false;
}
