import { utcDayOfWeek, weekdayName } from "@/lib/date/week";

/**
 * Whether a shift matches what a nurse asked for: the one count behind both
 * the schedule's preference score (`scoreFromDrafts`) and the "preferences not
 * met" figure on a variant card. Pure, no database.
 *
 * For one shift a nurse with preferences adds a check for her preferred shift
 * type (a miss when it is set and differs), a check for her preferred days off
 * when she has any (a miss when the shift falls on one), and, when she wants no
 * weekends, a check and a miss for a Saturday or Sunday shift. The weekday name
 * and the weekend day are read in UTC (`weekdayName`, `utcDayOfWeek`), so the
 * answer is the same on every server; the generator's soft penalty
 * (`softPenalty`) and the schedule page's preference flags
 * (`preference-match.ts`) read them the same way.
 */
export interface Preferences {
  preferredShift: string;
  preferredDaysOff: string[];
  avoidWeekends: boolean;
}

export function preferenceChecks(
  preferences: Preferences | null | undefined,
  date: string,
  shiftType: string,
): { checks: number; misses: number } {
  if (!preferences) return { checks: 0, misses: 0 };
  const { preferredShift, preferredDaysOff, avoidWeekends } = preferences;
  let checks = 1;
  let misses = 0;
  if (preferredShift !== "any" && preferredShift !== shiftType) misses++;
  if (preferredDaysOff.length > 0) {
    checks++;
    if (preferredDaysOff.includes(weekdayName(date))) misses++;
  }
  if (avoidWeekends) {
    const day = utcDayOfWeek(date);
    if (day === 0 || day === 6) {
      checks++;
      misses++;
    }
  }
  return { checks, misses };
}
