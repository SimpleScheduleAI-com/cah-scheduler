/**
 * The weekend trade's guard on the whole result (1.33.0; founder, 2026-12-23:
 * "build the trade with the guard").
 *
 * The trade (`tradeWeekends`, closing-phase.ts) keeps every rule move by move,
 * but steps run after it: the weekend hand-off, the final fill and the charge
 * flag. On a different schedule they can make different moves, and the finished
 * build can then be worse than it would have been. So a build is finished
 * twice, from the closing phase's result as it is and from that result with
 * the trades, by the same `finish`, and the one with the trades is kept only
 * when `weekendShareRefusal` finds nothing against it. Otherwise the build
 * without them is used, exactly as it comes out. When no trade is made nothing
 * is finished twice.
 */
import {
  decidingStep,
  fairnessFigures,
  stepValue,
  type FairnessStep,
} from "@/lib/scenarios/fairness-order";
import { computeCoverage } from "@/lib/staffing/coverage";
import { shiftNeed } from "@/lib/staffing/need";
import { tradeWeekends } from "./closing-phase";
import { endsOnLeave } from "./night-before-leave";
import type { AssignmentDraft, SchedulerContext, WeightProfile } from "./types";
import { countCoverFlags } from "./understaffed";
import {
  clearlyBelow,
  weekendSharers,
  weekendsWorkedIn,
} from "./weekend-fair-number";
import { figureOptionsOf, weekendLimitFacts } from "./weekends-worked";

/** Why the build with the trades was not kept. */
export type WeekendShareRefusal =
  | "places filled"
  | "charge nurse"
  | "supervisor"
  | "agency shifts"
  | "night before leave"
  | "no nurse helped"
  | FairnessStep;

/** What the step did on one build, for the audit entry and the card. */
export interface WeekendShareOutcome {
  /** True when trades were found and the build with them was kept. */
  kept: boolean;
  /** Why the build with the trades was refused; null when kept or when there were none. */
  refused: WeekendShareRefusal | null;
}

/** Places filled by the right kind of person, over the shifts that count. */
function placesFilled(
  assignments: readonly AssignmentDraft[],
  context: SchedulerContext,
): number {
  const roles = new Map<string, string[]>();
  for (const a of assignments) {
    const list = roles.get(a.shiftId) ?? [];
    list.push(context.staffMap.get(a.staffId)?.role ?? "");
    roles.set(a.shiftId, list);
  }
  let filled = 0;
  for (const shift of context.shifts) {
    if (shift.countsTowardStaffing === false) continue;
    const need = shiftNeed(shift, { unitConfig: context.unitConfig });
    filled +=
      need.total - computeCoverage(roles.get(shift.id) ?? [], need).shortTotal;
  }
  return filled;
}

/** Whole weekends below their fair number, over all nurses. */
function totalBelow(
  assignments: readonly AssignmentDraft[],
  context: SchedulerContext,
): number {
  const { period } = weekendLimitFacts(context);
  const rowsOf = new Map<string, AssignmentDraft[]>();
  for (const a of [...assignments, ...(context.priorAssignments ?? [])]) {
    const list = rowsOf.get(a.staffId) ?? [];
    list.push(a);
    rowsOf.set(a.staffId, list);
  }
  let total = 0;
  for (const n of clearlyBelow(weekendSharers(context), (id) =>
    weekendsWorkedIn(rowsOf.get(id) ?? [], period),
  ).values())
    total += n;
  return total;
}

/**
 * What speaks against the finished build `traded` compared with the finished
 * build `plain`; null when nothing does. It must cover at least as much
 * (places filled, charge nurses, supervisors), hold no more agency shifts and
 * no more nights that end on a nurse's leave, not be less fair on the fairness
 * order's steps 1 to 9 (the first step on which the two differ decides, as
 * everywhere; staff overtime is step 1), and leave nurses closer to their fair
 * number of weekends. Step 10, weekend days off not met, is the one thing it
 * may be worse on: the wish that gives way.
 */
export function weekendShareRefusal(
  traded: AssignmentDraft[],
  plain: AssignmentDraft[],
  context: SchedulerContext,
): WeekendShareRefusal | null {
  if (placesFilled(traded, context) < placesFilled(plain, context))
    return "places filled";
  const cover = countCoverFlags(traded, context);
  const coverBefore = countCoverFlags(plain, context);
  if (cover.chargeCovered < coverBefore.chargeCovered) return "charge nurse";
  if (cover.supervisorCovered < coverBefore.supervisorCovered)
    return "supervisor";
  const agency = (list: AssignmentDraft[]) =>
    list.filter(
      (a) => context.staffMap.get(a.staffId)?.employmentType === "agency",
    ).length;
  if (agency(traded) > agency(plain)) return "agency shifts";
  const figuresOf = (list: AssignmentDraft[]) =>
    fairnessFigures(list, context.staffMap, figureOptionsOf(context));
  const after = figuresOf(traded);
  const before = figuresOf(plain);
  if (after.staffOvertime > before.staffOvertime) return "staffOvertime";
  const step = decidingStep(after, before);
  if (
    step !== null &&
    step !== "weekendDaysOffNotMet" &&
    stepValue(after, step) > stepValue(before, step)
  )
    return step;
  const nights = (list: AssignmentDraft[]) =>
    list.filter((a) => endsOnLeave(a.staffId, a, context.staffLeaves)).length;
  if (nights(traded) > nights(plain)) return "night before leave";
  if (totalBelow(traded, context) >= totalBelow(plain, context))
    return "no nurse helped";
  return null;
}

/**
 * Ends a build with the weekend trade: `closed` is the closing phase's result,
 * `finish` whatever the build runs after that phase. It is called on `closed`
 * and, when trades were found, on the traded list too, so it must give the
 * same answer for the same list and keep nothing between calls. `result` is
 * the build to use, `plain` the one without the trades (the same object when
 * they were not kept).
 */
export function finishWithWeekendTrade<
  T extends { assignments: AssignmentDraft[] },
>(
  closed: AssignmentDraft[],
  context: SchedulerContext,
  weights: Pick<WeightProfile, "costPolicy">,
  finish: (assignments: AssignmentDraft[]) => T,
): { result: T; plain: T; outcome: WeekendShareOutcome } {
  const tradedList = tradeWeekends(closed, context, weights);
  const plain = finish(closed);
  if (tradedList === closed)
    return { result: plain, plain, outcome: { kept: false, refused: null } };
  const traded = finish(tradedList);
  const refused = weekendShareRefusal(
    traded.assignments,
    plain.assignments,
    context,
  );
  return refused === null
    ? { result: traded, plain, outcome: { kept: true, refused: null } }
    : { result: plain, plain, outcome: { kept: false, refused } };
}
