/**
 * What a hand change of a schedule (the shift window's Assign and Remove) has to
 * respect in the rows around it. Synchronous: the route calls these inside its
 * transaction.
 */
import { db } from "@/db";
import {
  assignment,
  callout,
  openShift,
  shiftSwapRequest,
  staff,
} from "@/db/schema";
import { and, eq, inArray, or } from "drizzle-orm";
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
 * Why this nurse cannot be added to the shift, or null: there is one record per
 * nurse and shift, and an old one is the history of what happened.
 */
export function alreadyRecorded(
  shiftId: string,
  staffId: string,
): string | null {
  const [held] = db
    .select({ status: assignment.status })
    .from(assignment)
    .where(
      and(eq(assignment.shiftId, shiftId), eq(assignment.staffId, staffId)),
    )
    .all();
  if (!held) return null;
  const name = nameOf(staffId);
  if (isWorkingStatus(held.status)) return `${name} is already on this shift.`;
  const what =
    held.status === "called_out"
      ? "called out of this shift"
      : held.status === "swapped"
        ? "gave this shift away"
        : "was taken off this shift";
  return `${name} ${what} and cannot be added to it again: the app keeps that record.`;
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
    .select({ id: openShift.id })
    .from(openShift)
    .where(
      and(
        eq(openShift.shiftId, shiftId),
        inArray(openShift.status, [
          "pending_approval",
          "approved",
          "no_candidates",
        ]),
      ),
    )
    .all().length;
  const total = callouts + openShifts;
  if (total === 0) return undefined;
  if (total === 1)
    return `There is still an open request for this shift. Close it on the ${callouts ? "Callouts" : "Open Shifts"} page if this nurse covers it.`;
  const where = !openShifts
    ? "Callouts"
    : !callouts
      ? "Open Shifts"
      : "Callouts or Open Shifts";
  return `There are still ${total} open requests for this shift. Close the one this nurse covers on the ${where} page.`;
}
