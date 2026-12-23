/**
 * What became of a callout, and how many of each: the one definition for the
 * leader summary, the dashboard, the menu, the To do list, the Callouts page and
 * analytics. No database, so a page can use it too.
 *
 * A callout that was logged by mistake, or whose leave was cancelled, is
 * withdrawn: the nurse works after all, so it was no callout and is in no total.
 */
import type { EscalationStep } from "@/types/callout";
import { closeReasonOf, isLoggedByMistake } from "@/lib/callout/close-callout";
import { isLeaveCancelledReason } from "@/lib/schedules/replace-reasons";

export type CalloutOutcome =
  "byStaff" | "byAgency" | "notFilled" | "stillOpen" | "withdrawn";

export interface CountedCallout {
  status: string;
  replacementSource: string | null;
  escalationStepsTaken: EscalationStep[] | null;
}

export interface CalloutCounts extends Record<CalloutOutcome, number> {
  /** Every callout but the withdrawn ones. */
  total: number;
}

export function calloutOutcome(c: CountedCallout): CalloutOutcome {
  if (c.status === "open") return "stillOpen";
  if (c.status === "filled")
    return c.replacementSource === "agency" ? "byAgency" : "byStaff";
  const reason = closeReasonOf(c.escalationStepsTaken) ?? "";
  return isLoggedByMistake(reason) || isLeaveCancelledReason(reason)
    ? "withdrawn"
    : "notFilled";
}

export function calloutCounts(
  callouts: readonly CountedCallout[],
): CalloutCounts {
  const counts: CalloutCounts = {
    total: 0,
    byStaff: 0,
    byAgency: 0,
    notFilled: 0,
    stillOpen: 0,
    withdrawn: 0,
  };
  for (const c of callouts) {
    const outcome = calloutOutcome(c);
    counts[outcome]++;
    if (outcome !== "withdrawn") counts.total++;
  }
  return counts;
}
