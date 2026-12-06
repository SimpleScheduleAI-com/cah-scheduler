/**
 * The words on a variant card: what the schedule holds, and what changes
 * compared with Balanced. Pure, no database; the card only prints them.
 * Dollars go through `formatDollars` (the one money formatter).
 */
import { formatDollars } from "@/lib/cost/format";
import type { VariantComparison, VariantFacts } from "./variant-facts";
import {
  SCENARIO_NAMES,
  notOfferedSentence,
  type NotOfferedReason,
} from "./variants";

export { notOfferedSentence };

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

/** What the Cost check line starts with; the reason sentence follows. */
export const COST_CHECK_PREFIX = "Cost check:";

/** Shown above the cards when neither variant was offered. */
export const NOTHING_TO_CHOOSE_SENTENCE =
  "This roster covers the schedule one way. There is nothing cheaper or kinder to choose.";

/** What the page reads of a stored variant to lay out its cards. */
interface VerdictRow {
  name: string;
  /** Null on Balanced and on a variant generated before the verdict was stored. */
  offered: boolean | null;
  notOfferedReason: NotOfferedReason | null;
}

/** True when the stored verdict says the variant was not offered (with its reason). */
const judgedNotOffered = (row: VerdictRow): boolean =>
  row.offered === false && row.notOfferedReason !== null;

/**
 * True for the Cost variant judged not offered: it is shown as one line under
 * the cards, not as a card. A row from before the verdict (`offered` null) is
 * never one, so a Cost copy of Balanced stays a card.
 */
export function showsAsCostCheck(row: VerdictRow): boolean {
  return row.name === SCENARIO_NAMES.cost && judgedNotOffered(row);
}

/** "Cost check: No schedule at least $50 cheaper was found."; null when the row is not a Cost check. */
export function costCheckLine(row: VerdictRow): string | null {
  return showsAsCostCheck(row)
    ? `${COST_CHECK_PREFIX} ${notOfferedSentence(row.notOfferedReason!)}`
    : null;
}

/** What the Fairness check line starts with; the reason sentence follows. */
export const FAIRNESS_CHECK_PREFIX = "Fairness check:";

/**
 * True for a Fairness or Cost variant judged not offered: it is shown as one
 * line under the cards, not as a card (a card would only repeat Balanced's
 * numbers). Since 2026-12-06 Balanced takes the weekend exchanges that cost
 * nothing, so the Fairness variant is usually such a line. A row from before
 * the verdict was stored (`offered` null) keeps its card.
 */
export function showsAsCheck(row: VerdictRow): boolean {
  return (
    (row.name === SCENARIO_NAMES.cost || row.name === SCENARIO_NAMES.fair) &&
    judgedNotOffered(row)
  );
}

/** "Fairness check: ..." or "Cost check: ..." with the reason sentence; null when the row gets a card. */
export function checkLine(row: VerdictRow): string | null {
  if (!showsAsCheck(row)) return null;
  const prefix =
    row.name === SCENARIO_NAMES.cost
      ? COST_CHECK_PREFIX
      : FAIRNESS_CHECK_PREFIX;
  return `${prefix} ${notOfferedSentence(row.notOfferedReason!)}`;
}

/** The rows that get a card, in order: all but the check lines. */
export function visibleCards<T extends VerdictRow>(rows: T[]): T[] {
  return rows.filter((r) => !showsAsCheck(r));
}

/** True when both the Cost and the Fairness variant were judged not offered. */
export function nothingToChoose(rows: VerdictRow[]): boolean {
  const judged = (name: string) =>
    rows.some((r) => r.name === name && judgedNotOffered(r));
  return judged(SCENARIO_NAMES.cost) && judged(SCENARIO_NAMES.fair);
}

/** The grid's columns follow the number of cards: two cards leave no empty third column. */
export function variantGridClass(cards: number): string {
  return cards >= 3
    ? "grid gap-4 md:grid-cols-2 lg:grid-cols-3"
    : "grid gap-4 md:grid-cols-2";
}

const range = (r: { fewest: number; most: number }): string =>
  r.fewest === r.most ? `${r.fewest}` : `${r.fewest}–${r.most}`;

/** "Overtime shifts 10 · Agency shifts 2 · Float shifts 0 · Preferences not met 4"; float and preferences left out when not known. */
export function factsLine(f: VariantFacts): string {
  const parts = [
    `Overtime shifts ${f.overtimeShifts}`,
    `Agency shifts ${f.agencyShifts}`,
  ];
  if (f.floatShifts !== null) parts.push(`Float shifts ${f.floatShifts}`);
  if (f.preferencesNotMet !== null)
    parts.push(`Preferences not met ${f.preferencesNotMet}`);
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
 * shifts; weekend fairness 90% instead of 86%." The goal sets the order. Cost
 * (the default): dollars, agency, overtime, float, weekend, preferences.
 * Fairness: weekend, preferences, overtime, agency, float, dollars last, so
 * the sentence leads with what the card was offered for; when the weekend
 * percentage went down, the weekend clause follows the preferences.
 * Preferences read "N more preferences met" when fewer are not met, "N fewer
 * preferences met" when more. Parts that are zero, null or unchanged are left out. Dollars that
 * round to $0 read "same cost", but only when something else differs.
 * Weekend: when both fairness percentages are known and differ, "weekend
 * fairness 90% instead of 86%" and nothing about the spread. Otherwise the
 * spread: "weekend spread 2–4 instead of 1–5", or, when the ends are unchanged
 * yet weekend shifts moved between people, "weekend shifts change for 4 people
 * (spread still 1–7)". Nothing different at all gives the no-difference
 * sentence.
 */
export function comparisonSentence(
  c: VariantComparison,
  goal: "fairness" | "cost" = "cost",
): string {
  let sameCost = false;
  let cost: string | null = null;
  if (c.dollars !== null) {
    const whole = Math.round(Math.abs(c.dollars));
    if (whole === 0) sameCost = true;
    else cost = `${formatDollars(whole)} ${c.dollars < 0 ? "less" : "more"}`;
  }
  const agency = countPart(c.agencyShifts, "agency");
  const float =
    c.floatShifts === null ? null : countPart(c.floatShifts, "float");
  const overtime = countPart(c.overtimeShifts, "overtime");
  let weekend: string | null = null;
  if (c.weekendFairness && c.weekendFairness.from !== c.weekendFairness.to)
    weekend = `weekend fairness ${c.weekendFairness.to}% instead of ${c.weekendFairness.from}%`;
  else if (c.weekendSpread)
    weekend = `weekend spread ${range(c.weekendSpread.to)} instead of ${range(c.weekendSpread.from)}`;
  else if (c.weekendStaffChanged > 0) {
    const n = c.weekendStaffChanged;
    weekend =
      `weekend shifts change for ${n} ${n === 1 ? "person" : "people"}` +
      (c.weekendSpreadStill
        ? ` (spread still ${range(c.weekendSpreadStill)})`
        : "");
  }
  const prefs = c.preferencesNotMet;
  const preferences = prefs
    ? `${Math.abs(prefs)} ${prefs < 0 ? "more" : "fewer"} preference${Math.abs(prefs) === 1 ? "" : "s"} met`
    : null;
  // A Fairness card offered on fewer missed preferences can show a weekend
  // percentage that went down (the unrounded gap is under the margin): the
  // weekend clause then follows the preferences, so the sentence still leads
  // with what improved.
  const weekendDown =
    !!c.weekendFairness && c.weekendFairness.to < c.weekendFairness.from;
  const ordered =
    goal === "fairness"
      ? weekendDown
        ? [preferences, weekend, overtime, agency, float, cost]
        : [weekend, preferences, overtime, agency, float, cost]
      : [cost, agency, overtime, float, weekend, preferences];
  const parts = ordered.filter((p): p is string => p !== null);
  if (parts.length === 0) return NO_DIFFERENCE_SENTENCE;
  if (sameCost) {
    if (goal === "fairness") parts.push("same cost");
    else parts.unshift("same cost");
  }
  return `Compared with Balanced: ${parts.join("; ")}.`;
}
