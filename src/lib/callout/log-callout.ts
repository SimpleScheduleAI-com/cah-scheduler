/**
 * "This nurse called out of this shift": the one function that makes a callout by
 * hand, for Log Callout (POST /api/callouts) and for practice mode. Approved leave
 * close to its shift opens one too (`approveLeave`).
 *
 * One synchronous transaction: the assignment is read again, a shift that is no
 * longer the nurse's to call out of is refused, then the callout and everything
 * that follows from it is written. The caller has asked `generationBlock`.
 */
import { db } from "@/db";
import { assignment, callout, shift, staff } from "@/db/schema";
import { and, eq } from "drizzle-orm";
import { logAuditEvent } from "@/lib/audit/logger";
import { syncHolidayRowsForShifts } from "@/lib/holidays/holiday-tracking";
import { reflagOvertimeForWeeks } from "@/lib/staffing/overtime-flag";
import { isWorkingStatus } from "@/lib/staffing/working-status";

type CalloutRow = typeof callout.$inferSelect;

export function logCallout(params: {
  assignmentId: string | undefined;
  reason: CalloutRow["reason"];
  reasonDetail: string | null;
}):
  | { refused: { status: number; error: string } }
  | { logged: CalloutRow; chargeNurseRequired: boolean } {
  const { reason, reasonDetail } = params;
  return db.transaction(() => {
    const held = db
      .select({
        id: assignment.id,
        staffId: assignment.staffId,
        shiftId: assignment.shiftId,
        status: assignment.status,
        isChargeNurse: assignment.isChargeNurse,
        date: shift.date,
        firstName: staff.firstName,
        lastName: staff.lastName,
      })
      .from(assignment)
      .innerJoin(shift, eq(assignment.shiftId, shift.id))
      .innerJoin(staff, eq(assignment.staffId, staff.id))
      .where(eq(assignment.id, params.assignmentId ?? ""))
      .get();
    if (!held)
      return { refused: { status: 404, error: "Assignment not found" } };
    const name = `${held.firstName} ${held.lastName}`;
    if (!isWorkingStatus(held.status)) {
      const why =
        held.status === "called_out"
          ? `${name} is already called out of this shift.`
          : held.status === "swapped"
            ? `${name} has already given this shift away.`
            : `${name} is no longer on this shift: it was cancelled.`;
      return { refused: { status: 409, error: why } };
    }
    const open = db
      .select({ id: callout.id })
      .from(callout)
      .where(and(eq(callout.assignmentId, held.id), eq(callout.status, "open")))
      .get();
    if (open)
      return {
        refused: {
          status: 409,
          error: `There is already an open callout for ${name} on this shift.`,
        },
      };

    db.update(assignment)
      .set({ status: "called_out", updatedAt: new Date().toISOString() })
      .where(eq(assignment.id, held.id))
      .run();
    // The nurse no longer works the shift: a holiday credit on it goes, and other
    // shifts of that week may stop being overtime.
    syncHolidayRowsForShifts([held.shiftId]);
    reflagOvertimeForWeeks([held.staffId], [held.date]);

    const logged = db
      .insert(callout)
      .values({
        assignmentId: held.id,
        staffId: held.staffId,
        shiftId: held.shiftId,
        reason,
        reasonDetail,
        status: "open",
      })
      .returning()
      .get();
    logAuditEvent({
      entityType: "callout",
      entityId: logged.id,
      action: "callout_logged",
      description: `Callout logged for ${name} (${reason})${reasonDetail ? ` — Detail: ${reasonDetail}` : ""}`,
      // What the nurse goes back to if it was logged by mistake.
      previousState: { assignmentStatus: held.status },
      newState: logged as unknown as Record<string, unknown>,
    });
    return { logged, chargeNurseRequired: held.isChargeNurse };
  });
}
