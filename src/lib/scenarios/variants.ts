/**
 * Which schedule variant is stored, and which ones the manager is offered.
 * Pure functions, no database: the runner uses the first group while it
 * generates, the scenarios API and page use the second when they read what was
 * stored (nothing about "same as Balanced" is stored; it is worked out from the
 * stored schedules every time).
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

/** A variant that differs from Balanced in a smaller share of places is "the same". */
export const MIN_DIFFERENT_SHARE = 0.05;

export const SAME_AS_BALANCED_SENTENCE =
  "Same schedule as Balanced: nothing better was found for this goal.";

// ─── Choosing which candidate is stored (runner) ────────────────────────────

export type CandidateSource = "own run" | "derived from Balanced";

/** What a candidate schedule is judged on, against Balanced. */
export interface CandidateMeasure {
  /** Staff places filled, by the shared need and coverage calculation. */
  placesFilled: number;
  /** Assignments flagged as overtime. */
  overtime: number;
  /** Assignments held by agency staff. */
  agency: number;
  /** The score on the variant's own goal (fairness or cost), lower is better. */
  goalScore: number;
}

/** `score` beats `reference` by at least SCORE_EPSILON (both are penalties). */
export function isBetterScore(score: number, reference: number): boolean {
  return reference - score >= SCORE_EPSILON - 1e-9;
}

/** Fills no fewer places and has no more overtime or agency than Balanced. */
export function isAcceptable(
  candidate: CandidateMeasure,
  balanced: CandidateMeasure,
): boolean {
  return (
    candidate.placesFilled >= balanced.placesFilled &&
    candidate.overtime <= balanced.overtime &&
    candidate.agency <= balanced.agency
  );
}

/** A candidate measured for the choice: its share of pairs that differ from Balanced (0 to 1). */
export interface ChoosableCandidate extends CandidateMeasure {
  differsFromBalanced: number;
}

/**
 * Better than Balanced on the variant's own goal (by at least SCORE_EPSILON)
 * and different from it in at least MIN_DIFFERENT_SHARE of pairs: the two
 * tests that make the scenarios API say a variant is NOT `sameAsBalanced`. One
 * function serves both, so "chosen as a real alternative" and "stored and
 * offered" cannot disagree. A missing score cannot show an improvement.
 */
export function isRealAlternative(
  goalScore: number | null,
  balancedGoalScore: number | null,
  differsFromBalanced: number,
): boolean {
  if (goalScore === null || balancedGoalScore === null) return false;
  return (
    differsFromBalanced >= MIN_DIFFERENT_SHARE &&
    isBetterScore(goalScore, balancedGoalScore)
  );
}

/**
 * The candidate to store, in this order:
 *  1. Only acceptable candidates are considered; if neither is, the derived one.
 *  2. A candidate is a real alternative (isRealAlternative) when it is better
 *     than Balanced on the variant's own goal and differs from it in enough
 *     pairs. If exactly one considered candidate is, it is stored.
 *  3. If both are, the lower own-goal penalty; a difference under SCORE_EPSILON
 *     keeps the own run (the independently generated one). If neither is, the
 *     lower own-goal penalty, the derived one on a tie or a difference under
 *     SCORE_EPSILON.
 * A schedule that differs from Balanced in a handful of places is not a choice,
 * so a real alternative is kept even when the other scores marginally better.
 */
export function chooseCandidate<T extends ChoosableCandidate>(
  derived: T,
  own: T,
  balanced: CandidateMeasure,
): T {
  const derivedOk = isAcceptable(derived, balanced);
  const ownOk = isAcceptable(own, balanced);
  if (!ownOk) return derived;
  if (!derivedOk) return own;
  const real = (c: T) =>
    isRealAlternative(c.goalScore, balanced.goalScore, c.differsFromBalanced);
  const derivedReal = real(derived);
  const ownReal = real(own);
  if (derivedReal !== ownReal) return ownReal ? own : derived;
  if (derivedReal && ownReal)
    return isBetterScore(derived.goalScore, own.goalScore) ? derived : own;
  return isBetterScore(own.goalScore, derived.goalScore) ? own : derived;
}

// ─── Reading what was stored (API, page) ────────────────────────────────────

export interface SnapshotPair {
  shiftId: string;
  staffId: string;
}

/**
 * The share of Balanced's (shift, nurse) pairs the variant does not have. When
 * the two lists differ in size the larger of the two one-sided differences is
 * used, so a variant is never called the same for having dropped or added
 * people. Zero pairs in Balanced: 0 when the variant has none either, else 1.
 */
export function differingShare(
  balanced: SnapshotPair[],
  variant: SnapshotPair[],
): number {
  const key = (p: SnapshotPair) => `${p.shiftId}|${p.staffId}`;
  const b = new Set(balanced.map(key));
  const v = new Set(variant.map(key));
  let missing = 0;
  for (const k of b) if (!v.has(k)) missing++;
  let extra = 0;
  for (const k of v) if (!b.has(k)) extra++;
  const differing = Math.max(missing, extra);
  if (b.size === 0) return differing === 0 ? 0 : 1;
  return differing / b.size;
}

/** The row fields `withSameAsBalanced` reads. */
export interface ScenarioLike {
  id: string;
  scheduleId: string;
  name: string;
  fairnessScore: number | null;
  costScore: number | null;
  assignmentSnapshot: SnapshotPair[] | null;
}

/**
 * Adds `sameAsBalanced` to each scenario row: true when the variant differs
 * from its schedule's Balanced scenario in fewer than 5% of Balanced's pairs,
 * or its own-goal score (fairness for Fairness Optimized, cost for Cost
 * Optimized) is not better than Balanced's. Balanced itself, a schedule with
 * no Balanced scenario, and any other scenario name are always false.
 */
export function withSameAsBalanced<T extends ScenarioLike>(
  rows: T[],
): (T & { sameAsBalanced: boolean })[] {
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
    if (!base || !goal) return { ...r, sameAsBalanced: false };

    const [own, reference] = goal;
    const share = differingShare(
      base.assignmentSnapshot ?? [],
      r.assignmentSnapshot ?? [],
    );
    return {
      ...r,
      sameAsBalanced: !isRealAlternative(own, reference, share),
    };
  });
}

const COVERAGE_SENTENCE =
  /\s*(Full coverage achieved\.|\d+ shift\(s\) short of a required role\.)\s*$/;

/**
 * The description a card shows. For a variant that is the same schedule as
 * Balanced the final coverage sentence is replaced by SAME_AS_BALANCED_SENTENCE;
 * otherwise the stored description is shown as it is.
 */
export function variantDescription(
  description: string | null,
  sameAsBalanced: boolean,
): string | null {
  if (!sameAsBalanced) return description;
  const lead = (description ?? "").replace(COVERAGE_SENTENCE, "").trim();
  return lead
    ? `${lead} ${SAME_AS_BALANCED_SENTENCE}`
    : SAME_AS_BALANCED_SENTENCE;
}
