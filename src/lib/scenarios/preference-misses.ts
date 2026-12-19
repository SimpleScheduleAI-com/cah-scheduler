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

/**
 * A missed preferred day off that falls on a Saturday or Sunday, for a regular
 * nurse (founder, 2026-12-19: "Yes, give way"). Such a wish gives way when
 * honouring it would put another regular nurse over her weekend limit or the
 * weekends-in-a-row maximum, or leave another with a single-day weekend; so
 * the fairness order counts these misses after the weekend measures, not in
 * the preferences step, and the closing phase's weekend goal may place her
 * there. 1 when `date` is a Saturday or Sunday among her preferred days off
 * and `heldToLimit` (a regular nurse, full-time, part-time or float, who is
 * not weekend-exempt: a weekend-exempt nurse's wishes are unchanged), else 0. Every other day-off
 * wish, a shift-type wish and the avoid-weekends wish stay ordinary
 * preferences.
 */
export function weekendDayOffMiss(
  preferences: Preferences | null | undefined,
  date: string,
  heldToLimit: boolean,
): number {
  if (!heldToLimit || !preferences) return 0;
  const day = utcDayOfWeek(date);
  if (day !== 0 && day !== 6) return 0;
  return preferences.preferredDaysOff.includes(weekdayName(date)) ? 1 : 0;
}

/**
 * The misses of one shift split in two: `weekendDayOff` (weekendDayOffMiss)
 * and `ordinary`, the rest of `preferenceChecks`' misses. Their sum is
 * `preferenceChecks(...).misses`.
 */
export function splitMisses(
  preferences: Preferences | null | undefined,
  date: string,
  shiftType: string,
  heldToLimit: boolean,
): { ordinary: number; weekendDayOff: number } {
  const all = preferenceChecks(preferences, date, shiftType).misses;
  const weekendDayOff = weekendDayOffMiss(preferences, date, heldToLimit);
  return { ordinary: all - weekendDayOff, weekendDayOff };
}
