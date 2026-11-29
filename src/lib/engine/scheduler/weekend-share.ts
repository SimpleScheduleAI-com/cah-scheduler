/**
 * Weekend share: the fairness measure (1.21.0). One place decides who counts
 * and how evenly weekends are spread; the variant score (runner), the older
 * scorer and the weekend sweep all read it.
 *
 * A nurse's weekend share is her weekend shifts divided by all her shifts in
 * the period. Being a share, it is the same for a 0.6 FTE part-timer and a
 * full-timer who carry weekends in proportion to their hours, for a nurse who
 * was on leave part of the period, and for a 6- or 12-week schedule. Only
 * regular staff count (full-time, part-time, float: isRegularStaff), and not
 * weekend-exempt ones: per-diem and agency nurses work a handful of shifts by
 * design, and the old measure (raw weekend counts of everyone) read a fair
 * schedule as 15% fair because of them.
 */
import { isWeekend } from "@/lib/date/week";
import { isRegularStaff } from "./contract";

export interface WeekendTally {
  weekend: number;
  total: number;
}

/** The staff facts the measure needs. */
export interface WeekendStaffFacts {
  employmentType: string;
  weekendExempt: boolean;
}

/**
 * Weekend and total shifts per nurse who counts (regular staff, not
 * weekend-exempt), from `rows`. The caller passes the rows that belong to the
 * period: this schedule's, and the nurse's shifts in other units inside it.
 * Rows of staff not in `staff` are left out.
 */
export function weekendTallies(
  rows: readonly { staffId: string; date: string }[],
  staff: ReadonlyMap<string, WeekendStaffFacts>,
): Map<string, WeekendTally> {
  const tallies = new Map<string, WeekendTally>();
  for (const row of rows) {
    const person = staff.get(row.staffId);
    if (!person || !isRegularStaff(person) || person.weekendExempt) continue;
    const t = tallies.get(row.staffId) ?? { weekend: 0, total: 0 };
    t.total++;
    if (isWeekend(row.date)) t.weekend++;
    tallies.set(row.staffId, t);
  }
  return tallies;
}

/**
 * How uneven weekend shares are, as a penalty from 0 (every nurse has the same
 * share) to 1: the coefficient of variation of the shares (population
 * standard deviation over the mean), capped at 1. 0 with fewer than two
 * nurses or when nobody works a weekend.
 */
export function weekendShareFairness(
  tallies: ReadonlyMap<string, WeekendTally>,
): number {
  const shares = [...tallies.values()]
    .filter((t) => t.total > 0)
    .map((t) => t.weekend / t.total);
  if (shares.length < 2) return 0;
  const mean = shares.reduce((a, b) => a + b, 0) / shares.length;
  if (mean <= 0) return 0;
  const variance =
    shares.reduce((s, x) => s + (x - mean) ** 2, 0) / shares.length;
  return Math.min(Math.sqrt(variance) / mean, 1);
}

/**
 * The same measure, uncapped, for the weekend sweep: the coefficient of
 * variation of the shares now, and after one weekend shift moves from `fromId`
 * to `toId` for one of her weekday shifts (each keeps her total). Computed
 * from the sum and sum of squares of the shares, so a check costs O(1). Below
 * the cap of 1 it is weekendShareFairness (up to floating-point rounding); the sweep reads it uncapped
 * so a move that helps is still seen when the score is at the cap.
 */
export function shareSpread(tallies: ReadonlyMap<string, WeekendTally>): {
  now: number;
  afterMove: (fromId: string, toId: string) => number;
} {
  let n = 0;
  let sum = 0;
  let sumSq = 0;
  for (const t of tallies.values()) {
    if (t.total <= 0) continue;
    const s = t.weekend / t.total;
    n++;
    sum += s;
    sumSq += s * s;
  }
  const cv = (s: number, q: number): number => {
    if (n < 2 || s <= 0) return 0;
    const mean = s / n;
    return Math.sqrt(Math.max(q / n - mean * mean, 0)) / mean;
  };
  return {
    now: cv(sum, sumSq),
    afterMove: (fromId, toId) => {
      const from = tallies.get(fromId);
      const to = tallies.get(toId);
      if (!from || !to || from.total <= 0 || to.total <= 0)
        return cv(sum, sumSq);
      const a = from.weekend / from.total;
      const b = to.weekend / to.total;
      const a2 = (from.weekend - 1) / from.total;
      const b2 = (to.weekend + 1) / to.total;
      return cv(
        sum - a - b + a2 + b2,
        sumSq - a * a - b * b + a2 * a2 + b2 * b2,
      );
    },
  };
}
