/**
 * Whether a swap request can still be acted on, and what happens to the other
 * requests about the same shifts. One definition each, shared by the approval,
 * the pre-approval check and leave approval.
 *
 * A request stores who held each shift when it was made. The shift can change
 * hands afterwards, so approval must ask again, inside its own transaction.
 */
import { db } from "@/db";
import {
  assignment,
  exceptionLog,
  shift,
  shiftSwapRequest,
  staff,
} from "@/db/schema";
import { and, eq, or } from "drizzle-orm";
import {
  isOpenSwap,
  notAgreedMessage,
  sidesStillToAgree,
  type NotAgreed,
} from "@/lib/swap/swap-agreement";

/** Why a swap request can no longer be approved. */
export interface SwapRequestProblem {
  /** The person the problem is about (the requester when it is the request). */
  staffId: string;
  staffName: string;
  /** Plain sentence for the nurse manager. */
  message: string;
}

/** The sentence for a request that was already decided. */
export function alreadyDecidedMessage(status: string): string {
  return `This swap request was already ${status}, so it cannot be changed.`;
}

function staffNameOf(staffId: string): string {
  const row = db
    .select({ firstName: staff.firstName, lastName: staff.lastName })
    .from(staff)
    .where(eq(staff.id, staffId))
    .get();
  return row ? `${row.firstName} ${row.lastName}` : "the nurse named in it";
}

/** A shift of the request that its named holder no longer works, or null. */
function shiftProblem(
  assignmentId: string,
  holderId: string,
): SwapRequestProblem | null {
  const row = db
    .select()
    .from(assignment)
    .where(eq(assignment.id, assignmentId))
    .get();
  if (row && row.status === "assigned" && row.staffId === holderId) return null;

  const staffName = staffNameOf(holderId);
  const refuse = (what: string): SwapRequestProblem => ({
    staffId: holderId,
    staffName,
    message: `This swap can no longer be approved: ${what}. Deny this request.`,
  });
  if (!row) return refuse(`${staffName}'s shift no longer exists`);

  const date = db
    .select({ date: shift.date })
    .from(shift)
    .where(eq(shift.id, row.shiftId))
    .get()?.date;
  const theShift = date ? `the shift on ${date}` : "one of the shifts";
  return refuse(
    row.staffId !== holderId
      ? `${theShift} is no longer assigned to ${staffName}`
      : `${theShift} is no longer active for ${staffName}`,
  );
}

/**
 * Reads the request and its shifts as they are NOW. Null when the request is
 * still waiting and each shift it names is still assigned to the person it
 * names. Call it inside the transaction that writes the approval.
 */
export function swapRequestProblem(
  requestId: string,
): SwapRequestProblem | null {
  const request = db
    .select()
    .from(shiftSwapRequest)
    .where(eq(shiftSwapRequest.id, requestId))
    .get();
  if (!request) {
    return {
      staffId: "",
      staffName: "",
      message: "This swap request no longer exists.",
    };
  }
  if (request.status !== "pending") {
    return {
      staffId: request.requestingStaffId,
      staffName: staffNameOf(request.requestingStaffId),
      message: alreadyDecidedMessage(request.status),
    };
  }
  const own = shiftProblem(
    request.requestingAssignmentId,
    request.requestingStaffId,
  );
  if (own || isOpenSwap(request)) return own;
  return shiftProblem(request.targetAssignmentId!, request.targetStaffId!);
}

/**
 * Whose agreement a waiting directed request still needs, or null. Asked by the
 * approval window and again inside the transaction that approves. An open
 * request needs only the nurse's own request.
 */
export function swapNotAgreed(requestId: string): NotAgreed | null {
  const request = db
    .select()
    .from(shiftSwapRequest)
    .where(eq(shiftSwapRequest.id, requestId))
    .get();
  if (!request || request.status !== "pending") return null;
  const waiting = sidesStillToAgree(request).map((side) => {
    const staffId =
      side === "requester" ? request.requestingStaffId : request.targetStaffId!;
    const row = db
      .select({ firstName: staff.firstName, lastName: staff.lastName })
      .from(staff)
      .where(eq(staff.id, staffId))
      .get();
    return { staffId, ...(row ?? { firstName: "The", lastName: "nurse" }) };
  });
  if (waiting.length === 0) return null;
  return {
    message: notAgreedMessage(waiting),
    waitingFor: waiting.map((p) => ({
      staffId: p.staffId,
      name: `${p.firstName} ${p.lastName}`,
    })),
  };
}

/**
 * How many requests wait for the manager: both nurses agreed, or it is an open
 * request. One that still waits for a nurse is not counted.
 */
export function readySwapCount(): number {
  return db
    .select()
    .from(shiftSwapRequest)
    .where(eq(shiftSwapRequest.status, "pending"))
    .all()
    .filter((r) => sidesStillToAgree(r).length === 0).length;
}

/** A request the app denied by itself, with what its two nurses are told. */
export interface VoidedSwap {
  requestingStaffId: string;
  targetStaffId: string | null;
  requesterShiftDate: string | null;
  targetShiftDate: string | null;
}

export function dateOfAssignment(assignmentId: string | null): string | null {
  if (!assignmentId) return null;
  return (
    db
      .select({ date: shift.date })
      .from(assignment)
      .innerJoin(shift, eq(assignment.shiftId, shift.id))
      .where(eq(assignment.id, assignmentId))
      .get()?.date ?? null
  );
}

/**
 * Denies every waiting swap request that names one of these assignments, on
 * either side, with an audit entry for each. Call it inside the transaction
 * that changes the assignments, and give what it returns to `tellVoidedSwaps`
 * after the commit: both nurses are told.
 */
export function voidPendingSwaps(params: {
  assignmentIds: string[];
  /** The request being approved, which is not voided. */
  exceptRequestId?: string;
  /** Shown to the nurse on her swaps page. */
  denialReason: string;
  auditDescription: string;
}): VoidedSwap[] {
  const stale = db
    .select()
    .from(shiftSwapRequest)
    .where(
      and(
        eq(shiftSwapRequest.status, "pending"),
        or(
          ...params.assignmentIds.flatMap((id) => [
            eq(shiftSwapRequest.requestingAssignmentId, id),
            eq(shiftSwapRequest.targetAssignmentId, id),
          ]),
        ),
      ),
    )
    .all()
    .filter((s) => s.id !== params.exceptRequestId);
  for (const s of stale) {
    db.update(shiftSwapRequest)
      .set({
        status: "denied",
        denialReason: params.denialReason,
        reviewedAt: new Date().toISOString(),
        reviewedBy: "system",
      })
      .where(eq(shiftSwapRequest.id, s.id))
      .run();
    db.insert(exceptionLog)
      .values({
        entityType: "swap_request",
        entityId: s.id,
        action: "swap_denied",
        description: params.auditDescription,
        performedBy: "system",
        createdAt: new Date().toISOString(),
      })
      .run();
  }
  return stale.map((s) => ({
    requestingStaffId: s.requestingStaffId,
    targetStaffId: s.targetStaffId,
    requesterShiftDate: dateOfAssignment(s.requestingAssignmentId),
    targetShiftDate: dateOfAssignment(s.targetAssignmentId),
  }));
}
