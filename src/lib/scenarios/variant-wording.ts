/**
 * The words on a variant card: what the schedule holds, and what changes
 * compared with Balanced. Pure, no database; the card only prints them.
 * Dollars go through `formatDollars` (the one money formatter).
 */
import type { VariantFacts } from "./variant-facts";
import {
  SCENARIO_NAMES,
  notOfferedSentence,
  type NotOfferedReason,
} from "./variants";

export { notOfferedSentence };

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
