/**
 * The weekends each nurse already works after a schedule ends, in real
 * schedules made before it (1.37.3): the mirror of the earlier weekends of
 * `fairness-history.ts`, for the generator alone. Before, it saw the 7 days
 * after the end and no more, so the last weekend of this schedule and the first
 * two of the next, three in a row, looked like two.
 *
 * Only weekend ids (Saturdays) are kept, and only the counts of weekends in a
 * row read them: hours, rest, days in a row and cost still see the 7 days of
 * `priorAssignments` and nothing more. What a manager reads of a schedule looks
 * back only; the runs into the next one are named by `runsIntoNextOf`. Pure, no
 * database; `loadLaterWeekends` (load-later-weekends.ts) reads the rows.
 */
import {
  addDays,
  getWeekendId,
  isWeekend,
  utcDayOfWeek,
} from "@/lib/date/week";
import {
  FAIRNESS_LOOKBACK_WEEKS,
  type HistoryRow,
  type ScheduleRead,
} from "./fairness-history";
import {
  isPosted,
  realWorkSeenFrom,
  type HistorySchedule,
  type WorkingOn,
} from "./record-schedules";

export interface LaterWeekends {
  /** The last day of the schedule this was worked out for: only dates after it are read. */
  after: string;
  /** Weekends worked (Saturdays), by nurse, on a day after `after`, in any unit's real schedule. */
  worked: ReadonlyMap<string, ReadonlySet<string>>;
  /**
   * The schedules those weekends are in that a run of this schedule can go on
   * into (`outgoingRun`), the first one first (1.41.1): the card names them.
   */
  schedules?: ScheduleRead[];
}

/** The last Saturday read: as many weeks ahead as the record of earlier schedules looks back. */
export function laterWindowEnd(endDate: string): string {
  return addDays(endDate, FAIRNESS_LOOKBACK_WEEKS * 7);
}

/**
 * Builds it. `rows` are working shifts and may hold any dates and schedules: a
 * row counts only when it is real work seen from `target` (`realWorkSeenFrom`).
 */
export function buildLaterWeekends(
  target: WorkingOn,
  schedules: readonly HistorySchedule[],
  rows: readonly Omit<HistoryRow, "unit">[],
): LaterWeekends {
  const after = target.endDate;
  const until = laterWindowEnd(after);
  const real = realWorkSeenFrom(schedules, target);
  const worked = new Map<string, Set<string>>();
  const workedIn = new Map<string, Set<string>>();
  for (const r of rows) {
    if (r.date <= after || r.scheduleId === target.id || !isWeekend(r.date))
      continue;
    const saturday = getWeekendId(r.date);
    if (saturday > until || !real.counts(r)) continue;
    const hers = worked.get(r.staffId) ?? new Set<string>();
    hers.add(saturday);
    worked.set(r.staffId, hers);
    const key = `${r.staffId} ${saturday}`;
    workedIn.set(key, (workedIn.get(key) ?? new Set()).add(r.scheduleId));
  }
  const later: LaterWeekends = { after, worked };
  const read = new Set(
    [...worked.keys()].flatMap((id) =>
      outgoingRun(later, id).flatMap((w) => [...workedIn.get(`${id} ${w}`)!]),
    ),
  );
  later.schedules = schedules
    .filter((s) => read.has(s.id))
    .sort(
      (a, b) =>
        a.startDate.localeCompare(b.startDate) ||
        a.unit.localeCompare(b.unit) ||
        a.name.localeCompare(b.name),
    )
    .map((s) => ({ name: s.name, unit: s.unit, posted: isPosted(s) }));
  return later;
}

const NONE: readonly string[] = [];
const runsCache = new WeakMap<LaterWeekends, Map<string, readonly string[]>>();

/**
 * The run that waits for her: the later weekends that can be in one run with a
 * weekend of this schedule, that is, those in a row from the first weekend after
 * the end. When the end splits a weekend (it is a Saturday), that weekend is in
 * it if she works the Sunday, and the weekends in a row after it are in it
 * either way: her Saturday would join them. The mirror of `incomingRun`.
 */
export function outgoingRun(
  later: LaterWeekends | undefined,
  staffId: string,
): readonly string[] {
  if (!later) return NONE;
  let cache = runsCache.get(later);
  if (!cache) runsCache.set(later, (cache = new Map()));
  const hit = cache.get(staffId);
  if (hit) return hit;
  const worked = later.worked.get(staffId);
  const run: string[] = [];
  if (worked) {
    // The first weekend with a day after the end: the end itself when it is a
    // Saturday (0 days on), else the next Saturday (6 from a Sunday, 1 from a Friday).
    const endDay = utcDayOfWeek(later.after);
    const split = endDay === 6;
    const first = addDays(later.after, 6 - endDay);
    if (worked.has(first)) run.push(first);
    if (split || run.length > 0)
      for (let w = addDays(first, 7); worked.has(w); w = addDays(w, 7))
        run.push(w);
  }
  cache.set(staffId, run);
  return run;
}
