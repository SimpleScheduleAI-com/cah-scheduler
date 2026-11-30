/**
 * Which schedule variant is stored, and which ones the manager is offered.
 * Pure functions, no database: the runner uses the first group while it
 * generates, the scenarios API and page use the second when they read what was
 * stored. Each variant is judged on its own goal: Cost on estimated dollars,
 * Fairness on the burden it puts on staff. The runner stores the verdict
 * (`offered` and its reason) with the variant; a row stored before that is
 * judged from its stored scores and pairs, as it always was. A variant that is
 * not offered is stored as Balanced's own schedule and scores.
 *
 * Scores are 0-1 penalties: lower is better (the page shows 1 - score).
 */

export const SCENARIO_NAMES = {
  balanced: "Balanced",
  fair: "Fairness Optimized",
  cost: "Cost Optimized",
} as const;

/** A score difference under this is not an improvement (scores are 2 decimals). */
export const SCORE_EPSILON = 0.005;

/**
 * What a card says for a variant that is not offered (it shows Balanced's
 * schedule and Balanced's numbers).
 */
export const SAME_AS_BALANCED_SENTENCE =
  "No better schedule was found for this goal.";

// ─── Choosing which candidate is stored (runner) ────────────────────────────

export type CandidateSource = "own run" | "derived from Balanced";

/** What a candidate schedule is judged on, against Balanced. */
export interface CandidateMeasure {
  /** Staff places filled, by the shared need and coverage calculation. */
  placesFilled: number;
  /** Assignments flagged as overtime. */
  overtime: number;
  /** Overtime assignments held by staff who are not agency. */
  staffOvertime: number;
  /** Overtime assignments on a charge place. */
  chargeOvertime: number;
  /** Assignments held by agency staff. */
  agency: number;
  /** Shifts that require a charge nurse and hold a flagged nurse who can be charge. */
  chargeCovered: number;
  /** ICU/ER shifts with staff that hold an RN who can supervise. */
  supervisorCovered: number;
  /**
   * The score on the variant's own goal (fairness or cost), lower is better.
   * Used when a candidate carries no dollars.
   */
  goalScore: number;
  /** The weekend-share fairness score (`fairness` of the score breakdown), lower is better. */
  weekendScore: number;
  /** The preference-mismatch score (`preference` of the score breakdown), lower is better. Stored and shown; the Fairness choice does not read it. */
  preferenceScore: number;
  /**
   * Preferences not met: the number of preference checks an assignment fails,
   * the count the card prints. Lower is better.
   */
  preferenceMisses: number;
  /**
   * Estimated labour cost in dollars. Set only on the Cost candidates and on the
   * Balanced measure the Cost choice uses, and only when nothing is uncosted;
   * null or missing means "not known", and the dollar condition is skipped.
   */
  dollars?: number | null;
}

/** The least a Cost variant must save, in dollars, to be offered. */
export const COST_MIN_SAVING_DOLLARS = 50;

/** Dollars as whole cents, so float noise is never a difference. */
const cents = (dollars: number): number => Math.round(dollars * 100);

/** `score` beats `reference` by at least SCORE_EPSILON (both are penalties). */
export function isBetterScore(score: number, reference: number): boolean {
  return reference - score >= SCORE_EPSILON - 1e-9;
}

/**
 * Fills no fewer places and covers no fewer shifts with a valid charge nurse or
 * an RN supervisor than Balanced. Both variants must pass it.
 */
export function coversAsWellAs(
  candidate: CandidateMeasure,
  balanced: CandidateMeasure,
): boolean {
  return (
    candidate.placesFilled >= balanced.placesFilled &&
    candidate.chargeCovered >= balanced.chargeCovered &&
    candidate.supervisorCovered >= balanced.supervisorCovered
  );
}

/** Both measures carry dollars (known, nothing uncosted). */
function bothHaveDollars(
  candidate: CandidateMeasure,
  balanced: CandidateMeasure,
): boolean {
  return (
    typeof candidate.dollars === "number" &&
    typeof balanced.dollars === "number"
  );
}

/**
 * The Cost variant's test. With dollars on both sides: it costs at least
 * COST_MIN_SAVING_DOLLARS less than Balanced, in whole cents, whatever its
 * overtime or agency. Without dollars on either side, the old rule: no more
 * agency, no more overtime and agency together (an agency shift replaced by
 * one extra staff shift is not worse: overtime comes before agency, 1.20.0),
 * and a better cost score by at least SCORE_EPSILON.
 */
export function isCheaper(
  candidate: CandidateMeasure,
  balanced: CandidateMeasure,
): boolean {
  if (bothHaveDollars(candidate, balanced))
    return (
      cents(balanced.dollars!) - cents(candidate.dollars!) >=
      COST_MIN_SAVING_DOLLARS * 100
    );
  return (
    candidate.agency <= balanced.agency &&
    candidate.overtime + candidate.agency <=
      balanced.overtime + balanced.agency &&
    isBetterScore(candidate.goalScore, balanced.goalScore)
  );
}

/**
 * The Fairness variant's test: kinder to staff on at least one measure and
 * worse on none. The measures: staff overtime shifts (shifts staff who are not
 * agency work as overtime), the weekend-share score (lower by SCORE_EPSILON is
 * kinder, higher by it is worse) and the preferences not met, by count, with
 * no tolerance (one fewer is kinder, one more is worse): the number the card
 * prints. The preference score takes no part. Dollars and agency do not take
 * part either.
 */
export function isKinder(
  candidate: CandidateMeasure,
  balanced: CandidateMeasure,
): boolean {
  const kinder =
    candidate.staffOvertime < balanced.staffOvertime ||
    isBetterScore(candidate.weekendScore, balanced.weekendScore) ||
    candidate.preferenceMisses < balanced.preferenceMisses;
  const worse =
    candidate.staffOvertime > balanced.staffOvertime ||
    isBetterScore(balanced.weekendScore, candidate.weekendScore) ||
    candidate.preferenceMisses > balanced.preferenceMisses;
  return kinder && !worse;
}

/** A candidate measured for the choice: how many (shift, nurse) pairs it has that Balanced does not. */
export interface ChoosableCandidate extends CandidateMeasure {
  changedPairs: number;
}

/**
 * Offered to the manager, for a row with no stored verdict (stored before the
 * runner wrote one): better than Balanced on the variant's own goal by at least
 * SCORE_EPSILON, and not the same pairs as Balanced. A missing score cannot show
 * an improvement.
 */
export function isOffered(
  goalScore: number | null,
  balancedGoalScore: number | null,
  changedPairs: number,
): boolean {
  if (goalScore === null || balancedGoalScore === null) return false;
  return changedPairs > 0 && isBetterScore(goalScore, balancedGoalScore);
}

/** Lower first: negative when `a` is lower, positive when `b` is. */
const lower = (a: number, b: number): number =>
  Math.abs(a - b) < 1e-9 ? 0 : a - b;

/**
 * The candidate to store and offer, or null when the variant is not offered:
 *  1. A candidate competes when it changes at least one pair, covers as well as
 *     Balanced (coversAsWellAs) and passes the goal's test: isKinder for
 *     "fairness", isCheaper for "cost". None left: null.
 *  2. One left: it is the winner.
 *  3. Two left. Fairness: fewer overtime shifts for staff, then
 *     fewer preference misses, then the lower weekend score. Cost: the lower
 *     dollars (the lower cost score unless Balanced and both candidates carry dollars: the same test
 *     isCheaper used to keep them). Then the own run.
 * A null result means the runner stores Balanced's schedule and scores under
 * the variant's name.
 */
export function chooseCandidate<T extends ChoosableCandidate>(
  derived: T,
  own: T,
  balanced: CandidateMeasure,
  goal: "fairness" | "cost",
): T | null {
  const competing = [derived, own].filter(
    (c) =>
      c.changedPairs > 0 &&
      coversAsWellAs(c, balanced) &&
      (goal === "fairness" ? isKinder(c, balanced) : isCheaper(c, balanced)),
  );
  if (competing.length === 0) return null;
  if (competing.length === 1) return competing[0];
  const byGoal =
    goal === "fairness"
      ? lower(derived.staffOvertime, own.staffOvertime) ||
        lower(derived.preferenceMisses, own.preferenceMisses) ||
        lower(derived.weekendScore, own.weekendScore)
      : bothHaveDollars(derived, balanced) && bothHaveDollars(own, balanced)
        ? cents(derived.dollars!) - cents(own.dollars!)
        : lower(derived.goalScore, own.goalScore);
  return byGoal < 0 ? derived : own;
}

/** Why a variant is not offered, for the card and the audit entry. */
export type NotOfferedReason =
  | "cost_no_premium"
  | "cost_forced_overtime"
  | "cost_none_cheaper"
  | "fairness_nothing_kinder";

/**
 * The sentence a card gives for a reason (also the Cost check line). Each says
 * only what was tested (final review I3): the Cost test is a saving of at
 * least COST_MIN_SAVING_DOLLARS against Balanced; the Fairness test is less
 * staff overtime, a more even weekend share or more preferences met, without
 * being worse on another. A stored reason it does not know (the column is
 * plain text) gets the cost_none_cheaper sentence.
 */
export function notOfferedSentence(reason: NotOfferedReason): string {
  const noneCheaper = `no schedule at least $${COST_MIN_SAVING_DOLLARS} cheaper was found.`;
  switch (reason) {
    case "cost_no_premium":
      return `No overtime or agency to remove, and ${noneCheaper}`;
    case "cost_forced_overtime":
      return `The only overtime left is on charge shifts, and ${noneCheaper}`;
    case "fairness_nothing_kinder":
      return "No kinder schedule was found: none had less staff overtime, more even weekends or more preferences met without being worse on another.";
    case "cost_none_cheaper":
    default:
      return `No schedule at least $${COST_MIN_SAVING_DOLLARS} cheaper was found.`;
  }
}

/**
 * The reason a variant is not offered, from Balanced's own measure. Cost: there
 * is no overtime or agency premium to save; or the only premium is overtime on
 * charge places, which cannot move; or no candidate was $50 cheaper. Fairness:
 * nothing was kinder.
 */
export function notOfferedReason(
  goal: "fairness" | "cost",
  balanced: CandidateMeasure,
): NotOfferedReason {
  if (goal === "fairness") return "fairness_nothing_kinder";
  if (balanced.overtime === 0 && balanced.agency === 0)
    return "cost_no_premium";
  if (
    balanced.agency === 0 &&
    balanced.overtime > 0 &&
    balanced.chargeOvertime === balanced.overtime
  )
    return "cost_forced_overtime";
  return "cost_none_cheaper";
}

// ─── Reading what was stored (API, page) ────────────────────────────────────

export interface SnapshotPair {
  shiftId: string;
  staffId: string;
}

/**
 * How a variant's (shift, nurse) pairs compare with Balanced's: `changed` is
 * the number of pairs the variant has that Balanced does not, `total` the
 * number of pairs Balanced has, `identical` true when the two sets are equal.
 */
export function comparePairs(
  balanced: SnapshotPair[],
  variant: SnapshotPair[],
): { changed: number; total: number; identical: boolean } {
  const key = (p: SnapshotPair) => `${p.shiftId}|${p.staffId}`;
  const b = new Set(balanced.map(key));
  const v = new Set(variant.map(key));
  let changed = 0;
  for (const k of v) if (!b.has(k)) changed++;
  let missing = 0;
  for (const k of b) if (!v.has(k)) missing++;
  return { changed, total: b.size, identical: changed === 0 && missing === 0 };
}

/** The row fields `withSameAsBalanced` reads. */
export interface ScenarioLike {
  id: string;
  scheduleId: string;
  name: string;
  fairnessScore: number | null;
  costScore: number | null;
  assignmentSnapshot: SnapshotPair[] | null;
  /** The runner's stored verdict; null or missing on rows stored before it. */
  offered?: boolean | null;
}

/**
 * Adds `sameAsBalanced` to each scenario row. A row with a stored verdict
 * (`offered` true or false) is `sameAsBalanced` when it is not offered, what its
 * stored scores say notwithstanding. A row without one (null or missing) is
 * `sameAsBalanced` when the variant's own-goal score (fairness for Fairness
 * Optimized, cost for Cost Optimized) is not better than Balanced's by at least
 * SCORE_EPSILON, or its pairs are identical to Balanced's. Also adds `changedAssignments` (pairs the variant has that
 * Balanced does not) and `balancedAssignments` (Balanced's pairs), for the
 * card's "Changes N of M assignments" line; both are null for Balanced, a
 * schedule with no Balanced scenario, and any other scenario name. Those, and
 * Balanced itself, are never `sameAsBalanced`.
 */
export function withSameAsBalanced<T extends ScenarioLike>(
  rows: T[],
): (T & {
  sameAsBalanced: boolean;
  changedAssignments: number | null;
  balancedAssignments: number | null;
})[] {
  const balancedBySchedule = new Map<string, T>();
  for (const r of rows)
    if (r.name === SCENARIO_NAMES.balanced)
      balancedBySchedule.set(r.scheduleId, r);

  return rows.map((r) => {
    const base = balancedBySchedule.get(r.scheduleId);
    const goal =
      r.name === SCENARIO_NAMES.fair
        ? ([r.fairnessScore, base?.fairnessScore ?? null] as const)
        : r.name === SCENARIO_NAMES.cost
          ? ([r.costScore, base?.costScore ?? null] as const)
          : null;
    if (!base || !goal)
      return {
        ...r,
        sameAsBalanced: false,
        changedAssignments: null,
        balancedAssignments: null,
      };

    const [own, reference] = goal;
    const pairs = comparePairs(
      base.assignmentSnapshot ?? [],
      r.assignmentSnapshot ?? [],
    );
    return {
      ...r,
      sameAsBalanced:
        typeof r.offered === "boolean"
          ? !r.offered
          : pairs.identical || !isOffered(own, reference, pairs.changed),
      changedAssignments: pairs.changed,
      balancedAssignments: pairs.total,
    };
  });
}

/** What a variant's cost is compared on: its total and its uncosted hours. */
export interface CostLike {
  total: number;
  uncosted: { hours: number };
}

/**
 * This variant's total minus Balanced's, in dollars rounded to cents, for an
 * offered variant (`offered` is `!sameAsBalanced`). Null when the variant is not
 * offered, Balanced is missing, or either side has uncosted hours (the two
 * totals do not cover the same hours, so they cannot be compared).
 */
export function costDifferenceFromBalanced(
  offered: boolean,
  own: CostLike,
  balanced: CostLike | null,
): number | null {
  if (!offered || !balanced) return null;
  if (own.uncosted.hours > 0 || balanced.uncosted.hours > 0) return null;
  return (cents(own.total) - cents(balanced.total)) / 100;
}

/** What a schedule leaves uncovered, for the coverage sentence. */
export interface CoverageGaps {
  /** Shifts short of a required role place. */
  shortShifts: number;
  /** Shifts that require a charge nurse and hold no valid one. */
  chargeMissing: number;
  /** ICU/ER shifts with staff but no RN who can supervise. */
  supervisorMissing: number;
}

const FULL_COVERAGE_SENTENCE = "Full coverage achieved.";

/** The parts of the coverage sentence, in order, each with the pattern that matches it. */
const COVERAGE_PARTS: {
  count: (g: CoverageGaps) => number;
  text: (n: number) => string;
  pattern: string;
}[] = [
  {
    count: (g) => g.shortShifts,
    text: (n) => `${n} shift(s) short of a required role`,
    pattern: String.raw`\d+ shift\(s\) short of a required role`,
  },
  {
    count: (g) => g.chargeMissing,
    text: (n) => `${n} shift(s) without a charge nurse`,
    pattern: String.raw`\d+ shift\(s\) without a charge nurse`,
  },
  {
    count: (g) => g.supervisorMissing,
    text: (n) => `${n} ICU/ER shift(s) without an RN supervisor`,
    pattern: String.raw`\d+ ICU\/ER shift\(s\) without an RN supervisor`,
  },
];

/**
 * The sentence that ends the description stored with a schedule:
 * "Full coverage achieved." only when no role place is short, every shift that
 * requires a charge nurse has one and every ICU/ER shift with staff has an RN
 * who can supervise; otherwise the parts that are not zero, in order, joined
 * by "; ", for example "10 shift(s) without a charge nurse."
 */
export function coverageSentence(gaps: CoverageGaps): string {
  const parts = COVERAGE_PARTS.filter((p) => p.count(gaps) > 0).map((p) =>
    p.text(p.count(gaps)),
  );
  return parts.length === 0 ? FULL_COVERAGE_SENTENCE : `${parts.join("; ")}.`;
}

/**
 * Matches the coverage sentence at the end of a description: every form
 * coverageSentence writes, and the two older forms ("Full coverage
 * achieved." and "N shift(s) short of a required role.", which the first part
 * alone also writes).
 */
const COVERAGE_PART = `(?:${COVERAGE_PARTS.map((p) => p.pattern).join("|")})`;
const COVERAGE_SENTENCE = new RegExp(
  String.raw`\s*(${FULL_COVERAGE_SENTENCE.replace(".", "\\.")}|${COVERAGE_PART}(?:; ${COVERAGE_PART})*\.)\s*$`,
);

/** The description without its final coverage sentence, trimmed. */
export function withoutCoverageSentence(description: string): string {
  return description.replace(COVERAGE_SENTENCE, "").trim();
}

/**
 * The description a card shows. For a variant that is not offered the final
 * coverage sentence is replaced by SAME_AS_BALANCED_SENTENCE (rows stored
 * before the runner wrote it); otherwise the stored description is shown as it
 * is. With a `reason` (the stored verdict) the final sentence is the reason's
 * own, `notOfferedSentence(reason)`, after the same lead.
 */
export function variantDescription(
  description: string | null,
  sameAsBalanced: boolean,
  reason?: NotOfferedReason | null,
): string | null {
  if (!sameAsBalanced) return description;
  const ending = reason
    ? notOfferedSentence(reason)
    : SAME_AS_BALANCED_SENTENCE;
  // A description the runner stored for a variant that was not offered
  // already ends with the sentence.
  const stored = (description ?? "").trimEnd();
  if (stored.endsWith(SAME_AS_BALANCED_SENTENCE)) {
    if (!reason) return description;
    const lead = stored.slice(0, -SAME_AS_BALANCED_SENTENCE.length).trim();
    return lead ? `${lead} ${ending}` : ending;
  }
  const lead = withoutCoverageSentence(description ?? "");
  return lead ? `${lead} ${ending}` : ending;
}

/** The line an offered variant's card shows under its description. */
export function changesSentence(changed: number, total: number): string {
  return `Changes ${changed} of ${total} assignments compared with Balanced.`;
}

/**
 * What the Schedule Variants page says after applying a variant whose schedule
 * now has compliance issues (other units may have changed since the variant was
 * generated). Null when there are none. `null` issues means the check itself
 * failed after the variant was applied.
 */
export function appliedIssuesSentence(issues: number | null): string | null {
  if (issues === null)
    return "Applied. The schedule could not be re-checked: open it and press Re-evaluate.";
  if (!(issues > 0)) return null;
  return `Applied. This schedule now has ${issues} compliance ${issues === 1 ? "issue" : "issues"}: open it to review.`;
}
