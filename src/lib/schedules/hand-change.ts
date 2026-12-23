/**
 * What a hand change of a schedule (the shift window's Assign and Remove) has to
 * respect in the rows around it. Synchronous: the route calls these inside its
 * transaction.
 */
import { db } from "@/db";
import {
  assignment,
  callout,
  exceptionLog,
  openShift,
  shift,
  shiftSwapRequest,
  staff,
  staffLeave,
} from "@/db/schema";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import { approvedLeaveCheck } from "@/lib/leave/approved-leave";
import { shownLeaveStatus } from "@/lib/leave/leave-status";
import { STILL_OPEN_STATUSES } from "@/lib/coverage/open-shift-status";
import { putBackReason } from "@/lib/schedules/replace-reasons";
import {
  cancelOpenShifts,
  type OpenShiftRow,
} from "@/lib/coverage/cancel-open-shifts";
import { isReplacedRecord } from "@/lib/schedules/replaced-record";
import { isWorkingStatus } from "@/lib/staffing/working-status";
import {
  voidPendingSwaps,
  type VoidedSwap,
} from "@/lib/swap/swap-request-state";

type AssignmentRow = typeof assignment.$inferSelect;

function nameOf(staffId: string): string {
  const row = db
    .select({ firstName: staff.firstName, lastName: staff.lastName })
    .from(staff)
    .where(eq(staff.id, staffId))
    .get();
  return row ? `${row.firstName} ${row.lastName}` : "This nurse";
}

/** Whether a swap request, a callout or an open shift names this record. */
function isNamedElsewhere(assignmentId: string): boolean {
  return (
    db
      .select({ id: shiftSwapRequest.id })
      .from(shiftSwapRequest)
      .where(
        or(
          eq(shiftSwapRequest.requestingAssignmentId, assignmentId),
          eq(shiftSwapRequest.targetAssignmentId, assignmentId),
        ),
      )
      .all().length > 0 ||
    db
      .select({ id: callout.id })
      .from(callout)
      .where(eq(callout.assignmentId, assignmentId))
      .all().length > 0 ||
    db
      .select({ id: openShift.id })
      .from(openShift)
      .where(
        or(
          eq(openShift.originalAssignmentId, assignmentId),
          eq(openShift.filledByAssignmentId, assignmentId),
        ),
      )
      .all().length > 0
  );
}

/**
 * Takes a nurse off a shift. Waiting swap requests for it are denied (give
 * `voided` to `tellVoidedSwaps` after the commit). A record something else names
 * is kept as "cancelled", so that the request, callout or open shift keeps its
 * history (and a foreign key forbids the delete); any other is deleted.
 */
export function takeOffShift(
  held: AssignmentRow,
): { refused: string } | { kept: boolean; voided: VoidedSwap[] } {
  const named = isNamedElsewhere(held.id);
  if (named && !isWorkingStatus(held.status))
    return { refused: `${nameOf(held.staffId)} is already off this shift.` };

  const voided = voidPendingSwaps({
    assignmentIds: [held.id],
    denialReason: "One of the shifts was removed from the schedule.",
    auditDescription:
      "Swap request automatically denied: one of its shifts was removed from the schedule",
  });
  if (named) {
    db.update(assignment)
      .set({ status: "cancelled", updatedAt: new Date().toISOString() })
      .where(eq(assignment.id, held.id))
      .run();
  } else {
    db.delete(assignment).where(eq(assignment.id, held.id)).run();
  }
  return { kept: named, voided };
}

/**
 * Which of these records were cancelled by Remove, not by an approved leave. The
 * record does not say; the audit log does: the last entry about a record that
 * Remove took off is its "deleted" entry (adding her back writes a newer one).
 */
function takenOffByHand(cancelledIds: string[]): Set<string> {
  if (cancelledIds.length === 0) return new Set();
  const last = new Map(
    db
      .select({ id: exceptionLog.entityId, action: exceptionLog.action })
      .from(exceptionLog)
      .where(
        and(
          eq(exceptionLog.entityType, "assignment"),
          inArray(exceptionLog.entityId, cancelledIds),
        ),
      )
      .orderBy(sql`rowid`)
      .all()
      .map((entry) => [entry.id, entry.action]),
  );
  return new Set(cancelledIds.filter((id) => last.get(id) === "deleted"));
}

/** Why a kept record is "cancelled", for the pages that show it. */
export interface CancelCause {
  by: "leave" | "manager" | "other";
  /**
   * The reason the manager gave for taking her off a posted shift: the one her
   * notification carries. Null when there is none.
   */
  reason: string | null;
}

/**
 * Why each of these cancelled records was cancelled: Remove took her off
 * (`takenOffByHand`), an approved leave covers the date, or neither is known.
 */
export function cancelCauses(
  cancelled: { id: string; staffId: string; date: string }[],
): Map<string, CancelCause> {
  if (cancelled.length === 0) return new Map();
  const byHand = takenOffByHand(cancelled.map((c) => c.id));
  const onLeave = approvedLeaveCheck([
    ...new Set(cancelled.map((c) => c.staffId)),
  ]);
  return new Map(
    cancelled.map((c): [string, CancelCause] => {
      if (byHand.has(c.id))
        return [c.id, { by: "manager", reason: removalReason(c.id) }];
      const by = onLeave(c.staffId, c.date) ? "leave" : "other";
      return [c.id, { by, reason: null }];
    }),
  );
}

/**
 * The reason recorded with the latest removal of this record, from the change
 * log. Removing from a draft records none, so an entry older than that removal
 * belongs to an earlier one.
 */
function removalReason(assignmentId: string): string | null {
  const removedAt = db
    .select({ row: sql<number>`max(rowid)` })
    .from(exceptionLog)
    .where(
      and(
        eq(exceptionLog.entityType, "assignment"),
        eq(exceptionLog.entityId, assignmentId),
        eq(exceptionLog.action, "deleted"),
      ),
    )
    .get()?.row;
  if (removedAt == null) return null;
  return (
    db
      .select({ reason: exceptionLog.justification })
      .from(exceptionLog)
      .where(
        and(
          eq(exceptionLog.action, "post_publish_amendment"),
          sql`rowid > ${removedAt}`,
          sql`json_extract(${exceptionLog.previousState}, '$.assignmentId') = ${assignmentId}`,
          sql`json_extract(${exceptionLog.previousState}, '$.change') = 'removed'`,
        ),
      )
      .orderBy(sql`rowid`)
      .get()?.reason ?? null
  );
}

/** A leave of hers over this date was approved and later cancelled. */
function leaveWasCancelled(staffId: string, date: string): boolean {
  return db
    .select()
    .from(staffLeave)
    .where(eq(staffLeave.staffId, staffId))
    .all()
    .some(
      (l) =>
        shownLeaveStatus(l) === "cancelled" &&
        l.startDate <= date &&
        date <= l.endDate,
    );
}

/**
 * The record this nurse already has on the shift (there is one per nurse and
 * shift); null when there is none. Her own shift that Remove took off can be put
 * back (`reuse` its id). Any other record is the history of what happened, and
 * `refused` says so.
 */
export function heldRecord(
  shiftId: string,
  staffId: string,
): { refused: string } | { reuse: string } | null {
  const [held] = db
    .select({
      id: assignment.id,
      status: assignment.status,
      notes: assignment.notes,
      date: shift.date,
    })
    .from(assignment)
    .innerJoin(shift, eq(assignment.shiftId, shift.id))
    .where(
      and(eq(assignment.shiftId, shiftId), eq(assignment.staffId, staffId)),
    )
    .all();
  // One a replaced schedule left is history, not in the way (`putOnShift`).
  if (!held || isReplacedRecord(held)) return null;
  const name = nameOf(staffId);
  if (isWorkingStatus(held.status))
    return { refused: `${name} is already on this shift.` };
  if (held.status === "cancelled" && takenOffByHand([held.id]).size > 0)
    return approvedLeaveCheck([staffId])(staffId, held.date)
      ? { refused: `${name} is on approved leave that day.` }
      : { reuse: held.id };
  // The leave that took her off was cancelled: nothing keeps her off it now.
  if (
    held.status === "cancelled" &&
    leaveWasCancelled(staffId, held.date) &&
    !approvedLeaveCheck([staffId])(staffId, held.date)
  )
    return { reuse: held.id };
  const what =
    held.status === "called_out"
      ? "called out of this shift"
      : held.status === "swapped"
        ? "gave this shift away"
        : "was taken off this shift";
  return {
    refused: `${name} ${what} and cannot be added to it again: the app keeps that record.`,
  };
}

/**
 * She is back on the shift she left: the open shift posted for her place is
 * closed, or filling it later would leave two nurses in one place. Give the rows
 * to `notifyOpenShiftDecided` after the commit.
 */
export function closeHerOpenShifts(
  shiftId: string,
  staffId: string,
): OpenShiftRow[] {
  return cancelOpenShifts(
    and(eq(openShift.shiftId, shiftId), eq(openShift.originalStaffId, staffId)),
    putBackReason(nameOf(staffId)),
  );
}

/**
 * A callout or open shift still waiting on this shift. The app does not guess
 * that the nurse just added covers it; a later fill would add a second person,
 * so the manager is told.
 */
export function openRequestNote(shiftId: string): string | undefined {
  const callouts = db
    .select({ id: callout.id })
    .from(callout)
    .where(and(eq(callout.shiftId, shiftId), eq(callout.status, "open")))
    .all().length;
  const openShifts = db
    .select({ status: openShift.status })
    .from(openShift)
    .where(
      and(
        eq(openShift.shiftId, shiftId),
        inArray(openShift.status, [...STILL_OPEN_STATUSES]),
      ),
    )
    .all();
  const total = callouts + openShifts.length;
  if (total === 0) return undefined;
  const advice = [
    ...(callouts ? ['"Close without a replacement" on the Callouts page'] : []),
    ...(openShifts.length
      ? ['"Cancel request" (the X) on the Open Shifts page']
      : []),
  ].join(" or ");
  return total === 1
    ? `There is still an open request for this shift. If this nurse covers it, choose ${advice}.`
    : `There are still ${total} open requests for this shift. For the one this nurse covers, choose ${advice}.`;
}
