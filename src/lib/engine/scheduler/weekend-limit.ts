import { isWeekend } from "@/lib/date/week";
import type { CostPolicy, SchedulerContext } from "./types";
import { addDays, getWeekendId, type SchedulerState } from "./state";

/**
 * True when `staffId` must not be handed an agency nurse's shift on `date`:
 * the policy is "fairness", the date is a Saturday or Sunday, she does not
 * already work that weekend, and with it she would work more weekends in a
 * row than the unit's maximum.
 *
 * A weekend counts as worked when either of its two days is (the same reading
 * as the consecutive-weekends penalty in scoring.ts). The maximum is the
 * unit's `maxConsecutiveWeekends`, 2 when the unit has no config.
 */
export function handBackBreaksWeekendLimit(
  policy: CostPolicy,
  staffId: string,
  date: string,
  state: Pick<SchedulerState, "hasWorkedDate">,
  context: Pick<SchedulerContext, "unitConfig">,
): boolean {
  if (policy !== "fairness" || !isWeekend(date)) return false;

  const max = context.unitConfig?.maxConsecutiveWeekends ?? 2;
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
