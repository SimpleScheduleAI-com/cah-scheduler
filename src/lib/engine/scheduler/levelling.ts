/**
 * Levelling pass: the last step of generation. Moves shifts from the nurse
 * furthest above her share to the regular nurse of the same role furthest
 * below hers, whenever every rule still holds.
 *
 * Coverage always wins: a move only swaps one person for another of the same
 * role on the same shift, never adds overtime and never adds an agency shift,
 * so no place is emptied and no shortfall changes.
 */
import { isWeekend } from "@/lib/date/week";
import type { ShiftInfo, StaffInfo } from "@/lib/engine/rules/types";
import type { AssignmentDraft, SchedulerContext } from "./types";
import type { SchedulerState } from "./state";
import { passesHardRules, isICUUnit } from "./eligibility";
import { buildStateFrom } from "./understaffed";
import {
  isRegularStaff,
  periodHours,
  periodInfo,
  withinContract,
} from "./contract";
import { choiceInputs, shiftPreferenceFits, type ChoiceInputs } from "./choice";
import { makeDraft } from "./repair";
import { canBeCharge, canSupervise } from "@/lib/staffing/qualifications";

/** Floating-point guard for hour comparisons. */
const EPS = 1e-9;

/**
 * Share of the role's work each regular nurse should hold: target * min(1, H / T),
 * where H is the period hours now held by non-agency staff of her role and T the
 * sum of regular targets (above 0) of that role. Per-diem and agency staff have
 * share 0. Every staff member of the context has an entry.
 */
export function buildShares(
  assignments: AssignmentDraft[],
  context: SchedulerContext,
  targets: Map<string, number>,
): Map<string, number> {
  const period = periodInfo(context);
  const state = buildStateFrom(assignments, context.priorAssignments);
  const held = new Map<string, number>(); // role -> H
  const targetSum = new Map<string, number>(); // role -> T
  for (const staff of context.staffList) {
    if (staff.employmentType !== "agency") {
      held.set(
        staff.role,
        (held.get(staff.role) ?? 0) + periodHours(staff.id, state, period),
      );
    }
    const target = targets.get(staff.id) ?? 0;
    if (isRegularStaff(staff) && target > 0) {
      targetSum.set(staff.role, (targetSum.get(staff.role) ?? 0) + target);
    }
  }
  const shares = new Map<string, number>();
  for (const staff of context.staffList) {
    const target = targets.get(staff.id) ?? 0;
    const total = targetSum.get(staff.role) ?? 0;
    if (!isRegularStaff(staff) || target <= 0 || total <= 0) {
      shares.set(staff.id, 0);
      continue;
    }
    shares.set(
      staff.id,
      target * Math.min(1, (held.get(staff.role) ?? 0) / total),
    );
  }
  return shares;
}

/**
 * May `assignment` move from its nurse to `toStaff`? All must hold: same role;
 * toStaff passes every hard rule for the shift with the assignment's nurse
 * removed; toStaff stays within contract and has no overtime that week; a
 * charge assignment moves only to a nurse who canBeCharge; the shift keeps an
 * RN Level 4+ where it needs one and a Level 5 where it holds a Level 1;
 * toStaff is not weekend-exempt on a weekend shift; the move does not add a
 * shift-type mismatch (toStaff's preference fits, or the giver's did not).
 *
 * `state` must hold the assignment. It is changed during the test and restored
 * on every path (try/finally), so it is the same when the call returns.
 */
export function canMoveShift(
  assignment: AssignmentDraft,
  toStaff: StaffInfo,
  state: SchedulerState,
  context: SchedulerContext,
  inputs: ChoiceInputs,
): boolean {
  const fromStaff = context.staffMap.get(assignment.staffId);
  const shift = context.shiftMap.get(assignment.shiftId);
  if (!fromStaff || !shift) return false;

  // Cheap checks first: flags and string compares only.
  if (toStaff.id === fromStaff.id || toStaff.role !== fromStaff.role)
    return false;
  if (isWeekend(shift.date) && toStaff.weekendExempt) return false;
  if (assignment.isChargeNurse && !canBeCharge(toStaff)) return false;
  if (
    !shiftPreferenceFits(toStaff, shift) &&
    shiftPreferenceFits(fromStaff, shift)
  )
    return false;

  const held = state
    .getShiftAssignments(assignment.shiftId)
    .some((a) => a.staffId === assignment.staffId);
  if (held) state.removeAssignment(assignment);
  try {
    if (
      state.getWeeklyHours(toStaff.id, shift.date) + shift.durationHours >
      40 + EPS
    )
      return false;
    if (!keepsSupervision(shift, toStaff, state, context)) return false;
    if (!withinContract(toStaff, shift, state, inputs.targets, inputs.period))
      return false;
    return passesHardRules(toStaff, shift, state, context);
  } finally {
    if (held) state.addAssignment(assignment);
  }
}

/**
 * With the giver already out of `state`: an ICU/ER shift keeps an RN Level 4+
 * among the people left plus the receiver, and a shift holding a Level 1 holds
 * a Level 5.
 */
function keepsSupervision(
  shift: ShiftInfo,
  receiver: StaffInfo,
  state: SchedulerState,
  context: SchedulerContext,
): boolean {
  const after: StaffInfo[] = [receiver];
  for (const a of state.getShiftAssignments(shift.id)) {
    const s = context.staffMap.get(a.staffId);
    if (s) after.push(s);
  }
  if (isICUUnit(shift.unit) && !after.some((s) => canSupervise(s)))
    return false;
  if (
    after.some((s) => s.icuCompetencyLevel === 1) &&
    !after.some((s) => s.icuCompetencyLevel === 5)
  )
    return false;
  return true;
}

/**
 * Moves shifts from the nurse furthest above her share (per-diem staff count as
 * share 0) to the regular nurse of the same role furthest below hers, while
 * their distances (hours minus share) differ by more than the shift moved,
 * until no allowed move is left or `maxMoves` (default: number of assignments)
 * is reached. Returns a new list; the input is not mutated. Never changes how
 * many people a shift holds. isOvertime flags are for the caller to recompute.
 */
export function levelHours(
  assignments: AssignmentDraft[],
  context: SchedulerContext,
  opts?: { maxMoves?: number },
): AssignmentDraft[] {
  const maxMoves = opts?.maxMoves ?? assignments.length;
  const list = [...assignments];
  if (list.length === 0 || maxMoves <= 0) return list;

  const inputs = choiceInputs(context);
  const { period } = inputs;
  // Moves stay inside one role among non-agency staff, so H never changes and
  // the shares hold for the whole pass.
  const shares = buildShares(assignments, context, inputs.targets);
  const state = buildStateFrom(list, context.priorAssignments);
  const inList = new Set<AssignmentDraft>(list);

  const staffInPlay = context.staffList.filter(
    (s) => s.isActive && s.employmentType !== "agency",
  );
  const hours = new Map<string, number>();
  for (const s of staffInPlay)
    hours.set(s.id, periodHours(s.id, state, period));
  const distance = (s: StaffInfo) =>
    (hours.get(s.id) ?? 0) - (shares.get(s.id) ?? 0);
  const byId = (a: StaffInfo, b: StaffInfo) => (a.id < b.id ? -1 : 1);

  // A (giver, receiver) pair that failed is not retried until a move is made.
  const failed = new Set<string>();
  let moves = 0;

  while (moves < maxMoves) {
    let moved = false;
    const givers = staffInPlay
      .filter((s) => (hours.get(s.id) ?? 0) > 0)
      .sort((a, b) => distance(b) - distance(a) || byId(a, b));

    for (const giver of givers) {
      const giverDistance = distance(giver);
      const receivers = staffInPlay
        .filter((s) => isRegularStaff(s) && s.role === giver.role)
        .filter((s) => s.id !== giver.id)
        .sort((a, b) => distance(a) - distance(b) || byId(a, b));

      for (const receiver of receivers) {
        const gap = giverDistance - distance(receiver);
        if (gap <= period.shiftHours + EPS) break; // later receivers are closer
        const pair = `${giver.id}|${receiver.id}`;
        if (failed.has(pair)) continue;

        // Date order, non-charge assignments before charge ones.
        const candidates = state
          .getStaffAssignments(giver.id)
          .filter((a) => inList.has(a))
          .sort((a, b) => Number(a.isChargeNurse) - Number(b.isChargeNurse));
        let done = false;
        for (const a of candidates) {
          if (gap <= a.durationHours + EPS) continue;
          if (!canMoveShift(a, receiver, state, context, inputs)) continue;
          const shift = context.shiftMap.get(a.shiftId)!;
          state.removeAssignment(a);
          const draft = makeDraft(
            receiver.id,
            shift,
            a.isChargeNurse,
            state,
            context,
          );
          state.addAssignment(draft);
          list[list.indexOf(a)] = draft;
          inList.delete(a);
          inList.add(draft);
          hours.set(giver.id, (hours.get(giver.id) ?? 0) - a.durationHours);
          hours.set(
            receiver.id,
            (hours.get(receiver.id) ?? 0) + a.durationHours,
          );
          done = true;
          break;
        }
        if (done) {
          moved = true;
          moves++;
          failed.clear();
          break;
        }
        failed.add(pair);
      }
      if (moved) break;
    }
    if (!moved) break;
  }
  return list;
}
