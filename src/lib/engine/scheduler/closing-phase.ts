/**
 * The closing phase (1.25.0): the last step of every build. It repairs what
 * the earlier steps leave, with one set of moves and one set of guards, for
 * three goals in the founder's order:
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
 *     asked); this phase only removes them.
 *
 * Why one phase: greedy, local search, the weekend sweep and levelling each
 * leave misses, runs and turnarounds behind (the audit of 2026-12-13 found 10
 * of the 13 missed days off on the founder's Med-Surg schedule removable by
 * harmless two-nurse swaps); a repair at the end sees the schedule the manager
 * gets, and the three goals share their moves and guards, so a fix for one can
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
 *  - no nurse ends worse on any of the three measures: no more unmet
 *    preferences; no run over the maximum where she had none, and, if she was
 *    over, no longer run and no more weekends over it; no more quick
 *    turnarounds;
 *  - under the "cost" policy dollars do not rise; under "fairness" and
 *    "balanced" dollars take no part (with equal lengths and no hours over 40
 *    added they cannot rise anyway).
 * And the move's own goal must strictly improve, with no earlier goal worse
 * (which the guard on every nurse already ensures).
 *
 * Order and termination: the goals run in order, each in passes until a pass
 * moves nothing; the three are run again while any moved something (a move for
 * one goal can open a move for another), at most `maxRounds` rounds. When
 * that leaves a nurse over the weekend maximum, the phase is pursued once more
 * from the same input with the run goal first, and the result fairer by the
 * founder's fairness order is kept, the closing objectives breaking a tie
 * (`compareClosingResults`). In each pursuit every
 * move taken strictly lowers the triple (preferences objective, run objective,
 * turnaround objective) compared in that order: its own goal's objective
 * falls and no nurse ends worse on any measure, so no objective rises. Each
 * objective is made of whole numbers that are never negative, so the triple
 * can fall only finitely often and the phase ends; the move cap is a second
 * stop, and the search bound caps the rotations and both-day exchanges tried.
 *
 * Not built (docs/DECISIONS.md): booking agency so that a nurse can drop a
 * shift she did not want, or a weekend; it would take paid hours from staff
 * at or under contract. Misses, runs and turnarounds that no move of these
 * kinds can remove within the guards remain.
 */
import {
  getWeekStart as weekStartOf,
  getWeekendId as weekendIdOf,
  isWeekend as isWeekendDay,
} from "@/lib/date/week";
import type { StaffInfo } from "@/lib/engine/rules/types";
import { preferenceChecks } from "@/lib/scenarios/preference-misses";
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
import {
  countsForTurnarounds,
  quickTurnaroundCount,
  quickTurnarounds,
} from "./quick-turnarounds";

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
export type ClosingGoal = "preferences" | "weekendRuns" | "quickTurnarounds";
export const CLOSING_GOALS: readonly ClosingGoal[] = [
  "preferences",
  "weekendRuns",
  "quickTurnarounds",
];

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

/** The three objectives of a schedule. */
export interface ClosingObjectives {
  preferences: WorstAndTotal;
  weekendRuns: RunObjective;
  quickTurnarounds: WorstAndTotal;
}

/** Negative when `a` is better on `goal`'s objective, 0 when equal. */
export function compareGoalObjective(
  goal: ClosingGoal,
  a: ClosingObjectives,
  b: ClosingObjectives,
): number {
  if (goal === "preferences")
    return compareWorstAndTotal(a.preferences, b.preferences);
  if (goal === "weekendRuns")
    return compareRunObjective(a.weekendRuns, b.weekendRuns);
  return compareWorstAndTotal(a.quickTurnarounds, b.quickTurnarounds);
}

/** The triple, compared in the goals' order: negative when `a` is better. */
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
  | "unequal length"
  | "preferences"
  | "weekend-shift ceiling"
  | "partner's run"
  | "quick turnaround"
  | "supervision"
  | "role mix"
  | "dollars"
  | "earlier goal"
  | "not better"
  | "no partner shift"
  | "search bound";

export interface ClosingPhaseOptions {
  /** The goals to pursue (always in the order of CLOSING_GOALS); all three by default. Every guard holds whichever are pursued. */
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
  /** Most rounds of the three goals. Default 10. */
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

/** The three objectives of a schedule, read from the drafts and the context's outside rows. */
export function closingObjectives(
  assignments: readonly AssignmentDraft[],
  context: SchedulerContext,
): ClosingObjectives {
  const prior = context.priorAssignments ?? [];
  const unmet = new Map<string, number>();
  for (const a of assignments)
    unmet.set(
      a.staffId,
      (unmet.get(a.staffId) ?? 0) +
        misses(context.staffMap.get(a.staffId), a.date, a.shiftType),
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
        prior,
        (id) => {
          const s = context.staffMap.get(id);
          return !!s && isRegularStaff(s);
        },
        weekendRunMaximum(context.unitConfig),
      ).values(),
    ),
    quickTurnarounds: worstAndTotal(quick),
  };
}

/** Per nurse: unmet preferences, runs (regular staff), quick turnarounds (not agency). */
interface Measures {
  unmet: Map<string, number>;
  runs: Map<string, NurseRuns>;
  quick: Map<string, number>;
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
  // by the founder's fairness order, the three objectives breaking a tie
  // (`compareClosingResults`), and the first pursuit on a full tie. Every move of either order passes every guard, so either result is
  // a legal outcome of this phase. The second order is pursued only when the
  // first leaves a nurse over the maximum (it is there to rescue runs; it
  // costs a second search).
  const start = closingObjectives(assignments, context);
  const regularMiss = assignments.some((a) => {
    const s = context.staffMap.get(a.staffId);
    return !!s && isRegularStaff(s) && misses(s, a.date, a.shiftType) > 0;
  });
  const both =
    goals.includes("preferences") &&
    goals.includes("weekendRuns") &&
    regularMiss &&
    start.weekendRuns.staffOver > 0;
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
  if (firstObjectives.weekendRuns.staffOver === 0) {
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
    fairnessFigures([...list], context.staffMap, {
      maxConsecutiveWeekends: weekendRunMaximum(context.unitConfig),
      outside: context.priorAssignments ?? [],
    });
  return (
    compareFairness(figuresOf(a), figuresOf(b)) ||
    compareClosingObjectives(
      closingObjectives(a, context),
      closingObjectives(b, context),
    )
  );
}

/** The phase with the goals pursued in `goals`' order (compared always in CLOSING_GOALS order). */
function closingPhaseInOrder(
  assignments: AssignmentDraft[],
  context: SchedulerContext,
  weights: Pick<WeightProfile, "costPolicy">,
  opts: ClosingPhaseOptions,
  goals: readonly ClosingGoal[],
): AssignmentDraft[] {
  const max = weekendRunMaximum(context.unitConfig);
  const prior = context.priorAssignments ?? [];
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
    return !!s && isRegularStaff(s) && misses(s, a.date, a.shiftType) > 0;
  });
  const work: Record<ClosingGoal, boolean> = {
    preferences: regularMiss,
    weekendRuns: start.weekendRuns.staffOver > 0,
    quickTurnarounds: start.quickTurnarounds.total > 0,
  };
  if (!goals.some((g) => work[g])) return assignments;

  // Ties are broken by the roster's order, never by staff id: ids are random
  // (made at import), so an id order would make the result change from one
  // import of the same roster to the next.
  const order = new Map(context.staffList.map((s, i) => [s.id, i]));
  const rank = (id: string) => order.get(id) ?? Number.MAX_SAFE_INTEGER;

  const list = [...assignments];
  const state = buildStateFrom(list, prior);
  const allRows = (id: string) => state.getStaffAssignments(id);
  const ownRows = (id: string) => allRows(id).filter((r) => !r.outside);

  const runsOfRows = (rows: readonly AssignmentDraft[]): NurseRuns | null => {
    const own = new Set<string>();
    const outside = new Set<string>();
    for (const r of rows) {
      if (!isWeekend(r.date)) continue;
      (r.outside ? outside : own).add(getWeekendId(r.date));
    }
    return own.size > 0 ? nurseRuns(own, outside, max) : null;
  };
  const unmetOfRows = (staff: StaffInfo, rows: readonly AssignmentDraft[]) =>
    rows
      .filter((r) => !r.outside)
      .reduce((sum, r) => sum + misses(staff, r.date, r.shiftType), 0);

  // The measures, kept current as moves are taken.
  const m: Measures = { unmet: new Map(), runs: new Map(), quick: new Map() };
  for (const s of context.staffList) {
    const rows = allRows(s.id);
    setCount(m.unmet, s.id, unmetOfRows(s, rows));
    if (isRegularStaff(s)) {
      const r = runsOfRows(rows);
      if (r) m.runs.set(s.id, r);
    }
    if (countsForTurnarounds(s))
      setCount(m.quick, s.id, quickTurnaroundCount(rows));
  }
  const objectivesOf = (x: Measures): ClosingObjectives => ({
    preferences: worstAndTotal(x.unmet.values()),
    weekendRuns: runObjective(x.runs.values()),
    quickTurnarounds: worstAndTotal(x.quick.values()),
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
    };
    for (const id of ids) {
      const s = staffOf(id);
      if (!s) continue;
      const rows = rowsOf(id);
      setCount(next.unmet, id, unmetOfRows(s, rows));
      if (isRegularStaff(s)) {
        const r = runsOfRows(rows);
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
  let forNurse = "";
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
  const weekendShifts = (rows: readonly AssignmentDraft[]) =>
    rows.filter((r) => !r.outside && isWeekend(r.date)).length;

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
      premiumChange += over;
    }
    if (unmetOfRows(staff, after) > unmetOfRows(staff, before))
      return fail("preferences");
    const wb = weekendShifts(before);
    const wa = weekendShifts(after);
    if (wa > wb && wa > (ceiling.get(staff.role) ?? 0))
      return fail("weekend-shift ceiling");
    if (isRegularStaff(staff)) {
      const ra = runsOfRows(after);
      if (ra && worseRuns(m.runs.get(staff.id) ?? null, ra))
        return fail("partner's run");
    }
    if (
      countsForTurnarounds(staff) &&
      quickTurnaroundCount(after) > quickTurnaroundCount(before)
    )
      return fail("quick turnaround");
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
    }
    return null;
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
      const hours = hoursRefusal(staff, g, r);
      if (hours) return refuse(hours);
      const sum = (rows: AssignmentDraft[]) =>
        rows.reduce((n, x) => n + misses(staff, x.date, x.shiftType), 0);
      if (sum(r) > sum(g)) return refuse("preferences");
      const kept = ownRows(id).filter((x) => !g.includes(x));
      const wb = weekendShifts(ownRows(id));
      const wa = weekendShifts([...kept, ...r]);
      if (wa > wb && wa > (ceiling.get(staff.role) ?? 0))
        return refuse("weekend-shift ceiling");
      const after = rowsAfter(id, transfers);
      if (isRegularStaff(staff)) {
        const ra = runsOfRows(after);
        if (ra && worseRuns(m.runs.get(id), ra)) return refuse("partner's run");
      }
      if (
        countsForTurnarounds(staff) &&
        quickTurnaroundCount(after) > (m.quick.get(id) ?? 0)
      )
        return refuse("quick turnaround");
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
    const nextObjectives = objectivesOf(next);
    for (const g of CLOSING_GOALS) {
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
  };
  /** One more compound move looked at for the current goal; false when the bound is reached. */
  const tryCompound = (): boolean => triesLeft[goal]-- > 0;

  /**
   * Partners who may take `a`, fewest weekend shifts first. A weekend-exempt
   * nurse is refused here when `a` is a weekend shift.
   */
  const takers = (giver: string, a: AssignmentDraft): StaffInfo[] =>
    context.staffList
      .filter((s) => s.id !== giver && s.isActive)
      .filter((s) =>
        s.weekendExempt && isWeekend(a.date) ? refuse("weekend-exempt") : true,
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

  /** What `nurse` may take in place of `given`, as the goal sees it (cheap filters). */
  type Offer = (
    nurse: StaffInfo,
    given: AssignmentDraft,
    b: AssignmentDraft,
  ) => boolean;

  /** The run goal: not a day of the weekend she gives up, no more misses. */
  const runOffer: Offer = (nurse, given, b) =>
    !(isWeekend(b.date) && getWeekendId(b.date) === getWeekendId(given.date)) &&
    misses(nurse, b.date, b.shiftType) <=
      misses(nurse, given.date, given.shiftType);
  /** The preferences goal: fewer misses than the row she gives up. */
  const preferenceOffer: Offer = (nurse, given, b) =>
    misses(nurse, b.date, b.shiftType) <
    misses(nurse, given.date, given.shiftType);
  /** The turnaround goal: no more misses, and fewer quick turnarounds for her. */
  const turnaroundOffer: Offer = (nurse, given, b) =>
    misses(nurse, b.date, b.shiftType) <=
      misses(nurse, given.date, given.shiftType) &&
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
          (busy && b.date !== a.date)
        )
          continue;
        if (misses(p1, a.date, a.shiftType) > misses(p1, b.date, b.shiftType)) {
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
            misses(p2, b.date, b.shiftType) > misses(p2, c.date, c.shiftType)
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

  /** Both days of one weekend: an exchange for each day, taken together (run goal). */
  function tryBothDays(
    nurse: StaffInfo,
    a1: AssignmentDraft,
    a2: AssignmentDraft,
  ): boolean {
    const first = exchanges(nurse, a1, runOffer).filter(
      (x) =>
        canTake(x.partner, a1, [a1, x.b]) && canTake(nurse, x.b, [a1, x.b]),
    );
    if (first.length === 0) return refuse("no partner shift");
    const second = exchanges(nurse, a2, runOffer).filter(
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
          r.shiftType !== "on_call" && misses(nurse, r.date, r.shiftType) > 0,
      )
      .sort(
        (x, y) =>
          misses(nurse, y.date, y.shiftType) -
            misses(nurse, x.date, x.shiftType) ||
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
    const own = new Set<string>();
    const outside = new Set<string>();
    for (const r of rows)
      if (isWeekend(r.date))
        (r.outside ? outside : own).add(getWeekendId(r.date));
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
      else if (g === "weekendRuns") pursueRuns();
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
