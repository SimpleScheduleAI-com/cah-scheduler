/**
 * Phase 3 in-app notifications — insert helper + pure per-event composers.
 *
 * Design:
 * - The composers are PURE: given the event facts they return a NotificationDraft
 *   (staffId, type, title, body, href). They touch no DB, so
 *   they are fully unit-testable (title/body wording is what tends to regress).
 * - `insertNotification` is the only DB touch. It is db-agnostic: it takes a
 *   drizzle-style `db` with `.insert(table).values(row).run()` and the
 *   notification table, so route handlers pass `db` from "@/db". This keeps the
 *   helper importable in tests without pulling in better-sqlite3.
 * - Notifications are a BEST-EFFORT side effect. Callers wrap every notify call
 *   in try/catch that logs — a failure to notify must never break the main
 *   mutation (a published schedule, an approved swap, a decided leave).
 */

import { formatDateRange, formatDay, formatDayRange } from "@/lib/date/display";

export type NotificationType =
  | "schedule_published"
  | "swap_requested"
  | "swap_response"
  | "swap_decided"
  | "leave_decided"
  | "open_shift_posted"
  | "open_shift_decided"
  | "callout_posted"
  | "assignment_amended";

/** The pure output of a composer — everything needed to insert one row. */
export interface NotificationDraft {
  staffId: string;
  type: NotificationType;
  title: string;
  body: string | null;
  href: string | null;
}

// ---------------------------------------------------------------------------
// Insert helper (the only DB touch)
// ---------------------------------------------------------------------------

/** The row we hand to drizzle's `.values(...)`. */
type NotificationRow = {
  staffId: string;
  type: NotificationType;
  title: string;
  body: string | null;
  href: string | null;
};

/**
 * Minimal structural shape of the drizzle db we need — `db.insert(table)` must
 * expose a `.values(row).run()` chain. `table` and the builder are generic so
 * the real BetterSQLite3Database (whose builder has many extra methods) matches
 * structurally, while tests can pass a tiny stub. The row is constrained to
 * NotificationRow so a typo in the draft is still caught.
 */
interface InsertableDb {
  insert: (table: unknown) => {
    values: (row: NotificationRow) => { run: () => unknown };
  };
}

/**
 * Insert one notification. `notificationTable` is the drizzle table object
 * (schema.notification). Synchronous to match better-sqlite3. Callers must
 * still wrap this in try/catch — see the trigger sites.
 *
 * The db is accepted as `unknown` then narrowed, because the real drizzle db's
 * insert-builder type is far wider than the `.values().run()` slice we use;
 * narrowing here keeps the call sites clean without leaking `any`.
 */
export function insertNotification(
  db: unknown,
  notificationTable: unknown,
  draft: NotificationDraft,
): void {
  const insertable = db as InsertableDb;
  insertable
    .insert(notificationTable)
    .values({
      staffId: draft.staffId,
      type: draft.type,
      title: draft.title,
      body: draft.body,
      href: draft.href,
    })
    .run();
}

// ---------------------------------------------------------------------------
// Pure composers — one per event. Each returns a NotificationDraft.
// ---------------------------------------------------------------------------

const dayOr = (date: string | null, otherwise: string) =>
  date ? formatDay(date) : otherwise;

/**
 * A draft schedule was published. Notify each staff member with a live
 * assignment in it. `scheduleName`, `startDate`, `endDate` are the schedule's
 * own fields. Composers take YYYY-MM-DD dates and write them in words.
 */
export function composeSchedulePublished(params: {
  staffId: string;
  scheduleName: string;
  startDate: string;
  endDate: string;
}): NotificationDraft {
  return {
    staffId: params.staffId,
    type: "schedule_published",
    title: "New schedule published",
    body: `${params.scheduleName}: ${formatDateRange(params.startDate, params.endDate)}`,
    href: "/my",
  };
}

/**
 * A directed swap was created — notify the TARGET nurse that a colleague wants
 * to swap a specific shift for one of theirs.
 */
export function composeSwapRequested(params: {
  targetStaffId: string;
  requesterName: string;
  requesterShiftDate: string | null;
  targetShiftDate: string | null;
  /** The manager entered the request, so the other nurse did not ask. */
  enteredByManager?: boolean;
}): NotificationDraft {
  const theirs = dayOr(params.requesterShiftDate, "their shift");
  const yours = dayOr(params.targetShiftDate, "your shift");
  return {
    staffId: params.targetStaffId,
    type: "swap_requested",
    title: !params.enteredByManager
      ? `Swap request from ${params.requesterName}`
      : `Swap with ${params.requesterName}: do you agree?`,
    body: `${theirs} ↔ ${yours}${params.enteredByManager ? ". Your manager entered this swap." : ""}`,
    href: "/my/swaps",
  };
}

/**
 * The manager entered a directed swap for two nurses without their agreement:
 * ask the nurse whose request it is (her colleague gets `composeSwapRequested`).
 */
export function composeSwapProposed(params: {
  requestingStaffId: string;
  colleagueName: string;
  requesterShiftDate: string | null;
  targetShiftDate: string | null;
}): NotificationDraft {
  return {
    staffId: params.requestingStaffId,
    type: "swap_requested",
    title: `Swap with ${params.colleagueName}: do you agree?`,
    body: `${dayOr(params.requesterShiftDate, "your shift")} ↔ ${dayOr(params.targetShiftDate, "their shift")}. Your manager entered this swap.`,
    href: "/my/swaps",
  };
}

/**
 * The manager put a nurse's agreement to a swap on record: she hears it, and what
 * to do if it is wrong. One draft for each nurse whose agreement was recorded.
 */
export function composeSwapAgreementRecorded(params: {
  staffId: string;
  /** The shift she gives up and the one she takes, as "Mon, Mar 1 (Day Shift, ICU)". */
  ownShift: string;
  otherShift: string;
  otherName: string;
}): NotificationDraft {
  return {
    staffId: params.staffId,
    type: "swap_requested",
    title: "Your manager recorded that you agreed to a swap",
    body: `Your manager recorded that you agreed to swap ${params.ownShift} for ${params.otherShift} with ${params.otherName}. If you did not agree, tell your manager.`,
    href: "/my/swaps",
  };
}

/**
 * The manager logged an open request in a nurse's name. It counts as her own, so
 * nobody asks for her agreement: she hears of it before it is decided.
 */
export function composeOpenSwapLogged(params: {
  staffId: string;
  /** The shift, as "Mon, Mar 1 (Day Shift, ICU)". */
  shift: string;
}): NotificationDraft {
  return {
    staffId: params.staffId,
    type: "swap_requested",
    title: "Your manager logged a swap request for you",
    body: `Your manager logged a request to give away your shift on ${params.shift}. If you did not ask for this, tell your manager.`,
    href: "/my/swaps",
  };
}

/**
 * The target nurse accepted or declined a directed swap — notify the REQUESTER.
 * Accept keeps the swap pending for manager approval; decline ends it.
 */
export function composeSwapResponse(params: {
  requestingStaffId: string;
  targetName: string;
  action: "accept" | "decline";
  /** The manager entered the swap and the requester has not answered yet. */
  needsYourAnswer?: boolean;
}): NotificationDraft {
  const accepted = params.action === "accept";
  return {
    staffId: params.requestingStaffId,
    type: "swap_response",
    title: accepted
      ? `${params.targetName} accepted your swap`
      : `${params.targetName} declined your swap`,
    body: accepted
      ? params.needsYourAnswer
        ? "Accepted. The swap still needs your answer."
        : "Accepted — awaiting manager approval."
      : `Your swap request was declined by ${params.targetName}.`,
    href: "/my/swaps",
  };
}

/** A nurse said yes to a swap that a rule or a change stands in the way of now. One draft for each nurse. */
export function composeSwapCannotGoAhead(params: {
  staffId: string;
  requesterShiftDate: string | null;
  targetShiftDate: string | null;
  why: string;
}): NotificationDraft {
  const dates = [params.requesterShiftDate, params.targetShiftDate]
    .filter((d) => d !== null)
    .map(formatDay)
    .join(" ↔ ");
  return {
    staffId: params.staffId,
    type: "swap_response",
    title: "Swap could not be accepted",
    body: `${dates ? `${dates}. ` : ""}${params.why}`,
    href: "/my/swaps",
  };
}

/**
 * A manager approved or denied a swap. Notify one party (the requester, and the
 * target too for directed swaps — the caller composes one draft per recipient).
 */
export function composeSwapDecided(params: {
  staffId: string;
  outcome: "approved" | "denied";
  /** The manager's own words for a denial, when some were given. */
  reason?: string;
}): NotificationDraft {
  const approved = params.outcome === "approved";
  return {
    staffId: params.staffId,
    type: "swap_decided",
    title: approved ? "Swap approved" : "Swap denied",
    body: approved
      ? "Your manager approved the shift swap."
      : `Your manager denied the shift swap.${params.reason ? ` Reason: ${params.reason}` : ""}`,
    href: "/my/swaps",
  };
}

/**
 * The app denied waiting swaps by itself, because one of their shifts changed
 * hands or went away. One draft per nurse, listing the shifts of each request
 * that names her.
 */
export function composeSwapVoided(params: {
  staffId: string;
  swaps: {
    requesterShiftDate: string | null;
    targetShiftDate: string | null;
  }[];
  why: string;
}): NotificationDraft {
  const dates = params.swaps
    .map((s) =>
      [s.requesterShiftDate, s.targetShiftDate]
        .filter((d) => d !== null)
        .map(formatDay)
        .join(" ↔ "),
    )
    .filter(Boolean)
    .join("; ");
  const several = params.swaps.length > 1;
  return {
    staffId: params.staffId,
    type: "swap_decided",
    title: several
      ? `${params.swaps.length} swap requests closed`
      : "Swap request closed",
    body: `${dates ? `${dates}. ` : ""}${several ? "They can no longer go ahead. For each of them," : "It can no longer go ahead:"} ${params.why}.`,
    href: "/my/swaps",
  };
}

/**
 * A manager approved or denied a leave request — notify the requesting nurse. A
 * denial says why.
 */
export function composeLeaveDecided(params: {
  staffId: string;
  outcome: "approved" | "denied";
  startDate: string;
  endDate: string;
  denialReason?: string | null;
}): NotificationDraft {
  const approved = params.outcome === "approved";
  const why =
    !approved && params.denialReason ? `. Denied: ${params.denialReason}` : "";
  return {
    staffId: params.staffId,
    type: "leave_decided",
    title: approved ? "Leave approved" : "Leave denied",
    body: `${formatDayRange(params.startDate, params.endDate)}${why}`,
    href: "/my/leave",
  };
}

/**
 * An approved leave was cancelled → its nurse, once. Only posted shifts are
 * named: she was never told of a draft.
 */
export function composeLeaveCancelled(params: {
  staffId: string;
  startDate: string;
  endDate: string;
  reason: string;
  backOn: { date: string; shift: string }[];
  notPutBack: { date: string; shift: string }[];
}): NotificationDraft {
  const list = (shifts: { date: string; shift: string }[]) =>
    shifts.map((s) => `${formatDay(s.date)} (${s.shift})`).join("; ");
  const dates = formatDayRange(params.startDate, params.endDate);
  return {
    staffId: params.staffId,
    type: "leave_decided",
    title: "Leave cancelled",
    body: [
      `Your leave for ${dates} was cancelled. Reason: ${params.reason.replace(/\.+$/, "")}.`,
      ...(params.backOn.length
        ? [`You are back on: ${list(params.backOn)}.`]
        : []),
      ...(params.notPutBack.length
        ? [`Not put back: ${list(params.notPutBack)}.`]
        : []),
    ].join(" "),
    href: "/my/leave",
  };
}

/**
 * The link stored on an "open shift posted" notification. It opens the nurse's
 * schedule page like "/my" does (the page ignores the query), and it is also
 * the only record of WHICH posting the notice is about, so that the notice can
 * go away when that posting closes (open-shift-outcome.ts).
 */
export function openShiftPostedHref(openShiftId: string): string {
  return `/my?openShift=${openShiftId}`;
}

/**
 * An open shift was posted that this nurse is rule-eligible to cover. Sent to
 * EVERY eligible nurse, not a top-3 — visibility is not a recommendation
 * (founder direction 2026-08-15). Raising a hand is interest only; the
 * manager confirms the fill.
 */
export function composeOpenShiftPosted(params: {
  staffId: string;
  openShiftId: string;
  date: string;
  shiftLabel: string;
  unit: string;
}): NotificationDraft {
  return {
    staffId: params.staffId,
    type: "open_shift_posted",
    title: "Open shift you could pick up",
    body: `${params.shiftLabel} on ${formatDay(params.date)} (${params.unit}) needs coverage. Interested? Raise your hand from your schedule page.`,
    href: openShiftPostedHref(params.openShiftId),
  };
}

/**
 * How an open shift ended. Asking an agency ends nothing: nobody is assigned.
 * - "not_needed": the nurse who left works the shift again.
 * - "schedule_changed": the schedule was written again; the shift may still be short.
 * - "request_cancelled": the manager closed the request; the same.
 */
export type OpenShiftOutcome =
  "filled" | "not_needed" | "schedule_changed" | "request_cancelled";

const ASKED_AGAIN = "If cover is asked for again, you will see a new request.";

/** What a nurse with a raised hand reads (1.41.8): only what is true of the shift. */
const RAISED_HAND_WORDS: Record<
  OpenShiftOutcome,
  { title: string; body: (shift: string) => string }
> = {
  filled: {
    title: "Open shift filled",
    body: (s) => `${s} has been covered. Thank you for being available.`,
  },
  not_needed: {
    title: "Open shift no longer needs cover",
    body: (s) => `${s} no longer needs cover. Thank you for being available.`,
  },
  schedule_changed: {
    title: "Open shift request closed",
    body: (s) =>
      `${s}: this request was closed because the schedule for that date was changed. ${ASKED_AGAIN}`,
  },
  request_cancelled: {
    title: "Open shift request closed",
    body: (s) => `${s}: your manager closed this request. ${ASKED_AGAIN}`,
  },
};

/**
 * Who hears what when the manager decides an open shift. One draft per person:
 * - the nurse assigned to it: "You were picked" (raised hand or not);
 * - everyone else with a raised hand: it has been covered (by a colleague or an
 *   agency nurse), it no longer needs cover, or the request was closed;
 * - the nurse whose shift it was, and nurses who were only told about it:
 *   nothing (founder, 2026-12-22). Their notice goes away instead.
 */
export function composeOpenShiftDecided(params: {
  outcome: OpenShiftOutcome;
  /** The staff member assigned to the shift; null unless it was filled. */
  assignedStaffId: string | null;
  originalStaffId: string;
  raisedHandStaffIds: string[];
  date: string;
  shiftLabel: string;
  unit: string;
}): NotificationDraft[] {
  const { assignedStaffId, originalStaffId } = params;
  const shiftText = `${params.shiftLabel} on ${formatDay(params.date)} (${params.unit})`;
  const draft = (
    staffId: string,
    title: string,
    body: string,
  ): NotificationDraft => ({
    staffId,
    type: "open_shift_decided",
    title,
    body,
    href: "/my",
  });

  const drafts: NotificationDraft[] = [];
  if (assignedStaffId && assignedStaffId !== originalStaffId) {
    drafts.push(
      draft(
        assignedStaffId,
        "You were picked for an open shift",
        `${shiftText}. Your manager assigned you to this shift.`,
      ),
    );
  }

  const words = RAISED_HAND_WORDS[params.outcome];
  for (const staffId of new Set(params.raisedHandStaffIds)) {
    if (staffId === assignedStaffId || staffId === originalStaffId) continue;
    drafts.push(draft(staffId, words.title, words.body(shiftText)));
  }
  return drafts;
}

/**
 * A callout was created for a shift at least one full day away (approved
 * leave inside the unit's callout threshold). The manager works the
 * escalation chain, but the nurses who could cover it should know it is
 * open — a night nurse should hear that a night shift is vacant (founder
 * direction 2026-09-13, after the Dr. Tara demo). Same-day and past-dated
 * callouts are NOT posted: with hours to go, a board notification is noise.
 * There is no open-shift row to raise a hand on, so the nurse is told to
 * contact the manager.
 */
export function composeCalloutPosted(params: {
  staffId: string;
  date: string;
  shiftLabel: string;
  unit: string;
  daysUntilShift: number;
}): NotificationDraft {
  const when =
    params.daysUntilShift === 1
      ? "tomorrow"
      : `in ${params.daysUntilShift} days`;
  return {
    staffId: params.staffId,
    type: "callout_posted",
    title: "Urgent: shift needs coverage",
    body: `${params.shiftLabel} on ${formatDay(params.date)} (${params.unit}) is ${when} and needs coverage. Tell your manager if you can cover it.`,
    href: "/my",
  };
}

/**
 * A manager changed a PUBLISHED schedule by hand — this nurse was added to or
 * removed from a shift. Only the affected nurse is told; the rest of the unit
 * does not get a second "new schedule" alert for a one-person change.
 */
export function composeAssignmentAmended(params: {
  staffId: string;
  change: "added" | "removed";
  date: string;
  shiftLabel: string;
  unit: string;
  reason: string;
}): NotificationDraft {
  const added = params.change === "added";
  return {
    staffId: params.staffId,
    type: "assignment_amended",
    title: added
      ? "You were added to a published shift"
      : "You were removed from a published shift",
    body: `${params.shiftLabel} on ${formatDay(params.date)} (${params.unit}). Reason: ${params.reason}`,
    href: "/my",
  };
}
