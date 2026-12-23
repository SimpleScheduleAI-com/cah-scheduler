/**
 * Two passes that move a shift between a staff nurse and an agency nurse,
 * and (1.27.0, Fairness builds only) handOffExtraWeekends, which gives a
 * weekend of a regular nurse over the weekend limit to per-diem, other staff
 * or agency; its own doc comment at the end of the file has the details.
 *
 * replaceAgencyShifts, the agency pass: gives an agency shift to a free nurse
 * when the generator's own order of choice prefers her to the agency nurse.
 * Runs once, after overtime relief and before levelling and relief in turn
 * (levelAndRelieve), in every path that builds a schedule (generateSchedule,
 * and the Fairness and Cost candidates derived from Balanced in the runner).
 *
 * replaceStaffOvertimeWithAgency, its mirror: gives a staff nurse's overtime
 * shift (not a charge place) to an agency nurse who can take it at 40 hours or
 * under, with no soft-penalty test. Called only on the Fairness candidate
 * derived from Balanced (runner.ts), between overtime relief and the agency
 * pass, and (1.34.1) as the last step of both Fairness builds, there with the
 * charge places too: under Fairness nobody is asked to stay while agency can
 * work. Its own doc comment below has the details.
 *
 * The rest of this header is about the agency pass.
 *
 * Why: construction treats agency as a last resort (a heavy soft penalty), but
 * the steps after it change who is free (local search and the sweeps move
 * shifts between nurses, and may move an agency booking to another date), and
 * no step looked at agency shifts again. Found on a 12-week Med-Surg schedule
 * with four RNs on leave: the weekend sweep carried an agency booking from the
 * short leave week onto a normal Saturday where two per-diem RNs had offered
 * to work.
 *
 * The decision follows construction for one place. Candidates are every
 * active nurse of the same role who could take the shift without passing
 * OVERTIME_BEFORE_AGENCY_MAX_HOURS (one extra shift), passes every hard rule
 * with the booking removed, can be charge when the place is the charge place,
 * and keeps supervision and a charge-capable nurse (keepsCover), plus the agency nurse herself. The
 * cost order (preferByCost, in the order of the variant's cost policy) keeps
 * the cheapest group: under "balanced" a staff nurse with no overtime, then one
 * working an extra shift, both before agency; under "fairness" agency comes
 * before the extra shift. Inside it the
 * charge place is narrowed with narrowForCharge, any other with
 * narrowForPlace, and the variant's softPenalty picks; when the pick is not the
 * agency nurse, the shift is hers. Same role only: an agency RN in an LVN or
 * CNA place is not offered to an LVN or CNA. Coverage never changes: one person
 * replaces another on the same shift.
 *
 * Under "cost" with rates (context.hourlyRates), the 48-hour filter is dropped
 * when the agency nurse and every staff candidate have a rate (dollarRatesFor):
 * the cost order is then in dollars (preferByCost), so a nurse within contract
 * still comes first and otherwise the cheapest shift wins, which is how a nurse
 * at 48 hours ($810) can take an agency shift ($1,020). Every other guard
 * stays.
 *
 * The weekend limit (1.23.1): a staff nurse is not a candidate when
 * handBackBreaksWeekendLimit (weekend-limit.ts) says the shift would put her
 * past the unit's weekends in a row, or (1.27.0) over its weekend limit,
 * under the variant's cost policy (only "fairness" ever refuses, and only
 * regular staff): on the Fairness builds a weekend shift stays with agency
 * rather than give one regular nurse more weekends in a row, or more
 * weekends, than the unit allows. Not applied when the booking is
 * overtime for the agency nurse, read from her hours in the state (the flags
 * are not refreshed inside this loop): overtime comes before weekends.
 *
 * After levelling: levelling runs after this pass and can free a nurse who
 * could now take an agency shift. This pass is not run again; relieveOvertime,
 * which runs in turn with levelling (levelAndRelieve), searches every agency
 * booking for a one-step or two-step move to nurses who stay at 40 hours or
 * under, so a freed nurse is found there.
 */
import type { ShiftInfo, StaffInfo } from "@/lib/engine/rules/types";
import type { AssignmentDraft, SchedulerContext, WeightProfile } from "./types";
import { getWeekStart, isWeekend } from "@/lib/date/week";
import {
  splitMisses,
  weekendDayOffMiss,
} from "@/lib/scenarios/preference-misses";
import {
  buildTargets,
  isRegularStaff,
  periodHours,
  periodInfo,
  withinContract,
} from "./contract";
import { hasWeekendRoom, noOrdinaryMiss } from "./choice";
import { addDays } from "./state";
import {
  overLimit,
  weekendLimitFacts,
  weekendOf,
  weekendsByStaff,
} from "./weekends-worked";
import {
  countsForTurnarounds,
  quickTurnaroundCount,
} from "./quick-turnarounds";
import { passesHardRules } from "./eligibility";
import {
  OVERTIME_BEFORE_AGENCY_MAX_HOURS,
  choiceInputs,
  dollarRatesFor,
  narrowForCharge,
  narrowForPlace,
  preferByCost,
} from "./choice";
import { softPenalty } from "./scoring";
import { buildStateFrom } from "./understaffed";
import { makeDraft } from "./repair";
import { keepsChargeNurse } from "./charge-flag";
import { weekendTargets } from "./weekend-fair-number";
import { keepsSupervision } from "./levelling";
import { canBeCharge } from "@/lib/staffing/qualifications";
import { recomputeOvertimeFlags } from "./local-search";
import { belowContractOn, handBackBreaksWeekendLimit } from "./weekend-limit";

/**
 * One person replaces another on `shift`: its supervision stays, and so does a
 * nurse who can be charge (1.34.2). Every hand-over in this file asks it.
 */
const keepsCover = (
  shift: ShiftInfo,
  before: StaffInfo[],
  after: StaffInfo[],
): boolean =>
  keepsSupervision(shift, before, after) &&
  keepsChargeNurse(shift, before, after);

/** Floating-point guard for hour comparisons. */
const EPS = 1e-9;

/** A week's hours above this are overtime (the same line as the flags). */
const WEEK_HOURS = 40;

/**
 * Returns a new list in which each agency assignment, in date order, is given
 * to the nurse the order of choice prefers, when that is not the agency nurse.
 * The input is not mutated. isOvertime flags are for the caller to recompute.
 */
export function replaceAgencyShifts(
  assignments: AssignmentDraft[],
  context: SchedulerContext,
  weights: WeightProfile,
): AssignmentDraft[] {
  const list = [...assignments];
  const isAgency = (staffId: string) =>
    context.staffMap.get(staffId)?.employmentType === "agency";
  const agencyIndices = list
    .map((_, i) => i)
    .filter((i) => isAgency(list[i].staffId))
    .sort(
      (i, j) =>
        list[i].date.localeCompare(list[j].date) ||
        list[i].startTime.localeCompare(list[j].startTime),
    );
  if (agencyIndices.length === 0) return list;

  const state = buildStateFrom(list, context);
  const inputs = choiceInputs(context);
  const holidays = context.publicHolidays.map((h) => h.date);
  const owedWeekends = weekendTargets(context);

  const below = belowContractOn(context);

  /**
   * The kinder way for a nurse below her period target whom only the weekend
   * limit keeps off an agency weekend shift (1.27.0): the first agency
   * weekday booking, in date order, that she can take at 40 hours or under
   * that week, with every hard rule, charge and supervision kept, missing
   * none of her ordinary preferences and adding no quick turnaround (the
   * hand-off's guards), is hers. True when she got one. The state holds the
   * list, booking under judgement removed.
   */
  const giveWeekdayInstead = (s: StaffInfo): boolean => {
    for (const j of agencyIndices) {
      const d = list[j];
      if (d.outside || isWeekend(d.date)) continue;
      const holder = context.staffMap.get(d.staffId);
      const dShift = context.shiftMap.get(d.shiftId);
      if (!holder || holder.employmentType !== "agency" || !dShift) continue;
      if (holder.role !== s.role) continue;
      if (d.isChargeNurse && !canBeCharge(s)) continue;
      if (
        state.getWeeklyHours(s.id, dShift.date) + dShift.durationHours >
        WEEK_HOURS + EPS
      )
        continue;
      if (
        splitMisses(
          s.preferences,
          dShift.date,
          dShift.shiftType,
          isRegularStaff(s) && !s.weekendExempt,
        ).ordinary > 0
      )
        continue;
      if (countsForTurnarounds(s)) {
        const mine = state.getStaffAssignments(s.id);
        const row = { ...d, staffId: s.id };
        if (quickTurnaroundCount([...mine, row]) > quickTurnaroundCount(mine))
          continue;
      }
      state.removeAssignment(d);
      const others = state.getShiftAssignments(d.shiftId);
      const people = others
        .map((x) => context.staffMap.get(x.staffId))
        .filter((p): p is StaffInfo => !!p);
      const ok =
        !others.some((x) => x.staffId === s.id) &&
        keepsCover(dShift, [...people, holder], [...people, s]) &&
        passesHardRules(s, dShift, state, context);
      if (!ok) {
        state.addAssignment(d);
        continue;
      }
      const draft = makeDraft(s.id, dShift, d.isChargeNurse, state, context);
      state.addAssignment(draft);
      list[j] = draft;
      return true;
    }
    return false;
  };

  for (const i of agencyIndices) {
    const booked = list[i];
    const agent = context.staffMap.get(booked.staffId);
    const shift = context.shiftMap.get(booked.shiftId);
    // A weekday booking may already have gone to a nurse below contract.
    if (!agent || !shift || agent.employmentType !== "agency") continue;

    // Judge everyone against the state without the agency booking.
    state.removeAssignment(booked);
    let replacement: AssignmentDraft | null = null;
    try {
      const others = state.getShiftAssignments(booked.shiftId);
      const peopleNow = others
        .map((x) => context.staffMap.get(x.staffId))
        .filter((s): s is StaffInfo => !!s);
      const before = [...peopleNow, agent];
      const onShift = new Set(others.map((x) => x.staffId));
      // Overtime by the agency nurse's hours (the state without the booking,
      // other schedules counted), not by the flag: earlier hand-overs in this
      // loop do not refresh the flags.
      const bookingIsOvertime =
        state.getWeeklyHours(agent.id, shift.date) + shift.durationHours >
        WEEK_HOURS + EPS;

      // A nurse below her period target whom only the weekend limit keeps off
      // this weekend shift gets an agency weekday shift instead when there is
      // one she can take; else the limit does not refuse her (the contract
      // guard, 1.27.0).
      if (
        weights.costPolicy === "fairness" &&
        isWeekend(shift.date) &&
        !bookingIsOvertime
      ) {
        for (const s of context.staffList) {
          if (
            !s.isActive ||
            s.employmentType === "agency" ||
            s.role !== agent.role ||
            onShift.has(s.id) ||
            !below(s, state)
          )
            continue;
          const refused = handBackBreaksWeekendLimit(
            weights.costPolicy,
            s,
            shift.date,
            state,
            context,
          );
          const byRun = handBackBreaksWeekendLimit(
            weights.costPolicy,
            s,
            shift.date,
            state,
            context,
            () => true,
          );
          // Weekday shifts while she is still below and still refused.
          if (refused && !byRun)
            while (below(s, state) && giveWeekdayInstead(s));
        }
      }

      const candidates = context.staffList.filter(
        (s) =>
          s.isActive &&
          s.employmentType !== "agency" &&
          s.role === agent.role &&
          !onShift.has(s.id) &&
          (!booked.isChargeNurse || canBeCharge(s)) &&
          keepsCover(shift, before, [...peopleNow, s]) &&
          (bookingIsOvertime ||
            !handBackBreaksWeekendLimit(
              weights.costPolicy,
              s,
              shift.date,
              state,
              context,
              (n) => below(n, state) && noOrdinaryMiss(n, shift),
            )) &&
          passesHardRules(s, shift, state, context),
      );
      // One extra shift at most, unless dollars decide: the agency nurse and
      // every staff candidate have a rate (the same test preferByCost makes).
      const byDollars = dollarRatesFor(
        [...candidates, agent],
        weights.costPolicy,
        context,
      );
      const free = byDollars
        ? candidates
        : candidates.filter(
            (s) =>
              state.getWeeklyHours(s.id, shift.date) + shift.durationHours <=
              OVERTIME_BEFORE_AGENCY_MAX_HOURS + EPS,
          );
      if (free.length === 0) continue;

      // The cost order decides between the agency nurse and the free staff;
      // an agency nurse in overtime herself is in its last group.
      const byCost = preferByCost(
        [...free, agent],
        shift,
        state,
        weights.costPolicy,
        { context, inputs },
      );
      const narrowed = booked.isChargeNurse
        ? narrowForCharge(
            byCost,
            shift,
            state,
            context,
            inputs,
            weights.costPolicy,
          )
        : narrowForPlace(byCost, shift, state, context, inputs);
      const penalty = (s: StaffInfo) =>
        softPenalty(
          s,
          shift,
          state,
          weights,
          others,
          context.staffMap,
          booked.isChargeNurse,
          context.unitConfig,
          owedWeekends,
          holidays,
          undefined,
          context.recentWeekends,
        );
      let best = narrowed[0];
      let bestPenalty = penalty(best);
      for (const s of narrowed.slice(1)) {
        const p = penalty(s);
        if (p < bestPenalty) {
          best = s;
          bestPenalty = p;
        }
      }
      if (best.id === agent.id) continue;

      replacement = makeDraft(
        best.id,
        shift,
        booked.isChargeNurse,
        state,
        context,
      );
    } finally {
      state.addAssignment(replacement ?? booked);
    }
    if (replacement) list[i] = replacement;
  }
  return list;
}

/**
 * The Fairness variant's own step on the candidate built from Balanced: under
 * Fairness nobody is asked to stay while agency can work, so each overtime
 * assignment (as recomputeOvertimeFlags flags it, with the prior period's
 * hours counted) of a staff nurse is given to an agency nurse where one can
 * take it. Overtime assignments are taken in date order, then start time;
 * after each hand-over the flags are recomputed, so a later shift of the same
 * nurse that is no longer overtime stays hers.
 *
 * The agency nurse is the first in staff-list order who is active, of the
 * same role, not on the shift, at 40 hours or under that week with it (hours
 * from the state, prior period included), passes every hard rule with the
 * assignment removed, and keeps supervision and a nurse who can be charge on
 * the shift, flagged or not (keepsCover, 1.34.2). The charge
 * place is not moved unless `chargeToo` (then only to an agency nurse who can
 * be charge), and no soft-penalty test is made: handing overtime to
 * agency is what Fairness wants. Coverage never changes: one person replaces
 * another on the same shift.
 *
 * `chargeToo` (1.34.1): the same hand-over as the last step of every Fairness
 * build, the charge place included. Staff overtime comes first in the fairness
 * order, and a later step can free an agency nurse after the first pass.
 *
 * It ends: every hand-over takes one assignment from a staff nurse to an
 * agency nurse, and agency assignments are never moved again.
 *
 * Returns a new list, or the input list when nothing is handed over; the
 * input is not changed.
 * isOvertime flags are for the caller to recompute.
 */
export function replaceStaffOvertimeWithAgency(
  assignments: AssignmentDraft[],
  context: SchedulerContext,
  chargeToo = false,
): AssignmentDraft[] {
  const list = assignments.map((a) => ({ ...a }));
  const prior = context.priorAssignments ?? [];
  const agencyNurses = context.staffList.filter(
    (s) => s.isActive && s.employmentType === "agency",
  );
  if (agencyNurses.length === 0) return assignments;
  const isStaff = (staffId: string) => {
    const s = context.staffMap.get(staffId);
    return !!s && s.employmentType !== "agency";
  };

  const state = buildStateFrom(list, context);
  // Overtime assignments with no taker, left alone for the rest of the pass.
  const stuck = new Set<number>();
  let handed = false;

  for (;;) {
    recomputeOvertimeFlags(list, prior);
    const next = list
      .map((_, i) => i)
      .filter(
        (i) =>
          list[i].isOvertime &&
          (chargeToo || !list[i].isChargeNurse) &&
          isStaff(list[i].staffId) &&
          !stuck.has(i),
      )
      .sort(
        (i, j) =>
          list[i].date.localeCompare(list[j].date) ||
          list[i].startTime.localeCompare(list[j].startTime),
      )[0];
    if (next === undefined) return handed ? list : assignments;

    const booked = list[next];
    const holder = context.staffMap.get(booked.staffId);
    const shift = context.shiftMap.get(booked.shiftId);
    if (!holder || !shift) {
      stuck.add(next);
      continue;
    }

    state.removeAssignment(booked);
    let replacement: AssignmentDraft | null = null;
    try {
      const others = state.getShiftAssignments(booked.shiftId);
      const peopleNow = others
        .map((x) => context.staffMap.get(x.staffId))
        .filter((s): s is StaffInfo => !!s);
      const before = [...peopleNow, holder];
      const onShift = new Set(others.map((x) => x.staffId));
      const taker = agencyNurses.find(
        (s) =>
          s.role === holder.role &&
          !onShift.has(s.id) &&
          (!booked.isChargeNurse || canBeCharge(s)) &&
          state.getWeeklyHours(s.id, shift.date) + shift.durationHours <=
            WEEK_HOURS + EPS &&
          keepsCover(shift, before, [...peopleNow, s]) &&
          passesHardRules(s, shift, state, context),
      );
      if (taker) {
        replacement = makeDraft(
          taker.id,
          shift,
          booked.isChargeNurse,
          state,
          context,
        );
      }
    } finally {
      state.addAssignment(replacement ?? booked);
    }
    if (replacement) {
      list[next] = replacement;
      handed = true;
    } else stuck.add(next);
  }
}

/**
 * Weekend shifts `handOffExtraWeekends` moved, by who took them, and how many
 * of those moves were trades (the nurse over took the taker's weekday shift
 * of the same week in return, so both keep their hours).
 */
export interface WeekendHandOffs {
  perDiem: number;
  staff: number;
  agency: number;
  traded: number;
}

export const NO_HAND_OFFS: WeekendHandOffs = {
  perDiem: 0,
  staff: 0,
  agency: 0,
  traded: 0,
};

/** Weekend shifts handed off in all. */
export function handOffCount(h: WeekendHandOffs | undefined): number {
  return h ? h.perDiem + h.staff + h.agency : 0;
}

type TakerKind = "perDiem" | "staff" | "agency";

/**
 * The Fairness builds' last move before the charge flag (1.27.0; founder,
 * 2026-12-19: "ideally fairness should have agency shifts and no extra
 * weekend shifts"): a regular nurse still over the weekend limit
 * (weekends-worked.ts; the limit scaled to the schedule) gives a whole weekend
 * of hers, every shift of it, to one other nurse: a per-diem nurse first,
 * then a regular nurse with room for it, then agency. Only under the
 * "fairness" cost policy: any other policy gets the input back, so the
 * baseline and the Cost builds do not change. Nobody over: the input back,
 * nothing booked.
 *
 * Each move is one of two kinds, tried in this order for each taker:
 *  - a trade: the taker gives the nurse over as many of her own weekday
 *    shifts of that week (Monday to Friday) as the weekend has shifts, of the
 *    same hours in all; both keep their week's and their period's hours, so
 *    nobody goes below contract or into overtime because of it;
 *  - a hand-off: the taker simply takes the weekend, only when the nurse over
 *    stays at or above her period target without it (`buildTargets`).
 *
 * Every shift a nurse takes in a move passes every hard rule with the move
 * applied, is of her role, keeps the shift's ICU/ER supervisor
 * and charge-capable nurse (`keepsCover`), needs a charge-capable nurse when it is the charge
 * place, is not one she already works, and gains her no ordinary unmet
 * preference and no quick turnaround. The taker's week stays at 40 hours or
 * under (a per-diem nurse also at her own weekly maximum). A regular taker
 * also stays within her contract (`withinContract`), has room for the weekend
 * (`hasWeekendRoom`: her own limit and her weekends-in-a-row maximum), works
 * no Saturday/Sunday day off she asked for, and is left with no single-day
 * weekend. Agency only when no per-diem or regular nurse can take the
 * weekend so. On-call shifts never move.
 *
 * Nurses over are taken most over first, their weekends latest first (the
 * rule flags the latest weekends as the ones over). It ends: every move takes
 * one weekend from a nurse over the limit and gives no regular nurse a
 * weekend over it, and a nurse with no move left is not tried again.
 *
 * Returns a new list (the input is not changed) with the overtime flags
 * recomputed, or the input itself when nothing moved, and the counts.
 */
export function handOffExtraWeekends(
  assignments: AssignmentDraft[],
  context: SchedulerContext,
  weights: WeightProfile,
): { assignments: AssignmentDraft[]; handedOff: WeekendHandOffs } {
  const nothing = { assignments, handedOff: { ...NO_HAND_OFFS } };
  if (weights.costPolicy !== "fairness") return nothing;
  const facts = weekendLimitFacts(context);
  const range = facts.period;
  if (!range) return nothing;
  const prior = context.priorAssignments ?? [];
  const held = (id: string) => {
    const s = context.staffMap.get(id);
    return !!s && s.isActive && isRegularStaff(s) && !s.weekendExempt;
  };
  const over = (rows: AssignmentDraft[], skip: Set<string>) =>
    [
      ...weekendsByStaff(
        rows.filter((a) => !a.outside),
        prior,
        range,
        held,
      ),
    ]
      .map(([id, w]) => ({ id, w, n: overLimit(w, facts.limit) }))
      .filter((x) => x.n > 0 && !skip.has(x.id))
      .sort((a, b) => b.n - a.n || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  if (over(assignments, new Set()).length === 0) return nothing;

  const list = assignments.map((a) => ({ ...a }));
  const state = buildStateFrom(list, context);
  const targets = buildTargets(context);
  const period = periodInfo(context);
  const handedOff = { ...NO_HAND_OFFS };
  const tried = new Set<string>();

  for (let guard = list.length; guard > 0; guard--) {
    const next = over(list, tried)[0];
    if (!next) break;
    const giver = context.staffMap.get(next.id)!;
    let moved = false;
    for (const saturday of [...next.w.own].sort().reverse()) {
      if (moveWeekend(giver, saturday)) {
        moved = true;
        break;
      }
    }
    if (!moved) tried.add(giver.id);
  }

  if (handOffCount(handedOff) === 0) return nothing;
  recomputeOvertimeFlags(list, prior);
  return { assignments: list, handedOff };

  /** One weekend of `giver` to one taker; true when it moved. */
  function moveWeekend(giver: StaffInfo, saturday: string): boolean {
    const rows = list
      .map((a, i) => ({ a, i }))
      .filter(
        ({ a }) =>
          a.staffId === giver.id &&
          !a.outside &&
          weekendOf(a.date)?.saturday === saturday,
      )
      .sort(
        (x, y) =>
          x.a.date.localeCompare(y.a.date) ||
          x.a.startTime.localeCompare(y.a.startTime),
      );
    if (rows.length === 0 || rows.some(({ a }) => a.shiftType === "on_call"))
      return false;
    const lost = rows.reduce((sum, { a }) => sum + a.durationHours, 0);
    const kinds: TakerKind[] = ["perDiem", "staff", "agency"];
    for (const kind of kinds) {
      const works = (s: StaffInfo) => state.worksWeekend(s.id, saturday);
      const ofKind = context.staffList.filter(
        (s) =>
          s.isActive &&
          s.id !== giver.id &&
          s.role === giver.role &&
          (kind === "perDiem"
            ? s.employmentType === "per_diem"
            : kind === "agency"
              ? s.employmentType === "agency"
              : isRegularStaff(s) && !s.weekendExempt),
      );
      // A taker who already works this weekend first: no new weekend for her.
      // Then the one furthest below what she should work here (1.35.0).
      const owed = (s: StaffInfo) =>
        Math.max(
          0,
          (weekendTargets(context).get(s.id) ?? 0) -
            state.getWeekendCount(s.id),
        );
      const ordered = [
        ...ofKind.filter(works),
        ...ofKind.filter((s) => !works(s)).sort((a, b) => owed(b) - owed(a)),
      ];
      for (const taker of ordered) {
        if (tryTrade(giver, taker, kind, rows, saturday, lost)) return true;
        if (tryHandOff(giver, taker, kind, rows, saturday, lost)) return true;
      }
    }
    return false;
  }

  /** The taker takes the weekend, the nurse over keeps her contract without it. */
  function tryHandOff(
    giver: StaffInfo,
    taker: StaffInfo,
    kind: TakerKind,
    rows: { a: AssignmentDraft; i: number }[],
    saturday: string,
    lost: number,
  ): boolean {
    const target = targets.get(giver.id) ?? 0;
    if (periodHours(giver.id, state, period) - lost < target - EPS)
      return false;
    return apply(giver, taker, kind, rows, [], saturday);
  }

  /** The taker takes the weekend and gives the nurse over weekday shifts of hers. */
  function tryTrade(
    giver: StaffInfo,
    taker: StaffInfo,
    kind: TakerKind,
    rows: { a: AssignmentDraft; i: number }[],
    saturday: string,
    lost: number,
  ): boolean {
    const week = getWeekStart(saturday);
    const weekday = list
      .map((a, i) => ({ a, i }))
      .filter(
        ({ a }) =>
          a.staffId === taker.id &&
          !a.outside &&
          a.shiftType !== "on_call" &&
          !weekendOf(a.date) &&
          getWeekStart(a.date) === week,
      )
      .sort(
        (x, y) =>
          x.a.date.localeCompare(y.a.date) ||
          x.a.startTime.localeCompare(y.a.startTime),
      );
    for (const back of combinations(weekday, rows.length)) {
      const hours = back.reduce((sum, { a }) => sum + a.durationHours, 0);
      if (Math.abs(hours - lost) > EPS) continue;
      if (apply(giver, taker, kind, rows, back, saturday)) return true;
    }
    return false;
  }

  /**
   * Applies one move when every shift of it passes: the taker takes `rows`
   * (the weekend), the nurse over takes `back` (the taker's weekday shifts,
   * empty for a hand-off). The state and the list are unchanged when it
   * returns false.
   */
  function apply(
    giver: StaffInfo,
    taker: StaffInfo,
    kind: TakerKind,
    rows: { a: AssignmentDraft; i: number }[],
    back: { a: AssignmentDraft; i: number }[],
    saturday: string,
  ): boolean {
    for (const r of [...rows, ...back]) state.removeAssignment(r.a);
    const added: { i: number; draft: AssignmentDraft }[] = [];
    const undo = () => {
      for (const p of added) state.removeAssignment(p.draft);
      for (const r of [...rows, ...back]) state.addAssignment(r.a);
      return false;
    };
    const regular = kind === "staff";
    for (const { a, i } of rows) {
      const shift = context.shiftMap.get(a.shiftId);
      if (!shift || !mayTake(taker, a, shift, giver)) return undo();
      if (regular) {
        if (!hasWeekendRoom(taker, shift, state, context)) return undo();
        if (!withinContract(taker, shift, state, targets, period))
          return undo();
        if (weekendDayOffMiss(taker.preferences, shift.date, true) > 0)
          return undo();
      } else {
        const cap =
          kind === "perDiem"
            ? Math.min(
                WEEK_HOURS,
                taker.preferences?.maxHoursPerWeek ?? WEEK_HOURS,
              )
            : WEEK_HOURS;
        if (
          state.getWeeklyHours(taker.id, shift.date) + shift.durationHours >
          cap + EPS
        )
          return undo();
      }
      const draft = makeDraft(taker.id, shift, a.isChargeNurse, state, context);
      state.addAssignment(draft);
      added.push({ i, draft });
    }
    if (regular) {
      // No single-day weekend for a regular taker.
      const sunday = addDays(saturday, 1);
      const both = [saturday, sunday].filter(
        (d) => d >= range!.start && d <= range!.end,
      );
      if (!both.every((d) => state.hasWorkedDate(taker.id, d))) return undo();
    }
    for (const { a, i } of back) {
      const shift = context.shiftMap.get(a.shiftId);
      if (!shift || !mayTake(giver, a, shift, taker)) return undo();
      const draft = makeDraft(giver.id, shift, a.isChargeNurse, state, context);
      state.addAssignment(draft);
      added.push({ i, draft });
    }
    for (const p of added) list[p.i] = p.draft;
    handedOff[kind] += rows.length;
    if (back.length > 0) handedOff.traded += rows.length;
    return true;
  }

  /**
   * May `s` take `placed` (a shift `from` works, already removed from the
   * state)? Role, flags, charge, supervision, no ordinary miss, no new quick
   * turnaround and every hard rule.
   */
  function mayTake(
    s: StaffInfo,
    placed: AssignmentDraft,
    shift: ShiftInfo,
    from: StaffInfo,
  ): boolean {
    if (!s.isActive || s.role !== from.role || s.id === from.id) return false;
    if (placed.isChargeNurse && !canBeCharge(s)) return false;
    const others = state.getShiftAssignments(shift.id);
    if (others.some((x) => x.staffId === s.id)) return false;
    const peopleNow = others
      .map((x) => context.staffMap.get(x.staffId))
      .filter((p): p is StaffInfo => !!p);
    if (!keepsCover(shift, [...peopleNow, from], [...peopleNow, s]))
      return false;
    const heldToLimit = isRegularStaff(s) && !s.weekendExempt;
    if (
      splitMisses(s.preferences, shift.date, shift.shiftType, heldToLimit)
        .ordinary > 0
    )
      return false;
    if (countsForTurnarounds(s)) {
      const mine = state.getStaffAssignments(s.id);
      const row = { ...placed, staffId: s.id };
      if (quickTurnaroundCount([...mine, row]) > quickTurnaroundCount(mine))
        return false;
    }
    return passesHardRules(s, shift, state, context);
  }
}

/** Every choice of `k` items of `items`, in order (k is 1 or 2 here). */
function* combinations<T>(items: T[], k: number): Generator<T[]> {
  if (k === 0) {
    yield [];
    return;
  }
  for (let i = 0; i <= items.length - k; i++) {
    for (const rest of combinations(items.slice(i + 1), k - 1))
      yield [items[i], ...rest];
  }
}

/**
 * Weekend shifts that stay with agency only because of the weekend limits
 * (1.27.0), counted on a finished Fairness schedule: agency weekend bookings
 * at 40 hours or under for the agency nurse that a regular nurse of the same
 * role could take (not on the shift, charge and supervision kept, every hard
 * rule passed, 40 hours or under that week with it, so under the fairness
 * cost order she would have been chosen over agency) and that
 * `handBackBreaksWeekendLimit` refuses to every such nurse. `run`: refused
 * only for the most weekends in a row; `limit`: the weekend limit refused at
 * least one of them. Zero under the other policies.
 */
export interface KeptWithAgency {
  limit: number;
  run: number;
}

export function weekendsKeptWithAgency(
  assignments: AssignmentDraft[],
  context: SchedulerContext,
  policy: WeightProfile["costPolicy"],
): KeptWithAgency {
  const kept: KeptWithAgency = { limit: 0, run: 0 };
  if (policy !== "fairness") return kept;
  const bookings = assignments.filter(
    (a) =>
      !a.outside &&
      isWeekend(a.date) &&
      context.staffMap.get(a.staffId)?.employmentType === "agency",
  );
  if (bookings.length === 0) return kept;
  const state = buildStateFrom(assignments, context);
  const below = belowContractOn(context);
  for (const booked of bookings) {
    const agent = context.staffMap.get(booked.staffId);
    const shift = context.shiftMap.get(booked.shiftId);
    if (!agent || !shift) continue;
    state.removeAssignment(booked);
    try {
      if (
        state.getWeeklyHours(agent.id, shift.date) + shift.durationHours >
        WEEK_HOURS + EPS
      )
        continue;
      const others = state.getShiftAssignments(booked.shiftId);
      const people = others
        .map((x) => context.staffMap.get(x.staffId))
        .filter((s): s is StaffInfo => !!s);
      const onShift = new Set(others.map((x) => x.staffId));
      let byLimit = false;
      let byRun = false;
      for (const s of context.staffList) {
        if (
          !s.isActive ||
          s.employmentType === "agency" ||
          s.role !== agent.role ||
          onShift.has(s.id) ||
          (booked.isChargeNurse && !canBeCharge(s)) ||
          state.getWeeklyHours(s.id, shift.date) + shift.durationHours >
            WEEK_HOURS + EPS
        )
          continue;
        const refused = handBackBreaksWeekendLimit(
          policy,
          s,
          shift.date,
          state,
          context,
          (n) => below(n, state) && noOrdinaryMiss(n, shift),
        );
        if (
          !keepsCover(shift, [...people, agent], [...people, s]) ||
          !passesHardRules(s, shift, state, context)
        )
          continue;
        // Somebody could take it without either limit: not kept for them.
        if (!refused) {
          byLimit = byRun = false;
          break;
        }
        const runOnly = handBackBreaksWeekendLimit(
          policy,
          s,
          shift.date,
          state,
          context,
          () => true,
        );
        if (runOnly) byRun = true;
        else byLimit = true;
      }
      if (byLimit) kept.limit++;
      else if (byRun) kept.run++;
    } finally {
      state.addAssignment(booked);
    }
  }
  return kept;
}
