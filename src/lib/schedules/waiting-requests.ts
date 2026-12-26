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
  shift,
  shiftSwapRequest,
  staff,
} from "@/db/schema";
import { STILL_OPEN_STATUSES } from "@/lib/coverage/open-shift-status";
import type { WaitingRequests } from "@/lib/scenarios/generate-all-confirm";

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
  const callouts = db
    .select({ n: count() })
    .from(callout)
    .where(and(eq(callout.status, "open"), inArray(callout.shiftId, shifts)))
    .get()!.n;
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
  return swaps + callouts + openShifts;
}
