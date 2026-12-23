/**
 * A callout that was logged by mistake: the nurse goes back on her shift, unless
 * somebody has her place or a rule keeps her off it now. Synchronous: call it
 * inside the transaction that closes the callout. A refusal writes nothing.
 */
import { db } from "@/db";
import { assignment, callout, openShift, shift, staff } from "@/db/schema";
import { and, eq } from "drizzle-orm";
import type { OpenShiftRow } from "@/lib/coverage/cancel-open-shifts";
import { syncHolidayRowsForShifts } from "@/lib/holidays/holiday-tracking";
import { closeHerOpenShifts } from "@/lib/schedules/hand-change";
import {
  logPosition,
  placeTakenBy,
  putBack,
  returnProblems,
  statusBefore,
} from "@/lib/schedules/put-back";
import { reflagOvertimeForWeeks } from "@/lib/staffing/overtime-flag";
import { isWorkingStatus } from "@/lib/staffing/working-status";

function nameOf(staffId: string): string {
  const s = db
    .select({ firstName: staff.firstName, lastName: staff.lastName })
    .from(staff)
    .where(eq(staff.id, staffId))
    .get();
  return s ? `${s.firstName} ${s.lastName}` : "This nurse";
}

/** Who fills an open shift that was posted for her place, if anybody. */
function filledBy(assignmentId: string): string | null {
  const filled = db
    .select({ staffId: openShift.filledByStaffId })
    .from(openShift)
    .where(
      and(
        eq(openShift.originalAssignmentId, assignmentId),
        eq(openShift.status, "filled"),
      ),
    )
    .get();
  return filled?.staffId ? nameOf(filled.staffId) : null;
}

/**
 * Puts her back, or says why not. `closed` are the postings for her place that
 * closed: give them to `notifyOpenShiftDecided` after the commit.
 */
export function undoCallout(
  current: typeof callout.$inferSelect,
):
  | { name: string; closed: OpenShiftRow[] }
  | { status: 409 | 422; error: string } {
  const name = nameOf(current.staffId);
  const held = db
    .select({ row: assignment, date: shift.date })
    .from(assignment)
    .innerJoin(shift, eq(assignment.shiftId, shift.id))
    .where(eq(assignment.id, current.assignmentId))
    .get();
  if (!held)
    return {
      status: 409,
      error: `${name}'s shift no longer exists. Nothing was changed. To close the callout, choose another reason.`,
    };
  const { row, date } = held;
  // Already on it again: only the callout is left to close.
  if (isWorkingStatus(row.status)) return { name, closed: [] };

  const since = logPosition(current.id, "callout_logged");
  const taken = filledBy(row.id) ?? placeTakenBy(row, since);
  if (taken)
    return {
      status: 409,
      error: `${taken} was already put in ${name}'s place, so ${name} cannot go back on this shift. Nothing was changed. To close the callout, choose another reason, for example "Covered by a nurse added by hand".`,
    };
  const problems = returnProblems(row);
  if (problems.length > 0)
    return {
      status: 422,
      error: `${name} cannot go back on this shift. ${problems.join(" ")} Nothing was changed. To close the callout, choose another reason.`,
    };

  putBack(row, statusBefore(since), "the callout was logged by mistake");
  const closed = closeHerOpenShifts(row.shiftId, row.staffId);
  syncHolidayRowsForShifts([row.shiftId]);
  reflagOvertimeForWeeks([row.staffId], [date]);
  return { name, closed };
}
