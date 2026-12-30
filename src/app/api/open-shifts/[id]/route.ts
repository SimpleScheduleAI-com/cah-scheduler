import { db } from "@/db";
import { generationBlock } from "@/lib/schedules/generation-status";
import { openShift, assignment, shift, exceptionLog, staff } from "@/db/schema";
import { eq, and } from "drizzle-orm";
import { NextResponse } from "next/server";
import { syncHolidayRowsForShifts } from "@/lib/holidays/holiday-tracking";
import { placeRefusal } from "@/lib/coverage/actionable-place";
import { decidePlace } from "@/lib/coverage/place-check";
import { assignedText } from "@/lib/coverage/fill-text";
import { stillNeedsNurse } from "@/lib/coverage/open-shift-status";
import { putOnShift } from "@/lib/schedules/replaced-record";
import {
  overtimeHoursInWeek,
  reflagOvertimeForWeeks,
} from "@/lib/staffing/overtime-flag";
import { canBeCharge } from "@/lib/staffing/qualifications";
import { notifyOpenShiftDecided } from "@/lib/notifications/open-shift-outcome";

type OpenShiftRow = typeof openShift.$inferSelect;
type Outcome =
  | { refused: { status: number; body: { error: string } } }
  | { saved: OpenShiftRow; cautions?: string[] };

function staffName(staffId: string): string {
  const s = db
    .select({ firstName: staff.firstName, lastName: staff.lastName })
    .from(staff)
    .where(eq(staff.id, staffId))
    .get();
  return s ? `${s.firstName} ${s.lastName}` : staffId;
}

/** The 409 for an open shift that is no longer open; null while it is. */
function closedRefusal(current: OpenShiftRow | undefined): Outcome | null {
  if (current && stillNeedsNurse(current.status)) return null;
  const error = !current
    ? "This open shift no longer exists."
    : current.status === "filled"
      ? `This open shift was already filled${current.filledByStaffId ? ` by ${staffName(current.filledByStaffId)}` : ""}.`
      : "This open shift was cancelled.";
  return { refused: { status: 409, body: { error } } };
}

const readOpenShift = (id: string) =>
  db.select().from(openShift).where(eq(openShift.id, id)).get();

/** The 409 when nobody can be put on it: closed, or its schedule is not real any more. */
function notFillable(current: OpenShiftRow | undefined): Outcome | null {
  const closed = closedRefusal(current);
  if (closed || !current) return closed;
  const error = placeRefusal(current.shiftId);
  return error ? { refused: { status: 409, body: { error } } } : null;
}

/** Runs `change` as one transaction; an error rolls back and answers 500. */
function saveAtomically(change: () => Outcome): Outcome {
  try {
    return db.transaction(change);
  } catch (err) {
    console.error("[open shift] save failed", err);
    return {
      refused: {
        status: 500,
        body: {
          error: "The open shift could not be saved. Nothing was changed.",
        },
      },
    };
  }
}

const refusedResponse = (r: { status: number; body: { error: string } }) =>
  NextResponse.json(r.body, { status: r.status });

/**
 * Puts `staffId` on the open shift: the one save behind Approve (a recommended
 * nurse or a raised hand) and the older direct fill. Inside one transaction the
 * open shift is read again, the rules are asked again (the list may be stale),
 * and only then is anything written.
 */
function fillOpenShift(
  id: string,
  staffId: string,
  how: {
    assignmentSource: typeof assignment.$inferInsert.assignmentSource;
    notes: (current: OpenShiftRow) => string;
    source?: string;
    logText: string;
    approval?: Partial<typeof openShift.$inferInsert>;
    performedBy: string;
  },
): Outcome {
  return saveAtomically(() => {
    const current = readOpenShift(id);
    const stop = notFillable(current);
    if (stop || !current) return stop!;
    const { refusal, cautions } = decidePlace(
      current.shiftId,
      current.originalStaffId,
      staffId,
    );
    if (refusal) return { refused: { status: 422, body: refusal } };

    const target = db
      .select({ scheduleId: shift.scheduleId, date: shift.date })
      .from(shift)
      .where(eq(shift.id, current.shiftId))
      .get()!;
    // The replacement inherits the charge duty of the nurse who left, so the
    // shift keeps its charge nurse.
    const original = db
      .select({ isChargeNurse: assignment.isChargeNurse })
      .from(assignment)
      .where(
        and(
          eq(assignment.staffId, current.originalStaffId),
          eq(assignment.shiftId, current.shiftId),
        ),
      )
      .get();
    const filler = db.select().from(staff).where(eq(staff.id, staffId)).get();

    const overtimeBefore = overtimeHoursInWeek(
      staffId,
      target.date,
      target.scheduleId,
    );
    // The row of the nurse who left stays as it is: "cancelled" for a leave,
    // "swapped" for a shift she gave away. She called out of nothing.
    const added = putOnShift({
      shiftId: current.shiftId,
      staffId,
      scheduleId: target.scheduleId,
      isChargeNurse: original?.isChargeNurse === true && canBeCharge(filler),
      // Set by the re-flag below, from the cost rule, once the week is final.
      isOvertime: false,
      assignmentSource: how.assignmentSource,
      notes: how.notes(current),
    });
    // The filler's week gained this shift; the original nurse's later shifts may
    // stop being overtime.
    reflagOvertimeForWeeks([staffId, current.originalStaffId], [target.date]);
    // Holiday credit moves from the original nurse to the one filling it.
    syncHolidayRowsForShifts([current.shiftId]);

    const saved = db
      .update(openShift)
      .set({
        status: "filled",
        ...how.approval,
        filledAt: new Date().toISOString(),
        filledByStaffId: staffId,
        filledByAssignmentId: added.id,
      })
      .where(eq(openShift.id, id))
      .returning()
      .get();
    const addedOvertime =
      overtimeHoursInWeek(staffId, target.date, target.scheduleId) -
      overtimeBefore;
    db.insert(exceptionLog)
      .values({
        entityType: "open_shift",
        entityId: id,
        action: "open_shift_filled",
        description: `${how.logText}: ${assignedText(staffName(staffId), how.source, addedOvertime)}`,
        previousState: { status: current.status },
        newState: {
          status: "filled",
          filledByStaffId: staffId,
          ...(how.source ? { source: how.source } : {}),
        },
        performedBy: how.performedBy,
        createdAt: new Date().toISOString(),
      })
      .run();
    return { saved, cautions };
  });
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const record = db.select().from(openShift).where(eq(openShift.id, id)).get();

  if (!record) {
    return NextResponse.json(
      { error: "Open shift not found" },
      { status: 404 },
    );
  }

  return NextResponse.json(record);
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const body = await request.json();

  const existing = db
    .select()
    .from(openShift)
    .where(eq(openShift.id, id))
    .get();

  if (!existing) {
    return NextResponse.json(
      { error: "Coverage request not found" },
      { status: 404 },
    );
  }

  // ACTION: Approve a recommended candidate
  // This is the main workflow - manager approves one of the top 3 recommendations
  if (body.action === "approve" && body.selectedStaffId) {
    const shiftRecord = db
      .select()
      .from(shift)
      .where(eq(shift.id, existing.shiftId))
      .get();

    if (!shiftRecord) {
      return NextResponse.json({ error: "Shift not found" }, { status: 404 });
    }

    // Find the selected candidate in recommendations to get their details
    const recommendations =
      (existing.recommendations as Array<{
        staffId: string;
        staffName: string;
        source: "float" | "per_diem" | "overtime" | "agency";
        isOvertime: boolean;
      }>) || [];

    const selectedCandidate = recommendations.find(
      (r) => r.staffId === body.selectedStaffId,
    );
    // An agency nurse is one by the staff list, whoever sent the request: the
    // stored list is short and may not have her.
    const isAgencyNurse =
      db
        .select({ employmentType: staff.employmentType })
        .from(staff)
        .where(eq(staff.id, body.selectedStaffId))
        .get()?.employmentType === "agency";
    const source = isAgencyNurse
      ? "agency"
      : selectedCandidate?.source || body.source || "manual";

    // The word "agency" is no staff member: an outside agency was asked. Just
    // mark as approved, no assignment. A named agency nurse is filled below.
    if (body.selectedStaffId === "agency") {
      const outcome = saveAtomically(() => {
        const current = readOpenShift(id);
        const stop = notFillable(current);
        if (stop || !current) return stop!;
        const saved = db
          .update(openShift)
          .set({
            status: "approved",
            selectedStaffId: null,
            selectedSource: "agency",
            approvedAt: new Date().toISOString(),
            approvedBy: body.approvedBy || "nurse_manager",
            notes: "Agency requested, nobody assigned yet",
          })
          .where(eq(openShift.id, id))
          .returning()
          .get();
        db.insert(exceptionLog)
          .values({
            entityType: "open_shift",
            entityId: id,
            action: "agency_called",
            description:
              "Agency request recorded. Nobody is assigned yet: the shift still needs a nurse.",
            previousState: { status: current.status },
            newState: { status: "approved", selectedSource: "agency" },
            performedBy: body.approvedBy || "nurse_manager",
            createdAt: new Date().toISOString(),
          })
          .run();
        return { saved };
      });
      if ("refused" in outcome) return refusedResponse(outcome.refused);
      // Nobody is told: the place is still empty until it is filled or cancelled.
      return NextResponse.json(outcome.saved);
    }

    // Filling changes the shift's schedule; not while it is being generated.
    const approveBlocked = generationBlock(shiftRecord.scheduleId);
    if (approveBlocked) return approveBlocked;

    const outcome = fillOpenShift(id, body.selectedStaffId, {
      assignmentSource:
        source === "float"
          ? "float"
          : source === "overtime"
            ? "manual"
            : "callout_replacement",
      notes: (o) =>
        `Auto-filled from coverage request (original: ${o.originalStaffId}, source: ${source})`,
      source,
      logText: "Coverage approved",
      approval: {
        selectedStaffId: body.selectedStaffId,
        selectedSource: source as OpenShiftRow["selectedSource"],
        approvedAt: new Date().toISOString(),
        approvedBy: body.approvedBy || "nurse_manager",
      },
      performedBy: body.approvedBy || "nurse_manager",
    });
    if ("refused" in outcome) return refusedResponse(outcome.refused);
    notifyOpenShiftDecided(existing, "filled", body.selectedStaffId);
    return NextResponse.json({
      ...outcome.saved,
      cautions: outcome.cautions ?? [],
    });
  }

  // ACTION: Legacy fill (manual assignment without going through recommendations)
  if (body.action === "fill" && body.filledByStaffId) {
    const shiftRecord = db
      .select()
      .from(shift)
      .where(eq(shift.id, existing.shiftId))
      .get();

    if (!shiftRecord) {
      return NextResponse.json({ error: "Shift not found" }, { status: 404 });
    }

    const fillBlocked = generationBlock(shiftRecord.scheduleId);
    if (fillBlocked) return fillBlocked;

    const outcome = fillOpenShift(id, body.filledByStaffId, {
      assignmentSource: "manual",
      notes: (o) =>
        `Manually filled from coverage request (original: ${o.originalStaffId})`,
      logText: "Coverage filled by hand",
      performedBy: body.performedBy || "nurse_manager",
    });
    if ("refused" in outcome) return refusedResponse(outcome.refused);
    notifyOpenShiftDecided(existing, "filled", body.filledByStaffId);
    return NextResponse.json({
      ...outcome.saved,
      cautions: outcome.cautions ?? [],
    });
  }

  // ACTION: Cancel the coverage request
  if (body.action === "cancel") {
    const outcome = saveAtomically(() => {
      const current = readOpenShift(id);
      const closed = closedRefusal(current);
      if (closed || !current) return closed!;
      const saved = db
        .update(openShift)
        .set({ status: "cancelled", notes: body.notes || current.notes })
        .where(eq(openShift.id, id))
        .returning()
        .get();
      db.insert(exceptionLog)
        .values({
          entityType: "open_shift",
          entityId: id,
          action: "open_shift_cancelled",
          description: `Coverage request cancelled`,
          previousState: { status: current.status },
          newState: { status: "cancelled" },
          justification: body.notes || undefined,
          performedBy: body.performedBy || "nurse_manager",
          createdAt: new Date().toISOString(),
        })
        .run();
      return { saved };
    });
    if ("refused" in outcome) return refusedResponse(outcome.refused);
    notifyOpenShiftDecided(existing, "request_cancelled", null);
    return NextResponse.json(outcome.saved);
  }

  // General update: priority and notes. The status is changed only by the
  // actions above, so a filled place cannot be reopened and filled twice.
  if (body.status !== undefined && body.status !== existing.status) {
    return NextResponse.json(
      {
        error:
          "The status of an open shift changes only when it is approved, filled or cancelled.",
      },
      { status: 409 },
    );
  }
  const updated = db
    .update(openShift)
    .set({
      priority: body.priority ?? existing.priority,
      notes: body.notes ?? existing.notes,
    })
    .where(eq(openShift.id, id))
    .returning()
    .get();

  return NextResponse.json(updated);
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  const existing = db
    .select()
    .from(openShift)
    .where(eq(openShift.id, id))
    .get();
  if (existing) {
    db.insert(exceptionLog)
      .values({
        entityType: "open_shift",
        entityId: id,
        action: "deleted",
        description: `Coverage request deleted for shift ${existing.shiftId}`,
        previousState: existing as unknown as Record<string, unknown>,
        performedBy: "nurse_manager",
        createdAt: new Date().toISOString(),
      })
      .run();
  }

  db.delete(openShift).where(eq(openShift.id, id)).run();
  return NextResponse.json({ success: true });
}
