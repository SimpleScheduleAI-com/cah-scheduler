/**
 * The requests that still wait on a schedule: pending swaps that name one of its
 * assignments, open callouts, and open shifts that still need a nurse. They are
 * what `replaceAssignments` closes when the schedule is written again, so the
 * boxes that ask before a run or before applying an option, and the text of a unit
 * left empty, can say so (1.40.2, 1.41.7).
 */
import { and, count, eq, inArray, ne, or } from "drizzle-orm";
import { db } from "@/db";
import {
  assignment,
  callout,
  openShift,
  openShiftInterest,
  scenario,
  shift,
  shiftDefinition,
  shiftSwapRequest,
  staff,
} from "@/db/schema";
import { approvedLeaveCheck } from "@/lib/leave/approved-leave";
import { STILL_OPEN_STATUSES } from "@/lib/coverage/open-shift-status";
import type {
  WaitingCallout,
  WaitingRequests,
} from "@/lib/scenarios/generate-all-confirm";

/** The open callouts, soonest first, with the options that have the nurse at work that day. */
function waitingCallouts(scheduleId: string): WaitingCallout[] {
  const rows = db
    .select({
      staffId: callout.staffId,
      shiftId: callout.shiftId,
      firstName: staff.firstName,
      lastName: staff.lastName,
      date: shift.date,
      shiftType: shiftDefinition.shiftType,
    })
    .from(callout)
    .innerJoin(shift, eq(callout.shiftId, shift.id))
    .innerJoin(shiftDefinition, eq(shift.shiftDefinitionId, shiftDefinition.id))
    .innerJoin(staff, eq(callout.staffId, staff.id))
    .where(and(eq(callout.status, "open"), eq(shift.scheduleId, scheduleId)))
    .orderBy(shift.date, shiftDefinition.shiftType, staff.lastName)
    .all();
  if (rows.length === 0) return [];
  const onLeave = approvedLeaveCheck(rows.map((r) => r.staffId));
  const options = db
    .select({ id: scenario.id, snapshot: scenario.assignmentSnapshot })
    .from(scenario)
    .where(eq(scenario.scheduleId, scheduleId))
    .all();
  const sameDays = db
    .select({
      id: shift.id,
      date: shift.date,
      shiftType: shiftDefinition.shiftType,
    })
    .from(shift)
    .innerJoin(shiftDefinition, eq(shift.shiftDefinitionId, shiftDefinition.id))
    .where(
      and(
        eq(shift.scheduleId, scheduleId),
        inArray(
          shift.date,
          rows.map((r) => r.date),
        ),
      ),
    )
    .orderBy(shiftDefinition.startTime)
    .all();
  return rows.map((r) => ({
    name: `${r.firstName} ${r.lastName}`,
    date: r.date,
    shiftType: r.shiftType,
    onLeave: onLeave(r.staffId, r.date),
    options: options.flatMap(({ id, snapshot }) => {
      const has = new Set(
        snapshot?.filter((a) => a.staffId === r.staffId).map((a) => a.shiftId),
      );
      const onShift = has.has(r.shiftId);
      const otherShifts = sameDays
        .filter((s) => s.date === r.date && s.id !== r.shiftId && has.has(s.id))
        .map((s) => s.shiftType);
      return onShift || otherShifts.length > 0
        ? [{ id, onShift, otherShifts }]
        : [];
    }),
  }));
}

export function waitingRequestsOn(scheduleId: string): WaitingRequests {
  const assignments = db
    .select({ id: assignment.id })
    .from(assignment)
    .where(eq(assignment.scheduleId, scheduleId));
  const shifts = db
    .select({ id: shift.id })
    .from(shift)
    .where(eq(shift.scheduleId, scheduleId));
  const swaps = db
    .select({ n: count() })
    .from(shiftSwapRequest)
    .where(
      and(
        eq(shiftSwapRequest.status, "pending"),
        or(
          inArray(shiftSwapRequest.requestingAssignmentId, assignments),
          inArray(shiftSwapRequest.targetAssignmentId, assignments),
        ),
      ),
    )
    .get()!.n;
  const callouts = waitingCallouts(scheduleId);
  const waiting = and(
    inArray(openShift.status, [...STILL_OPEN_STATUSES]),
    inArray(openShift.shiftId, shifts),
  );
  const openShifts = db
    .select({ n: count() })
    .from(openShift)
    .where(waiting)
    .get()!.n;
  // The hands whose nurse gets a message (`notifyOpenShiftDecided`).
  const raisedHands = db
    .select({ n: count() })
    .from(openShiftInterest)
    .innerJoin(openShift, eq(openShiftInterest.openShiftId, openShift.id))
    .innerJoin(staff, eq(openShiftInterest.staffId, staff.id))
    .where(
      and(
        waiting,
        eq(staff.isActive, true),
        ne(openShiftInterest.staffId, openShift.originalStaffId),
      ),
    )
    .get()!.n;
  return { swaps, callouts, openShifts, raisedHands };
}

export function waitingRequestCount(scheduleId: string): number {
  const { swaps, callouts, openShifts } = waitingRequestsOn(scheduleId);
  return swaps + callouts.length + openShifts;
}
