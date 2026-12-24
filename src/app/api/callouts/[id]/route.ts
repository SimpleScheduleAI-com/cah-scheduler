import { db } from "@/db";
import { generationBlock } from "@/lib/schedules/generation-status";
import {
  callout,
  assignment,
  shift,
  shiftDefinition,
  staff,
} from "@/db/schema";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { syncHolidayRowsForShifts } from "@/lib/holidays/holiday-tracking";
import { logAuditEvent } from "@/lib/audit/logger";
import { getEscalationOptions } from "@/lib/callout/escalation";
import {
  isLoggedByMistake,
  withCloseReason,
} from "@/lib/callout/close-callout";
import { OVER_NOTE, undoCallout } from "@/lib/callout/undo-callout";
import type { OpenShiftRow } from "@/lib/coverage/cancel-open-shifts";
import { notifyOpenShiftDecided } from "@/lib/notifications/open-shift-outcome";
import { placeRefusal } from "@/lib/coverage/actionable-place";
import { decidePlace } from "@/lib/coverage/place-check";
import { assignedText } from "@/lib/coverage/fill-text";
import { canBeCharge } from "@/lib/staffing/qualifications";
import { putOnShift } from "@/lib/schedules/replaced-record";
import {
  overtimeHoursInWeek,
  reflagOvertimeForWeeks,
} from "@/lib/staffing/overtime-flag";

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
  const escalationOptions = getEscalationOptions(c.shiftId, c.staffId, {
    all: true,
  });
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

  const replacementId: string | undefined =
    body.replacementStaffId || undefined;
  // Without a replacement a callout can only be closed, with a reason; it is
  // never marked filled with nobody added.
  if (!replacementId && body.status !== "unfilled_approved") {
    return NextResponse.json(
      { error: "Choose who covers the shift." },
      { status: 400 },
    );
  }
  const closeReason =
    typeof body.closeReason === "string" ? body.closeReason.trim() : "";
  if (!replacementId && !closeReason) {
    return NextResponse.json(
      { error: "Say why the callout is closed without a replacement." },
      { status: 400 },
    );
  }

  // Everything below is one synchronous transaction: the callout is read again,
  // the replacement is checked against the rules as they stand now (the list the
  // manager saw may be stale), and only then is anything written. A refusal
  // writes nothing; an error rolls everything back.
  let result:
    | { refused: { status: number; body: { error: string } } }
    | {
        saved: typeof callout.$inferSelect;
        cautions?: string[];
        /** The nurse who is back on her shift, and the postings that closed. */
        undone?: { name: string; closed: OpenShiftRow[] };
      };
  try {
    result = db.transaction(() => {
      const current = db.select().from(callout).where(eq(callout.id, id)).get();
      if (!current)
        return {
          refused: { status: 404, body: { error: "Callout not found" } },
        };
      if (current.status !== "open")
        return {
          refused: { status: 409, body: { error: closedMessage(current) } },
        };
      const resolution = {
        resolvedAt: new Date().toISOString(),
        resolvedBy: body.resolvedBy ?? "nurse_manager",
        escalationStepsTaken: body.escalationStepsTaken,
      };

      if (!replacementId) {
        const undone = isLoggedByMistake(closeReason)
          ? undoCallout(current)
          : undefined;
        if (undone && "status" in undone)
          return {
            refused: { status: undone.status, body: { error: undone.error } },
          };
        const saved = db
          .update(callout)
          .set({
            ...resolution,
            escalationStepsTaken: withCloseReason(
              body.escalationStepsTaken ?? current.escalationStepsTaken,
              closeReason,
            ),
            status: "unfilled_approved",
          })
          .where(eq(callout.id, id))
          .returning()
          .get();
        logAuditEvent({
          entityType: "callout",
          entityId: id,
          action: "updated",
          description: `Callout closed without a replacement: ${closeReason}${undone?.shiftOver ? OVER_NOTE : ""}`,
          justification: closeReason,
          previousState: { status: current.status },
          newState: saved as unknown as Record<string, unknown>,
        });
        return { saved, undone };
      }

      const notReal = placeRefusal(current.shiftId);
      if (notReal)
        return { refused: { status: 409, body: { error: notReal } } };
      const { refusal, cautions } = decidePlace(
        current.shiftId,
        current.staffId,
        replacementId,
      );
      if (refusal) return { refused: { status: 422, body: refusal } };

      const saved = db
        .update(callout)
        .set({
          ...resolution,
          replacementStaffId: replacementId,
          replacementSource: body.replacementSource,
          status: "filled",
        })
        .where(eq(callout.id, id))
        .returning()
        .get();
      fillPlace(saved, replacementId, body.replacementSource);
      return { saved, cautions };
    });
  } catch (err) {
    console.error("[callout fill] failed", err);
    return NextResponse.json(
      { error: "The callout could not be saved. Nothing was changed." },
      { status: 500 },
    );
  }

  if ("refused" in result)
    return NextResponse.json(result.refused.body, {
      status: result.refused.status,
    });
  for (const o of result.undone?.closed ?? [])
    notifyOpenShiftDecided(o, "cancelled", null);
  return NextResponse.json({
    ...result.saved,
    cautions: result.cautions ?? [],
    putBack: result.undone?.name,
  });
}

function staffName(staffId: string): string {
  const s = db
    .select({ firstName: staff.firstName, lastName: staff.lastName })
    .from(staff)
    .where(eq(staff.id, staffId))
    .get();
  return s ? `${s.firstName} ${s.lastName}` : staffId;
}

function closedMessage(c: typeof callout.$inferSelect): string {
  return c.replacementStaffId
    ? `This callout was already filled by ${staffName(c.replacementStaffId)}.`
    : "This callout was already closed.";
}

/**
 * Puts the replacement on the shift and settles what follows from it: holiday
 * credit, the overtime marks of both weeks, the audit rows. The row of the nurse
 * who left stays as it is: "called_out", or "cancelled" when the callout came
 * from her approved leave. Runs inside the fill's transaction, after the rules
 * passed.
 */
function fillPlace(
  filled: typeof callout.$inferSelect,
  replacementId: string,
  source: string | undefined,
): void {
  // The replacement inherits the charge duty, so the shift keeps its charge nurse.
  const original = db
    .select({ isChargeNurse: assignment.isChargeNurse })
    .from(assignment)
    .where(eq(assignment.id, filled.assignmentId))
    .get();
  const target = db
    .select({
      scheduleId: shift.scheduleId,
      date: shift.date,
      unit: shiftDefinition.unit,
    })
    .from(shift)
    .innerJoin(shiftDefinition, eq(shift.shiftDefinitionId, shiftDefinition.id))
    .where(eq(shift.id, filled.shiftId))
    .get()!;
  const replacement = db
    .select()
    .from(staff)
    .where(eq(staff.id, replacementId))
    .get()!;
  const name = staffName(replacementId);
  // A nurse with no home unit (float pool) is not "floated" by this fill.
  const isFloat =
    replacement.homeUnit !== null && replacement.homeUnit !== target.unit;

  const overtimeBefore = overtimeHoursInWeek(
    replacementId,
    target.date,
    target.scheduleId,
  );
  putOnShift({
    shiftId: filled.shiftId,
    staffId: replacementId,
    scheduleId: target.scheduleId,
    status: "assigned",
    assignmentSource: "callout_replacement",
    isFloat,
    floatFromUnit: isFloat ? replacement.homeUnit : null,
    isChargeNurse: original?.isChargeNurse === true && canBeCharge(replacement),
    // Set by the re-flag below, from the cost rule (never from the
    // candidate's source).
    isOvertime: false,
  });
  logAuditEvent({
    entityType: "assignment",
    entityId: replacementId,
    action: "manual_assignment",
    description: `Replacement assignment created: ${name} assigned to shift on ${target.date}`,
    newState: {
      shiftId: filled.shiftId,
      assignmentSource: "callout_replacement",
    },
  });

  // The replacement's week gained this shift; the called-out nurse's later
  // shifts may stop being overtime.
  reflagOvertimeForWeeks([replacementId, filled.staffId], [target.date]);
  // Holiday credit moves from the called-out nurse to the replacement.
  syncHolidayRowsForShifts([filled.shiftId]);

  const addedOvertime =
    overtimeHoursInWeek(replacementId, target.date, target.scheduleId) -
    overtimeBefore;
  logAuditEvent({
    entityType: "callout",
    entityId: filled.id,
    action: "callout_filled",
    description: `Callout filled: ${assignedText(name, source, addedOvertime)}`,
    newState: filled as unknown as Record<string, unknown>,
  });
}
