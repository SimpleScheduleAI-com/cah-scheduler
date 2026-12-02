import { addDays } from "@/lib/date/week";

/**
 * The earliest end date the "New Schedule Period" calendar allows: the day
 * after the start date (a period must end later than it starts). Undefined
 * while no start date is chosen. UTC arithmetic on the YYYY-MM-DD string, so
 * the result is the same day in every time zone.
 */
export function earliestPeriodEnd(startDate: string): string | undefined {
  return startDate ? addDays(startDate, 1) : undefined;
}

/**
 * Plain-language problem with a schedule period's dates, or null when they are
 * fine or not both chosen yet. The one rule shared by the dialog and the API.
 */
export function periodEndError(
  startDate: string,
  endDate: string,
): string | null {
  if (!startDate || !endDate) return null;
  return endDate <= startDate
    ? "The end date must be after the start date."
    : null;
}

/** True when both dates are set and the end falls strictly before the start. */
export function endBeforeStart(startDate: string, endDate: string): boolean {
  return Boolean(startDate && endDate && endDate < startDate);
}
