import type {
  AssignmentDraft,
  SchedulerContext,
} from "@/lib/engine/scheduler/types";
import {
  buildTargets,
  isHomeStaff,
  isRegularStaff,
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
  /** the period target from buildTargets (FTE over the dates, less approved leave) */
  contractHours: number;
  /** hours of her working assignments inside the period */
  scheduledHours: number;
  /** scheduledHours - contractHours; positive means over contract */
  difference: number;
}

/**
 * Regular home staff with a target above 0 or any hours in the period, each
 * with the contract hours the generator aims at and the hours she holds,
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
      isChargeNurse: false,
      isOvertime: false,
      isFloat: false,
      floatFromUnit: null,
    });
  }

  // No prior-period seed: periodHours counts only dates inside the period.
  const state = buildStateFrom(drafts);
  const targets = buildTargets(context);
  const period = periodInfo(context);

  const rows: HoursAgainstContractRow[] = [];
  for (const s of context.staffList) {
    if (!isRegularStaff(s) || !isHomeStaff(s, context)) continue;
    const contractHours = targets.get(s.id) ?? 0;
    const scheduledHours = periodHours(s.id, state, period);
    if (contractHours <= 0 && scheduledHours <= 0) continue;
    rows.push({
      staffId: s.id,
      name: `${s.firstName} ${s.lastName}`,
      role: s.role,
      employmentType: s.employmentType,
      contractHours,
      scheduledHours,
      difference: scheduledHours - contractHours,
    });
  }
  rows.sort(
    (a, b) =>
      Math.abs(b.difference) - Math.abs(a.difference) ||
      a.name.localeCompare(b.name),
  );
  return rows;
}
