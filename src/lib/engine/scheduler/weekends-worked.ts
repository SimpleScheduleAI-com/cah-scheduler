/**
 * Weekends worked against the unit's weekend limit (1.26.0): the one meaning
 * of "a weekend" and the one limit, for the generator (greedy's choice, the
 * closing phase, the free-exchange gate), the rule engine's "Weekends Over the
 * Limit" flag, the fairness order and the cards. Pure, no database.
 *
 * A weekend is a Saturday and its Sunday (the Saturday-anchored id of
 * `getWeekendId`). A nurse works a weekend when she has at least one shift
 * dated on its Saturday or Sunday; working both days is still one weekend.
 * Shifts she holds in other units' schedules inside the period count; shifts
 * outside the period (the 7 days before and after it) do not. What date a
 * night shift belongs to is unchanged: the date it starts.
 *
 * The limit is the unit's `weekendShiftsRequired` per `schedulePeriodWeeks`
 * (3 per 6 weeks by default), scaled to the schedule's length: max(1,
 * round(required × weeks / periodWeeks)), weeks counted from the first to the
 * last shift date (a 4-week schedule: 2). `scaledWeekendLimit` is the one
 * formula: the generator stores its answer in its context's
 * `unitConfig.weekendShiftsRequired` (`buildSchedulerContext`), and the rule
 * engine calls it on the stored unit, so the flag and the builder read the
 * same number.
 *
 * Who is held to the limit is the caller's choice: regular staff (full-time,
 * part-time, float; `isRegularStaff`) who are not weekend-exempt, as for the
 * other fairness measures.
 *
 * Over the limit: the weekends a nurse works beyond the limit, counted only up
 * to the number of weekends she works in THIS schedule (`overLimit`). A
 * weekend over that falls only in another unit's schedule is not this
 * schedule's to remove or to flag; that schedule counts it. So the flag (one
 * per weekend over, on this schedule's shifts) and the builder's count agree.
 */
import {
  addDays,
  getWeekendId,
  isWeekend,
  utcDayOfWeek,
  weekdayName,
} from "@/lib/date/week";
import {
  schedulesReadOf,
  type FairnessHistory,
} from "@/lib/history/fairness-history";
import type { LaterWeekends } from "@/lib/history/later-weekends";
import {
  decidingRunRows,
  runOutsideRows,
  weekendRunMaximum,
  type RunRow,
} from "./weekend-run-facts";

/** The scheduler-side unit facts the limit is made from. */
export interface WeekendLimitUnit {
  weekendShiftsRequired: number;
  schedulePeriodWeeks: number;
}

/** First and last date of `dates` (YYYY-MM-DD); null when there are none. */
export function periodOfDates(
  dates: Iterable<string>,
): { start: string; end: string } | null {
  let start: string | null = null;
  let end: string | null = null;
  for (const d of dates) {
    if (start === null || d < start) start = d;
    if (end === null || d > end) end = d;
  }
  return start === null || end === null ? null : { start, end };
}

const dayNumber = (date: string): number =>
  Math.round(Date.parse(`${date}T00:00:00Z`) / 86_400_000);

/**
 * The unit's weekend number scaled to a period from `start` to `end`
 * (inclusive): max(1, round(required × weeks / periodWeeks)). A standard
 * 6-week period gives the stored number itself.
 */
export function scaledWeekendLimit(
  unit: WeekendLimitUnit,
  period: { start: string; end: string },
): number {
  const weeks = (dayNumber(period.end) - dayNumber(period.start) + 1) / 7;
  return Math.max(
    1,
    Math.round((unit.weekendShiftsRequired * weeks) / unit.schedulePeriodWeeks),
  );
}

/**
 * The weekend a date belongs to: its Saturday id and its day (6 Saturday, 0
 * Sunday); null on a weekday. Remembered per date: the closing phase asks it
 * for the same few dozen dates many thousand times.
 */
const weekendDays = new Map<string, { saturday: string; day: 6 | 0 } | null>();
export function weekendOf(
  date: string,
): { saturday: string; day: 6 | 0 } | null {
  let w = weekendDays.get(date);
  if (w === undefined) {
    w = isWeekend(date)
      ? { saturday: getWeekendId(date), day: utcDayOfWeek(date) === 6 ? 6 : 0 }
      : null;
    weekendDays.set(date, w);
  }
  return w;
}

/** The weekends (Saturday ids) with at least one day inside the period. */
export function weekendsOfPeriod(period: {
  start: string;
  end: string;
}): string[] {
  const out = new Set<string>();
  for (let d = period.start; d <= period.end; d = addDays(d, 1))
    if (isWeekend(d)) out.add(getWeekendId(d));
  return [...out].sort();
}

/** A worked row as the count reads it. */
export interface WeekendRow {
  staffId: string;
  date: string; // YYYY-MM-DD
}

/** One nurse's weekends: in this schedule, and in all (other units' inside the period included). */
export interface NurseWeekends {
  own: Set<string>;
  all: Set<string>;
  /** Weekend id to the days worked on it (6 Saturday, 0 Sunday), every schedule, inside the period. */
  days: Map<string, Set<number>>;
}

/**
 * The weekends of every counted nurse who works at least one weekend of this
 * schedule. `ownRows` are this schedule's rows; `outsideRows` other
 * schedules' rows (any dates: those outside `period` are left out).
 */
export function weekendsByStaff(
  ownRows: readonly WeekendRow[],
  outsideRows: readonly WeekendRow[],
  period: { start: string; end: string } | null,
  counted: (staffId: string) => boolean,
): Map<string, NurseWeekends> {
  const out = new Map<string, NurseWeekends>();
  const day = (w: NurseWeekends, id: string, d: number) => {
    const set = w.days.get(id) ?? new Set<number>();
    set.add(d);
    w.days.set(id, set);
  };
  for (const r of ownRows) {
    const we = weekendOf(r.date);
    if (!we || !counted(r.staffId)) continue;
    let w = out.get(r.staffId);
    if (!w)
      out.set(
        r.staffId,
        (w = { own: new Set(), all: new Set(), days: new Map() }),
      );
    w.own.add(we.saturday);
    w.all.add(we.saturday);
    day(w, we.saturday, we.day);
  }
  if (!period) return out;
  for (const r of outsideRows) {
    if (r.date < period.start || r.date > period.end) continue;
    const we = weekendOf(r.date);
    if (!we) continue;
    const w = out.get(r.staffId);
    if (!w) continue;
    w.all.add(we.saturday);
    day(w, we.saturday, we.day);
  }
  return out;
}

/**
 * Her single-day weekends: weekends of this schedule, both days inside the
 * period, on which she works one day only (any schedule), leaving out a
 * weekend whose day off is one of her own preferred days off (that single day
 * is her wish, honoured; it costs nobody a weekend by itself). Pairing is
 * what the founder asked for ("whoever is working the weekend should work
 * Saturday and Sunday together", 2026-12-19); a single day a nurse did not
 * ask for is the cost a weekend day-off wish may not put on another nurse.
 */
export function singleDayWeekends(
  w: NurseWeekends | undefined,
  period: { start: string; end: string } | null,
  preferredDaysOff: readonly string[] = [],
): number {
  if (!w) return 0;
  let n = 0;
  for (const id of w.own) {
    const days = w.days.get(id);
    if (!days || days.size !== 1) continue;
    const sunday = addDays(id, 1);
    if (period && (id < period.start || sunday > period.end)) continue;
    if (preferredDaysOff.length > 0) {
      const off = days.has(6) ? "Sunday" : "Saturday";
      if (preferredDaysOff.includes(off)) continue;
    }
    n++;
  }
  return n;
}

/**
 * How one weekend shift moving from `giver` to `taker` changes the single-day
 * weekends (`singleDayWeekends`' meaning), read from who works which day:
 * `giverWorksOther` / `takerWorksOther` say whether each works the other day
 * of that weekend before the move. Only for nurses held to the limit
 * (`giverCounted`, `takerCounted`) and a weekend with both days in the period.
 * Used by the weekend sweep so it never proposes a move the weekend measures
 * would refuse.
 */
export function singleDaysChange(move: {
  date: string;
  period: { start: string; end: string } | null;
  giverCounted: boolean;
  giverWorksOther: boolean;
  giverDaysOff: readonly string[];
  takerCounted: boolean;
  takerWorksOther: boolean;
  takerDaysOff: readonly string[];
}): number {
  const we = weekendOf(move.date);
  if (!we) return 0;
  const sunday = addDays(we.saturday, 1);
  if (
    move.period &&
    (we.saturday < move.period.start || sunday > move.period.end)
  )
    return 0;
  const thisDay = we.day === 6 ? "Saturday" : "Sunday";
  const otherDay = we.day === 6 ? "Sunday" : "Saturday";
  let change = 0;
  // A single day is counted unless the day she does not work is her own wish.
  if (move.giverCounted) {
    if (move.giverWorksOther) {
      // Her pair becomes a single: she keeps the other day, not this one.
      if (!move.giverDaysOff.includes(thisDay)) change++;
    } else if (!move.giverDaysOff.includes(otherDay)) change--;
  }
  if (move.takerCounted) {
    if (move.takerWorksOther) {
      if (!move.takerDaysOff.includes(thisDay)) change--;
    } else if (!move.takerDaysOff.includes(otherDay)) change++;
  }
  return change;
}

/**
 * Weekends over the limit that belong to this schedule: max(0, all − limit),
 * at most the number of weekends she works here.
 */
export function overLimit(w: NurseWeekends | undefined, limit: number): number {
  if (!w) return 0;
  return Math.min(Math.max(0, w.all.size - limit), w.own.size);
}

/**
 * Which of her own weekends are the ones over the limit: the latest own
 * weekends, as many as `overLimit` (the flag is put on these).
 */
export function weekendsOverLimit(w: NurseWeekends, limit: number): string[] {
  const n = overLimit(w, limit);
  return n === 0 ? [] : [...w.own].sort().slice(-n);
}

/** Over the limit for a schedule: the most on one nurse, then the total; lower is better on each. */
export interface LimitObjective {
  most: number;
  total: number;
}

export function limitObjective(over: Iterable<number>): LimitObjective {
  let most = 0;
  let total = 0;
  for (const n of over) {
    most = Math.max(most, n);
    total += n;
  }
  return { most, total };
}

/** Negative when `a` is better (fewer weekends over the limit), 0 when equal. */
export function compareLimitObjective(
  a: LimitObjective,
  b: LimitObjective,
): number {
  return a.most - b.most || a.total - b.total;
}

/** The scheduler's period, limit and counted nurses, read once per context. */
export interface WeekendLimitFacts {
  period: { start: string; end: string } | null;
  limit: number;
  /** Weekends with a day in the period. */
  weekends: number;
}

const factsCache = new WeakMap<object, WeekendLimitFacts>();

/**
 * The limit facts of a scheduler context: the period from its shifts, the
 * limit as `buildSchedulerContext` stored it (`unitConfig.weekendShiftsRequired`,
 * already scaled; 3 without a unit, never below 1). Remembered per context.
 */
export function weekendLimitFacts(context: {
  shifts: readonly { date: string }[];
  unitConfig: { weekendShiftsRequired?: number | null } | null;
}): WeekendLimitFacts {
  const hit = factsCache.get(context);
  if (hit) return hit;
  const period = periodOfDates(context.shifts.map((s) => s.date));
  const facts: WeekendLimitFacts = {
    period,
    limit: Math.max(1, context.unitConfig?.weekendShiftsRequired ?? 3),
    weekends: period ? weekendsOfPeriod(period).length : 0,
  };
  factsCache.set(context, facts);
  return facts;
}

type FigureContext = {
  shifts: readonly { date: string }[];
  unitConfig:
    | ({ weekendShiftsRequired?: number | null } & {
        maxConsecutiveWeekends?: number | null;
      })
    | null;
  priorAssignments?: readonly WeekendRow[];
  fairnessHistory?: FairnessHistory;
  laterWeekends?: LaterWeekends;
};

/**
 * What `fairnessFigures` needs from a scheduler context to measure weekends:
 * the run maximum, the outside rows (with the weekends of earlier schedules:
 * they lengthen runs, and lie outside the period, so the weekend limit does
 * not read them), which earlier schedules were read, the weekend limit and the
 * period. One place, for two uses that must stay apart (1.37.0):
 *
 * - `decidingFigureOptions`: everything the generator decides with, the
 *   comparison between builds, the picks and the closing steps. Runs into
 *   later schedules that exist already count, as far as they go, so that none
 *   is built.
 * - `shownFigureOptions`: what is stored on a card and read on the schedule
 *   page and in the export. Looks back only.
 */
export const decidingFigureOptions = (context: FigureContext) =>
  figureOptions(context, decidingRunRows(context));
export const shownFigureOptions = (context: FigureContext) =>
  figureOptions(
    context,
    runOutsideRows(context.priorAssignments ?? [], context.fairnessHistory),
  );

function figureOptions(context: FigureContext, outside: readonly RunRow[]) {
  const facts = weekendLimitFacts(context);
  return {
    maxConsecutiveWeekends: weekendRunMaximum(context.unitConfig),
    outside,
    ...(context.fairnessHistory
      ? {
          history: {
            before: context.fairnessHistory.before,
            from: context.fairnessHistory.from,
            schedules: schedulesReadOf(context.fairnessHistory),
            ...(context.laterWeekends?.schedules?.length
              ? { later: context.laterWeekends.schedules }
              : {}),
          },
        }
      : {}),
    weekendLimit: {
      limit: facts.limit,
      period: facts.period,
      weekends: facts.weekends,
    },
  };
}
