/**
 * Tells the nurses of a swap request that the app denied by itself. Call it
 * after the transaction that voided the requests (`voidPendingSwaps`) has
 * committed. Best-effort: a message that cannot be written changes nothing.
 */
import { db } from "@/db";
import { notification } from "@/db/schema";
import {
  composeSwapVoided,
  insertNotification,
} from "@/lib/notifications/notify";
import type { VoidedSwap } from "@/lib/swap/swap-request-state";

export function tellVoidedSwaps(
  voided: VoidedSwap[],
  /** Why, in words both nurses may read, e.g. "one of its shifts was cancelled". */
  why: string,
): void {
  for (const swap of voided) {
    const nurses = new Set([swap.requestingStaffId, swap.targetStaffId]);
    for (const staffId of nurses) {
      if (!staffId) continue;
      try {
        insertNotification(
          db,
          notification,
          composeSwapVoided({ ...swap, staffId, why }),
        );
      } catch (err) {
        console.error("[notify] swap_decided (automatic) failed", err);
      }
    }
  }
}
