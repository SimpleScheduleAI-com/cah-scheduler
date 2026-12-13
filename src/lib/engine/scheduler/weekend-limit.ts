import { isWeekend } from "@/lib/date/week";
import type { StaffInfo } from "@/lib/engine/rules/types";
import type { CostPolicy, SchedulerContext } from "./types";
import { addDays, getWeekendId, type SchedulerState } from "./state";
import { isRegularStaff } from "./contract";

/**
 * True when `staff` must not be handed an agency nurse's shift on `date`:
 * the policy is "fairness", she is regular staff (full-time, part-time or
 * float: a per-diem or agency nurse offers her own days), the date is a
 * Saturday or Sunday, she does not already work that weekend, and with it
 * she would work more weekends in a row than the unit's maximum.
 *
 * A weekend counts as worked when either of its two days is (the same reading
 * as the consecutive-weekends penalty in scoring.ts). The maximum is the
 * unit's `maxConsecutiveWeekends`, 2 when the unit has no config, and read as
 * at least 1 (a maximum of 0 would keep every weekend shift with agency).
 */
export function handBackBreaksWeekendLimit(
  policy: CostPolicy,
  staff: StaffInfo,
  date: string,
  state: Pick<SchedulerState, "hasWorkedDate">,
  context: Pick<SchedulerContext, "unitConfig">,
): boolean {
  if (policy !== "fairness" || !isRegularStaff(staff) || !isWeekend(date))
    return false;

  const staffId = staff.id;
  const max = Math.max(1, context.unitConfig?.maxConsecutiveWeekends ?? 2);
  const worksWeekend = (saturday: string): boolean =>
    state.hasWorkedDate(staffId, saturday) ||
    state.hasWorkedDate(staffId, addDays(saturday, 1));

  const saturday = getWeekendId(date);
  if (worksWeekend(saturday)) return false;

  // Counting more than `max` weekends on either side cannot change the answer.
  let run = 1;
  for (let i = 1; i <= max && worksWeekend(addDays(saturday, -7 * i)); i++) {
    run++;
  }
  for (let i = 1; i <= max && worksWeekend(addDays(saturday, 7 * i)); i++) {
    run++;
  }
  return run > max;
}
