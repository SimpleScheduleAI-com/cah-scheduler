/**
 * The words on a variant card: what the schedule holds, and what changes
 * compared with Balanced. Pure, no database; the card only prints them.
 * Dollars go through `formatDollars` (the one money formatter).
 */
import { formatDollars } from "@/lib/cost/format";
import type { VariantComparison, VariantFacts } from "./variant-facts";

export const NO_DIFFERENCE_SENTENCE =
  "Same overtime, agency and weekend spread as Balanced.";

const range = (r: { fewest: number; most: number }): string =>
  r.fewest === r.most ? `${r.fewest}` : `${r.fewest}–${r.most}`;

/** "Overtime shifts 10 · Agency shifts 2 · Float shifts 0"; float left out when not known. */
export function factsLine(f: VariantFacts): string {
  const parts = [
    `Overtime shifts ${f.overtimeShifts}`,
    `Agency shifts ${f.agencyShifts}`,
  ];
  if (f.floatShifts !== null) parts.push(`Float shifts ${f.floatShifts}`);
  return parts.join(" · ");
}

/** "Weekend shifts per nurse: 2–5" (one number when equal); null when unknown. */
export function weekendLine(f: VariantFacts): string | null {
  return f.weekendSpread
    ? `Weekend shifts per nurse: ${range(f.weekendSpread)}`
    : null;
}

/** "3 fewer overtime shifts" / "1 more agency shift"; null for no difference. */
function countPart(diff: number, noun: string): string | null {
  if (diff === 0) return null;
  const n = Math.abs(diff);
  return `${n} ${diff < 0 ? "fewer" : "more"} ${noun} shift${n === 1 ? "" : "s"}`;
}

/**
 * "Compared with Balanced: $2,340 less; 2 fewer agency shifts; 6 fewer overtime
 * shifts; weekend spread 2–4 instead of 1–5." Order: dollars, agency, overtime,
 * float, weekend spread. Parts that are zero, null or unchanged are left out;
 * nothing different gives the no-difference sentence.
 */
export function comparisonSentence(c: VariantComparison): string {
  const parts: string[] = [];
  if (c.dollars !== null) {
    const whole = Math.round(c.dollars);
    if (whole !== 0)
      parts.push(
        `${formatDollars(Math.abs(whole))} ${whole < 0 ? "less" : "more"}`,
      );
  }
  for (const part of [
    countPart(c.agencyShifts, "agency"),
    countPart(c.overtimeShifts, "overtime"),
    c.floatShifts === null ? null : countPart(c.floatShifts, "float"),
  ])
    if (part) parts.push(part);
  if (c.weekendSpread)
    parts.push(
      `weekend spread ${range(c.weekendSpread.to)} instead of ${range(c.weekendSpread.from)}`,
    );
  if (parts.length === 0) return NO_DIFFERENCE_SENTENCE;
  return `Compared with Balanced: ${parts.join("; ")}.`;
}
