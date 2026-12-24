/**
 * What became of a callout, and how many of each: the one definition for the
 * leader summary, the dashboard, the menu, the To do list, the Callouts page and
 * analytics. No database, so a page can use it too.
 *
 * A callout that was logged by mistake, or whose leave was cancelled, is
 * withdrawn: the nurse works after all, so it was no callout and is in no total.
 * One is filled only while somebody holds the place through it: `coveredBy` comes
 * from the rows on the shift (`calloutPlace`), not from who was once chosen. When
 * that person left and the place is empty, it is open again (`lapsed`).
 */
import type { EscalationStep } from "@/types/callout";
import {
  CALLOUT_STATUS_LABELS,
  closeReasonOf,
  isLoggedByMistake,
} from "@/lib/callout/close-callout";
import {
  REPLACEMENT_LEFT,
  replacementLeftText,
} from "@/lib/coverage/replacement-left";
import { isLeaveCancelledReason } from "@/lib/schedules/replace-reasons";

export type CalloutOutcome =
  "byStaff" | "byAgency" | "notFilled" | "stillOpen" | "withdrawn";

export interface CountedCallout {
  status: string;
  escalationStepsTaken: EscalationStep[] | null;
  /** Who holds the place now; null when nobody does. */
  coveredBy: { agency: boolean } | null;
  /** It was filled, but the place is empty again and still needs somebody. */
  lapsed: boolean;
}

export interface CalloutCounts extends Record<CalloutOutcome, number> {
  /** Every callout but the withdrawn ones. */
  total: number;
}

/** Logged by mistake, or the leave behind it was cancelled: no callout after all. */
export function isWithdrawnCallout(
  c: Pick<CountedCallout, "status" | "escalationStepsTaken">,
): boolean {
  if (c.status !== "unfilled_approved") return false;
  const reason = closeReasonOf(c.escalationStepsTaken) ?? "";
  return isLoggedByMistake(reason) || isLeaveCancelledReason(reason);
}

export function calloutOutcome(c: CountedCallout): CalloutOutcome {
  if (c.status === "open" || c.lapsed) return "stillOpen";
  if (isWithdrawnCallout(c)) return "withdrawn";
  if (c.status !== "filled" || !c.coveredBy) return "notFilled";
  return c.coveredBy.agency ? "byAgency" : "byStaff";
}

export const CALLOUT_SOURCE_LABELS: Record<string, string> = {
  float: "Float Pool",
  per_diem: "Per Diem",
  overtime: "Extra Shift",
  agency: "Agency",
};

interface ShownCallout extends CountedCallout {
  replacementStaffId: string | null;
  replacementSource: string | null;
  replacementFirstName: string | null;
  replacementLastName: string | null;
  coveredBy: { staffId: string; name: string; agency: boolean } | null;
}

/** What the Callouts page says became of one: the badge, and the line with it. */
export function calloutAnswer(c: ShownCallout): {
  label: string;
  variant: "default" | "secondary" | "destructive" | "outline";
  line: string | null;
} {
  const chosen = [c.replacementFirstName, c.replacementLastName]
    .filter(Boolean)
    .join(" ");
  if (c.status === "filled" && !c.coveredBy)
    return {
      label: REPLACEMENT_LEFT,
      variant: "destructive",
      line: replacementLeftText(chosen),
    };
  switch (calloutOutcome(c)) {
    case "stillOpen":
      return {
        label: CALLOUT_STATUS_LABELS.open,
        variant: "destructive",
        line: null,
      };
    case "withdrawn":
      return {
        label: "Withdrawn",
        variant: "outline",
        line: closeReasonOf(c.escalationStepsTaken),
      };
    case "notFilled":
      return {
        label: CALLOUT_STATUS_LABELS.unfilled_approved,
        variant: "secondary",
        line: closeReasonOf(c.escalationStepsTaken),
      };
    default: {
      const by = c.coveredBy!;
      // Another nurse took the shift from the one who was chosen.
      const source =
        by.staffId !== c.replacementStaffId
          ? chosen && `took over from ${chosen}`
          : c.replacementSource &&
            (CALLOUT_SOURCE_LABELS[c.replacementSource] ?? c.replacementSource);
      return {
        label: CALLOUT_STATUS_LABELS.filled,
        variant: "default",
        line: [by.name, source].filter(Boolean).join(", "),
      };
    }
  }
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
