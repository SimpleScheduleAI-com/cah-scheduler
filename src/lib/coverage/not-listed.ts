/**
 * What the Open Shifts page's number counts, and what it leaves out (1.41.7). The
 * number is the open shift requests that still need a nurse: places a nurse left
 * through leave or a swap. A callout, and a place nobody was asked to fill, have
 * no request, so the page names them beside its number. No database.
 */
import { countOf } from "@/lib/text/count";

export interface NotListed {
  /** Shifts still to come in published schedules, with a callout or an open place and no request for it. */
  publishedShifts: number;
  /** Drafts with such shifts. */
  drafts: { id: string; name: string; shifts: number; empty: boolean }[];
}

export const openShiftsHeadline = (n: number): string =>
  `${countOf(n, "open shift request")} still ${n === 1 ? "needs" : "need"} a nurse`;

export const COUNTS_REQUESTS_ONLY =
  "Counts only the requests on this page, not gaps in a draft schedule.";

/** Null when there is nothing to add; the page puts a link to To do after it. */
export function publishedNotListedText(n: number): string | null {
  return n === 0
    ? null
    : `Not on this page: ${countOf(n, "shift")} in published schedules with a callout or an open place that nobody covers yet.`;
}

/** Said after the draft's name, which links to it. */
export const draftNotListedText = (
  d: Pick<NotListed["drafts"][number], "shifts" | "empty">,
): string =>
  d.empty
    ? "(draft) has nobody on it yet"
    : `(draft) has ${countOf(d.shifts, "shift")} with an open place`;
