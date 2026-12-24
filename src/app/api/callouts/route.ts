import { db } from "@/db";
import { generationBlock } from "@/lib/schedules/generation-status";
import {
  callout,
  assignment,
  schedule,
  staff,
  shift,
  shiftDefinition,
} from "@/db/schema";
import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { syncHolidayRowsForShifts } from "@/lib/holidays/holiday-tracking";
import { alias } from "drizzle-orm/sqlite-core";
import { logAuditEvent } from "@/lib/audit/logger";
import { getEscalationOptions } from "@/lib/callout/escalation";
import { isWorkingStatus } from "@/lib/staffing/load";
import { shiftHasEnded } from "@/lib/date/hospital-time";
import { actionablePlaces } from "@/lib/coverage/actionable-place";
import { calloutPlace } from "@/lib/schedules/place-now";
import { reflagOvertimeForWeeks } from "@/lib/staffing/overtime-flag";

const replacementStaffAlias = alias(staff, "replacement_staff");

/**
 * Every callout. `counted`: its schedule is the real one for the date and not
 * archived, so it is in the open count here, on the dashboard and in the menu.
 * `canRecord`: not counted, but who covered it can be recorded (actionable-place.ts).
 * `coveredBy`: who holds the place now; `lapsed`: it was filled and is empty again.
 */
export async function GET() {
  const { counts, canRecord } = actionablePlaces();
  const callouts = db
    .select({
      row: callout,
      id: callout.id,
      assignmentId: callout.assignmentId,
      staffId: callout.staffId,
      shiftId: callout.shiftId,
      reason: callout.reason,
      reasonDetail: callout.reasonDetail,
      calledOutAt: callout.calledOutAt,
      replacementStaffId: callout.replacementStaffId,
      replacementSource: callout.replacementSource,
      status: callout.status,
      resolvedAt: callout.resolvedAt,
      resolvedBy: callout.resolvedBy,
      escalationStepsTaken: callout.escalationStepsTaken,
      staffFirstName: staff.firstName,
      staffLastName: staff.lastName,
      replacementFirstName: replacementStaffAlias.firstName,
      replacementLastName: replacementStaffAlias.lastName,
      shiftDate: shift.date,
      shiftName: shiftDefinition.name,
      scheduleId: shift.scheduleId,
      startTime: shiftDefinition.startTime,
      durationHours: shiftDefinition.durationHours,
      scheduleStatus: schedule.status,
    })
    .from(callout)
    .innerJoin(staff, eq(callout.staffId, staff.id))
    .leftJoin(
      replacementStaffAlias,
      eq(callout.replacementStaffId, replacementStaffAlias.id),
    )
    .innerJoin(shift, eq(callout.shiftId, shift.id))
    .innerJoin(shiftDefinition, eq(shift.shiftDefinitionId, shiftDefinition.id))
    .innerJoin(schedule, eq(shift.scheduleId, schedule.id))
    .orderBy(callout.createdAt)
    .all()
    .map(({ row, ...c }) => {
      const isOver = shiftHasEnded({ ...c, date: c.shiftDate });
      return {
        ...c,
        ...calloutPlace(row, isOver),
        counted: counts({ ...c, date: c.shiftDate }),
        canRecord: canRecord({ ...c, date: c.shiftDate }),
        shiftOver: isOver,
        scheduleArchived: c.scheduleStatus === "archived",
      };
    });

  return NextResponse.json(callouts);
}

export async function POST(request: Request) {
  const body = await request.json();

  // Nurses cannot write callouts at all (founder direction 2026-08-15): every
  // nurse-initiated absence is a TIME-OFF REQUEST that must pass the manager's
  // Leave queue — nothing a nurse submits may flip an assignment to called_out
  // without approval. Logging a callout is a manager action (e.g. recording a
  // phone call-in). The nurse portal now submits to /api/staff-leave instead.
  const role = request.headers.get("x-user-role");
  if (role === "nurse") {
    return NextResponse.json(
      {
        error:
          "Callouts are logged by your manager. Submit a time-off request from your schedule instead — your manager approves it and coverage is arranged.",
      },
      { status: 403 },
    );
  }

  // Calling someone out changes the schedule; not while it is being generated.
  const calledOut = db
    .select({ scheduleId: assignment.scheduleId })
    .from(assignment)
    .where(eq(assignment.id, body.assignmentId))
    .get();
  const blocked = generationBlock(calledOut?.scheduleId);
  if (blocked) return blocked;

  // One synchronous transaction: read the assignment again, refuse a shift that
  // is no longer hers to call out of, then write the callout and everything that
  // follows from it. The nurse and the shift come from the assignment itself.
  let result:
    | { refused: { status: number; error: string } }
    | { logged: typeof callout.$inferSelect; chargeNurseRequired: boolean };
  try {
    result = db.transaction(() => {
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
        .where(eq(assignment.id, body.assignmentId ?? ""))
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
        .where(
          and(eq(callout.assignmentId, held.id), eq(callout.status, "open")),
        )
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
      // She no longer works the shift: a holiday credit on it goes, and her
      // other shifts that week may stop being overtime.
      syncHolidayRowsForShifts([held.shiftId]);
      reflagOvertimeForWeeks([held.staffId], [held.date]);

      const logged = db
        .insert(callout)
        .values({
          assignmentId: held.id,
          staffId: held.staffId,
          shiftId: held.shiftId,
          reason: body.reason,
          reasonDetail: body.reasonDetail || null,
          status: "open",
        })
        .returning()
        .get();
      const detail = body.reasonDetail ? ` — Detail: ${body.reasonDetail}` : "";
      logAuditEvent({
        entityType: "callout",
        entityId: logged.id,
        action: "callout_logged",
        description: `Callout logged for ${name} (${body.reason})${detail}`,
        // What she goes back to if it was logged by mistake.
        previousState: { assignmentStatus: held.status },
        newState: logged as unknown as Record<string, unknown>,
      });
      return { logged, chargeNurseRequired: held.isChargeNurse };
    });
  } catch (err) {
    console.error("[callout log] failed", err);
    return NextResponse.json(
      { error: "The callout could not be saved. Nothing was changed." },
      { status: 500 },
    );
  }
  if ("refused" in result)
    return NextResponse.json(
      { error: result.refused.error },
      { status: result.refused.status },
    );
  const { logged: newCallout, chargeNurseRequired } = result;

  // Get escalation options (competency-ranked; the page shows the first ones).
  // This route is on the nurse allow-list (the handler refuses nurses above),
  // so the answer never carries what each candidate would cost: the manager's
  // page reads that from GET /api/callouts/[id].
  const options = getEscalationOptions(newCallout.shiftId, newCallout.staffId, {
    all: true,
  }).map((c) => {
    const withoutCost: Partial<typeof c> = { ...c };
    delete withoutCost.estimatedCost;
    delete withoutCost.overtimeHours;
    return withoutCost;
  });

  return NextResponse.json(
    { callout: newCallout, escalationOptions: options, chargeNurseRequired },
    { status: 201 },
  );
}
