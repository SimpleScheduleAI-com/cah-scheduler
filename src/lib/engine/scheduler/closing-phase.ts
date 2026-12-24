/**
 * The closing phase (1.25.0): the last step of every build. It repairs what
 * the earlier steps leave, with one set of moves and one set of guards, for
 * five goals in this order:
 *
 *  1. preferences: the most unmet preferences on one nurse, then unmet
 *     preferences in all (`preferenceChecks`, the counts of the fairness
 *     figures, every nurse and every employment type);
 *  2. weekend runs: the longest run of weekends in a row over the unit's
 *     maximum, then how many regular nurses are over it, then weekends over
 *     it in all (`weekend-run-facts.ts`, the measure of the figures and the
 *     cards);
 *  3. quick turnarounds: the most quick night-to-day turnarounds on one
 *     nurse, then their total (`quick-turnarounds.ts`: a day shift starting
 *     less than 48 hours after a night ends; regular and per-diem staff,
 *     never agency). Not in the fairness order (the founder has not been
 *     asked); this phase only removes them;
 *  4. regular nurses' preferred Saturday/Sunday days off not met (1.26.0);
 *  5. nights that end on the first day of a nurse's approved leave (1.32.0;
 *     `night-before-leave.ts`; founder, 2026-12-22: avoid it, do not forbid
 *     it): the most on one nurse, then their total, agency nurses' own left
 *     alone and on-call shifts never moved. Last, so it never costs anybody a
 *     preference or a weekend. What stays is flagged to the manager
 *     (rules/preference-match.ts).
 *
 * Then, once all five have settled, the weekend trade (1.33.0;
 * `tradeWeekends`, its own rules there): a nurse a whole weekend or more below
 * her fair number takes one from a nurse of her role who has more.
 *
 * Last of all (1.36.0; `exchangeHolidays`), a nurse who works a holiday and is
 * well ahead of her share over twelve months hands it to one who is not.
 *
 * Why one phase: greedy, local search, the weekend sweep and levelling each
 * leave misses, runs and turnarounds behind (the audit of 2026-12-13 found 10
 * of the 13 missed days off on the founder's Med-Surg schedule removable by
 * harmless two-nurse swaps); a repair at the end sees the schedule the manager
 * gets, and the goals share their moves and guards, so a fix for one can
 * never undo another. Founder, 2026-12-13: "When we are talking about
 * fairness, only think about fairness. Cost can be secondary."
 *
 * The moves, for a nurse giving up one row (a missed preference of a regular
 * nurse, the worst-off nurse first; a weekend of a run over the maximum, the
 * one that shortens her runs most; either shift of a quick turnaround, the day
 * shift first):
 *  - an exchange: a partner takes her row, she takes one of the partner's
 *    rows (any day, the same day included, except, for a run, a day of the
 *    weekend she gives up);
 *  - a rotation (only when no exchange helps): partner 1 takes her row,
 *    partner 2 takes one of partner 1's rows, she takes one of partner 2's;
 *  - for a run, when she works both days of that weekend, two exchanges
 *    together.
 * Every shift moved in one move has the same length and none is on call, so
 * nobody's paid hours change. A partner may be anyone the hard rules allow,
 * agency and per-diem included.
 *
 * Guards, for every goal, on every nurse a move touches; a move is taken only
 * when all hold:
 *  - every hard rule (`passesHardRules`) with every leg of the move applied; a
 *    charge place goes only to a nurse who can be charge; no shift loses its
 *    ICU/ER supervisor or its Level 1's preceptor; no shift's role shortfall
 *    grows;
 *  - nobody's hours over 40 in a week rise; no week is pushed above a nurse's
 *    contract week (or, without a contract, her max-hours preference) unless
 *    it already was, and then it may not rise;
 *  - a weekend-exempt nurse never takes a weekend shift; no nurse ends with
 *    more weekend shifts than the most any regular nurse of her role held when
 *    the phase began (unless she holds no more than before);
 *  - no nurse ends worse on goals 1 to 3: no more unmet preferences; no run
 *    over the maximum where she had none, and, if she was over, no longer run
 *    and no more weekends over it; no more quick turnarounds; and,
 *    under goals 4 and 5, no more of her own weekend days off missed and no
 *    more single-day weekends;
 *  - under goal 5 alone, no nurse ends with more worked weekends than she had
 *    (also below the ceiling), more shifts starting on a public holiday, or
 *    more nights before her own leave;
 *  - under the "cost" policy dollars do not rise; under "fairness" and
 *    "balanced" dollars take no part (with equal lengths and no hours over 40
 *    added they cannot rise anyway).
 * And the move's own goal must strictly improve, with no earlier goal worse
 * (which the guard on every nurse already ensures).
 *
 * Order and termination: the goals run in order, each in passes until a pass
 * moves nothing; they are run again while any moved something (a move for
 * one goal can open a move for another), at most `maxRounds` rounds. When
 * that leaves a nurse over the weekend maximum, the phase is pursued once more
 * from the same input with the run goal first, and the result fairer by the
 * founder's fairness order is kept, the closing objectives breaking a tie
 * (`compareClosingResults`). In each pursuit every
 * move taken strictly lowers the list of objectives, one per goal, compared in
 * the goals' order: its own goal's objective falls and no earlier one rises (a
 * move for an earlier goal may add a night before leave, the last and lowest in
 * the list). Each objective is made of whole numbers that are never negative,
 * so the list can fall only finitely often and the phase ends; the move cap is
 * a second stop, and the search bound caps the rotations and both-day exchanges tried.
 *
 * Not built (docs/DECISIONS.md): booking agency so that a nurse can drop a
 * shift she did not want, or a weekend; it would take paid hours from staff
 * at or under contract. Misses, runs and turnarounds that no move of these
 * kinds can remove within the guards remain.
 */
import {
  addDays,
  weekdayName,
  getWeekStart as weekStartOf,
  getWeekendId as weekendIdOf,
  isWeekend as isWeekendDay,
} from "@/lib/date/week";
import type { StaffInfo } from "@/lib/engine/rules/types";
import {
  preferenceChecks,
  weekendDayOffMiss,
} from "@/lib/scenarios/preference-misses";
import {
  compareFairness,
  fairnessFigures,
} from "@/lib/scenarios/fairness-order";
import { canBeCharge } from "@/lib/staffing/qualifications";
import { worsensShortfall } from "@/lib/staffing/places";
import { shiftNeed } from "@/lib/staffing/need";
import { OVERTIME_MULTIPLIER } from "@/lib/cost/labor-cost";
import type { AssignmentDraft, SchedulerContext, WeightProfile } from "./types";
import { passesHardRules } from "./eligibility";
import { endsOnLeave } from "./night-before-leave";
import { buildStateFrom } from "./understaffed";
import { isRegularStaff, weeklyContractHours } from "./contract";
import { keepsSupervision } from "./levelling";
import { makeDraft } from "./repair";
import { recomputeOvertimeFlags } from "./local-search";
import {
  compareRunObjective,
  nurseRuns,
  runObjective,
  decidingRunRows,
  runsByStaff,
  weekendRunMaximum,
  type NurseRuns,
  type RunObjective,
} from "./weekend-run-facts";
import { incomingRun } from "@/lib/history/fairness-history";
import { outgoingRun } from "@/lib/history/later-weekends";
import {
  compareLimitObjective,
  decidingFigureOptions,
  limitObjective,
  overLimit,
  singleDayWeekends,
  weekendLimitFacts,
  weekendsByStaff,
  weekendOf,
  type LimitObjective,
  type NurseWeekends,
} from "./weekends-worked";
import {
  countsForTurnarounds,
  quickTurnaroundCount,
  quickTurnarounds,
} from "./quick-turnarounds";

import {
  clearlyAbove,
  clearlyBelow,
  weekendSharers,
  weekendShares,
  weekendsWorkedIn,
  type WeekendSharer,
} from "./weekend-fair-number";
import {
  compareHolidayObjective,
  holidayCounts,
  holidayFacts,
  holidayObjective,
  holidaysOnRecord,
  holidaysWorkedIn,
  shouldHandOver,
  type HolidayObjective,
} from "./holiday-share";

const EPS = 1e-9;

// The phase reads the same few hundred dates millions of times on a long
// schedule; the date helpers build a Date on every call (and a Date is slow
// under the test runner's fake clock). Pure functions of the date string, so
// remembered results are the same results.
const memo = <T>(f: (date: string) => T): ((date: string) => T) => {
  const seen = new Map<string, T>();
  return (date) => {
    let v = seen.get(date);
    if (v === undefined && !seen.has(date)) {
      v = f(date);
      seen.set(date, v);
    }
    return v as T;
  };
};
const getWeekStart = memo(weekStartOf);
const getWeekendId = memo(weekendIdOf);
const isWeekend = memo(isWeekendDay);

/** The phase's goals, in the order they are pursued and compared. */
export type ClosingGoal =
  | "preferences"
  | "weekendRuns"
  | "quickTurnarounds"
  | "weekendShare"
  | "weekendDaysOff"
  | "nightsBeforeLeave"
  | "holidayShare";
export const CLOSING_GOALS: readonly ClosingGoal[] = [
  "preferences",
  "weekendRuns",
  "quickTurnarounds",
  "weekendDaysOff",
  "nightsBeforeLeave",
];
/**
 * The goals of the phase's last part, the weekend trade (`tradeWeekends`), in
 * the order they are compared: a nurse's fair number of weekends ranks before
 * weekend days off, so that goal can never take back a weekend traded.
 */
const TRADE_GOALS: readonly ClosingGoal[] = [
  "preferences",
  "weekendRuns",
  "quickTurnarounds",
  "weekendShare",
  "weekendDaysOff",
  "nightsBeforeLeave",
];

/** The goals of the holiday exchange (`exchangeHolidays`): last, so it takes nothing from any other. */
const HOLIDAY_GOALS: readonly ClosingGoal[] = [...TRADE_GOALS, "holidayShare"];

/** The most on one nurse, then the total; lower is better on each. */
export interface WorstAndTotal {
  most: number;
  total: number;
}

export function compareWorstAndTotal(
  a: WorstAndTotal,
  b: WorstAndTotal,
): number {
  return a.most - b.most || a.total - b.total;
}

function worstAndTotal(values: Iterable<number>): WorstAndTotal {
  let most = 0;
  let total = 0;
  for (const n of values) {
    most = Math.max(most, n);
    total += n;
  }
  return { most, total };
}

/** The objectives of a schedule. */
export interface ClosingObjectives {
  /** Unmet preferences, less regular nurses' Saturday/Sunday days off. */
  preferences: WorstAndTotal;
  /** The weekend goal, first part: runs over the maximum. */
  weekendRuns: RunObjective;
  /** The weekend goal, second part: weekends over the limit (1.26.0). */
  weekendLimit: LimitObjective;
  /** The weekend goal, third part: single-day weekends (1.26.0). */
  singleDays: number;
  quickTurnarounds: WorstAndTotal;
  /** Whole weekends below the fair number (weekend-fair-number.ts); measured only while weekends are traded. */
  weekendShare?: WorstAndTotal;
  /** The same goal, second part: whole weekends above it, over six months (1.35.0). */
  weekendShareAbove?: WorstAndTotal;
  /** Regular nurses' preferred Saturday/Sunday days off not met (1.26.0). */
  weekendDaysOff: WorstAndTotal;
  /** Nights that end on the first day of the nurse's approved leave (1.32.0). */
  nightsBeforeLeave: WorstAndTotal;
  /** How unevenly holidays are shared over twelve months (1.36.0); measured only while they are exchanged. */
  holidayShare?: HolidayObjective;
}

const NONE: WorstAndTotal = { most: 0, total: 0 };

/** Negative when `a` is better on `goal`'s objective, 0 when equal. */
export function compareGoalObjective(
  goal: ClosingGoal,
  a: ClosingObjectives,
  b: ClosingObjectives,
): number {
  if (goal === "preferences")
    return compareWorstAndTotal(a.preferences, b.preferences);
  if (goal === "weekendRuns")
    return (
      compareRunObjective(a.weekendRuns, b.weekendRuns) ||
      compareLimitObjective(a.weekendLimit, b.weekendLimit) ||
      a.singleDays - b.singleDays
    );
  if (goal === "weekendShare")
    return (
      compareWorstAndTotal(a.weekendShare ?? NONE, b.weekendShare ?? NONE) ||
      compareWorstAndTotal(
        a.weekendShareAbove ?? NONE,
        b.weekendShareAbove ?? NONE,
      )
    );
  if (goal === "weekendDaysOff")
    return compareWorstAndTotal(a.weekendDaysOff, b.weekendDaysOff);
  if (goal === "nightsBeforeLeave")
    return compareWorstAndTotal(a.nightsBeforeLeave, b.nightsBeforeLeave);
  if (goal === "holidayShare")
    return a.holidayShare && b.holidayShare
      ? compareHolidayObjective(a.holidayShare, b.holidayShare)
      : 0;
  return compareWorstAndTotal(a.quickTurnarounds, b.quickTurnarounds);
}

/** The objectives, compared in the goals' order: negative when `a` is better. */
export function compareClosingObjectives(
  a: ClosingObjectives,
  b: ClosingObjectives,
): number {
  for (const goal of CLOSING_GOALS) {
    const c = compareGoalObjective(goal, a, b);
    if (c !== 0) return c;
  }
  return 0;
}

/** The guard that refused a move. */
export type RefusalReason =
  | "hard rule"
  | "charge place"
  | "weekend-exempt"
  | "overtime"
  | "contract week"
  | "below contract"
  | "unequal length"
  | "preferences"
  | "weekend ceiling"
  | "partner's run"
  | "weekend limit"
  | "single-day weekend"
  | "weekend day off"
  | "fair number"
  | "extra weekend"
  | "extra holiday"
  | "holiday shift"
  | "night before leave"
  | "quick turnaround"
  | "supervision"
  | "role mix"
  | "dollars"
  | "earlier goal"
  | "not better"
  | "no partner shift"
  | "search bound";

export interface ClosingPhaseOptions {
  /** The goals to pursue (always in the order of CLOSING_GOALS); all by default. Every guard holds whichever are pursued. */
  goals?: readonly ClosingGoal[];
  /** Called after each move taken, with its goal and the objectives it leaves (tests). */
  onMove?: (goal: ClosingGoal, objectives: ClosingObjectives) => void;
  /**
   * Called for each move refused: the goal, the nurse it was for, the guard,
   * and, when the move is known, a key naming it (the same move refused again
   * gives the same key) and whether it would have strictly improved the
   * goal's objective had the guard let it through. A measurement of what
   * blocks a nurse counts each key once and looks at the moves that would
   * have helped. Refusals of a partner before a move is formed carry none.
   */
  onRefused?: (
    goal: ClosingGoal,
    staffId: string,
    reason: RefusalReason,
    move?: { key: string; helps: boolean },
  ) => void;
  /**
   * Most rotations and both-day exchanges looked at for each goal over the
   * whole call: the search bound, a safety stop. Exchanges of one shift are
   * not bounded. Default 150,000 (measured for the run goal, 1.24.0: the
   * smallest round figure at which the 12-week vacancy roster finds every
   * move the unbounded search finds).
   */
  maxCompoundTries?: number;
  /** Most rounds of the goals. Default 10. */
  maxRounds?: number;
}

/** One shift handed from its nurse to `to`. */
interface Transfer {
  row: AssignmentDraft;
  to: string;
}

const dayNumber = (date: string): number =>
  Math.round(Date.parse(`${date}T00:00:00Z`) / 86_400_000);

/**
 * Misses per preferences object, by date and shift type (`preferenceChecks`,
 * remembered). Keyed by the preferences object itself, so it is safe only
 * while a preferences object is never edited in place: a context built
 * afterwards gets new objects, but code that changed one (its preferred shift,
 * days off or weekend wish) would read the misses of its old values here.
 */
const missCache = new WeakMap<object, Map<string, number>>();
const misses = (
  staff: StaffInfo | undefined,
  date: string,
  shiftType: string,
): number => {
  const prefs = staff?.preferences;
  if (!prefs) return preferenceChecks(prefs, date, shiftType).misses;
  let byKey = missCache.get(prefs);
  if (!byKey) missCache.set(prefs, (byKey = new Map()));
  const key = `${date}|${shiftType}`;
  let n = byKey.get(key);
  if (n === undefined) {
    n = preferenceChecks(prefs, date, shiftType).misses;
    byKey.set(key, n);
  }
  return n;
};

/** 1 for a regular nurse's preferred Saturday/Sunday day off on `date` (weekendDayOffMiss). */
const dayOffCache = new WeakMap<object, Map<string, number>>();
const dayOffMiss = (staff: StaffInfo | undefined, date: string): number => {
  if (!staff?.preferences) return 0;
  let byDate = dayOffCache.get(staff);
  if (!byDate) dayOffCache.set(staff, (byDate = new Map()));
  let n = byDate.get(date);
  if (n === undefined) {
    n = weekendDayOffMiss(staff.preferences, date, heldToLimit(staff));
    byDate.set(date, n);
  }
  return n;
};
/** Misses the preferences goal and guard count: all of them less dayOffMiss. */
const ordinary = (
  staff: StaffInfo | undefined,
  date: string,
  shiftType: string,
): number => misses(staff, date, shiftType) - dayOffMiss(staff, date);

/**
 * The goals a move may put a partner over the weekend limit for: those ranked
 * before it in the fairness order (preferences; runs over the maximum, the
 * weekend goal's first part). The weekend goal's own limit and single-day
 * parts may not (a nurse within her limit is never given a weekend over it to
 * take one off another nurse or to make a pair: the founder's "never pushed
 * over her own limit"), nor may the goals after it (quick turnarounds,
 * weekend days off).
 */
const limitFree = (goal: ClosingGoal, weekendPart: WeekendPart): boolean =>
  goal === "preferences" || (goal === "weekendRuns" && weekendPart === "runs");

/** Which part of the weekend goal is being pursued. */
type WeekendPart = "runs" | "limit" | "singles";

/** Regular, non-exempt: held to the weekend limit and counted for single-day weekends. */
const heldToLimit = (s: StaffInfo | undefined): boolean =>
  !!s && isRegularStaff(s) && !s.weekendExempt;

/** The objectives of a schedule, read from the drafts and the context's outside rows. */
export function closingObjectives(
  assignments: readonly AssignmentDraft[],
  context: SchedulerContext,
): ClosingObjectives {
  const prior = context.priorAssignments ?? [];
  const unmet = new Map<string, number>();
  const daysOff = new Map<string, number>();
  const beforeLeave = new Map<string, number>();
  for (const a of assignments) {
    const s = context.staffMap.get(a.staffId);
    unmet.set(
      a.staffId,
      (unmet.get(a.staffId) ?? 0) + ordinary(s, a.date, a.shiftType),
    );
    daysOff.set(
      a.staffId,
      (daysOff.get(a.staffId) ?? 0) + dayOffMiss(s, a.date),
    );
    if (endsOnLeave(a.staffId, a, context.staffLeaves))
      beforeLeave.set(a.staffId, (beforeLeave.get(a.staffId) ?? 0) + 1);
  }
  const facts = weekendLimitFacts(context);
  const weekends = weekendsByStaff(assignments, prior, facts.period, (id) =>
    heldToLimit(context.staffMap.get(id)),
  );
  let singleDays = 0;
  for (const [id, w] of weekends)
    singleDays += singleDayWeekends(
      w,
      facts.period,
      context.staffMap.get(id)?.preferences?.preferredDaysOff ?? [],
    );
  const rowsOf = new Map<string, AssignmentDraft[]>();
  for (const a of [...assignments, ...prior]) {
    const list = rowsOf.get(a.staffId) ?? [];
    list.push(a);
    rowsOf.set(a.staffId, list);
  }
  const quick: number[] = [];
  for (const [id, rows] of rowsOf) {
    const s = context.staffMap.get(id);
    if (s && countsForTurnarounds(s)) quick.push(quickTurnaroundCount(rows));
  }
  return {
    preferences: worstAndTotal(unmet.values()),
    weekendRuns: runObjective(
      runsByStaff(
        assignments,
        decidingRunRows(context),
        (id) => {
          const s = context.staffMap.get(id);
          return !!s && isRegularStaff(s);
        },
        weekendRunMaximum(context.unitConfig),
      ).values(),
    ),
    weekendLimit: limitObjective(
      [...weekends.values()].map((w) => overLimit(w, facts.limit)),
    ),
    singleDays,
    quickTurnarounds: worstAndTotal(quick),
    weekendDaysOff: worstAndTotal(daysOff.values()),
    nightsBeforeLeave: worstAndTotal(beforeLeave.values()),
  };
}

/**
 * Per nurse: unmet preferences (less weekend days off), runs (regular staff),
 * quick turnarounds (not agency), weekends over the limit and single-day
 * weekends (regular, non-exempt), weekend days off not met (regular), nights
 * that end on the first day of her leave.
 */
interface Measures {
  unmet: Map<string, number>;
  runs: Map<string, NurseRuns>;
  quick: Map<string, number>;
  /** Weekends worked, for the fair number; kept only while weekends are traded. */
  worked: Map<string, ReadonlySet<string>>;
  /** This schedule's holidays worked, by key; kept only while holidays are exchanged. */
  holidays: Map<string, ReadonlySet<string>>;
  over: Map<string, number>;
  singles: Map<string, number>;
  daysOff: Map<string, number>;
  beforeLeave: Map<string, number>;
}

const setCount = (m: Map<string, number>, id: string, n: number) => {
  if (n > 0) m.set(id, n);
  else m.delete(id);
};

export function closingPhase(
  assignments: AssignmentDraft[],
  context: SchedulerContext,
  weights: Pick<WeightProfile, "costPolicy">,
  opts: ClosingPhaseOptions = {},
): AssignmentDraft[] {
  const goals = CLOSING_GOALS.filter(
    (g) => !opts.goals || opts.goals.includes(g),
  );
  // Pursued in the goals' order, preferences first, a preference move can use
  // up the room a run needed: on the founder's Med-Surg schedule (fairness own
  // run) preferences first left two nurses over the weekend maximum, runs
  // first one, with the same unmet preferences. With runs first a run move can
  // likewise take a preference's room (the cost own run there: one more unmet
  // preference). Neither order is better on every schedule, so when both
  // goals have work the phase pursues both orders and keeps the result fairer
  // by the founder's fairness order, the objectives breaking a tie
  // (`compareClosingResults`), and the first pursuit on a full tie. Every move of either order passes every guard, so either result is
  // a legal outcome of this phase. The second order is pursued only when the
  // first leaves a nurse over the maximum (it is there to rescue runs; it
  // costs a second search).
  const start = closingObjectives(assignments, context);
  const regularMiss = assignments.some((a) => {
    const s = context.staffMap.get(a.staffId);
    return !!s && isRegularStaff(s) && ordinary(s, a.date, a.shiftType) > 0;
  });
  // The second order is a rescue for nurses over a weekend measure that
  // removes a weekend (runs, the limit); single-day weekends alone do not
  // call for a second search.
  const weekendsOver = (o: ClosingObjectives) =>
    o.weekendRuns.staffOver > 0 || o.weekendLimit.total > 0;
  const both =
    goals.includes("preferences") &&
    goals.includes("weekendRuns") &&
    regularMiss &&
    weekendsOver(start);
  if (!both)
    return closingPhaseInOrder(assignments, context, weights, opts, goals);
  const events: { first: (() => void)[]; second: (() => void)[] } = {
    first: [],
    second: [],
  };
  const recording = (into: (() => void)[]): ClosingPhaseOptions => ({
    ...opts,
    onMove: opts.onMove && ((...a) => void into.push(() => opts.onMove!(...a))),
    onRefused:
      opts.onRefused && ((...a) => void into.push(() => opts.onRefused!(...a))),
  });
  const first = closingPhaseInOrder(
    assignments,
    context,
    weights,
    recording(events.first),
    goals,
  );
  const firstObjectives = closingObjectives(first, context);
  if (!weekendsOver(firstObjectives)) {
    for (const replay of events.first) replay();
    return first;
  }
  const second = closingPhaseInOrder(
    assignments,
    context,
    weights,
    recording(events.second),
    ["weekendRuns", ...goals.filter((g) => g !== "weekendRuns")],
  );
  const secondBetter = compareClosingResults(second, first, context) < 0;
  for (const replay of secondBetter ? events.second : events.first) replay();
  return secondBetter ? second : first;
}

/**
 * The closing phase's last part, once every other goal has settled (1.33.0;
 * founder, 2026-12-23): `assignments` is the phase's result. A regular nurse a
 * whole weekend or more below her fair number of weekends
 * (weekend-fair-number.ts) takes one whole weekend, Saturday and Sunday, from
 * one nurse of her role who shares in the weekends too, in trade for two of
 * her weekday shifts; a third nurse may carry a leg (`tryShareNurse`). Every
 * guard of the phase holds, and for these moves also: only the nurse who takes
 * the weekend may lose a Saturday/Sunday day off by it, nobody else ends a
 * whole weekend below her own fair number, and nobody ends with another
 * single-day weekend. No move of this part, of any goal, adds a night before
 * leave or takes a shift on a public holiday from anyone: who works a holiday
 * was settled by the holiday score, which a trade does not read.
 *
 * After a trade the other goals run again (a trade can open a move for them),
 * then the trades, until neither finds anything. None of them may undo a
 * trade except for a goal ranked before it. The input itself is returned when
 * no trade is found. Callers go through `finishWithWeekendTrade`
 * (weekend-share-step.ts), which keeps the result only when the finished build
 * is no worse for it.
 */
export function tradeWeekends(
  assignments: AssignmentDraft[],
  context: SchedulerContext,
  weights: Pick<WeightProfile, "costPolicy">,
  opts: Omit<ClosingPhaseOptions, "goals"> = {},
): AssignmentDraft[] {
  return closingPhaseInOrder(assignments, context, weights, opts, [
    "weekendShare",
    ...CLOSING_GOALS,
  ]);
}

/**
 * Holidays shared over twelve months (1.36.0; holiday-share.ts), after
 * everything else: a nurse who works a holiday here and is more than one
 * holiday further ahead of her fair number than a colleague of her role hands
 * it to that colleague, for one of the colleague's shifts of the same length on
 * an ordinary day; a third nurse may carry a leg. Christmas Eve and Christmas
 * Day are one holiday: a nurse with both gives both. Between two nurses for
 * whom it would be the same, one who worked this very holiday the last time
 * hands it on. Every guard of the phase holds, no other goal gets worse, nobody
 * gets another missed preference, weekend day off, single-day weekend or night
 * before leave, and no other holiday shift moves. The input itself is returned
 * without an earlier holiday on record, or when no exchange is found. Callers go
 * through `finishWithHolidayExchange` (holiday-exchange-step.ts).
 */
export function exchangeHolidays(
  assignments: AssignmentDraft[],
  context: SchedulerContext,
  weights: Pick<WeightProfile, "costPolicy">,
  opts: Omit<ClosingPhaseOptions, "goals"> = {},
): AssignmentDraft[] {
  if (!holidaysOnRecord(holidayFacts(context))) return assignments;
  return closingPhaseInOrder(assignments, context, weights, opts, [
    "holidayShare",
  ]);
}

/**
 * Which of two results of the phase is fairer: negative when `a` is. The
 * founder's fairness order judges first (`compareFairness` on the figures the
 * runner measures: staff overtime, unmet preferences, weekend runs, weekend
 * shifts), and the phase's own objectives (which also carry quick
 * turnarounds, not in that order) only break a tie.
 */
export function compareClosingResults(
  a: readonly AssignmentDraft[],
  b: readonly AssignmentDraft[],
  context: SchedulerContext,
): number {
  const figuresOf = (list: readonly AssignmentDraft[]) =>
    fairnessFigures(
      [...list],
      context.staffMap,
      decidingFigureOptions(context),
    );
  return (
    compareFairness(figuresOf(a), figuresOf(b)) ||
    compareClosingObjectives(
      closingObjectives(a, context),
      closingObjectives(b, context),
    )
  );
}

/**
 * The phase with the goals pursued in `goals`' order (compared always in
 * CLOSING_GOALS order, TRADE_GOALS order while weekends are traded, or
 * HOLIDAY_GOALS order while holidays are exchanged).
 */
function closingPhaseInOrder(
  assignments: AssignmentDraft[],
  context: SchedulerContext,
  weights: Pick<WeightProfile, "costPolicy">,
  opts: ClosingPhaseOptions,
  goals: readonly ClosingGoal[],
): AssignmentDraft[] {
  const max = weekendRunMaximum(context.unitConfig);
  const prior = context.priorAssignments ?? [];
  // While holidays are exchanged the weekend share is measured too, so that no
  // exchange takes back what the trade gave.
  const exchanging = goals.includes("holidayShare");
  const trading = goals.includes("weekendShare") || exchanging;
  const compared = exchanging
    ? HOLIDAY_GOALS
    : trading
      ? TRADE_GOALS
      : CLOSING_GOALS;
  const staffOf = (id: string) => context.staffMap.get(id);
  const counted = (id: string): boolean => {
    const s = staffOf(id);
    return !!s && isRegularStaff(s);
  };
  const turnaroundsCount = (id: string): boolean => {
    const s = staffOf(id);
    return !!s && countsForTurnarounds(s);
  };

  // Quick exit: nothing any pursued goal could improve. The input itself is
  // returned (as when no move is found), so a caller can tell nothing changed.
  const start = closingObjectives(assignments, context);
  const regularMiss = assignments.some((a) => {
    const s = staffOf(a.staffId);
    return !!s && isRegularStaff(s) && ordinary(s, a.date, a.shiftType) > 0;
  });
  const work: Record<ClosingGoal, boolean> = {
    preferences: regularMiss,
    weekendRuns:
      start.weekendRuns.staffOver > 0 ||
      start.weekendLimit.total > 0 ||
      start.singleDays > 0,
    quickTurnarounds: start.quickTurnarounds.total > 0,
    weekendShare: trading,
    weekendDaysOff: start.weekendDaysOff.total > 0,
    nightsBeforeLeave: start.nightsBeforeLeave.total > 0,
    holidayShare: exchanging,
  };
  if (!goals.some((g) => work[g])) return assignments;

  // Ties are broken by the roster's order, never by staff id: ids are random
  // (made at import), so an id order would make the result change from one
  // import of the same roster to the next.
  const order = new Map(context.staffList.map((s, i) => [s.id, i]));
  const rank = (id: string) => order.get(id) ?? Number.MAX_SAFE_INTEGER;

  const list = [...assignments];
  const state = buildStateFrom(list, context);
  const allRows = (id: string) => state.getStaffAssignments(id);
  const ownRows = (id: string) => allRows(id).filter((r) => !r.outside);

  /**
   * One nurse's weekends for a run count: this schedule's own, and those
   * elsewhere (other units, the ones she arrives with from earlier schedules
   * and the ones that wait for her in later ones). Every run read below, the
   * trade's guards included, starts here; the same weekends as
   * `decidingRunRows`.
   */
  const runWeekends = (id: string, rows: readonly AssignmentDraft[]) => {
    const own = new Set<string>();
    const later = context.laterWeekends;
    const outside = new Set<string>([
      ...incomingRun(context.fairnessHistory, id),
      ...outgoingRun(later, id),
    ]);
    const recordEnds = context.fairnessHistory?.before ?? "";
    for (const r of rows) {
      if (!isWeekend(r.date)) continue;
      if (!r.outside) own.add(getWeekendId(r.date));
      else if (r.date >= recordEnds && !(later && r.date > later.after))
        outside.add(getWeekendId(r.date));
    }
    return { own, outside };
  };
  const runsOfRows = (
    id: string,
    rows: readonly AssignmentDraft[],
  ): NurseRuns | null => {
    const { own, outside } = runWeekends(id, rows);
    return own.size > 0 ? nurseRuns(own, outside, max) : null;
  };
  const unmetOfRows = (staff: StaffInfo, rows: readonly AssignmentDraft[]) =>
    rows
      .filter((r) => !r.outside)
      .reduce((sum, r) => sum + ordinary(staff, r.date, r.shiftType), 0);
  const daysOffOfRows = (staff: StaffInfo, rows: readonly AssignmentDraft[]) =>
    rows
      .filter((r) => !r.outside)
      .reduce((sum, r) => sum + dayOffMiss(staff, r.date), 0);

  const beforeLeaveOfRows = (
    staff: StaffInfo,
    rows: readonly AssignmentDraft[],
  ) =>
    rows.filter(
      (r) => !r.outside && endsOnLeave(staff.id, r, context.staffLeaves),
    ).length;

  // The weekend limit (weekends-worked.ts): one nurse's weekends from her rows
  // (this schedule's, and other units' inside the period).
  const limitFacts = weekendLimitFacts(context);
  const weekendsOfRows = (
    staff: StaffInfo,
    rows: readonly AssignmentDraft[],
  ): NurseWeekends | undefined =>
    weekendsByStaff(
      rows.filter((r) => !r.outside),
      rows.filter((r) => r.outside),
      limitFacts.period,
      () => true,
    ).get(staff.id);
  const overOfRows = (staff: StaffInfo, rows: readonly AssignmentDraft[]) =>
    heldToLimit(staff)
      ? overLimit(weekendsOfRows(staff, rows), limitFacts.limit)
      : 0;
  const singlesOfRows = (staff: StaffInfo, rows: readonly AssignmentDraft[]) =>
    heldToLimit(staff)
      ? singleDayWeekends(
          weekendsOfRows(staff, rows),
          limitFacts.period,
          staff.preferences?.preferredDaysOff ?? [],
        )
      : 0;

  // The fair number of weekends (weekend-fair-number.ts), only while trading.
  const sharers = trading
    ? weekendSharers(context)
    : new Map<string, WeekendSharer>();
  const belowOf = (worked: ReadonlyMap<string, ReadonlySet<string>>) =>
    clearlyBelow(sharers, worked);
  const aboveOf = (worked: ReadonlyMap<string, ReadonlySet<string>>) =>
    clearlyAbove(sharers, worked);

  const holidays = holidayFacts(context);

  // The measures, kept current as moves are taken.
  const m: Measures = {
    unmet: new Map(),
    runs: new Map(),
    quick: new Map(),
    worked: new Map(),
    holidays: new Map(),
    over: new Map(),
    singles: new Map(),
    daysOff: new Map(),
    beforeLeave: new Map(),
  };
  for (const s of context.staffList) {
    const rows = allRows(s.id);
    setCount(m.unmet, s.id, unmetOfRows(s, rows));
    if (trading) m.worked.set(s.id, weekendsWorkedIn(rows, limitFacts.period));
    if (exchanging) m.holidays.set(s.id, holidaysWorkedIn(rows, holidays));
    setCount(m.over, s.id, overOfRows(s, rows));
    setCount(m.singles, s.id, singlesOfRows(s, rows));
    setCount(m.daysOff, s.id, daysOffOfRows(s, rows));
    setCount(m.beforeLeave, s.id, beforeLeaveOfRows(s, rows));
    if (isRegularStaff(s)) {
      const r = runsOfRows(s.id, rows);
      if (r) m.runs.set(s.id, r);
    }
    if (countsForTurnarounds(s))
      setCount(m.quick, s.id, quickTurnaroundCount(rows));
  }
  const objectivesOf = (x: Measures): ClosingObjectives => ({
    preferences: worstAndTotal(x.unmet.values()),
    weekendRuns: runObjective(x.runs.values()),
    weekendLimit: limitObjective(x.over.values()),
    singleDays: [...x.singles.values()].reduce((a, b) => a + b, 0),
    quickTurnarounds: worstAndTotal(x.quick.values()),
    ...(trading
      ? {
          weekendShare: worstAndTotal(belowOf(x.worked).values()),
          weekendShareAbove: worstAndTotal(aboveOf(x.worked).values()),
        }
      : {}),
    weekendDaysOff: worstAndTotal(x.daysOff.values()),
    nightsBeforeLeave: worstAndTotal(x.beforeLeave.values()),
    ...(exchanging
      ? { holidayShare: holidayObjective(holidays, x.holidays) }
      : {}),
  });
  let objectives = objectivesOf(m);

  /** The measures with the moved nurses' rows read through `rowsOf`. */
  function measuresWith(
    ids: Iterable<string>,
    rowsOf: (id: string) => readonly AssignmentDraft[],
  ): Measures {
    const next: Measures = {
      unmet: new Map(m.unmet),
      runs: new Map(m.runs),
      quick: new Map(m.quick),
      worked: new Map(m.worked),
      holidays: new Map(m.holidays),
      over: new Map(m.over),
      singles: new Map(m.singles),
      daysOff: new Map(m.daysOff),
      beforeLeave: new Map(m.beforeLeave),
    };
    for (const id of ids) {
      const s = staffOf(id);
      if (!s) continue;
      const rows = rowsOf(id);
      setCount(next.unmet, id, unmetOfRows(s, rows));
      if (trading)
        next.worked.set(id, weekendsWorkedIn(rows, limitFacts.period));
      if (exchanging) next.holidays.set(id, holidaysWorkedIn(rows, holidays));
      setCount(next.over, id, overOfRows(s, rows));
      setCount(next.singles, id, singlesOfRows(s, rows));
      setCount(next.daysOff, id, daysOffOfRows(s, rows));
      setCount(next.beforeLeave, id, beforeLeaveOfRows(s, rows));
      if (isRegularStaff(s)) {
        const r = runsOfRows(id, rows);
        if (r) next.runs.set(id, r);
        else next.runs.delete(id);
      }
      if (countsForTurnarounds(s))
        setCount(next.quick, id, quickTurnaroundCount(rows));
    }
    return next;
  }

  /** A nurse's rows after `transfers`, read without changing the state. */
  const rowsAfter = (
    id: string,
    transfers: readonly Transfer[],
  ): AssignmentDraft[] => {
    const given = transfers
      .filter((t) => t.row.staffId === id)
      .map((t) => t.row);
    const got = transfers
      .filter((t) => t.to === id)
      .map((t) => ({ ...t.row, staffId: id }));
    return [...allRows(id).filter((r) => !given.includes(r)), ...got];
  };
  const movedIds = (transfers: readonly Transfer[]) => [
    ...new Set(transfers.flatMap((t) => [t.row.staffId, t.to])),
  ];

  // The goal being pursued, the nurse it is for, and the move being judged
  // (for onRefused).
  let goal: ClosingGoal = goals[0];
  let weekendPart: WeekendPart = "runs";
  let forNurse = "";
  /** True while a nurse above her number gives a weekend away (`pursueShare`, second part). */
  let givingAway = false;
  /**
   * The weekend-days-off goal and the one after it hold every nurse to her own
   * weekend days off and single-day weekends, not only the schedule's totals.
   */
  const holdsWeekendWishes = (): boolean =>
    goal === "weekendDaysOff" ||
    goal === "nightsBeforeLeave" ||
    goal === "holidayShare";
  let currentMove: Transfer[] | null = null;
  const refuse = (
    reason: RefusalReason,
    move: Transfer[] | null = currentMove,
  ): false => {
    if (opts.onRefused) {
      let detail: { key: string; helps: boolean } | undefined;
      if (move) {
        const after = objectivesOf(
          measuresWith(movedIds(move), (id) => rowsAfter(id, move)),
        );
        detail = {
          key: move
            .map((t) => `${t.row.shiftId}:${t.row.staffId}>${t.to}`)
            .join("|"),
          helps: compareGoalObjective(goal, after, objectives) < 0,
        };
      }
      opts.onRefused(goal, forNurse, reason, detail);
    }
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

  // The ceiling on weekends: per role, the most weekends any regular nurse
  // worked in this schedule when the phase began. Weekends, not weekend
  // shifts (1.26.0): counted in shifts it refused the second day of a weekend
  // a nurse already works, the very move that makes a pair.
  const ownWeekends = (rows: readonly AssignmentDraft[]) => {
    const ids = new Set<string>();
    for (const r of rows) {
      const w = r.outside ? null : weekendOf(r.date);
      if (w) ids.add(w.saturday);
    }
    return ids.size;
  };
  const ceiling = new Map<string, number>();
  for (const s of context.staffList) {
    if (!isRegularStaff(s)) continue;
    const n = ownWeekends(ownRows(s.id));
    ceiling.set(s.role, Math.max(ceiling.get(s.role) ?? 0, n));
  }
  /**
   * The nurse who takes a weekend in trade may go above it, up to the weekend
   * limit, when she is behind from earlier schedules (1.35.0): what she is owed
   * can be more than anybody works in this one. Without a record her fair
   * number is never above it.
   */
  const overCeiling = (staff: StaffInfo, weekends: number): boolean => {
    const owedFromBefore = () => {
      if (goal !== "weekendShare" || staff.id !== forNurse) return false;
      if (!sharers.get(staff.id)?.earlier.had.size) return false;
      const share = weekendShares(sharers, m.worked).get(staff.id);
      return !!share && share.total < share.fair - EPS;
    };
    const most = ceiling.get(staff.role) ?? 0;
    if (weekends <= most) return false;
    return weekends > limitFacts.limit || !owedFromBefore();
  };

  /**
   * A weekend given away by a nurse above her number (1.35.2) and a holiday
   * exchange (1.37.0) take no week further below a nurse's contract hours. The
   * trade for a nurse a whole weekend below does not look at it: that is as the
   * founder approved it in 1.33.0, and changing it is his decision
   * (docs/DECISIONS.md).
   */
  const cutsContractWeek = (
    staff: StaffInfo,
    before: number,
    after: number,
  ): boolean =>
    (givingAway || goal === "holidayShare") &&
    after < before - EPS &&
    after < weeklyContractHours(staff) - EPS;

  const weekHours = (rows: readonly AssignmentDraft[], week: string) =>
    rows
      .filter((r) => getWeekStart(r.date) === week)
      .reduce((sum, r) => sum + r.durationHours, 0);

  /**
   * The run guard: a nurse within the maximum may not go over it; a nurse
   * already over may not get a longer run or more weekends over it.
   */
  const worseRuns = (
    rb: NurseRuns | null | undefined,
    ra: NurseRuns,
  ): boolean =>
    (rb?.totalOver ?? 0) === 0
      ? ra.totalOver > 0
      : ra.longest > rb!.longest || ra.totalOver > rb!.totalOver;

  // Shifts that start on a public holiday, from the list Holiday Fairness reads.
  const holidayDates = new Set(context.publicHolidays.map((h) => h.date));
  const holidayShifts = (rows: readonly AssignmentDraft[]) =>
    rows.filter((r) => !r.outside && holidayDates.has(r.date)).length;

  /**
   * The night-before-leave goal alone (1.32.0): no nurse in the move ends with
   * more worked weekends than she had, also below the ceiling, with more shifts
   * starting on a public holiday, or with more nights before her own leave, so
   * a nurse with two cannot hand one on.
   */
  const leaveGoalRefusal = (
    staff: StaffInfo,
    before: readonly AssignmentDraft[],
    after: readonly AssignmentDraft[],
  ): RefusalReason | null => {
    if (goal !== "nightsBeforeLeave") return null;
    if (ownWeekends(after) > ownWeekends(before)) return "extra weekend";
    if (holidayShifts(after) > holidayShifts(before)) return "extra holiday";
    if (beforeLeaveOfRows(staff, after) > beforeLeaveOfRows(staff, before))
      return "night before leave";
    return null;
  };

  /**
   * The weekend trade alone (1.33.0), on one nurse of the move. The nurse who
   * takes the weekend (`forNurse`) may lose a Saturday/Sunday day off by it
   * when she is clearly below her fair number; nobody else may. Nobody ends with another single-day weekend, and the
   * nurse who gives the weekend does not end a whole weekend or more below her
   * own fair number, read with the move applied.
   */
  const tradeRefusal = (
    staff: StaffInfo,
    before: readonly AssignmentDraft[],
    after: readonly AssignmentDraft[],
    worked: ReadonlyMap<string, ReadonlySet<string>>,
  ): RefusalReason | null => {
    if (singlesOfRows(staff, after) > singlesOfRows(staff, before))
      return "single-day weekend";
    if (staff.id === forNurse && belowOf(m.worked).has(staff.id)) return null;
    if (daysOffOfRows(staff, after) > daysOffOfRows(staff, before))
      return "weekend day off";
    const gives = worked.get(staff.id)!.size < m.worked.get(staff.id)!.size;
    return gives && belowOf(worked).has(staff.id) ? "fair number" : null;
  };

  /** Every guard on one nurse, her rows before and after the move (state applied). */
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
      if (cutsContractWeek(staff, hb, ha)) return fail("below contract");
      premiumChange += over;
    }
    if (unmetOfRows(staff, after) > unmetOfRows(staff, before))
      return fail("preferences");
    if (
      holdsWeekendWishes() &&
      daysOffOfRows(staff, after) > daysOffOfRows(staff, before)
    )
      return fail("weekend day off");
    const wb = ownWeekends(before);
    const wa = ownWeekends(after);
    if (wa > wb && overCeiling(staff, wa)) return fail("weekend ceiling");
    if (isRegularStaff(staff)) {
      const ra = runsOfRows(staff.id, after);
      if (ra && worseRuns(m.runs.get(staff.id) ?? null, ra))
        return fail("partner's run");
    }
    if (
      !limitFree(goal, weekendPart) &&
      overOfRows(staff, after) > overOfRows(staff, before)
    )
      return fail("weekend limit");
    if (
      holdsWeekendWishes() &&
      singlesOfRows(staff, after) > singlesOfRows(staff, before)
    )
      return fail("single-day weekend");
    if (
      countsForTurnarounds(staff) &&
      quickTurnaroundCount(after) > quickTurnaroundCount(before)
    )
      return fail("quick turnaround");
    const leaveGoal = leaveGoalRefusal(staff, before, after);
    if (leaveGoal) return fail(leaveGoal);
    return { refused: null, premiumChange };
  }

  /**
   * The week-hours guards on one nurse who gives `g` and gets `r`, read from
   * the state: no hours over 40 added in a week, no week pushed above her
   * contract (or max-hours preference) unless it already was, and then not
   * higher. Null when both hold.
   */
  function hoursRefusal(
    staff: StaffInfo,
    g: readonly AssignmentDraft[],
    r: readonly AssignmentDraft[],
  ): RefusalReason | null {
    const cap = isRegularStaff(staff)
      ? weeklyContractHours(staff)
      : (staff.preferences?.maxHoursPerWeek ?? Infinity);
    const hoursIn = (rows: readonly AssignmentDraft[], week: string) =>
      rows
        .filter((x) => getWeekStart(x.date) === week)
        .reduce((sum, x) => sum + x.durationHours, 0);
    for (const week of new Set([...g, ...r].map((x) => getWeekStart(x.date)))) {
      // As `state.getWeeklyHours`, with the week read from the memo.
      const hb = weekHours(allRows(staff.id), week);
      const ha = hb - hoursIn(g, week) + hoursIn(r, week);
      if (Math.max(0, ha - 40) > Math.max(0, hb - 40) + EPS) return "overtime";
      if (ha > cap + EPS && ha > hb + EPS) return "contract week";
      if (cutsContractWeek(staff, hb, ha)) return "below contract";
    }
    return null;
  }

  /**
   * The nurse guards read from the state without changing it: what `attempt`
   * checks after applying the move, minus the hard rules and the shift
   * checks. Lets the search drop most candidates before it changes anything.
   */
  /**
   * The weekend guards (limit, single-day weekends, weekend days off) read
   * before the state is touched, from the rows the transfers would leave each
   * nurse: they cost little and refuse most of the moves the weekend-days-off
   * goal tries. nurseKeeps reads the same guards again after the move.
   */
  function weekendKeeps(transfers: Transfer[]): boolean {
    if (!transfers.some((t) => weekendOf(t.row.date))) return true;
    for (const id of movedIds(transfers)) {
      const staff = staffOf(id);
      if (!staff || !heldToLimit(staff)) continue;
      if (limitFree(goal, weekendPart)) continue;
      const after = rowsAfter(id, transfers);
      if (overOfRows(staff, after) > (m.over.get(id) ?? 0))
        return refuse("weekend limit");
      if (!holdsWeekendWishes()) continue;
      if (singlesOfRows(staff, after) > (m.singles.get(id) ?? 0))
        return refuse("single-day weekend");
      if (daysOffOfRows(staff, after) > (m.daysOff.get(id) ?? 0))
        return refuse("weekend day off");
    }
    return true;
  }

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
      const hours = hoursRefusal(staff, g, r);
      if (hours) return refuse(hours);
      const sum = (rows: AssignmentDraft[]) =>
        rows.reduce((n, x) => n + ordinary(staff, x.date, x.shiftType), 0);
      if (sum(r) > sum(g)) return refuse("preferences");
      if (holdsWeekendWishes()) {
        const off = (rows: AssignmentDraft[]) =>
          rows.reduce((n, x) => n + dayOffMiss(staff, x.date), 0);
        if (off(r) > off(g)) return refuse("weekend day off");
      }
      const kept = ownRows(id).filter((x) => !g.includes(x));
      const wb = ownWeekends(ownRows(id));
      const wa = ownWeekends([...kept, ...r]);
      if (wa > wb && overCeiling(staff, wa)) return refuse("weekend ceiling");
      const after = rowsAfter(id, transfers);
      if (isRegularStaff(staff)) {
        const ra = runsOfRows(id, after);
        if (ra && worseRuns(m.runs.get(id), ra)) return refuse("partner's run");
      }
      if (
        !limitFree(goal, weekendPart) &&
        overOfRows(staff, after) > (m.over.get(id) ?? 0)
      )
        return refuse("weekend limit");
      if (
        holdsWeekendWishes() &&
        singlesOfRows(staff, after) > (m.singles.get(id) ?? 0)
      )
        return refuse("single-day weekend");
      if (
        countsForTurnarounds(staff) &&
        quickTurnaroundCount(after) > (m.quick.get(id) ?? 0)
      )
        return refuse("quick turnaround");
      const leaveGoal = leaveGoalRefusal(staff, allRows(id), after);
      if (leaveGoal) return refuse(leaveGoal);
    }
    return true;
  }

  const people = (shiftId: string): StaffInfo[] =>
    state
      .getShiftAssignments(shiftId)
      .map((a) => staffOf(a.staffId))
      .filter((s): s is StaffInfo => !!s);

  /**
   * Try a move: apply it to the state, read every guard and the objectives,
   * keep it when all hold and the goal's objective strictly improves with no
   * earlier goal worse, otherwise put the state back. True when kept.
   */
  function attempt(transfers: Transfer[]): boolean {
    return judging(transfers, () => attemptOf(transfers));
  }
  function attemptOf(transfers: Transfer[]): boolean {
    // While weekends are traded, holiday shifts stay with whoever has them;
    // while holidays are exchanged, all but the one being handed over.
    if (
      trading &&
      transfers.some(
        (t) =>
          holidayDates.has(t.row.date) &&
          !(exchanging && t.row.staffId === forNurse),
      )
    )
      return refuse("holiday shift");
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
    if (!weekendKeeps(transfers)) return false;
    if (!quickKeeps(transfers)) return false;
    const moved = movedIds(transfers);
    const before = new Map(moved.map((id) => [id, [...allRows(id)]]));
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
        allRows(id),
        weeks,
        received,
      );
      if (keeps.refused) return undo(keeps.refused);
      const rate = context.hourlyRates?.get(id) ?? 0;
      dollars += (OVERTIME_MULTIPLIER - 1) * rate * keeps.premiumChange;
    }
    if (weights.costPolicy === "cost" && dollars > EPS) return undo("dollars");

    const next = measuresWith(moved, allRows);
    // While weekends are traded no goal's move may add a night before leave:
    // weekend days off rank before those nights, and what that goal adds the
    // last one cannot always take away again.
    if (
      trading &&
      moved.some(
        (id) => (next.beforeLeave.get(id) ?? 0) > (m.beforeLeave.get(id) ?? 0),
      )
    )
      return undo("night before leave");
    if (goal === "weekendShare")
      for (const id of moved) {
        const refused = tradeRefusal(
          staffOf(id)!,
          before.get(id)!,
          allRows(id),
          next.worked,
        );
        if (refused) return undo(refused);
      }
    const nextObjectives = objectivesOf(next);
    for (const g of compared) {
      if (g === goal) break;
      if (compareGoalObjective(g, nextObjectives, objectives) > 0)
        return undo("earlier goal");
    }
    if (compareGoalObjective(goal, nextObjectives, objectives) >= 0)
      return undo("not better");

    // Keep it.
    for (const id of moved) {
      setCount(m.unmet, id, next.unmet.get(id) ?? 0);
      if (next.runs.has(id)) m.runs.set(id, next.runs.get(id)!);
      else m.runs.delete(id);
      setCount(m.quick, id, next.quick.get(id) ?? 0);
      if (trading) m.worked.set(id, next.worked.get(id)!);
      if (exchanging) m.holidays.set(id, next.holidays.get(id)!);
      setCount(m.over, id, next.over.get(id) ?? 0);
      setCount(m.singles, id, next.singles.get(id) ?? 0);
      setCount(m.daysOff, id, next.daysOff.get(id) ?? 0);
      setCount(m.beforeLeave, id, next.beforeLeave.get(id) ?? 0);
    }
    transfers.forEach((t, i) => {
      list[list.indexOf(t.row)] = added[i];
    });
    objectives = nextObjectives;
    opts.onMove?.(goal, objectives);
    return true;
  }

  const bound = opts.maxCompoundTries ?? 150_000;
  const triesLeft: Record<ClosingGoal, number> = {
    preferences: bound,
    weekendRuns: bound,
    quickTurnarounds: bound,
    weekendShare: bound,
    weekendDaysOff: bound,
    nightsBeforeLeave: bound,
    holidayShare: Math.min(bound, 20_000),
  };
  /** One more compound move looked at for the current goal; false when the bound is reached. */
  const tryCompound = (): boolean => triesLeft[goal]-- > 0;

  /**
   * Partners who may take `a`: for a weekend shift, those who already work the
   * other day of its weekend first (the move makes a pair and adds nobody a
   * weekend), then fewest weekends first. A weekend-exempt nurse is refused
   * here when `a` is a weekend shift. While holidays are exchanged, `a` is a
   * holiday shift and only `holidayTakers` may take it.
   */
  let holidayTakers: ReadonlySet<string> = new Set();
  const takers = (giver: string, a: AssignmentDraft): StaffInfo[] => {
    const weekend = isWeekend(a.date);
    const saturday = weekend ? getWeekendId(a.date) : "";
    const other =
      weekend && a.date === saturday ? addDays(saturday, 1) : saturday;
    return context.staffList
      .filter((s) => s.id !== giver && s.isActive)
      .filter((s) => goal !== "holidayShare" || holidayTakers.has(s.id))
      .filter((s) =>
        s.weekendExempt && weekend ? refuse("weekend-exempt") : true,
      )
      .map((s) => ({
        s,
        pair: weekend && state.hasWorkedDate(s.id, other) ? 0 : 1,
        w: ownWeekends(ownRows(s.id)),
      }))
      .sort(
        (x, y) => x.pair - y.pair || x.w - y.w || rank(x.s.id) - rank(y.s.id),
      )
      .map((x) => x.s);
  };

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

  /** What `nurse` may take in place of `given`, as the goal sees it (cheap filters). */
  type Offer = (
    nurse: StaffInfo,
    given: AssignmentDraft,
    b: AssignmentDraft,
  ) => boolean;

  /** The run goal: not a day of the weekend she gives up, no more misses. */
  const runOffer: Offer = (nurse, given, b) =>
    !(isWeekend(b.date) && getWeekendId(b.date) === getWeekendId(given.date)) &&
    ordinary(nurse, b.date, b.shiftType) <=
      ordinary(nurse, given.date, given.shiftType);
  /** The preferences goal: fewer misses than the row she gives up. */
  const preferenceOffer: Offer = (nurse, given, b) =>
    ordinary(nurse, b.date, b.shiftType) <
    ordinary(nurse, given.date, given.shiftType);
  /** The turnaround goal: no more misses, and fewer quick turnarounds for her. */
  const turnaroundOffer: Offer = (nurse, given, b) =>
    ordinary(nurse, b.date, b.shiftType) <=
      ordinary(nurse, given.date, given.shiftType) &&
    quickTurnaroundCount([
      ...allRows(nurse.id).filter((r) => r !== given),
      { ...b, staffId: nurse.id },
    ]) < (m.quick.get(nurse.id) ?? 0);

  /**
   * Rows of `holder` that `nurse` could take in place of `given` (cheap
   * filters only; the guards and the objectives judge the rest): same length,
   * not on call, on a day she does not work (or the day of `given`), a charge
   * place only if she can be charge, and what the goal's offer allows.
   */
  const partnerOffers = (
    nurse: StaffInfo,
    given: AssignmentDraft,
    holder: StaffInfo,
    offer: Offer,
  ): AssignmentDraft[] =>
    ownRows(holder.id).filter(
      (b) =>
        b.shiftType !== "on_call" &&
        Math.abs(b.durationHours - given.durationHours) <= EPS &&
        (b.date === given.date || !state.hasWorkedDate(nurse.id, b.date)) &&
        (!b.isChargeNurse || canBeCharge(nurse)) &&
        offer(nurse, given, b),
    );

  /** Exchanges for one row: the partner takes it, `nurse` takes one of the partner's rows. */
  function exchanges(
    nurse: StaffInfo,
    a: AssignmentDraft,
    offer: Offer,
  ): { partner: StaffInfo; b: AssignmentDraft }[] {
    const out: { partner: StaffInfo; b: AssignmentDraft }[] = [];
    for (const p of takers(nurse.id, a)) {
      if (a.isChargeNurse && !canBeCharge(p)) {
        refuse("charge place");
        continue;
      }
      let offers = partnerOffers(nurse, a, p, offer);
      // A partner who works that day can only exchange a row of that day.
      if (state.hasWorkedDate(p.id, a.date)) {
        offers = offers.filter((b) => b.date === a.date);
        if (offers.length === 0) {
          refuse("hard rule");
          continue;
        }
      }
      for (const b of offers) {
        if (
          ordinary(p, a.date, a.shiftType) > ordinary(p, b.date, b.shiftType)
        ) {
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

  function tryExchange(
    nurse: StaffInfo,
    a: AssignmentDraft,
    offer: Offer,
  ): boolean {
    for (const { partner, b } of exchanges(nurse, a, offer))
      if (
        attempt([
          { row: a, to: partner.id },
          { row: b, to: nurse.id },
        ])
      )
        return true;
    return false;
  }

  function tryRotation(
    nurse: StaffInfo,
    a: AssignmentDraft,
    offer: Offer,
  ): boolean {
    if (triesLeft[goal] <= 0) return refuse("search bound");
    // What `nurse` can take: rows of anyone, hard rules read with her row
    // given up.
    const offers: AssignmentDraft[] = [];
    for (const holder of context.staffList) {
      if (holder.id === nurse.id) continue;
      for (const c of partnerOffers(nurse, a, holder, offer))
        // Her week hours depend on `a` and `c` alone: read them once here.
        if (!hoursRefusal(nurse, [a], [c]) && canTake(nurse, c, [a, c]))
          offers.push(c);
    }
    if (offers.length === 0) return refuse("no partner shift");
    for (const p1 of takers(nurse.id, a)) {
      if (a.isChargeNurse && !canBeCharge(p1)) {
        refuse("charge place");
        continue;
      }
      const busy = state.hasWorkedDate(p1.id, a.date);
      // Freeing a shift only relaxes the hard rules, and those that read
      // other shifts look at most a week around the one taken (rest between
      // shifts, overlap, consecutive days, 60 hours in any 7 days). When
      // partner 1 can take `a` as she is, every shift of hers will do; when
      // she cannot, only a shift within 7 days of it can make room.
      const free = canTake(p1, a, [a]);
      for (const b of ownRows(p1.id)) {
        if (
          b.shiftType === "on_call" ||
          Math.abs(b.durationHours - a.durationHours) > EPS ||
          (exchanging && holidayDates.has(b.date)) ||
          (busy && b.date !== a.date)
        )
          continue;
        if (
          ordinary(p1, a.date, a.shiftType) > ordinary(p1, b.date, b.shiftType)
        ) {
          refuse("preferences");
          continue;
        }
        // Partner 1's week hours depend on `a` and `b` alone.
        const p1Hours = hoursRefusal(p1, [b], [a]);
        if (p1Hours) {
          refuse(p1Hours);
          continue;
        }
        if (
          !free &&
          (Math.abs(dayNumber(b.date) - dayNumber(a.date)) > 7 ||
            !canTake(p1, a, [a, b]))
        ) {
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
            ordinary(p2, b.date, b.shiftType) >
            ordinary(p2, c.date, c.shiftType)
          ) {
            refuse("preferences");
            continue;
          }
          const p2Hours = hoursRefusal(p2, [c], [b]);
          if (p2Hours) {
            refuse(p2Hours);
            continue;
          }
          const move = [
            { row: a, to: p1.id },
            { row: b, to: p2.id },
            { row: c, to: nurse.id },
          ];
          if (!tryCompound()) return refuse("search bound");
          if (!quickKeeps(move)) continue;
          if (attempt(move)) return true;
        }
      }
    }
    return false;
  }

  /** Both days of one weekend, or of one holiday: an exchange for each day, taken together. */
  function tryBothDays(
    nurse: StaffInfo,
    a1: AssignmentDraft,
    a2: AssignmentDraft,
    offer: Offer = runOffer,
  ): boolean {
    const first = exchanges(nurse, a1, offer).filter(
      (x) =>
        canTake(x.partner, a1, [a1, x.b]) && canTake(nurse, x.b, [a1, x.b]),
    );
    if (first.length === 0) return refuse("no partner shift");
    const second = exchanges(nurse, a2, offer).filter(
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
        if (!tryCompound()) return refuse("search bound");
        if (!quickKeeps(move)) continue;
        if (attempt(move)) return true;
      }
    return false;
  }

  /**
   * One move for one of `rows`: a two-nurse exchange for any of them first
   * (cheap), a three-nurse rotation only when no exchange helps. False when
   * none is taken.
   */
  function tryRows(
    nurse: StaffInfo,
    rows: readonly AssignmentDraft[],
    offer: Offer,
  ): boolean {
    for (const a of rows) if (tryExchange(nurse, a, offer)) return true;
    for (const a of rows) if (tryRotation(nurse, a, offer)) return true;
    return false;
  }

  /** One preference move for `id`: her missed rows, most misses first. */
  function tryPreferenceNurse(id: string): boolean {
    const nurse = staffOf(id)!;
    const rows = ownRows(id)
      .filter(
        (r) =>
          r.shiftType !== "on_call" && ordinary(nurse, r.date, r.shiftType) > 0,
      )
      .sort(
        (x, y) =>
          ordinary(nurse, y.date, y.shiftType) -
            ordinary(nurse, x.date, x.shiftType) ||
          x.date.localeCompare(y.date) ||
          x.shiftId.localeCompare(y.shiftId),
      );
    return tryRows(nurse, rows, preferenceOffer);
  }

  /** One turnaround move for `id`: either shift of each of her turnarounds, the day shift first. */
  function tryTurnaroundNurse(id: string): boolean {
    const nurse = staffOf(id)!;
    const rows: AssignmentDraft[] = [];
    for (const q of quickTurnarounds(allRows(id)))
      for (const r of [q.day, q.night])
        if (!r.outside && r.shiftType !== "on_call" && !rows.includes(r))
          rows.push(r);
    return tryRows(nurse, rows, turnaroundOffer);
  }

  /** One run move for `id`, trying her weekends that shorten her runs most first. */
  function tryRunNurse(id: string): boolean {
    const nurse = staffOf(id)!;
    const rows = allRows(id);
    const { own, outside } = runWeekends(id, rows);
    const current = m.runs.get(id)!;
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
        if (
          tryExchange(nurse, given[0], runOffer) ||
          tryRotation(nurse, given[0], runOffer)
        )
          return true;
      } else if (given.length === 2) {
        if (tryBothDays(nurse, given[0], given[1])) return true;
      }
    }
    return false;
  }

  /** The weekend-days-off goal: fewer weekend days off missed, no more other misses. */
  const dayOffOffer: Offer = (nurse, given, b) =>
    ordinary(nurse, b.date, b.shiftType) <=
      ordinary(nurse, given.date, given.shiftType) &&
    dayOffMiss(nurse, b.date) < dayOffMiss(nurse, given.date);

  /** Her own rows by weekend (Saturday id), on call left out. */
  const ownWeekendRows = (id: string): Map<string, AssignmentDraft[]> => {
    const out = new Map<string, AssignmentDraft[]>();
    for (const r of ownRows(id)) {
      if (!isWeekend(r.date) || r.shiftType === "on_call") continue;
      const w = getWeekendId(r.date);
      out.set(w, [...(out.get(w) ?? []), r]);
    }
    return out;
  };
  /** True when she has a row of another schedule on that weekend (giving up hers does not free it). */
  const worksElsewhereOn = (id: string, saturday: string): boolean =>
    allRows(id).some(
      (r) =>
        r.outside && isWeekend(r.date) && getWeekendId(r.date) === saturday,
    );

  /**
   * One limit move for `id` (over the weekend limit): give up one of her
   * weekends here, the weekends she works one day of first (one exchange),
   * then both days (two exchanges together), the latest first.
   */
  function tryLimitNurse(id: string): boolean {
    const nurse = staffOf(id)!;
    const weekends = [...ownWeekendRows(id)]
      .filter(([w]) => !worksElsewhereOn(id, w))
      .sort(
        ([wa, ra], [wb, rb]) => ra.length - rb.length || wb.localeCompare(wa),
      );
    for (const [, given] of weekends) {
      if (given.length === 1) {
        if (
          tryExchange(nurse, given[0], runOffer) ||
          tryRotation(nurse, given[0], runOffer)
        )
          return true;
      } else if (given.length === 2) {
        if (tryBothDays(nurse, given[0], given[1])) return true;
      }
    }
    return false;
  }

  /**
   * One pairing move for `id` (a single-day weekend she did not ask for): give
   * her day to a nurse who works the other day (an exchange; partners who
   * already work that weekend are tried first), or take the other day's shift
   * of the same type from the nurse who holds it, handing her one of her own
   * shifts of the same length in return.
   */
  function tryPairNurse(id: string): boolean {
    const nurse = staffOf(id)!;
    const daysOff = nurse.preferences?.preferredDaysOff ?? [];
    const period = limitFacts.period;
    for (const [saturday, given] of ownWeekendRows(id)) {
      const sunday = addDays(saturday, 1);
      if (period && (saturday < period.start || sunday > period.end)) continue;
      if (given.length !== 1) continue;
      const a = given[0];
      const otherDay = a.date === saturday ? sunday : saturday;
      if (state.hasWorkedDate(id, otherDay)) continue;
      if (daysOff.includes(weekdayName(otherDay))) continue; // her own wish
      if (tryExchange(nurse, a, runOffer)) return true;
      for (const b of list) {
        if (
          b.date !== otherDay ||
          b.staffId === id ||
          b.shiftType !== a.shiftType ||
          b.shiftType === "on_call" ||
          (b.isChargeNurse && !canBeCharge(nurse))
        )
          continue;
        const holder = staffOf(b.staffId);
        if (!holder) continue;
        for (const c of ownRows(id)) {
          if (
            c.shiftType === "on_call" ||
            Math.abs(c.durationHours - b.durationHours) > EPS ||
            (isWeekend(c.date) && getWeekendId(c.date) === saturday) ||
            (c.isChargeNurse && !canBeCharge(holder)) ||
            (isWeekend(c.date) && holder.weekendExempt) ||
            state.hasWorkedDate(holder.id, c.date)
          )
            continue;
          if (!tryCompound()) return refuse("search bound");
          if (
            attempt([
              { row: b, to: id },
              { row: c, to: holder.id },
            ])
          )
            return true;
        }
      }
    }
    return false;
  }

  /** One weekend-day-off move for `id`: her rows on a preferred Saturday/Sunday off. */
  function tryDayOffNurse(id: string): boolean {
    const nurse = staffOf(id)!;
    const rows = ownRows(id).filter(
      (r) => r.shiftType !== "on_call" && dayOffMiss(nurse, r.date) > 0,
    );
    return tryRows(nurse, rows, dayOffOffer);
  }

  /** The night-before-leave goal: no more misses, and not another such night. */
  const beforeLeaveOffer: Offer = (nurse, given, b) =>
    ordinary(nurse, b.date, b.shiftType) <=
      ordinary(nurse, given.date, given.shiftType) &&
    !endsOnLeave(nurse.id, b, context.staffLeaves);

  /** One move for `id`: one of her nights that end on her leave goes. */
  function tryNightBeforeLeave(id: string): boolean {
    const rows = ownRows(id).filter(
      (r) =>
        r.shiftType !== "on_call" && endsOnLeave(id, r, context.staffLeaves),
    );
    return tryRows(staffOf(id)!, rows, beforeLeaveOffer);
  }

  /** The holiday goal: a shift on an ordinary day, no more misses. */
  const holidayOffer: Offer = (nurse, given, b) =>
    !holidayDates.has(b.date) &&
    ordinary(nurse, b.date, b.shiftType) <=
      ordinary(nurse, given.date, given.shiftType);

  /**
   * One holiday handed over by `id`, to a colleague for whom it is fairer
   * (`shouldHandOver`) and who does not work that holiday yet. None of it helps
   * when she also works it elsewhere, here or in an earlier schedule.
   */
  function tryHolidayNurse(
    id: string,
    counts: ReturnType<typeof holidayCounts>,
  ): boolean {
    const nurse = staffOf(id)!;
    for (const h of holidays.here) {
      const rows = allRows(id).filter((r) => h.days.includes(r.date));
      if (rows.length === 0 || holidays.sharers.get(id)!.worked.has(h.key))
        continue;
      if (rows.some((r) => r.outside || r.shiftType === "on_call")) continue;
      holidayTakers = new Set(
        [...counts.keys()].filter(
          (t) =>
            shouldHandOver(holidays, counts, id, t, h.key) &&
            !m.holidays.get(t)?.has(h.key) &&
            !holidays.sharers.get(t)!.worked.has(h.key),
        ),
      );
      if (holidayTakers.size === 0) continue;
      if (
        rows.length === 1
          ? tryRows(nurse, rows, holidayOffer)
          : rows.length === 2 &&
            tryBothDays(nurse, rows[0], rows[1], holidayOffer)
      )
        return true;
    }
    return false;
  }

  /**
   * One trade for `id`, a whole weekend or more below her fair number: a
   * weekend she does not work, both days on one shift type, from one nurse of
   * her role who holds both, the nurse with the most weekends first, for two
   * of her weekday shifts. First the giver takes the two shifts herself; when
   * no such trade holds, a third nurse may carry a leg: she takes one of
   * `id`'s shifts of that week and the giver takes one of hers. `from`: the one
   * nurse who may give (`pursueShare`, second part).
   */
  function tryShareNurse(id: string, from?: string): boolean {
    const nurse = staffOf(id)!;
    const weekdays = ownRows(id).filter(
      (r) => r.shiftType !== "on_call" && !isWeekend(r.date),
    );
    const takeable: { giver: StaffInfo; week: string; pair: Transfer[] }[] = [];
    const givers = context.staffList
      .filter(
        (s) =>
          s.id !== id &&
          (from === undefined || s.id === from) &&
          s.role === nurse.role &&
          sharers.get(s.id)?.shares,
      )
      .sort(
        (a, b) =>
          m.worked.get(b.id)!.size - m.worked.get(a.id)!.size ||
          rank(a.id) - rank(b.id),
      );
    for (const giver of givers)
      for (const [saturday, rows] of ownWeekendRows(giver.id)) {
        if (rows.length !== 2 || rows[0].shiftType !== rows[1].shiftType)
          continue;
        if (rows.some((r) => state.hasWorkedDate(id, r.date))) continue;
        if (rows.some((r) => r.isChargeNurse && !canBeCharge(nurse))) continue;
        takeable.push({
          giver,
          week: getWeekStart(saturday),
          pair: rows.map((row) => ({ row, to: id })),
        });
      }

    for (const { giver, pair } of takeable) {
      const back = weekdays.filter(
        (b) =>
          !state.hasWorkedDate(giver.id, b.date) &&
          (!b.isChargeNurse || canBeCharge(giver)),
      );
      for (let i = 0; i < back.length; i++)
        for (let j = i + 1; j < back.length; j++) {
          if (!tryCompound()) return refuse("search bound");
          if (
            attempt([
              ...pair,
              { row: back[i], to: giver.id },
              { row: back[j], to: giver.id },
            ])
          )
            return true;
        }
    }

    for (const { giver, week, pair } of takeable) {
      const legs = tradeLegs(nurse, giver, week, weekdays);
      for (let i = 0; i < legs.length; i++)
        for (let j = i + 1; j < legs.length; j++) {
          const used = [...legs[i], ...legs[j]].map((t) => t.row);
          if (new Set(used).size !== used.length) continue;
          // The giver gets the last row of each leg: not two on one day.
          if (legs[i].at(-1)!.row.date === legs[j].at(-1)!.row.date) continue;
          if (!tryCompound()) return refuse("search bound");
          const move = [...pair, ...legs[i], ...legs[j]];
          if (!quickKeeps(move)) continue;
          if (attempt(move)) return true;
        }
    }
    return false;
  }

  /**
   * The ways one weekday shift of `nurse` in `week` can reach `giver`: handed
   * to her, or handed to a third nurse who hands her one of her own weekday
   * shifts of that week.
   */
  function tradeLegs(
    nurse: StaffInfo,
    giver: StaffInfo,
    week: string,
    weekdays: readonly AssignmentDraft[],
  ): Transfer[][] {
    const legs: Transfer[][] = [];
    for (const b of weekdays) {
      if (getWeekStart(b.date) !== week) continue;
      if (
        !state.hasWorkedDate(giver.id, b.date) &&
        (!b.isChargeNurse || canBeCharge(giver))
      )
        legs.push([{ row: b, to: giver.id }]);
      for (const third of context.staffList) {
        if (third.id === nurse.id || third.id === giver.id || !third.isActive)
          continue;
        if (b.isChargeNurse && !canBeCharge(third)) continue;
        for (const c of ownRows(third.id)) {
          if (
            c.shiftType === "on_call" ||
            isWeekend(c.date) ||
            getWeekStart(c.date) !== week ||
            state.hasWorkedDate(giver.id, c.date) ||
            (c.isChargeNurse && !canBeCharge(giver)) ||
            (c.date !== b.date && state.hasWorkedDate(third.id, b.date)) ||
            ordinary(third, b.date, b.shiftType) >
              ordinary(third, c.date, c.shiftType)
          )
            continue;
          legs.push([
            { row: b, to: third.id },
            { row: c, to: giver.id },
          ]);
        }
      }
    }
    return legs;
  }

  let moves = 0;
  const cap = 4 * assignments.length;

  /**
   * The run goal, in passes. A pass lists the nurses over the maximum, worst
   * first, and takes each in turn: while she is still over and a move for her
   * is taken, she is tried again; then the next nurse (skipped if another
   * nurse's move fixed her). A pass that makes no move ends the goal.
   * (Retrying, after every move elsewhere, a nurse no move could help cost
   * seconds on a 6-week roster.)
   */
  function pursueRuns(): void {
    for (let madeInPass = true; madeInPass && moves < cap;) {
      madeInPass = false;
      const over = [...m.runs]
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
        if ((m.runs.get(id)?.totalOver ?? 0) === 0) continue;
        forNurse = id;
        while (
          moves < cap &&
          (m.runs.get(id)?.totalOver ?? 0) > 0 &&
          tryRunNurse(id)
        ) {
          moves++;
          madeInPass = true;
        }
      }
    }
  }

  /**
   * The preferences and turnaround goals, in passes, the worst-off nurse
   * first, every time. The nurse with the highest count (roster order on a tie) not yet
   * found beyond help in this pass gets the next move; one that no move helps
   * is set aside for the pass. A pass that makes no move ends the goal.
   */
  function pursueWorstFirst(
    counts: Map<string, number>,
    eligible: (id: string) => boolean,
    tryOne: (id: string) => boolean,
  ): void {
    for (let madeInPass = true; madeInPass && moves < cap;) {
      madeInPass = false;
      const setAside = new Set<string>();
      while (moves < cap) {
        let next: string | null = null;
        for (const [id, n] of counts) {
          if (n <= 0 || setAside.has(id) || !eligible(id)) continue;
          if (
            next === null ||
            n > counts.get(next)! ||
            (n === counts.get(next)! && rank(id) < rank(next))
          )
            next = id;
        }
        if (next === null) break;
        forNurse = next;
        if (tryOne(next)) {
          moves++;
          madeInPass = true;
        } else setAside.add(next);
      }
    }
  }

  /**
   * The weekend trades, the nurse furthest below first, read again after each.
   * Then, with earlier schedules on record (1.35.0), the nurse furthest above
   * gives a weekend to a colleague who is not above, the one furthest from her
   * own number first: a part-time nurse whose few shifts fell on weekends
   * month after month is above although nobody is a whole weekend below.
   */
  function pursueShare(): void {
    const tradeFrom = (): boolean => {
      const shares = weekendShares(sharers, m.worked);
      const ahead = (id: string) =>
        shares.get(id)!.total - shares.get(id)!.fair;
      const above = [...aboveOf(m.worked)].sort(
        ([ia, a], [ib, b]) => b - a || rank(ia) - rank(ib),
      );
      for (const [giver] of above) {
        const takers = [...shares.keys()]
          .filter(
            (id) =>
              id !== giver &&
              staffOf(id)!.role === staffOf(giver)!.role &&
              ahead(id) < EPS,
          )
          .sort((a, b) => ahead(a) - ahead(b) || rank(a) - rank(b));
        for (const id of takers) {
          forNurse = id;
          givingAway = true;
          const traded = tryShareNurse(id, giver);
          givingAway = false;
          if (traded) return true;
        }
      }
      return false;
    };
    for (let traded = true; traded && moves < cap;) {
      traded = false;
      const below = [...belowOf(m.worked)].sort(
        ([ia, a], [ib, b]) => b - a || rank(ia) - rank(ib),
      );
      for (const [id] of below) {
        forNurse = id;
        if (tryShareNurse(id)) {
          moves++;
          traded = true;
          break;
        }
      }
      if (!traded && tradeFrom()) {
        moves++;
        traded = true;
      }
    }
  }

  /** The holidays, the nurse furthest ahead first, read again after each. */
  function pursueHolidays(): void {
    for (let made = true; made && moves < cap;) {
      made = false;
      const counts = holidayCounts(holidays, m.holidays);
      const givers = [...counts]
        .filter(([, c]) => c.here > 0)
        .sort(([ia, a], [ib, b]) => b.ahead - a.ahead || rank(ia) - rank(ib));
      for (const [id] of givers) {
        forNurse = id;
        if (!tryHolidayNurse(id, counts)) continue;
        moves++;
        made = true;
        break;
      }
    }
  }

  // Rounds of the goals, in order. A goal whose last turn ended with a pass
  // that found nothing, and since which nothing moved, is skipped: on the
  // same schedule it would find nothing again.
  const endedAt: Partial<Record<ClosingGoal, number>> = {};
  const maxRounds = opts.maxRounds ?? 10;
  for (let round = 0; round < maxRounds && moves < cap; round++) {
    const before = moves;
    for (const g of goals) {
      if (endedAt[g] === moves) continue;
      goal = g;
      if (g === "preferences")
        pursueWorstFirst(m.unmet, counted, tryPreferenceNurse);
      else if (g === "weekendRuns") {
        // Runs over the maximum first, then weekends over the limit, then
        // single-day weekends: the weekend goal's order (1.26.0).
        weekendPart = "runs";
        pursueRuns();
        weekendPart = "limit";
        pursueWorstFirst(m.over, counted, tryLimitNurse);
        weekendPart = "singles";
        pursueWorstFirst(m.singles, counted, tryPairNurse);
        weekendPart = "runs";
      } else if (g === "weekendShare") {
        pursueShare();
        // Nothing traded: the phase's result stands as it is.
        if (moves === 0) return assignments;
      } else if (g === "weekendDaysOff")
        pursueWorstFirst(m.daysOff, counted, tryDayOffNurse);
      else if (g === "nightsBeforeLeave")
        pursueWorstFirst(
          m.beforeLeave,
          (id) => staffOf(id)?.employmentType !== "agency",
          tryNightBeforeLeave,
        );
      else if (g === "holidayShare") pursueHolidays();
      else pursueWorstFirst(m.quick, turnaroundsCount, tryTurnaroundNurse);
      endedAt[g] = moves;
    }
    if (moves === before) break;
  }

  if (moves === 0) return assignments;
  const out = list.map((a) => ({ ...a }));
  recomputeOvertimeFlags(out, prior);
  return out;
}
