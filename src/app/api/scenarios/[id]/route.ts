import { db } from "@/db";
import { generationBlock } from "@/lib/schedules/generation-status";
import {
  scenario,
  assignment,
  exceptionLog,
  staff,
  schedule,
  shift,
  shiftDefinition,
} from "@/db/schema";
import { eq, inArray } from "drizzle-orm";
import { NextResponse } from "next/server";
import { logAuditEvent } from "@/lib/audit/logger";
import { syncScheduleHolidayRows } from "@/lib/holidays/holiday-tracking";
import { canBeCharge } from "@/lib/staffing/qualifications";
import {
  loadOutsideAssignments,
  outsideAssignmentDrafts,
} from "@/lib/staffing/outside-assignments";
import { recomputeOvertimeFlags } from "@/lib/engine/scheduler/local-search";
import { evaluateSchedule } from "@/lib/engine/rule-engine";
import type { AssignmentDraft } from "@/lib/engine/scheduler/types";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const s = db.select().from(scenario).where(eq(scenario.id, id)).get();

  if (!s) {
    return NextResponse.json({ error: "Scenario not found" }, { status: 404 });
  }

  return NextResponse.json(s);
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const body = await request.json();

  // ── Apply scenario: replace schedule assignments with this snapshot ────────
  if (body.action === "apply") {
    const s = db.select().from(scenario).where(eq(scenario.id, id)).get();
    if (!s) {
      return NextResponse.json(
        { error: "Scenario not found" },
        { status: 404 },
      );
    }
    if (!s.assignmentSnapshot || s.assignmentSnapshot.length === 0) {
      return NextResponse.json(
        {
          error:
            "Scenario has no assignment snapshot — regenerate the schedule to fix this",
        },
        { status: 400 },
      );
    }

    const scheduleId = s.scheduleId;
    // Applying replaces the schedule's assignments; not while it is being generated.
    const blocked = generationBlock(scheduleId);
    if (blocked) return blocked;
    const prevCount = db
      .select()
      .from(assignment)
      .where(eq(assignment.scheduleId, scheduleId))
      .all().length;

    const allScenarios = db
      .select()
      .from(scenario)
      .where(eq(scenario.scheduleId, scheduleId))
      .all();

    // The charge flag is only kept for someone who can be charge now: a
    // qualification may have changed since the scenario was saved.
    const snapshotStaffIds = [
      ...new Set(s.assignmentSnapshot.map((snap) => snap.staffId)),
    ];
    const staffById = new Map(
      db
        .select({
          id: staff.id,
          role: staff.role,
          icuCompetencyLevel: staff.icuCompetencyLevel,
          isChargeNurseQualified: staff.isChargeNurseQualified,
        })
        .from(staff)
        .where(inArray(staff.id, snapshotStaffIds))
        .all()
        .map((row) => [row.id, row]),
    );

    // The overtime flags in a stored snapshot are as of when it was made. Other
    // units' schedules may have changed since, so the flags are recomputed now,
    // from the CURRENT outside assignments, the way the generator does.
    const overtimeBySnapshotRow = new Map<number, boolean>();
    const targetSchedule = db
      .select()
      .from(schedule)
      .where(eq(schedule.id, scheduleId))
      .get();
    if (targetSchedule) {
      const shiftIds = [...new Set(s.assignmentSnapshot.map((x) => x.shiftId))];
      const shiftById = new Map(
        db
          .select({
            id: shift.id,
            date: shift.date,
            shiftType: shiftDefinition.shiftType,
            startTime: shiftDefinition.startTime,
            endTime: shiftDefinition.endTime,
            durationHours: shiftDefinition.durationHours,
            unit: shiftDefinition.unit,
          })
          .from(shift)
          .innerJoin(
            shiftDefinition,
            eq(shift.shiftDefinitionId, shiftDefinition.id),
          )
          .where(inArray(shift.id, shiftIds))
          .all()
          .map((row) => [row.id, row]),
      );
      const drafts: (AssignmentDraft & { row: number })[] = [];
      s.assignmentSnapshot.forEach((snap, row) => {
        const sh = shiftById.get(snap.shiftId);
        if (!sh) return;
        drafts.push({
          row,
          shiftId: snap.shiftId,
          staffId: snap.staffId,
          date: sh.date,
          shiftType: sh.shiftType,
          startTime: sh.startTime,
          endTime: sh.endTime,
          durationHours: sh.durationHours,
          unit: sh.unit,
          isChargeNurse: snap.isChargeNurse,
          isOvertime: snap.isOvertime,
          isFloat: false,
          floatFromUnit: null,
        });
      });
      recomputeOvertimeFlags(
        drafts,
        outsideAssignmentDrafts(
          loadOutsideAssignments(targetSchedule, snapshotStaffIds),
        ),
      );
      for (const d of drafts) overtimeBySnapshotRow.set(d.row, d.isOvertime);
    }

    try {
      db.transaction((tx) => {
        // Delete current assignments
        tx.delete(assignment)
          .where(eq(assignment.scheduleId, scheduleId))
          .run();

        // Insert snapshot assignments
        for (const [row, snap] of s.assignmentSnapshot!.entries()) {
          tx.insert(assignment)
            .values({
              shiftId: snap.shiftId,
              staffId: snap.staffId,
              scheduleId,
              status: "assigned",
              isChargeNurse:
                snap.isChargeNurse && canBeCharge(staffById.get(snap.staffId)),
              isOvertime: overtimeBySnapshotRow.get(row) ?? snap.isOvertime,
              assignmentSource: "scenario_applied",
            })
            .run();
        }

        // Rewrite the annual holiday ledger to match the draft just applied —
        // otherwise Holiday Fairness (Annual) keeps crediting whoever held each
        // holiday in the previously chosen draft.
        syncScheduleHolidayRows(scheduleId);

        // Mark this scenario as selected, others as rejected
        for (const other of allScenarios) {
          tx.update(scenario)
            .set({ status: other.id === id ? "selected" : "rejected" })
            .where(eq(scenario.id, other.id))
            .run();
        }
      });
    } catch (err) {
      return NextResponse.json(
        { error: `Failed to apply scenario: ${String(err)}` },
        { status: 500 },
      );
    }

    // Audit entry (outside transaction — non-critical)
    db.insert(exceptionLog)
      .values({
        entityType: "scenario",
        entityId: id,
        action: "scenario_applied",
        description: `Scenario "${s.name}" applied to schedule: replaced ${prevCount} assignments with ${s.assignmentSnapshot.length}`,
        previousState: { assignmentCount: prevCount },
        newState: {
          assignmentCount: s.assignmentSnapshot.length,
          scenarioName: s.name,
        },
        performedBy: "nurse_manager",
      })
      .run();

    // Other units may have changed since this variant was generated: say how
    // many compliance issues the schedule has now, so the manager finds out.
    // The apply is committed by now: a checker error must not turn it into an
    // error answer, so it is reported as "could not be re-checked" (null).
    let complianceIssues: number | null;
    try {
      complianceIssues = evaluateSchedule(scheduleId).hardViolations.length;
    } catch (err) {
      console.error("[apply scenario] re-check failed", err);
      complianceIssues = null;
    }

    return NextResponse.json({
      success: true,
      assignmentsApplied: s.assignmentSnapshot.length,
      complianceIssues,
    });
  }

  // ── Status update (select / reject) ────────────────────────────────────────
  const updated = db
    .update(scenario)
    .set({ status: body.status })
    .where(eq(scenario.id, id))
    .returning()
    .get();

  if (updated) {
    logAuditEvent({
      entityType: "scenario",
      entityId: id,
      action:
        body.status === "selected" ? "scenario_selected" : "scenario_rejected",
      description: `Scenario "${updated.name}" ${body.status}`,
    });
  }

  return NextResponse.json(updated);
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  db.delete(scenario).where(eq(scenario.id, id)).run();
  return NextResponse.json({ success: true });
}
