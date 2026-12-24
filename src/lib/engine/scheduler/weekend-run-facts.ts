/**
 * Runs of weekends in a row, measured one way for the closing phase's run
 * goal (`closingPhase`), the fairness figures and the option cards. Pure, no
 * database, no scheduler state: the cards' code imports it.
 *
 * A weekend is the Saturday-anchored id of `getWeekendId` (Saturday and its
 * Sunday are one weekend). Two weekends are in a row when their Saturdays are
 * 7 days apart. A nurse's weekends are those she works in this schedule
 * ("own") and those she works in other schedules, inside the period (the
 * scheduler's `priorAssignments`) or outside it (the two records below): the
 * outside ones lengthen a run, and a run counts only when it holds at least one
 * weekend of this schedule; the "Consecutive Weekends Penalty" rule reads it
 * here too. Who is counted is the caller's choice (regular staff,
 * `isRegularStaff`).
 *
 * The weekends before the schedule come from the record of earlier schedules
 * (`FairnessHistory`, 1.34.0), not from the 7 days of `priorAssignments`:
 * callers with a context hand `runOutsideRows(priorAssignments, record)` as the
 * outside rows. For the generator the weekends after it come from a record too
 * (`LaterWeekends`, 1.37.3; `decidingRunRows`). `SchedulerState.worksWeekend`
 * answers from the same two records for the steps that ask the working state.
 */
import { addDays, getWeekendId, isWeekend } from "@/lib/date/week";
import {
  incomingRun,
  type EarlierWeekends,
} from "@/lib/history/fairness-history";
import { outgoingRun, type LaterWeekends } from "@/lib/history/later-weekends";

/** One nurse's runs, against the unit's maximum. */
export interface NurseRuns {
  /** The longest run holding a weekend of this schedule; 0 when she has none. */
  longest: number;
  /** max(0, longest − maximum). */
  longestOver: number;
  /** Weekends over the maximum, added over all her runs. */
  totalOver: number;
}

/** The unit's maximum as the scheduler reads it: `maxConsecutiveWeekends`, default 2, never below 1. */
export function weekendRunMaximum(
  unitConfig: { maxConsecutiveWeekends?: number | null } | null | undefined,
): number {
  return Math.max(1, unitConfig?.maxConsecutiveWeekends ?? 2);
}

/**
 * Her runs that hold a weekend of this schedule, in date order, each as its
 * Saturdays. The one definition of a run of weekends in a row. `own` and
 * `outside` as in `nurseRuns`.
 */
function countedRuns(
  own: ReadonlySet<string>,
  outside: ReadonlySet<string>,
): string[][] {
  const all = [...new Set([...own, ...outside])].sort();
  const runs: string[][] = [];
  for (const id of all) {
    const run = runs[runs.length - 1];
    if (run && addDays(run[run.length - 1], 7) === id) run.push(id);
    else runs.push([id]);
  }
  return runs.filter((run) => run.some((id) => own.has(id)));
}

/** The weekends of her longest counted run (the earliest of equal ones); empty when she has none. */
export function longestRun(
  own: ReadonlySet<string>,
  outside: ReadonlySet<string>,
): string[] {
  return countedRuns(own, outside).reduce(
    (best, run) => (run.length > best.length ? run : best),
    [],
  );
}

/**
 * The runs of one nurse. `own` and `outside` are her weekend ids (Saturdays);
 * an id in both counts as own.
 */
export function nurseRuns(
  own: ReadonlySet<string>,
  outside: ReadonlySet<string>,
  max: number,
): NurseRuns {
  let longest = 0;
  let totalOver = 0;
  for (const run of countedRuns(own, outside)) {
    longest = Math.max(longest, run.length);
    totalOver += Math.max(0, run.length - max);
  }
  return { longest, longestOver: Math.max(0, longest - max), totalOver };
}

/** A worked row as the run count reads it. */
export interface RunRow {
  staffId: string;
  date: string; // YYYY-MM-DD
  /** Where an outside row lies: before, inside or after the schedule (the rules and the builder name it differently). */
  window?: "before" | "inside" | "after";
  outsideWindow?: "before" | "inside" | "after";
}

/**
 * The outside rows a run count reads when it looks back only, given the
 * context's outside rows and the record of earlier schedules. With a record it
 * alone answers for the days before the schedule: the outside rows dated there
 * are left out (they come from every schedule, abandoned drafts included) and
 * the weekends each nurse arrives with are added, one row per weekend, dated its
 * Saturday. Without one the days before are read as they are.
 *
 * A schedule's figures look back only (1.37.0): the rule, the cards, the
 * schedule page and the export leave out the rows of a later schedule, whose own
 * page counts the run, and name the runs that go on into it in a line of their
 * own (`runsAcross`). What the generator decides with is `decidingRunRows`.
 */
export function runOutsideRows(
  outside: readonly RunRow[],
  history: EarlierWeekends | undefined,
): readonly RunRow[] {
  return withEarlier(
    outside.filter((r) => (r.window ?? r.outsideWindow) !== "after"),
    history,
  );
}

/**
 * The outside rows of a run count the generator decides with: as
 * `runOutsideRows`, and the weekends worked in later schedules that exist
 * already, so that it does not build a run into one. They come from
 * `laterWeekends`, as far as a run goes on, and not from the 7 days after the
 * end the context's rows hold; without it (no later schedule, or a build that
 * leaves the records out) those rows are read as they are.
 */
export function decidingRunRows(context: {
  priorAssignments?: readonly RunRow[];
  fairnessHistory?: EarlierWeekends;
  laterWeekends?: LaterWeekends;
}): readonly RunRow[] {
  const outside = context.priorAssignments ?? [];
  const later = context.laterWeekends;
  if (!later) return withEarlier(outside, context.fairnessHistory);
  const rows = outside.filter((r) => r.date <= later.after);
  for (const staffId of later.worked.keys())
    for (const date of outgoingRun(later, staffId))
      rows.push({ staffId, date });
  return withEarlier(rows, context.fairnessHistory);
}

/** `read` with the record of earlier schedules in place of its rows before the start. */
function withEarlier(
  read: readonly RunRow[],
  history: EarlierWeekends | undefined,
): readonly RunRow[] {
  if (!history) return read;
  const rows: RunRow[] = read.filter((r) => r.date >= history.before);
  for (const staffId of history.earlierWeekends.keys())
    for (const date of incomingRun(history, staffId))
      rows.push({ staffId, date });
  return rows;
}

/** The weekends each counted person works among `rows` (Saturday ids). */
function weekendIdsByStaff(
  rows: readonly RunRow[],
  counted: (staffId: string) => boolean,
): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const r of rows) {
    if (!isWeekend(r.date) || !counted(r.staffId)) continue;
    const ids = out.get(r.staffId) ?? new Set<string>();
    ids.add(getWeekendId(r.date));
    out.set(r.staffId, ids);
  }
  return out;
}

const NO_WEEKENDS: ReadonlySet<string> = new Set();

/**
 * The longest run of every counted nurse who works a weekend of this schedule,
 * as its Saturdays, and which of them are not this schedule's own. For the
 * rule, the cards and the export, which name nurses.
 */
export function longestRunByStaff(
  ownRows: readonly RunRow[],
  outsideRows: readonly RunRow[],
  counted: (staffId: string) => boolean,
): Map<string, { weekends: string[]; elsewhere: string[] }> {
  const own = weekendIdsByStaff(ownRows, counted);
  const outside = weekendIdsByStaff(outsideRows, counted);
  return new Map(
    [...own].map(([staffId, ids]) => {
      const weekends = longestRun(ids, outside.get(staffId) ?? NO_WEEKENDS);
      return [
        staffId,
        { weekends, elsewhere: weekends.filter((w) => !ids.has(w)) },
      ];
    }),
  );
}

/**
 * The counted nurses with a run over the maximum that holds a weekend of this
 * schedule and one of a later schedule, each with the later weekends in it.
 * `earlierRows` as `runOutsideRows` gives them; `laterRows`
 * the later schedules' weekend shifts, all of them, not only the first week's.
 */
export function runsAcross(
  ownRows: readonly RunRow[],
  earlierRows: readonly RunRow[],
  laterRows: readonly RunRow[],
  counted: (staffId: string) => boolean,
  max: number,
): Map<string, string[]> {
  const own = weekendIdsByStaff(ownRows, counted);
  const back = weekendIdsByStaff(earlierRows, counted);
  const later = weekendIdsByStaff(laterRows, counted);
  const out = new Map<string, string[]>();
  for (const [staffId, ids] of own) {
    const before = back.get(staffId) ?? NO_WEEKENDS;
    const after = new Set(
      [...(later.get(staffId) ?? NO_WEEKENDS)].filter(
        (w) => !ids.has(w) && !before.has(w),
      ),
    );
    const across = countedRuns(ids, new Set([...before, ...after]))
      .filter((run) => run.length > max)
      .flatMap((run) => run.filter((w) => after.has(w)));
    if (across.length > 0) out.set(staffId, across);
  }
  return out;
}

/**
 * The runs of every counted nurse who works at least one weekend of this
 * schedule. `ownRows` are the schedule's rows; `outsideRows` the rows of other
 * schedules and just outside the period. `counted` says who takes part.
 */
export function runsByStaff(
  ownRows: readonly RunRow[],
  outsideRows: readonly RunRow[],
  counted: (staffId: string) => boolean,
  max: number,
): Map<string, NurseRuns> {
  const own = weekendIdsByStaff(ownRows, counted);
  const outside = weekendIdsByStaff(outsideRows, counted);
  const out = new Map<string, NurseRuns>();
  for (const [staffId, ids] of own)
    out.set(staffId, nurseRuns(ids, outside.get(staffId) ?? NO_WEEKENDS, max));
  return out;
}

/**
 * The step's objective, compared in this order (lower is better on each):
 * the longest run over the maximum, how many nurses are over it, the weekends
 * over it in all.
 */
export interface RunObjective {
  longestOver: number;
  staffOver: number;
  totalOver: number;
}

export function runObjective(runs: Iterable<NurseRuns>): RunObjective {
  let longestOver = 0;
  let staffOver = 0;
  let totalOver = 0;
  for (const r of runs) {
    longestOver = Math.max(longestOver, r.longestOver);
    if (r.totalOver > 0) staffOver++;
    totalOver += r.totalOver;
  }
  return { longestOver, staffOver, totalOver };
}

/** Negative when `a` is better (fewer weekends in a row over the maximum), 0 when equal. */
export function compareRunObjective(a: RunObjective, b: RunObjective): number {
  return (
    a.longestOver - b.longestOver ||
    a.staffOver - b.staffOver ||
    a.totalOver - b.totalOver
  );
}
