/**
 * Puts a nurse's agreement to a swap on record: her own answer, from her own
 * session (the route checks it). It never approves anything.
 */
import { db } from "@/db";
import {
  exceptionLog,
  notification,
  shiftSwapRequest,
  staff,
} from "@/db/schema";
import { and, eq, isNull } from "drizzle-orm";
import { hospitalToday } from "@/lib/date/hospital-time";
import {
  composeSwapCannotGoAhead,
  composeSwapResponse,
  insertNotification,
} from "@/lib/notifications/notify";
import { dateOfAssignment } from "@/lib/swap/swap-request-state";
import {
  hasAgreed,
  withAgreement,
  type SwapSideName,
} from "@/lib/swap/swap-agreement";

type SwapRequestRow = typeof shiftSwapRequest.$inferSelect;

export function nurseName(staffId: string): string {
  const row = db
    .select({ firstName: staff.firstName, lastName: staff.lastName })
    .from(staff)
    .where(eq(staff.id, staffId))
    .get();
  return row ? `${row.firstName} ${row.lastName}` : staffId;
}

/**
 * Tells both nurses that the swap could not be agreed to, and why. It keeps
 * waiting: what is in the way may go. The same words are not sent twice while
 * they are unread. Best-effort.
 */
export function tellCannotGoAhead(request: SwapRequestRow, why: string): void {
  try {
    for (const staffId of [request.requestingStaffId, request.targetStaffId]) {
      if (!staffId) continue;
      const draft = composeSwapCannotGoAhead({
        staffId,
        requesterShiftDate: dateOfAssignment(request.requestingAssignmentId),
        targetShiftDate: dateOfAssignment(request.targetAssignmentId),
        why,
      });
      const told = db
        .select({ id: notification.id })
        .from(notification)
        .where(
          and(
            eq(notification.staffId, staffId),
            eq(notification.body, draft.body!),
            isNull(notification.readAt),
          ),
        )
        .get();
      if (!told) insertNotification(db, notification, draft);
    }
  } catch (err) {
    console.error("[notify] swap cannot go ahead failed", err);
  }
}

/** Saves it once: a second yes from the same nurse changes nothing. */
export function recordAgreement(
  request: SwapRequestRow,
  side: SwapSideName,
): SwapRequestRow {
  if (hasAgreed(request, side)) return request;

  const staffId =
    side === "colleague" ? request.targetStaffId! : request.requestingStaffId;
  const name = nurseName(staffId);
  const validationNotes = withAgreement(
    request.validationNotes,
    side,
    name,
    hospitalToday(),
  );

  const saved = db.transaction(() => {
    db.insert(exceptionLog)
      .values({
        entityType: "swap_request",
        entityId: request.id,
        action: "updated",
        description: `Swap accepted by ${side === "colleague" ? "target" : "requesting"} nurse ${name} — awaiting manager final approval`,
        previousState: {
          status: request.status,
          validationNotes: request.validationNotes,
        },
        newState: {
          status: request.status,
          validationNotes,
        },
        performedBy: name,
      })
      .run();
    return db
      .update(shiftSwapRequest)
      .set({ validationNotes })
      .where(eq(shiftSwapRequest.id, request.id))
      .returning()
      .get();
  });

  // The nurse who asked hears her colleague's answer. Best-effort.
  if (side === "colleague") {
    try {
      insertNotification(
        db,
        notification,
        composeSwapResponse({
          requestingStaffId: request.requestingStaffId,
          targetName: name,
          action: "accept",
          needsYourAnswer: !hasAgreed(saved, "requester"),
        }),
      );
    } catch (err) {
      console.error("[notify] swap_response (accept) failed", err);
    }
  }
  return saved;
}
