/**
 * The single source of truth for week math across the scheduler.
 *
 * Convention: weeks run MONDAY → SUNDAY and every computation is UTC-safe.
 *
 * All schedule dates are YYYY-MM-DD strings. JavaScript parses a bare date
 * string as UTC midnight, but local-time methods (getDay/getDate/setDate) then
 * operate in the server's timezone. On any host west of UTC (e.g. a Texas
 * hospital on America/Chicago) UTC midnight is the previous local evening, so
 * week starts land on the wrong Monday and Sat/Sun pairing breaks. Routing all
 * date-only arithmetic through parseUTC/addDays/utcDayOfWeek keeps the result
 * identical on every host. Do NOT reimplement any of this with `new Date(str)`
 * + getDay()/setDate() — that is the exact bug this module exists to prevent.
 */

/** Parse a YYYY-MM-DD string as UTC midnight. */
export function parseUTC(dateStr: string): Date {
  return new Date(dateStr + "T00:00:00Z");
}

/**
 * The answers of addDays and utcDayOfWeek, remembered (1.34.2): a generation
 * asks both millions of times about a few hundred dates, and it was a fifth of
 * its time. The answer depends on nothing but the arguments. Emptied when it
 * grows past what any schedule needs.
 */
const REMEMBERED = 20_000;
const added = new Map<number, Map<string, string>>();
const weekdays = new Map<string, number>();

/** Add `days` to a YYYY-MM-DD string, returning YYYY-MM-DD (UTC arithmetic). */
export function addDays(dateStr: string, days: number): string {
  let byDate = added.get(days);
  const known = byDate?.get(dateStr);
  if (known !== undefined) return known;
  const d = parseUTC(dateStr);
  d.setUTCDate(d.getUTCDate() + days);
  const sum = d.toISOString().slice(0, 10);
  if (!byDate) {
    if (added.size >= REMEMBERED) added.clear();
    added.set(days, (byDate = new Map()));
  }
  if (byDate.size >= REMEMBERED) byDate.clear();
  byDate.set(dateStr, sum);
  return sum;
}

/** Day of week for a YYYY-MM-DD string: 0=Sun … 6=Sat (timezone-independent). */
export function utcDayOfWeek(dateStr: string): number {
  const known = weekdays.get(dateStr);
  if (known !== undefined) return known;
  const day = parseUTC(dateStr).getUTCDay();
  if (weekdays.size >= REMEMBERED) weekdays.clear();
  weekdays.set(dateStr, day);
  return day;
}

const WEEKDAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

/**
 * The English weekday name ("Sunday" … "Saturday") of a YYYY-MM-DD string,
 * read in UTC like utcDayOfWeek: the names preferred days off are stored as.
 */
export function weekdayName(dateStr: string): string {
  return WEEKDAY_NAMES[utcDayOfWeek(dateStr)];
}

/** Monday (YYYY-MM-DD) of the week containing `dateStr`. */
export function getWeekStart(dateStr: string): string {
  const day = utcDayOfWeek(dateStr); // 0=Sun, 1=Mon, …, 6=Sat
  const diff = day === 0 ? -6 : 1 - day; // days to the preceding Monday
  return addDays(dateStr, diff);
}

/** Sunday (YYYY-MM-DD) of the week whose Monday is `weekStart`. */
export function getWeekEnd(weekStart: string): string {
  return addDays(weekStart, 6);
}

/** Mon–Sun inclusive bounds for the week containing `dateStr`. */
export function weekBounds(dateStr: string): {
  weekStart: string;
  weekEnd: string;
} {
  const weekStart = getWeekStart(dateStr);
  return { weekStart, weekEnd: getWeekEnd(weekStart) };
}

/** True if `dateStr` is a Saturday or Sunday. */
export function isWeekend(dateStr: string): boolean {
  const day = utcDayOfWeek(dateStr);
  return day === 0 || day === 6;
}

/**
 * Weekend identifier: the Saturday date of the weekend `dateStr` belongs to, so
 * a Saturday and its following Sunday share one id (one weekend rotation).
 */
export function getWeekendId(dateStr: string): string {
  // Anchor Sunday back to Saturday; a Saturday is its own id.
  return utcDayOfWeek(dateStr) === 0 ? addDays(dateStr, -1) : dateStr;
}
