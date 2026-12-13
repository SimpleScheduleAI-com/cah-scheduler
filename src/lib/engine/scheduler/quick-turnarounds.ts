/**
 * Quick night-to-day turnarounds: one definition, for the closing phase
 * (`closing-phase.ts`) and its measurements. Pure, no database.
 *
 * A quick turnaround is a day shift (a "day" or "evening" shift) that starts
 * less than 48 hours after the end of a night shift worked by the same nurse.
 * Exactly 48 hours is not quick. A night ends at its start plus its length
 * (a 19:00 night of 12 hours ends at 07:00 the next morning). Dates and times
 * are read as written, without time zones, as every other rule reads them.
 *
 * Her shifts in other units' schedules and just outside the period count (the
 * scheduler's `priorAssignments`, marked `outside`): a turnaround counts when
 * at least one of its two shifts is of this schedule, as a run of weekends
 * counts only when it holds one of the schedule's weekends. Each day shift
 * counts once, however many nights end within 48 hours before it. On-call
 * shifts take no part.
 *
 * Who is counted is the caller's choice; the closing phase counts regular
 * staff and per-diem staff (fatigue is not an employment-type matter), never
 * agency (`countsForTurnarounds`).
 *
 * Why it matters: a nurse coming off nights needs time to turn her sleep
 * around before a day shift. The audit of 2026-12-13 found these turnarounds
 * piled on the nurses whose shift preference is "any", and no rule, score or
 * step saw them.
 */

/** A day shift starting less than this many hours after a night ends is a quick turnaround. */
export const QUICK_TURNAROUND_HOURS = 48;

/** A worked shift as the count reads it. */
export interface TimedRow {
  date: string; // YYYY-MM-DD
  startTime: string; // HH:MM
  durationHours: number;
  shiftType: string;
  /** True for rows of other schedules or just outside the period. */
  outside?: boolean;
}

/** One quick turnaround: the night and the day shift that follows it too soon. */
export interface QuickTurnaround<R extends TimedRow> {
  night: R;
  day: R;
}

const EPS = 1e-9;

/** Hours since 1970-01-01 00:00 at the date's midnight (remembered: read millions of times by the closing phase). */
const midnightHours = new Map<string, number>();
const dayHour = (date: string): number => {
  let h = midnightHours.get(date);
  if (h === undefined) {
    h = Date.parse(`${date}T00:00:00Z`) / 3_600_000;
    midnightHours.set(date, h);
  }
  return h;
};

/** Hours since 1970-01-01 00:00 at the row's start, read as written. */
function startHour(r: TimedRow): number {
  const [h, m] = r.startTime.split(":").map(Number);
  return dayHour(r.date) + h + (m || 0) / 60;
}

export const isNightShift = (r: Pick<TimedRow, "shiftType">): boolean =>
  r.shiftType === "night";

export const isDayShift = (r: Pick<TimedRow, "shiftType">): boolean =>
  r.shiftType === "day" || r.shiftType === "evening";

/**
 * The quick turnarounds in one nurse's rows (hers in this schedule and, marked
 * `outside`, elsewhere). Each pairs the day shift with the latest night ending
 * less than 48 hours before it (a night of this schedule when the day shift is
 * outside it).
 */
export function quickTurnarounds<R extends TimedRow>(
  rows: readonly R[],
): QuickTurnaround<R>[] {
  const nights = rows
    .filter(isNightShift)
    .map((r) => ({ r, end: startHour(r) + r.durationHours }))
    .sort((a, b) => b.end - a.end);
  const out: QuickTurnaround<R>[] = [];
  for (const day of rows) {
    if (!isDayShift(day)) continue;
    const start = startHour(day);
    const near = nights.filter(
      (n) =>
        start - n.end > -EPS && start - n.end < QUICK_TURNAROUND_HOURS - EPS,
    );
    const night = day.outside ? near.find((n) => !n.r.outside) : near[0];
    if (night) out.push({ night: night.r, day });
  }
  return out;
}

/** How many quick turnarounds one nurse's rows hold. */
export function quickTurnaroundCount(rows: readonly TimedRow[]): number {
  return quickTurnarounds(rows).length;
}

/** Whose turnarounds count: everyone but agency. */
export function countsForTurnarounds(staff: {
  employmentType: string;
}): boolean {
  return staff.employmentType !== "agency";
}
