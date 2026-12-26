/**
 * Records of a schedule that was written again (generated, or a saved option
 * applied). What a swap request, a callout or an open shift names is kept so that
 * its history still has a date and a shift: status "cancelled", with this note.
 * Such a record is history only. No page shows it as a shift of the schedule, and
 * it is not in the way when the same nurse is put on the same shift: there is one
 * row per nurse and shift (a unique index), so that row is used again.
 *
 * Whatever puts a nurse on a shift goes through `putOnShift`, `putOnShiftAgain` or
 * `handOver`. They work out the mark "outside the home unit" for the nurse who holds
 * the shift from then on (`homeMark`, 1.41.5); a caller cannot give it.
 */
import { db } from "@/db";
import { assignment } from "@/db/schema";
import { and, eq } from "drizzle-orm";
import { homeMark } from "@/lib/staffing/home-mark";

type AssignmentRow = typeof assignment.$inferSelect;
/** What a caller says of a new row; the mark is not the caller's to give. */
export type NewAssignment = Omit<
  typeof assignment.$inferInsert,
  "isFloat" | "floatFromUnit"
>;

export const REPLACED_NOTE = "Replaced: the schedule was written again";

export function isReplacedRecord(
  row: Pick<AssignmentRow, "status" | "notes">,
): boolean {
  return row.status === "cancelled" && row.notes === REPLACED_NOTE;
}

/** Keeps a record as history. The caller has settled what named it. */
export function retireRecord(assignmentId: string): void {
  db.update(assignment)
    .set({
      status: "cancelled",
      isOvertime: false,
      notes: REPLACED_NOTE,
      updatedAt: new Date().toISOString(),
    })
    .where(eq(assignment.id, assignmentId))
    .run();
}

function replacedRecordOf(
  shiftId: string,
  staffId: string,
): AssignmentRow | undefined {
  return db
    .select()
    .from(assignment)
    .where(
      and(eq(assignment.shiftId, shiftId), eq(assignment.staffId, staffId)),
    )
    .all()
    .find(isReplacedRecord);
}

/** Every field of a row as a new one would have it, so nothing old stays. */
function asNew(values: NewAssignment) {
  const now = new Date().toISOString();
  return {
    status: "assigned" as const,
    isChargeNurse: false,
    isOvertime: false,
    assignmentSource: "manual" as const,
    agencyReason: null,
    safeHarborInvoked: false,
    safeHarborFormId: null,
    notes: null,
    ...values,
    createdAt: now,
    updatedAt: now,
  };
}

/** Puts a nurse on a shift: a new row, or the one a replaced schedule left. */
export function putOnShift(values: NewAssignment): AssignmentRow {
  const { shiftId, staffId } = values;
  const old = replacedRecordOf(shiftId, staffId);
  return old
    ? db
        .update(assignment)
        .set({ ...asNew(values), ...homeMark(staffId, shiftId) })
        .where(eq(assignment.id, old.id))
        .returning()
        .get()
    : db
        .insert(assignment)
        .values({ ...values, ...homeMark(staffId, shiftId) })
        .returning()
        .get();
}

/** Puts a nurse back on a shift by hand: the record Remove kept works again. */
export function putOnShiftAgain(
  assignmentId: string,
  values: NewAssignment,
): AssignmentRow {
  return db
    .update(assignment)
    .set({
      ...values,
      updatedAt: new Date().toISOString(),
      ...homeMark(values.staffId, values.shiftId),
    })
    .where(eq(assignment.id, assignmentId))
    .returning()
    .get();
}

/**
 * Gives a shift to another nurse (an approved swap). The row moves to that nurse;
 * when a replaced schedule left them one for this shift, that one works again and the
 * first stays as the history the request names.
 */
export function handOver(assignmentId: string, staffId: string): void {
  const held = db
    .select()
    .from(assignment)
    .where(eq(assignment.id, assignmentId))
    .get();
  if (!held) return;
  if (replacedRecordOf(held.shiftId, staffId)) {
    const { id, ...fields } = held;
    putOnShift({ ...fields, staffId, assignmentSource: "swap" });
    retireRecord(id);
    return;
  }
  db.update(assignment)
    .set({
      staffId,
      assignmentSource: "swap",
      updatedAt: new Date().toISOString(),
      ...homeMark(staffId, held.shiftId),
    })
    .where(eq(assignment.id, assignmentId))
    .run();
}
