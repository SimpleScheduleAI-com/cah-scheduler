/** Who is on approved leave when, read now. */
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { staffLeave } from "@/db/schema";

/** A check "is this nurse on approved leave on this date", for these nurses. */
export function approvedLeaveCheck(
  staffIds: string[],
): (staffId: string, date: string) => boolean {
  const leaves =
    staffIds.length === 0
      ? []
      : db
          .select({
            staffId: staffLeave.staffId,
            startDate: staffLeave.startDate,
            endDate: staffLeave.endDate,
          })
          .from(staffLeave)
          .where(
            and(
              inArray(staffLeave.staffId, staffIds),
              eq(staffLeave.status, "approved"),
            ),
          )
          .all();
  return (staffId, date) =>
    leaves.some(
      (l) => l.staffId === staffId && l.startDate <= date && date <= l.endDate,
    );
}
