/**
 * Runs of weekends in a row, measured one way for the step that breaks them
 * (`breakWeekendRuns`), the fairness figures and the option cards. Pure, no
 * database, no scheduler state: the cards' code imports it.
 *
 * A weekend is the Saturday-anchored id of `getWeekendId` (Saturday and its
 * Sunday are one weekend). Two weekends are in a row when their Saturdays are
 * 7 days apart. A nurse's weekends are those she works in this schedule
 * ("own") and those she works in other schedules or just outside the period
 * (the scheduler's `priorAssignments`, the rows `weekend-limit.ts` reads): the
 * outside ones lengthen a run, and a run counts only when it holds at least one
 * weekend of this schedule, as the "Consecutive Weekends Penalty" rule reads
 * it. Who is counted is the caller's choice (regular staff, `isRegularStaff`).
 */
import { addDays, getWeekendId, isWeekend } from "@/lib/date/week";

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
 * The runs of one nurse. `own` and `outside` are her weekend ids (Saturdays);
 * an id in both counts as own.
 */
export function nurseRuns(
  own: ReadonlySet<string>,
  outside: ReadonlySet<string>,
  max: number,
): NurseRuns {
  const all = [...new Set([...own, ...outside])].sort();
  let longest = 0;
  let totalOver = 0;
  let run: string[] = [];
  const close = () => {
    if (run.length > 0 && run.some((id) => own.has(id))) {
      longest = Math.max(longest, run.length);
      totalOver += Math.max(0, run.length - max);
    }
  };
  for (const id of all) {
    if (run.length > 0 && addDays(run[run.length - 1], 7) !== id) {
      close();
      run = [];
    }
    run.push(id);
  }
  close();
  return { longest, longestOver: Math.max(0, longest - max), totalOver };
}

/** A worked row as the run count reads it. */
export interface RunRow {
  staffId: string;
  date: string; // YYYY-MM-DD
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
  const own = new Map<string, Set<string>>();
  const outside = new Map<string, Set<string>>();
  const put = (m: Map<string, Set<string>>, r: RunRow) => {
    if (!isWeekend(r.date) || !counted(r.staffId)) return;
    const ids = m.get(r.staffId) ?? new Set<string>();
    ids.add(getWeekendId(r.date));
    m.set(r.staffId, ids);
  };
  for (const r of ownRows) put(own, r);
  for (const r of outsideRows) put(outside, r);
  const out = new Map<string, NurseRuns>();
  for (const [staffId, ids] of own)
    out.set(staffId, nurseRuns(ids, outside.get(staffId) ?? new Set(), max));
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
