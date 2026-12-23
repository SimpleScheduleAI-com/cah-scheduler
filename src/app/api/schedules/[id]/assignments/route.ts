import { db } from "@/db";
import { generationBlock } from "@/lib/schedules/generation-status";
import {
  assignment,
  schedule,
  shift,
  shiftDefinition,
  staff,
  unit as unitTable,
} from "@/db/schema";
import { eq, and } from "drizzle-orm";
import { NextResponse } from "next/server";
import { syncHolidayRowsForShifts } from "@/lib/holidays/holiday-tracking";
import { logAuditEvent } from "@/lib/audit/logger";
import { describeStaffing } from "@/lib/audit/staffing-context";
import { reflagOvertimeForWeeks } from "@/lib/staffing/overtime-flag";
import { canBeCharge } from "@/lib/staffing/qualifications";
import {
  canWorkInUnit,
  notTrainedReason,
  resolveQualificationUnits,
} from "@/lib/staffing/unit-qualification";
import { notification } from "@/db/schema";
import {
  insertNotification,
  composeAssignmentAmended,
} from "@/lib/notifications/notify";

import {
  closeHerOpenShifts,
  heldRecord,
  openRequestNote,
  takeOffShift,
} from "@/lib/schedules/hand-change";
import { notifyOpenShiftDecided } from "@/lib/notifications/open-shift-outcome";
import { addRefusal } from "@/lib/schedules/add-window";
import { putOnShift } from "@/lib/schedules/replaced-record";
import type { VoidedSwap } from "@/lib/swap/swap-request-state";
import { tellVoidedSwaps } from "@/lib/swap/voided-swap-notices";

/**
 * Post-publish amendments. A published schedule is the version of record
 * nurses have seen, and once seen "unpublishing" has no real-world meaning —
 * a one-person change is an amendment, not a new schedule. Amendments are
 * allowed, but must carry a reason, are logged against the SCHEDULE as
 * `post_publish_amendment` (so the schedule's history reads as "what changed
 * after publish"), and notify only the affected nurse. Wholesale rework still
 * goes through unpublish (see PUT /api/schedules/[id]).
 */
function amendmentReason(raw: unknown): string | null {
  const r = typeof raw === "string" ? raw.trim() : "";
  return r.length > 0 ? r : null;
}

const AMENDMENT_REASON_REQUIRED =
  "This schedule is published. Give a reason for the change — it is recorded in the audit trail and shown to the affected nurse.";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: scheduleId } = await params;
  // A schedule being generated is cleared and rewritten: an edit now would be lost.
  const blocked = generationBlock(scheduleId);
  if (blocked) return blocked;
  const body = await request.json();

  // Changes to a published schedule are amendments: allowed, but only with a
  // reason (audit trail + the affected nurse's notification).
  const scheduleRecord = db
    .select()
    .from(schedule)
    .where(eq(schedule.id, scheduleId))
    .get();
  const isPublished = scheduleRecord?.status === "published";
  const reason = amendmentReason(body.reason);
  if (isPublished && !reason) {
    return NextResponse.json(
      { error: AMENDMENT_REASON_REQUIRED },
      { status: 400 },
    );
  }

  // Look up the shift up front — needed to compute isOvertime and for holiday tracking below
  const shiftRecord = db
    .select()
    .from(shift)
    .where(eq(shift.id, body.shiftId))
    .get();

  // isOvertime is set by the re-flag after the insert: the nurse's whole week in
  // every schedule follows the cost rule (see reflagOvertimeForWeeks). The
  // client never sends a reliable value (it doesn't track weekly state).
  // durationHours lives on shiftDefinition, so the lookup goes through that table.
  let shiftDef:
    | { durationHours: number; name: string; shiftType: string; unit: string }
    | undefined;
  if (shiftRecord) {
    shiftDef = db
      .select({
        durationHours: shiftDefinition.durationHours,
        name: shiftDefinition.name,
        shiftType: shiftDefinition.shiftType,
        unit: shiftDefinition.unit,
      })
      .from(shiftDefinition)
      .where(eq(shiftDefinition.id, shiftRecord.shiftDefinitionId))
      .get();
  }

  // The person being assigned. The charge flag is only stored for someone who
  // can be charge (RN, charge-qualified, Level 4+); anyone else is assigned as
  // ordinary staff and the shift's existing charge is left alone.
  const staffRecord = db
    .select({
      firstName: staff.firstName,
      lastName: staff.lastName,
      role: staff.role,
      icuCompetencyLevel: staff.icuCompetencyLevel,
      isChargeNurseQualified: staff.isChargeNurseQualified,
      employmentType: staff.employmentType,
      homeUnit: staff.homeUnit,
      crossTrainedUnits: staff.crossTrainedUnits,
    })
    .from(staff)
    .where(eq(staff.id, body.staffId))
    .get();

  // A nurse works only in her home unit or one she is cross-trained for
  // (agency staff are exempt), the same gate the generator applies. Refused
  // before anything is written.
  if (staffRecord && shiftDef) {
    const unitNames = db
      .select({ name: unitTable.name })
      .from(unitTable)
      .all()
      .map((u) => u.name);
    const units = resolveQualificationUnits(staffRecord, unitNames);
    if (
      !canWorkInUnit(
        { employmentType: staffRecord.employmentType, ...units },
        shiftDef.unit,
      )
    ) {
      return NextResponse.json(
        { error: notTrainedReason(shiftDef.unit) },
        { status: 400 },
      );
    }
  }
  const storeCharge = !!body.isChargeNurse && canBeCharge(staffRecord);

  const added = db.transaction(() => {
    const held = heldRecord(body.shiftId, body.staffId);
    if (held && "refused" in held) return held;
    // The rules the window blocks a nurse for, her shifts in other units' real
    // schedules counted: asked again here, in the same transaction (1.34.2).
    const against = addRefusal(scheduleId, body.shiftId, body.staffId);
    if (against) return { against };

    // When assigning a new charge nurse, demote any existing charge assignments
    // on the same shift. A shift should have at most one charge nurse; the new
    // assignment supersedes any previous (possibly invalid) charge designation.
    if (storeCharge) {
      db.update(assignment)
        .set({ isChargeNurse: false })
        .where(
          and(
            eq(assignment.shiftId, body.shiftId),
            eq(assignment.isChargeNurse, true),
          ),
        )
        .run();
    }

    const values = {
      shiftId: body.shiftId,
      staffId: body.staffId,
      scheduleId,
      status: "assigned" as const,
      isChargeNurse: storeCharge,
      isOvertime: false,
      assignmentSource: body.assignmentSource ?? "manual",
      safeHarborInvoked: body.safeHarborInvoked ?? false,
      safeHarborFormId: body.safeHarborFormId || null,
      isFloat: body.isFloat ?? false,
      floatFromUnit: body.floatFromUnit || null,
      agencyReason: body.agencyReason || null,
      notes: body.notes || null,
    };
    // Removed by hand before: her record is still there, and works again.
    const row = held
      ? db
          .update(assignment)
          .set({ ...values, updatedAt: new Date().toISOString() })
          .where(eq(assignment.id, held.reuse))
          .returning()
          .get()
      : putOnShift(values);
    // The nurse's week gained a shift: re-flag it from the cost rule.
    if (shiftRecord) reflagOvertimeForWeeks([body.staffId], [shiftRecord.date]);
    const closed = closeHerOpenShifts(body.shiftId, body.staffId);
    return { row, putBack: held !== null, closed };
  });
  if ("refused" in added)
    return NextResponse.json({ error: added.refused }, { status: 409 });
  if ("against" in added)
    return NextResponse.json({ error: added.against }, { status: 422 });
  const newAssignment = added.row;
  for (const o of added.closed) notifyOpenShiftDecided(o, "cancelled", null);

  const staffName = staffRecord
    ? `${staffRecord.firstName} ${staffRecord.lastName}`
    : body.staffId;
  const shiftLabel = shiftRecord
    ? `${shiftDef?.name ?? shiftDef?.shiftType ?? "shift"} on ${shiftRecord.date}`
    : body.shiftId;

  logAuditEvent({
    entityType: "assignment",
    entityId: newAssignment.id,
    action: "manual_assignment",
    description: `${added.putBack ? `Added ${staffName} back to` : `Assigned ${staffName} to`} ${shiftLabel}${storeCharge ? " (charge nurse)" : ""}`,
    previousState: added.putBack ? { status: "cancelled" } : undefined,
    newState: newAssignment as unknown as Record<string, unknown>,
  });

  if (isPublished && reason && scheduleRecord) {
    logAuditEvent({
      entityType: "schedule",
      entityId: scheduleId,
      action: "post_publish_amendment",
      description: `Amended published schedule "${scheduleRecord.name}": added ${staffName} to ${shiftLabel}${storeCharge ? " (charge nurse)" : ""} — ${reason}`,
      justification: reason,
      newState: {
        change: "added",
        assignmentId: newAssignment.id,
        staffId: body.staffId,
        shiftId: body.shiftId,
        shiftDate: shiftRecord?.date ?? null,
      },
    });
    try {
      insertNotification(
        db,
        notification,
        composeAssignmentAmended({
          staffId: body.staffId,
          change: "added",
          date: shiftRecord?.date ?? "",
          shiftLabel: shiftDef?.name ?? shiftDef?.shiftType ?? "Shift",
          unit: scheduleRecord.unit,
          reason,
        }),
      );
    } catch (err) {
      console.error("[notify] assignment_amended (added) failed", err);
    }
  }

  // Track holiday assignment for annual fairness — shiftRecord already fetched above
  // Annual holiday credit (Christmas Eve + Day count once per nurse/year).
  db.transaction(() => syncHolidayRowsForShifts([body.shiftId]));

  return NextResponse.json(
    { ...newAssignment, note: openRequestNote(body.shiftId) },
    { status: 201 },
  );
}

export async function DELETE(request: Request) {
  const { searchParams } = new URL(request.url);
  const assignmentId = searchParams.get("assignmentId");

  if (!assignmentId) {
    return NextResponse.json(
      { error: "assignmentId required" },
      { status: 400 },
    );
  }

  const existing = db
    .select()
    .from(assignment)
    .where(eq(assignment.id, assignmentId))
    .get();

  const blocked = generationBlock(existing?.scheduleId);
  if (blocked) return blocked;

  // Same amendment rule as POST: removals from a published schedule need a
  // reason (?reason=...), are logged, and notify the removed nurse.
  const owningSchedule = existing
    ? db
        .select()
        .from(schedule)
        .where(eq(schedule.id, existing.scheduleId))
        .get()
    : undefined;
  const isPublished = owningSchedule?.status === "published";
  const reason = amendmentReason(searchParams.get("reason"));
  if (isPublished && !reason) {
    return NextResponse.json(
      { error: AMENDMENT_REASON_REQUIRED },
      { status: 400 },
    );
  }

  // Take her off, then rebuild holiday credit from what is left. Recomputing
  // (not deleting the nurse's row by name) keeps the credit when she still works
  // the other half of a grouped holiday (Christmas Eve vs Day).
  let removed: { kept: boolean; voided: VoidedSwap[] } | undefined;
  if (existing) {
    let result: ReturnType<typeof takeOffShift>;
    try {
      result = db.transaction(() => {
        const taken = takeOffShift(existing);
        if ("refused" in taken) return taken;
        syncHolidayRowsForShifts([existing.shiftId]);
        // Her later shifts that week may stop being overtime: re-flag her week
        // from the cost rule.
        const removedShift = db
          .select({ date: shift.date })
          .from(shift)
          .where(eq(shift.id, existing.shiftId))
          .get();
        if (removedShift)
          reflagOvertimeForWeeks([existing.staffId], [removedShift.date]);
        return taken;
      });
    } catch (err) {
      console.error("[assignment remove] failed", err);
      return NextResponse.json(
        {
          error:
            "The nurse could not be removed. Nothing was changed. Please try again.",
        },
        { status: 500 },
      );
    }
    if ("refused" in result)
      return NextResponse.json({ error: result.refused }, { status: 409 });
    removed = result;
  }

  if (existing) {
    const delStaff = db
      .select({ firstName: staff.firstName, lastName: staff.lastName })
      .from(staff)
      .where(eq(staff.id, existing.staffId))
      .get();
    const delStaffName = delStaff
      ? `${delStaff.firstName} ${delStaff.lastName}`
      : existing.staffId;
    const delShiftRecord = db
      .select()
      .from(shift)
      .where(eq(shift.id, existing.shiftId))
      .get();
    const delShiftDef = delShiftRecord
      ? db
          .select({
            name: shiftDefinition.name,
            shiftType: shiftDefinition.shiftType,
          })
          .from(shiftDefinition)
          .where(eq(shiftDefinition.id, delShiftRecord.shiftDefinitionId))
          .get()
      : null;
    const delShiftLabel = delShiftRecord
      ? `${delShiftDef?.name ?? delShiftDef?.shiftType ?? "shift"} on ${delShiftRecord.date}`
      : existing.shiftId;

    // Staffing position AFTER removal, so the trail shows whether this took the
    // shift back to requirement (e.g. a low-census release) or left it short.
    const postRemovalStaffing = describeStaffing(existing.shiftId);

    logAuditEvent({
      entityType: "assignment",
      entityId: assignmentId,
      action: "deleted",
      description: `Removed ${delStaffName} from ${delShiftLabel}${postRemovalStaffing}`,
      previousState: existing as unknown as Record<string, unknown>,
      newState: removed?.kept ? { status: "cancelled" } : undefined,
    });
    tellVoidedSwaps(
      removed?.voided ?? [],
      "one of its shifts was removed from the schedule",
    );

    if (isPublished && reason && owningSchedule) {
      logAuditEvent({
        entityType: "schedule",
        entityId: owningSchedule.id,
        action: "post_publish_amendment",
        description: `Amended published schedule "${owningSchedule.name}": removed ${delStaffName} from ${delShiftLabel} — ${reason}${postRemovalStaffing}`,
        justification: reason,
        previousState: {
          change: "removed",
          assignmentId,
          staffId: existing.staffId,
          shiftId: existing.shiftId,
          shiftDate: delShiftRecord?.date ?? null,
        },
      });
      try {
        insertNotification(
          db,
          notification,
          composeAssignmentAmended({
            staffId: existing.staffId,
            change: "removed",
            date: delShiftRecord?.date ?? "",
            shiftLabel: delShiftDef?.name ?? delShiftDef?.shiftType ?? "Shift",
            unit: owningSchedule.unit,
            reason,
          }),
        );
      } catch (err) {
        console.error("[notify] assignment_amended (removed) failed", err);
      }
    }
  }

  return NextResponse.json({ success: true });
}
