/**
 * What the app still has about a staff member. Someone with records is marked
 * inactive, never deleted: schedules, history and fairness counts name them.
 */
import { db } from "@/db";
import {
  assignment,
  callout,
  openShift,
  openShiftInterest,
  prnAvailability,
  shiftSwapRequest,
  staffHolidayAssignment,
  staffLeave,
} from "@/db/schema";
import { count, eq, or } from "drizzle-orm";
import { countOf } from "@/lib/text/count";

/** "2 shifts", "1 leave request", one entry for each kind there is. */
export function staffRecords(staffId: string): string[] {
  const kinds: [{ n: number } | undefined, string, string?][] = [
    [
      db
        .select({ n: count() })
        .from(assignment)
        .where(eq(assignment.staffId, staffId))
        .get(),
      "shift",
    ],
    [
      db
        .select({ n: count() })
        .from(staffLeave)
        .where(eq(staffLeave.staffId, staffId))
        .get(),
      "leave request",
    ],
    [
      db
        .select({ n: count() })
        .from(shiftSwapRequest)
        .where(
          or(
            eq(shiftSwapRequest.requestingStaffId, staffId),
            eq(shiftSwapRequest.targetStaffId, staffId),
          ),
        )
        .get(),
      "swap request",
    ],
    [
      db
        .select({ n: count() })
        .from(callout)
        .where(
          or(
            eq(callout.staffId, staffId),
            eq(callout.replacementStaffId, staffId),
          ),
        )
        .get(),
      "callout",
    ],
    [
      db
        .select({ n: count() })
        .from(openShift)
        .where(
          or(
            eq(openShift.originalStaffId, staffId),
            eq(openShift.selectedStaffId, staffId),
            eq(openShift.filledByStaffId, staffId),
          ),
        )
        .get(),
      "open shift",
    ],
    [
      db
        .select({ n: count() })
        .from(staffHolidayAssignment)
        .where(eq(staffHolidayAssignment.staffId, staffId))
        .get(),
      "holiday worked",
      "holidays worked",
    ],
    [
      db
        .select({ n: count() })
        .from(openShiftInterest)
        .where(eq(openShiftInterest.staffId, staffId))
        .get(),
      "raised hand",
    ],
    [
      db
        .select({ n: count() })
        .from(prnAvailability)
        .where(eq(prnAvailability.staffId, staffId))
        .get(),
      "PRN availability list",
    ],
  ];
  return kinds.flatMap(([row, one, many]) =>
    row && row.n > 0 ? [countOf(row.n, one, many)] : [],
  );
}

/** Why this person cannot be deleted, and what to do instead. */
export function deleteRefusal(name: string, records: string[]): string {
  const list =
    records.length > 1
      ? `${records.slice(0, -1).join(", ")} and ${records.at(-1)}`
      : records[0];
  return `${name} cannot be deleted: the app still has ${list} for this person. Mark ${name} inactive instead: choose Edit on the Staff page and untick Active.`;
}
