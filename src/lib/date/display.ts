import { format, parseISO } from "date-fns";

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
