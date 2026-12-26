/**
 * Closes open shifts whose place is gone, with the reason. Synchronous: call it
 * inside the transaction of the change that makes them pointless, and
 * `notifyOpenShiftDecided(row, "not_needed", null)` for each after the commit.
 */
import { db } from "@/db";
import { openShift } from "@/db/schema";
import { and, eq, inArray, type SQL } from "drizzle-orm";
import { logAuditEvent } from "@/lib/audit/logger";
import { STILL_OPEN_STATUSES } from "@/lib/coverage/open-shift-status";

export type OpenShiftRow = typeof openShift.$inferSelect;

/**
 * Cancels every open shift that matches `which` and still needs a nurse, and
 * returns the rows as they were before. `filledToo`: also a filled one, whose
 * nurse has left the shift; it no longer names that nurse.
 */
export function cancelOpenShifts(
  which: SQL | undefined,
  reason: string,
  filledToo = false,
): OpenShiftRow[] {
  const waiting = db
    .select()
    .from(openShift)
    .where(
      and(
        inArray(openShift.status, [
          ...STILL_OPEN_STATUSES,
          ...(filledToo ? (["filled"] as const) : []),
        ]),
        which,
      ),
    )
    .all();
  for (const o of waiting) {
    db.update(openShift)
      .set({
        status: "cancelled",
        notes: reason,
        filledByStaffId: null,
        filledByAssignmentId: null,
      })
      .where(eq(openShift.id, o.id))
      .run();
    logAuditEvent({
      entityType: "open_shift",
      entityId: o.id,
      action: "open_shift_cancelled",
      description: `Coverage request cancelled: ${reason}`,
      justification: reason,
      previousState: {
        status: o.status,
        ...(o.filledByStaffId && { filledByStaffId: o.filledByStaffId }),
      },
      newState: { status: "cancelled" },
      performedBy: "system",
    });
  }
  return waiting;
}
