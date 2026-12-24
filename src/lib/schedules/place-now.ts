/**
 * Who holds a nurse's place on a shift NOW, after she left it. A request for
 * cover remembers who was chosen, not who is still there: the replacement may
 * have been removed, called out, on leave or swapped away since. So the chain is
 * followed from request to person to that person's own request, and only a
 * working row on the shift counts as holding the place.
 *
 * Synchronous: call it inside the transaction of the change.
 */
import { db } from "@/db";
import {
  assignment,
  callout,
  openShift,
  shiftSwapRequest,
  staff,
} from "@/db/schema";
import { and, eq, or } from "drizzle-orm";
import { logAuditEvent } from "@/lib/audit/logger";
import { getStaffingSnapshot } from "@/lib/audit/staffing-context";
import { withCloseReason } from "@/lib/callout/close-callout";
import {
  cancelOpenShifts,
  type OpenShiftRow,
} from "@/lib/coverage/cancel-open-shifts";
import { stillNeedsNurse } from "@/lib/coverage/open-shift-status";
import {
  addedByHand,
  logPosition,
  placeTakenBy,
} from "@/lib/schedules/put-back";
import { isReplacedRecord } from "@/lib/schedules/replaced-record";
import { isWorkingStatus } from "@/lib/staffing/working-status";

type AssignmentRow = typeof assignment.$inferSelect;
type CalloutRow = typeof callout.$inferSelect;

/** A request for cover: a callout or an open shift. */
type Request = {
  /** Where it was made in the change log; 0 when the log does not have it. */
  at: number;
  open: boolean;
  /** Who was chosen, when somebody was. */
  filledBy: string | null;
} & ({ callout: CalloutRow } | { openShift: OpenShiftRow });

export interface PlaceNow {
  /** Who works in the place now; null when it is empty. */
  heldBy: string | null;
  /** The requests for the place nobody answered yet. */
  open: Request[];
  /** The filled ones whose place nobody holds any more through them. */
  gone: Request[];
  /**
   * The last request, when it was filled and that person is gone: nobody has
   * asked for cover since.
   */
  lapsed: Request | null;
}

const asCallout = (c: CalloutRow): Request => ({
  at: logPosition(c.id, "callout_logged"),
  open: c.status === "open",
  filledBy: c.status === "filled" ? c.replacementStaffId : null,
  callout: c,
});
/** What a reader needs of an open shift to ask who covers it. */
type OpenShiftFill = Pick<
  OpenShiftRow,
  "id" | "shiftId" | "originalStaffId" | "status" | "filledByStaffId"
>;
const asOpenShift = (o: OpenShiftRow): Request => ({
  at: logPosition(o.id, "open_shift_created"),
  open: stillNeedsNurse(o.status),
  filledBy: o.status === "filled" ? o.filledByStaffId : null,
  openShift: o,
});
const filledAt = (r: Request) =>
  "callout" in r
    ? logPosition(r.callout.id, "callout_filled")
    : logPosition(r.openShift.id, "open_shift_filled");
const idOf = (r: Request) => ("callout" in r ? r.callout.id : r.openShift.id);

/** The requests made when this record left the shift at `since` or later, newest first. */
function requestsFor(assignmentId: string, since: number): Request[] {
  return [
    ...db
      .select()
      .from(callout)
      .where(eq(callout.assignmentId, assignmentId))
      .all()
      .map(asCallout),
    ...db
      .select()
      .from(openShift)
      .where(eq(openShift.originalAssignmentId, assignmentId))
      .all()
      .map(asOpenShift),
  ]
    .filter((r) => r.at === 0 || r.at >= since)
    .sort((a, b) => b.at - a.at);
}

/** Whether this is the last place on the shift the person was chosen for. */
function isLatestFill(request: Request, shiftId: string): boolean {
  const mine = [
    ...db
      .select()
      .from(callout)
      .where(eq(callout.shiftId, shiftId))
      .all()
      .map(asCallout),
    ...db
      .select()
      .from(openShift)
      .where(eq(openShift.shiftId, shiftId))
      .all()
      .map(asOpenShift),
  ].filter((r) => r.filledBy === request.filledBy);
  return mine.every(
    (r) => idOf(r) === idOf(request) || filledAt(r) <= filledAt(request),
  );
}

/** Who took this person's place on the shift in an approved swap after `since`. */
function swappedTo(
  shiftId: string,
  staffId: string,
  since: number,
): { staffId: string; at: number } | null {
  const onShift = new Set(
    db
      .select({ id: assignment.id })
      .from(assignment)
      .where(eq(assignment.shiftId, shiftId))
      .all()
      .map((a) => a.id),
  );
  const swaps = db
    .select()
    .from(shiftSwapRequest)
    .where(
      and(
        eq(shiftSwapRequest.status, "approved"),
        or(
          eq(shiftSwapRequest.requestingStaffId, staffId),
          eq(shiftSwapRequest.targetStaffId, staffId),
        ),
      ),
    )
    .all()
    .flatMap((r) => {
      const at = logPosition(r.id, "swap_approved");
      if (at !== 0 && at < since) return [];
      if (
        r.requestingStaffId === staffId &&
        onShift.has(r.requestingAssignmentId) &&
        r.targetStaffId
      )
        return [{ staffId: r.targetStaffId, at }];
      if (
        r.targetStaffId === staffId &&
        r.targetAssignmentId &&
        onShift.has(r.targetAssignmentId)
      )
        return [{ staffId: r.requestingStaffId, at }];
      return [];
    })
    .sort((a, b) => b.at - a.at);
  return swaps[0] ?? null;
}

const nameOf = (staffId: string): string => {
  const s = db
    .select({ firstName: staff.firstName, lastName: staff.lastName })
    .from(staff)
    .where(eq(staff.id, staffId))
    .get();
  return s ? `${s.firstName} ${s.lastName}` : "Another nurse";
};

/**
 * Follows who took a place from one nurse to the next. `gone` are the nurses
 * already followed; `all` collects the requests met on the way.
 */
function follow(shiftId: string, gone: string, all: Request[] = []) {
  const seen = new Set<string>([gone]);

  /** The working person at the end of the chain that starts with this person. */
  const holder = (staffId: string, from: number): string | null => {
    if (seen.has(staffId)) return null;
    seen.add(staffId);
    const held = db
      .select()
      .from(assignment)
      .where(
        and(eq(assignment.shiftId, shiftId), eq(assignment.staffId, staffId)),
      )
      .get();
    if (held && isWorkingStatus(held.status)) return staffId;
    if (held && !isReplacedRecord(held)) return coverOf(held.id, from);
    const next = swappedTo(shiftId, staffId, from);
    return next && holder(next.staffId, next.at);
  };
  const filled = (r: Request): string | null =>
    r.filledBy && isLatestFill(r, shiftId)
      ? holder(r.filledBy, filledAt(r))
      : null;
  const coverOf = (assignmentId: string, from: number): string | null => {
    const requests = requestsFor(assignmentId, from);
    all.push(...requests);
    for (const r of requests) {
      const found = filled(r);
      if (found) return found;
    }
    return null;
  };
  return { filled, coverOf };
}

/** The place `row` left at `since` in the change log, as it is now. */
export function placeNow(row: AssignmentRow, since: number): PlaceNow {
  const all: Request[] = [];
  const found = follow(row.shiftId, row.staffId, all).coverOf(row.id, since);
  const last = all.reduce<Request | null>(
    (a, r) => (a === null || r.at > a.at ? r : a),
    null,
  );
  const open = all.filter((r) => r.open);
  return {
    // Somebody put on by hand holds the place too, when nobody more is needed.
    heldBy: found ? nameOf(found) : placeTakenBy(row, since),
    open,
    gone: found ? [] : all.filter((r) => r.filledBy),
    lapsed: open.length === 0 && last?.filledBy ? last : null,
  };
}

/** Who holds the place of a filled request now. */
export interface Cover {
  staffId: string;
  name: string;
  agency: boolean;
}

function coverNow(r: Request, shiftId: string, leaver: string): Cover | null {
  if (!r.filledBy) return null;
  const onShift = db
    .select({ id: assignment.id })
    .from(assignment)
    .where(
      and(eq(assignment.shiftId, shiftId), eq(assignment.staffId, r.filledBy)),
    )
    .get();
  // Written without a fill (the sample data): there is nobody to follow, so it
  // stands as it was recorded.
  const holder =
    !onShift && filledAt(r) === 0
      ? r.filledBy
      : follow(shiftId, leaver).filled(r);
  if (!holder) return null;
  const s = db
    .select({ employmentType: staff.employmentType })
    .from(staff)
    .where(eq(staff.id, holder))
    .get();
  return {
    staffId: holder,
    name: nameOf(holder),
    agency: s?.employmentType === "agency",
  };
}
/** Who covers this callout now; null when nobody does (also when it was filled). */
export const calloutCover = (c: CalloutRow): Cover | null =>
  coverNow(asCallout(c), c.shiftId, c.staffId);
/** Who covers this open shift now; null when nobody does. */
export const openShiftCover = (o: OpenShiftFill): Cover | null =>
  coverNow(asOpenShift(o as OpenShiftRow), o.shiftId, o.originalStaffId);

/** A callout's place as it is now, for every page that says or counts something of it. */
export interface CalloutPlace {
  coveredBy: Cover | null;
  /**
   * It was filled, that person is gone, the place is empty and needed, the shift
   * is not over and nobody has asked for cover since: open again.
   */
  lapsed: boolean;
}
export function calloutPlace(c: CalloutRow, isOver: boolean): CalloutPlace {
  const coveredBy = calloutCover(c);
  if (c.status !== "filled" || coveredBy || isOver)
    return { coveredBy, lapsed: false };
  const row = recordOf(c.assignmentId);
  if (!row) return { coveredBy, lapsed: false };
  const { heldBy, lapsed } = placeNow(row, asCallout(c).at);
  return {
    coveredBy,
    lapsed:
      heldBy === null &&
      lapsed !== null &&
      idOf(lapsed) === c.id &&
      placeIsNeeded(row),
  };
}

const recordOf = (assignmentId: string | null) =>
  assignmentId
    ? db.select().from(assignment).where(eq(assignment.id, assignmentId)).get()
    : undefined;

/** Who was put on the shift by hand since this request was made; null when nobody was, or the log cannot tell. */
export function addedSince(
  r: { callout: CalloutRow } | { openShift: OpenShiftRow },
): string | null {
  const [{ at }, id] =
    "callout" in r
      ? [asCallout(r.callout), r.callout.assignmentId]
      : [asOpenShift(r.openShift), r.openShift.originalAssignmentId];
  const row = recordOf(id);
  return row && at > 0 ? addedByHand(row, at) : null;
}

/** Whether a request was made because this record left the shift. */
export const isRequestOf = (r: Request, assignmentId: string): boolean =>
  ("callout" in r
    ? r.callout.assignmentId
    : r.openShift.originalAssignmentId) === assignmentId;

/** The shift is short of staff, or of the charge nurse this record was. */
export function placeIsNeeded(row: AssignmentRow): boolean {
  if (getStaffingSnapshot(row.shiftId)?.shortByRole) return true;
  if (!row.isChargeNurse) return false;
  return !db
    .select({ status: assignment.status })
    .from(assignment)
    .where(
      and(
        eq(assignment.shiftId, row.shiftId),
        eq(assignment.isChargeNurse, true),
      ),
    )
    .all()
    .some((a) => isWorkingStatus(a.status));
}

/**
 * Closes these requests: nobody is needed for the place any more. One that was
 * filled no longer names the person who left. Returns the open shifts that were
 * still waiting, for `notifyOpenShiftDecided` after the commit; those who raised
 * a hand for a filled one heard then.
 */
export function closeRequests(
  requests: readonly Request[],
  reasonFor: (leaverId: string) => string,
): OpenShiftRow[] {
  const closed: OpenShiftRow[] = [];
  for (const r of requests) {
    if ("openShift" in r) {
      const { id, originalStaffId } = r.openShift;
      const waiting = cancelOpenShifts(
        eq(openShift.id, id),
        reasonFor(originalStaffId),
        r.filledBy !== null,
      );
      if (r.open) closed.push(...waiting);
      continue;
    }
    const { id, staffId, status, escalationStepsTaken } = r.callout;
    const reason = reasonFor(staffId);
    db.update(callout)
      .set({
        status: "unfilled_approved",
        replacementStaffId: null,
        replacementSource: null,
        escalationStepsTaken: withCloseReason(escalationStepsTaken, reason),
        resolvedAt: new Date().toISOString(),
        resolvedBy: "system",
      })
      .where(eq(callout.id, id))
      .run();
    logAuditEvent({
      entityType: "callout",
      entityId: id,
      action: "updated",
      description: `Callout closed without a replacement: ${reason}`,
      justification: reason,
      previousState: {
        status,
        ...(r.filledBy && { replacementStaffId: r.filledBy }),
      },
      newState: { status: "unfilled_approved" },
      performedBy: "system",
    });
  }
  return closed;
}

/** Asks for cover again: the person chosen for this request is gone. */
export function reopenRequest(r: Request): void {
  const who = r.filledBy ? nameOf(r.filledBy) : "The replacement";
  const description = `Cover is asked for again: ${who} no longer works the shift`;
  if ("callout" in r) {
    db.update(callout)
      .set({
        status: "open",
        replacementStaffId: null,
        replacementSource: null,
        resolvedAt: null,
        resolvedBy: null,
      })
      .where(eq(callout.id, r.callout.id))
      .run();
    logAuditEvent({
      entityType: "callout",
      entityId: r.callout.id,
      action: "updated",
      description,
      previousState: { status: "filled", replacementStaffId: r.filledBy },
      newState: { status: "open" },
      performedBy: "system",
    });
    return;
  }
  db.update(openShift)
    .set({
      status: "pending_approval",
      selectedStaffId: null,
      selectedSource: null,
      approvedAt: null,
      approvedBy: null,
      filledAt: null,
      filledByStaffId: null,
      filledByAssignmentId: null,
    })
    .where(eq(openShift.id, r.openShift.id))
    .run();
  logAuditEvent({
    entityType: "open_shift",
    entityId: r.openShift.id,
    action: "updated",
    description,
    previousState: { status: "filled", filledByStaffId: r.filledBy },
    newState: { status: "pending_approval" },
    performedBy: "system",
  });
}
