/**
 * The agency pass: gives an agency shift to a free nurse when the generator's
 * own order of choice prefers her to the agency nurse. Runs once, after the
 * sweeps and before levelling, in every path that builds a schedule
 * (generateSchedule, and the Fairness and Cost candidates derived from
 * Balanced in the runner).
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
 * Not covered: levelling runs after this pass and can free a nurse who could
 * now take an agency shift. A second pass after levelling found nothing on the
 * 12-week leave test (16 runs), so none is run.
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

/** Floating-point guard for hour comparisons. */
const EPS = 1e-9;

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

      const candidates = context.staffList.filter(
        (s) =>
          s.isActive &&
          s.employmentType !== "agency" &&
          s.role === agent.role &&
          !onShift.has(s.id) &&
          (!booked.isChargeNurse || canBeCharge(s)) &&
          keepsSupervision(shift, before, [...peopleNow, s]) &&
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
