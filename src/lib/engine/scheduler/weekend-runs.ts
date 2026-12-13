/**
 * The last step of every build: break runs of weekends in a row that are
 * longer than the unit allows (`maxConsecutiveWeekends`, default 2), by
 * exchanging shifts of the same length between nurses.
 *
 * Why a step of its own: the earlier steps see runs only through a soft
 * penalty or not at all, and levelling (which runs after the weekend sweep)
 * moves weekend shifts without looking at runs, so a build could end with a
 * nurse on four weekends in a row (docs/KNOWN-TRAPS.md). This step runs after
 * everything else that moves shifts, so what it leaves is what the manager
 * gets. Founder, 2026-12-13: "When we are talking about fairness, only think
 * about fairness. Cost can be secondary."
 *
 * What counts: runs of regular staff (`isRegularStaff`; per-diem and agency
 * choose their days and are not limited), with weekends worked in other
 * units' schedules and just outside the period counted (the context's
 * `priorAssignments`, the rows `weekend-limit.ts` reads), measured by
 * `weekend-run-facts.ts`, the one measure the fairness figures and the cards
 * also use.
 *
 * The moves, for a nurse over the maximum, giving up one of her weekends in
 * the run (the one that shortens her runs most, the middle first):
 *  - an exchange: a partner takes her weekend shift, she takes one of the
 *    partner's shifts: a weekday, or a weekend day (a weekend she already
 *    works, or one that does not lengthen a run; the guards and the
 *    objective decide);
 *  - a rotation: partner 1 takes her weekend shift, partner 2 takes one of
 *    partner 1's shifts, she takes one of partner 2's shifts (as above);
 *  - when she works both days of that weekend, two exchanges together (one
 *    per day), since giving one day alone leaves the weekend worked.
 * Every shift moved in one move has the same length, and none is on call, so
 * nobody's paid hours change. A partner may be anyone the hard rules allow,
 * agency and per-diem included: an agency nurse working the weekend while the
 * staff nurse works the agency nurse's weekday is a wanted move.
 *
 * Guards, under every policy; a move is taken only when all hold:
 *  - every nurse moved passes every hard rule (`passesHardRules`) for the
 *    shift she takes; a charge place goes only to a nurse who can be charge
 *    and stays a charge place; no shift loses its ICU/ER supervisor or its
 *    Level 1's preceptor (`keepsSupervision`); no shift's role shortfall
 *    grows (`worsensShortfall`), so each nurse is valid for her role in the
 *    place she takes;
 *  - nobody's hours over 40 in a week rise;
 *  - no week is pushed above a nurse's contract week (`weeklyContractHours`)
 *    or, for staff without a contract, her max-hours preference, unless it
 *    already was;
 *  - no nurse misses more preferences (`preferenceChecks`, the count behind
 *    the fairness figures);
 *  - a weekend-exempt nurse never takes a weekend shift;
 *  - no regular partner ends over the maximum, or, if she already was, with a
 *    longer run or more weekends over it;
 *  - no nurse ends with more weekend shifts than the most any regular nurse
 *    of her role held before the step (unless she holds no more than before);
 *  - under the "cost" policy dollars do not rise. Under "fairness" and
 *    "balanced" dollars take no part. (With equal lengths and no hours over
 *    40 added, dollars cannot rise anyway; the check states the rule.)
 *
 * Not built (docs/DECISIONS.md): booking a new agency shift so that a nurse
 * can drop a weekend, which would leave a regular nurse below her contract
 * hours. Runs that no move of these kinds (two-nurse exchanges, three-nurse
 * rotations, both-day exchanges) can break remain.
 *
 * Termination: a move is taken only when the objective (longest run over the
 * maximum, staff over it, weekends over it in all; `compareRunObjective`)
 * strictly improves. The objective is a triple of whole numbers, none below
 * 0, so it can fall only finitely many times and the loop ends; the move cap
 * (the number of assignments) is a second stop.
 */
import { getWeekStart, getWeekendId, isWeekend } from "@/lib/date/week";
import type { StaffInfo } from "@/lib/engine/rules/types";
import { preferenceChecks } from "@/lib/scenarios/preference-misses";
import { canBeCharge } from "@/lib/staffing/qualifications";
import { worsensShortfall } from "@/lib/staffing/places";
import { shiftNeed } from "@/lib/staffing/need";
import { OVERTIME_MULTIPLIER } from "@/lib/cost/labor-cost";
import type { AssignmentDraft, SchedulerContext, WeightProfile } from "./types";
import { passesHardRules } from "./eligibility";
import { buildStateFrom } from "./understaffed";
import { isRegularStaff, weeklyContractHours } from "./contract";
import { keepsSupervision } from "./levelling";
import { makeDraft } from "./repair";
import { recomputeOvertimeFlags } from "./local-search";
import {
  compareRunObjective,
  nurseRuns,
  runObjective,
  runsByStaff,
  weekendRunMaximum,
  type NurseRuns,
  type RunObjective,
} from "./weekend-run-facts";

const EPS = 1e-9;

export interface BreakWeekendRunsOptions {
  /** Called after each move taken, with the objective it leaves (tests). */
  onMove?: (objective: RunObjective) => void;
  /**
   * Called for each move refused, with the nurse over the maximum it was for,
   * the guard that refused it, and, when the move is known, a key naming it
   * (the same move refused again gives the same key) and whether it would
   * have strictly improved the objective had the guard let it through. A
   * measurement of what blocks a run counts each key once and looks at the
   * moves that would have helped. Refusals of a partner before any move is
   * formed (a weekend-exempt or busy partner) carry no move.
   */
  onRefused?: (
    staffId: string,
    reason: RefusalReason,
    move?: { key: string; helps: boolean },
  ) => void;
  /**
   * Most rotations and both-day exchanges looked at (each read by the guards
   * that need no state change, the ones that pass then tried in full), over
   * the whole call: the search bound, a safety stop. Exchanges of one shift
   * are not bounded. Default 150,000, the smallest round figure at which the
   * 12-week vacancy roster (Med-Surg, seed 1) finds every move the unbounded
   * search finds (100,000 and 125,000 left a nurse over); measured
   * 2026-12-13: at most 3.5 seconds per build there, the whole job 23.5
   * seconds (24.4 unbounded).
   */
  maxCompoundTries?: number;
}

/** The guard that refused a move. */
export type RefusalReason =
  | "hard rule"
  | "charge place"
  | "weekend-exempt"
  | "overtime"
  | "contract week"
  | "unequal length"
  | "preferences"
  | "weekend-shift ceiling"
  | "partner's run"
  | "supervision"
  | "role mix"
  | "dollars"
  | "not better"
  | "no partner shift"
  | "search bound";

/** One shift handed from its nurse to `to`. */
interface Transfer {
  row: AssignmentDraft;
  to: string;
}

const misses = (staff: StaffInfo, date: string, shiftType: string): number =>
  preferenceChecks(staff.preferences, date, shiftType).misses;

/** The run objective of a schedule: what the step lowers, read from the drafts and the context's outside rows. */
export function weekendRunObjective(
  assignments: readonly AssignmentDraft[],
  context: SchedulerContext,
): RunObjective {
  return runObjective(
    runsByStaff(
      assignments,
      context.priorAssignments ?? [],
      (id) => {
        const s = context.staffMap.get(id);
        return !!s && isRegularStaff(s);
      },
      weekendRunMaximum(context.unitConfig),
    ).values(),
  );
}

export function breakWeekendRuns(
  assignments: AssignmentDraft[],
  context: SchedulerContext,
  weights: Pick<WeightProfile, "costPolicy">,
  opts: BreakWeekendRunsOptions = {},
): AssignmentDraft[] {
  const max = weekendRunMaximum(context.unitConfig);
  const prior = context.priorAssignments ?? [];
  const staffOf = (id: string) => context.staffMap.get(id);
  const counted = (id: string): boolean => {
    const s = staffOf(id);
    return !!s && isRegularStaff(s);
  };

  // Quick exit: nobody over the maximum. The input itself is returned (as
  // when no move is found), so a caller can tell nothing changed.
  if (weekendRunObjective(assignments, context).staffOver === 0)
    return assignments;

  // Ties are broken by the roster's order, never by staff id: ids are random
  // (made at import), so an id order would make the result change from one
  // import of the same roster to the next.
  const order = new Map(context.staffList.map((s, i) => [s.id, i]));
  const rank = (id: string) => order.get(id) ?? Number.MAX_SAFE_INTEGER;
  // The nurse whose run the current search is for, and the move being
  // judged (for onRefused).
  let forNurse = "";
  let currentMove: Transfer[] | null = null;
  const refuse = (
    reason: RefusalReason,
    move: Transfer[] | null = currentMove,
  ): false => {
    if (opts.onRefused)
      opts.onRefused(
        forNurse,
        reason,
        move
          ? {
              key: move
                .map((t) => `${t.row.shiftId}:${t.row.staffId}>${t.to}`)
                .join("|"),
              helps: compareRunObjective(objectiveAfter(move), objective) < 0,
            }
          : undefined,
      );
    return false;
  };
  /** Judge `transfers` with `currentMove` set to them (for onRefused). */
  const judging = <T>(transfers: Transfer[], f: () => T): T => {
    const previous = currentMove;
    currentMove = transfers;
    try {
      return f();
    } finally {
      currentMove = previous;
    }
  };

  const list = [...assignments];
  const state = buildStateFrom(list, prior);
  const ownRows = (id: string) =>
    state.getStaffAssignments(id).filter((r) => !r.outside);

  const runsFromState = (id: string): NurseRuns | null => {
    const own = new Set<string>();
    const outside = new Set<string>();
    for (const r of state.getStaffAssignments(id)) {
      if (!isWeekend(r.date)) continue;
      (r.outside ? outside : own).add(getWeekendId(r.date));
    }
    return own.size > 0 ? nurseRuns(own, outside, max) : null;
  };

  const runs = new Map<string, NurseRuns>();
  for (const s of context.staffList) {
    if (!counted(s.id)) continue;
    const r = runsFromState(s.id);
    if (r) runs.set(s.id, r);
  }
  let objective = runObjective(runs.values());

  /** The objective `transfers` would leave, read without changing the state (onRefused only). */
  function objectiveAfter(transfers: Transfer[]): RunObjective {
    const next = new Map(runs);
    const ids = new Set(transfers.flatMap((t) => [t.row.staffId, t.to]));
    for (const id of ids) {
      if (!counted(id)) continue;
      const given = transfers
        .filter((t) => t.row.staffId === id)
        .map((t) => t.row);
      const got = transfers.filter((t) => t.to === id).map((t) => t.row);
      const own = new Set(
        [...ownRows(id).filter((r) => !given.includes(r)), ...got]
          .filter((r) => isWeekend(r.date))
          .map((r) => getWeekendId(r.date)),
      );
      const outside = new Set(
        state
          .getStaffAssignments(id)
          .filter((r) => r.outside && isWeekend(r.date))
          .map((r) => getWeekendId(r.date)),
      );
      if (own.size > 0) next.set(id, nurseRuns(own, outside, max));
      else next.delete(id);
    }
    return runObjective(next.values());
  }

  // The ceiling on weekend shifts: per role, the most any regular nurse held.
  const ceiling = new Map<string, number>();
  for (const s of context.staffList) {
    if (!isRegularStaff(s)) continue;
    const n = ownRows(s.id).filter((r) => isWeekend(r.date)).length;
    ceiling.set(s.role, Math.max(ceiling.get(s.role) ?? 0, n));
  }

  const weekHours = (rows: readonly AssignmentDraft[], week: string) =>
    rows
      .filter((r) => getWeekStart(r.date) === week)
      .reduce((sum, r) => sum + r.durationHours, 0);
  const missesOf = (staff: StaffInfo, rows: readonly AssignmentDraft[]) =>
    rows
      .filter((r) => !r.outside)
      .reduce((sum, r) => sum + misses(staff, r.date, r.shiftType), 0);
  const weekendShifts = (rows: readonly AssignmentDraft[]) =>
    rows.filter((r) => !r.outside && isWeekend(r.date)).length;

  /**
   * The partner's-run guard: a nurse within the maximum may not go over it; a
   * nurse already over may not get a longer run or more weekends over it.
   * (For the nurse whose run is being broken, the objective decides.)
   */
  const worseForPartner = (
    rb: NurseRuns | null | undefined,
    ra: NurseRuns,
  ): boolean =>
    (rb?.totalOver ?? 0) === 0
      ? ra.totalOver > 0
      : ra.longest > rb!.longest || ra.totalOver > rb!.totalOver;

  /** Every guard on one nurse, her rows before and after the move. */
  function nurseKeeps(
    staff: StaffInfo,
    before: readonly AssignmentDraft[],
    after: readonly AssignmentDraft[],
    weeks: readonly string[],
    received: readonly AssignmentDraft[],
  ): { refused: RefusalReason | null; premiumChange: number } {
    const fail = (refused: RefusalReason) => ({ refused, premiumChange: 0 });
    if (staff.weekendExempt && received.some((r) => isWeekend(r.date)))
      return fail("weekend-exempt");
    const cap = isRegularStaff(staff)
      ? weeklyContractHours(staff)
      : (staff.preferences?.maxHoursPerWeek ?? Infinity);
    let premiumChange = 0;
    for (const week of weeks) {
      const hb = weekHours(before, week);
      const ha = weekHours(after, week);
      const over = Math.max(0, ha - 40) - Math.max(0, hb - 40);
      if (over > EPS) return fail("overtime");
      if (ha > cap + EPS && ha > hb + EPS) return fail("contract week");
      premiumChange += over;
    }
    if (missesOf(staff, after) > missesOf(staff, before))
      return fail("preferences");
    const wb = weekendShifts(before);
    const wa = weekendShifts(after);
    if (wa > wb && wa > (ceiling.get(staff.role) ?? 0))
      return fail("weekend-shift ceiling");
    if (counted(staff.id)) {
      const rb = runs.get(staff.id) ?? null;
      const ra = runsFromState(staff.id);
      if (ra && worseForPartner(rb, ra)) return fail("partner's run");
    }
    return { refused: null, premiumChange };
  }

  /**
   * The nurse guards read from the state without changing it: what `attempt`
   * checks after applying the move, minus the hard rules and the shift
   * checks. Lets the search drop most candidates before it changes anything.
   */
  function quickKeeps(transfers: Transfer[]): boolean {
    return judging(transfers, () => quickKeepsOf(transfers));
  }
  function quickKeepsOf(transfers: Transfer[]): boolean {
    const gives = new Map<string, AssignmentDraft[]>();
    const gets = new Map<string, AssignmentDraft[]>();
    for (const t of transfers) {
      gives.set(t.row.staffId, [...(gives.get(t.row.staffId) ?? []), t.row]);
      gets.set(t.to, [...(gets.get(t.to) ?? []), t.row]);
    }
    for (const id of new Set([...gives.keys(), ...gets.keys()])) {
      const staff = staffOf(id);
      if (!staff) return refuse("hard rule");
      const g = gives.get(id) ?? [];
      const r = gets.get(id) ?? [];
      if (staff.weekendExempt && r.some((x) => isWeekend(x.date)))
        return refuse("weekend-exempt");
      const cap = isRegularStaff(staff)
        ? weeklyContractHours(staff)
        : (staff.preferences?.maxHoursPerWeek ?? Infinity);
      const hoursIn = (rows: AssignmentDraft[], week: string) =>
        rows
          .filter((x) => getWeekStart(x.date) === week)
          .reduce((sum, x) => sum + x.durationHours, 0);
      for (const week of new Set(
        [...g, ...r].map((x) => getWeekStart(x.date)),
      )) {
        const hb = state.getWeeklyHours(id, week);
        const ha = hb - hoursIn(g, week) + hoursIn(r, week);
        if (Math.max(0, ha - 40) > Math.max(0, hb - 40) + EPS)
          return refuse("overtime");
        if (ha > cap + EPS && ha > hb + EPS) return refuse("contract week");
      }
      const sum = (rows: AssignmentDraft[]) =>
        rows.reduce((n, x) => n + misses(staff, x.date, x.shiftType), 0);
      if (sum(r) > sum(g)) return refuse("preferences");
      const kept = ownRows(id).filter((x) => !g.includes(x));
      const wb = weekendShifts(ownRows(id));
      const wa = weekendShifts([...kept, ...r]);
      if (wa > wb && wa > (ceiling.get(staff.role) ?? 0))
        return refuse("weekend-shift ceiling");
      if (counted(id)) {
        const own = new Set(
          [...kept, ...r]
            .filter((x) => isWeekend(x.date))
            .map((x) => getWeekendId(x.date)),
        );
        if (own.size > 0) {
          const outside = new Set(
            state
              .getStaffAssignments(id)
              .filter((x) => x.outside && isWeekend(x.date))
              .map((x) => getWeekendId(x.date)),
          );
          const ra = nurseRuns(own, outside, max);
          if (worseForPartner(runs.get(id), ra)) return refuse("partner's run");
        }
      }
    }
    return true;
  }

  const people = (shiftId: string): StaffInfo[] =>
    state
      .getShiftAssignments(shiftId)
      .map((a) => staffOf(a.staffId))
      .filter((s): s is StaffInfo => !!s);

  /**
   * Try a move: apply it to the state, read every guard and the objective,
   * keep it when all hold and the objective strictly improves, otherwise put
   * the state back. True when kept.
   */
  function attempt(transfers: Transfer[]): boolean {
    return judging(transfers, () => attemptOf(transfers));
  }
  function attemptOf(transfers: Transfer[]): boolean {
    const length = transfers[0].row.durationHours;
    for (const t of transfers) {
      const taker = staffOf(t.to);
      if (!taker || !taker.isActive) return refuse("hard rule");
      if (!context.shiftMap.has(t.row.shiftId)) return refuse("hard rule");
      if (t.row.outside || t.row.shiftType === "on_call")
        return refuse("hard rule");
      if (Math.abs(t.row.durationHours - length) > EPS)
        return refuse("unequal length");
      if (t.row.isChargeNurse && !canBeCharge(taker))
        return refuse("charge place");
      if (isWeekend(t.row.date) && taker.weekendExempt)
        return refuse("weekend-exempt");
    }
    if (!quickKeeps(transfers)) return false;
    const moved = [...new Set(transfers.flatMap((t) => [t.row.staffId, t.to]))];
    const before = new Map(
      moved.map((id) => [id, [...state.getStaffAssignments(id)]]),
    );
    const shiftIds = [...new Set(transfers.map((t) => t.row.shiftId))];
    const peopleBefore = new Map(shiftIds.map((id) => [id, people(id)]));

    for (const t of transfers) state.removeAssignment(t.row);
    const added: AssignmentDraft[] = [];
    const undo = (reason: RefusalReason) => {
      for (const d of added) state.removeAssignment(d);
      for (const t of transfers) state.addAssignment(t.row);
      return refuse(reason);
    };

    for (const t of transfers) {
      const shift = context.shiftMap.get(t.row.shiftId)!;
      const taker = staffOf(t.to)!;
      if (state.getShiftAssignments(shift.id).some((a) => a.staffId === t.to))
        return undo("hard rule");
      if (!passesHardRules(taker, shift, state, context))
        return undo("hard rule");
      const draft = makeDraft(t.to, shift, t.row.isChargeNurse, state, context);
      state.addAssignment(draft);
      added.push(draft);
    }

    for (const id of shiftIds) {
      const shift = context.shiftMap.get(id)!;
      const b = peopleBefore.get(id)!;
      const a = people(id);
      if (!keepsSupervision(shift, b, a)) return undo("supervision");
      if (
        worsensShortfall(
          b.map((s) => s.role),
          a.map((s) => s.role),
          shiftNeed(shift, { unitConfig: context.unitConfig }),
        )
      )
        return undo("role mix");
    }

    const weeks = [...new Set(transfers.map((t) => getWeekStart(t.row.date)))];
    let dollars = 0;
    for (const id of moved) {
      const staff = staffOf(id)!;
      const received = added.filter((d) => d.staffId === id);
      const keeps = nurseKeeps(
        staff,
        before.get(id)!,
        state.getStaffAssignments(id),
        weeks,
        received,
      );
      if (keeps.refused) return undo(keeps.refused);
      const rate = context.hourlyRates?.get(id) ?? 0;
      dollars += (OVERTIME_MULTIPLIER - 1) * rate * keeps.premiumChange;
    }
    if (weights.costPolicy === "cost" && dollars > EPS) return undo("dollars");

    const next = new Map(runs);
    for (const id of moved) {
      if (!counted(id)) continue;
      const r = runsFromState(id);
      if (r) next.set(id, r);
      else next.delete(id);
    }
    const nextObjective = runObjective(next.values());
    if (compareRunObjective(nextObjective, objective) >= 0)
      return undo("not better");

    // Keep it.
    for (const id of moved) {
      if (next.has(id)) runs.set(id, next.get(id)!);
      else runs.delete(id);
    }
    transfers.forEach((t, i) => {
      list[list.indexOf(t.row)] = added[i];
    });
    objective = nextObjective;
    opts.onMove?.(objective);
    return true;
  }

  let compoundTries = opts.maxCompoundTries ?? 150_000;

  /**
   * Partners who may take a weekend shift, fewest weekend shifts first. A
   * weekend-exempt nurse, or one already working that day, is refused here.
   * (The filters below that drop a candidate before it is tried report the
   * same reasons to onRefused, so a measurement sees what blocks a run.)
   */
  const weekendTakers = (giver: string, date: string): StaffInfo[] =>
    context.staffList
      .filter((s) => s.id !== giver && s.isActive)
      .filter((s) =>
        s.weekendExempt
          ? refuse("weekend-exempt")
          : state.hasWorkedDate(s.id, date)
            ? refuse("hard rule")
            : true,
      )
      .map((s) => ({ s, w: weekendShifts(ownRows(s.id)) }))
      .sort((x, y) => x.w - y.w || rank(x.s.id) - rank(y.s.id))
      .map((x) => x.s);

  /** Can `staff` take `row` once `freed` rows are given up? Hard rules only; the state is restored. */
  function canTake(
    staff: StaffInfo,
    row: AssignmentDraft,
    freed: AssignmentDraft[],
  ): boolean {
    const shift = context.shiftMap.get(row.shiftId);
    if (!shift) return false;
    for (const f of freed) state.removeAssignment(f);
    try {
      return passesHardRules(staff, shift, state, context);
    } finally {
      for (const f of freed) state.addAssignment(f);
    }
  }

  /**
   * Rows of `holder` that `nurse` could take in place of `given` (cheap
   * filters only): weekday and weekend rows alike, since taking a shift on a
   * weekend she already works adds no weekend (the guards and the objective
   * judge the rest).
   */
  const partnerOffers = (
    nurse: StaffInfo,
    given: AssignmentDraft,
    holder: StaffInfo,
  ): AssignmentDraft[] =>
    ownRows(holder.id).filter(
      (b) =>
        b.shiftType !== "on_call" &&
        // A shift of the weekend she gives up would keep that weekend worked.
        !(
          isWeekend(b.date) && getWeekendId(b.date) === getWeekendId(given.date)
        ) &&
        Math.abs(b.durationHours - given.durationHours) <= EPS &&
        !state.hasWorkedDate(nurse.id, b.date) &&
        (!b.isChargeNurse || canBeCharge(nurse)) &&
        misses(nurse, b.date, b.shiftType) <=
          misses(nurse, given.date, given.shiftType),
    );

  /** Exchanges for one weekend row: the partner takes it, `nurse` takes one of the partner's rows. */
  function exchanges(
    nurse: StaffInfo,
    a: AssignmentDraft,
  ): { partner: StaffInfo; b: AssignmentDraft }[] {
    const out: { partner: StaffInfo; b: AssignmentDraft }[] = [];
    for (const p of weekendTakers(nurse.id, a.date)) {
      if (a.isChargeNurse && !canBeCharge(p)) {
        refuse("charge place");
        continue;
      }
      for (const b of partnerOffers(nurse, a, p)) {
        if (misses(p, a.date, a.shiftType) > misses(p, b.date, b.shiftType)) {
          refuse("preferences", [
            { row: a, to: p.id },
            { row: b, to: nurse.id },
          ]);
          continue;
        }
        out.push({ partner: p, b });
      }
    }
    return out;
  }

  function tryExchange(nurse: StaffInfo, a: AssignmentDraft): boolean {
    for (const { partner, b } of exchanges(nurse, a))
      if (
        attempt([
          { row: a, to: partner.id },
          { row: b, to: nurse.id },
        ])
      )
        return true;
    return false;
  }

  function tryRotation(nurse: StaffInfo, a: AssignmentDraft): boolean {
    // What `nurse` can take: rows of anyone, hard rules read with her
    // weekend row given up.
    const offers: AssignmentDraft[] = [];
    for (const holder of context.staffList) {
      if (holder.id === nurse.id) continue;
      for (const c of partnerOffers(nurse, a, holder))
        if (canTake(nurse, c, [a, c])) offers.push(c);
    }
    if (offers.length === 0) return refuse("no partner shift");
    for (const p1 of weekendTakers(nurse.id, a.date)) {
      if (a.isChargeNurse && !canBeCharge(p1)) {
        refuse("charge place");
        continue;
      }
      for (const b of ownRows(p1.id)) {
        if (
          b.shiftType === "on_call" ||
          Math.abs(b.durationHours - a.durationHours) > EPS
        )
          continue;
        if (misses(p1, a.date, a.shiftType) > misses(p1, b.date, b.shiftType)) {
          refuse("preferences");
          continue;
        }
        if (!canTake(p1, a, [a, b])) {
          refuse("hard rule");
          continue;
        }
        for (const c of offers) {
          const p2 = staffOf(c.staffId);
          if (!p2 || p2.id === p1.id || c === b) continue;
          if (isWeekend(b.date) && p2.weekendExempt) continue;
          if (b.isChargeNurse && !canBeCharge(p2)) continue;
          if (b.date !== c.date && state.hasWorkedDate(p2.id, b.date)) continue;
          if (
            misses(p2, b.date, b.shiftType) > misses(p2, c.date, c.shiftType)
          ) {
            refuse("preferences");
            continue;
          }
          const move = [
            { row: a, to: p1.id },
            { row: b, to: p2.id },
            { row: c, to: nurse.id },
          ];
          if (compoundTries-- <= 0) return refuse("search bound");
          if (!quickKeeps(move)) continue;
          if (attempt(move)) return true;
        }
      }
    }
    return false;
  }

  /** Both days of one weekend: an exchange for each day, taken together. */
  function tryBothDays(
    nurse: StaffInfo,
    a1: AssignmentDraft,
    a2: AssignmentDraft,
  ): boolean {
    const first = exchanges(nurse, a1).filter(
      (x) =>
        canTake(x.partner, a1, [a1, x.b]) && canTake(nurse, x.b, [a1, x.b]),
    );
    if (first.length === 0) return refuse("no partner shift");
    const second = exchanges(nurse, a2).filter(
      (x) =>
        canTake(x.partner, a2, [a2, x.b]) && canTake(nurse, x.b, [a2, x.b]),
    );
    for (const x of first)
      for (const y of second) {
        if (x.b === y.b || x.b.date === y.b.date) continue;
        const move = [
          { row: a1, to: x.partner.id },
          { row: a2, to: y.partner.id },
          { row: x.b, to: nurse.id },
          { row: y.b, to: nurse.id },
        ];
        if (compoundTries-- <= 0) return refuse("search bound");
        if (!quickKeeps(move)) continue;
        if (attempt(move)) return true;
      }
    return false;
  }

  /** One move for `nurse`, trying her weekends that shorten her runs most first. */
  function tryNurse(id: string): boolean {
    forNurse = id;
    const nurse = staffOf(id)!;
    const rows = state.getStaffAssignments(id);
    const own = new Set<string>();
    const outside = new Set<string>();
    for (const r of rows)
      if (isWeekend(r.date))
        (r.outside ? outside : own).add(getWeekendId(r.date));
    const current = runs.get(id)!;
    const sorted = [...new Set([...own, ...outside])].sort();
    const candidates = [...own]
      .filter((w) => !outside.has(w))
      .map((w) => {
        const without = new Set(own);
        without.delete(w);
        const r = nurseRuns(without, outside, max);
        // Distance from the middle of all her weekends' order, as a tie-break.
        const middle = (sorted.length - 1) / 2;
        return { w, r, dist: Math.abs(sorted.indexOf(w) - middle) };
      })
      .filter(
        ({ r }) =>
          r.longestOver < current.longestOver ||
          (r.longestOver === current.longestOver &&
            r.totalOver < current.totalOver),
      )
      .sort(
        (x, y) =>
          x.r.longestOver - y.r.longestOver ||
          x.r.totalOver - y.r.totalOver ||
          x.dist - y.dist ||
          x.w.localeCompare(y.w),
      );
    for (const { w } of candidates) {
      const given = rows.filter(
        (r) => !r.outside && isWeekend(r.date) && getWeekendId(r.date) === w,
      );
      if (given.length === 1) {
        if (tryExchange(nurse, given[0]) || tryRotation(nurse, given[0]))
          return true;
      } else if (given.length === 2) {
        if (tryBothDays(nurse, given[0], given[1])) return true;
      }
    }
    return false;
  }

  // In passes. A pass lists the nurses over the maximum, worst first, and
  // takes each in turn: while she is still over and a move for her is taken,
  // she is tried again; then the next nurse (skipped if another nurse's move
  // fixed her). A pass that makes no move ends the step. (Retrying, after
  // every move elsewhere, a nurse no move could help cost seconds on a 6-week
  // roster.)
  let moves = 0;
  const cap = assignments.length;
  for (let madeInPass = true; madeInPass && moves < cap;) {
    madeInPass = false;
    const over = [...runs]
      .filter(([, r]) => r.totalOver > 0)
      .sort(
        ([ia, a], [ib, b]) =>
          b.longestOver - a.longestOver ||
          b.totalOver - a.totalOver ||
          rank(ia) - rank(ib),
      )
      .map(([id]) => id);
    for (const id of over) {
      if (moves >= cap) break;
      // A move for another nurse may already have fixed this one.
      if ((runs.get(id)?.totalOver ?? 0) === 0) continue;
      while (
        moves < cap &&
        (runs.get(id)?.totalOver ?? 0) > 0 &&
        tryNurse(id)
      ) {
        moves++;
        madeInPass = true;
      }
    }
  }

  if (moves === 0) return assignments;
  const out = list.map((a) => ({ ...a }));
  recomputeOvertimeFlags(out, prior);
  return out;
}
