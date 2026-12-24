/** Which option a schedule holds, and whether it was changed since (1.38.1). */
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { assignment, scenario } from "@/db/schema";
import { isWorkingStatus } from "@/lib/staffing/working-status";

/**
 * "Option applied: Cost Optimized", with ", changed since" when who works
 * which shift, or who is charge nurse, is not what the option says any more:
 * changed by hand, a callout, a swap, a place left open for leave. Read from
 * the rows themselves, so it is true whatever changed them, and goes away when
 * the change is undone. Null before the first generation, and on an empty
 * schedule.
 */
export function optionAppliedLine(scheduleId: string): string | null {
  const option = db
    .select()
    .from(scenario)
    .where(
      and(eq(scenario.scheduleId, scheduleId), eq(scenario.status, "selected")),
    )
    .get();
  const live = db
    .select()
    .from(assignment)
    .where(eq(assignment.scheduleId, scheduleId))
    .all()
    .filter((a) => isWorkingStatus(a.status));
  if (!option?.assignmentSnapshot?.length || live.length === 0) return null;
  const rows = (
    list: readonly {
      shiftId: string;
      staffId: string;
      isChargeNurse?: boolean;
    }[],
  ) =>
    list
      .map((a) => `${a.shiftId} ${a.staffId} ${!!a.isChargeNurse}`)
      .sort()
      .join();
  const same = rows(live) === rows(option.assignmentSnapshot);
  return `Option applied: ${option.name}${same ? "" : ", changed since"}`;
}
