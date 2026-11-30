/**
 * Which schedule variant is stored, and which ones the manager is offered.
 * Pure functions, no database: the runner uses the first group while it
 * generates, the scenarios API and page use the second when they read what was
 * stored (nothing about "same as Balanced" is stored; it is worked out from the
 * stored schedules every time). A variant is offered when it is better than
 * Balanced on its own goal; one that is not better is stored as Balanced's own
 * schedule and scores.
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
  /** Assignments held by agency staff. */
  agency: number;
  /** Shifts that require a charge nurse and hold a flagged nurse who can be charge. */
  chargeCovered: number;
  /** ICU/ER shifts with staff that hold an RN who can supervise. */
  supervisorCovered: number;
  /** The score on the variant's own goal (fairness or cost), lower is better. */
  goalScore: number;
  /**
   * Estimated labour cost in dollars. Set only on the Cost candidates and on the
   * Balanced measure the Cost choice uses, and only when nothing is uncosted;
   * null or missing means "not known", and the dollar condition is skipped.
   */
  dollars?: number | null;
  /**
   * Exact cost units (costUnits): agency x4 + overtime + float x0.2, the cost
   * score's own weights, not rounded and not divided by the number of
   * assignments. Set only on the Cost candidates and the Balanced measure the
   * Cost choice uses; missing means the units test is skipped.
   */
  costUnits?: number | null;
}

/**
 * The cost score's numerator: agency x4 + overtime + float x0.2. One overtime
 * shift is 1 unit. The rounded cost score divides this by four times the number
 * of assignments and rounds to 2 decimals, so on a month-long unit one overtime
 * shift moves it by about 0.001, under SCORE_EPSILON; the units do not lose it.
 */
export function costUnits(counts: {
  agency: number;
  overtime: number;
  float: number;
}): number {
  return counts.agency * 4 + counts.overtime + counts.float * 0.2;
}

/** `units` is lower than `reference` (both known): at least one float pair fewer. */
export function isFewerCostUnits(
  units: number | null | undefined,
  reference: number | null | undefined,
): boolean {
  if (typeof units !== "number" || typeof reference !== "number") return false;
  return units < reference - 1e-6;
}

/** Dollars as whole cents, so float noise is never a difference. */
const cents = (dollars: number): number => Math.round(dollars * 100);

/** `score` beats `reference` by at least SCORE_EPSILON (both are penalties). */
export function isBetterScore(score: number, reference: number): boolean {
  return reference - score >= SCORE_EPSILON - 1e-9;
}

/**
 * Fills no fewer places, has no more overtime or agency, and covers no fewer
 * shifts with a valid charge nurse or an RN supervisor than Balanced. When both
 * sides carry dollars (the Cost choice, nothing uncosted) the candidate also
 * costs no more than Balanced, compared in whole cents.
 */
export function isAcceptable(
  candidate: CandidateMeasure,
  balanced: CandidateMeasure,
): boolean {
  return (
    candidate.placesFilled >= balanced.placesFilled &&
    candidate.overtime <= balanced.overtime &&
    candidate.agency <= balanced.agency &&
    candidate.chargeCovered >= balanced.chargeCovered &&
    candidate.supervisorCovered >= balanced.supervisorCovered &&
    !(
      typeof candidate.dollars === "number" &&
      typeof balanced.dollars === "number" &&
      cents(candidate.dollars) > cents(balanced.dollars)
    )
  );
}

/** A candidate measured for the choice: how many (shift, nurse) pairs it has that Balanced does not. */
export interface ChoosableCandidate extends CandidateMeasure {
  changedPairs: number;
}

/**
 * Offered to the manager: not the same pairs as Balanced, and better than
 * Balanced on the variant's own goal by at least SCORE_EPSILON or, for the Cost
 * variant, with fewer exact cost units (it removes overtime, agency or float
 * use the rounded score cannot see). One function serves the runner's choice
 * and the read-time `sameAsBalanced`, so "chosen" and "offered" cannot
 * disagree. A missing score cannot show an improvement; missing units skip the
 * units test.
 */
export function isOffered(
  goalScore: number | null,
  balancedGoalScore: number | null,
  changedPairs: number,
  units?: {
    own: number | null | undefined;
    balanced: number | null | undefined;
  },
): boolean {
  if (changedPairs <= 0) return false;
  if (units && isFewerCostUnits(units.own, units.balanced)) return true;
  if (goalScore === null || balancedGoalScore === null) return false;
  return isBetterScore(goalScore, balancedGoalScore);
}

/**
 * The candidate to store and offer, or null when the variant is not offered:
 *  1. Only candidates that compete are kept: acceptable (isAcceptable) and
 *     offered (isOffered: better than Balanced on the variant's own goal by at
 *     least SCORE_EPSILON or, for Cost, with fewer exact cost units, and
 *     changing at least one pair). None left: null.
 *  2. One left: it is the winner.
 *  3. Two left: for Cost, fewer cost units wins first; then the lower own-goal
 *     penalty wins; when the two are within
 *     SCORE_EPSILON the one that differs from Balanced in more (shift, nurse)
 *     pairs wins, and the own run (the independently generated one) on a tie.
 * A null result means the runner stores Balanced's schedule and scores under
 * the variant's name. A candidate that does not beat Balanced never takes the
 * place of one that does.
 */
export function chooseCandidate<T extends ChoosableCandidate>(
  derived: T,
  own: T,
  balanced: CandidateMeasure,
): T | null {
  const competing = [derived, own].filter(
    (c) =>
      isAcceptable(c, balanced) &&
      isOffered(c.goalScore, balanced.goalScore, c.changedPairs, {
        own: c.costUnits,
        balanced: balanced.costUnits,
      }),
  );
  if (competing.length === 0) return null;
  if (competing.length === 1) return competing[0];
  // Cost: the one that removes more overtime, agency or float wins first.
  if (isFewerCostUnits(derived.costUnits, own.costUnits)) return derived;
  if (isFewerCostUnits(own.costUnits, derived.costUnits)) return own;
  if (isBetterScore(derived.goalScore, own.goalScore)) return derived;
  if (isBetterScore(own.goalScore, derived.goalScore)) return own;
  return derived.changedPairs > own.changedPairs ? derived : own;
}

// ─── Reading what was stored (API, page) ────────────────────────────────────

export interface SnapshotPair {
  shiftId: string;
  staffId: string;
  /** Stored by the runner; absent in hand-made rows. */
  isOvertime?: boolean;
  /** Stored by the runner since v1.18.1; absent (counted as false) before. */
  isFloat?: boolean;
}

/**
 * The exact cost units of a stored snapshot (costUnits), or null when the
 * snapshot does not carry overtime flags (then the units test is skipped).
 * Agency pairs are counted only for the staff in `agencyStaffIds`.
 */
export function snapshotCostUnits(
  snapshot: SnapshotPair[],
  agencyStaffIds?: ReadonlySet<string>,
): number | null {
  if (snapshot.length === 0) return 0;
  if (!snapshot.every((p) => typeof p.isOvertime === "boolean")) return null;
  return costUnits({
    overtime: snapshot.filter((p) => p.isOvertime).length,
    float: snapshot.filter((p) => p.isFloat === true).length,
    agency: agencyStaffIds
      ? snapshot.filter((p) => agencyStaffIds.has(p.staffId)).length
      : 0,
  });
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
}

/**
 * Adds `sameAsBalanced` to each scenario row: true when the variant's own-goal
 * score (fairness for Fairness Optimized, cost for Cost Optimized) is not
 * better than Balanced's by at least SCORE_EPSILON (and, for Cost, its stored
 * snapshot has no fewer exact cost units: pass `agencyStaffIds` so agency pairs
 * count), or its pairs are identical to Balanced's. Also adds `changedAssignments` (pairs the variant has that
 * Balanced does not) and `balancedAssignments` (Balanced's pairs), for the
 * card's "Changes N of M assignments" line; both are null for Balanced, a
 * schedule with no Balanced scenario, and any other scenario name. Those, and
 * Balanced itself, are never `sameAsBalanced`. Rows stored before a change in
 * how variants are chosen go through the same test.
 */
export function withSameAsBalanced<T extends ScenarioLike>(
  rows: T[],
  opts: { agencyStaffIds?: ReadonlySet<string> } = {},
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
        pairs.identical ||
        !isOffered(
          own,
          reference,
          pairs.changed,
          r.name === SCENARIO_NAMES.cost
            ? {
                own: snapshotCostUnits(
                  r.assignmentSnapshot ?? [],
                  opts.agencyStaffIds,
                ),
                balanced: snapshotCostUnits(
                  base.assignmentSnapshot ?? [],
                  opts.agencyStaffIds,
                ),
              }
            : undefined,
        ),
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

const COVERAGE_SENTENCE =
  /\s*(Full coverage achieved\.|\d+ shift\(s\) short of a required role\.)\s*$/;

/**
 * The description a card shows. For a variant that is not offered the final
 * coverage sentence is replaced by SAME_AS_BALANCED_SENTENCE (rows stored
 * before the runner wrote it); otherwise the stored description is shown as it
 * is.
 */
export function variantDescription(
  description: string | null,
  sameAsBalanced: boolean,
): string | null {
  if (!sameAsBalanced) return description;
  // A description the runner stored for a variant that was not offered
  // already ends with the sentence.
  if ((description ?? "").trimEnd().endsWith(SAME_AS_BALANCED_SENTENCE))
    return description;
  const lead = (description ?? "").replace(COVERAGE_SENTENCE, "").trim();
  return lead
    ? `${lead} ${SAME_AS_BALANCED_SENTENCE}`
    : SAME_AS_BALANCED_SENTENCE;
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
