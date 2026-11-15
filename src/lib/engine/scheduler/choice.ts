/**
 * The one order in which candidates are preferred for a place.
 *
 * Used wherever the generator picks a new person: construction (greedy),
 * repair's direct fill and back-fill, and the overtime sweep's replacement
 * pass. Each step is a tier: the preferred group wins when it is not empty,
 * otherwise the step changes nothing, so a non-empty input never narrows to
 * nothing (coverage always wins: a preference is never a reason to leave a
 * place empty).
 *
 * Not called from isSwapValid, softPenalty or the local-search swap loop.
 */
import { isWeekend } from "@/lib/date/week";
import type { ShiftInfo, StaffInfo } from "@/lib/engine/rules/types";
import type { SchedulerContext } from "./types";
import type { SchedulerState } from "./state";
import {
  buildTargets,
  periodInfo,
  withinContract,
  type PeriodInfo,
} from "./contract";

/** Per-generation inputs, built once per call and reused for every place. */
export interface ChoiceInputs {
  targets: Map<string, number>;
  period: PeriodInfo;
}

export function choiceInputs(context: SchedulerContext): ChoiceInputs {
  return { targets: buildTargets(context), period: periodInfo(context) };
}

/** True when the nurse prefers this shift type or has no preference ("any" or none). */
export function shiftPreferenceFits(
  staff: StaffInfo,
  shift: ShiftInfo,
): boolean {
  const preferred = staff.preferences?.preferredShift;
  return !preferred || preferred === "any" || preferred === shift.shiftType;
}

/** The preferred group when it is not empty, otherwise the list as given. */
function tier(list: StaffInfo[], keep: (s: StaffInfo) => boolean): StaffInfo[] {
  const preferred = list.filter(keep);
  return preferred.length > 0 ? preferred : list;
}

/**
 * The no-overtime preference, written once: candidates whose week stays at or
 * under 40 hours with this shift, when there are any; otherwise the list as
 * given (coverage wins: overtime is used only when nobody else can work).
 */
export function preferNoOvertime(
  candidates: StaffInfo[],
  shift: ShiftInfo,
  state: SchedulerState,
): StaffInfo[] {
  return tier(
    candidates,
    (s) => state.getWeeklyHours(s.id, shift.date) + shift.durationHours <= 40,
  );
}

/**
 * Narrows `candidates` (already hard-rule eligible and already inside one role
 * tier) by the design's four preferences, in order: weekend-exempt staff last
 * on weekend shifts, within contract, shift preference fits, and charge-
 * qualified nurses held back only when one is already on the shift.
 */
export function narrowForPlace(
  candidates: StaffInfo[],
  shift: ShiftInfo,
  state: SchedulerState,
  context: SchedulerContext,
  inputs: ChoiceInputs,
): StaffInfo[] {
  if (candidates.length <= 1) return candidates;
  let list = candidates;

  if (isWeekend(shift.date)) {
    list = tier(list, (s) => !s.weekendExempt);
  }
  list = tier(list, (s) =>
    withinContract(s, shift, state, inputs.targets, inputs.period),
  );
  list = tier(list, (s) => shiftPreferenceFits(s, shift));

  const chargeAlready = state
    .getShiftAssignments(shift.id)
    .some((a) => context.staffMap.get(a.staffId)?.isChargeNurseQualified);
  if (chargeAlready) {
    list = tier(list, (s) => !s.isChargeNurseQualified);
  }
  return list;
}

/**
 * The same for the charge place: no overtime, within contract, shift
 * preference fits, Level 5 before Level 4.
 */
export function narrowForCharge(
  candidates: StaffInfo[],
  shift: ShiftInfo,
  state: SchedulerState,
  _context: SchedulerContext,
  inputs: ChoiceInputs,
): StaffInfo[] {
  if (candidates.length <= 1) return candidates;
  let list = candidates;

  list = preferNoOvertime(list, shift, state);
  list = tier(list, (s) =>
    withinContract(s, shift, state, inputs.targets, inputs.period),
  );
  list = tier(list, (s) => shiftPreferenceFits(s, shift));
  list = tier(list, (s) => s.icuCompetencyLevel === 5);
  return list;
}
