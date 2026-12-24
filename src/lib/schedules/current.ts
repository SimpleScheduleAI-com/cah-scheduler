/**
 * The one rule for which schedule a unit shows, what it is, and which shifts
 * count: the dashboard, the menu's badges, the To do page, the leader summary and
 * the analytics default go through it, so they cannot disagree, and a schedule
 * of the future or the past is never shown as if it were now.
 *
 * Pure: no database access. `today` is the hospital's date (`hospitalToday`).
 */

import { formatDay } from "@/lib/date/display";
import {
  recordScheduleFor,
  type HistorySchedule,
} from "@/lib/history/record-schedules";
import { PRN_TEMPLATE_SCHEDULE_ID } from "@/lib/prn-availability";

/** A schedule as these questions are asked of it (`loadSchedules`). */
export type CurrentCandidate = HistorySchedule;

/**
 * Archived schedules and the import's "PRN Import Template" schedule are never
 * current, whatever their dates or unit.
 */
export function isCurrentCandidate(
  s: Pick<CurrentCandidate, "id" | "status">,
): boolean {
  return s.status !== "archived" && s.id !== PRN_TEMPLATE_SCHEDULE_ID;
}

/**
 * Which of these schedules is the real one for a unit on a date: the record rule
 * (`recordScheduleFor`), the one definition for the whole app. One thing is
 * added for the screens: where that rule finds nothing because nobody works in
 * any draft yet, the same rule picks among the empty drafts, so that an empty
 * schedule is shown as empty and not as missing.
 */
export function realSchedule<T extends CurrentCandidate>(
  schedules: readonly T[],
  unitName: string,
  date: string,
): T | null {
  const asked = schedules.filter((s) => s.id !== PRN_TEMPLATE_SCHEDULE_ID);
  const real =
    recordScheduleFor(asked, unitName, date) ??
    recordScheduleFor(
      asked.map((s) => ({ ...s, hasWork: true })),
      unitName,
      date,
    );
  return schedules.find((s) => s.id === real?.id) ?? null;
}

/** A shift as `realShifts` asks about it. */
export interface AskedShift {
  scheduleId: string;
  date: string;
  /** Whether the shift has ended. */
  isOver: boolean;
}

export interface RealShifts {
  /** Real work: in the numbers of the dashboard, the leader summary and analytics. */
  counts: (shift: AskedShift) => boolean;
  /** Something about it can wait for the manager: it counts, and its schedule is not archived. */
  waits: (shift: AskedShift) => boolean;
}

/**
 * Which shifts are real work, for the pages that look at the whole hospital: a
 * shift counts only when its schedule is the real one for its unit and date.
 * For a shift that is over, an archived schedule nurses had seen (it was
 * posted) is asked too: that work was done. For one still to come it is not:
 * nobody works on under an archived schedule. `schedules` is every schedule,
 * the archived ones too (`loadAllSchedules`).
 */
export function realShifts(schedules: readonly CurrentCandidate[]): RealShifts {
  const byId = new Map(schedules.map((s) => [s.id, s]));
  const live = schedules.filter(isCurrentCandidate);
  const known = new Map<string, string | null>();
  const counts = ({ scheduleId, date, isOver }: AskedShift) => {
    const own = byId.get(scheduleId);
    if (!own) return false;
    const key = `${isOver} ${date} ${own.unit}`;
    let real = known.get(key);
    if (real === undefined) {
      real =
        realSchedule(isOver ? schedules : live, own.unit, date)?.id ?? null;
      known.set(key, real);
    }
    return real === own.id;
  };
  return {
    counts,
    waits: (s) => byId.get(s.scheduleId)?.status !== "archived" && counts(s),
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

/**
 * Whether a swap request still waits, by the shifts it names that still exist: one
 * of them must (`waits`). Without any shift it is a leftover to close, and does.
 */
export function swapCounts<T>(
  waits: (shift: T) => boolean,
  shifts: readonly (T | null | undefined)[],
): boolean {
  const known = shifts.filter((s): s is T => s != null);
  return known.length === 0 || known.some(waits);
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
      return `${nothing} Next: "${schedule.name}" starts ${formatDay(schedule.startDate)}.${schedule.status === "draft" ? " It is a draft, not published." : ""}`;
    case "ended":
      return `${nothing} The last one, "${schedule.name}", ended ${formatDay(schedule.endDate)}.`;
  }
}
