/**
 * Two passes that move a shift between a staff nurse and an agency nurse.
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
 * pass: under Fairness nobody is asked to stay while agency can work. Its own
 * doc comment below has the details.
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
 * and keeps supervision (keepsSupervision), plus the agency nurse herself. The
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
 * past the unit's weekends in a row under the variant's cost policy (only
 * "fairness" ever refuses, and only regular staff): on the Fairness builds a
 * weekend shift stays with agency rather than give one regular nurse more
 * weekends in a row than the unit allows. Not applied when the booking is
 * overtime for the agency nurse, read from her hours in the state (the flags
 * are not refreshed inside this loop): overtime comes before weekends.
 *
 * After levelling: levelling runs after this pass and can free a nurse who
 * could now take an agency shift. This pass is not run again; relieveOvertime,
 * which runs in turn with levelling (levelAndRelieve), searches every agency
 * booking for a one-step or two-step move to nurses who stay at 40 hours or
 * under, so a freed nurse is found there.
 */
import type { StaffInfo } from "@/lib/engine/rules/types";
import type { AssignmentDraft, SchedulerContext, WeightProfile } from "./types";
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
import { keepsSupervision } from "./levelling";
import { canBeCharge } from "@/lib/staffing/qualifications";
import { recomputeOvertimeFlags } from "./local-search";
import { handBackBreaksWeekendLimit } from "./weekend-limit";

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

  const state = buildStateFrom(list, context.priorAssignments);
  const inputs = choiceInputs(context);
  const holidays = context.publicHolidays.map((h) => h.date);
  const historical = context.historicalWeekendCounts ?? new Map();

  for (const i of agencyIndices) {
    const booked = list[i];
    const agent = context.staffMap.get(booked.staffId);
    const shift = context.shiftMap.get(booked.shiftId);
    if (!agent || !shift) continue;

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

      const candidates = context.staffList.filter(
        (s) =>
          s.isActive &&
          s.employmentType !== "agency" &&
          s.role === agent.role &&
          !onShift.has(s.id) &&
          (!booked.isChargeNurse || canBeCharge(s)) &&
          keepsSupervision(shift, before, [...peopleNow, s]) &&
          (bookingIsOvertime ||
            !handBackBreaksWeekendLimit(
              weights.costPolicy,
              s,
              shift.date,
              state,
              context,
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
          historical,
          holidays,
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
 * assignment removed, and keeps supervision (keepsSupervision). The charge
 * place is not moved, and no soft-penalty test is made: handing overtime to
 * agency is what Fairness wants. Coverage never changes: one person replaces
 * another on the same shift.
 *
 * It ends: every hand-over takes one assignment from a staff nurse to an
 * agency nurse, and agency assignments are never moved again.
 *
 * Returns a new list; the input list and its assignments are not changed.
 * isOvertime flags are for the caller to recompute.
 */
export function replaceStaffOvertimeWithAgency(
  assignments: AssignmentDraft[],
  context: SchedulerContext,
): AssignmentDraft[] {
  const list = assignments.map((a) => ({ ...a }));
  const prior = context.priorAssignments ?? [];
  const agencyNurses = context.staffList.filter(
    (s) => s.isActive && s.employmentType === "agency",
  );
  if (agencyNurses.length === 0) return list;
  const isStaff = (staffId: string) => {
    const s = context.staffMap.get(staffId);
    return !!s && s.employmentType !== "agency";
  };

  const state = buildStateFrom(list, context.priorAssignments);
  // Overtime assignments with no taker, left alone for the rest of the pass.
  const stuck = new Set<number>();

  for (;;) {
    recomputeOvertimeFlags(list, prior);
    const next = list
      .map((_, i) => i)
      .filter(
        (i) =>
          list[i].isOvertime &&
          !list[i].isChargeNurse &&
          isStaff(list[i].staffId) &&
          !stuck.has(i),
      )
      .sort(
        (i, j) =>
          list[i].date.localeCompare(list[j].date) ||
          list[i].startTime.localeCompare(list[j].startTime),
      )[0];
    if (next === undefined) return list;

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
          state.getWeeklyHours(s.id, shift.date) + shift.durationHours <=
            WEEK_HOURS + EPS &&
          keepsSupervision(shift, before, [...peopleNow, s]) &&
          passesHardRules(s, shift, state, context),
      );
      if (taker) {
        replacement = makeDraft(taker.id, shift, false, state, context);
      }
    } finally {
      state.addAssignment(replacement ?? booked);
    }
    if (replacement) list[next] = replacement;
    else stuck.add(next);
  }
}
