/**
 * How many requests still wait on a schedule: pending swaps that name one of its
 * assignments, open callouts, and open shifts that still need a nurse. They are
 * what `replaceAssignments` closes when the schedule is written again, so the
 * boxes that ask before a run, and the text of a unit left empty, can say so
 * (1.40.2).
 */
import { and, count, eq, inArray, or } from "drizzle-orm";
import { db } from "@/db";
import {
  assignment,
  callout,
  openShift,
  shift,
  shiftSwapRequest,
} from "@/db/schema";
import { STILL_OPEN_STATUSES } from "@/lib/coverage/open-shift-status";

export function waitingRequestCount(scheduleId: string): number {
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
  const openShifts = db
    .select({ n: count() })
    .from(openShift)
    .where(
      and(
        inArray(openShift.status, [...STILL_OPEN_STATUSES]),
        inArray(openShift.shiftId, shifts),
      ),
    )
    .get()!.n;
  return swaps + callouts + openShifts;
}
