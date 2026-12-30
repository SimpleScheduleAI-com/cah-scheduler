import { db } from "@/db";
import { staffLeave, exceptionLog, staff } from "@/db/schema";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { logAuditEvent } from "@/lib/audit/logger";
import {
  approveLeave,
  sendLeaveNotice,
  staffNameFor,
} from "@/lib/leave/approve-leave";
import { cancelLeave } from "@/lib/leave/cancel-leave";
import {
  assertPending,
  leaveDatesProblem,
  leaveErrorResponse,
} from "@/lib/leave/leave-decision";
import { shownLeaveStatus } from "@/lib/leave/leave-status";
import { composeLeaveDecided } from "@/lib/notifications/notify";
import { isPracticeEntry } from "@/lib/onboarding/practice-marker";

function leaveById(id: string) {
  return db.select().from(staffLeave).where(eq(staffLeave.id, id)).get();
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const leave = leaveById(id);

  if (!leave) {
    return NextResponse.json({ error: "Leave not found" }, { status: 404 });
  }

  return NextResponse.json(leave);
}

/**
 * Decides a waiting request (`status` "approved" or "denied"), or edits it
 * while it waits (no status, or "pending"). A decided request is final, except
 * that an approved leave can be cancelled (`status` "cancelled", with a reason).
 */
export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const body = await request.json();
  const status = body.status === undefined ? "pending" : body.status;

  const existing = leaveById(id);
  if (!existing) {
    return NextResponse.json({ error: "Leave not found" }, { status: 404 });
  }

  if (status === "cancelled") {
    const reason =
      typeof body.cancelReason === "string" ? body.cancelReason.trim() : "";
    if (!reason) {
      return NextResponse.json(
        { error: "Say why the leave is cancelled." },
        { status: 400 },
      );
    }
    try {
      return NextResponse.json(
        cancelLeave({ leaveId: id, reason, performedBy: body.cancelledBy }),
      );
    } catch (err) {
      return leaveErrorResponse(err);
    }
  }

  if (!["pending", "approved", "denied"].includes(status)) {
    return NextResponse.json(
      { error: "A leave request can only be approved or denied." },
      { status: 400 },
    );
  }

  // Denial reason is required when denying a leave request
  const denialReason =
    typeof body.denialReason === "string" ? body.denialReason.trim() : "";
  if (status === "denied" && !denialReason) {
    return NextResponse.json(
      { error: "A denial reason is required when denying a leave request." },
      { status: 400 },
    );
  }

  const startDate = body.startDate ?? existing.startDate;
  const endDate = body.endDate ?? existing.endDate;
  const datesProblem = leaveDatesProblem(startDate, endDate);
  if (datesProblem) {
    return NextResponse.json({ error: datesProblem }, { status: 400 });
  }

  /** Reads the request again, so it is decided once, and writes it. */
  const save = (decision: Partial<typeof staffLeave.$inferInsert>) => {
    assertPending(leaveById(id));
    return db
      .update(staffLeave)
      .set({
        leaveType: body.leaveType,
        startDate: body.startDate,
        endDate: body.endDate,
        notes: body.notes,
        ...decision,
      })
      .where(eq(staffLeave.id, id))
      .returning()
      .get();
  };
  const approvedBy = body.approvedBy ?? existing.approvedBy;
  const performedBy = body.approvedBy || undefined;

  try {
    // Before the candidate searches; `save` asks again inside the transaction.
    assertPending(existing);

    if (status === "approved") {
      const approved = await approveLeave({
        staffId: existing.staffId,
        startDate,
        endDate,
        previousStatus: "pending",
        performedBy,
        save: () =>
          save({
            status: "approved",
            approvedAt: new Date().toISOString(),
            approvedBy,
          }),
      });
      return NextResponse.json(approved);
    }

    const staffName = staffNameFor(existing.staffId);
    if (status === "denied") {
      const denied = db.transaction(() => {
        const row = save({ status: "denied", approvedBy, denialReason });
        logAuditEvent({
          entityType: "leave",
          entityId: id,
          action: "leave_denied",
          description: `Leave denied for ${staffName} (${row.leaveType}, ${row.startDate} to ${row.endDate}). Reason: ${denialReason}`,
          previousState: { status: "pending" },
          newState: { status: "denied", denialReason },
          performedBy,
        });
        return row;
      });
      if (isPracticeEntry(denied)) return NextResponse.json(denied);
      sendLeaveNotice(
        composeLeaveDecided({
          staffId: denied.staffId,
          outcome: "denied",
          startDate: denied.startDate,
          endDate: denied.endDate,
          denialReason,
        }),
      );
      return NextResponse.json(denied);
    }

    const edited = db.transaction(() => {
      // Named here so that a body with nothing to change is not an empty update.
      const row = save({ status: "pending" });
      logAuditEvent({
        entityType: "leave",
        entityId: id,
        action: "updated",
        description: `Leave request edited for ${staffName} (${row.leaveType}, ${row.startDate} to ${row.endDate})`,
        previousState: existing as unknown as Record<string, unknown>,
        newState: row as unknown as Record<string, unknown>,
        performedBy,
      });
      return row;
    });
    return NextResponse.json(edited);
  } catch (err) {
    return leaveErrorResponse(err);
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  const existing = db
    .select()
    .from(staffLeave)
    .where(eq(staffLeave.id, id))
    .get();

  // Nurses may only withdraw THEIR OWN request while it is still pending.
  // Once a manager has decided (approved/denied), coverage may already be in
  // motion — undoing that is a manager action.
  const role = request.headers.get("x-user-role");
  const callerStaffId = request.headers.get("x-staff-id");
  const isNurseCaller = role === "nurse";
  if (isNurseCaller && existing) {
    if (existing.staffId !== callerStaffId) {
      return NextResponse.json(
        { error: "You can only withdraw your own request." },
        { status: 403 },
      );
    }
    if (existing.status !== "pending") {
      return NextResponse.json(
        {
          error:
            "This request was already decided — ask your manager to change it.",
        },
        { status: 409 },
      );
    }
  }

  // A decision is a record. Deleting an approved leave would also leave her shifts
  // cancelled and the requests for cover open; "Cancel leave" undoes them.
  if (existing?.status === "approved") {
    return NextResponse.json(
      {
        error:
          'Approved leave cannot be deleted. Choose "Cancel leave" on the Leave page: it also gives the shifts back.',
      },
      { status: 409 },
    );
  }

  if (existing && existing.status !== "pending") {
    return NextResponse.json(
      {
        error: `This request was ${shownLeaveStatus(existing)}. It is kept as a record and cannot be deleted.`,
      },
      { status: 409 },
    );
  }

  if (existing) {
    const staffRecord = db
      .select({ firstName: staff.firstName, lastName: staff.lastName })
      .from(staff)
      .where(eq(staff.id, existing.staffId))
      .get();
    const staffName = staffRecord
      ? `${staffRecord.firstName} ${staffRecord.lastName}`
      : existing.staffId;

    db.insert(exceptionLog)
      .values({
        entityType: "leave",
        entityId: id,
        action: "deleted",
        description: isNurseCaller
          ? `Leave request withdrawn by ${staffName}: ${existing.leaveType} from ${existing.startDate} to ${existing.endDate}`
          : `Leave record deleted for ${staffName}: ${existing.leaveType} from ${existing.startDate} to ${existing.endDate}`,
        previousState: existing as unknown as Record<string, unknown>,
        justification: existing.reason || undefined,
        performedBy: isNurseCaller ? staffName : "nurse_manager",
        createdAt: new Date().toISOString(),
      })
      .run();
  }

  db.delete(staffLeave).where(eq(staffLeave.id, id)).run();
  return NextResponse.json({ success: true });
}
