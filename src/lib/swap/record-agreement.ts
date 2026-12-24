/**
 * Puts a nurse's agreement to a swap on record: her own answer, or the manager's
 * record that she said so in person (most nurses of a small hospital have no
 * login). Both store the same line; the audit entry tells them apart. It never
 * approves anything.
 */
import { db } from "@/db";
import {
  assignment,
  exceptionLog,
  notification,
  shift,
  shiftDefinition,
  shiftSwapRequest,
  staff,
} from "@/db/schema";
import { and, eq, isNull } from "drizzle-orm";
import { formatDateAs } from "@/lib/date/display";
import { hospitalToday } from "@/lib/date/hospital-time";
import {
  composeOpenSwapLogged,
  composeSwapAgreementRecorded,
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

/** "Mon, Mar 1 (Day Shift, ICU)". */
function shiftWords(assignmentId: string | null, whenGone: string): string {
  const row = assignmentId
    ? db
        .select({
          date: shift.date,
          name: shiftDefinition.name,
          unit: shiftDefinition.unit,
        })
        .from(assignment)
        .innerJoin(shift, eq(assignment.shiftId, shift.id))
        .innerJoin(
          shiftDefinition,
          eq(shift.shiftDefinitionId, shiftDefinition.id),
        )
        .where(eq(assignment.id, assignmentId))
        .get()
    : null;
  return row
    ? `${formatDateAs(row.date, "EEE, MMM d")} (${row.name}, ${row.unit})`
    : whenGone;
}

/**
 * Tells the nurse on this side that the manager recorded her agreement. The
 * record stands for something said outside the app, so she can object.
 * Best-effort: call it after the commit.
 */
export function tellAgreementRecorded(
  request: SwapRequestRow,
  side: SwapSideName,
): void {
  try {
    const own = {
      staffId: request.requestingStaffId,
      shift: shiftWords(request.requestingAssignmentId, "a shift"),
    };
    const other = {
      staffId: request.targetStaffId!,
      shift: shiftWords(request.targetAssignmentId, "a shift"),
    };
    const [she, colleague] = side === "requester" ? [own, other] : [other, own];
    insertNotification(
      db,
      notification,
      composeSwapAgreementRecorded({
        staffId: she.staffId,
        ownShift: she.shift,
        otherShift: colleague.shift,
        otherName: nurseName(colleague.staffId),
      }),
    );
  } catch (err) {
    console.error("[notify] swap agreement recorded failed", err);
  }
}

/**
 * Tells the nurse that the manager logged an open request in her name.
 * Best-effort: call it after the commit.
 */
export function tellOpenRequestLogged(request: SwapRequestRow): void {
  try {
    insertNotification(
      db,
      notification,
      composeOpenSwapLogged({
        staffId: request.requestingStaffId,
        shift: shiftWords(request.requestingAssignmentId, "a coming day"),
      }),
    );
  } catch (err) {
    console.error("[notify] open swap logged failed", err);
  }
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
  recordedBy: "nurse" | "manager",
): SwapRequestRow {
  if (hasAgreed(request, side)) return request;

  const staffId =
    side === "colleague" ? request.targetStaffId! : request.requestingStaffId;
  const name = nurseName(staffId);
  const byManager = recordedBy === "manager";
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
        description: byManager
          ? `Nurse manager recorded that ${name} agreed to this swap, on behalf of ${name}`
          : `Swap accepted by ${side === "colleague" ? "target" : "requesting"} nurse ${name} — awaiting manager final approval`,
        previousState: {
          status: request.status,
          validationNotes: request.validationNotes,
        },
        newState: {
          status: request.status,
          validationNotes,
          ...(byManager ? { recordedOnBehalfOf: staffId } : {}),
        },
        performedBy: byManager ? "nurse_manager" : name,
      })
      .run();
    return db
      .update(shiftSwapRequest)
      .set({ validationNotes })
      .where(eq(shiftSwapRequest.id, request.id))
      .returning()
      .get();
  });

  if (byManager) tellAgreementRecorded(saved, side);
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
