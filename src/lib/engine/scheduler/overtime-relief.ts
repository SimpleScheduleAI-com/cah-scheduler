/**
 * Overtime relief (spec 5.1): removes overtime that a one-step or two-step
 * move can relieve. In every path that builds a schedule (generateSchedule,
 * and the Fairness and Cost candidates derived from Balanced in the runner)
 * it runs after the weekend sweep, before the agency pass, and then in turn
 * with levelling as the last step (levelAndRelieve, level-and-relieve.ts):
 * the agency pass can give a staff nurse an extra shift and levelling frees
 * nurses, so either can leave overtime a move would relieve. The final
 * schedule has none. On the derived Fairness candidate the first relief pass
 * is followed by replaceStaffOvertimeWithAgency (agency.ts), which hands the
 * staff overtime relief could not remove to agency where agency can take it,
 * and then by the agency pass. Both Cost candidates run it with the hourly
 * rates on their context, so the order of choice there is in dollars when
 * every taker has a rate.
 *
 * Why: on short-staffed rosters every overtime shift the generator produced
 * was a charge nurse's fourth shift of the week, made in construction and
 * never changed later. In one week Denise (charge-qualified) worked three
 * ordinary shifts on days when per-diem RNs who had offered those days went
 * unused; on Sunday the only charge nurse still allowed to work (rest,
 * consecutive days) was Carol, on her fourth shift. One per-diem shift earlier
 * in the week would have left Denise free to lead Sunday. The binding limits
 * are rest and consecutive days, not weekly hours, so every move here is
 * tested with the real hard-rule check (passesHardRules), never an estimate.
 *
 * A taker for an assignment is an active, non-agency nurse of the same role as
 * the nurse she replaces, not on the shift, whose week stays at 40 hours or
 * under with it (hours read from the state, so other units' shifts count), who
 * is not weekend-exempt on a weekend shift, who can be charge when the
 * assignment is the charge place, who passes passesHardRules with the replaced
 * assignment removed, and with whom keepsSupervision holds.
 *
 * For an overtime assignment, the nurse's own assignments in this schedule in
 * its Monday-to-Sunday week are tried, the flagged one first, then the others
 * in date order (outside rows are never moved). For each, a one-step move
 * first (a taker takes it), then a two-step move: nurse Y takes it as a taker
 * once one of Y's own assignments in the same week has gone to a taker Z. Z's
 * move is tested first, against the state as it is; Y's against the state
 * after it.
 *
 * An agency booking (an agency nurse's assignment not flagged overtime) gets
 * the same search on the booking itself, with the same takers, once no
 * overtime assignment has a move (final review I1): on a short roster
 * Fairness booked agency on a Sunday that a part-timer could take only as an
 * extra shift, while a per-diem nurse could have taken one of her weekdays.
 * Balanced reached that schedule only because its extra shift was overtime,
 * which this pass then relieved. Takers are never agency and end the week at
 * 40 hours or under, so such a move removes one agency row and adds no
 * overtime. It also covers a nurse freed by levelling, since the pass runs in
 * turn with levelling.
 *
 * The weekend limit (1.23.1): in this agency search only, a nurse is not a
 * taker when handBackBreaksWeekendLimit (weekend-limit.ts) says the shift would
 * put her past the unit's weekends in a row under the run's cost policy (only
 * "fairness" ever refuses, and only regular staff). In a two-step move it
 * applies to Y and to Z, each judged on the state her taker test reads, except
 * to Y when the shift she gives and the booking are the two days of one
 * weekend (her weekends do not change). Found on a stressed 12-week
 * Med-Surg roster: this search handed 24 of 25 agency shifts back to staff
 * and one charge nurse ended on 20 of 24 weekend days. Overtime moves (and an
 * agency row in overtime, tried with them) are never limited, and
 * relievableOvertime never applies it.
 *
 * A move is applied without any soft-penalty test: relieving overtime
 * outranks the soft scores. Among several takers the order of choice decides
 * (preferByCost with the run's policy, then narrowForCharge on the charge
 * place or narrowForPlace, then the first in staff-list order). In a two-step
 * move, Y is chosen that way among the nurses for whom a move exists (judged
 * on the hours she will hold: the assignment and the one she gives up out of
 * the state), her assignments are tried in date order, and Z is chosen among
 * the takers that leave Y a taker.
 *
 * It ends: every overtime move strictly lowers the total hours over 40 across
 * all nurses. The overtime nurse loses a shift of a week in which she is over
 * 40; Y and Z end that week at 40 or under (Z is tested before the overtime
 * nurse gives anything up, so she can never be Z). Every agency move removes
 * one agency row and does not raise the hours over 40 (the agency nurse only
 * loses hours; Y and Z end at 40 or under), and no move adds an agency row.
 */
import { isWeekend } from "@/lib/date/week";
import type { ShiftInfo, StaffInfo } from "@/lib/engine/rules/types";
import type { AssignmentDraft, SchedulerContext, WeightProfile } from "./types";
import { getWeekStart, type SchedulerState } from "./state";
import { passesHardRules } from "./eligibility";
import {
  choiceInputs,
  narrowForCharge,
  narrowForPlace,
  noOrdinaryMiss,
  preferByCost,
} from "./choice";
import { buildStateFrom } from "./understaffed";
import { makeDraft } from "./repair";
import { keepsSupervision } from "./levelling";
import { recomputeOvertimeFlags } from "./local-search";
import { canBeCharge } from "@/lib/staffing/qualifications";
import { belowContractOn, handBackBreaksWeekendLimit } from "./weekend-limit";

/** Floating-point guard for hour comparisons. */
const EPS = 1e-9;

/** One hand-over: the list's assignment at `index` goes to `staffId`. */
interface Step {
  index: number;
  staffId: string;
}

/**
 * Picks one of several takers (non-empty, in staff-list order) for `placed`;
 * `state` does not hold `placed`. Null: any will do (relievableOvertime only
 * asks whether a move exists), so searches stop at the first one found.
 */
type Pick =
  | ((
      takers: StaffInfo[],
      placed: AssignmentDraft,
      shift: ShiftInfo,
      state: SchedulerState,
    ) => StaffInfo)
  | null;

/**
 * A further test that refuses `s` as a taker for `shift`, judged on `state`
 * (which does not hold the assignment she would take). Given only for an
 * agency booking (relieveOvertime's agency loop); left out everywhere else.
 */
type Refuse = (
  s: StaffInfo,
  shift: ShiftInfo,
  state: SchedulerState,
) => boolean;

/**
 * The overtime assignments (as recomputeOvertimeFlags flags them) for which a
 * one-step or two-step move exists, in date order. Pure: the input list and
 * its assignments are not changed.
 */
export function relievableOvertime(
  assignments: AssignmentDraft[],
  context: SchedulerContext,
): AssignmentDraft[] {
  const list = assignments.map((a) => ({ ...a }));
  recomputeOvertimeFlags(list, context.priorAssignments ?? []);
  const state = buildStateFrom(list, context.priorAssignments);
  return overtimeIndices(list)
    .filter((i) => findMove(list, i, state, context, null) !== null)
    .map((i) => assignments[i]);
}

/**
 * Applies one-step and two-step moves, one at a time, until no overtime
 * assignment has one (relievableOvertime would return nothing) and no agency
 * booking has one either (overtime first, then agency). Returns a new
 * list; the input list and its assignments are not changed. isOvertime flags
 * are refreshed after each move; the caller recomputes them as after every
 * pass.
 */
export function relieveOvertime(
  assignments: AssignmentDraft[],
  context: SchedulerContext,
  weights: WeightProfile,
): AssignmentDraft[] {
  const list = assignments.map((a) => ({ ...a }));
  const prior = context.priorAssignments ?? [];
  const state = buildStateFrom(list, prior);
  const inputs = choiceInputs(context);
  const pick: Pick = (takers, placed, shift, without) => {
    const byCost = preferByCost(takers, shift, without, weights.costPolicy, {
      context,
      inputs,
    });
    const narrowed = placed.isChargeNurse
      ? narrowForCharge(
          byCost,
          shift,
          without,
          context,
          inputs,
          weights.costPolicy,
        )
      : narrowForPlace(byCost, shift, without, context, inputs);
    return narrowed[0];
  };
  // The agency loop's hand-backs only: under the fairness policy a staff nurse
  // does not take a weekend shift that puts her past the unit's weekends in a
  // row or (1.27.0) over its weekend limit (handBackBreaksWeekendLimit; never
  // refuses under the other policies).
  // A nurse below her period target is not refused for the weekend limit
  // (1.27.0; the run maximum still applies).
  const below = belowContractOn(context);
  const weekendLimit: Refuse = (s, shift, without) =>
    handBackBreaksWeekendLimit(
      weights.costPolicy,
      s,
      shift.date,
      without,
      context,
      (n) => below(n, without) && noOrdinaryMiss(n, shift),
    );

  for (;;) {
    recomputeOvertimeFlags(list, prior);
    let move: Step[] | null = null;
    for (const i of overtimeIndices(list)) {
      move = findMove(list, i, state, context, pick);
      if (move) break;
    }
    // Then the agency bookings (those not in overtime: an agency row in
    // overtime was tried above): the same one-step and two-step moves on the
    // booking itself, with the weekend limit on every taker.
    if (!move) {
      for (const i of agencyIndices(list, context)) {
        move = movesFor(list, i, state, context, pick, weekendLimit);
        if (move) break;
      }
    }
    if (!move) return list;
    for (const { index, staffId } of move) {
      const old = list[index];
      const shift = context.shiftMap.get(old.shiftId)!;
      state.removeAssignment(old);
      const draft = makeDraft(
        staffId,
        shift,
        old.isChargeNurse,
        state,
        context,
      );
      state.addAssignment(draft);
      list[index] = draft;
    }
  }
}

/** Indices of the flagged assignments, in date and start-time order. */
function overtimeIndices(list: AssignmentDraft[]): number[] {
  return list
    .map((_, i) => i)
    .filter((i) => list[i].isOvertime)
    .sort(
      (i, j) =>
        list[i].date.localeCompare(list[j].date) ||
        list[i].startTime.localeCompare(list[j].startTime),
    );
}

/** Indices of the agency nurses' assignments not flagged overtime, in date and start-time order. */
function agencyIndices(
  list: AssignmentDraft[],
  context: SchedulerContext,
): number[] {
  return list
    .map((_, i) => i)
    .filter(
      (i) =>
        !list[i].isOvertime &&
        !list[i].outside &&
        context.staffMap.get(list[i].staffId)?.employmentType === "agency",
    )
    .sort(
      (i, j) =>
        list[i].date.localeCompare(list[j].date) ||
        list[i].startTime.localeCompare(list[j].startTime),
    );
}

/** Indices of `staffId`'s own assignments in the week starting `week`, in date order. */
function ownInWeek(
  list: AssignmentDraft[],
  staffId: string,
  week: string,
): number[] {
  return list
    .map((_, i) => i)
    .filter(
      (i) =>
        list[i].staffId === staffId &&
        !list[i].outside &&
        getWeekStart(list[i].date) === week,
    )
    .sort(
      (i, j) =>
        list[i].date.localeCompare(list[j].date) ||
        list[i].startTime.localeCompare(list[j].startTime),
    );
}

/**
 * A move that relieves the overtime assignment at `index`: the hand-overs in
 * the order they are made, or null when none exists. `state` holds `list` and
 * is the same when the call returns.
 */
function findMove(
  list: AssignmentDraft[],
  index: number,
  state: SchedulerState,
  context: SchedulerContext,
  pick: Pick,
): Step[] | null {
  const flagged = list[index];
  const week = getWeekStart(flagged.date);
  const order = [
    index,
    ...ownInWeek(list, flagged.staffId, week).filter((i) => i !== index),
  ];
  for (const i of order) {
    const move = movesFor(list, i, state, context, pick);
    if (move) return move;
  }
  return null;
}

/**
 * The move that hands the assignment at `i` to someone else: one step, else
 * two steps in its week. Null when neither exists. `state` is unchanged.
 * `refuse`, when given, applies to every nurse who takes a shift in the move.
 */
function movesFor(
  list: AssignmentDraft[],
  i: number,
  state: SchedulerState,
  context: SchedulerContext,
  pick: Pick,
  refuse?: Refuse,
): Step[] | null {
  return (
    oneStep(list, i, state, context, pick, refuse) ??
    twoSteps(list, i, getWeekStart(list[i].date), state, context, pick, refuse)
  );
}

/** A taker takes the assignment at `i`. */
function oneStep(
  list: AssignmentDraft[],
  i: number,
  state: SchedulerState,
  context: SchedulerContext,
  pick: Pick,
  refuse?: Refuse,
): Step[] | null {
  const placed = list[i];
  const shift = context.shiftMap.get(placed.shiftId);
  if (!shift) return null;
  state.removeAssignment(placed);
  try {
    const found = takers(placed, shift, state, context, !pick, refuse);
    if (found.length === 0) return null;
    const taker = pick ? pick(found, placed, shift, state) : found[0];
    return [{ index: i, staffId: taker.id }];
  } finally {
    state.addAssignment(placed);
  }
}

/** Nurse Y takes the assignment at `i` once a taker Z has taken one of Y's. */
function twoSteps(
  list: AssignmentDraft[],
  i: number,
  week: string,
  state: SchedulerState,
  context: SchedulerContext,
  pick: Pick,
  refuse?: Refuse,
): Step[] | null {
  const placed = list[i];
  const shift = context.shiftMap.get(placed.shiftId);
  const replaced = context.staffMap.get(placed.staffId);
  if (!shift || !replaced) return null;

  const options: { y: StaffInfo; move: Step[] }[] = [];
  for (const y of context.staffList) {
    if (!mayTake(y, placed, shift, replaced)) continue;
    const move = freeAndTake(list, i, y, week, state, context, pick, refuse);
    if (!move) continue;
    options.push({ y, move });
    if (!pick) break;
  }
  if (options.length === 0) return null;
  if (!pick) return options[0].move;
  // Each Y is ranked on the hours she will hold: the assignment and every
  // option's given assignment (Y's own, the first hand-over) out of the state.
  const out: AssignmentDraft[] = [];
  try {
    for (const a of [placed, ...options.map((o) => list[o.move[0].index])]) {
      state.removeAssignment(a);
      out.push(a);
    }
    const y = pick(
      options.map((o) => o.y),
      placed,
      shift,
      state,
    );
    return options.find((o) => o.y === y)!.move;
  } finally {
    for (const a of out) state.addAssignment(a);
  }
}

/**
 * For nurse `y`: the first of her assignments in the week (date order) that a
 * taker Z can take so that `y` is then a taker for the assignment at `i`, as
 * the two hand-overs [Z's, y's]; null when there is none. `refuse` applies to
 * both, each on the state its taker test reads, except to y when she gives one
 * day of the booking's weekend for the other.
 */
function freeAndTake(
  list: AssignmentDraft[],
  i: number,
  y: StaffInfo,
  week: string,
  state: SchedulerState,
  context: SchedulerContext,
  pick: Pick,
  refuse?: Refuse,
): Step[] | null {
  const placed = list[i];
  const shift = context.shiftMap.get(placed.shiftId)!;
  const yHours = state.getWeeklyHours(y.id, shift.date);
  for (const j of ownInWeek(list, y.id, week)) {
    const given = list[j];
    const givenShift = context.shiftMap.get(given.shiftId);
    if (!givenShift) continue;
    if (yHours - given.durationHours + shift.durationHours > 40 + EPS) continue;
    // Y gives one weekend day and takes the other of the same weekend (both
    // are in this Monday-to-Sunday week): her weekends do not change, so the
    // refusing test is not applied to her. Z keeps it.
    const yRefuse =
      isWeekend(given.date) && isWeekend(shift.date) ? undefined : refuse;

    // When the two shifts differ, Z's move does not touch anything y's test
    // reads, so y is tested once, before looking for Z.
    if (given.shiftId !== placed.shiftId) {
      let yCan: boolean;
      state.removeAssignment(given);
      state.removeAssignment(placed);
      try {
        yCan = isTaker(y, placed, shift, state, context, yRefuse);
      } finally {
        state.addAssignment(placed);
        state.addAssignment(given);
      }
      if (!yCan) continue;
    }

    // Z's move first, against the state as it is (the overtime nurse still
    // holds her assignment); then y's against the state after it.
    state.removeAssignment(given);
    try {
      const zs = takers(
        given,
        givenShift,
        state,
        context,
        false,
        refuse,
      ).filter((z) => {
        const zDraft = makeDraft(
          z.id,
          givenShift,
          given.isChargeNurse,
          state,
          context,
        );
        state.addAssignment(zDraft);
        state.removeAssignment(placed);
        try {
          return isTaker(y, placed, shift, state, context, yRefuse);
        } finally {
          state.addAssignment(placed);
          state.removeAssignment(zDraft);
        }
      });
      if (zs.length === 0) continue;
      const z = pick ? pick(zs, given, givenShift, state) : zs[0];
      return [
        { index: j, staffId: z.id },
        { index: i, staffId: y.id },
      ];
    } finally {
      state.addAssignment(given);
    }
  }
  return null;
}

/** The taker conditions that read no state: flags, role and identity. */
function mayTake(
  s: StaffInfo,
  placed: AssignmentDraft,
  shift: ShiftInfo,
  replaced: StaffInfo,
): boolean {
  return (
    s.isActive &&
    s.employmentType !== "agency" &&
    s.role === replaced.role &&
    s.id !== replaced.id &&
    !(s.weekendExempt && isWeekend(shift.date)) &&
    (!placed.isChargeNurse || canBeCharge(s))
  );
}

/**
 * Is `s` a taker for `placed`? `state` must not hold `placed`. `refuse`, when
 * given, can still say no.
 */
function isTaker(
  s: StaffInfo,
  placed: AssignmentDraft,
  shift: ShiftInfo,
  state: SchedulerState,
  context: SchedulerContext,
  refuse?: Refuse,
): boolean {
  const replaced = context.staffMap.get(placed.staffId);
  if (!replaced || !mayTake(s, placed, shift, replaced)) return false;
  const others = state.getShiftAssignments(shift.id);
  if (others.some((x) => x.staffId === s.id)) return false;
  if (state.getWeeklyHours(s.id, shift.date) + shift.durationHours > 40 + EPS)
    return false;
  if (refuse?.(s, shift, state)) return false;
  const peopleNow = others
    .map((x) => context.staffMap.get(x.staffId))
    .filter((p): p is StaffInfo => !!p);
  if (!keepsSupervision(shift, [...peopleNow, replaced], [...peopleNow, s]))
    return false;
  return passesHardRules(s, shift, state, context);
}

/** The takers for `placed`, in staff-list order (the first only when `firstOnly`). */
function takers(
  placed: AssignmentDraft,
  shift: ShiftInfo,
  state: SchedulerState,
  context: SchedulerContext,
  firstOnly: boolean,
  refuse?: Refuse,
): StaffInfo[] {
  const found: StaffInfo[] = [];
  for (const s of context.staffList) {
    if (!isTaker(s, placed, shift, state, context, refuse)) continue;
    found.push(s);
    if (firstOnly) break;
  }
  return found;
}
