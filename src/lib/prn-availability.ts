/**
 * Shared PRN-availability constants + pure helpers.
 *
 * Kept DB-free and side-effect-free so both the API routes and the client
 * pages can import them, and so the date-serialization logic is unit-testable
 * without a database.
 */

/**
 * Fixed schedule ID used as the FK anchor for ALL PRN availability rows.
 *
 * The rule engine loads PRN availability across every schedule (it never
 * filters by scheduleId), so this single anchor has no scheduling impact — it
 * only satisfies the `prn_availability.schedule_id` NOT NULL foreign key. The
 * Excel import, the seed, the manager quick-entry dialog and the nurse
 * self-service page all tie their rows to this ID.
 *
 * The matching schedule row ("PRN Import Template") is created when it is first
 * needed by `ensurePrnTemplateSchedule` (`src/lib/staffing/prn-template.ts`):
 * call that before writing an availability row, never insert the record by hand.
 */
export const PRN_TEMPLATE_SCHEDULE_ID = "00000000-0000-0000-0000-000000000001";

/** Matches a YYYY-MM-DD calendar date. */
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Normalize a set of availability dates into the canonical stored form: a
 * de-duplicated, chronologically sorted array of YYYY-MM-DD strings with any
 * malformed entries dropped. `prn_availability.available_dates` is a JSON
 * `string[]` column, so this is the exact shape the POST/PUT handlers persist.
 */
export function serializeAvailableDates(dates: readonly string[]): string[] {
  const seen = new Set<string>();
  for (const raw of dates) {
    const value = typeof raw === "string" ? raw.trim() : "";
    if (ISO_DATE_RE.test(value)) {
      seen.add(value);
    }
  }
  return Array.from(seen).sort();
}

/** A YYYY-MM-DD string for a day that exists (not 2026-02-30). */
function isRealIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !ISO_DATE_RE.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return (
    !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === value
  );
}

/** Why a submitted date list cannot be saved, in plain words; null when it can. */
export function availableDatesProblem(dates: unknown): string | null {
  if (!Array.isArray(dates)) return "Send the list of available dates.";
  const wrong = dates.findIndex((d) => !isRealIsoDate(d));
  if (wrong !== -1) {
    return `"${String(dates[wrong])}" is not a valid date. Use year-month-day, for example 2026-07-04.`;
  }
  const twice = dates.find((d, i) => dates.indexOf(d) !== i);
  return twice ? `The date ${twice} is in the list twice.` : null;
}

const DAY_NAME_TO_INDEX: Record<string, number> = {
  Sunday: 0,
  Monday: 1,
  Tuesday: 2,
  Wednesday: 3,
  Thursday: 4,
  Friday: 5,
  Saturday: 6,
};

/**
 * Expands full day names (["Monday", "Wednesday"]) into every matching
 * YYYY-MM-DD date from today through the same date next year: what a per-diem
 * nurse's "available days" column in the Excel import becomes.
 *
 * "Today" is the calendar day on the server's clock (the day a manager doing the
 * import sees), and the walk is UTC from there, so the day tested is the day
 * stored in every time zone. A local `getDay()` tested together with a UTC
 * `toISOString()` stored every day one day late on an evening import in Texas.
 */
export function expandWeekdayNamesToDates(
  dayNames: readonly string[],
  now: Date = new Date(),
): string[] {
  const allowed = new Set(
    dayNames.map((d) => DAY_NAME_TO_INDEX[d]).filter((i) => i !== undefined),
  );
  if (allowed.size === 0) return [];
  const start = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const end = new Date(start);
  end.setUTCFullYear(end.getUTCFullYear() + 1);
  const dates: string[] = [];
  for (
    const cur = new Date(start);
    cur.getTime() <= end.getTime();
    cur.setUTCDate(cur.getUTCDate() + 1)
  ) {
    if (allowed.has(cur.getUTCDay()))
      dates.push(cur.toISOString().slice(0, 10));
  }
  return dates;
}

/** Format a Date as a local (not UTC) YYYY-MM-DD string. */
export function toIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Every local-time date in the inclusive [from, to] window whose `getDay()`
 * (0=Sun..6=Sat) is one of `weekdays`. Used to power the mass-select preset
 * chips ("Weekdays", "Weekends", "Mon", etc.) on the PRN availability
 * pickers. These are the calendar pickers' own local Date objects (not
 * date-only strings parsed as UTC), and the day is read and written back in
 * local time with `toIsoDate`, so the day tested is the day stored.
 */
export function datesForWeekdays(
  weekdays: readonly number[],
  from: Date,
  to: Date,
): Date[] {
  const wanted = new Set(weekdays);
  const start = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  const end = new Date(to.getFullYear(), to.getMonth(), to.getDate());

  const result: Date[] = [];
  for (
    let cursor = new Date(start);
    cursor.getTime() <= end.getTime();
    cursor.setDate(cursor.getDate() + 1)
  ) {
    if (wanted.has(cursor.getDay())) {
      result.push(new Date(cursor));
    }
  }
  return result;
}

/**
 * Toggle a preset's dates against the current selection: if every date in
 * `presetDates` is already selected (compared by `toIsoDate`), remove them
 * all; otherwise add whichever preset dates are missing. Pure and
 * dedupe-safe — used by the preset chip buttons above the multi-select
 * calendars.
 */
export function togglePreset(current: Date[], presetDates: Date[]): Date[] {
  const currentIso = new Set(current.map(toIsoDate));
  const presetIso = new Set(presetDates.map(toIsoDate));

  const allSelected =
    presetIso.size > 0 &&
    Array.from(presetIso).every((iso) => currentIso.has(iso));

  if (allSelected) {
    return current.filter((d) => !presetIso.has(toIsoDate(d)));
  }

  const additions = presetDates.filter((d) => !currentIso.has(toIsoDate(d)));
  return [...current, ...additions];
}

/**
 * The selection with these YYYY-MM-DD dates in it: puts back the days a refused
 * save would have removed, keeping the person's other choices.
 */
export function withDatesSelected(
  current: Date[],
  isoDates: readonly string[],
): Date[] {
  const have = new Set(current.map(toIsoDate));
  return [
    ...current,
    ...isoDates
      .filter((d) => !have.has(d))
      .map((d) => new Date(d + "T00:00:00")),
  ];
}
