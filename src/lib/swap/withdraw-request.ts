/**
 * The nurse who asked for a swap takes her request back. She agreed by asking, and
 * a swap needs both nurses to agree, so it closes ("cancelled", with the reason) and
 * nothing moves. The caller has checked that she made it and that it is pending.
 */
import { db } from "@/db";
import { exceptionLog, shiftSwapRequest } from "@/db/schema";
import { eq } from "drizzle-orm";
import { nurseName } from "@/lib/swap/record-agreement";
import { withdrawnReason } from "@/lib/swap/swap-agreement";
import { dateOfAssignment } from "@/lib/swap/swap-request-state";
import { tellVoidedSwaps } from "@/lib/swap/voided-swap-notices";

type SwapRequestRow = typeof shiftSwapRequest.$inferSelect;

export function withdrawRequest(request: SwapRequestRow): SwapRequestRow {
  const name = nurseName(request.requestingStaffId);
  const denialReason = withdrawnReason(name);
  const saved = db.transaction(() => {
    db.insert(exceptionLog)
      .values({
        entityType: "swap_request",
        entityId: request.id,
        action: "updated",
        description: `Swap request closed: ${denialReason}`,
        previousState: { status: request.status },
        newState: { status: "cancelled", denialReason },
        performedBy: name,
      })
      .run();
    return db
      .update(shiftSwapRequest)
      .set({
        status: "cancelled",
        denialReason,
        reviewedAt: new Date().toISOString(),
      })
      .where(eq(shiftSwapRequest.id, request.id))
      .returning()
      .get();
  });

  // Only the colleague: she was asked when the request was made.
  if (request.targetStaffId) {
    tellVoidedSwaps(
      [
        {
          requestingStaffId: request.targetStaffId,
          targetStaffId: null,
          requesterShiftDate: dateOfAssignment(request.requestingAssignmentId),
          targetShiftDate: dateOfAssignment(request.targetAssignmentId),
        },
      ],
      denialReason,
    );
  }
  return saved;
}
