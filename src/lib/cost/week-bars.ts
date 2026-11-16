/**
 * Widths for the analytics page's stacked bar per week. Pure.
 *
 * A week's bar has three segments that add up exactly to the week's total:
 * per-diem and agency (each as the cost rule reports them, including their own
 * overtime premium) and regular staff, which is what is left:
 * total - perDiem - agency. The week's overtime premium is not a segment (it is
 * spread over all three pay types and cannot be split out of per-diem and
 * agency here); the table shows it as a number. Widths are percentages of the
 * bar track, scaled to the largest week, so a bar never exceeds its track.
 */
import type { LaborCostWeek } from "@/lib/cost/labor-cost";

export interface WeekBar {
  weekStart: string;
  /** Percent of the track, 0 to 100. */
  regular: number;
  perDiem: number;
  agency: number;
}

const toCents = (dollars: number): number => Math.round(dollars * 100);

export function weekBars(
  weeks: Pick<LaborCostWeek, "weekStart" | "total" | "perDiem" | "agency">[],
): WeekBar[] {
  const largest = Math.max(0, ...weeks.map((w) => toCents(w.total)));
  const share = (cents: number): number =>
    largest > 0 ? (Math.max(0, cents) / largest) * 100 : 0;
  return weeks.map((w) => {
    const perDiem = toCents(w.perDiem);
    const agency = toCents(w.agency);
    return {
      weekStart: w.weekStart,
      regular: share(toCents(w.total) - perDiem - agency),
      perDiem: share(perDiem),
      agency: share(agency),
    };
  });
}
