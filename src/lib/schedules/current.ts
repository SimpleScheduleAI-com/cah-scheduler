/**
 * The one rule for "which schedule is current for a unit". The dashboard, the
 * analytics default and anything else that has to show "the" schedule of a unit
 * go through it, so they cannot disagree.
 *
 * Pure: no database access. `today` is a local calendar date (YYYY-MM-DD).
 */

import { format } from "date-fns";
import { PRN_TEMPLATE_SCHEDULE_ID } from "@/lib/prn-availability";

export interface CurrentCandidate {
  id: string;
  unit: string;
  status: string;
  startDate: string;
  endDate: string;
  createdAt?: string | null;
}

/** Today as a local calendar date, YYYY-MM-DD. */
export function localToday(now: Date = new Date()): string {
  return format(now, "yyyy-MM-dd");
}

/**
 * Archived schedules and the import's "PRN Import Template" schedule are never
 * current, whatever their dates or unit.
 */
export function isCurrentCandidate(s: CurrentCandidate): boolean {
  return s.status !== "archived" && s.id !== PRN_TEMPLATE_SCHEDULE_ID;
}

/** Newest period first; creation time and id break ties so the pick is stable. */
function newestFirst(a: CurrentCandidate, b: CurrentCandidate): number {
  return (
    b.startDate.localeCompare(a.startDate) ||
    b.endDate.localeCompare(a.endDate) ||
    (b.createdAt ?? "").localeCompare(a.createdAt ?? "") ||
    b.id.localeCompare(a.id)
  );
}

/**
 * A unit's current schedule: its published schedule covering today, else its
 * most recent published one, else its most recent draft. With `unitName` null
 * every unit's schedules are candidates (a hospital with one unit).
 */
export function currentScheduleForUnit<T extends CurrentCandidate>(
  unitName: string | null,
  schedules: readonly T[],
  today: string,
): T | null {
  const candidates = schedules.filter(
    (s) => isCurrentCandidate(s) && (unitName === null || s.unit === unitName),
  );
  const published = candidates
    .filter((s) => s.status === "published")
    .sort(newestFirst);
  const covering = published.find(
    (s) => s.startDate <= today && today <= s.endDate,
  );
  if (covering) return covering;
  if (published.length > 0) return published[0];
  const drafts = candidates
    .filter((s) => s.status === "draft")
    .sort(newestFirst);
  return drafts[0] ?? null;
}
