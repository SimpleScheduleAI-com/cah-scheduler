import type {
  AssignmentDraft,
  SchedulerContext,
} from "@/lib/engine/scheduler/types";
import {
  buildTargets,
  isHomeStaff,
  isRegularStaff,
  outsidePeriodHours,
  periodHours,
  periodInfo,
} from "@/lib/engine/scheduler/contract";
import { buildStateFrom } from "@/lib/engine/scheduler/understaffed";
import { isWorkingStatus } from "./load";

/** One nurse's period hours against her contract, for the schedule page. */
export interface HoursAgainstContractRow {
  staffId: string;
  name: string;
  /** stored role ("RN" | "LPN" | "CNA"); the page shows it through roleLabel */
  role: string;
  employmentType: string;
  /** the period target from buildTargets (FTE over the dates, less approved
   *  leave, less the hours she holds in other units' schedules in the period) */
  contractHours: number;
  /** hours of her working assignments inside the period */
  scheduledHours: number;
  /** scheduledHours - contractHours; positive means over contract */
  difference: number;
  /** hours she holds in other units' schedules inside the period; present
   *  only when above 0 (the page shows "N h in other units") */
  hoursInOtherUnits?: number;
}

/** The working rows of a schedule in the scheduler's shape. */
export function workingDrafts(
  context: Pick<SchedulerContext, "shiftMap">,
  assignments: readonly {
    shiftId: string;
    staffId: string;
    status: string;
    isChargeNurse?: boolean;
  }[],
): AssignmentDraft[] {
  const drafts: AssignmentDraft[] = [];
  for (const a of assignments) {
    if (!isWorkingStatus(a.status)) continue;
    const shift = context.shiftMap.get(a.shiftId);
    if (!shift) continue;
    drafts.push({
      shiftId: shift.id,
      staffId: a.staffId,
      date: shift.date,
      shiftType: shift.shiftType,
      startTime: shift.startTime,
      endTime: shift.endTime,
      durationHours: shift.durationHours,
      unit: shift.unit,
      isChargeNurse: a.isChargeNurse ?? false,
      isOvertime: false,
      isFloat: false,
      floatFromUnit: null,
    });
  }
  return drafts;
}

/**
 * The hours anybody holds in this schedule, by the function behind the hours
 * against contract; for per-diem and agency staff too, who have no contract row.
 */
export function hoursInSchedule(
  context: SchedulerContext,
  assignments: readonly { shiftId: string; staffId: string; status: string }[],
): (staffId: string) => number {
  // No outside rows in this state: periodHours counts only this schedule's own
  // rows, and the hours in other units come from the context.
  const state = buildStateFrom(workingDrafts(context, assignments));
  const period = periodInfo(context);
  return (staffId) => periodHours(staffId, state, period);
}

/**
 * Regular home staff with a target above 0, hours in the period or hours in
 * other units, each with the contract hours the generator aims at (reduced by
 * what she holds in other units) and the hours she holds here,
 * largest absolute difference first. Per-diem, agency and other-unit nurses are
 * not listed.
 *
 * `assignments` are the schedule's rows (any status); only working ones count.
 * The context is the generator's own (buildSchedulerContext), the targets come
 * from buildTargets and the hours from one SchedulerState, so the list agrees
 * with what the generator measured.
 */
export function hoursAgainstContract(
  context: SchedulerContext,
  assignments: { shiftId: string; staffId: string; status: string }[],
): HoursAgainstContractRow[] {
  const hoursOf = hoursInSchedule(context, assignments);
  const targets = buildTargets(context);
  const period = periodInfo(context);

  const rows: HoursAgainstContractRow[] = [];
  for (const s of context.staffList) {
    if (!isRegularStaff(s) || !isHomeStaff(s, context)) continue;
    const contractHours = targets.get(s.id) ?? 0;
    const scheduledHours = hoursOf(s.id);
    const otherUnits = outsidePeriodHours(s.id, context, period);
    if (contractHours <= 0 && scheduledHours <= 0 && otherUnits <= 0) continue;
    rows.push({
      staffId: s.id,
      name: `${s.firstName} ${s.lastName}`,
      role: s.role,
      employmentType: s.employmentType,
      contractHours,
      scheduledHours,
      difference: scheduledHours - contractHours,
      ...(otherUnits > 0 ? { hoursInOtherUnits: otherUnits } : {}),
    });
  }
  rows.sort(
    (a, b) =>
      Math.abs(b.difference) - Math.abs(a.difference) ||
      a.name.localeCompare(b.name),
  );
  return rows;
}
