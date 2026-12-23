/**
 * A callout that was logged by mistake: the nurse goes back on her shift, unless
 * somebody has her place or a rule keeps her off it now. Synchronous: call it
 * inside the transaction that closes the callout. A refusal writes nothing.
 */
import { db } from "@/db";
import {
  assignment,
  callout,
  schedule,
  shift,
  shiftDefinition,
  staff,
} from "@/db/schema";
import { eq } from "drizzle-orm";
import type { OpenShiftRow } from "@/lib/coverage/cancel-open-shifts";
import { shiftHasEnded } from "@/lib/date/hospital-time";
import { syncHolidayRowsForShifts } from "@/lib/holidays/holiday-tracking";
import { closeHerOpenShifts } from "@/lib/schedules/hand-change";
import { closeRequests, placeNow } from "@/lib/schedules/place-now";
import {
  logPosition,
  putBack,
  returnProblems,
  statusBefore,
} from "@/lib/schedules/put-back";
import { putBackReason } from "@/lib/schedules/replace-reasons";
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

/** Added to the log entries when the shift had ended. */
export const OVER_NOTE = " (the shift was already over)";

/**
 * Puts her back, or says why not. `closed` are the postings for her place that
 * closed: give them to `notifyOpenShiftDecided` after the commit.
 */
export function undoCallout(
  current: typeof callout.$inferSelect,
):
  | { name: string; shiftOver: boolean; closed: OpenShiftRow[] }
  | { status: 409 | 422; error: string } {
  const name = nameOf(current.staffId);
  const held = db
    .select({
      row: assignment,
      date: shift.date,
      startTime: shiftDefinition.startTime,
      durationHours: shiftDefinition.durationHours,
      scheduleStatus: schedule.status,
    })
    .from(assignment)
    .innerJoin(shift, eq(assignment.shiftId, shift.id))
    .innerJoin(shiftDefinition, eq(shift.shiftDefinitionId, shiftDefinition.id))
    .innerJoin(schedule, eq(shift.scheduleId, schedule.id))
    .where(eq(assignment.id, current.assignmentId))
    .get();
  if (!held)
    return {
      status: 409,
      error: `${name}'s shift no longer exists. Nothing was changed. To close the callout, choose another reason.`,
    };
  if (held.scheduleStatus === "archived")
    return {
      status: 409,
      error:
        "This schedule is archived, so nobody is put back on its shifts. Nothing was changed. To close the callout, choose another reason.",
    };
  const { row, date } = held;
  // Then it corrects the record of who worked; the log says so.
  const shiftOver = shiftHasEnded(held);
  // Already on it again: only the callout is left to close.
  if (isWorkingStatus(row.status)) return { name, shiftOver, closed: [] };

  const since = logPosition(current.id, "callout_logged");
  const place = placeNow(row, since);
  const taken = place.heldBy;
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

  putBack(
    row,
    statusBefore(since),
    `the callout was logged by mistake${shiftOver ? OVER_NOTE : ""}`,
  );
  // This callout is closed by the caller, with the manager's reason.
  const closed = [
    ...closeRequests(
      [...place.open, ...place.gone].filter(
        (r) => !("callout" in r && r.callout.id === current.id),
      ),
      () => putBackReason(name),
    ),
    ...closeHerOpenShifts(row.shiftId, row.staffId),
  ];
  syncHolidayRowsForShifts([row.shiftId]);
  reflagOvertimeForWeeks([row.staffId], [date]);
  return { name, shiftOver, closed };
}
