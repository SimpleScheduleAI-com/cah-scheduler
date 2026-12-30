/**
 * "This approved leave is cancelled": the one function for it, the mirror of
 * `approveLeave`. Every shift the approval took the nurse off is looked at again:
 *
 * - nobody holds her place now (`placeNow`; who once covered it does not count)
 *   and no rule stands in the way: she is back on it with the status she had, and
 *   every open request for the place is closed;
 * - somebody works in it: that nurse stays;
 * - a rule stands in the way (she took other work meanwhile): she stays off, and
 *   the place is still asked for. When the nurse who covered it is gone, that
 *   request opens again;
 * - the shift is over, or its schedule is archived: nothing changes.
 *
 * One synchronous transaction, so all of it happens or nothing. Messages go out
 * after the commit and never undo it.
 */
import { db } from "@/db";
import {
  assignment,
  callout,
  openShift,
  schedule,
  shift,
  shiftDefinition,
  staffLeave,
} from "@/db/schema";
import { and, eq, gte, lte } from "drizzle-orm";
import { logAuditEvent } from "@/lib/audit/logger";
import { actionablePlaces } from "@/lib/coverage/actionable-place";
import type { OpenShiftRow } from "@/lib/coverage/cancel-open-shifts";
import { shiftHasEnded } from "@/lib/date/hospital-time";
import { syncHolidayRowsForShifts } from "@/lib/holidays/holiday-tracking";
import {
  LEAVE_CALLOUT_DETAIL,
  sendLeaveNotice,
  staffNameFor,
} from "@/lib/leave/approve-leave";
import { LeaveRefused } from "@/lib/leave/leave-decision";
import type { LeaveCancelOutcome } from "@/lib/leave/leave-outcome";
import {
  isPracticeEntry,
  stripPracticeMarker,
} from "@/lib/onboarding/practice-marker";
import { shownLeaveStatus } from "@/lib/leave/leave-status";
import { composeLeaveCancelled } from "@/lib/notifications/notify";
import { notifyOpenShiftDecided } from "@/lib/notifications/open-shift-outcome";
import {
  GENERATION_IN_PROGRESS_MESSAGE,
  generationBlockForLeave,
} from "@/lib/schedules/generation-status";
import {
  closeRequests,
  isRequestOf,
  placeIsNeeded,
  placeNow,
  reopenRequest,
} from "@/lib/schedules/place-now";
import {
  logPosition,
  putBack,
  returnProblems,
  statusBefore,
} from "@/lib/schedules/put-back";
import { isReplacedRecord } from "@/lib/schedules/replaced-record";
import {
  leaveCancelledReason,
  putBackReason,
} from "@/lib/schedules/replace-reasons";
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

/**
 * Where the approval at `approvedAt` in the log took her off this shift; null when
 * something else cancelled it. A request without a log entry is from before the
 * log named it, and is taken as this leave's.
 */
export function takenOffBy(
  assignmentId: string,
  approvedAt: number,
): { since: number } | null {
  const ours = (position: number) => position === 0 || position > approvedAt;
  for (const c of db
    .select()
    .from(callout)
    .where(eq(callout.assignmentId, assignmentId))
    .all()) {
    const since = logPosition(c.id, "callout_logged");
    if (
      stripPracticeMarker(c.reasonDetail) === LEAVE_CALLOUT_DETAIL &&
      ours(since)
    )
      return { since };
  }
  for (const o of db
    .select()
    .from(openShift)
    .where(eq(openShift.originalAssignmentId, assignmentId))
    .all()) {
    const since = logPosition(o.id, "open_shift_created");
    if (o.reason === "leave_approved" && ours(since)) return { since };
  }
  const since = logPosition(assignmentId, "assignment_cancelled_for_leave");
  return since > approvedAt ? { since } : null;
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
      const place = placeNow(s.row, taken.since);
      const hers = (requests: typeof place.open) =>
        requests.filter((r) => isRequestOf(r, s.row.id));
      if (place.heldBy) {
        closed.push(
          ...closeRequests(hers([...place.open, ...place.gone]), () => why),
        );
        outcome.notPutBack.push({
          ...about,
          why: `covered by ${place.heldBy}`,
          coverOpen: false,
        });
        continue;
      }
      const problems = returnProblems(s.row);
      if (problems.length > 0) {
        const needed = placeIsNeeded(s.row);
        // Whoever covered it is gone and nobody has asked for cover since.
        const reopened = needed ? place.lapsed : null;
        if (reopened) reopenRequest(reopened);
        closeRequests(
          hers(place.gone.filter((r) => r !== reopened)),
          () => why,
        );
        outcome.notPutBack.push({
          ...about,
          why: problems.join(" ").replace(/\.$/, ""),
          // In a draft another schedule replaced there is nothing to cover.
          coverOpen:
            (needed || place.open.length > 0) &&
            actionablePlaces().counts({ ...s, scheduleId: s.row.scheduleId }),
        });
        continue;
      }
      putBack(s.row, statusBefore(taken.since), why);
      closed.push(
        // Also a filled one: whoever covered it left, and she works it herself.
        ...closeRequests([...place.open, ...place.gone], (leaver) =>
          leaver === staffId ? why : putBackReason(name),
        ),
      );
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

  if (isPracticeEntry(leave)) return { ...leave, outcome };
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
  for (const o of closed) notifyOpenShiftDecided(o, "not_needed", null);
  return { ...leave, outcome };
}
