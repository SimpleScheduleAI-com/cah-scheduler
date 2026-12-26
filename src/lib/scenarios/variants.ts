/**
 * Which built schedules go on the two cards, and how the cards read what was
 * stored. Pure functions, no database: the runner uses the first group while
 * it generates, the scenarios API and page use the second when they read what
 * was stored.
 *
 * A generation run builds five schedules (the baseline build, the Fairness own
 * run and the one derived from the baseline, the Cost own run and the one
 * derived from the baseline). Those with the fewest coverage gaps in total
 * form one pool (`eligiblePool`, 1.25.1: coverage before fairness;
 * `coverageGaps`: places short plus shifts without a charge nurse plus ICU/ER
 * shifts without a supervisor).
 * Fairness Optimized is the pool's first schedule on the one fairness order
 * (`pickFairest`, which calls `compareFairness`); Cost Optimized is its
 * cheapest schedule no worse than the Fairness pick on any kind of gap
 * (places short, shifts without a charge nurse, shifts without a supervisor)
 * and that cuts no nurse who is below contract (`pickCheapest`,
 * `costRefusal`, `cutBelowContract`, 1.25.1), offered when it is at least
 * COST_MIN_SAVING_DOLLARS cheaper. When there is none, the cheapest that
 * covers no less is offered even though it cuts a nurse below contract, with
 * those nurses recorded (1.28.0, the founder's option B: show it and let the
 * manager decide; applying it needs a reason). `decideCost` is the one
 * decision. An offered Cost pick is never as fair as the Fairness pick. A
 * Cost row that is not offered stores the Fairness pick's schedule and
 * scores, with the reason.
 *
 * Scores are 0-1 penalties: lower is better (the page shows 1 - score).
 */
import {
  compareFairness,
  type ContractCut,
  type FairnessFigures,
} from "./fairness-order";
import { countOf, listOf } from "@/lib/text/count";

export type { ContractCut };

export const SCENARIO_NAMES = {
  fair: "Fairness Optimized",
  cost: "Cost Optimized",
} as const;

/** The first card of a schedule generated before the two-card design. */
export const LEGACY_BALANCED_NAME = "Balanced";

/** What the runner's description of an offered Cost option starts with. */
export const COST_LEAD = "The cheapest of the schedules built.";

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

/** The five ways a schedule is built, in build order. */
export type BuildWay =
  | "baseline"
  | "fairness own run"
  | "fairness derived"
  | "cost own run"
  | "cost derived";

/** Added to the way of a build made without the runs nurses arrive with. */
export const RUNS_NOT_COUNTED = ", earlier runs not counted";
/** The same, when the runs wait in schedules after this one (1.37.3). */
export const LATER_RUNS_NOT_COUNTED = ", later runs not counted";
/** The same, when runs wait on both sides. */
export const ALL_RUNS_NOT_COUNTED = ", earlier and later runs not counted";

export type RunsLeftOut =
  | typeof RUNS_NOT_COUNTED
  | typeof LATER_RUNS_NOT_COUNTED
  | typeof ALL_RUNS_NOT_COUNTED;

/**
 * What the builds made without the records left out, by where nurses have a run.
 * With none on either side only the six-month record of earlier schedules went,
 * and the label is the one it always had.
 */
export function runsLeftOut(earlier: boolean, later: boolean): RunsLeftOut {
  if (!later) return RUNS_NOT_COUNTED;
  return earlier ? ALL_RUNS_NOT_COUNTED : LATER_RUNS_NOT_COUNTED;
}

/**
 * Added to the way of a build that counts the runs but places nobody by what
 * she is owed over six months (1.35.0).
 */
export const SHARE_NOT_COUNTED = ", six-month share not counted";

/**
 * Which of the run's builds a schedule is. When an earlier schedule has
 * weekends, or a later one has a run waiting (1.37.3), the five ways are made
 * twice: once counting them, once not (1.34.1), and when a nurse also arrives
 * with a run a third time, counting only the runs (1.35.0).
 */
export type BuildSource =
  BuildWay | `${BuildWay}${RunsLeftOut | typeof SHARE_NOT_COUNTED}`;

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

/**
 * What a Cost pick may not be worse on than the Fairness pick (1.25.1): the
 * founder's "the options never change staffing levels" (`costRefusal`), and
 * the nurses it cuts below contract, who are named on the card when it is
 * offered with them (1.28.0; refused from 1.25.1 to 1.27.1).
 */
export interface CostGuardMeasure {
  /** Places short over all shifts, by kind of place (`computeCoverage`'s `short`, summed). */
  shortByRole: { rn: number; lvn: number; cna: number; anyRole: number };
  /** Shifts that require a charge nurse and hold no flagged nurse who can be charge. */
  chargeMissing: number;
  /** ICU/ER shifts with staff and no RN who can supervise. */
  supervisorMissing: number;
  /**
   * The unit's regular nurses (full-time, part-time, float home staff with a
   * period target above 0) whose period hours are under that target: their
   * period hours, by id (`belowContractHours`). A nurse not listed is at or
   * above her target.
   */
  belowContract: Record<string, number>;
  /**
   * The same nurses, every one of them whether below her target or not, with
   * her period hours and target (`contractHours`, 1.28.0): what the cuts
   * recorded with a Cost option read her Fairness hours and target from.
   * `belowContract` is the part of it under target (`belowContractOf`).
   */
  contractHours: Record<string, { hours: number; target: number }>;
}

/** A build measured for the pool. */
export interface PoolCandidate extends CandidateMeasure, CostGuardMeasure {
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
 * an RN supervisor than `baseline`. The guard of the baseline build's free
 * exchanges (`takeFreeFairnessExchanges`): the exchanged build must cover as
 * well as the build it came from. The pool no longer uses it (1.25.1:
 * `eligiblePool` keeps the best-covered builds).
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

/** Places short over all shifts, every kind of place together. */
const placesShort = (m: CostGuardMeasure): number =>
  m.shortByRole.rn +
  m.shortByRole.lvn +
  m.shortByRole.cna +
  m.shortByRole.anyRole;

/**
 * The coverage gaps of a build (1.25.1): places short in total (every kind of
 * place), plus shifts without a charge nurse, plus ICU/ER shifts with staff and
 * no RN supervisor. Each gap weighs one; lower is better.
 */
export const coverageGaps = (m: CostGuardMeasure): number =>
  placesShort(m) + m.chargeMissing + m.supervisorMissing;

/**
 * Negative when `a` covers better than `b`, 0 when equal (1.25.1): total gaps
 * (`coverageGaps`) and nothing else. Builds equal on the total with a different
 * mix compare equal.
 */
export function compareCoverage(
  a: CostGuardMeasure,
  b: CostGuardMeasure,
): number {
  return coverageGaps(a) - coverageGaps(b);
}

/**
 * The pool (1.25.1, coverage before fairness; the founder's "the options never
 * change staffing levels"): the builds whose total gaps (`coverageGaps`) equal
 * the smallest total among `builds`, with no further coverage ordering among
 * them (the fairness order decides), one per pairsKey (the first kept), in the
 * order given. The baseline is in it only when it is among
 * the best-covered. Never empty when `builds` is not.
 */
export function eligiblePool<T extends PoolCandidate>(builds: T[]): T[] {
  if (builds.length === 0) return [];
  const best = first(builds, compareCoverage);
  const pool: T[] = [];
  const seen = new Set<string>();
  for (const build of builds) {
    if (seen.has(build.pairsKey) || compareCoverage(build, best) !== 0)
      continue;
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

/** Why a pool member may not be the Cost pick, or null when it may. */
export type CostRefusal = "cost_less_coverage" | "cost_below_contract";

/**
 * Why `candidate` may not be the Cost pick that cuts nobody against `fairest`
 * (the Fairness pick), or null when it may (1.25.1; founder decisions "the
 * options never change staffing levels" and, until 1.28.0, "Cost never cuts a
 * nurse below contract"; since 1.28.0 a `cost_below_contract` member may still
 * be offered, with its cuts, when no member returns null: `decideCost`):
 *  - `cost_less_coverage`: worse than `fairest` on any one of the three
 *    measures (places short in total, shifts without a charge nurse, ICU/ER
 *    shifts without an RN supervisor), or more total gaps (`coverageGaps`).
 *    Pool members have the same total but may differ in the kind of gap; the
 *    two cards may not;
 *  - `cost_below_contract`: it cuts a nurse who is below contract
 *    (`cutBelowContract`: below her period target in it, with fewer hours
 *    than in `fairest`; newly below and further below alike).
 * Coverage is judged first. `fairest` itself always passes.
 */
export function costRefusal(
  candidate: CostGuardMeasure,
  fairest: CostGuardMeasure,
): CostRefusal | null {
  if (
    coverageGaps(candidate) > coverageGaps(fairest) ||
    placesShort(candidate) > placesShort(fairest) ||
    candidate.chargeMissing > fairest.chargeMissing ||
    candidate.supervisorMissing > fairest.supervisorMissing
  )
    return "cost_less_coverage";
  if (cutBelowContract(candidate, fairest).length > 0)
    return "cost_below_contract";
  return null;
}

/**
 * The nurses `candidate` cuts below contract against `fairest`, by id, sorted
 * (1.25.1, read strictly on 2026-12-13): a regular nurse below her period
 * target in `candidate` whose hours there are fewer than in `fairest`. A nurse
 * not below her target in `fairest` has at least the target there, so being
 * below it in `candidate` is a cut; a nurse at or above her target in
 * `candidate` is never cut. The one definition the runtime, the cuts recorded
 * with a Cost option (`contractCuts`) and the bounds test use.
 */
export function cutBelowContract(
  candidate: CostGuardMeasure,
  fairest: CostGuardMeasure,
): string[] {
  return Object.entries(candidate.belowContract)
    .filter(
      ([id, hours]) => hours < (fairest.belowContract[id] ?? Infinity) - 1e-9,
    )
    .map(([id]) => id)
    .sort();
}

/**
 * The cuts `candidate` makes against `fairest` (`cutBelowContract`), each with
 * her target and her hours in both, from their `contractHours` (1.28.0). Both
 * are measured on the same nurses (the runner measures every build with the
 * same context), so a nurse cut always has both; a missing one is a measuring
 * fault and throws rather than record a guess.
 */
export function contractCuts(
  candidate: CostGuardMeasure,
  fairest: CostGuardMeasure,
): ContractCut[] {
  return cutBelowContract(candidate, fairest).map((staffId) => {
    const cost = candidate.contractHours[staffId];
    const fair = fairest.contractHours[staffId];
    if (!cost || !fair)
      throw new Error(`contractCuts: no contract hours for ${staffId}`);
    return {
      staffId,
      targetHours: cost.target,
      fairnessHours: fair.hours,
      costHours: cost.hours,
    };
  });
}

/**
 * The Cost pick on price alone over `pool` (the rule before 1.25.1), judged
 * with or without dollars as `withDollars` says.
 */
function pickOnPrice<T extends PoolCandidate>(
  pool: T[],
  fairest: T,
  withDollars: boolean,
): T | null {
  const fairer = (a: T, b: T) => compareFairness(a.figures, b.figures);
  if (withDollars) {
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

/**
 * Cost Optimized: the cheapest member of `pool` that may be the Cost pick
 * (`costRefusal` null: it covers no less than `fairest`, the Fairness pick,
 * and leaves no nurse below contract who is not below it there; 1.25.1) and
 * is offered against `fairest`, or null when none is. An offered Cost pick is
 * never fairer than `fairest`, and strictly behind it on the fairness order but
 * in one case (1.41.0): `fairest` is then the build picked after shifts past
 * contract went to per-diem nurses, and that build as it was before may be
 * level with it and be offered for its lower price (with dollars only).
 * With dollars for every member of `pool`: the fewest whole cents, ties to
 * the fairer (compareFairness), then pool order; offered when it is not
 * `fairest` and costs at least COST_MIN_SAVING_DOLLARS less.
 * Otherwise (some member has no dollars, so no total is compared): among the
 * members that are strictly behind `fairest` on the order (compareFairness
 * above 0) and pass isCheaperByScore(member, fairest), the lowest cost score,
 * ties to the fairer, then pool order. A member as fair as `fairest` on every
 * step is never offered here, even when cheaper by the cost score (the
 * Fairness pick has no cost-score tie step, so the condition is checked here).
 * Whether dollars are compared is decided on the whole pool, refused members
 * included.
 */
export function pickCheapest<T extends PoolCandidate>(
  pool: T[],
  fairest: T,
): T | null {
  return pickOnPrice(
    pool.filter((m) => m === fairest || costRefusal(m, fairest) === null),
    fairest,
    poolHasDollars(pool),
  );
}

/**
 * When Cost is not offered, why. When the build that would have been offered
 * on price alone (`pickOnPrice`, the rule before 1.25.1) was refused by
 * `costRefusal`, that refusal: the cheaper schedule exists, but it covers
 * less (or, before 1.28.0, leaves a nurse below contract; since then such a
 * build is offered with its cuts by `decideCost`, so when nothing is offered
 * this is never cost_below_contract). Otherwise the reason from the Fairness
 * pick's own measure (`notOfferedReason`).
 */
export function costNotOfferedReason<T extends PoolCandidate>(
  pool: T[],
  fairest: T,
): NotOfferedReason {
  const onPrice = pickOnPrice(pool, fairest, poolHasDollars(pool));
  return (
    (onPrice && costRefusal(onPrice, fairest)) ?? notOfferedReason(fairest)
  );
}

/** What `decideCost` decides: the Cost pick and its cuts, or why there is none. */
export interface CostDecision<T> {
  /** The build offered as Cost Optimized; null when Cost is not offered. */
  pick: T | null;
  /** The nurses `pick` cuts below contract (`contractCuts`); empty when it cuts nobody or nothing is offered. */
  cuts: ContractCut[];
  /** Why Cost is not offered; null when it is. */
  reason: NotOfferedReason | null;
  /** When not offered: the build Cost would have been on price alone, refused because it covers less (`refusedCostPick`); else null. */
  refused: T | null;
}

/**
 * The Cost decision (1.28.0, the founder's option B; the one function the
 * runner and the tests call):
 *  1. today's pick first: `pickCheapest`, the cheapest member that covers no
 *     less than `fairest` and cuts nobody below contract. When it gives a
 *     build, that is the pick, with no cuts: the result is exactly that of
 *     1.27.1;
 *  2. otherwise the pick on price (`pickOnPrice`, same price rule, same $50
 *     floor or cost-score rule, same tie order) over the members that cover
 *     no less than `fairest` (every `costRefusal` but `cost_less_coverage`).
 *     When it gives a build, that is the pick, with the nurses it cuts
 *     (`contractCuts`; never empty here, since a member cutting nobody would
 *     have been step 1's pick);
 *  3. otherwise Cost is not offered: `costNotOfferedReason` (cost_less_coverage
 *     when the build on price alone covers less, else the Fairness pick's own
 *     reason; never cost_below_contract, as that build would be step 2's), and
 *     the refused build (`refusedCostPick`).
 * Whether dollars are compared is decided on the whole pool, as in step 1. In
 * both steps the pick is strictly behind `fairest` on the fairness order.
 */
export function decideCost<T extends PoolCandidate>(
  pool: T[],
  fairest: T,
): CostDecision<T> {
  const clean = pickCheapest(pool, fairest);
  if (clean) return { pick: clean, cuts: [], reason: null, refused: null };
  const cutting = pickOnPrice(
    pool.filter(
      (m) => m === fairest || costRefusal(m, fairest) !== "cost_less_coverage",
    ),
    fairest,
    poolHasDollars(pool),
  );
  if (cutting)
    return {
      pick: cutting,
      cuts: contractCuts(cutting, fairest),
      reason: null,
      refused: null,
    };
  return {
    pick: null,
    cuts: [],
    reason: costNotOfferedReason(pool, fairest),
    refused: refusedCostPick(pool, fairest),
  };
}

/** The fewest characters (trimmed) of the reason applying an option with contract cuts needs (1.28.0). */
export const APPLY_REASON_MIN_CHARS = 5;

/**
 * What a Cost option does to the nurses it cuts (`contractCuts`), over their
 * names on the card, in the Apply window, in the refusal and in the audit
 * entries: "This schedule takes 1 nurse below contract hours." for those who
 * have them in Fairness Optimized (1.40.2), "This schedule gives fewer hours to
 * 1 nurse who is already under their contract hours." for those below there
 * too (1.28.0), and both when it has both.
 */
export function contractCutsHeading(cuts: readonly ContractCut[]): string {
  const under = cuts.filter(
    (c) => c.fairnessHours < c.targetHours - 1e-9,
  ).length;
  const taken = cuts.length - under;
  const gives = `gives fewer hours to ${under} ${under === 1 ? "nurse who is" : "nurses who are"} already under their contract hours.`;
  if (taken === 0) return `This schedule ${gives}`;
  const takes = `This schedule takes ${taken} ${taken === 1 ? "nurse" : "nurses"} below contract hours.`;
  return under === 0 ? takes : `${takes} It also ${gives}`;
}

/**
 * Why applying an option is refused for its reason (1.28.0), or null when it
 * may be applied: an option with contract cuts (`cuts` not empty) needs a
 * reason of at least APPLY_REASON_MIN_CHARS characters once trimmed; any
 * other option (no cuts, or stored before 1.28.0) needs none. The server's
 * check, and the dialog's.
 */
export function applyReasonRefusal(
  cuts: ContractCut[] | null | undefined,
  reason: unknown,
): string | null {
  const n = cuts?.length ?? 0;
  if (n === 0) return null;
  if (
    typeof reason === "string" &&
    reason.trim().length >= APPLY_REASON_MIN_CHARS
  )
    return null;
  return `${contractCutsHeading(cuts!)} Give a reason of at least ${APPLY_REASON_MIN_CHARS} characters to apply it; the reason is recorded in the change log.`;
}

/** The build Cost would have been on price alone and was refused (`costRefusal`), or null. */
export function refusedCostPick<T extends PoolCandidate>(
  pool: T[],
  fairest: T,
): T | null {
  const onPrice = pickOnPrice(pool, fairest, poolHasDollars(pool));
  return onPrice && costRefusal(onPrice, fairest) ? onPrice : null;
}

/** Why Cost is not offered, for the card and the audit entry. */
export type NotOfferedReason =
  | "cost_no_premium"
  | "cost_forced_overtime"
  | "cost_none_cheaper"
  | CostRefusal;

/**
 * The sentence a card gives for a reason (also the Cost check line). Each says
 * only what was tested: a saving of at least COST_MIN_SAVING_DOLLARS against
 * the Fairness pick, or (1.25.1) that the cheaper schedule found was refused
 * because it covers less or leaves a nurse below contract (`costRefusal`;
 * cost_below_contract is stored only on options from 1.25.1 to 1.27.1, and
 * still reads). A stored reason it does not know (the column is plain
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
    case "cost_less_coverage":
      return "A cheaper schedule was found, but it covers less than Fairness Optimized: more places unfilled, or more shifts without a charge nurse or supervisor.";
    case "cost_below_contract":
      return "A cheaper schedule was found, but it leaves a nurse below contract hours, with fewer hours than Fairness Optimized gives.";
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
 * How a Cost row's (shift, nurse) pairs compare with the Fairness row's:
 * `changed` is the number of pairs the Cost row has that the Fairness row does
 * not, `total` the number of pairs the Fairness row has, `identical` true when
 * the two sets are equal.
 */
export function comparePairs(
  fairness: SnapshotPair[],
  variant: SnapshotPair[],
): { changed: number; total: number; identical: boolean } {
  const key = (p: SnapshotPair) => `${p.shiftId}|${p.staffId}`;
  const f = new Set(fairness.map(key));
  const v = new Set(variant.map(key));
  let changed = 0;
  for (const k of v) if (!f.has(k)) changed++;
  let missing = 0;
  for (const k of f) if (!v.has(k)) missing++;
  return { changed, total: f.size, identical: changed === 0 && missing === 0 };
}

/** The row fields `withReference` reads. */
export interface ScenarioLike {
  id: string;
  scheduleId: string;
  name: string;
  assignmentSnapshot: SnapshotPair[] | null;
  /** The runner's stored verdict on the Cost row; null or missing on the Fairness row and on older rows. */
  offered?: boolean | null;
  /** The six figures the runner stored; null or missing on rows stored before the two-card design. */
  fairnessFigures?: FairnessFigures | null;
}

/**
 * Adds, per row, what the cards read against the schedule's Fairness row (the
 * reference):
 *  - `legacy`: the schedule was generated before the two-card design, which
 *    is when it has a row named Balanced, or no Fairness row, or a Fairness
 *    row with no stored figures. Every row of such a schedule is legacy; its
 *    cards are not shown.
 *  - `notOffered`: a Cost row whose stored verdict is `offered === false`.
 *    It holds the Fairness schedule. The Fairness row is never one.
 *  - `changedAssignments` and `fairnessAssignments`: for a Cost row of a
 *    schedule that is not legacy, the pairs it has that the Fairness row does
 *    not, and the Fairness row's pairs (the card's "Changes N of M
 *    assignments"); null on the Fairness row, on any other name and on legacy
 *    rows.
 */
export function withReference<T extends ScenarioLike>(
  rows: T[],
): (T & {
  legacy: boolean;
  notOffered: boolean;
  changedAssignments: number | null;
  fairnessAssignments: number | null;
})[] {
  const fairBySchedule = new Map<string, T>();
  const hasBalanced = new Set<string>();
  for (const r of rows) {
    if (r.name === LEGACY_BALANCED_NAME) hasBalanced.add(r.scheduleId);
    else if (r.name === SCENARIO_NAMES.fair)
      fairBySchedule.set(r.scheduleId, r);
  }

  return rows.map((r) => {
    const fair = fairBySchedule.get(r.scheduleId);
    const legacy =
      hasBalanced.has(r.scheduleId) || !fair || !fair.fairnessFigures;
    const notOffered = r.name === SCENARIO_NAMES.cost && r.offered === false;
    if (legacy || r.name !== SCENARIO_NAMES.cost)
      return {
        ...r,
        legacy,
        notOffered,
        changedAssignments: null,
        fairnessAssignments: null,
      };
    const pairs = comparePairs(
      fair.assignmentSnapshot ?? [],
      r.assignmentSnapshot ?? [],
    );
    return {
      ...r,
      legacy,
      notOffered,
      changedAssignments: pairs.changed,
      fairnessAssignments: pairs.total,
    };
  });
}

/** What a variant's cost is compared on: its total and its uncosted hours. */
export interface CostLike {
  total: number;
  uncosted: { hours: number };
}

/**
 * The Cost row's total minus the Fairness row's, in dollars rounded to cents,
 * for an offered Cost row. Null when it is not offered, the Fairness row is
 * missing, or either side has uncosted hours (the two totals do not cover the
 * same hours, so they cannot be compared).
 */
export function costDifferenceFromFairness(
  offered: boolean,
  own: CostLike,
  fairness: CostLike | null,
): number | null {
  if (!offered || !fairness) return null;
  if (own.uncosted.hours > 0 || fairness.uncosted.hours > 0) return null;
  return (cents(own.total) - cents(fairness.total)) / 100;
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
 * The description a card shows. For a Cost row that is not offered the final
 * coverage sentence is replaced by SAME_AS_FAIRNESS_SENTENCE (the runner stores
 * a description that already ends with it); otherwise the stored description
 * is shown as it is. With a `reason` (the stored verdict) the final sentence is
 * the reason's own, `notOfferedSentence(reason)`, after the same lead.
 */
export function variantDescription(
  description: string | null,
  notOffered: boolean,
  reason?: NotOfferedReason | null,
): string | null {
  if (!notOffered) return description;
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

/** The line an offered Cost card shows under its description. */
export function changesSentence(changed: number, total: number): string {
  return `Changes ${changed} of ${total} assignments compared with Fairness Optimized.`;
}

/** The places applying an option left open for approved leave; null when none. */
export function leftOpenForLeaveSentence(places: number): string | null {
  if (!(places > 0)) return null;
  return `${places} ${places === 1 ? "shift was" : "shifts were"} left open: leave was approved after this option was made.`;
}

/**
 * What the Schedule Variants page says after applying a variant whose schedule
 * now has compliance issues (other units may have changed since the variant was
 * generated) or open staffing gaps, which are not compliance issues here, as they
 * are not on the schedule page (`publishGate`). Null when there are none. `null` issues means the check itself
 * failed after the variant was applied.
 */
export function appliedIssuesSentence(
  issues: number | null,
  gaps = 0,
): string | null {
  if (issues === null)
    return "Applied. The schedule could not be re-checked: open it and press Re-evaluate.";
  const has = [
    ...(issues > 0 ? [countOf(issues, "compliance issue")] : []),
    ...(gaps > 0 ? [countOf(gaps, "open gap")] : []),
  ];
  if (has.length === 0) return null;
  return `Applied. This schedule now has ${listOf(has)}: open it to review.`;
}
