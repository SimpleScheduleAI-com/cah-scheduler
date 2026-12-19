import { isWeekend } from "@/lib/date/week";
import type { StaffInfo } from "@/lib/engine/rules/types";
import type { CostPolicy, SchedulerContext } from "./types";
import { addDays, getWeekendId, type SchedulerState } from "./state";
import {
  buildTargets,
  isRegularStaff,
  periodHours,
  periodInfo,
} from "./contract";

/**
 * True when `staff` must not be handed an agency nurse's shift on `date`:
 * the policy is "fairness", she is regular staff (full-time, part-time or
 * float: a per-diem or agency nurse offers her own days), the date is a
 * Saturday or Sunday, she does not already work that weekend, and with it
 * she would work more weekends in a row than the unit's maximum, or (1.27.0;
 * founder, 2026-12-19: "ideally fairness should have agency shifts
 * and no extra weekend shifts") more weekends than the unit's weekend limit
 * (`unitConfig.weekendShiftsRequired`, already scaled to the schedule by
 * `buildSchedulerContext`; 3 when the unit has none, read as at least 1),
 * counted by `state.getWeekendCount` when the state has it. The weekend
 * limit never refuses a nurse for whom `belowContract` says yes (1.27.0, the
 * coordinator's contract guard: agency for an extra weekend never leaves a
 * regular nurse below her contract hours for the period); the run maximum
 * still does.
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
  state: Pick<SchedulerState, "hasWorkedDate"> &
    Partial<Pick<SchedulerState, "getWeekendCount">>,
  context: Pick<SchedulerContext, "unitConfig">,
  belowContract?: (staff: StaffInfo) => boolean,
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

  const limit = Math.max(1, context.unitConfig?.weekendShiftsRequired ?? 3);
  if (
    state.getWeekendCount &&
    state.getWeekendCount(staffId) + 1 > limit &&
    !belowContract?.(staff)
  )
    return true;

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

/** Floating-point guard for hour comparisons. */
const EPS = 1e-9;

/**
 * For `handBackBreaksWeekendLimit`: is this regular nurse below her period
 * target on `state` (`periodHours` under `buildTargets`, the definition the
 * weekend hand-off and the Cost check use)? Per-diem and agency: never.
 */
export function belowContractOn(
  context: SchedulerContext,
): (staff: StaffInfo, state: SchedulerState) => boolean {
  const targets = buildTargets(context);
  const period = periodInfo(context);
  return (staff, state) =>
    isRegularStaff(staff) &&
    periodHours(staff.id, state, period) < (targets.get(staff.id) ?? 0) - EPS;
}
