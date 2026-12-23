/**
 * The one rule for which schedule a unit shows, and what it is: the dashboard,
 * the To do page, the leader summary and the analytics default go through it,
 * so they cannot disagree, and a schedule of the future or the past is never
 * shown as if it were now.
 *
 * Pure: no database access. `today` is the hospital's date (`hospitalToday`).
 */

import { formatDateAs } from "@/lib/date/display";
import { PRN_TEMPLATE_SCHEDULE_ID } from "@/lib/prn-availability";

export interface CurrentCandidate {
  id: string;
  unit: string;
  status: string;
  startDate: string;
  endDate: string;
  createdAt?: string | null;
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
 * - `current`: published and covers today;
 * - `draft`: covers today but is not published;
 * - `next`: nothing covers today, this one starts next (published or not);
 * - `ended`: nothing covers today or follows, this one was the last.
 */
export type ShownState = "current" | "draft" | "next" | "ended";

export interface ShownSchedule<T> {
  schedule: T;
  state: ShownState;
}

/**
 * The schedule a unit shows today. With `unitName` null every unit's schedules
 * are candidates (a hospital with one unit).
 */
export function shownSchedule<T extends CurrentCandidate>(
  unitName: string | null,
  schedules: readonly T[],
  today: string,
): ShownSchedule<T> | null {
  const isPublished = (s: T) => s.status === "published";
  const publishedFirst = (a: T, b: T) =>
    Number(isPublished(b)) - Number(isPublished(a));
  const candidates = schedules
    .filter(
      (s) =>
        isCurrentCandidate(s) && (unitName === null || s.unit === unitName),
    )
    .sort((a, b) => publishedFirst(a, b) || newestFirst(a, b));

  const covering = candidates.find(
    (s) => s.startDate <= today && today <= s.endDate,
  );
  if (covering)
    return {
      schedule: covering,
      state: isPublished(covering) ? "current" : "draft",
    };
  // The sorts are stable: a published schedule stays before a draft on a tie.
  const next = candidates
    .filter((s) => s.startDate > today)
    .sort((a, b) => a.startDate.localeCompare(b.startDate))[0];
  if (next) return { schedule: next, state: "next" };
  const ended = [...candidates].sort((a, b) =>
    b.endDate.localeCompare(a.endDate),
  )[0];
  return ended ? { schedule: ended, state: "ended" } : null;
}

const longDate = (iso: string) => formatDateAs(iso, "EEE, MMM d");

/** What the screens say beside the schedule; null when it is published and covers today. */
export function shownScheduleNote(
  unitName: string | null,
  shown: ShownSchedule<{
    name: string;
    status: string;
    startDate: string;
    endDate: string;
  }> | null,
): string | null {
  const forUnit = unitName ? ` for ${unitName}` : "";
  if (!shown) return `No schedule yet${forUnit}.`;
  const { schedule, state } = shown;
  const nothing = `No schedule covers today${forUnit}.`;
  switch (state) {
    case "current":
      return null;
    case "draft":
      return "Draft, not published";
    case "next":
      return `${nothing} Next: "${schedule.name}" starts ${longDate(schedule.startDate)}.${schedule.status === "draft" ? " It is a draft, not published." : ""}`;
    case "ended":
      return `${nothing} The last one, "${schedule.name}", ended ${longDate(schedule.endDate)}.`;
  }
}
