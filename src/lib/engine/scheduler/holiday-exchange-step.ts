/**
 * The holiday exchange's guard on the whole result (1.36.0), as the weekend
 * trade has (weekend-share-step.ts): the build is finished from its list as it
 * is and from the list with the exchanges, and the one with them is kept only
 * when it is no worse on anything the app compares schedules on, and no week of
 * a nurse is further below her contract hours (1.37.0). Holidays are not a step
 * of the fairness order, so they may cost no step of it, not even the last.
 */
import {
  FAIRNESS_STEPS,
  fairnessFigures,
  stepValue,
  type HolidayShareFigures,
  type WeekendShareRefusal,
} from "@/lib/scenarios/fairness-order";
import { exchangeHolidays } from "./closing-phase";
import { cutsAContractWeek } from "./contract";
import {
  compareHolidayObjective,
  holidayCounts,
  holidayFacts,
  holidayObjective,
  holidaysWorkedByStaff,
} from "./holiday-share";
import type { AssignmentDraft, SchedulerContext, WeightProfile } from "./types";
import { weekendShareFigures } from "./weekend-fair-number";
import {
  coverRefusal,
  nightsBeforeLeave,
  weekendsOff,
  type FinishedBuild,
  type WeekendShareOutcome,
} from "./weekend-share-step";
import { decidingFigureOptions } from "./weekends-worked";

/**
 * The first way in which `shared` is less fair than `plain`: any step of the
 * fairness order, nights that end on a nurse's leave, or whole weekends off the
 * fair numbers. Null when none; an improvement elsewhere never makes up for one.
 */
export function lessFairRefusal(
  shared: AssignmentDraft[],
  plain: AssignmentDraft[],
  context: SchedulerContext,
): WeekendShareRefusal | null {
  const figuresOf = (list: AssignmentDraft[]) => ({
    ...fairnessFigures(list, context.staffMap, decidingFigureOptions(context)),
    weekendShare: weekendShareFigures(list, context) ?? undefined,
  });
  const after = figuresOf(shared);
  const before = figuresOf(plain);
  for (const step of FAIRNESS_STEPS)
    if (stepValue(after, step) > stepValue(before, step)) return step;
  if (nightsBeforeLeave(shared, context) > nightsBeforeLeave(plain, context))
    return "night before leave";
  const off = weekendsOff(shared, context);
  const offBefore = weekendsOff(plain, context);
  if (off.below > offBefore.below || off.above > offBefore.above)
    return "widestWeekendGap";
  return null;
}

/** What speaks against the finished build `shared` compared with `plain`; null when nothing does. */
export function holidayExchangeRefusal(
  shared: AssignmentDraft[],
  plain: AssignmentDraft[],
  context: SchedulerContext,
): WeekendShareRefusal | null {
  const less = coverRefusal(shared, plain, context);
  if (less) return less;
  if (cutsAContractWeek(shared, plain, context)) return "below contract";
  const unfair = lessFairRefusal(shared, plain, context);
  if (unfair) return unfair;
  const objective = (list: AssignmentDraft[]) =>
    holidayObjective(
      holidayFacts(context),
      holidaysWorkedByStaff(list, context),
    );
  return compareHolidayObjective(objective(shared), objective(plain)) < 0
    ? null
    : "no nurse helped";
}

/** `build` ended with the holiday exchange, or as it is when none is found or it makes anything worse. */
export function finishWithHolidayExchange<
  T extends { assignments: AssignmentDraft[] },
>(
  build: FinishedBuild<T>,
  context: SchedulerContext,
  weights: Pick<WeightProfile, "costPolicy">,
  finish: (assignments: AssignmentDraft[]) => T,
): FinishedBuild<T> {
  const list = exchangeHolidays(build.closed, context, weights);
  if (list === build.closed) return build;
  const result = finish(list);
  const refused = holidayExchangeRefusal(
    result.assignments,
    build.result.assignments,
    context,
  );
  if (refused === null)
    return {
      ...build,
      result,
      closed: list,
      outcome: { ...build.outcome, holidays: { kept: true, refused: null } },
    };
  const ahead = (rows: AssignmentDraft[]) =>
    holidayCounts(holidayFacts(context), holidaysWorkedByStaff(rows, context));
  const after = ahead(result.assignments);
  const wouldHelp = [...ahead(build.result.assignments)]
    .filter(
      ([id, c]) => Math.abs(after.get(id)!.ahead) < Math.abs(c.ahead) - 1e-6,
    )
    .map(([id]) => id);
  return {
    ...build,
    outcome: {
      ...build.outcome,
      holidays: { kept: false, refused, wouldHelp },
    },
  };
}

/** `share` with, on each nurse an exchange would have helped, how the finished build with it was worse. */
export function withExchangeRefusal(
  share: HolidayShareFigures,
  trade: WeekendShareOutcome | undefined,
): HolidayShareFigures {
  const done = trade?.holidays;
  const worse = done?.refused;
  if (!worse || worse === "no nurse helped") return share;
  const marked = <P extends { staffId: string }>(list: P[]): P[] =>
    list.map((n) =>
      done.wouldHelp?.includes(n.staffId) ? { ...n, exchangeWorse: worse } : n,
    );
  return { ...share, low: marked(share.low), high: marked(share.high) };
}
