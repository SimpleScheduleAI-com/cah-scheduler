/**
 * An open shift nobody could take ("no_candidates") goes back to pending once
 * somebody can: a nurse's week changed, a leave was denied. It was never looked
 * at again before 1.32.4. Asked by the manager's list and the nurses' board, with
 * the candidates they just worked out. Nurses are not messaged a second time.
 */
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { openShift } from "@/db/schema";
import { logAuditEvent } from "@/lib/audit/logger";
import { shiftDateHasPassed } from "@/lib/leave/approve-leave";
import type { findCandidatesForShift } from "@/lib/coverage/find-candidates";

/** True when the open shift was reopened by this call. */
export function reopenIfCoverable(
  row: { id: string; status: string },
  shiftDate: string,
  found: Awaited<ReturnType<typeof findCandidatesForShift>>,
): boolean {
  if (row.status !== "no_candidates") return false;
  // The agency line is a phone call, not a candidate (as for a new posting).
  const own = found.candidates.filter((c) => c.staffId !== "agency");
  if (own.length === 0 || shiftDateHasPassed(shiftDate, new Date()))
    return false;

  return db.transaction(() => {
    const stillClosed = and(
      eq(openShift.id, row.id),
      eq(openShift.status, "no_candidates"),
    );
    const current = db.select().from(openShift).where(stillClosed).get();
    if (!current) return false;
    db.update(openShift)
      .set({
        status: "pending_approval",
        recommendations: found.candidates.slice(0, 3),
        escalationStepsChecked: found.escalationStepsChecked,
        reasonDetail:
          current.reasonDetail?.replace(
            "no candidates available",
            "replacement candidates found",
          ) ?? null,
      })
      .where(stillClosed)
      .run();
    logAuditEvent({
      entityType: "open_shift",
      entityId: row.id,
      action: "updated",
      description: `Open shift on ${shiftDate} can be covered again: ${own.length} of your staff can take it`,
      previousState: { status: "no_candidates" },
      newState: { status: "pending_approval" },
      performedBy: "system",
    });
    return true;
  });
}
