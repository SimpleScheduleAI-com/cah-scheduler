import { isWeekend } from "@/lib/date/week";
import type { StaffInfo } from "@/lib/engine/rules/types";
import type { CostPolicy, SchedulerContext } from "./types";
import { getWeekendId, type SchedulerState } from "./state";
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
 * A weekend counts as worked when either of its two days is, and the weekends
 * of earlier schedules count (`state.weekendRunWith`, which the
 * consecutive-weekends penalty in scoring.ts reads too). The maximum is the
 * unit's `maxConsecutiveWeekends`, 2 when the unit has no config, and read as
 * at least 1 (a maximum of 0 would keep every weekend shift with agency).
 */
export function handBackBreaksWeekendLimit(
  policy: CostPolicy,
  staff: StaffInfo,
  date: string,
  state: Pick<SchedulerState, "worksWeekend" | "weekendRunWith"> &
    Partial<Pick<SchedulerState, "getWeekendCount">>,
  context: Pick<SchedulerContext, "unitConfig">,
  belowContract?: (staff: StaffInfo) => boolean,
): boolean {
  if (policy !== "fairness" || !isRegularStaff(staff) || !isWeekend(date))
    return false;

  const over = newWeekendOver(staff.id, date, state, context);
  return over.run || (over.limit && !belowContract?.(staff));
}

/**
 * What a shift on `date` would do to a nurse's weekends: `limit` when it adds
 * a weekend past the unit's weekend limit for the period, `run` when it makes
 * more weekends in a row than the unit's maximum, the schedules before and
 * after counted. Neither on a weekday, or on the other day of a weekend the
 * nurse already works: that is no new weekend. Asked of regular nurses above,
 * and of the per-diem nurse who takes a shift past contract (past-contract.ts).
 */
export function newWeekendOver(
  staffId: string,
  date: string,
  state: Pick<SchedulerState, "worksWeekend" | "weekendRunWith"> &
    Partial<Pick<SchedulerState, "getWeekendCount">>,
  context: Pick<SchedulerContext, "unitConfig">,
): { limit: boolean; run: boolean } {
  const saturday = getWeekendId(date);
  if (!isWeekend(date) || state.worksWeekend(staffId, saturday))
    return { limit: false, run: false };
  const max = Math.max(1, context.unitConfig?.maxConsecutiveWeekends ?? 2);
  const limit = Math.max(1, context.unitConfig?.weekendShiftsRequired ?? 3);
  return {
    limit: (state.getWeekendCount?.(staffId) ?? 0) + 1 > limit,
    // Counting more than `max` weekends on either side cannot change the answer.
    run: state.weekendRunWith(staffId, saturday, max) > max,
  };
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
