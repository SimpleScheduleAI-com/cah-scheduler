/**
 * Tells the nurses of the swap requests that the app denied by itself, in one
 * message each however many of the requests name them. Call it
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
  const nurses = new Set(
    voided.flatMap((s) => [s.requestingStaffId, s.targetStaffId]),
  );
  for (const staffId of nurses) {
    if (!staffId) continue;
    const swaps = voided.filter(
      (s) => s.requestingStaffId === staffId || s.targetStaffId === staffId,
    );
    try {
      insertNotification(
        db,
        notification,
        composeSwapVoided({ swaps, staffId, why }),
      );
    } catch (err) {
      console.error("[notify] swap_decided (automatic) failed", err);
    }
  }
}
