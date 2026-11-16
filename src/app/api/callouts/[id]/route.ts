import { db } from "@/db";
import { generationBlock } from "@/lib/schedules/generation-status";
import {
  callout,
  assignment,
  shift,
  shiftDefinition,
  schedule,
  staff,
} from "@/db/schema";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { syncHolidayRowsForShifts } from "@/lib/holidays/holiday-tracking";
import { logAuditEvent } from "@/lib/audit/logger";
import { getEscalationOptions } from "@/lib/callout/escalation";
import { checkStaffAvailability } from "@/lib/coverage/find-candidates";
import { canBeCharge } from "@/lib/staffing/qualifications";
import { reflagOvertimeForStaffWeek } from "@/lib/staffing/overtime-flag";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const c = db.select().from(callout).where(eq(callout.id, id)).get();

  if (!c) {
    return NextResponse.json({ error: "Callout not found" }, { status: 404 });
  }

  // Compute escalation options so callers can open the replacement dialog
  // for an existing open callout without having to re-POST.
  const escalationOptions = getEscalationOptions(c.shiftId, c.staffId);
  const origAssignment = c.assignmentId
    ? db
        .select({ isChargeNurse: assignment.isChargeNurse })
        .from(assignment)
        .where(eq(assignment.id, c.assignmentId))
        .get()
    : null;
  const chargeNurseRequired = origAssignment?.isChargeNurse === true;

  return NextResponse.json({ ...c, escalationOptions, chargeNurseRequired });
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const body = await request.json();

  // A fill changes the shift's schedule; not while that schedule is being generated.
  const guarded = db
    .select({ scheduleId: shift.scheduleId })
    .from(callout)
    .innerJoin(shift, eq(callout.shiftId, shift.id))
    .where(eq(callout.id, id))
    .get();
  const blocked = generationBlock(guarded?.scheduleId);
  if (blocked) return blocked;

  // Re-run the availability hard checks for the replacement at the moment of
  // fill, BEFORE any state is mutated. The escalation options shown to the
  // manager may be stale — the nurse may have gained a conflicting assignment
  // (overlap, rest hours, 60h cap, leave) since the dialog was opened.
  if (body.replacementStaffId) {
    const existingCallout = db
      .select()
      .from(callout)
      .where(eq(callout.id, id))
      .get();
    if (!existingCallout) {
      return NextResponse.json({ error: "Callout not found" }, { status: 404 });
    }
    const details = db
      .select({
        date: shift.date,
        startTime: shiftDefinition.startTime,
        endTime: shiftDefinition.endTime,
        durationHours: shiftDefinition.durationHours,
        unit: shiftDefinition.unit,
        shiftType: shiftDefinition.shiftType,
        scheduleId: shift.scheduleId,
      })
      .from(shift)
      .innerJoin(
        shiftDefinition,
        eq(shift.shiftDefinitionId, shiftDefinition.id),
      )
      .where(eq(shift.id, existingCallout.shiftId))
      .get();
    if (details) {
      const availability = await checkStaffAvailability(
        body.replacementStaffId,
        {
          id: existingCallout.shiftId,
          ...details,
        },
      );
      if (!availability.available && availability.notTrained) {
        return NextResponse.json(
          { error: `Cannot fill: ${availability.reason}.` },
          { status: 400 },
        );
      }
      if (!availability.available) {
        return NextResponse.json(
          {
            error: `Cannot fill: staff member no longer passes hard rules — ${availability.reason ?? "unavailable"}.`,
          },
          { status: 422 },
        );
      }
    }
  }

  // All fill mutations commit atomically: a crash mid-sequence previously
  // left the callout marked "filled" with no replacement assignment row —
  // the callout page said resolved while the shift was actually uncovered.
  const updated = db.transaction(() => {
    const updatedCallout = db
      .update(callout)
      .set({
        replacementStaffId: body.replacementStaffId,
        replacementSource: body.replacementSource,
        status: body.status ?? "filled",
        resolvedAt: new Date().toISOString(),
        resolvedBy: body.resolvedBy ?? "nurse_manager",
        escalationStepsTaken: body.escalationStepsTaken,
      })
      .where(eq(callout.id, id))
      .returning()
      .get();

    if (!updatedCallout) return null;

    // Ensure the called-out nurse's original assignment is hidden from the grid.
    // POST /api/callouts already sets this when the callout is first logged, but
    // setting it again here is defensive — covers leave-based or direct-API flows
    // where the original assignment status may not have been updated yet.
    // Also read isChargeNurse before the update so we can inherit it for the replacement.
    let originalWasCharge = false;
    if (updatedCallout.assignmentId) {
      const orig = db
        .select({ isChargeNurse: assignment.isChargeNurse })
        .from(assignment)
        .where(eq(assignment.id, updatedCallout.assignmentId))
        .get();
      originalWasCharge = orig?.isChargeNurse === true;

      db.update(assignment)
        .set({ status: "called_out", updatedAt: new Date().toISOString() })
        .where(eq(assignment.id, updatedCallout.assignmentId))
        .run();
    }

    // Create a replacement assignment so the grid shows the new nurse.
    // If the called-out nurse held the charge role, inherit it for the replacement
    // so the shift doesn't immediately gain a "Charge Nurse Required" hard violation.
    // Look up replacement staff name once for use in audit descriptions
    const replacementStaffRecord = body.replacementStaffId
      ? db
          .select({ firstName: staff.firstName, lastName: staff.lastName })
          .from(staff)
          .where(eq(staff.id, body.replacementStaffId))
          .get()
      : null;
    const replacementName = replacementStaffRecord
      ? `${replacementStaffRecord.firstName} ${replacementStaffRecord.lastName}`
      : body.replacementStaffId;

    if (body.replacementStaffId && updatedCallout.shiftId) {
      const shiftRecord = db
        .select({ scheduleId: shift.scheduleId, date: shift.date })
        .from(shift)
        .where(eq(shift.id, updatedCallout.shiftId))
        .get();

      if (shiftRecord) {
        const schedRecord = db
          .select({ unit: schedule.unit })
          .from(schedule)
          .where(eq(schedule.id, shiftRecord.scheduleId))
          .get();

        const replacementStaff = db
          .select({
            homeUnit: staff.homeUnit,
            role: staff.role,
            icuCompetencyLevel: staff.icuCompetencyLevel,
            isChargeNurseQualified: staff.isChargeNurseQualified,
          })
          .from(staff)
          .where(eq(staff.id, body.replacementStaffId))
          .get();

        const shiftUnit = schedRecord?.unit ?? "ICU";
        // A nurse with no home unit (float pool) is not "floated" by this fill.
        const staffHomeUnit = replacementStaff?.homeUnit ?? null;
        const isFloat = staffHomeUnit !== null && staffHomeUnit !== shiftUnit;

        // Wrap in try-catch to guard against the UNIQUE(shiftId, staffId) constraint
        // on the assignment table. If the replacement is already assigned to this shift
        // (e.g. double-submit, or edge case from the schedule), we skip the duplicate
        // insert but still fall through to write the callout_filled audit event below.
        // The catch keeps the surrounding transaction alive — only the insert is skipped.
        try {
          db.insert(assignment)
            .values({
              shiftId: updatedCallout.shiftId,
              staffId: body.replacementStaffId,
              scheduleId: shiftRecord.scheduleId,
              status: "assigned",
              assignmentSource: "callout_replacement",
              isFloat,
              floatFromUnit: isFloat ? staffHomeUnit : null,
              // inherited only when the replacement can be charge
              isChargeNurse: originalWasCharge && canBeCharge(replacementStaff),
              // Set by the re-flag below, from the cost rule (never from the
              // candidate's source).
              isOvertime: false,
            })
            .run();

          logAuditEvent({
            entityType: "assignment",
            entityId: body.replacementStaffId,
            action: "manual_assignment",
            description: `Replacement assignment created: ${replacementName} assigned to shift on ${shiftRecord.date}`,
            newState: {
              shiftId: updatedCallout.shiftId,
              assignmentSource: "callout_replacement",
            },
          });
        } catch {
          // UNIQUE constraint: replacement already assigned to this shift.
          // Skip the duplicate insert — callout_filled is still written below.
        }

        // The week's overtime flags follow the cost rule: the replacement's week
        // gained this shift, the called-out nurse's later shifts may stop being
        // overtime.
        reflagOvertimeForStaffWeek(
          shiftRecord.scheduleId,
          body.replacementStaffId,
          shiftRecord.date,
        );
        reflagOvertimeForStaffWeek(
          shiftRecord.scheduleId,
          updatedCallout.staffId,
          shiftRecord.date,
        );
      }
    }

    // Holiday credit moves from the called-out nurse to the replacement.
    syncHolidayRowsForShifts([updatedCallout.shiftId]);

    const sourceLabel = body.replacementSource ?? "unknown";
    logAuditEvent({
      entityType: "callout",
      entityId: id,
      action: "callout_filled",
      description: `Callout filled — ${replacementName} assigned via ${sourceLabel}`,
      newState: updatedCallout as unknown as Record<string, unknown>,
    });

    return updatedCallout;
  });

  if (!updated) {
    return NextResponse.json({ error: "Callout not found" }, { status: 404 });
  }

  return NextResponse.json(updated);
}
