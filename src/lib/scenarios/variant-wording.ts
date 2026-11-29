/**
 * The words on a variant card: what the schedule holds, and what changes
 * compared with Balanced. Pure, no database; the card only prints them.
 * Dollars go through `formatDollars` (the one money formatter).
 */
import { formatDollars } from "@/lib/cost/format";
import type { VariantComparison, VariantFacts } from "./variant-facts";

export const NO_DIFFERENCE_SENTENCE =
  "Same overtime, agency and weekend shifts as Balanced.";

/** What a card says instead of its numbers when it holds Balanced's exact schedule. */
export const COPY_OF_BALANCED_SENTENCE = "Same schedule as Balanced.";

/**
 * True when a variant was not offered and its stored schedule is Balanced's,
 * pair for pair (what the runner stores when no better schedule was found).
 * Its facts, cost and scores are Balanced's, so the card leaves them out. A
 * variant not offered whose stored pairs still differ (stored by an older
 * generator) keeps its numbers.
 */
export function isCopyOfBalanced(s: {
  sameAsBalanced: boolean;
  changedAssignments: number | null;
}): boolean {
  return s.sameAsBalanced && s.changedAssignments === 0;
}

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

/** "Weekend shifts per regular staff member: 2–5" (one number when equal); null when unknown. */
export function weekendLine(f: VariantFacts): string | null {
  return f.weekendSpread
    ? `Weekend shifts per regular staff member: ${range(f.weekendSpread)}`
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
 * float, weekend. Parts that are zero, null or unchanged are left out. Dollars
 * that round to $0 read "same cost", but only when something else differs.
 * When the ends of the weekend spread are unchanged yet weekend shifts moved
 * between people: "weekend shifts change for 4 people (spread still 1–7)".
 * Nothing different at all gives the no-difference sentence.
 */
export function comparisonSentence(c: VariantComparison): string {
  const parts: string[] = [];
  let sameCost = false;
  if (c.dollars !== null) {
    const whole = Math.round(Math.abs(c.dollars));
    if (whole === 0) sameCost = true;
    else
      parts.push(`${formatDollars(whole)} ${c.dollars < 0 ? "less" : "more"}`);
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
  else if (c.weekendStaffChanged > 0) {
    const n = c.weekendStaffChanged;
    parts.push(
      `weekend shifts change for ${n} ${n === 1 ? "person" : "people"}` +
        (c.weekendSpreadStill
          ? ` (spread still ${range(c.weekendSpreadStill)})`
          : ""),
    );
  }
  if (parts.length === 0) return NO_DIFFERENCE_SENTENCE;
  if (sameCost) parts.unshift("same cost");
  return `Compared with Balanced: ${parts.join("; ")}.`;
}
