/**
 * What earlier schedules say about each nurse's holidays (1.36.0; founder,
 * 2026-12-21: a rolling twelve months, not the calendar year). Part of the
 * record of earlier schedules (fairness-history.ts), read from the shifts
 * nurses really worked, by the same rule for which schedule counts. The holiday
 * list table (`staff_holiday_assignment`) is not read: it has no date and does
 * not know which schedule counts. Pure, no database.
 */
import { addDays } from "@/lib/date/week";
import { isRegularStaff } from "@/lib/engine/scheduler/contract";
import {
  holidaysOf,
  type Holiday,
  type HolidayDay,
} from "@/lib/holidays/holiday-groups";
import { isQualifiedForUnit } from "@/lib/staffing/unit-qualification";
import type {
  HistoryLeave,
  HistoryRow,
  HistoryStaff,
} from "./fairness-history";
import { recordScheduleFor, type HistorySchedule } from "./record-schedules";

export interface HolidayHistory {
  /** First day of the twelve months that end on the schedule's last day. */
  from: string;
  /** Holidays with a day in [from, start of the schedule), with those days only. */
  earlier: Holiday[];
  /** Of them, by nurse, the ones (keys) she worked in any unit's real schedule. */
  worked: Map<string, Set<string>>;
  /** The days of those holidays she worked, for the texts that name them (1.37.0). */
  workedOn: Map<string, Set<string>>;
  /**
   * The ones she could have worked, those she worked included, for each active
   * regular nurse who may work the unit and is not weekend-exempt: a real
   * schedule exists that day in a unit she can work, she was hired and not on
   * approved leave.
   */
  had: Map<string, Set<string>>;
  /** The others of such a unit, by why she could not work them. */
  onLeave: Map<string, Set<string>>;
  beforeHire: Map<string, Set<string>>;
  /** For each holiday of the schedule (key), who worked it the last time it came round. */
  lastTime: Map<string, Set<string>>;
}

/** The first day of the twelve months ending on `end`. */
export function holidayWindowStart(end: string): string {
  const year = Number(end.slice(0, 4)) - 1;
  const day = end.slice(5) === "02-29" ? "02-28" : end.slice(5);
  return addDays(`${year}-${day}`, 1);
}

/**
 * The first holiday date read: twelve months, or as far back as a holiday of
 * the schedule can have been last time (Thanksgiving moves by up to a week).
 */
export function holidayReadFrom(startDate: string, endDate: string): string {
  const lastTime = addDays(startDate, -372);
  const window = holidayWindowStart(endDate);
  return lastTime < window ? lastTime : window;
}

/** `days`: the active days of the holiday list, any dates. The other inputs as for `buildFairnessHistory`. */
export function buildHolidayHistory(
  target: { id: string; unit: string; startDate: string; endDate: string },
  days: readonly HolidayDay[],
  schedules: readonly HistorySchedule[],
  rows: readonly HistoryRow[],
  staff: Iterable<HistoryStaff> = [],
  leaves: readonly HistoryLeave[] = [],
): HolidayHistory {
  const start = target.startDate;
  const from = holidayWindowStart(target.endDate);
  const readFrom = holidayReadFrom(start, target.endDate);
  const before = holidaysOf(
    days.filter((d) => d.date >= readFrom && d.date < start),
  );
  const here = holidaysOf(
    days.filter((d) => d.date >= start && d.date <= target.endDate),
  );
  const keyOf = new Map(before.flatMap((h) => h.days.map((d) => [d, h.key])));

  // The real schedule of each unit on each holiday date.
  const units = [...new Set(schedules.map((s) => s.unit))];
  const record = new Map<string, string>();
  for (const date of keyOf.keys())
    for (const unit of units) {
      const s = recordScheduleFor(schedules, unit, date, target.id);
      if (s) record.set(`${date} ${unit}`, s.id);
    }

  const workedDates = new Map<string, Set<string>>();
  for (const r of rows) {
    if (!keyOf.has(r.date)) continue;
    if (record.get(`${r.date} ${r.unit}`) !== r.scheduleId) continue;
    const dates = workedDates.get(r.staffId) ?? new Set<string>();
    dates.add(r.date);
    workedDates.set(r.staffId, dates);
  }

  const earlier = before
    .map((h) => ({ ...h, days: h.days.filter((d) => d >= from) }))
    .filter((h) => h.days.length > 0);
  const worked = new Map<string, Set<string>>();
  const workedOn = new Map<string, Set<string>>();
  for (const [id, dates] of workedDates) {
    const counted = [...dates].filter((d) => d >= from);
    if (counted.length > 0) workedOn.set(id, new Set(counted));
    const keys = earlier
      .filter((h) => h.days.some((d) => dates.has(d)))
      .map((h) => h.key);
    if (keys.length > 0) worked.set(id, new Set(keys));
  }

  const lastTime = new Map<string, Set<string>>();
  for (const h of here) {
    const last = before.filter((b) => b.name === h.name && b.key !== h.key);
    const days = last.at(-1)?.days ?? [];
    lastTime.set(
      h.key,
      new Set(
        [...workedDates]
          .filter(([, dates]) => days.some((d) => dates.has(d)))
          .map(([id]) => id),
      ),
    );
  }

  const had = new Map<string, Set<string>>();
  const onLeave = new Map<string, Set<string>>();
  const beforeHire = new Map<string, Set<string>>();
  for (const s of staff) {
    if (!s.isActive || s.weekendExempt || !isRegularStaff(s)) continue;
    if (!isQualifiedForUnit(s, target.unit)) continue;
    const hers = leaves.filter((l) => l.staffId === s.id);
    const could = new Set(worked.get(s.id) ?? []);
    const away = new Set<string>();
    const early = new Set<string>();
    for (const h of earlier) {
      if (could.has(h.key)) continue;
      const open = h.days.filter((d) =>
        units.some((u) => record.has(`${d} ${u}`) && isQualifiedForUnit(s, u)),
      );
      if (open.length === 0) continue;
      const hired = open.filter((d) => !s.hireDate || d >= s.hireDate);
      if (hired.length === 0) early.add(h.key);
      else if (
        hired.every((d) => hers.some((l) => l.startDate <= d && d <= l.endDate))
      )
        away.add(h.key);
      else could.add(h.key);
    }
    had.set(s.id, could);
    if (away.size > 0) onLeave.set(s.id, away);
    if (early.size > 0) beforeHire.set(s.id, early);
  }
  return {
    from,
    earlier,
    worked,
    workedOn,
    had,
    onLeave,
    beforeHire,
    lastTime,
  };
}
