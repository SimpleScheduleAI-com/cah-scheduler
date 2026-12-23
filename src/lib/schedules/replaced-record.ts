/**
 * Records of a schedule that was written again (generated, or a saved option
 * applied). What a swap request, a callout or an open shift names is kept so that
 * its history still has a date and a shift: status "cancelled", with this note.
 * Such a record is history only. No page shows it as a shift of the schedule, and
 * it is not in the way when the same nurse is put on the same shift: there is one
 * row per nurse and shift (a unique index), so that row is used again.
 *
 * Whatever puts a nurse on a shift goes through `putOnShift` or `handOver`.
 */
import { db } from "@/db";
import { assignment } from "@/db/schema";
import { and, eq } from "drizzle-orm";

type AssignmentRow = typeof assignment.$inferSelect;
type NewAssignment = typeof assignment.$inferInsert;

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
    isFloat: false,
    floatFromUnit: null,
    notes: null,
    ...values,
    createdAt: now,
    updatedAt: now,
  };
}

/** Puts a nurse on a shift: a new row, or the one a replaced schedule left. */
export function putOnShift(values: NewAssignment): AssignmentRow {
  const old = replacedRecordOf(values.shiftId, values.staffId);
  return old
    ? db
        .update(assignment)
        .set(asNew(values))
        .where(eq(assignment.id, old.id))
        .returning()
        .get()
    : db.insert(assignment).values(values).returning().get();
}

/**
 * Gives a shift to another nurse (an approved swap). The row moves to her; when a
 * replaced schedule left her one for this shift, that one works again and the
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
    })
    .where(eq(assignment.id, assignmentId))
    .run();
}
