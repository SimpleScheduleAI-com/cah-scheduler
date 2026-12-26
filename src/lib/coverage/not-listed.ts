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
  drafts: {
    id: string;
    name: string;
    shifts: number;
    /** Its shifts whose open places all have a request on the page: not in `shifts`. */
    requested: number;
    empty: boolean;
  }[];
}

export const openShiftsHeadline = (n: number): string =>
  `${countOf(n, "open shift request")} still ${n === 1 ? "needs" : "need"} a nurse`;

export const COUNTS_REQUESTS_ONLY =
  "Counts only the requests on this page, not gaps in a draft schedule.";

/** The warning under the number, with a button to To do; null when nothing is missing. */
export function publishedNotListedText(n: number): string | null {
  return n === 0
    ? null
    : `${countOf(n, "shift")} in ${n === 1 ? "a published schedule still needs" : "published schedules still need"} cover and ${n === 1 ? "is" : "are"} not on this page.`;
}

/** In the empty list, so that it does not read as "nothing to do". */
export const emptyListText = (publishedShifts: number): string =>
  `Nothing is listed here, but ${countOf(publishedShifts, "shift")} still ${publishedShifts === 1 ? "needs" : "need"} cover: see the warning at the top of this page.`;

/** Said after the draft's name, which links to it. */
export const draftNotListedText = (
  d: Pick<NotListed["drafts"][number], "shifts" | "requested" | "empty">,
): string =>
  d.empty
    ? "(draft) has nobody on it yet"
    : d.requested > 0
      ? `(draft) has ${countOf(d.shifts, "other shift")} with an open place, besides ${countOf(d.requested, "shift")} with a request on this page`
      : `(draft) has ${countOf(d.shifts, "shift")} with an open place`;
