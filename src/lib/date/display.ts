import { format, parseISO } from "date-fns";
import { parseDbTime } from "@/lib/date/db-time";

/**
 * A date-only string (YYYY-MM-DD) as text for the screen: "Nov 16", or
 * "Nov 16, 2026" with the year. `new Date("2026-11-16")` is UTC midnight and
 * shows as the previous day in US time zones; `parseISO` reads a date-only
 * string as a local date, so the day printed is the day stored in every zone.
 */
export function formatDateOnly(iso: string, withYear = false): string {
  return format(parseISO(iso), withYear ? "MMM d, yyyy" : "MMM d");
}

/**
 * A date-only string (YYYY-MM-DD) in any date-fns pattern: "EEE, MMM d" gives
 * "Sat, Jan 2", "M/d/yyyy" gives "1/2/2027". The same `parseISO` reading as
 * `formatDateOnly`: the day printed is the day stored, in every time zone.
 * Never `new Date(str).toLocaleDateString()`, which is the day before west of
 * UTC. Text that is not a date comes back as it was given.
 */
export function formatDateAs(iso: string, pattern: string): string {
  const date = parseISO(iso);
  return Number.isNaN(date.getTime()) ? iso : format(date, pattern);
}

/** One day in a sentence or a list: "Sat, Jan 16". */
export const formatDay = (iso: string): string =>
  formatDateAs(iso, "EEE, MMM d");

/**
 * A period: "Jan 4 – Jan 31, 2027", "Dec 21, 2026 – Jan 17, 2027" across a year
 * end, "Jan 4, 2027" for one day.
 */
export function formatDateRange(start: string, end: string): string {
  const last = formatDateAs(end, "MMM d, yyyy");
  if (start === end) return last;
  const sameYear = start.slice(0, 4) === end.slice(0, 4);
  return `${formatDateAs(start, sameYear ? "MMM d" : "MMM d, yyyy")} – ${last}`;
}

/** One day where the year matters (the change log, a heading): "Sat, Jan 16, 2027". */
export const formatDayYear = (iso: string): string =>
  formatDateAs(iso, "EEE, MMM d, yyyy");

/** Whether a day is in another year than `today`: a list then says the year. */
export const notInYearOf = (today: string, ...days: string[]): boolean =>
  days.some((day) => day.slice(0, 4) !== today.slice(0, 4));

/** One day in a list a manager works from, with the year when it is not this one. */
export const dayInList = (iso: string, today: string): string =>
  notInYearOf(today, iso) ? formatDayYear(iso) : formatDay(iso);

/**
 * The days of a leave: "Mon, Jan 4 – Wed, Jan 6", and "Mon, Jan 4" for one day.
 * With the year: "Mon, Jan 4 – Wed, Jan 6, 2027", on both across a year end.
 */
export function formatDayRange(
  start: string,
  end: string,
  withYear = false,
): string {
  const last = withYear ? formatDayYear(end) : formatDay(end);
  if (start === end) return last;
  const sameYear = start.slice(0, 4) === end.slice(0, 4);
  const first = withYear && !sameYear ? formatDayYear(start) : formatDay(start);
  return `${first} – ${last}`;
}

/**
 * A stored timestamp in the reader's time zone: "Dec 24, 2026, 1:53 AM", or as
 * "MMM d, yyyy" without the time.
 */
export function formatStamp(
  stamp: string | null | undefined,
  pattern = "MMM d, yyyy, h:mm a",
): string {
  const at = parseDbTime(stamp);
  return at ? format(at, pattern) : "—";
}

const ISO = String.raw`(?<![\w-])(\d{4}-\d{2}-\d{2})(?![\w-])`;
const RANGE = new RegExp(`${ISO} (?:–|—|to) ${ISO}`, "g");

/** Two dates in a text ("2027-01-04 to 2027-01-06"), written by `as`. */
export const rangesInWords = (
  text: string,
  as: (start: string, end: string) => string,
): string =>
  text.replace(RANGE, (_, start: string, end: string) => as(start, end));

/** Stored text with the dates in it as above, for messages written before they were. */
export const datesInWords = (text: string, range = formatDateRange): string =>
  rangesInWords(text, range).replace(new RegExp(ISO, "g"), (day) =>
    formatDay(day),
  );
