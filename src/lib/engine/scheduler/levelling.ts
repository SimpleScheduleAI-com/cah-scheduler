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
  isHomeStaff,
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
 * sum of regular targets (above 0) of that role. H counts each nurse's own
 * assignments only (outside rows are not counted); the targets are already
 * reduced by what each holds in other units. Per-diem and agency staff have
 * share 0. Every staff member of the context has an entry. Targets are 0 for
 * staff who are not the unit's own active staff (see isHomeStaff), so they add
 * nothing to T. `heldState` (optional) is a state that already holds
 * `assignments`, so a caller that has one does not build a second.
 */
export function buildShares(
  assignments: AssignmentDraft[],
  context: SchedulerContext,
  targets: Map<string, number>,
  heldState?: SchedulerState,
): Map<string, number> {
  const period = periodInfo(context);
  const state =
    heldState ?? buildStateFrom(assignments, context.priorAssignments);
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
 * charge assignment moves only to a nurse who canBeCharge; the move never makes
 * supervision worse (an ICU/ER shift that had an RN Level 4+ still has one, a
 * shift whose Level 1 had a Level 5 still has one; a shift that already lacked
 * either is not refused for that);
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
  const before = peopleOn(shift, state, context);
  if (!held) before.push(fromStaff);
  if (held) state.removeAssignment(assignment);
  try {
    if (
      state.getWeeklyHours(toStaff.id, shift.date) + shift.durationHours >
      40 + EPS
    )
      return false;
    if (
      !keepsSupervision(shift, before, [
        toStaff,
        ...peopleOn(shift, state, context),
      ])
    )
      return false;
    if (!withinContract(toStaff, shift, state, inputs.targets, inputs.period))
      return false;
    return passesHardRules(toStaff, shift, state, context);
  } finally {
    if (held) state.addAssignment(assignment);
  }
}

/** The staff on `shift` in `state`. */
function peopleOn(
  shift: ShiftInfo,
  state: SchedulerState,
  context: SchedulerContext,
): StaffInfo[] {
  const people: StaffInfo[] = [];
  for (const a of state.getShiftAssignments(shift.id)) {
    const s = context.staffMap.get(a.staffId);
    if (s) people.push(s);
  }
  return people;
}

/**
 * The move never makes supervision worse: it is refused only when the shift
 * met a condition before the move and would not after it. The conditions: an
 * ICU/ER shift has someone who canSupervise; a shift holding a Level 1 holds a
 * Level 5. Also used by replaceAgencyShifts.
 */
export function keepsSupervision(
  shift: ShiftInfo,
  before: StaffInfo[],
  after: StaffInfo[],
): boolean {
  if (
    isICUUnit(shift.unit) &&
    before.some((s) => canSupervise(s)) &&
    !after.some((s) => canSupervise(s))
  )
    return false;
  const precepted = (people: StaffInfo[]) =>
    !people.some((s) => s.icuCompetencyLevel === 1) ||
    people.some((s) => s.icuCompetencyLevel === 5);
  return !(precepted(before) && !precepted(after));
}

/**
 * Moves shifts from the nurse furthest above her share to the regular nurse of
 * the same role furthest below hers, while
 * their distances (hours minus share) differ by more than the shift moved,
 * until no allowed move is left or `maxMoves` (default: number of assignments)
 * is reached. Returns a new list; the input is not mutated. Never changes how
 * many people a shift holds. isOvertime flags are for the caller to recompute.
 *
 * Receivers are the unit's own active regular staff only (isHomeStaff).
 * Givers are anyone of the role holding hours in the period except agency: a
 * per-diem nurse or a nurse of another unit holding shifts here has share 0, so
 * her shifts go to under-scheduled home staff, never the other way. When the
 * giver holds more weekend-day shifts than the receiver, her weekend shifts are
 * tried first, otherwise her weekday ones, so levelling does not undo the
 * weekend sweep.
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
  const state = buildStateFrom(list, context.priorAssignments);
  const shares = buildShares(assignments, context, inputs.targets, state);
  const inList = new Set<AssignmentDraft>(list);

  const staffInPlay = context.staffList.filter(
    (s) => s.employmentType !== "agency",
  );
  // Weekend-day shifts held in the period, her outside ones (other units')
  // included: weekend equity counts what she works elsewhere. Only an order
  // heuristic here; the shifts moved are always this schedule's own (inList).
  const weekendCount = (staffId: string) =>
    state
      .getStaffAssignments(staffId)
      .filter(
        (a) =>
          (inList.has(a) ||
            (a.outside && a.date >= period.start && a.date <= period.end)) &&
          isWeekend(a.date),
      ).length;
  const hours = new Map<string, number>();
  for (const s of staffInPlay)
    hours.set(s.id, periodHours(s.id, state, period));
  const distance = (s: StaffInfo) =>
    (hours.get(s.id) ?? 0) - (shares.get(s.id) ?? 0);
  // Ties between equally distant nurses break by name, then id: ids are random
  // per import, so an id-only tie-break gave a re-imported hospital a
  // different schedule for the same seed.
  const byName = (a: StaffInfo, b: StaffInfo) =>
    a.lastName < b.lastName
      ? -1
      : a.lastName > b.lastName
        ? 1
        : a.firstName < b.firstName
          ? -1
          : a.firstName > b.firstName
            ? 1
            : a.id < b.id
              ? -1
              : a.id > b.id
                ? 1
                : 0;

  // A (giver, receiver) pair that failed is not retried until a move is made.
  const failed = new Set<string>();
  let moves = 0;

  while (moves < maxMoves) {
    let moved = false;
    const givers = staffInPlay
      .filter((s) => (hours.get(s.id) ?? 0) > 0)
      .sort((a, b) => distance(b) - distance(a) || byName(a, b));

    for (const giver of givers) {
      const giverDistance = distance(giver);
      const receivers = staffInPlay
        .filter(
          (s) =>
            isRegularStaff(s) &&
            isHomeStaff(s, context) &&
            s.role === giver.role &&
            s.id !== giver.id,
        )
        .sort((a, b) => distance(a) - distance(b) || byName(a, b));

      for (const receiver of receivers) {
        const gap = giverDistance - distance(receiver);
        if (gap <= period.shiftHours + EPS) break; // later receivers are closer
        const pair = `${giver.id}|${receiver.id}`;
        if (failed.has(pair)) continue;

        // Weekend-day shifts first when the giver holds more of them than the
        // receiver, weekday ones first otherwise; inside a group non-charge
        // before charge, then date order (the sort is stable).
        const weekendFirst = weekendCount(giver.id) > weekendCount(receiver.id);
        const rank = (a: AssignmentDraft) =>
          (isWeekend(a.date) === weekendFirst ? 0 : 2) +
          Number(a.isChargeNurse);
        const candidates = state
          .getStaffAssignments(giver.id)
          .filter((a) => inList.has(a))
          .sort((a, b) => rank(a) - rank(b));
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
