import type { ShiftInfo, StaffInfo } from "@/lib/engine/rules/types";
import type {
  AssignmentDraft,
  SchedulerContext,
  UnderstaffedShift,
} from "./types";
import { SchedulerState } from "./state";
import { getRejectionReasons, isICUUnit } from "./eligibility";
import { canBeCharge, canSupervise } from "@/lib/staffing/qualifications";
import { shiftNeed } from "@/lib/staffing/need";
import { computeCoverage, formatCounts } from "@/lib/staffing/coverage";
import { canFillPlace, type PlaceKind } from "@/lib/staffing/places";
import { roleLabel } from "@/lib/staffing/labels";

/**
 * One state holding `assignments` and, from the context, the outside rows (so
 * boundary rest/consecutive/60h checks stay valid) and the records of earlier
 * and later schedules (so runs of weekends are seen across both ends). Hand it the
 * context: a state made from the rows alone does not know the earlier weekends
 * (a test holds the scheduler to it). A bare list of outside rows is for tests.
 */
export function buildStateFrom(
  assignments: readonly AssignmentDraft[],
  context?:
    | Pick<
        SchedulerContext,
        "priorAssignments" | "fairnessHistory" | "laterWeekends"
      >
    | readonly AssignmentDraft[],
): SchedulerState {
  const { priorAssignments, fairnessHistory, laterWeekends } = isRows(context)
    ? {
        priorAssignments: context,
        fairnessHistory: undefined,
        laterWeekends: undefined,
      }
    : (context ?? {});
  const s = new SchedulerState();
  s.useHistory(fairnessHistory, laterWeekends);
  for (const a of assignments) s.addAssignment(a);
  for (const p of priorAssignments ?? []) s.addAssignment(p);
  return s;
}

const isRows = (x: unknown): x is readonly AssignmentDraft[] =>
  Array.isArray(x);

/** Prefix for reasons recorded against a place, e.g. "RN: ". */
export function placeLabel(place: PlaceKind): string {
  if (place === "rn") return "RN: ";
  if (place === "lvn") return `${roleLabel("LPN")}: `;
  if (place === "cna") return "CNA: ";
  return "Any role: ";
}

/** Summarise rejection reasons from up to 10 unassigned staff (de-duped, top 3). */
export function collectRejectionReasonsSummary(
  staff: StaffInfo[],
  shift: ShiftInfo,
  state: SchedulerState,
  context: SchedulerContext,
): string[] {
  const reasonCounts = new Map<string, number>();
  for (const s of staff.slice(0, 10)) {
    for (const reason of getRejectionReasons(s, shift, state, context)) {
      reasonCounts.set(reason, (reasonCounts.get(reason) ?? 0) + 1);
    }
  }
  // Return the most common reasons
  return [...reasonCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([r]) => r);
}

/** Reasons one short place on `shift` cannot be filled in `state`, each prefixed with the
 *  place label ("RN: ", "LVN: ", "CNA: ", "Any role: "). Never empty. */
export function placeShortReasons(
  place: PlaceKind,
  shift: ShiftInfo,
  state: SchedulerState,
  context: SchedulerContext,
): string[] {
  const label = placeLabel(place);
  const onShift = new Set(
    state.getShiftAssignments(shift.id).map((a) => a.staffId),
  );
  const qualifying = context.staffList.filter(
    (s) => s.isActive && canFillPlace(s.role, place),
  );
  if (qualifying.length === 0) return [`${label}no staff of this role`];

  const unassigned = qualifying.filter((s) => !onShift.has(s.id));
  if (unassigned.length === 0) {
    return [`${label}no more staff of this role available`];
  }

  const summary = collectRejectionReasonsSummary(
    unassigned,
    shift,
    state,
    context,
  );
  if (summary.length === 0) return [`${label}no eligible staff found`];
  return summary.map((r) => `${label}${r}`);
}

const PLACE_ORDER: readonly PlaceKind[] = ["rn", "lvn", "cna", "anyRole"];

/** A shift that requires a charge nurse and holds no flagged nurse who can be charge. */
export function isChargeMissing(
  shift: ShiftInfo,
  onShift: AssignmentDraft[],
  context: SchedulerContext,
): boolean {
  return (
    shift.requiresChargeNurse &&
    !onShift.some(
      (a) => a.isChargeNurse && canBeCharge(context.staffMap.get(a.staffId)),
    )
  );
}

/** An ICU/ER shift with staff on it but no RN who can supervise. */
export function isSupervisorMissing(
  shift: ShiftInfo,
  onShift: AssignmentDraft[],
  context: SchedulerContext,
): boolean {
  return (
    isICUUnit(shift.unit) &&
    onShift.length > 0 &&
    !onShift.some((a) => canSupervise(context.staffMap.get(a.staffId)))
  );
}

/**
 * In `assignments`: how many shifts that require a charge nurse hold a valid
 * one and how many do not, and how many ICU/ER shifts with staff hold an RN
 * who can supervise and how many do not. The same tests describeUnderstaffed
 * reports its missing charge and supervisor with.
 */
export function countCoverFlags(
  assignments: AssignmentDraft[],
  context: SchedulerContext,
): {
  chargeCovered: number;
  chargeMissing: number;
  supervisorCovered: number;
  supervisorMissing: number;
} {
  const state = buildStateFrom(assignments, context);
  let chargeCovered = 0;
  let chargeMissing = 0;
  let supervisorCovered = 0;
  let supervisorMissing = 0;
  for (const shift of context.shifts) {
    const onShift = state.getShiftAssignments(shift.id);
    if (shift.requiresChargeNurse) {
      if (isChargeMissing(shift, onShift, context)) chargeMissing++;
      else chargeCovered++;
    }
    if (isICUUnit(shift.unit) && onShift.length > 0) {
      if (isSupervisorMissing(shift, onShift, context)) supervisorMissing++;
      else supervisorCovered++;
    }
  }
  return { chargeCovered, chargeMissing, supervisorCovered, supervisorMissing };
}

/** Every shift that is short of a place, or misses a required charge nurse or an ICU/ER
 *  RN Level 4+ supervisor, described from `assignments` as they stand. */
export function describeUnderstaffed(
  assignments: AssignmentDraft[],
  context: SchedulerContext,
): UnderstaffedShift[] {
  const state = buildStateFrom(assignments, context);
  return context.shifts.flatMap((shift): UnderstaffedShift[] => {
    const sa = state.getShiftAssignments(shift.id);
    const need = shiftNeed(shift, { unitConfig: context.unitConfig });
    const coverage = computeCoverage(
      sa.map((a) => context.staffMap.get(a.staffId)?.role ?? ""),
      need,
    );
    const chargeMissing = isChargeMissing(shift, sa, context);
    const supervisorMissing = isSupervisorMissing(shift, sa, context);
    const isShort = coverage.shortTotal > 0;
    if (!isShort && !chargeMissing && !supervisorMissing) return [];

    const reasons: string[] = [];
    for (const place of PLACE_ORDER) {
      if (coverage.short[place] > 0) {
        reasons.push(...placeShortReasons(place, shift, state, context));
      }
    }
    if (chargeMissing) reasons.push("no eligible charge nurse");
    if (supervisorMissing) reasons.push("no RN Level 4+ supervisor");
    return [
      {
        shiftId: shift.id,
        date: shift.date,
        shiftType: shift.shiftType,
        unit: shift.unit,
        required: need.total,
        assigned: sa.length,
        ...(isShort ? { shortByRole: formatCounts(coverage.short) } : {}),
        reasons: [...new Set(reasons)],
      },
    ];
  });
}
