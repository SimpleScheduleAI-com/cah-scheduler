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
