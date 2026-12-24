/**
 * What an open shift's status means, for the routes, the counters and the page.
 * No database, so a page can use it too.
 *
 * "approved" is stored when the manager asks an agency: nobody is assigned, so
 * the place still needs a nurse until it is filled or cancelled.
 */
import {
  REPLACEMENT_LEFT,
  replacementLeftText,
} from "@/lib/coverage/replacement-left";
import {
  isLeaveCancelledReason,
  isPutBackReason,
  replaceReasonOf,
} from "@/lib/schedules/replace-reasons";

export const STILL_OPEN_STATUSES = [
  "pending_approval",
  "approved",
  "no_candidates",
] as const;

export function stillNeedsNurse(status: string): boolean {
  return (STILL_OPEN_STATUSES as readonly string[]).includes(status);
}

type BadgeVariant = "default" | "secondary" | "destructive" | "outline";

/**
 * The words and colour of an open shift's status. An empty place that none of the
 * hospital's own staff can take reads the same whether that was so when it was
 * posted ("no_candidates") or became so later (`nobodyReason`).
 */
export function openShiftStatusBadge(row: {
  status: string;
  /** False: its schedule was archived or replaced, so it waits for nobody. */
  counted?: boolean;
  reason: string;
  notes?: string | null;
  nobodyReason?: string;
  /** A filled one whose nurse is off the shift again: who that was. */
  replacementLeft?: string | null;
}): { label: string; variant: BadgeVariant; detail?: string } {
  if (row.counted === false && stillNeedsNurse(row.status))
    return { label: "Not counted", variant: "outline" };
  switch (row.status) {
    case "approved":
      return { label: "Agency requested", variant: "default" };
    case "filled":
      if (row.replacementLeft)
        return {
          label: REPLACEMENT_LEFT,
          variant: "destructive",
          detail: replacementLeftText(row.replacementLeft),
        };
      return { label: "Filled", variant: "secondary" };
    case "cancelled": {
      const closed =
        isPutBackReason(row.notes) || isLeaveCancelledReason(row.notes)
          ? row.notes
          : replaceReasonOf(row.notes);
      if (closed)
        return { label: "Cancelled", variant: "outline", detail: closed };
      return row.reason === "leave_approved"
        ? {
            label: "Coverage Waived",
            variant: "outline",
            detail: "Staff still on leave",
          }
        : { label: "Cancelled", variant: "outline" };
    }
    default:
      return row.status === "no_candidates" || row.nobodyReason
        ? { label: "No Candidates", variant: "destructive" }
        : { label: "Pending Approval", variant: "default" };
  }
}

/** Whom to ask an agency for: a charge place needs an RN who can be charge. */
export const agencyRole = (role: string, charge: boolean): string =>
  charge ? "charge-qualified RN" : role;

/** The line beside "Contact Agency". */
export function agencyAskText(place: {
  charge: boolean;
  nobodyOnStaff: boolean;
  unit: string;
  date: string;
}): string {
  const records = "This records the request; it does not assign anybody.";
  if (!place.charge) return `Ask an agency for a nurse. ${records}`;
  const ask = `Ask an agency for: ${agencyRole("RN", true)}, ${place.unit}, ${place.date}. ${records}`;
  return place.nobodyOnStaff
    ? `Nobody on your staff can take this charge place. ${ask}`
    : ask;
}

/** The message after "Contact Agency": what was recorded, not a replacement. */
export function agencyRequestedText(shift: {
  role: string;
  unit: string;
  date: string;
}): string {
  return `Agency request recorded for ${shift.role}, ${shift.unit}, ${shift.date}. Nobody is assigned yet.`;
}
