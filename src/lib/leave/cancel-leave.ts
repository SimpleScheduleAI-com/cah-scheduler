/**
 * "This approved leave is cancelled": the one function for it, the mirror of
 * `approveLeave`. Every shift the approval took the nurse off is looked at again:
 *
 * - her place is still empty and no rule stands in the way: she is back on it,
 *   and an open request for cover is closed;
 * - somebody else has it: that nurse stays;
 * - a rule stands in the way (she took other work meanwhile): she stays off, and
 *   the request for cover stays open;
 * - the shift is over, or its schedule is archived: nothing changes.
 *
 * One synchronous transaction, so all of it happens or nothing. Messages go out
 * after the commit and never undo it.
 */
import { db } from "@/db";
import {
  assignment,
  callout,
  exceptionLog,
  openShift,
  schedule,
  shift,
  shiftDefinition,
  staffLeave,
} from "@/db/schema";
import { and, eq, gte, lte, sql } from "drizzle-orm";
import { logAuditEvent } from "@/lib/audit/logger";
import { withCloseReason } from "@/lib/callout/close-callout";
import {
  cancelOpenShifts,
  type OpenShiftRow,
} from "@/lib/coverage/cancel-open-shifts";
import { stillNeedsNurse } from "@/lib/coverage/open-shift-status";
import { shiftHasEnded } from "@/lib/date/hospital-time";
import { syncHolidayRowsForShifts } from "@/lib/holidays/holiday-tracking";
import {
  LEAVE_CALLOUT_DETAIL,
  sendLeaveNotice,
  staffNameFor,
} from "@/lib/leave/approve-leave";
import { LeaveRefused } from "@/lib/leave/leave-decision";
import type { LeaveCancelOutcome } from "@/lib/leave/leave-outcome";
import { shownLeaveStatus } from "@/lib/leave/leave-status";
import { composeLeaveCancelled } from "@/lib/notifications/notify";
import { notifyOpenShiftDecided } from "@/lib/notifications/open-shift-outcome";
import {
  GENERATION_IN_PROGRESS_MESSAGE,
  generationBlockForLeave,
} from "@/lib/schedules/generation-status";
import {
  logPosition,
  placeTakenBy,
  putBack,
  returnProblems,
} from "@/lib/schedules/put-back";
import { isReplacedRecord } from "@/lib/schedules/replaced-record";
import { leaveCancelledReason } from "@/lib/schedules/replace-reasons";
import { reflagOvertimeForWeeks } from "@/lib/staffing/overtime-flag";

type LeaveRow = typeof staffLeave.$inferSelect;

/** Her cancelled records in the leave's dates, posted schedules first. */
function cancelledShifts(leave: LeaveRow) {
  return db
    .select({
      row: assignment,
      date: shift.date,
      startTime: shiftDefinition.startTime,
      durationHours: shiftDefinition.durationHours,
      shiftName: shiftDefinition.name,
      unit: shiftDefinition.unit,
      scheduleName: schedule.name,
      scheduleStatus: schedule.status,
    })
    .from(assignment)
    .innerJoin(shift, eq(assignment.shiftId, shift.id))
    .innerJoin(shiftDefinition, eq(shift.shiftDefinitionId, shiftDefinition.id))
    .innerJoin(schedule, eq(assignment.scheduleId, schedule.id))
    .where(
      and(
        eq(assignment.staffId, leave.staffId),
        eq(assignment.status, "cancelled"),
        gte(shift.date, leave.startDate),
        lte(shift.date, leave.endDate),
      ),
    )
    .all()
    .filter((s) => !isReplacedRecord(s.row) && s.scheduleStatus !== "archived")
    .sort(
      (a, b) =>
        Number(a.scheduleStatus === "draft") -
          Number(b.scheduleStatus === "draft") ||
        `${a.date} ${a.startTime}`.localeCompare(`${b.date} ${b.startTime}`),
    );
}

/** The status the shift had before the leave, from that entry of the change log. */
function statusBefore(position: number): "assigned" | "confirmed" {
  const entry = db
    .select({ state: exceptionLog.previousState })
    .from(exceptionLog)
    .where(sql`rowid = ${position}`)
    .get();
  const state = entry?.state as {
    status?: string;
    assignmentStatus?: string;
  } | null;
  return (state?.assignmentStatus ?? state?.status) === "confirmed"
    ? "confirmed"
    : "assigned";
}

/** How this leave's approval took her off a shift. */
interface TakenOff {
  /** Where it stands in the change log. */
  since: number;
  callout?: typeof callout.$inferSelect;
  openShift?: OpenShiftRow;
}

/**
 * What the approval at `approvedAt` in the log did to this record; null when
 * something else cancelled it. A request without a log entry is from before the
 * log named it, and is taken as this leave's.
 */
function takenOffBy(assignmentId: string, approvedAt: number): TakenOff | null {
  const ours = (position: number) => position === 0 || position > approvedAt;
  for (const c of db
    .select()
    .from(callout)
    .where(eq(callout.assignmentId, assignmentId))
    .all()) {
    const since = logPosition(c.id, "callout_logged");
    if (c.reasonDetail === LEAVE_CALLOUT_DETAIL && ours(since))
      return { since, callout: c };
  }
  for (const o of db
    .select()
    .from(openShift)
    .where(eq(openShift.originalAssignmentId, assignmentId))
    .all()) {
    const since = logPosition(o.id, "open_shift_created");
    if (o.reason === "leave_approved" && ours(since))
      return { since, openShift: o };
  }
  const since = logPosition(assignmentId, "assignment_cancelled_for_leave");
  return since > approvedAt ? { since } : null;
}

/** Closes the request for cover that the leave opened; returns a closed open shift. */
function closeRequest(taken: TakenOff, reason: string): OpenShiftRow[] {
  if (taken.openShift)
    return cancelOpenShifts(eq(openShift.id, taken.openShift.id), reason);
  if (taken.callout?.status === "open") {
    const { id, escalationStepsTaken } = taken.callout;
    db.update(callout)
      .set({
        status: "unfilled_approved",
        escalationStepsTaken: withCloseReason(escalationStepsTaken, reason),
        resolvedAt: new Date().toISOString(),
        resolvedBy: "system",
      })
      .where(eq(callout.id, id))
      .run();
    logAuditEvent({
      entityType: "callout",
      entityId: id,
      action: "updated",
      description: `Callout closed without a replacement: ${reason}`,
      justification: reason,
      previousState: { status: "open" },
      newState: { status: "unfilled_approved" },
      performedBy: "system",
    });
  }
  return [];
}

/**
 * Cancels an approved leave, or throws and changes nothing (`leaveErrorResponse`
 * turns the error into the answer).
 */
export function cancelLeave(params: {
  leaveId: string;
  reason: string;
  performedBy: string | undefined;
}): LeaveRow & { outcome: LeaveCancelOutcome } {
  const now = new Date();
  const { leave, outcome, closed } = db.transaction(() => {
    const current = db
      .select()
      .from(staffLeave)
      .where(eq(staffLeave.id, params.leaveId))
      .get();
    if (!current) throw new LeaveRefused("Leave not found", 404);
    if (current.status === "pending")
      throw new LeaveRefused(
        "This leave request is still waiting for a decision. Deny it instead.",
      );
    if (current.status !== "approved")
      throw new LeaveRefused(
        `This leave request was already ${shownLeaveStatus(current)}, so it cannot be changed.`,
      );
    const { staffId, startDate, endDate } = current;
    if (generationBlockForLeave(staffId, startDate, endDate))
      throw new LeaveRefused(GENERATION_IN_PROGRESS_MESSAGE);

    const name = staffNameFor(staffId);
    const why = leaveCancelledReason(name);
    const approvedAt = logPosition(current.id, "leave_approved");
    // First: the place check below reads her approved leave.
    const leave = db
      .update(staffLeave)
      .set({
        status: "denied",
        denialReason: params.reason,
        // What tells a cancelled leave from a denied request (leave-status.ts).
        approvedAt: current.approvedAt ?? now.toISOString(),
      })
      .where(eq(staffLeave.id, current.id))
      .returning()
      .get();
    logAuditEvent({
      entityType: "leave",
      entityId: current.id,
      action: "updated",
      description: `Approved leave cancelled for ${name} (${current.leaveType}, ${startDate} to ${endDate})`,
      justification: params.reason,
      previousState: { status: "approved" },
      newState: { status: "cancelled" },
      performedBy: params.performedBy,
    });

    const outcome: LeaveCancelOutcome = {
      putBack: [],
      notPutBack: [],
      alreadyOver: 0,
    };
    const closed: OpenShiftRow[] = [];
    const back: { shiftId: string; date: string }[] = [];
    for (const s of cancelledShifts(current)) {
      const taken = takenOffBy(s.row.id, approvedAt);
      if (!taken) continue;
      if (shiftHasEnded(s, now)) {
        outcome.alreadyOver++;
        continue;
      }
      const about = {
        date: s.date,
        shift: `${s.shiftName}, ${s.unit}`,
        draft: s.scheduleStatus === "draft" ? s.scheduleName : null,
      };
      const replacement =
        taken.callout?.status === "filled"
          ? taken.callout.replacementStaffId
          : taken.openShift?.status === "filled"
            ? taken.openShift.filledByStaffId
            : null;
      const coveredBy = replacement
        ? staffNameFor(replacement)
        : placeTakenBy(s.row, taken.since);
      if (coveredBy) {
        closed.push(...closeRequest(taken, why));
        outcome.notPutBack.push({
          ...about,
          why: `covered by ${coveredBy}`,
          coverOpen: false,
        });
        continue;
      }
      const problems = returnProblems(s.row);
      if (problems.length > 0) {
        outcome.notPutBack.push({
          ...about,
          why: problems.join(" ").replace(/\.$/, ""),
          coverOpen:
            taken.callout?.status === "open" ||
            (taken.openShift ? stillNeedsNurse(taken.openShift.status) : false),
        });
        continue;
      }
      putBack(s.row, statusBefore(taken.since), why);
      closed.push(...closeRequest(taken, why));
      outcome.putBack.push(about);
      back.push({ shiftId: s.row.shiftId, date: s.date });
    }
    // She works the holiday again, and her week has the hours again.
    syncHolidayRowsForShifts(back.map((b) => b.shiftId));
    reflagOvertimeForWeeks(
      [staffId],
      back.map((b) => b.date),
    );
    return { leave, outcome, closed };
  });

  const posted = <T extends { draft: string | null }>(shifts: T[]) =>
    shifts.filter((s) => s.draft === null);
  sendLeaveNotice(
    composeLeaveCancelled({
      staffId: leave.staffId,
      startDate: leave.startDate,
      endDate: leave.endDate,
      reason: params.reason,
      backOn: posted(outcome.putBack),
      notPutBack: posted(outcome.notPutBack),
    }),
  );
  for (const o of closed) notifyOpenShiftDecided(o, "cancelled", null);
  return { ...leave, outcome };
}
