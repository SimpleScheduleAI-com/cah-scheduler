/**
 * Writing a whole schedule again: the one way a generation run and "Apply" on a
 * saved option replace its assignments. Swap requests, callouts and open shifts
 * name assignments by id, so the old rows cannot simply go:
 * - requests still waiting are closed, with the reason, because the shifts they
 *   were about are no longer the schedule's;
 * - an old row that a request names is kept as history (`replaced-record.ts`), so
 *   decided swaps and filled callouts keep their dates;
 * - every other old row is deleted.
 *
 * Synchronous: call it inside the transaction that writes the schedule, and
 * `tellClosedRequests` with its answer after the commit.
 */
import { db } from "@/db";
import {
  assignment,
  callout,
  openShift,
  shift,
  shiftSwapRequest,
} from "@/db/schema";
import { and, eq, inArray, notInArray } from "drizzle-orm";
import { logAuditEvent } from "@/lib/audit/logger";
import { withCloseReason } from "@/lib/callout/close-callout";
import { STILL_OPEN_STATUSES } from "@/lib/coverage/open-shift-status";
import { notifyOpenShiftDecided } from "@/lib/notifications/open-shift-outcome";
import { putOnShift, retireRecord } from "@/lib/schedules/replaced-record";
import type { ReplaceReason } from "@/lib/schedules/replace-reasons";
import {
  voidPendingSwaps,
  type VoidedSwap,
} from "@/lib/swap/swap-request-state";
import { tellVoidedSwaps } from "@/lib/swap/voided-swap-notices";

export interface ClosedRequests {
  reason: ReplaceReason;
  swaps: VoidedSwap[];
  /** As they were before they were cancelled. */
  openShifts: (typeof openShift.$inferSelect)[];
}

/** This schedule's assignments that a swap, a callout or an open shift names. */
function namedAssignmentIds(scheduleId: string): string[] {
  const named = new Set<string | null>([
    ...db
      .select({
        a: shiftSwapRequest.requestingAssignmentId,
        b: shiftSwapRequest.targetAssignmentId,
      })
      .from(shiftSwapRequest)
      .all()
      .flatMap((r) => [r.a, r.b]),
    ...db
      .select({ a: callout.assignmentId })
      .from(callout)
      .all()
      .map((r) => r.a),
    ...db
      .select({
        a: openShift.originalAssignmentId,
        b: openShift.filledByAssignmentId,
      })
      .from(openShift)
      .all()
      .flatMap((r) => [r.a, r.b]),
  ]);
  return db
    .select({ id: assignment.id })
    .from(assignment)
    .where(eq(assignment.scheduleId, scheduleId))
    .all()
    .map((r) => r.id)
    .filter((id) => named.has(id));
}

function closeWaitingRequests(
  scheduleId: string,
  namedIds: string[],
  reason: ReplaceReason,
): ClosedRequests {
  const shiftIds = db
    .select({ id: shift.id })
    .from(shift)
    .where(eq(shift.scheduleId, scheduleId));

  const swaps =
    namedIds.length === 0
      ? []
      : voidPendingSwaps({
          assignmentIds: namedIds,
          denialReason: `${reason}.`,
          auditDescription: `Swap request automatically denied: ${reason.charAt(0).toLowerCase()}${reason.slice(1)}`,
        });

  for (const c of db
    .select()
    .from(callout)
    .where(and(eq(callout.status, "open"), inArray(callout.shiftId, shiftIds)))
    .all()) {
    db.update(callout)
      .set({
        status: "unfilled_approved",
        resolvedAt: new Date().toISOString(),
        resolvedBy: "system",
        escalationStepsTaken: withCloseReason(c.escalationStepsTaken, reason),
      })
      .where(eq(callout.id, c.id))
      .run();
    logAuditEvent({
      entityType: "callout",
      entityId: c.id,
      action: "updated",
      description: `Callout closed without a replacement: ${reason}`,
      justification: reason,
      previousState: { status: c.status },
      newState: { status: "unfilled_approved" },
      performedBy: "system",
    });
  }

  const openShifts = db
    .select()
    .from(openShift)
    .where(
      and(
        inArray(openShift.status, [...STILL_OPEN_STATUSES]),
        inArray(openShift.shiftId, shiftIds),
      ),
    )
    .all();
  for (const o of openShifts) {
    db.update(openShift)
      .set({ status: "cancelled", notes: reason })
      .where(eq(openShift.id, o.id))
      .run();
    logAuditEvent({
      entityType: "open_shift",
      entityId: o.id,
      action: "open_shift_cancelled",
      description: `Coverage request cancelled: ${reason}`,
      justification: reason,
      previousState: { status: o.status },
      newState: { status: "cancelled" },
      performedBy: "system",
    });
  }
  return { reason, swaps, openShifts };
}

export function replaceAssignments(
  scheduleId: string,
  rows: Omit<typeof assignment.$inferInsert, "scheduleId">[],
  reason: ReplaceReason,
): ClosedRequests {
  const namedIds = namedAssignmentIds(scheduleId);
  const closed = closeWaitingRequests(scheduleId, namedIds, reason);
  db.delete(assignment)
    .where(
      and(
        eq(assignment.scheduleId, scheduleId),
        notInArray(assignment.id, namedIds),
      ),
    )
    .run();
  for (const id of namedIds) retireRecord(id);
  for (const row of rows) putOnShift({ ...row, scheduleId });
  return closed;
}

/** After the commit: the nurses of the closed swaps, and those with a raised hand. */
export function tellClosedRequests(closed: ClosedRequests): void {
  const why = `${closed.reason.charAt(0).toLowerCase()}${closed.reason.slice(1)}`;
  tellVoidedSwaps(closed.swaps, why);
  for (const o of closed.openShifts)
    notifyOpenShiftDecided(o, "cancelled", null);
}
