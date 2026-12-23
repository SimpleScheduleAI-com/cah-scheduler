/**
 * The one rule for which schedule a unit shows, what it is, and which shifts
 * count: the dashboard, the menu's badges, the To do page, the leader summary and
 * the analytics default go through it, so they cannot disagree, and a schedule
 * of the future or the past is never shown as if it were now.
 *
 * Pure: no database access. `today` is the hospital's date (`hospitalToday`).
 */

import { formatDateAs } from "@/lib/date/display";
import {
  isPosted,
  recordScheduleFor,
  type HistorySchedule,
  type HistoryStatus,
} from "@/lib/history/record-schedules";
import { PRN_TEMPLATE_SCHEDULE_ID } from "@/lib/prn-availability";

export interface CurrentCandidate {
  id: string;
  unit: string;
  status: string;
  startDate: string;
  endDate: string;
  createdAt?: string | null;
  publishedAt?: string | null;
  /** Somebody works in it; not known reads as yes. */
  hasWork?: boolean;
}

/**
 * Archived schedules and the import's "PRN Import Template" schedule are never
 * current, whatever their dates or unit.
 */
export function isCurrentCandidate(s: CurrentCandidate): boolean {
  return s.status !== "archived" && s.id !== PRN_TEMPLATE_SCHEDULE_ID;
}

const asHistory = (s: CurrentCandidate): HistorySchedule => ({
  ...s,
  name: s.id,
  status: s.status as HistoryStatus,
  publishedAt: s.publishedAt ?? null,
  createdAt: s.createdAt ?? "",
  hasWork: s.hasWork ?? true,
});

/**
 * Which schedule is the real one for a unit on a date when several cover it: the
 * one published last, else the newest draft. The rule of the earlier schedules
 * (`recordScheduleFor`) asked without the archived ones, which no longer hold.
 */
export function realSchedule<T extends CurrentCandidate>(
  schedules: readonly T[],
  unitName: string,
  date: string,
): T | null {
  const real = recordScheduleFor(
    schedules.filter(isCurrentCandidate).map(asHistory),
    unitName,
    date,
  );
  return schedules.find((s) => s.id === real?.id) ?? null;
}

/** A shift as `countsForUnit` asks about it. */
export interface CountedShift {
  scheduleId: string;
  date: string;
  /** Only asked for an archived schedule. */
  isOver?: boolean;
}

/**
 * Whether a shift counts anywhere:
 * - of an archived schedule: only when nurses had seen it (it was published) and
 *   the shift is over. That is history: give the archived schedules only to a
 *   reader of the past. Without them nothing archived counts or waits;
 * - of any other: unless another, published schedule of the unit is the real one
 *   for the date.
 */
export function countsForUnit(
  schedules: readonly CurrentCandidate[],
): (shift: CountedShift) => boolean {
  const byId = new Map(schedules.map((s) => [s.id, s]));
  const known = new Map<string, CurrentCandidate | null>();
  return ({ scheduleId, date, isOver = false }) => {
    const own = byId.get(scheduleId);
    if (!own || own.id === PRN_TEMPLATE_SCHEDULE_ID) return false;
    if (own.status === "archived") return isOver && isPosted(asHistory(own));
    const key = `${own.unit}|${date}`;
    if (!known.has(key))
      known.set(key, realSchedule(schedules, own.unit, date));
    const real = known.get(key);
    return !real || real.id === own.id || real.status !== "published";
  };
}

/**
 * - `current`: published and covers today;
 * - `draft`: covers today but is not published;
 * - `next`: nothing covers today, this one starts next (published or not);
 * - `ended`: nothing covers today or follows, this one was the last.
 */
export type ShownState = "current" | "draft" | "next" | "ended";

export interface ShownSchedule<T> {
  schedule: T;
  state: ShownState;
}

/**
 * The schedule a unit shows today. With `unitName` null every unit's schedules
 * are candidates (a hospital with one unit).
 */
export function shownSchedule<T extends CurrentCandidate>(
  unitName: string | null,
  schedules: readonly T[],
  today: string,
): ShownSchedule<T> | null {
  const candidates = schedules.filter(
    (s) => isCurrentCandidate(s) && (unitName === null || s.unit === unitName),
  );
  // Several may cover the date: the real one is asked for, here and everywhere.
  const realOn = (date: string): T | null => {
    const real = realSchedule(
      candidates.map((s) => ({ ...s, unit: "" })),
      "",
      date,
    );
    return candidates.find((s) => s.id === real?.id) ?? null;
  };

  const covering = realOn(today);
  if (covering)
    return {
      schedule: covering,
      state: covering.status === "published" ? "current" : "draft",
    };
  const starts = candidates.map((s) => s.startDate).filter((d) => d > today);
  const next = starts.length > 0 ? realOn(starts.sort()[0]) : null;
  if (next) return { schedule: next, state: "next" };
  const lastDay = candidates
    .map((s) => s.endDate)
    .sort()
    .at(-1);
  const ended = lastDay ? realOn(lastDay) : null;
  return ended ? { schedule: ended, state: "ended" } : null;
}

const longDate = (iso: string) => formatDateAs(iso, "EEE, MMM d");

/**
 * Whether a swap request counts, by the shifts it names that still exist: one of
 * them must count. Without any shift it is a leftover to close, and does.
 */
export function swapCounts<T extends CountedShift>(
  counts: (shift: T) => boolean,
  shifts: readonly (T | null | undefined)[],
): boolean {
  const known = shifts.filter((s): s is T => s != null);
  return known.length === 0 || known.some(counts);
}

/** What the screens say beside the schedule; null when it is published and covers today. */
export function shownScheduleNote(
  unitName: string | null,
  shown: ShownSchedule<{
    name: string;
    status: string;
    startDate: string;
    endDate: string;
  }> | null,
): string | null {
  const forUnit = unitName ? ` for ${unitName}` : "";
  if (!shown) return `No schedule yet${forUnit}.`;
  const { schedule, state } = shown;
  const nothing = `No schedule covers today${forUnit}.`;
  switch (state) {
    case "current":
      return null;
    case "draft":
      return "Draft, not published";
    case "next":
      return `${nothing} Next: "${schedule.name}" starts ${longDate(schedule.startDate)}.${schedule.status === "draft" ? " It is a draft, not published." : ""}`;
    case "ended":
      return `${nothing} The last one, "${schedule.name}", ended ${longDate(schedule.endDate)}.`;
  }
}
