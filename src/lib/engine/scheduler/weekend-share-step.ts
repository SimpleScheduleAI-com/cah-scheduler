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
  type WeekendShareFigures,
  type WeekendShareRefusal,
} from "@/lib/scenarios/fairness-order";
import { computeCoverage } from "@/lib/staffing/coverage";
import { shiftNeed } from "@/lib/staffing/need";
import { tradeWeekends } from "./closing-phase";
import { cutsAContractWeek } from "./contract";
import { endsOnLeave } from "./night-before-leave";
import { finishWithHolidayExchange } from "./holiday-exchange-step";
import type { AssignmentDraft, SchedulerContext, WeightProfile } from "./types";
import { countCoverFlags } from "./understaffed";
import {
  clearlyAbove,
  clearlyBelow,
  weekendShareFigures,
  weekendSharers,
  weekendsWorkedByStaff,
} from "./weekend-fair-number";
import { decidingFigureOptions } from "./weekends-worked";

/** What the step did on one build, for the audit entry and the card. */
export interface WeekendShareOutcome {
  /** True when trades were found and the build with them was kept. */
  kept: boolean;
  /** Why the build with the trades was refused; null when kept or when there were none. */
  refused: WeekendShareRefusal | null;
  /** Only when refused: the nurses who are closer to their fair number in the build that was not kept. */
  wouldHelp?: string[];
  /** The nurses a trade would have brought closer to their number, had it not taken a week below a nurse's contract hours (1.37.5); absent when none. */
  belowContract?: string[];
  /** The holiday exchange that came after it (1.36.0); absent when none was found. */
  holidays?: {
    kept: boolean;
    refused: WeekendShareRefusal | null;
    wouldHelp?: string[];
  };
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

/** The nurses clearly below their fair number, with their whole weekends below. */
const aboveIn = (rows: readonly AssignmentDraft[], context: SchedulerContext) =>
  clearlyAbove(weekendSharers(context), weekendsWorkedByStaff(rows, context));
const belowIn = (
  assignments: readonly AssignmentDraft[],
  context: SchedulerContext,
): Map<string, number> =>
  clearlyBelow(
    weekendSharers(context),
    weekendsWorkedByStaff(assignments, context),
  );

/** Whole weekends below the fair numbers, and above them over six months (1.35.0), all nurses together. */
export function weekendsOff(
  assignments: readonly AssignmentDraft[],
  context: SchedulerContext,
): { below: number; above: number } {
  const sharers = weekendSharers(context);
  const worked = weekendsWorkedByStaff(assignments, context);
  const sum = (m: Map<string, number>) =>
    [...m.values()].reduce((a, b) => a + b, 0);
  return {
    below: sum(clearlyBelow(sharers, worked)),
    above: sum(clearlyAbove(sharers, worked)),
  };
}

/** Who works which shift that starts on a public holiday. */
function holidayStaffing(
  assignments: readonly AssignmentDraft[],
  context: SchedulerContext,
): string {
  const dates = new Set(context.publicHolidays.map((h) => h.date));
  return assignments
    .filter((a) => dates.has(a.date))
    .map((a) => `${a.shiftId}|${a.staffId}`)
    .sort()
    .join();
}

/** The first way in which `after` covers less than `before`, or holds more agency shifts; null when none. */
export function coverRefusal(
  after: AssignmentDraft[],
  before: AssignmentDraft[],
  context: SchedulerContext,
): WeekendShareRefusal | null {
  if (placesFilled(after, context) < placesFilled(before, context))
    return "places filled";
  const cover = countCoverFlags(after, context);
  const earlier = countCoverFlags(before, context);
  if (cover.chargeCovered < earlier.chargeCovered) return "charge nurse";
  if (cover.supervisorCovered < earlier.supervisorCovered) return "supervisor";
  const agency = (list: AssignmentDraft[]) =>
    list.filter(
      (a) => context.staffMap.get(a.staffId)?.employmentType === "agency",
    ).length;
  if (agency(after) > agency(before)) return "agency shifts";
  return null;
}

/** Nights that end on the nurse's own approved leave. */
export const nightsBeforeLeave = (
  list: readonly AssignmentDraft[],
  context: SchedulerContext,
): number =>
  list.filter((a) => endsOnLeave(a.staffId, a, context.staffLeaves)).length;

/**
 * What speaks against the finished build `traded` compared with the finished
 * build `plain`; null when nothing does. It must cover at least as much
 * (places filled, charge nurses, supervisors), cut no week below a nurse's
 * contract hours (1.37.5), hold no more agency shifts and
 * no more nights that end on a nurse's leave, not be less fair on the fairness
 * order's steps 1 to 10 (the first step on which the two differ decides, as
 * everywhere; staff overtime is step 1), staff every public holiday the same
 * (the trades leave those shifts alone and read no holiday count, so a later
 * step may not move them either), and leave nurses closer to their fair
 * number of weekends. Step 11, weekend days off not met, is the one thing it
 * may be worse on: the wish that gives way.
 */
export function weekendShareRefusal(
  traded: AssignmentDraft[],
  plain: AssignmentDraft[],
  context: SchedulerContext,
): WeekendShareRefusal | null {
  const less = coverRefusal(traded, plain, context);
  if (less) return less;
  if (cutsAContractWeek(traded, plain, context)) return "below contract";
  const figuresOf = (list: AssignmentDraft[]) => ({
    ...fairnessFigures(list, context.staffMap, decidingFigureOptions(context)),
    weekendShare: weekendShareFigures(list, context) ?? undefined,
  });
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
  if (nightsBeforeLeave(traded, context) > nightsBeforeLeave(plain, context))
    return "night before leave";
  if (holidayStaffing(traded, context) !== holidayStaffing(plain, context))
    return "holiday shifts";
  const off = weekendsOff(traded, context);
  const offBefore = weekendsOff(plain, context);
  if ((off.below - offBefore.below || off.above - offBefore.above) >= 0)
    return "no nurse helped";
  return null;
}

/** The nurses clearly off their fair number in `before` who are closer to it in `after`. */
const closerIn = (
  after: readonly AssignmentDraft[],
  before: readonly AssignmentDraft[],
  context: SchedulerContext,
): string[] =>
  [belowIn, aboveIn].flatMap((off) => {
    const left = off(after, context);
    return [...off(before, context)]
      .filter(([id, n]) => (left.get(id) ?? 0) < n)
      .map(([id]) => id);
  });

/**
 * The nurses whom only the contract hours of a week keep from a trade (1.37.5),
 * for the card: `list`, on which no more trades were found, is searched once
 * more without that guard. What this search finds is never used.
 */
function heldByContract(
  list: AssignmentDraft[],
  context: SchedulerContext,
  weights: Pick<WeightProfile, "costPolicy">,
): { belowContract?: string[] } {
  if (belowIn(list, context).size + aboveIn(list, context).size === 0)
    return {};
  const freer = tradeWeekends(list, context, weights, {
    ignoreContractWeeks: true,
  });
  const ids = freer === list ? [] : closerIn(freer, list, context);
  return ids.length > 0 ? { belowContract: ids } : {};
}

/** A build finished with or without the trades. */
export interface FinishedBuild<T> {
  /** The build to use. */
  result: T;
  /** The one without the trades; the same object when they were not kept. */
  plain: T;
  /** The list `result` was finished from. */
  closed: AssignmentDraft[];
  outcome: WeekendShareOutcome;
}

/**
 * Ends a build with the weekend trade: `closed` is the closing phase's result,
 * `finish` whatever the build runs after that phase. It is called on `closed`
 * and, when trades were found, on the traded list too, so it must give the
 * same answer for the same list and keep nothing between calls. `finished`:
 * `finish(closed)`, when the caller already has it.
 */
export function finishWithWeekendTrade<
  T extends { assignments: AssignmentDraft[] },
>(
  closed: AssignmentDraft[],
  context: SchedulerContext,
  weights: Pick<WeightProfile, "costPolicy">,
  finish: (assignments: AssignmentDraft[]) => T,
  finished?: T,
): FinishedBuild<T> {
  const tradedList = tradeWeekends(closed, context, weights);
  const plain = finished ?? finish(closed);
  const held = heldByContract(tradedList, context, weights);
  if (tradedList === closed)
    return {
      result: plain,
      plain,
      closed,
      outcome: { kept: false, refused: null, ...held },
    };
  const traded = finish(tradedList);
  const refused = weekendShareRefusal(
    traded.assignments,
    plain.assignments,
    context,
  );
  if (refused === null)
    return {
      result: traded,
      plain,
      closed: tradedList,
      outcome: { kept: true, refused: null, ...held },
    };
  const wouldHelp = closerIn(traded.assignments, plain.assignments, context);
  return {
    result: plain,
    plain,
    closed,
    outcome: { kept: false, refused, wouldHelp, ...held },
  };
}

/**
 * Ends a build made without the six-month share (1.35.1): first with the trade
 * as `own`, the context it was built with, sees it, which gives the build of
 * 1.34.2; then with the trade over six months (`measured`) on top, kept only
 * when it is no worse than that. Both, and the builds made with the share, end
 * with the holiday exchange (1.36.0; holiday-exchange-step.ts), by the same
 * rule; `plain` is the build without any of them. The outcome is the second one's: the cards
 * speak of six months.
 */
export function finishWithBothTrades<
  T extends { assignments: AssignmentDraft[] },
>(
  closed: AssignmentDraft[],
  own: SchedulerContext,
  measured: SchedulerContext,
  weights: Pick<WeightProfile, "costPolicy">,
  finish: (assignments: AssignmentDraft[]) => T,
): FinishedBuild<T> {
  const first = finishWithWeekendTrade(closed, own, weights, finish);
  const withHolidays = (build: FinishedBuild<T>) =>
    finishWithHolidayExchange(build, measured, weights, finish);
  if (own.fairnessHistory === measured.fairnessHistory)
    return withHolidays(first);
  const second = finishWithWeekendTrade(
    first.closed,
    measured,
    weights,
    finish,
    first.result,
  );
  return withHolidays({
    ...second,
    plain: first.plain,
    outcome: {
      ...second.outcome,
      kept: first.outcome.kept || second.outcome.kept,
    },
  });
}

/**
 * `share` with, on each low or high nurse a trade would have helped, the way in which
 * the finished build with the trades was worse, or that it would have taken a
 * week below contract hours. The others read that no trade was possible, also
 * when the trades helped nobody in the end.
 */
export function withTradeRefusal(
  share: WeekendShareFigures,
  trade: WeekendShareOutcome | undefined,
): WeekendShareFigures {
  const worse = trade?.refused === "no nurse helped" ? null : trade?.refused;
  const whyNot = (id: string): WeekendShareRefusal | null | undefined =>
    worse && trade?.wouldHelp?.includes(id)
      ? worse
      : trade?.belowContract?.includes(id)
        ? "below contract"
        : null;
  if (!worse && !trade?.belowContract) return share;
  const marked = <N extends { staffId: string }>(list: N[]): N[] =>
    list.map((n) => {
      const tradeWorse = whyNot(n.staffId);
      return tradeWorse ? { ...n, tradeWorse } : n;
    });
  return {
    ...share,
    low: marked(share.low),
    ...(share.high ? { high: marked(share.high) } : {}),
  };
}
