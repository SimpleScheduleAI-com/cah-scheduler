import { db } from "@/db";
import { generationBlock } from "@/lib/schedules/generation-status";
import {
  openShift,
  assignment,
  shift,
  shiftDefinition,
  exceptionLog,
  staff,
} from "@/db/schema";
import { eq, and, gte, lte, ne } from "drizzle-orm";
import { NextResponse } from "next/server";
import { syncHolidayRowsForShifts } from "@/lib/holidays/holiday-tracking";
import { checkStaffAvailability } from "@/lib/coverage/find-candidates";
import { weekBounds } from "@/lib/date/week";
import { canBeCharge } from "@/lib/staffing/qualifications";

/** Whether this person may hold the charge flag (RN, charge-qualified, Level 4+). */
function staffCanBeCharge(staffId: string): boolean {
  const row = db
    .select({
      role: staff.role,
      icuCompetencyLevel: staff.icuCompetencyLevel,
      isChargeNurseQualified: staff.isChargeNurseQualified,
    })
    .from(staff)
    .where(eq(staff.id, staffId))
    .get();
  return canBeCharge(row);
}

/**
 * Re-run the availability hard checks (leave, overlap, same-day rest, 60h cap,
 * on-call limits) for `staffId` against the open shift's details at the moment
 * of fill. The stored recommendations may be hours old; the candidate may have
 * gained conflicting assignments since (two managers filling in parallel is
 * normal at shift change). Returns the error and its HTTP status (400 when she
 * is not trained for the unit, 422 for a conflict), or null when clear.
 */
async function recheckAvailabilityAtFill(
  staffId: string,
  shiftId: string,
  scheduleId: string,
): Promise<{ error: string; status: number } | null> {
  const details = db
    .select({
      date: shift.date,
      startTime: shiftDefinition.startTime,
      endTime: shiftDefinition.endTime,
      durationHours: shiftDefinition.durationHours,
      unit: shiftDefinition.unit,
      shiftType: shiftDefinition.shiftType,
    })
    .from(shift)
    .innerJoin(shiftDefinition, eq(shift.shiftDefinitionId, shiftDefinition.id))
    .where(eq(shift.id, shiftId))
    .get();
  if (!details) return null; // shift lookup failures are handled by callers

  const availability = await checkStaffAvailability(staffId, {
    id: shiftId,
    scheduleId,
    ...details,
  });
  if (!availability.available && availability.notTrained) {
    return { error: `Cannot fill: ${availability.reason}.`, status: 400 };
  }
  if (!availability.available) {
    return {
      error: `Cannot fill: staff member no longer passes hard rules — ${availability.reason ?? "unavailable"}.`,
      status: 422,
    };
  }
  return null;
}

/**
 * Compute the total scheduled hours for a staff member in the Mon-Sun week
 * containing `shiftDate`. Uses Monday as the week start so that Saturday and
 * Sunday land in the same week window — matching the assignment-dialog display.
 */
function computeWeeklyHours(staffId: string, shiftDate: string): number {
  const { weekStart, weekEnd } = weekBounds(shiftDate);

  const rows = db
    .select({ durationHours: shiftDefinition.durationHours })
    .from(assignment)
    .innerJoin(shift, eq(assignment.shiftId, shift.id))
    .innerJoin(shiftDefinition, eq(shift.shiftDefinitionId, shiftDefinition.id))
    .where(
      and(
        eq(assignment.staffId, staffId),
        gte(shift.date, weekStart),
        lte(shift.date, weekEnd),
        ne(assignment.status, "called_out"),
        ne(assignment.status, "cancelled"),
        ne(assignment.status, "swapped"),
      ),
    )
    .all();

  return rows.reduce((sum, r) => sum + r.durationHours, 0);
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
    const source = selectedCandidate?.source || body.source || "manual";

    // Compute isOvertime dynamically based on current DB hours, not stale snapshot.
    const shiftRecord2 = db
      .select({
        date: shift.date,
        durationHours: shiftDefinition.durationHours,
      })
      .from(shift)
      .innerJoin(
        shiftDefinition,
        eq(shift.shiftDefinitionId, shiftDefinition.id),
      )
      .where(eq(shift.id, existing.shiftId))
      .get();
    const currentWeekHours = shiftRecord2
      ? computeWeeklyHours(body.selectedStaffId, shiftRecord2.date)
      : 0;
    const shiftDuration = shiftRecord2?.durationHours ?? 0;
    const isOvertime = currentWeekHours + shiftDuration > 40;

    // Handle agency selection differently - just mark as approved, no assignment
    if (body.selectedStaffId === "agency") {
      const updated = db
        .update(openShift)
        .set({
          status: "approved",
          selectedStaffId: null,
          selectedSource: "agency",
          approvedAt: new Date().toISOString(),
          approvedBy: body.approvedBy || "nurse_manager",
          notes: "Agency approved - awaiting agency confirmation",
        })
        .where(eq(openShift.id, id))
        .returning()
        .get();

      db.insert(exceptionLog)
        .values({
          entityType: "open_shift",
          entityId: id,
          action: "open_shift_filled",
          description: `Coverage approved for agency staff. Requires external agency contact.`,
          previousState: { status: existing.status },
          newState: { status: "approved", selectedSource: "agency" },
          performedBy: body.approvedBy || "nurse_manager",
          createdAt: new Date().toISOString(),
        })
        .run();

      return NextResponse.json(updated);
    }

    // Filling changes the shift's schedule; not while it is being generated.
    const approveBlocked = generationBlock(shiftRecord.scheduleId);
    if (approveBlocked) return approveBlocked;

    // Hard-rule re-check at the moment of approval (recommendations may be stale)
    const approveBlockReason = await recheckAvailabilityAtFill(
      body.selectedStaffId,
      existing.shiftId,
      shiftRecord.scheduleId,
    );
    if (approveBlockReason) {
      return NextResponse.json(
        { error: approveBlockReason.error },
        { status: approveBlockReason.status },
      );
    }

    // Check if the original nurse was the charge nurse so the replacement inherits the role.
    // Without this, every coverage approval for a charge nurse creates a hard "Charge Nurse Required" violation.
    const originalAssignment = existing.originalStaffId
      ? db
          .select({ isChargeNurse: assignment.isChargeNurse })
          .from(assignment)
          .where(
            and(
              eq(assignment.staffId, existing.originalStaffId),
              eq(assignment.shiftId, existing.shiftId),
            ),
          )
          .get()
      : null;
    // inherited only when the person filling it can be charge
    const inheritChargeRole =
      originalAssignment?.isChargeNurse === true &&
      staffCanBeCharge(body.selectedStaffId);

    // Fill mutations commit atomically — a crash mid-sequence previously left
    // a replacement assigned with the coverage request still pending (or vice
    // versa), desynchronizing the Coverage page from the grid.
    const updated = db.transaction(() => {
      // Create new assignment for the approved staff
      const newAssignment = db
        .insert(assignment)
        .values({
          shiftId: existing.shiftId,
          staffId: body.selectedStaffId,
          scheduleId: shiftRecord.scheduleId,
          isChargeNurse: inheritChargeRole,
          isOvertime: isOvertime,
          assignmentSource:
            source === "float"
              ? "float"
              : source === "overtime"
                ? "manual"
                : "callout_replacement",
          notes: `Auto-filled from coverage request (original: ${existing.originalStaffId}, source: ${source})`,
        })
        .returning()
        .get();

      // Hide the original nurse's assignment from the schedule grid
      if (existing.originalStaffId) {
        db.update(assignment)
          .set({ status: "called_out", updatedAt: new Date().toISOString() })
          .where(
            and(
              eq(assignment.staffId, existing.originalStaffId),
              eq(assignment.shiftId, existing.shiftId),
            ),
          )
          .run();
      }

      // Holiday credit moves from the original nurse to the one filling it.
      syncHolidayRowsForShifts([existing.shiftId]);

      // Update coverage request as filled
      const updatedRow = db
        .update(openShift)
        .set({
          status: "filled",
          selectedStaffId: body.selectedStaffId,
          selectedSource: source,
          approvedAt: new Date().toISOString(),
          approvedBy: body.approvedBy || "nurse_manager",
          filledAt: new Date().toISOString(),
          filledByStaffId: body.selectedStaffId,
          filledByAssignmentId: newAssignment.id,
        })
        .where(eq(openShift.id, id))
        .returning()
        .get();

      // Log the approval and fill
      db.insert(exceptionLog)
        .values({
          entityType: "open_shift",
          entityId: id,
          action: "open_shift_filled",
          description: `Coverage approved and filled by ${selectedCandidate?.staffName || body.selectedStaffId} (${source})`,
          previousState: { status: existing.status },
          newState: {
            status: "filled",
            filledByStaffId: body.selectedStaffId,
            source,
          },
          performedBy: body.approvedBy || "nurse_manager",
          createdAt: new Date().toISOString(),
        })
        .run();

      return updatedRow;
    });

    return NextResponse.json(updated);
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

    // Hard-rule re-check at the moment of fill (same rationale as approve)
    const fillBlockReason = await recheckAvailabilityAtFill(
      body.filledByStaffId,
      existing.shiftId,
      shiftRecord.scheduleId,
    );
    if (fillBlockReason) {
      return NextResponse.json(
        { error: fillBlockReason.error },
        { status: fillBlockReason.status },
      );
    }

    // Inherit charge role from original assignment (same reason as approve action above)
    const originalAssignmentFill = existing.originalStaffId
      ? db
          .select({ isChargeNurse: assignment.isChargeNurse })
          .from(assignment)
          .where(
            and(
              eq(assignment.staffId, existing.originalStaffId),
              eq(assignment.shiftId, existing.shiftId),
            ),
          )
          .get()
      : null;
    const inheritChargeRoleFill =
      originalAssignmentFill?.isChargeNurse === true &&
      staffCanBeCharge(body.filledByStaffId);

    // Compute isOvertime dynamically for the fill action too
    const fillShiftDetails = db
      .select({
        date: shift.date,
        durationHours: shiftDefinition.durationHours,
      })
      .from(shift)
      .innerJoin(
        shiftDefinition,
        eq(shift.shiftDefinitionId, shiftDefinition.id),
      )
      .where(eq(shift.id, existing.shiftId))
      .get();
    const fillWeekHours = fillShiftDetails
      ? computeWeeklyHours(body.filledByStaffId, fillShiftDetails.date)
      : 0;
    const fillShiftDuration = fillShiftDetails?.durationHours ?? 0;
    const fillIsOvertime = fillWeekHours + fillShiftDuration > 40;

    // Same atomic-commit rationale as the approve action above.
    const updated = db.transaction(() => {
      // Create new assignment for the staff filling the shift
      const newAssignment = db
        .insert(assignment)
        .values({
          shiftId: existing.shiftId,
          staffId: body.filledByStaffId,
          scheduleId: shiftRecord.scheduleId,
          isChargeNurse: inheritChargeRoleFill,
          isOvertime: fillIsOvertime,
          assignmentSource: "manual",
          notes: `Manually filled from coverage request (original: ${existing.originalStaffId})`,
        })
        .returning()
        .get();

      // Hide the original nurse's assignment from the schedule grid
      if (existing.originalStaffId) {
        db.update(assignment)
          .set({ status: "called_out", updatedAt: new Date().toISOString() })
          .where(
            and(
              eq(assignment.staffId, existing.originalStaffId),
              eq(assignment.shiftId, existing.shiftId),
            ),
          )
          .run();
      }

      // Holiday credit moves from the original nurse to the one filling it.
      syncHolidayRowsForShifts([existing.shiftId]);

      // Update coverage request as filled
      const updatedRow = db
        .update(openShift)
        .set({
          status: "filled",
          filledAt: new Date().toISOString(),
          filledByStaffId: body.filledByStaffId,
          filledByAssignmentId: newAssignment.id,
        })
        .where(eq(openShift.id, id))
        .returning()
        .get();

      // Log the fill action
      db.insert(exceptionLog)
        .values({
          entityType: "open_shift",
          entityId: id,
          action: "open_shift_filled",
          description: `Coverage manually filled by staff ${body.filledByStaffId}`,
          previousState: { status: existing.status },
          newState: { status: "filled", filledByStaffId: body.filledByStaffId },
          performedBy: body.performedBy || "nurse_manager",
          createdAt: new Date().toISOString(),
        })
        .run();

      return updatedRow;
    });

    return NextResponse.json(updated);
  }

  // ACTION: Cancel the coverage request
  if (body.action === "cancel") {
    const updated = db
      .update(openShift)
      .set({
        status: "cancelled",
        notes: body.notes || existing.notes,
      })
      .where(eq(openShift.id, id))
      .returning()
      .get();

    db.insert(exceptionLog)
      .values({
        entityType: "open_shift",
        entityId: id,
        action: "open_shift_cancelled",
        description: `Coverage request cancelled`,
        previousState: { status: existing.status },
        newState: { status: "cancelled" },
        justification: body.notes || undefined,
        performedBy: body.performedBy || "nurse_manager",
        createdAt: new Date().toISOString(),
      })
      .run();

    return NextResponse.json(updated);
  }

  // General update
  const updated = db
    .update(openShift)
    .set({
      status: body.status ?? existing.status,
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
