/**
 * What the Open Shifts page says about a coverage request: one answer, from the
 * check made when the list is read (GET /api/open-shifts). What was saved when the
 * request was made (candidates, "replacement candidates found") is out of date as
 * soon as a nurse's week changes and is not shown. No database, so the page uses it.
 */
import { stillNeedsNurse } from "@/lib/coverage/open-shift-status";
import { replacementLeftText } from "@/lib/coverage/replacement-left";
import { stripPracticeMarker } from "@/lib/onboarding/practice-marker";

const REASON_LABELS: Record<string, string> = {
  leave_approved: "Leave approved",
  callout: "Callout",
  schedule_change: "Schedule change",
  other: "Other",
};

/** Why the request was made. Before 1.33.1 the text also said what was found. */
export function coverageReason(reason: string, detail: string | null): string {
  const note = stripPracticeMarker(detail)
    .replace(/ - (replacement candidates found|no candidates available)$/, "")
    // Until 24 Dec 2026 an approved open swap wrote "original notes: none".
    .replace(/ — original notes: none$/, "")
    .replace(" — original notes: ", ". Note: ");
  return note || (REASON_LABELS[reason] ?? reason);
}

interface CoverageFacts<C> {
  status: string;
  /** False: its schedule was archived or replaced (`actionablePlaces`). */
  counted?: boolean;
  /** Not counted, but over: who covered it can still be recorded. */
  canRecord?: boolean;
  /** From the check just made; empty for a closed request. */
  recommendations: C[] | null;
  /** Why none of the hospital's own staff can take it. */
  nobodyReason?: string;
  /** The check failed. */
  notChecked?: boolean;
  /** Who holds a filled place now. */
  filledByName?: string | null;
  /** Who was chosen for a filled place and is off the shift again. */
  replacementLeft?: string | null;
}

/** The best nurse to propose, or a line that says why there is none. Never both. */
export function coverageAnswer<C extends { staffId: string }>(
  request: CoverageFacts<C>,
): { candidate: C | null; line: string | null } {
  const say = (line: string) => ({ candidate: null, line });
  if (!stillNeedsNurse(request.status)) {
    if (request.status !== "filled") return say("Nobody was assigned");
    if (request.replacementLeft)
      return say(replacementLeftText(request.replacementLeft));
    return say(
      request.filledByName ? `Filled by ${request.filledByName}` : "Filled",
    );
  }
  if (request.counted === false)
    return say(
      request.canRecord
        ? "The shift is over and its schedule is archived. You can still record who covered it."
        : "Its schedule was archived or replaced by another one.",
    );
  if (request.notChecked)
    return say(
      "The app could not check who can take this shift. Reload the page.",
    );
  if (request.nobodyReason) return say(request.nobodyReason);
  // An agency is a phone call, not a person to recommend.
  const candidate = request.recommendations?.find(
    (c) => c.staffId !== "agency",
  );
  return candidate
    ? { candidate, line: null }
    : say("None of your staff can take this shift.");
}
