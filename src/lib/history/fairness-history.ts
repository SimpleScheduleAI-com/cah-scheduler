/**
 * What earlier schedules say about each nurse's weekends (1.34.0): worked out
 * once when a schedule is generated or its rules are evaluated, and read by
 * everything that counts weekends in a row. Pure, no database (the cards'
 * code imports it); `loadFairnessHistory` (load-fairness-history.ts) reads the
 * rows it is built from.
 *
 * Which earlier schedule counts on a date is `recordScheduleFor`'s answer and
 * nobody else's. The six months of shifts themselves never reach the
 * scheduler: only weekend ids (Saturdays) do, so hours, rest and cost still
 * see the 7 days of `priorAssignments` and nothing more.
 */
import {
  addDays,
  getWeekendId,
  isWeekend,
  utcDayOfWeek,
} from "@/lib/date/week";
import { isRegularStaff } from "@/lib/engine/scheduler/contract";
import type { StaffInfo } from "@/lib/engine/rules/types";
import { isQualifiedForUnit } from "@/lib/staffing/unit-qualification";
import type { HolidayHistory } from "./holiday-history";
import {
  isPosted,
  recordScheduleFor,
  type HistorySchedule,
} from "./record-schedules";

/** How far back earlier schedules are read: 26 whole weekends. One number for every unit. */
export const FAIRNESS_LOOKBACK_WEEKS = 26;

/** One working shift of any schedule. */
export interface HistoryRow {
  staffId: string;
  date: string; // YYYY-MM-DD, the day the shift starts
  scheduleId: string;
  /** The unit of the schedule the row belongs to. */
  unit: string;
}

/** An earlier schedule that was read, as the screens name it. */
export interface ScheduleRead {
  name: string;
  unit: string;
  /** Posted now, or archived after it was posted. */
  posted: boolean;
}

export interface FairnessHistory {
  /** The start of the schedule this was worked out for: only dates before it are history. */
  before: string;
  /** The first date read. */
  from: string;
  /** The record of at least one date in [from, before), in order of start date, unit, name. */
  schedulesRead: (ScheduleRead & { id: string })[];
  /**
   * Weekends worked (Saturdays), by nurse, on a day before `before`, in any
   * unit's record schedule. Everyone who worked one; the readers choose whom
   * they count.
   */
  earlierWeekends: Map<string, Set<string>>;
  /** The names of the schedules those weekends were worked in: `<staff id> <Saturday>` to names, for messages. */
  workedIn?: Map<string, string[]>;
  /**
   * Weekends she could have worked, for each active regular nurse who may work
   * the schedule's unit and is not weekend-exempt: a record schedule exists in
   * a unit she can work, no day of it is before her hire date and she was not
   * on approved leave on either day. A weekend she did work always counts.
   * Read by the six-month share of weekends (weekend-fair-number.ts, 1.35.0).
   */
  available: Map<string, Set<string>>;
  /** The other weekends of such a unit, by why she could not work them: before her hire date, else approved leave. */
  beforeHire?: Map<string, Set<string>>;
  onLeave?: Map<string, Set<string>>;
  /**
   * True on the copy the builds with `SHARE_NOT_COUNTED` read (variants.ts):
   * the six-month share is off. Placement does not aim at it (`weekendTargets`
   * is empty) and the weekend trade sees this schedule alone. The runs count.
   */
  shareOff?: boolean;
  /** Holidays over the twelve months that end with this schedule (1.36.0). */
  holidays?: HolidayHistory;
}

/** What the weekend counts need of the record. */
export type EarlierWeekends = Pick<
  FairnessHistory,
  "before" | "earlierWeekends"
>;

/** A nurse as the record reads her. */
export type HistoryStaff = Pick<
  StaffInfo,
  | "id"
  | "employmentType"
  | "homeUnit"
  | "crossTrainedUnits"
  | "isActive"
  | "weekendExempt"
  | "hireDate"
>;

export interface HistoryLeave {
  staffId: string;
  startDate: string;
  endDate: string;
}

/** The first date of the window that ends the day before `startDate`. */
export function historyWindowStart(startDate: string): string {
  return addDays(startDate, -FAIRNESS_LOOKBACK_WEEKS * 7);
}

/**
 * Builds the record. `rows` may hold any dates and schedules: a row counts
 * only when it is dated in the window and its schedule is the record for its
 * unit on its date. `leaves` are approved leaves.
 */
export function buildFairnessHistory(
  target: { id: string; unit: string; startDate: string },
  schedules: readonly HistorySchedule[],
  rows: readonly HistoryRow[],
  staff: Iterable<HistoryStaff> = [],
  leaves: readonly HistoryLeave[] = [],
): FairnessHistory {
  const before = target.startDate;
  const from = historyWindowStart(before);

  // The record per unit and date, asked once each.
  const recordOf = new Map<string, HistorySchedule>();
  const key = (unit: string, date: string) => `${date} ${unit}`;
  const read = new Map<string, HistorySchedule>();
  for (const unit of new Set(schedules.map((s) => s.unit))) {
    for (let date = from; date < before; date = addDays(date, 1)) {
      const record = recordScheduleFor(schedules, unit, date, target.id);
      if (!record) continue;
      recordOf.set(key(unit, date), record);
      read.set(record.id, record);
    }
  }

  // A weekend whose Saturday is before the window is left out whole, so the
  // window always holds the same number of weekends.
  const earlierWeekends = new Map<string, Set<string>>();
  const workedIn = new Map<string, string[]>();
  for (const r of rows) {
    if (r.date >= before || !isWeekend(r.date)) continue;
    const saturday = getWeekendId(r.date);
    if (saturday < from) continue;
    const record = recordOf.get(key(r.unit, r.date));
    if (record?.id !== r.scheduleId) continue;
    const at = `${r.staffId} ${saturday}`;
    const names = workedIn.get(at) ?? [];
    if (!names.includes(record.name)) workedIn.set(at, [...names, record.name]);
    const worked = earlierWeekends.get(r.staffId) ?? new Set<string>();
    worked.add(saturday);
    earlierWeekends.set(r.staffId, worked);
  }

  // The units with a record on each weekend.
  const unitsOf = new Map<string, Set<string>>();
  for (const [k, s] of recordOf) {
    const date = k.slice(0, 10);
    if (!isWeekend(date) || getWeekendId(date) < from) continue;
    const units = unitsOf.get(getWeekendId(date)) ?? new Set<string>();
    units.add(s.unit);
    unitsOf.set(getWeekendId(date), units);
  }
  const available = new Map<string, Set<string>>();
  const beforeHire = new Map<string, Set<string>>();
  const onLeave = new Map<string, Set<string>>();
  for (const s of staff) {
    if (!s.isActive || s.weekendExempt || !isRegularStaff(s)) continue;
    if (!isQualifiedForUnit(s, target.unit)) continue;
    const hers = leaves.filter((l) => l.staffId === s.id);
    const could = new Set(earlierWeekends.get(s.id) ?? []);
    const early = new Set<string>();
    const away = new Set<string>();
    for (const [saturday, units] of unitsOf) {
      const days = [saturday, addDays(saturday, 1)];
      if (![...units].some((u) => isQualifiedForUnit(s, u))) continue;
      if (could.has(saturday)) continue;
      if (days.some((d) => !!s.hireDate && d < s.hireDate)) early.add(saturday);
      else if (
        days.some((d) => hers.some((l) => l.startDate <= d && d <= l.endDate))
      )
        away.add(saturday);
      else could.add(saturday);
    }
    available.set(s.id, could);
    if (early.size > 0) beforeHire.set(s.id, early);
    if (away.size > 0) onLeave.set(s.id, away);
  }

  return {
    before,
    from,
    schedulesRead: [...read.values()]
      .sort(
        (a, b) =>
          a.startDate.localeCompare(b.startDate) ||
          a.unit.localeCompare(b.unit) ||
          a.name.localeCompare(b.name) ||
          a.id.localeCompare(b.id),
      )
      .map((s) => ({
        id: s.id,
        name: s.name,
        unit: s.unit,
        posted: isPosted(s),
      })),
    earlierWeekends,
    workedIn,
    available,
    beforeHire,
    onLeave,
  };
}

/** The earlier schedules read, as stored with an option's figures and shown on the pages. */
export function schedulesReadOf(history: FairnessHistory): ScheduleRead[] {
  return history.schedulesRead.map(({ name, unit, posted }) => ({
    name,
    unit,
    posted,
  }));
}

const NONE: readonly string[] = [];
const runsCache = new WeakMap<object, Map<string, readonly string[]>>();

/**
 * The run she arrives with: the earlier weekends that can be in one run with a
 * weekend of the new schedule, that is, those in a row ending at the last
 * weekend before the start. When the start splits a weekend (it is a Sunday),
 * that weekend is in it if she worked the Saturday, and the weekends in a row
 * before it are in it either way: her Sunday would join them. A weekend not
 * worked ends the run, whatever the reason.
 */
export function incomingRun(
  history: EarlierWeekends | undefined,
  staffId: string,
): readonly string[] {
  if (!history) return NONE;
  let cache = runsCache.get(history);
  if (!cache) runsCache.set(history, (cache = new Map()));
  const hit = cache.get(staffId);
  if (hit) return hit;
  const worked = history.earlierWeekends.get(staffId);
  const run: string[] = [];
  if (worked) {
    // The last Saturday before the start: 1 day back from a Sunday, 7 from a Saturday.
    const startDay = utcDayOfWeek(history.before);
    const split = startDay === 0;
    const last = addDays(history.before, -(startDay + 1));
    if (worked.has(last)) run.push(last);
    if (split || run.length > 0)
      for (let w = addDays(last, -7); worked.has(w); w = addDays(w, -7))
        run.push(w);
  }
  cache.set(staffId, run);
  return run;
}

/**
 * Weekends worked in the `weeks` before the start, the last seven days left out
 * (they are in the scheduler's state), by nurse: the tie-break of the builds
 * made without the six-month share, as every build had it until 1.35.0.
 */
export function recentWeekends(
  history: EarlierWeekends,
  weeks: number,
): Map<string, number> {
  const from = addDays(history.before, -weeks * 7);
  const to = addDays(history.before, -7);
  const out = new Map<string, number>();
  for (const [id, worked] of history.earlierWeekends) {
    const n = [...worked].filter((w) => w >= from && w < to).length;
    if (n > 0) out.set(id, n);
  }
  return out;
}
