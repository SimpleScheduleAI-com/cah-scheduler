import { db } from "@/db";
import { scenario, assignment, exceptionLog, staff } from "@/db/schema";
import { eq, inArray } from "drizzle-orm";
import { NextResponse } from "next/server";
import { logAuditEvent } from "@/lib/audit/logger";
import { syncScheduleHolidayRows } from "@/lib/holidays/holiday-tracking";
import { canBeCharge } from "@/lib/staffing/qualifications";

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

    try {
      db.transaction((tx) => {
        // Delete current assignments
        tx.delete(assignment)
          .where(eq(assignment.scheduleId, scheduleId))
          .run();

        // Insert snapshot assignments
        for (const snap of s.assignmentSnapshot!) {
          tx.insert(assignment)
            .values({
              shiftId: snap.shiftId,
              staffId: snap.staffId,
              scheduleId,
              status: "assigned",
              isChargeNurse:
                snap.isChargeNurse && canBeCharge(staffById.get(snap.staffId)),
              isOvertime: snap.isOvertime,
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

    return NextResponse.json({
      success: true,
      assignmentsApplied: s.assignmentSnapshot.length,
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
