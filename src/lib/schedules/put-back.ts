/**
 * Puts a nurse back on the shift she was taken off, when what took her off is
 * undone (a leave cancelled, a callout logged by mistake). Her record is still
 * there, so it works again. Synchronous: call these inside the transaction of
 * the change, then `syncHolidayRowsForShifts` and `reflagOvertimeForWeeks`.
 */
import { db } from "@/db";
import {
  assignment,
  exceptionLog,
  schedule,
  shift,
  shiftDefinition,
  staff,
} from "@/db/schema";
import { and, eq, gte, inArray, lte, ne, or, sql } from "drizzle-orm";
import { logAuditEvent } from "@/lib/audit/logger";
import { getStaffingSnapshot } from "@/lib/audit/staffing-context";
import { blockSentence, createPlaceCheck } from "@/lib/coverage/place-check";
import { loadPlaceData } from "@/lib/coverage/place-data";
import { canBeCharge } from "@/lib/staffing/qualifications";
import {
  isWorkingStatus,
  WORKING_STATUS_EXCLUDED,
} from "@/lib/staffing/working-status";

type AssignmentRow = typeof assignment.$inferSelect;

const fullName = (s: { firstName: string; lastName: string }) =>
  `${s.firstName} ${s.lastName}`;

/** Where the latest log entry `action` about a record stands in the log; 0 when there is none. */
export function logPosition(
  entityId: string,
  action: (typeof exceptionLog.$inferSelect)["action"],
): number {
  return (
    db
      .select({ row: sql<number | null>`max(rowid)` })
      .from(exceptionLog)
      .where(
        and(
          eq(exceptionLog.entityId, entityId),
          eq(exceptionLog.action, action),
        ),
      )
      .get()?.row ?? 0
  );
}

/** The statuses of somebody who works the shift. */
export type WorkingStatus = Exclude<
  AssignmentRow["status"],
  (typeof WORKING_STATUS_EXCLUDED)[number]
>;

/**
 * The status she had before she left the shift, from that entry of the change
 * log; "assigned" when the log does not say.
 */
export function statusBefore(position: number): WorkingStatus {
  const entry = db
    .select({ state: exceptionLog.previousState })
    .from(exceptionLog)
    .where(sql`rowid = ${position}`)
    .get();
  const state = entry?.state as {
    status?: string;
    assignmentStatus?: string;
  } | null;
  const before = state?.assignmentStatus ?? state?.status;
  return before && isWorkingStatus(before)
    ? (before as WorkingStatus)
    : "assigned";
}

/**
 * Who was put on the shift by hand after she left it, when the shift needs
 * nobody more; null when her place is still empty. `since` is where her leaving
 * stands in the change log. A replacement chosen through a callout or an open
 * shift is not asked here: `placeNow` follows those requests, and asks this.
 */
export function placeTakenBy(row: AssignmentRow, since: number): string | null {
  const others = db
    .select({
      id: assignment.id,
      status: assignment.status,
      isChargeNurse: assignment.isChargeNurse,
      firstName: staff.firstName,
      lastName: staff.lastName,
    })
    .from(assignment)
    .innerJoin(staff, eq(assignment.staffId, staff.id))
    .where(and(eq(assignment.shiftId, row.shiftId), ne(assignment.id, row.id)))
    .all()
    .filter((o) => isWorkingStatus(o.status));
  const added = others.filter(
    (o) => logPosition(o.id, "manual_assignment") > since,
  );
  if (added.length === 0) return null;
  if (getStaffingSnapshot(row.shiftId)?.shortByRole) return null;
  if (row.isChargeNurse && !others.some((o) => o.isChargeNurse)) return null;
  return added.map(fullName).join(" and ");
}

/**
 * Shifts of other versions of this schedule: inside its dates, another schedule
 * of the same unit, or an archived one, is not work she does besides it (as in
 * `loadOutsideAssignments`).
 */
function otherVersionShifts(scheduleId: string): Set<string> {
  const own = db
    .select()
    .from(schedule)
    .where(eq(schedule.id, scheduleId))
    .get();
  if (!own) return new Set();
  return new Set(
    db
      .select({ id: shift.id })
      .from(shift)
      .innerJoin(schedule, eq(shift.scheduleId, schedule.id))
      .where(
        and(
          ne(schedule.id, own.id),
          gte(shift.date, own.startDate),
          lte(shift.date, own.endDate),
          or(eq(schedule.unit, own.unit), eq(schedule.status, "archived")),
        ),
      )
      .all()
      .map((s) => s.id),
  );
}

/**
 * Why she may not go back on her own shift now, one sentence each; empty when
 * she may. The place check of every fill, asked as if she had never been on it.
 */
export function returnProblems(row: AssignmentRow): string[] {
  const data = loadPlaceData(row.shiftId);
  if (!data) return ["This shift no longer exists."];
  const otherVersions = otherVersionShifts(row.scheduleId);
  const place = createPlaceCheck({
    ...data,
    rows: data.rows.filter(
      (r) =>
        !(r.shiftId === row.shiftId && r.staffId === row.staffId) &&
        !otherVersions.has(r.shiftId),
    ),
  });
  const person = data.staff.find((s) => s.id === row.staffId);
  const name = person ? fullName(person) : "This nurse";
  return place
    .check(row.staffId)
    .blocks.map((b) => blockSentence(b, name, place.shift.unit));
}

/**
 * Her record works again. She is charge nurse again only if she was, still can
 * be, and nobody else on the shift has the duty now.
 */
export function putBack(
  row: AssignmentRow,
  status: WorkingStatus,
  why: string,
): void {
  const person = db
    .select()
    .from(staff)
    .where(eq(staff.id, row.staffId))
    .get()!;
  const about = db
    .select({ date: shift.date, name: shiftDefinition.name })
    .from(shift)
    .innerJoin(shiftDefinition, eq(shift.shiftDefinitionId, shiftDefinition.id))
    .where(eq(shift.id, row.shiftId))
    .get()!;
  const otherCharge = db
    .select({ id: assignment.id })
    .from(assignment)
    .where(
      and(
        eq(assignment.shiftId, row.shiftId),
        ne(assignment.id, row.id),
        eq(assignment.isChargeNurse, true),
        inArray(assignment.status, ["assigned", "confirmed", "flexed"]),
      ),
    )
    .get();
  const isChargeNurse =
    row.isChargeNurse && canBeCharge(person) && !otherCharge;
  db.update(assignment)
    .set({ status, isChargeNurse, updatedAt: new Date().toISOString() })
    .where(eq(assignment.id, row.id))
    .run();
  logAuditEvent({
    entityType: "assignment",
    entityId: row.id,
    action: "updated",
    description: `${fullName(person)} put back on ${about.name} on ${about.date}: ${why}`,
    previousState: { status: row.status },
    newState: { status, isChargeNurse },
    performedBy: "system",
  });
}
