/**
 * Which built schedules go on the two cards, and how the cards read what was
 * stored. Pure functions, no database: the runner uses the first group while
 * it generates, the scenarios API and page use the second when they read what
 * was stored.
 *
 * A generation run builds five schedules (the baseline build, the Fairness own
 * run and the one derived from the baseline, the Cost own run and the one
 * derived from the baseline). Those that cover as well as the baseline form one
 * pool (`eligiblePool`). Fairness Optimized is the pool's first schedule on the
 * one fairness order (`pickFairest`, which calls `compareFairness`); Cost
 * Optimized is its cheapest (`pickCheapest`), offered when it is at least
 * COST_MIN_SAVING_DOLLARS cheaper. An offered Cost pick is therefore never
 * fairer than the Fairness pick. A Cost row that is not offered stores the
 * Fairness pick's schedule and scores, with the reason.
 *
 * Scores are 0-1 penalties: lower is better (the page shows 1 - score).
 */
import { compareFairness, type FairnessFigures } from "./fairness-order";

export const SCENARIO_NAMES = {
  fair: "Fairness Optimized",
  cost: "Cost Optimized",
} as const;

/** The first card of a schedule generated before the two-card design. */
export const LEGACY_BALANCED_NAME = "Balanced";

/** A score difference under this is not an improvement (scores are 2 decimals). */
export const SCORE_EPSILON = 0.005;

/**
 * What a Cost row that is not offered says (it holds the Fairness Optimized
 * schedule and its numbers); also the ending a card gives a variant row of
 * the earlier design that was not offered.
 */
export const SAME_AS_FAIRNESS_SENTENCE =
  "No better schedule was found for this goal.";

// ─── The pool and the two picks (runner) ────────────────────────────────────

/** Which of the run's five builds a schedule is, in build order. */
export type BuildSource =
  | "baseline"
  | "fairness own run"
  | "fairness derived"
  | "cost own run"
  | "cost derived";

/** What a built schedule is measured on, for the pool and the stored row. */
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
  /** The weekend-share fairness score (`fairness` of the score breakdown), lower is better. Stored, and read by isKinder. */
  weekendScore: number;
  /** The preference-mismatch score (`preference` of the score breakdown), lower is better. Stored and shown; no pick reads it. */
  preferenceScore: number;
  /**
   * Preferences not met: the number of preference checks an assignment fails,
   * the count the card prints. Lower is better.
   */
  preferenceMisses: number;
  /**
   * Estimated labour cost in dollars, when nothing is uncosted; null or
   * missing means "not known" (a person without a rate, or measured without
   * rates), and then no pick compares dollars.
   */
  dollars?: number | null;
}

/** A build measured for the pool. */
export interface PoolCandidate extends CandidateMeasure {
  source: BuildSource;
  /** The six figures of the fairness order. */
  figures: FairnessFigures;
  /** The unrounded cost score, lower is better; used only when dollars are not known for every pool member. */
  costScore: number;
  /** One string per (shift, nurse) pair set, equal for equal schedules. */
  pairsKey: string;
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
 * an RN supervisor than the baseline build. A build must pass it to enter the
 * pool, so neither card covers less than the baseline.
 */
export function coversAsWellAs(
  candidate: CandidateMeasure,
  baseline: CandidateMeasure,
): boolean {
  return (
    candidate.placesFilled >= baseline.placesFilled &&
    candidate.chargeCovered >= baseline.chargeCovered &&
    candidate.supervisorCovered >= baseline.supervisorCovered
  );
}

/**
 * The guard of the baseline build's free exchanges
 * (`takeFreeFairnessExchanges` in the runner): kinder to staff on at least one
 * measure and worse on none. The measures: staff overtime shifts (shifts staff
 * who are not agency work as overtime), the weekend-share score (lower by
 * SCORE_EPSILON is kinder, higher by it is worse) and the preferences not met,
 * by count, with no tolerance. The preference score, dollars and agency take
 * no part. It shapes the baseline build only; it no longer decides which card
 * is offered (the fairness order does).
 */
export function isKinder(
  candidate: CandidateMeasure,
  baseline: CandidateMeasure,
): boolean {
  const kinder =
    candidate.staffOvertime < baseline.staffOvertime ||
    isBetterScore(candidate.weekendScore, baseline.weekendScore) ||
    candidate.preferenceMisses < baseline.preferenceMisses;
  const worse =
    candidate.staffOvertime > baseline.staffOvertime ||
    isBetterScore(baseline.weekendScore, candidate.weekendScore) ||
    candidate.preferenceMisses > baseline.preferenceMisses;
  return kinder && !worse;
}

/**
 * The builds that cover as well as the baseline (coversAsWellAs), the baseline
 * first, one per pairsKey (the first kept), input order kept. The baseline is
 * in the pool whether or not `builds` lists it.
 */
export function eligiblePool<T extends PoolCandidate>(
  builds: T[],
  baseline: T,
): T[] {
  const pool: T[] = [baseline];
  const seen = new Set([baseline.pairsKey]);
  for (const build of builds) {
    if (seen.has(build.pairsKey) || !coversAsWellAs(build, baseline)) continue;
    seen.add(build.pairsKey);
    pool.push(build);
  }
  return pool;
}

/** True when every member carries dollars. */
export function poolHasDollars(pool: PoolCandidate[]): boolean {
  return pool.every((m) => typeof m.dollars === "number");
}

/** Negative when `a` has fewer whole cents. Both must carry dollars. */
const byCents = (a: PoolCandidate, b: PoolCandidate): number =>
  cents(a.dollars!) - cents(b.dollars!);

/** Negative when `a` is the baseline and `b` is not. */
const baselineFirst = (a: PoolCandidate, b: PoolCandidate): number =>
  (a.source === "baseline" ? 0 : 1) - (b.source === "baseline" ? 0 : 1);

/** The first member of `pool` by `compare`; on a full tie the earlier one in the pool. */
function first<T>(pool: T[], compare: (a: T, b: T) => number): T {
  let best = pool[0];
  for (const m of pool.slice(1)) if (compare(m, best) < 0) best = m;
  return best;
}

/**
 * Fairness Optimized: the pool's first member on the fairness order
 * (compareFairness), then the lower dollars in whole cents (only when every
 * member carries dollars, poolHasDollars), then the baseline build, then pool
 * order. `pool` is not empty.
 */
export function pickFairest<T extends PoolCandidate>(pool: T[]): T {
  const withDollars = poolHasDollars(pool);
  return first(
    pool,
    (a, b) =>
      compareFairness(a.figures, b.figures) ||
      (withDollars ? byCents(a, b) : 0) ||
      baselineFirst(a, b),
  );
}

/**
 * Today's Cost rule without dollars, on the cost score: no more agency than
 * `reference`, no more overtime and agency together (an agency shift replaced
 * by one extra staff shift is not worse: overtime comes before agency,
 * 1.20.0), and a cost score better by at least SCORE_EPSILON.
 */
export function isCheaperByScore(
  candidate: PoolCandidate,
  reference: PoolCandidate,
): boolean {
  return (
    candidate.agency <= reference.agency &&
    candidate.overtime + candidate.agency <=
      reference.overtime + reference.agency &&
    isBetterScore(candidate.costScore, reference.costScore)
  );
}

/**
 * Cost Optimized: the cheapest member of `pool` that is offered against
 * `fairest` (the Fairness pick), or null when none is. In both branches an
 * offered Cost pick is strictly behind `fairest` on the fairness order: Cost
 * is never as fair as, or fairer than, the Fairness card.
 * With dollars for every member: the fewest whole cents, ties to the fairer
 * (compareFairness), then pool order; offered when it is not `fairest` and
 * costs at least COST_MIN_SAVING_DOLLARS less. Since `fairest` is first on the
 * order and wins a tie on all six steps by its dollars, such a pick is always
 * strictly behind it on the order.
 * Otherwise (some member has no dollars, so no total is compared): among the
 * members that are strictly behind `fairest` on the order (compareFairness
 * above 0) and pass isCheaperByScore(member, fairest), the lowest cost score,
 * ties to the fairer, then pool order. A member as fair as `fairest` on all
 * six steps is never offered here, even when cheaper by the cost score (the
 * Fairness pick has no cost-score tie step, so the condition is checked here).
 */
export function pickCheapest<T extends PoolCandidate>(
  pool: T[],
  fairest: T,
): T | null {
  const fairer = (a: T, b: T) => compareFairness(a.figures, b.figures);
  if (poolHasDollars(pool)) {
    const cheapest = first(pool, (a, b) => byCents(a, b) || fairer(a, b));
    return cheapest !== fairest &&
      byCents(fairest, cheapest) >= COST_MIN_SAVING_DOLLARS * 100
      ? cheapest
      : null;
  }
  const passing = pool.filter(
    (m) => fairer(fairest, m) < 0 && isCheaperByScore(m, fairest),
  );
  if (passing.length === 0) return null;
  return first(
    passing,
    (a, b) =>
      (Math.abs(a.costScore - b.costScore) < 1e-9
        ? 0
        : a.costScore - b.costScore) || fairer(a, b),
  );
}

/** Why Cost is not offered, for the card and the audit entry. */
export type NotOfferedReason =
  "cost_no_premium" | "cost_forced_overtime" | "cost_none_cheaper";

/**
 * The sentence a card gives for a reason (also the Cost check line). Each says
 * only what was tested: a saving of at least COST_MIN_SAVING_DOLLARS against
 * the Fairness pick. A stored reason it does not know (the column is plain
 * text; rows from before the two-card design may hold a Fairness reason) gets
 * the cost_none_cheaper sentence.
 */
export function notOfferedSentence(reason: NotOfferedReason): string {
  const noneCheaper = `no schedule at least $${COST_MIN_SAVING_DOLLARS} cheaper was found.`;
  switch (reason) {
    case "cost_no_premium":
      return `No overtime or agency to remove, and ${noneCheaper}`;
    case "cost_forced_overtime":
      return `The only overtime left is on charge shifts, and ${noneCheaper}`;
    case "cost_none_cheaper":
    default:
      return `No schedule at least $${COST_MIN_SAVING_DOLLARS} cheaper was found.`;
  }
}

/**
 * The reason Cost is not offered, from the Fairness pick's own measure: there
 * is no overtime or agency premium to save; or the only premium is overtime on
 * charge places, which cannot move; or no schedule was $50 cheaper.
 */
export function notOfferedReason(fairest: CandidateMeasure): NotOfferedReason {
  if (fairest.overtime === 0 && fairest.agency === 0) return "cost_no_premium";
  if (
    fairest.agency === 0 &&
    fairest.overtime > 0 &&
    fairest.chargeOvertime === fairest.overtime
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
 * Offered, for a row with no stored verdict (stored before the runner wrote
 * one): better than Balanced on the variant's own goal by at least
 * SCORE_EPSILON, and not the same pairs as Balanced. A missing score cannot
 * show an improvement.
 */
function isOffered(
  goalScore: number | null,
  balancedGoalScore: number | null,
  changedPairs: number,
): boolean {
  if (goalScore === null || balancedGoalScore === null) return false;
  return changedPairs > 0 && isBetterScore(goalScore, balancedGoalScore);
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
    if (r.name === LEGACY_BALANCED_NAME)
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
 * coverage sentence is replaced by SAME_AS_FAIRNESS_SENTENCE (rows stored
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
    : SAME_AS_FAIRNESS_SENTENCE;
  // A description the runner stored for a variant that was not offered
  // already ends with the sentence.
  const stored = (description ?? "").trimEnd();
  if (stored.endsWith(SAME_AS_FAIRNESS_SENTENCE)) {
    if (!reason) return description;
    const lead = stored.slice(0, -SAME_AS_FAIRNESS_SENTENCE.length).trim();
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
