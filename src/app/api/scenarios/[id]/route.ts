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
  unit,
} from "@/db/schema";
import { eq, inArray } from "drizzle-orm";
import { NextResponse } from "next/server";
import { logAuditEvent } from "@/lib/audit/logger";
import { syncScheduleHolidayRows } from "@/lib/holidays/holiday-tracking";
import { canBeCharge } from "@/lib/staffing/qualifications";
import {
  floatMark,
  resolveQualificationUnits,
} from "@/lib/staffing/unit-qualification";
import {
  loadOutsideAssignments,
  outsideAssignmentDrafts,
} from "@/lib/staffing/outside-assignments";
import { recomputeOvertimeFlags } from "@/lib/engine/scheduler/local-search";
import { evaluateSchedule } from "@/lib/engine/rule-engine";
import type { AssignmentDraft } from "@/lib/engine/scheduler/types";
import { approvedLeaveCheck } from "@/lib/leave/approved-leave";
import {
  replaceAssignments,
  tellClosedRequests,
  type ClosedRequests,
} from "@/lib/schedules/replace-assignments";
import { OPTION_APPLIED, applyRefusal } from "@/lib/schedules/replace-reasons";
import { isWorkingStatus } from "@/lib/staffing/working-status";
import {
  applyReasonRefusal,
  leftOpenForLeaveSentence,
} from "@/lib/scenarios/variants";
import {
  contractCutLine,
  contractCutsHeading,
  extraHoursNote,
  noteText,
  sortedContractCuts,
} from "@/lib/scenarios/variant-wording";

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
            "This option was stored without its shifts. Generate the schedule again.",
        },
        { status: 400 },
      );
    }

    // A Cost option that gives nurses below contract fewer hours than
    // Fairness Optimized (1.28.0, stored with its figures) applies only with
    // a recorded reason; any other option, and one stored before, needs none.
    const cuts = s.fairnessFigures?.contractCuts ?? [];
    const refusal = applyReasonRefusal(cuts, body.reason);
    if (refusal) return NextResponse.json({ error: refusal }, { status: 400 });
    const applyReason =
      cuts.length > 0 && typeof body.reason === "string"
        ? body.reason.trim()
        : null;
    // The nurses a Cost option gives more hours past contract (1.41.0) are
    // named in the change log too; they need no reason.
    const extra = s.fairnessFigures?.extraHours?.nurses ?? [];
    const namedIds = [...cuts, ...extra].map((n) => n.staffId);
    const cutNames = new Map(
      namedIds.length > 0
        ? db
            .select({
              id: staff.id,
              firstName: staff.firstName,
              lastName: staff.lastName,
            })
            .from(staff)
            .where(inArray(staff.id, namedIds))
            .all()
            .map((p) => [p.id, `${p.firstName} ${p.lastName}`])
        : [],
    );
    const cutsListed = sortedContractCuts(cuts, Object.fromEntries(cutNames));
    const extraNote = extraHoursNote(
      s.fairnessFigures,
      Object.fromEntries(cutNames),
    );

    const scheduleId = s.scheduleId;
    const target = db
      .select({ status: schedule.status })
      .from(schedule)
      .where(eq(schedule.id, scheduleId))
      .get();
    const notADraft = target && applyRefusal(target.status);
    if (notADraft)
      return NextResponse.json({ error: notADraft }, { status: 409 });
    // Applying replaces the schedule's assignments; not while it is being generated.
    const blocked = generationBlock(scheduleId);
    if (blocked) return blocked;
    const before = db
      .select({
        status: assignment.status,
        shiftId: assignment.shiftId,
        staffId: assignment.staffId,
      })
      .from(assignment)
      .where(eq(assignment.scheduleId, scheduleId))
      .all()
      .filter((a) => isWorkingStatus(a.status));
    const prevCount = before.length;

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
          homeUnit: staff.homeUnit,
          crossTrainedUnits: staff.crossTrainedUnits,
        })
        .from(staff)
        .where(inArray(staff.id, snapshotStaffIds))
        .all()
        .map((row) => [row.id, row]),
    );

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
        .where(
          inArray(shift.id, [
            ...new Set(s.assignmentSnapshot.map((x) => x.shiftId)),
          ]),
        )
        .all()
        .map((row) => [row.id, row]),
    );

    // An option stores who works which shift, not who is outside the home unit:
    // worked out here as the generator does (1.41.4; the mark was lost before).
    const unitNames = db
      .select({ name: unit.name })
      .from(unit)
      .all()
      .map((u) => u.name);
    const awayFromHome = (snap: { staffId: string; shiftId: string }) => {
      const nurse = staffById.get(snap.staffId);
      return floatMark(
        nurse && resolveQualificationUnits(nurse, unitNames).homeUnit,
        shiftById.get(snap.shiftId)?.unit ?? "",
      );
    };

    // Leave approved since the option was made: she is not put back on her leave
    // days. Those places stay open and the answer says how many. Nothing is
    // awaited from here to the write, so no leave can be approved in between.
    const onLeave = approvedLeaveCheck(snapshotStaffIds);
    const placed = s.assignmentSnapshot.filter((snap) => {
      const date = shiftById.get(snap.shiftId)?.date;
      return !date || !onLeave(snap.staffId, date);
    });
    const leftOpenForLeave = s.assignmentSnapshot.length - placed.length;
    const leftOpenReason = leftOpenForLeaveSentence(leftOpenForLeave);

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
      const drafts: (AssignmentDraft & { row: number })[] = [];
      placed.forEach((snap, row) => {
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
          ...awayFromHome(snap),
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

    // A nurse or a shift deleted since the option was made cannot be placed.
    if (
      placed.some((x) => !staffById.has(x.staffId) || !shiftById.has(x.shiftId))
    ) {
      return NextResponse.json(
        {
          error:
            "This option names a nurse or a shift that no longer exists. Generate the schedule again.",
        },
        { status: 409 },
      );
    }

    let closed: ClosedRequests;
    try {
      closed = db.transaction((tx) => {
        // The snapshot's assignments take the place of the current ones; what
        // swap requests, callouts and open shifts name stays as history.
        const closed = replaceAssignments(
          scheduleId,
          placed.map((snap, row) => ({
            shiftId: snap.shiftId,
            staffId: snap.staffId,
            status: "assigned" as const,
            isChargeNurse:
              snap.isChargeNurse && canBeCharge(staffById.get(snap.staffId)),
            isOvertime: overtimeBySnapshotRow.get(row) ?? snap.isOvertime,
            ...awayFromHome(snap),
            assignmentSource: "scenario_applied" as const,
          })),
          OPTION_APPLIED,
        );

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
        return closed;
      });
    } catch (err) {
      console.error("[apply scenario] failed", err);
      return NextResponse.json(
        {
          error:
            "The option could not be applied. Nothing was changed. Please try again.",
        },
        { status: 500 },
      );
    }
    tellClosedRequests(closed);

    // Counted as the card counts "Changes 98 of 252 assignments".
    const heldBefore = new Set(before.map((a) => `${a.shiftId} ${a.staffId}`));
    const changed = placed.filter(
      (a) => !heldBefore.has(`${a.shiftId} ${a.staffId}`),
    ).length;

    // Audit entry (outside transaction — non-critical)
    db.insert(exceptionLog)
      .values({
        entityType: "scenario",
        entityId: id,
        action: "scenario_applied",
        description:
          `Option "${s.name}" applied to the schedule: ${changed} of ${placed.length} assignments changed` +
          (placed.length === prevCount
            ? ""
            : `; the schedule had ${prevCount} before`) +
          (leftOpenReason ? `. ${leftOpenReason.replace(/\.$/, "")}` : "") +
          (extraNote ? `. ${noteText(extraNote)}` : "") +
          // With contract cuts (1.28.0): who, in the card's words, and why.
          (applyReason
            ? `. ${contractCutsHeading(cuts)} ${cutsListed
                .map((c) => contractCutLine(c, Object.fromEntries(cutNames)))
                .join("; ")}. Reason: ${applyReason}`
            : ""),
        justification: applyReason ?? undefined,
        previousState: { assignmentCount: prevCount },
        newState: {
          assignmentCount: placed.length,
          ...(leftOpenForLeave > 0 ? { leftOpenForLeave } : {}),
          scenarioName: s.name,
          ...(extra.length > 0
            ? {
                extraHours: extra.map((n) => ({
                  ...n,
                  name: cutNames.get(n.staffId) ?? null,
                })),
              }
            : {}),
          ...(applyReason
            ? {
                contractCuts: cutsListed.map((c) => ({
                  ...c,
                  name: cutNames.get(c.staffId) ?? null,
                })),
                reason: applyReason,
              }
            : {}),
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
      assignmentsApplied: placed.length,
      complianceIssues,
      leftOpenForLeave,
      leftOpenReason,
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
      description: `Option "${updated.name}" ${body.status}`,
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
