import { describe, it, expect } from "vitest";
import {
  APPLY_REASON_MIN_CHARS,
  COST_MIN_SAVING_DOLLARS,
  SAME_AS_FAIRNESS_SENTENCE,
  applyReasonRefusal,
  SCORE_EPSILON,
  appliedIssuesSentence,
  changesSentence,
  comparePairs,
  costNotOfferedReason,
  compareCoverage,
  costRefusal,
  coverageSentence,
  cutBelowContract,
  coversAsWellAs,
  decideCost,
  eligiblePool,
  isBetterScore,
  isCheaperByScore,
  isKinder,
  notOfferedReason,
  notOfferedSentence,
  pickCheapest,
  pickFairest,
  poolHasDollars,
  refusedCostPick,
  variantDescription,
  withoutCoverageSentence,
  withReference,
  type BuildSource,
  RUNS_NOT_COUNTED,
  runsLeftOut,
  type CandidateMeasure,
  type NotOfferedReason,
  type PoolCandidate,
} from "@/lib/scenarios/variants";
import {
  compareFairness,
  decidingStep,
  type FairnessFigures,
} from "@/lib/scenarios/fairness-order";
import { belowContractOf } from "@/lib/engine/scheduler/contract";

/** Dollars as whole cents. */
const cents = (dollars: number): number => Math.round(dollars * 100);

const balanced: CandidateMeasure = {
  placesFilled: 100,
  overtime: 2,
  staffOvertime: 2,
  chargeOvertime: 0,
  agency: 0,
  chargeCovered: 20,
  supervisorCovered: 10,
  weekendScore: 0.2,
  preferenceScore: 0.03,
  preferenceMisses: 75,
  dollars: 100_000,
};
// A candidate equal to Balanced on every measure unless a test says otherwise.
const cand = (over: Partial<CandidateMeasure>, tag = "c") => ({
  ...balanced,
  ...over,
  tag,
});

/**
 * The figures of the order from numbers, in the order's own order. Six
 * numbers give the six figures of a row stored before 1.24.0 (no run
 * figures). Eight give all eight steps: staff overtime, the most on one
 * nurse, the most unmet on one nurse, unmet in total, the longest run of
 * weekends over the maximum (2), how many nurses are over it, the most
 * weekend shifts on one nurse, weekend shifts in total. A worst-off figure
 * above 0 names one nurse, "n1"; the nurses over the maximum are n1, n2, ...
 */
const figs = (f: number[] = [2, 1, 3, 75, 4, 40]): FairnessFigures => {
  const worst = (count: number) => ({
    count,
    staffIds: count > 0 ? ["n1"] : [],
  });
  const [ot, mostOt, mostUnmet, unmet] = f;
  const base = {
    staffOvertime: ot,
    mostOvertime: worst(mostOt),
    mostUnmetPreferences: worst(mostUnmet),
    unmetPreferences: unmet,
  };
  if (f.length === 6)
    return {
      ...base,
      mostWeekendShifts: worst(f[4]),
      regularWeekendShifts: f[5],
    };
  const [, , , , longestOver, staffOver, mostWeekend, weekend] = f;
  return {
    ...base,
    weekendRuns: {
      max: 2,
      longest: worst(longestOver > 0 ? 2 + longestOver : 2),
      over: Array.from({ length: staffOver }, (_, i) => `n${i + 1}`),
    },
    mostWeekendShifts: worst(mostWeekend),
    regularWeekendShifts: weekend,
  };
};

type Tagged = PoolCandidate & { tag: string };

/**
 * A pool member: Balanced's measure, the figures `f` (default the same six
 * for everybody), its own pairs (`pairsKey` is the tag unless given), cost
 * score 0.5, a non-baseline source unless given.
 */
const member = (
  tag: string,
  over: Partial<PoolCandidate> & { f?: number[] } = {},
): Tagged => {
  const { f, ...rest } = over;
  return {
    ...balanced,
    source: "fairness own run" as BuildSource,
    figures: figs(f),
    costScore: 0.5,
    pairsKey: tag,
    shortByRole: { rn: 0, lvn: 0, cna: 0, anyRole: 0 },
    chargeMissing: 0,
    supervisorMissing: 0,
    belowContract: {},
    contractHours: {},
    ...rest,
    tag,
  };
};
const baselineMember = (over: Partial<PoolCandidate> & { f?: number[] } = {}) =>
  member("b", { source: "baseline", ...over });

describe("covering as well as the baseline", () => {
  it("fills no fewer places and covers no fewer charge and supervisor shifts", () => {
    expect(coversAsWellAs(cand({}), balanced)).toBe(true);
    expect(coversAsWellAs(cand({ placesFilled: 99 }), balanced)).toBe(false);
    expect(coversAsWellAs(cand({ chargeCovered: 19 }), balanced)).toBe(false);
    expect(coversAsWellAs(cand({ supervisorCovered: 9 }), balanced)).toBe(
      false,
    );
    expect(
      coversAsWellAs(
        cand({ placesFilled: 101, chargeCovered: 21, supervisorCovered: 11 }),
        balanced,
      ),
    ).toBe(true);
  });

  it("says nothing about overtime or agency", () => {
    expect(coversAsWellAs(cand({ overtime: 9, agency: 4 }), balanced)).toBe(
      true,
    );
  });
});

describe("eligiblePool: only the builds with the fewest gaps in total (1.25.1, coverage before fairness)", () => {
  const cover = (
    placesShort: number,
    chargeMissing = 0,
    supervisorMissing = 0,
  ) => ({
    shortByRole: { rn: placesShort, lvn: 0, cna: 0, anyRole: 0 },
    chargeMissing,
    supervisorMissing,
  });

  it("compareCoverage: total gaps (places short, shifts without a charge nurse, shifts without a supervisor, added up), nothing else", () => {
    const a = member("a", cover(1, 3, 0));
    expect(compareCoverage(a, member("b", cover(1, 3, 0)))).toBe(0);
    // Equal totals with a different mix are equal.
    expect(compareCoverage(a, member("b", cover(4, 0, 0)))).toBe(0);
    expect(compareCoverage(a, member("b", cover(0, 2, 2)))).toBe(0);
    expect(compareCoverage(a, member("b", cover(2, 0, 0)))).toBeGreaterThan(0);
    expect(compareCoverage(a, member("b", cover(1, 4, 0)))).toBeLessThan(0);
    expect(compareCoverage(a, member("b", cover(1, 3, 1)))).toBeLessThan(0);
    expect(compareCoverage(a, member("b", cover(0, 9, 9)))).toBeLessThan(0);
    // The total over the kinds of place: one RN short equals one CNA short.
    expect(
      compareCoverage(
        member("rn", { shortByRole: { rn: 1, lvn: 0, cna: 0, anyRole: 0 } }),
        member("cna", { shortByRole: { rn: 0, lvn: 0, cna: 1, anyRole: 0 } }),
      ),
    ).toBe(0);
  });

  it("the short roster's shape: 104 places and 17 charge shifts (19 gaps) beats 105 and 15 (20 gaps)", () => {
    // 112 places and 28 charge shifts needed.
    const base = baselineMember(cover(8, 11));
    const own = member("fairness own run", {
      ...cover(7, 13),
      f: [0, 0, 0, 0, 0, 0, 0, 0],
    });
    expect(eligiblePool([base, own]).map((m) => m.tag)).toEqual(["b"]);
  });

  it("equal total gaps with a different mix: both stay in the pool, and the fairness order decides", () => {
    const base = baselineMember({
      ...cover(8, 11),
      f: [1, 1, 0, 0, 0, 0, 0, 0],
    });
    const own = member("fairness own run", {
      ...cover(9, 10),
      f: [0, 0, 0, 0, 0, 0, 0, 0],
    });
    const pool = eligiblePool([base, own]);
    expect(pool.map((m) => m.tag)).toEqual(["b", "fairness own run"]);
    expect(pickFairest(pool).tag).toBe("fairness own run");
  });

  it("all builds equal on coverage: the pool is every build, one per pairsKey, in the order given", () => {
    const b = baselineMember({ pairsKey: "kb" });
    const x = member("x", { pairsKey: "k1" });
    const y = member("y", { pairsKey: "k1" });
    const z = member("z", { pairsKey: "kb" });
    const w = member("w", { pairsKey: "k2", overtime: 9, agency: 4 });
    expect(eligiblePool([b, x, y, z, w]).map((m) => m.tag)).toEqual([
      "b",
      "x",
      "w",
    ]);
  });

  it("a build that covers more than the baseline: the baseline drops out, and Fairness and Cost are both picked among the best-covered", () => {
    const b = baselineMember({
      dollars: 100_000,
      ...cover(1),
      f: [0, 0, 0, 0, 0, 0, 0, 0],
    });
    const better = member("better", {
      dollars: 101_000,
      ...cover(0),
      f: [1, 1, 0, 0, 0, 0, 0, 0],
    });
    const betterCheap = member("better cheap", {
      dollars: 99_000,
      ...cover(0),
      f: [2, 2, 0, 0, 0, 0, 0, 0],
    });
    const worseCharge = member("worse charge", {
      dollars: 90_000,
      ...cover(1, 1),
    });
    const pool = eligiblePool([b, better, betterCheap, worseCharge]);
    expect(pool.map((m) => m.tag)).toEqual(["better", "better cheap"]);
    const fair = pickFairest(pool);
    expect(fair.tag).toBe("better");
    expect(pickCheapest(pool, fair)?.tag).toBe("better cheap");
  });

  it("the B3 seed 2 ICU shape (da58960): the fairer build that covers less is not in the pool", () => {
    // Fairness derived: 4 places short, 4 shifts without a charge nurse; the
    // Fairness own run: 0 and 2. The derived build was fairer and was picked.
    const base = baselineMember({
      ...cover(4, 4),
      f: [0, 0, 2, 9, 0, 0, 3, 40],
    });
    const derived = member("fairness derived", {
      ...cover(4, 4),
      f: [0, 0, 1, 5, 0, 0, 3, 40],
    });
    const own = member("fairness own run", {
      ...cover(0, 2),
      f: [0, 0, 2, 8, 0, 0, 3, 40],
    });
    const pool = eligiblePool([base, own, derived]);
    expect(pool.map((m) => m.tag)).toEqual(["fairness own run"]);
    expect(pickFairest(pool).tag).toBe("fairness own run");
    // Under the rule before: the derived build, fairer, won.
    expect(pickFairest([base, own, derived]).tag).toBe("fairness derived");
  });

  it("is never empty when builds are given, and keeps nothing worse than its best", () => {
    const rand = seeded(7);
    for (let n = 0; n < 200; n++) {
      const builds = Array.from({ length: 5 }, (_, i) =>
        member(
          `m${i}`,
          cover(
            Math.floor(rand() * 3),
            Math.floor(rand() * 3),
            Math.floor(rand() * 2),
          ),
        ),
      );
      const pool = eligiblePool(builds);
      expect(pool.length).toBeGreaterThan(0);
      for (const m of builds)
        expect(compareCoverage(pool[0], m)).toBeLessThanOrEqual(0);
      for (const m of pool) expect(compareCoverage(m, pool[0])).toBe(0);
    }
  });
});

describe("poolHasDollars", () => {
  it("is true only when every member carries dollars", () => {
    expect(poolHasDollars([member("a"), member("b")])).toBe(true);
    expect(poolHasDollars([member("a"), member("b", { dollars: null })])).toBe(
      false,
    );
    const noDollars: Partial<Tagged> = { ...member("c") };
    delete noDollars.dollars;
    expect(poolHasDollars([member("a"), noDollars as Tagged])).toBe(false);
  });
});

describe("pickFairest", () => {
  it("picks the build with no staff overtime even when it costs $6,000 more and misses more preferences", () => {
    // The Stress B shape: the baseline has 17 staff overtime shifts (7 on one
    // nurse) at $280,708; the Fairness own run has none at $286,890, with 147
    // unmet preferences where the baseline has 109.
    const b = baselineMember({
      staffOvertime: 17,
      overtime: 17,
      preferenceMisses: 109,
      dollars: 280_708,
      f: [17, 7, 20, 109, 10, 150],
    });
    const own = member("fairness own run", {
      staffOvertime: 0,
      overtime: 0,
      agency: 20,
      preferenceMisses: 147,
      dollars: 286_890,
      f: [0, 0, 26, 147, 11, 129],
    });
    expect(pickFairest([b, own]).tag).toBe("fairness own run");
    expect(pickFairest([own, b]).tag).toBe("fairness own run");
  });

  it("picks the cheaper of two builds equal on all six steps", () => {
    const b = baselineMember({ f: [3, 1, 3, 75, 4, 40] });
    const dear = member("dear", { dollars: 101_000, f: [2, 1, 3, 75, 4, 40] });
    const cheap = member("cheap", {
      dollars: 100_500,
      f: [2, 1, 3, 75, 4, 40],
    });
    expect(pickFairest([b, dear, cheap]).tag).toBe("cheap");
    expect(pickFairest([b, cheap, dear]).tag).toBe("cheap");
    // A cent decides; float noise does not.
    const cent = member("cent", {
      dollars: 100_499.99,
      f: [2, 1, 3, 75, 4, 40],
    });
    expect(pickFairest([b, cheap, cent]).tag).toBe("cent");
    const noise = member("noise", {
      dollars: 100_500 - 1e-9,
      f: [2, 1, 3, 75, 4, 40],
    });
    expect(pickFairest([b, cheap, noise]).tag).toBe("cheap");
  });

  it("picks the baseline when a build equals it on all six steps and on dollars", () => {
    const b = baselineMember();
    const x = member("x");
    expect(pickFairest([b, x]).tag).toBe("b");
    expect(pickFairest([x, b]).tag).toBe("b");
    // Equal on all six and on dollars, neither the baseline: pool order.
    const y = member("y");
    expect(pickFairest([x, y]).tag).toBe("x");
    expect(pickFairest([y, x]).tag).toBe("y");
  });

  it("skips the dollar tie step when a pool member has no dollars", () => {
    const b = baselineMember({ f: [3, 1, 3, 75, 4, 40] });
    const a = member("a", { dollars: 1_000 });
    const c = member("c", { dollars: 900 });
    // With dollars for all, the cheaper of the two equal ones.
    expect(pickFairest([b, a, c]).tag).toBe("c");
    // One member without dollars: the tie goes to pool order, not dollars.
    const unpriced = member("unpriced", {
      dollars: null,
      f: [5, 1, 3, 75, 4, 40],
    });
    expect(pickFairest([b, a, c, unpriced]).tag).toBe("a");
    // ...and to the baseline when it is among the tied.
    const bTied = baselineMember({ dollars: 5_000 });
    expect(pickFairest([a, c, bTied, unpriced]).tag).toBe("b");
  });

  it("is the pool's only member for a pool of one", () => {
    const b = baselineMember();
    expect(pickFairest([b])).toBe(b);
  });
});

describe("pickCheapest", () => {
  it("offers the cheapest build when it is $50.00 cheaper, and not at $49.99", () => {
    expect(COST_MIN_SAVING_DOLLARS).toBe(50);
    const fairest = baselineMember({ dollars: 100_000, f: [0, 0, 0, 0, 0, 0] });
    const at50 = member("at50", { dollars: 99_950 });
    expect(pickCheapest([fairest, at50], fairest)?.tag).toBe("at50");
    const at4999 = member("at4999", { dollars: 99_950.01 });
    expect(pickCheapest([fairest, at4999], fairest)).toBeNull();
    // Whole cents: float noise is not a difference.
    const noise = member("noise", { dollars: 100_000 - 50 + 1e-9 });
    expect(pickCheapest([fairest, noise], fairest)?.tag).toBe("noise");
    const small = baselineMember({ dollars: 50.3, f: [0, 0, 0, 0, 0, 0] });
    const tiny = member("tiny", { dollars: 0.1 + 0.2 });
    expect(pickCheapest([small, tiny], small)?.tag).toBe("tiny");
  });

  it("offers a cheaper build with more overtime or agency; dollars alone decide", () => {
    const fairest = baselineMember({ dollars: 100_000, f: [0, 0, 0, 0, 0, 0] });
    const moreOvertime = member("ot", {
      dollars: 99_000,
      overtime: 5,
      staffOvertime: 5,
      agency: 3,
      costScore: 0.9,
    });
    expect(pickCheapest([fairest, moreOvertime], fairest)?.tag).toBe("ot");
  });

  it("returns null when the cheapest build is the Fairness pick", () => {
    const fairest = baselineMember({ dollars: 90_000, f: [0, 0, 0, 0, 0, 0] });
    const dearer = member("dearer", { dollars: 100_000 });
    expect(pickCheapest([fairest, dearer], fairest)).toBeNull();
    // Also when the Fairness pick is not first in the pool.
    expect(pickCheapest([dearer, fairest], fairest)).toBeNull();
  });

  it("of two equally cheap builds takes the fairer", () => {
    const fairest = baselineMember({ dollars: 100_000, f: [0, 0, 0, 0, 0, 0] });
    const lessFair = member("less fair", {
      dollars: 90_000,
      f: [3, 1, 3, 75, 4, 40],
    });
    const fairer = member("fairer", {
      dollars: 90_000,
      f: [2, 1, 3, 75, 4, 40],
    });
    expect(pickCheapest([fairest, lessFair, fairer], fairest)?.tag).toBe(
      "fairer",
    );
    expect(pickCheapest([fairest, fairer, lessFair], fairest)?.tag).toBe(
      "fairer",
    );
    // Lower dollars come before fairness.
    const cheapest = member("cheapest", {
      dollars: 89_999.99,
      f: [9, 9, 9, 99, 9, 99],
    });
    expect(
      pickCheapest([fairest, fairer, lessFair, cheapest], fairest)?.tag,
    ).toBe("cheapest");
  });

  it("without dollars for all, takes the lowest cost score among builds passing isCheaperByScore", () => {
    const fairest = baselineMember({
      dollars: null,
      costScore: 0.5,
      f: [0, 0, 0, 0, 0, 0],
    });
    // Lowest cost score, but more agency than the Fairness pick: refused.
    const moreAgency = member("more agency", { costScore: 0.3, agency: 1 });
    const passes = member("passes", { costScore: 0.4, dollars: 99_000 });
    const passesLess = member("passes less", {
      costScore: 0.45,
      dollars: 1,
    });
    // Cheapest in dollars, but no better cost score: refused (dollars unused).
    const lowDollars = member("low dollars", { costScore: 0.5, dollars: 0 });
    const pool = [fairest, moreAgency, passesLess, passes, lowDollars];
    expect(poolHasDollars(pool)).toBe(false);
    expect(pickCheapest(pool, fairest)?.tag).toBe("passes");
    // Equal cost scores: the fairer.
    const tieFairer = member("tie fairer", {
      costScore: 0.4,
      f: [1, 1, 3, 75, 4, 40],
    });
    expect(pickCheapest([...pool, tieFairer], fairest)?.tag).toBe("tie fairer");
    // None passes: null.
    expect(pickCheapest([fairest, moreAgency, lowDollars], fairest)).toBeNull();
  });

  it("returns null for a pool of one", () => {
    const only = baselineMember();
    expect(pickCheapest([only], only)).toBeNull();
    const unpriced = baselineMember({ dollars: null });
    expect(pickCheapest([unpriced], unpriced)).toBeNull();
  });
});

describe("Cost may not cut a nurse who is below contract (1.25.1, the founder's words)", () => {
  // Hours of each nurse below her period target, by id (`belowContractHours`).
  const at = (belowContract: Record<string, number>) =>
    member("m", { belowContract });

  it("refuses the Kevin Turner shape: 204 h in Fairness, 192 h in Cost, target 216, nobody newly below", () => {
    const fair = at({ kevin: 204 });
    const cost = at({ kevin: 192 });
    expect(cutBelowContract(cost, fair)).toEqual(["kevin"]);
    expect(costRefusal(cost, fair)).toBe("cost_below_contract");
  });

  it("allows a nurse at or above contract in both, and one below contract with more hours in Cost than in Fairness", () => {
    expect(cutBelowContract(at({}), at({}))).toEqual([]);
    expect(costRefusal(at({}), at({}))).toBeNull();
    expect(cutBelowContract(at({ n1: 192 }), at({ n1: 180 }))).toEqual([]);
    expect(costRefusal(at({ n1: 192 }), at({ n1: 180 }))).toBeNull();
    // At contract in Cost, below it in Fairness: Cost cuts nobody.
    expect(costRefusal(at({}), at({ n1: 180 }))).toBeNull();
    // Same hours below contract in both: not a cut.
    expect(costRefusal(at({ n1: 180 }), at({ n1: 180 }))).toBeNull();
  });

  it("refuses a nurse newly below contract (at it in Fairness), and names every nurse cut", () => {
    expect(cutBelowContract(at({ n1: 132 }), at({}))).toEqual(["n1"]);
    expect(
      cutBelowContract(
        at({ n2: 100, n1: 132, n3: 200 }),
        at({ n3: 190, n2: 100 }),
      ),
    ).toEqual(["n1"]);
    expect(cutBelowContract(at({ n2: 96, n1: 132 }), at({ n2: 100 }))).toEqual([
      "n1",
      "n2",
    ]);
  });
});

describe("the Cost pick covers no less than the Fairness pick and cuts nobody below contract (1.25.1)", () => {
  const short = (rn: number, lvn = 0, cna = 0, anyRole = 0) => ({
    shortByRole: { rn, lvn, cna, anyRole },
  });
  // The Fairness pick of the stress test's B3 seed 1 ICU: 1 shift short of an
  // RN, 3 without a charge nurse; the Cost build 4 and 4, $4,320 cheaper.
  const fairest = baselineMember({
    dollars: 67_819,
    f: [0, 0, 0, 0, 0, 0],
    ...short(1),
    chargeMissing: 3,
    belowContract: { n9: 100 },
  });

  it("refuses a build with more total gaps, and one that cuts a nurse below contract", () => {
    const same = member("same", {
      ...short(1),
      chargeMissing: 3,
      belowContract: { n9: 100 },
    });
    expect(costRefusal(same, fairest)).toBeNull();
    expect(costRefusal(fairest, fairest)).toBeNull();
    for (const worse of [
      member("rn", { ...short(2), chargeMissing: 3 }),
      member("lvn", { ...short(1, 1), chargeMissing: 3 }),
      member("cna", { ...short(1, 0, 1), chargeMissing: 3 }),
      member("any", { ...short(1, 0, 0, 1), chargeMissing: 3 }),
      member("charge", { ...short(1), chargeMissing: 4 }),
      member("supervisor", {
        ...short(1),
        chargeMissing: 3,
        supervisorMissing: 1,
      }),
    ])
      expect(costRefusal(worse, fairest), worse.tag).toBe("cost_less_coverage");
    // Total gaps decide, not the mix: one CNA short instead of one RN short
    // is as many gaps.
    expect(
      costRefusal(
        member("mix", { ...short(0, 0, 1), chargeMissing: 3 }),
        fairest,
      ),
    ).toBeNull();
    // Fewer places short does not pay for more shifts without a charge nurse
    // when the total is higher.
    expect(
      costRefusal(member("trade", { ...short(0), chargeMissing: 5 }), fairest),
    ).toBe("cost_less_coverage");
    // Below contract: a nurse who is not below it in Fairness (James Wilson,
    // S1 seed 2, 144 h to 132 h).
    expect(
      costRefusal(
        member("below", {
          ...short(1),
          chargeMissing: 3,
          belowContract: { n1: 132, n9: 100 },
        }),
        fairest,
      ),
    ).toBe("cost_below_contract");
    // A nurse below contract in both, with the same hours, is not cut.
    expect(
      costRefusal(
        member("both", {
          ...short(1),
          chargeMissing: 3,
          belowContract: { n9: 100 },
        }),
        fairest,
      ),
    ).toBeNull();
    // Coverage is judged first.
    expect(
      costRefusal(
        member("both kinds", {
          ...short(2),
          chargeMissing: 3,
          belowContract: { n1: 132 },
        }),
        fairest,
      ),
    ).toBe("cost_less_coverage");
  });

  it("refuses a build worse on any one measure even with the same total gaps: places short, shifts without a charge nurse, shifts without a supervisor", () => {
    // Fairness pick: 1 place short, 3 shifts without a charge nurse, 0
    // without a supervisor (4 gaps).
    for (const worse of [
      // One fewer place short, one more shift without a charge nurse.
      member("charge for a place", { ...short(0), chargeMissing: 4 }),
      // One more place short, one fewer shift without a charge nurse.
      member("place for a charge", { ...short(2), chargeMissing: 2 }),
      // A place traded for a shift without a supervisor.
      member("supervisor for a place", {
        ...short(0),
        chargeMissing: 3,
        supervisorMissing: 1,
      }),
    ]) {
      expect(compareCoverage(worse, fairest), worse.tag).toBe(0);
      expect(costRefusal(worse, fairest), worse.tag).toBe("cost_less_coverage");
    }
    // Equal on all three: allowed (places short are counted in total, so one
    // CNA short instead of one RN short is equal).
    expect(
      costRefusal(member("equal", { ...short(1), chargeMissing: 3 }), fairest),
    ).toBeNull();
    expect(
      costRefusal(
        member("equal, other kind", { ...short(0, 0, 1), chargeMissing: 3 }),
        fairest,
      ),
    ).toBeNull();
    // Better on one and equal on the others: allowed.
    expect(
      costRefusal(
        member("fewer short", { ...short(0), chargeMissing: 3 }),
        fairest,
      ),
    ).toBeNull();
    expect(
      costRefusal(
        member("fewer charge", { ...short(1), chargeMissing: 2 }),
        fairest,
      ),
    ).toBeNull();
  });

  it("inside a pool of equal totals: the cheaper build with one more shift without a charge nurse is refused, and Cost is not offered with that reason", () => {
    const fair = baselineMember({
      dollars: 70_000,
      f: [0, 0, 0, 0, 0, 0],
      ...short(1),
      chargeMissing: 3,
    });
    const cost = member("cost", {
      dollars: 66_000,
      ...short(0),
      chargeMissing: 4,
    });
    const pool = eligiblePool([fair, cost]);
    expect(pool.map((m) => m.tag)).toEqual(["b", "cost"]);
    expect(pickFairest(pool).tag).toBe("b");
    expect(pickCheapest(pool, fair)).toBeNull();
    expect(costNotOfferedReason(pool, fair)).toBe("cost_less_coverage");
  });

  it("is not offered when the only cheaper build covers less (B3 seed 1 ICU), with that reason", () => {
    const cost = member("cost", {
      dollars: 63_499,
      ...short(4),
      chargeMissing: 4,
      belowContract: { n9: 100 },
    });
    const pool = [fairest, cost];
    expect(pickCheapest(pool, fairest)).toBeNull();
    expect(refusedCostPick(pool, fairest)).toBe(cost);
    expect(costNotOfferedReason(pool, fairest)).toBe("cost_less_coverage");
    expect(notOfferedSentence("cost_less_coverage")).toBe(
      "A cheaper schedule was found, but it covers less than Fairness Optimized: more places unfilled, or more shifts without a charge nurse or supervisor.",
    );
  });

  it("is not offered when the only cheaper build puts a nurse below contract (S1 seed 2 Med-Surg, $162 cheaper), with that reason", () => {
    const fair = baselineMember({ dollars: 91_440, f: [0, 0, 0, 0, 0, 0] });
    const cost = member("cost", {
      dollars: 91_278,
      belowContract: { james: 132, curtis: 132 },
    });
    const pool = [fair, cost];
    expect(pickCheapest(pool, fair)).toBeNull();
    expect(costNotOfferedReason(pool, fair)).toBe("cost_below_contract");
    expect(notOfferedSentence("cost_below_contract")).toBe(
      "A cheaper schedule was found, but it leaves a nurse below contract hours, with fewer hours than Fairness Optimized gives.",
    );
  });

  it("offers the cheapest build that passes, skipping a cheaper one that is refused", () => {
    const refused = member("refused", {
      dollars: 60_000,
      ...short(4),
      chargeMissing: 3,
      belowContract: { n9: 100 },
    });
    const passes = member("passes", {
      dollars: 67_000,
      ...short(1),
      chargeMissing: 3,
      belowContract: { n9: 100 },
    });
    const pool = [fairest, refused, passes];
    expect(pickCheapest(pool, fairest)?.tag).toBe("passes");
    // Less than $50 cheaper once the refused one is set aside: not offered,
    // and the reason is the refused build's.
    const small = member("small", {
      dollars: 67_780,
      ...short(1),
      chargeMissing: 3,
      belowContract: { n9: 100 },
    });
    expect(pickCheapest([fairest, refused, small], fairest)).toBeNull();
    expect(costNotOfferedReason([fairest, refused, small], fairest)).toBe(
      "cost_less_coverage",
    );
  });

  it("without dollars, the same refusals apply", () => {
    const fair = baselineMember({
      dollars: null,
      costScore: 0.5,
      f: [0, 0, 0, 0, 0, 0],
    });
    const cheaper = member("cheaper", {
      costScore: 0.3,
      belowContract: { n1: 132 },
    });
    expect(pickCheapest([fair, cheaper], fair)).toBeNull();
    expect(costNotOfferedReason([fair, cheaper], fair)).toBe(
      "cost_below_contract",
    );
    const ok = member("ok", { costScore: 0.4 });
    expect(pickCheapest([fair, cheaper, ok], fair)?.tag).toBe("ok");
  });

  it("keeps the old reasons when nothing was refused", () => {
    const fair = baselineMember({
      dollars: 100_000,
      overtime: 0,
      agency: 0,
      f: [0, 0, 0, 0, 0, 0],
    });
    expect(costNotOfferedReason([fair], fair)).toBe("cost_no_premium");
    expect(refusedCostPick([fair], fair)).toBeNull();
  });

  it("over 500 random pools, an offered Cost pick covers no less than the Fairness pick and puts nobody below contract who is not below it there", () => {
    const rand = seeded(20261213);
    const int = (n: number) => Math.floor(rand() * n);
    let offered = 0;
    let refusedSome = 0;
    for (let n = 0; n < 500; n++) {
      const pool = randomPool(rand, n % 3 !== 0).map((m) => ({
        ...m,
        shortByRole: { rn: int(2), lvn: int(2), cna: 0, anyRole: 0 },
        chargeMissing: int(2),
        supervisorMissing: int(2),
        belowContract: Object.fromEntries(
          ["n1", "n2", "n3"]
            .filter(() => rand() < 0.3)
            .map((id) => [id, 120 + 12 * int(3)]),
        ),
      }));
      const fair = pickFairest(pool);
      const cost = pickCheapest(pool, fair);
      if (refusedCostPick(pool, fair)) refusedSome++;
      if (!cost) continue;
      offered++;
      expect(costRefusal(cost, fair)).toBeNull();
      const places = (m: typeof cost) =>
        m.shortByRole.rn +
        m.shortByRole.lvn +
        m.shortByRole.cna +
        m.shortByRole.anyRole;
      expect(places(cost)).toBeLessThanOrEqual(places(fair));
      expect(cost.chargeMissing).toBeLessThanOrEqual(fair.chargeMissing);
      expect(cost.supervisorMissing).toBeLessThanOrEqual(
        fair.supervisorMissing,
      );
      expect(compareFairness(fair.figures, cost.figures)).toBeLessThan(0);
    }
    expect(offered).toBeGreaterThan(10);
    expect(refusedSome).toBeGreaterThan(50);
  });
});

describe("decideCost (1.28.0, option B): a cheaper schedule that cuts a nurse below contract is offered with her named", () => {
  const short = (rn: number) => ({
    shortByRole: { rn, lvn: 0, cna: 0, anyRole: 0 },
  });
  /**
   * Hours of each nurse with a contract, by id: [hours, target]. The members'
   * `belowContract` is derived from it, the way the runner measures both.
   */
  const hours = (h: Record<string, [number, number]>) => {
    const contractHours = Object.fromEntries(
      Object.entries(h).map(([id, [hrs, target]]) => [
        id,
        { hours: hrs, target },
      ]),
    );
    return { contractHours, belowContract: belowContractOf(contractHours) };
  };
  // The founder's Med-Surg roster (2026-12-20, 8 weeks, 3 on leave): Fairness
  // $186,828; the Cost own run $185,086 takes one shift from Yolanda Long
  // (252 h to 240 h, contract 288). Everyone is below contract in both.
  const fair = baselineMember({
    dollars: 186_828,
    f: [0, 0, 0, 0, 0, 0],
    ...hours({ yolanda: [252, 288], n2: [276, 288], n3: [240, 288] }),
  });
  const cutting = member("cutting", {
    dollars: 185_086,
    ...hours({ yolanda: [240, 288], n2: [276, 288], n3: [252, 288] }),
  });
  const clean = member("clean", {
    dollars: 186_000,
    ...hours({ yolanda: [252, 288], n2: [276, 288], n3: [252, 288] }),
  });

  it("(a) a clean cheaper build and a cheaper cutting build: the clean one, no cuts (today's result)", () => {
    for (const pool of [
      [fair, cutting, clean],
      [fair, clean, cutting],
    ]) {
      const d = decideCost(pool, fair);
      expect(d.pick?.tag).toBe("clean");
      expect(d.pick).toBe(pickCheapest(pool, fair));
      expect(d.cuts).toEqual([]);
      expect(d.reason).toBeNull();
      expect(d.refused).toBeNull();
    }
  });

  it("(b) only a cutting build is cheaper: it is offered, with the cuts exact", () => {
    const d = decideCost([fair, cutting], fair);
    expect(pickCheapest([fair, cutting], fair)).toBeNull();
    expect(d.pick?.tag).toBe("cutting");
    expect(d.cuts).toEqual([
      {
        staffId: "yolanda",
        targetHours: 288,
        fairnessHours: 252,
        costHours: 240,
      },
    ]);
    expect(d.reason).toBeNull();
    expect(d.refused).toBeNull();
    expect(compareFairness(fair.figures, d.pick!.figures)).toBeLessThan(0);
  });

  it("(b) records a nurse's real Fairness hours when she is at or above contract there", () => {
    const f = baselineMember({
      dollars: 100_000,
      f: [0, 0, 0, 0, 0, 0],
      ...hours({ james: [156, 144], curtis: [144, 144], kim: [100, 144] }),
    });
    const c = member("c", {
      dollars: 99_000,
      ...hours({ james: [132, 144], curtis: [132, 144], kim: [112, 144] }),
    });
    expect(decideCost([f, c], f).cuts).toEqual([
      {
        staffId: "curtis",
        targetHours: 144,
        fairnessHours: 144,
        costHours: 132,
      },
      {
        staffId: "james",
        targetHours: 144,
        fairnessHours: 156,
        costHours: 132,
      },
    ]);
  });

  it("(b) of two cutting builds, the cheaper; of two equally cheap, the fairer", () => {
    const cheaper = member("cheaper", {
      dollars: 180_000,
      f: [5, 5, 5, 99, 9, 99],
      ...hours({ yolanda: [228, 288], n2: [276, 288], n3: [240, 288] }),
    });
    expect(decideCost([fair, cutting, cheaper], fair).pick?.tag).toBe(
      "cheaper",
    );
    const tieFairer = member("tie fairer", {
      dollars: 185_086,
      f: [0, 0, 0, 0, 0, 1],
      ...hours({ yolanda: [240, 288], n2: [276, 288], n3: [240, 288] }),
    });
    expect(decideCost([fair, cutting, tieFairer], fair).pick?.tag).toBe(
      "tie fairer",
    );
  });

  it("(c) the cutting build also covers less: not offered, cost_less_coverage, the build refused", () => {
    const worse = { ...cutting, ...short(1), tag: "worse" };
    const d = decideCost([fair, worse], fair);
    expect(d.pick).toBeNull();
    expect(d.cuts).toEqual([]);
    expect(d.reason).toBe("cost_less_coverage");
    expect(d.refused).toBe(worse);
    // A cheaper build that covers less is skipped for a cutting one that
    // covers as well.
    const cheapWorse = member("cheap worse", { dollars: 150_000, ...short(1) });
    const d2 = decideCost([fair, cheapWorse, cutting], fair);
    expect(d2.pick?.tag).toBe("cutting");
    expect(d2.refused).toBeNull();
  });

  it("(d) the cutting build is less than $50 cheaper: not offered, the reason from the Fairness pick", () => {
    const small = member("small", {
      dollars: 186_778.01,
      ...hours({ yolanda: [240, 288], n2: [276, 288], n3: [252, 288] }),
    });
    const d = decideCost([fair, small], fair);
    expect(d.pick).toBeNull();
    expect(d.reason).toBe(notOfferedReason(fair));
    expect(d.reason).toBe("cost_none_cheaper");
    expect(d.refused).toBeNull();
    // $50.00 exactly is offered.
    const at50 = { ...small, dollars: 186_778, tag: "at50" };
    expect(decideCost([fair, at50], fair).pick?.tag).toBe("at50");
  });

  it("(e) without dollars for every build: the same cases by the cost score", () => {
    const noDollars = <T extends Tagged>(m: T, costScore: number): T => ({
      ...m,
      dollars: null,
      costScore,
    });
    const f = noDollars(fair, 0.5);
    const cut = noDollars(cutting, 0.3);
    const cl = noDollars(clean, 0.4);
    // (a) the clean one.
    const a = decideCost([f, cut, cl], f);
    expect(a.pick?.tag).toBe("clean");
    expect(a.cuts).toEqual([]);
    // (b) only the cutting one: offered with its cuts.
    const b = decideCost([f, cut], f);
    expect(b.pick?.tag).toBe("cutting");
    expect(b.cuts.map((c) => c.staffId)).toEqual(["yolanda"]);
    // (c) covering less: not offered.
    const c = decideCost([f, { ...cut, ...short(1) }], f);
    expect(c.pick).toBeNull();
    expect(c.reason).toBe("cost_less_coverage");
    // (d) not cheaper by the score rule (better by less than SCORE_EPSILON):
    // not offered.
    const d = decideCost([f, noDollars(cutting, 0.497)], f);
    expect(d.pick).toBeNull();
    expect(d.reason).toBe(notOfferedReason(f));
    // A cutting build as fair as the Fairness pick on every step is never
    // offered without dollars.
    const asFair = decideCost([f, { ...cut, figures: f.figures }], f);
    expect(asFair.pick).toBeNull();
  });

  it("(f) over 500 random pools: the pick is the clean one whenever there is one, strictly behind Fairness, covers no less, and its cuts are cutBelowContract's", () => {
    const rand = seeded(20261220);
    const int = (n: number) => Math.floor(rand() * n);
    let withCuts = 0;
    let clean = 0;
    for (let n = 0; n < 500; n++) {
      const pool = randomPool(rand, n % 3 !== 0).map((m) => {
        const contractHours = Object.fromEntries(
          ["n1", "n2", "n3"].map((id) => [
            id,
            { hours: 120 + 12 * int(3), target: 144 },
          ]),
        );
        return {
          ...m,
          shortByRole: { rn: int(2), lvn: 0, cna: 0, anyRole: 0 },
          chargeMissing: int(2),
          supervisorMissing: 0,
          contractHours,
          belowContract: belowContractOf(contractHours),
        };
      });
      const fair = pickFairest(pool);
      const d = decideCost(pool, fair);
      const today = pickCheapest(pool, fair);
      if (today) {
        clean++;
        expect(d.pick).toBe(today);
        expect(d.cuts).toEqual([]);
        continue;
      }
      if (!d.pick) {
        expect(d.reason).toBe(costNotOfferedReason(pool, fair));
        expect(d.reason).not.toBe("cost_below_contract");
        continue;
      }
      withCuts++;
      expect(d.pick).not.toBe(fair);
      expect(compareFairness(fair.figures, d.pick.figures)).toBeLessThan(0);
      expect(costRefusal(d.pick, fair)).toBe("cost_below_contract");
      expect(d.cuts.map((c) => c.staffId)).toEqual(
        cutBelowContract(d.pick, fair),
      );
      for (const c of d.cuts) {
        expect(c.costHours).toBe(d.pick.contractHours[c.staffId].hours);
        expect(c.fairnessHours).toBe(fair.contractHours[c.staffId].hours);
        expect(c.targetHours).toBe(144);
        expect(c.costHours).toBeLessThan(c.fairnessHours);
      }
      if (poolHasDollars(pool))
        expect(cents(fair.dollars!) - cents(d.pick.dollars!)).toBeGreaterThan(
          COST_MIN_SAVING_DOLLARS * 100 - 1,
        );
    }
    expect(clean).toBeGreaterThan(10);
    expect(withCuts).toBeGreaterThan(10);
  });
});

describe("applying an option with contract cuts needs a reason (1.28.0)", () => {
  const cut = {
    staffId: "y",
    targetHours: 288,
    fairnessHours: 252,
    costHours: 240,
  };
  it("refuses a missing, blank or short reason only when the option has cuts", () => {
    expect(APPLY_REASON_MIN_CHARS).toBe(5);
    for (const reason of [undefined, null, 42, "", "   ", " abcd "])
      expect(applyReasonRefusal([cut], reason)).toMatch(
        /gives fewer hours to 1 nurse who is already under their contract hours\. Give a reason of at least 5 characters/,
      );
    expect(applyReasonRefusal([cut, cut], "")).toMatch(
      /gives fewer hours to 2 nurses who are already under their contract hours/,
    );
    // At contract in Fairness Optimized: this schedule takes the nurse below.
    expect(applyReasonRefusal([{ ...cut, fairnessHours: 288 }], "")).toMatch(
      /^This schedule takes 1 nurse below contract hours\. Give a reason/,
    );
    expect(applyReasonRefusal([cut], " abcde ")).toBeNull();
    expect(applyReasonRefusal([], undefined)).toBeNull();
    expect(applyReasonRefusal(undefined, undefined)).toBeNull();
  });
});

describe("isCheaperByScore: the rule without dollars", () => {
  const ref = member("ref", { dollars: null, costScore: 0.5 });
  const better = { costScore: 0.4 };
  it("no more agency, no more overtime and agency together, and a cost score better by SCORE_EPSILON", () => {
    expect(isCheaperByScore(member("a", better), ref)).toBe(true);
    expect(isCheaperByScore(member("a", { costScore: 0.497 }), ref)).toBe(
      false,
    );
    expect(isCheaperByScore(member("a", { ...better, overtime: 3 }), ref)).toBe(
      false,
    );
    expect(isCheaperByScore(member("a", { ...better, agency: 1 }), ref)).toBe(
      false,
    );
    expect(isCheaperByScore(member("a", { costScore: 0.5 }), ref)).toBe(false);
  });

  it("an agency shift replaced by one extra staff shift is not worse (overtime before agency, 1.20.0)", () => {
    const withAgency = member("ref", {
      dollars: null,
      costScore: 0.5,
      overtime: 2,
      agency: 1,
    });
    const c = (overtime: number, agency: number) =>
      member("c", { ...better, overtime, agency });
    // One agency shift traded for one overtime shift: cheaper.
    expect(isCheaperByScore(c(3, 0), withAgency)).toBe(true);
    // Two overtime shifts for one agency shift: more overtime than it saves.
    expect(isCheaperByScore(c(4, 0), withAgency)).toBe(false);
    // More overtime with the agency shift still there: worse.
    expect(isCheaperByScore(c(3, 1), withAgency)).toBe(false);
    // More agency is never cheaper, even with less overtime.
    expect(isCheaperByScore(c(0, 2), withAgency)).toBe(false);
  });

  it("ignores dollars on either side", () => {
    expect(
      isCheaperByScore(member("a", { ...better, dollars: 1e9 }), {
        ...ref,
        dollars: 1,
      }),
    ).toBe(true);
    expect(
      isCheaperByScore(member("a", { costScore: 0.5, dollars: 1 }), {
        ...ref,
        dollars: 1e9,
      }),
    ).toBe(false);
  });
});

/** mulberry32: a small seeded generator, so the random pools repeat. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SOURCES: BuildSource[] = [
  "baseline",
  "fairness own run",
  "fairness derived",
  "cost own run",
  "cost derived",
];

/**
 * A random pool of one to five builds, the baseline first. Figures are drawn
 * from 0 to 2 on every one of the eight steps (the two run steps kept
 * consistent: a run over the maximum means at least one nurse over, and the
 * other way round), most members sharing one of two drawn sets, and
 * dollars from $1,000 in steps of $25, so ties on all six steps, equal dollars
 * and savings just under and at $50 are all common. With `allDollars` false, a member has no dollars one time in four.
 */
function randomPool(rand: () => number, allDollars: boolean): Tagged[] {
  const int = (n: number) => Math.floor(rand() * n);
  // Half the drawn sets share the first four steps (overtime and
  // preferences), so the weekend steps, the two run steps first, often decide.
  const head = Array.from({ length: 4 }, () => int(3));
  const eight = () => {
    const f = Array.from({ length: 8 }, () => int(3));
    if (rand() < 0.5) f.splice(0, 4, ...head);
    if (f[4] > 0 && f[5] === 0) f[5] = 1;
    if (f[5] > 0 && f[4] === 0) f[4] = 1;
    return f;
  };
  // Two figure sets shared within the pool, so ties on every step are common.
  const shared = [eight(), eight()];
  const size = 1 + int(5);
  return Array.from({ length: size }, (_, i) =>
    member(`m${i}`, {
      source: SOURCES[i],
      f: rand() < 0.6 ? shared[int(2)] : eight(),
      dollars: !allDollars && rand() < 0.25 ? null : 1_000 + 25 * int(7),
      costScore: int(5) / 10,
      overtime: int(3),
      agency: int(2),
    }),
  );
}

describe("the guarantee", () => {
  it("over 500 random pools, an offered Cost pick is strictly behind the Fairness pick on the order", () => {
    const rand = seeded(20261212);
    let offered = 0;
    let tiedOnSix = 0;
    let decidedByRuns = 0;
    for (let n = 0; n < 500; n++) {
      const pool = randomPool(rand, true);
      expect(poolHasDollars(pool)).toBe(true);
      const fairest = pickFairest(pool);
      const cost = pickCheapest(pool, fairest);
      if (
        pool.some((m) =>
          ["longestWeekendRunOver", "staffOverWeekendRuns"].includes(
            decidingStep(fairest.figures, m.figures) ?? "",
          ),
        )
      )
        decidedByRuns++;
      if (
        pool.some(
          (m) =>
            m !== fairest && compareFairness(m.figures, fairest.figures) === 0,
        )
      )
        tiedOnSix++;
      if (cost === null) continue;
      offered++;
      expect(
        compareFairness(fairest.figures, cost.figures),
        `pool ${n}: ${JSON.stringify(pool.map((m) => [m.tag, m.dollars]))}`,
      ).toBeLessThan(0);
      expect(
        Math.round(fairest.dollars! * 100) - Math.round(cost.dollars! * 100),
      ).toBeGreaterThanOrEqual(5_000);
    }
    // The random pools did exercise the cases that matter.
    expect(offered).toBeGreaterThan(50);
    expect(tiedOnSix).toBeGreaterThan(50);
    // ... including the two run steps (1.24.0).
    expect(decidedByRuns).toBeGreaterThan(20);
  });

  it("over 500 random pools where some member has no dollars, an offered Cost pick is strictly behind the Fairness pick on the order", () => {
    const rand = seeded(12122026);
    let offered = 0;
    let tiedAndCheaperByScore = 0;
    for (let n = 0; n < 500; n++) {
      const pool = randomPool(rand, false);
      // Every pool here lacks a total somewhere: the rule without dollars.
      if (poolHasDollars(pool))
        pool[Math.floor(rand() * pool.length)].dollars = null;
      expect(poolHasDollars(pool)).toBe(false);
      const fairest = pickFairest(pool);
      const cost = pickCheapest(pool, fairest);
      // The case the rule must refuse: another build as fair on all six and
      // cheaper by the cost score.
      if (
        pool.some(
          (m) =>
            m !== fairest &&
            compareFairness(m.figures, fairest.figures) === 0 &&
            isCheaperByScore(m, fairest),
        )
      )
        tiedAndCheaperByScore++;
      if (cost === null) continue;
      offered++;
      expect(
        compareFairness(fairest.figures, cost.figures),
        `pool ${n}: ${JSON.stringify(pool.map((m) => [m.tag, m.figures, m.costScore, m.dollars]))}`,
      ).toBeLessThan(0);
      expect(isCheaperByScore(cost, fairest)).toBe(true);
    }
    // The random pools did exercise the cases that matter.
    expect(offered).toBeGreaterThan(20);
    expect(tiedAndCheaperByScore).toBeGreaterThan(20);
  });

  it("without dollars, a build as fair as the Fairness pick on all six is not offered even when cheaper by the cost score", () => {
    // The reviewer's example: the baseline has no dollars, cost score 0.5;
    // m has the same six figures and cost score 0.4.
    const baseline = baselineMember({ dollars: null, costScore: 0.5 });
    const m = member("m", { costScore: 0.4 });
    const pool = [baseline, m];
    expect(compareFairness(m.figures, baseline.figures)).toBe(0);
    expect(isCheaperByScore(m, baseline)).toBe(true);
    const fairest = pickFairest(pool);
    expect(fairest).toBe(baseline);
    expect(pickCheapest(pool, fairest)).toBeNull();
  });

  it("over 500 random pools, the Fairness pick is first in the order among pool members", () => {
    const rand = seeded(1212);
    for (let n = 0; n < 500; n++) {
      const pool = randomPool(rand, n % 2 === 0);
      const fairest = pickFairest(pool);
      expect(pool).toContain(fairest);
      for (const m of pool)
        expect(
          compareFairness(fairest.figures, m.figures),
          `pool ${n}, ${m.tag}`,
        ).toBeLessThanOrEqual(0);
    }
  });
});

describe("notOfferedReason", () => {
  it("is cost_no_premium with no overtime and no agency, cost_forced_overtime when all overtime is on charge places, else cost_none_cheaper", () => {
    expect(notOfferedReason({ ...balanced, overtime: 0, agency: 0 })).toBe(
      "cost_no_premium",
    );
    expect(
      notOfferedReason({
        ...balanced,
        overtime: 3,
        chargeOvertime: 3,
        agency: 0,
      }),
    ).toBe("cost_forced_overtime");
    expect(
      notOfferedReason({
        ...balanced,
        overtime: 3,
        chargeOvertime: 1,
        agency: 0,
      }),
    ).toBe("cost_none_cheaper");
  });

  it("agency in the Fairness pick is never 'no premium' or 'forced overtime'", () => {
    expect(
      notOfferedReason({
        ...balanced,
        overtime: 0,
        agency: 2,
        chargeOvertime: 0,
      }),
    ).toBe("cost_none_cheaper");
    expect(
      notOfferedReason({
        ...balanced,
        overtime: 3,
        agency: 1,
        chargeOvertime: 3,
      }),
    ).toBe("cost_none_cheaper");
  });
});

describe("isKinder: the guard of the baseline build's free exchanges", () => {
  it("kinder on one measure and worse on none", () => {
    expect(isKinder(cand({ staffOvertime: 1 }), balanced)).toBe(true);
    expect(isKinder(cand({ weekendScore: 0.19 }), balanced)).toBe(true);
    expect(isKinder(cand({ weekendScore: 0.196 }), balanced)).toBe(false); // under the margin
    expect(isKinder(cand({ preferenceMisses: 74 }), balanced)).toBe(true);
    expect(
      isKinder(cand({ staffOvertime: 1, preferenceMisses: 76 }), balanced),
    ).toBe(false); // worse on preferences
    expect(
      isKinder(cand({ staffOvertime: 1, weekendScore: 0.21 }), balanced),
    ).toBe(false); // worse on weekends
    expect(
      isKinder(cand({ staffOvertime: 3, weekendScore: 0.1 }), balanced),
    ).toBe(false); // more staff overtime
    expect(isKinder(cand({}), balanced)).toBe(false); // equal on everything
    // A margin-sized worsening on one measure is worse.
    expect(
      isKinder(cand({ staffOvertime: 1, weekendScore: 0.205 }), balanced),
    ).toBe(false);
    // Under the margin is not worse.
    expect(
      isKinder(cand({ staffOvertime: 1, weekendScore: 0.203 }), balanced),
    ).toBe(true);
    expect(SCORE_EPSILON).toBe(0.005);
  });

  it("preferences are judged by count, with no tolerance: one more miss is not kinder, even when the score barely moves", () => {
    const measure = { ...balanced, preferenceScore: 0.0499 };
    // Better weekend score, one more miss, scores under 0.005 apart.
    expect(
      isKinder(
        cand({
          weekendScore: 0.1,
          preferenceScore: 0.0545,
          preferenceMisses: 82,
        }),
        { ...measure, preferenceMisses: 75 },
      ),
    ).toBe(false);
    expect(
      isKinder(cand({ weekendScore: 0.1, preferenceMisses: 76 }), balanced),
    ).toBe(false);
    // One fewer miss and nothing worse.
    expect(isKinder(cand({ preferenceMisses: 74 }), balanced)).toBe(true);
    // Equal misses, better weekend score.
    expect(isKinder(cand({ weekendScore: 0.1 }), balanced)).toBe(true);
    // The preference score takes no part.
    expect(isKinder(cand({ preferenceScore: 0.01 }), balanced)).toBe(false);
    expect(
      isKinder(cand({ staffOvertime: 1, preferenceScore: 0.9 }), balanced),
    ).toBe(true);
  });

  it("agency overtime is not staff overtime: more overtime that agency holds does not make a candidate less kind", () => {
    expect(isKinder(cand({ overtime: 6, staffOvertime: 1 }), balanced)).toBe(
      true,
    );
  });
});

describe("notOfferedSentence", () => {
  it("gives the cost_none_cheaper sentence for a stored reason it does not know", () => {
    const unknown = "reason_from_a_later_version" as NotOfferedReason;
    expect(notOfferedSentence(unknown)).toBe(
      notOfferedSentence("cost_none_cheaper"),
    );
    expect(notOfferedSentence(unknown)).toEqual(expect.any(String));
    // The Fairness reason of rows stored before the two-card design is no
    // longer a reason of its own.
    expect(
      notOfferedSentence("fairness_nothing_kinder" as NotOfferedReason),
    ).toBe(notOfferedSentence("cost_none_cheaper"));
  });
});

describe("scores", () => {
  it("a score is better only by at least 0.005, lower being better", () => {
    expect(SCORE_EPSILON).toBe(0.005);
    expect(isBetterScore(0.49, 0.5)).toBe(true);
    expect(isBetterScore(0.497, 0.5)).toBe(false);
    expect(isBetterScore(0.5, 0.5)).toBe(false);
    expect(isBetterScore(0.51, 0.5)).toBe(false);
  });
});

const pairs = (n: number, from = 0) =>
  Array.from({ length: n }, (_, i) => ({
    shiftId: `s${i + from}`,
    staffId: `p${i + from}`,
  }));

describe("how a Cost row's pairs compare with the Fairness row's", () => {
  it("counts the pairs the variant has that the Fairness row does not, out of the Fairness row's", () => {
    const b = pairs(100);
    expect(comparePairs(b, b)).toEqual({
      changed: 0,
      total: 100,
      identical: true,
    });
    const v = [...pairs(94), ...pairs(6, 1000)];
    expect(comparePairs(b, v)).toEqual({
      changed: 6,
      total: 100,
      identical: false,
    });
  });

  it("a variant that only dropped people changes no pair but is not identical", () => {
    expect(comparePairs(pairs(100), pairs(60))).toEqual({
      changed: 0,
      total: 100,
      identical: false,
    });
  });

  it("handles an empty Fairness row", () => {
    expect(comparePairs([], [])).toEqual({
      changed: 0,
      total: 0,
      identical: true,
    });
    expect(comparePairs([], pairs(3))).toEqual({
      changed: 3,
      total: 0,
      identical: false,
    });
  });
});

describe("withReference", () => {
  const row = (
    id: string,
    scheduleId: string,
    name: string,
    snap: ReturnType<typeof pairs> | null,
    extra: { offered?: boolean | null; withFigures?: boolean } = {},
  ) => ({
    id,
    scheduleId,
    name,
    fairnessScore: 0.5,
    costScore: 0.5,
    assignmentSnapshot: snap,
    offered: extra.offered ?? null,
    fairnessFigures: extra.withFigures === false ? null : figs(),
  });
  const fair = pairs(378);
  const sixChanged = [...pairs(372), ...pairs(6, 1000)];

  it("marks every row of a schedule legacy when one is named Balanced", () => {
    const out = withReference([
      row("1", "A", "Balanced", fair),
      row("2", "A", "Fairness Optimized", fair),
      row("3", "A", "Cost Optimized", sixChanged, { offered: true }),
      row("4", "B", "Fairness Optimized", fair),
      row("5", "B", "Cost Optimized", sixChanged, { offered: true }),
    ]);
    expect(out.map((r) => r.legacy)).toEqual([true, true, true, false, false]);
    // A legacy row has no pair numbers.
    expect(out.slice(0, 3).map((r) => r.changedAssignments)).toEqual([
      null,
      null,
      null,
    ]);
    expect(out.slice(0, 3).map((r) => r.fairnessAssignments)).toEqual([
      null,
      null,
      null,
    ]);
  });

  it("marks a Fairness row without stored figures legacy, and so its Cost row", () => {
    const out = withReference([
      row("1", "A", "Fairness Optimized", fair, { withFigures: false }),
      row("2", "A", "Cost Optimized", sixChanged, { offered: true }),
    ]);
    expect(out.map((r) => r.legacy)).toEqual([true, true]);
    expect(out[1].changedAssignments).toBeNull();
  });

  it("treats a schedule with no Fairness row at all as legacy", () => {
    const out = withReference([
      row("1", "A", "Cost Optimized", sixChanged, { offered: true }),
      row("2", "A", "Custom", fair),
    ]);
    expect(out.map((r) => r.legacy)).toEqual([true, true]);
  });

  it("counts a Cost row's changed pairs against the Fairness row, out of the Fairness row's", () => {
    const out = withReference([
      row("1", "A", "Fairness Optimized", fair),
      row("2", "A", "Cost Optimized", sixChanged, { offered: true }),
    ]);
    expect(out[1].changedAssignments).toBe(6);
    expect(out[1].fairnessAssignments).toBe(378);
    expect(
      changesSentence(out[1].changedAssignments!, out[1].fairnessAssignments!),
    ).toBe("Changes 6 of 378 assignments compared with Fairness Optimized.");
    // The Fairness row has no such numbers.
    expect(out[0].changedAssignments).toBeNull();
    expect(out[0].fairnessAssignments).toBeNull();
  });

  it("compares each Cost row with the Fairness row of its own schedule", () => {
    const out = withReference([
      row("1", "A", "Fairness Optimized", fair),
      row("2", "B", "Fairness Optimized", pairs(100, 5000)),
      row("3", "B", "Cost Optimized", pairs(100, 5000), { offered: false }),
      row("4", "A", "Cost Optimized", sixChanged, { offered: true }),
    ]);
    expect(out.map((r) => r.changedAssignments)).toEqual([null, null, 0, 6]);
    expect(out.map((r) => r.fairnessAssignments)).toEqual([
      null,
      null,
      100,
      378,
    ]);
  });

  it("marks a Cost row notOffered only when offered is false", () => {
    const flags = (offered: boolean | null | undefined) =>
      withReference([
        row("1", "A", "Fairness Optimized", fair),
        {
          ...row("2", "A", "Cost Optimized", sixChanged),
          ...(offered === undefined ? {} : { offered }),
        },
      ]).map((r) => r.notOffered);
    expect(flags(false)).toEqual([false, true]);
    expect(flags(true)).toEqual([false, false]);
    expect(flags(null)).toEqual([false, false]);
    expect(flags(undefined)).toEqual([false, false]);
    // The Fairness row is never one, whatever it stores.
    expect(
      withReference([
        row("1", "A", "Fairness Optimized", fair, { offered: false }),
      ])[0].notOffered,
    ).toBe(false);
  });

  it("a not-offered Cost row holds the Fairness pairs: nothing changed", () => {
    const out = withReference([
      row("1", "A", "Fairness Optimized", fair),
      row("2", "A", "Cost Optimized", fair, { offered: false }),
    ]);
    expect(out[1].changedAssignments).toBe(0);
    expect(out[1].fairnessAssignments).toBe(378);
  });

  it("rows with no stored snapshot (old rows) do not throw", () => {
    const out = withReference([
      row("1", "A", "Fairness Optimized", null),
      row("2", "A", "Cost Optimized", null, { offered: true }),
    ]);
    expect(out.map((r) => r.legacy)).toEqual([false, false]);
    expect(out[1].changedAssignments).toBe(0);
    expect(out[1].fairnessAssignments).toBe(0);
  });
});

describe("the text a card shows", () => {
  it("replaces the final coverage sentence with the not-offered sentence", () => {
    expect(SAME_AS_FAIRNESS_SENTENCE).toBe(
      "No better schedule was found for this goal.",
    );
    expect(
      variantDescription(
        "Maximises weekend equity. Full coverage achieved.",
        true,
      ),
    ).toBe(
      "Maximises weekend equity. No better schedule was found for this goal.",
    );
    expect(
      variantDescription(
        "Minimises overtime and float/agency use. 3 shift(s) short of a required role.",
        true,
      ),
    ).toBe(
      "Minimises overtime and float/agency use. No better schedule was found for this goal.",
    );
  });

  it("leaves the description alone for a variant that is offered", () => {
    expect(
      variantDescription(
        "Maximises weekend equity. Full coverage achieved.",
        false,
      ),
    ).toBe("Maximises weekend equity. Full coverage achieved.");
    expect(variantDescription(null, false)).toBeNull();
  });

  it("does not repeat the sentence a stored description already ends with", () => {
    const stored = `Maximises weekend equity. ${SAME_AS_FAIRNESS_SENTENCE}`;
    expect(variantDescription(stored, true)).toBe(stored);
  });

  it("with a reason, the lead is followed by the reason's sentence instead", () => {
    expect(
      variantDescription(
        `Maximises weekend equity. ${SAME_AS_FAIRNESS_SENTENCE}`,
        true,
        "cost_no_premium",
      ),
    ).toBe(
      "Maximises weekend equity. No overtime or agency to remove, and no schedule at least $50 cheaper was found.",
    );
    expect(
      variantDescription(
        "Minimises overtime and float/agency use. Full coverage achieved.",
        true,
        "cost_none_cheaper",
      ),
    ).toBe(
      "Minimises overtime and float/agency use. No schedule at least $50 cheaper was found.",
    );
  });

  it("a description stored without a lead (1.22.0 Fairness and Cost rows) gives the sentence alone", () => {
    expect(variantDescription(SAME_AS_FAIRNESS_SENTENCE, true)).toBe(
      SAME_AS_FAIRNESS_SENTENCE,
    );
    expect(
      variantDescription(
        SAME_AS_FAIRNESS_SENTENCE,
        true,
        "cost_forced_overtime",
      ),
    ).toBe(notOfferedSentence("cost_forced_overtime"));
    expect(
      variantDescription(
        "10 shift(s) without a charge nurse.",
        true,
        "cost_none_cheaper",
      ),
    ).toBe(notOfferedSentence("cost_none_cheaper"));
    expect(
      variantDescription("10 shift(s) without a charge nurse.", false),
    ).toBe("10 shift(s) without a charge nurse.");
  });

  it("with a reason but no lead, the reason's sentence alone", () => {
    expect(variantDescription(null, true, "cost_none_cheaper")).toBe(
      "No schedule at least $50 cheaper was found.",
    );
  });

  it("a reason changes nothing for a variant that is offered, and null or no reason is today's text", () => {
    const stored = "Maximises weekend equity. Full coverage achieved.";
    expect(variantDescription(stored, false, "cost_none_cheaper")).toBe(stored);
    expect(variantDescription(stored, true, null)).toBe(
      variantDescription(stored, true),
    );
    expect(variantDescription(stored, true, undefined)).toBe(
      `Maximises weekend equity. ${SAME_AS_FAIRNESS_SENTENCE}`,
    );
  });

  it("works without a description or without a coverage sentence", () => {
    expect(variantDescription(null, true)).toBe(SAME_AS_FAIRNESS_SENTENCE);
    expect(variantDescription("Some text.", true)).toBe(
      `Some text. ${SAME_AS_FAIRNESS_SENTENCE}`,
    );
  });
});

describe("the coverage sentence and its matcher", () => {
  const gaps = (
    shortShifts: number,
    chargeMissing: number,
    supervisorMissing: number,
  ) => ({
    shortShifts,
    chargeMissing,
    supervisorMissing,
  });

  it("says full coverage only when no role place is short, no charge nurse and no supervisor is missing", () => {
    expect(coverageSentence(gaps(0, 0, 0))).toBe("Full coverage achieved.");
    expect(coverageSentence(gaps(0, 10, 0))).toBe(
      "10 shift(s) without a charge nurse.",
    );
    expect(coverageSentence(gaps(3, 0, 0))).toBe(
      "3 shift(s) short of a required role.",
    );
    expect(coverageSentence(gaps(0, 0, 2))).toBe(
      "2 ICU/ER shift(s) without an RN supervisor.",
    );
    expect(coverageSentence(gaps(3, 10, 2))).toBe(
      "3 shift(s) short of a required role; 10 shift(s) without a charge nurse; 2 ICU/ER shift(s) without an RN supervisor.",
    );
    expect(coverageSentence(gaps(1, 0, 4))).toBe(
      "1 shift(s) short of a required role; 4 ICU/ER shift(s) without an RN supervisor.",
    );
  });

  it("every form the function writes is matched and stripped, and so are the two old forms", () => {
    const written: string[] = [];
    for (const s of [0, 3])
      for (const c of [0, 10])
        for (const v of [0, 2]) written.push(coverageSentence(gaps(s, c, v)));
    expect(new Set(written).size).toBe(8);
    const old = [
      "Full coverage achieved.",
      "5 shift(s) short of a required role.",
    ];
    for (const sentence of [...written, ...old]) {
      expect(withoutCoverageSentence(`Some lead. ${sentence}`)).toBe(
        "Some lead.",
      );
      expect(withoutCoverageSentence(sentence)).toBe("");
      expect(variantDescription(`Some lead. ${sentence}`, true)).toBe(
        `Some lead. ${SAME_AS_FAIRNESS_SENTENCE}`,
      );
    }
    // A sentence in the middle, or another text, is left alone.
    expect(withoutCoverageSentence("Full coverage achieved. More.")).toBe(
      "Full coverage achieved. More.",
    );
  });
});

describe("appliedIssuesSentence", () => {
  it("is null when the schedule has no compliance issues", () => {
    expect(appliedIssuesSentence(0)).toBeNull();
  });
  it("says how many, singular and plural", () => {
    expect(appliedIssuesSentence(1)).toBe(
      "Applied. This schedule now has 1 compliance issue: open it to review.",
    );
    expect(appliedIssuesSentence(3)).toBe(
      "Applied. This schedule now has 3 compliance issues: open it to review.",
    );
  });
  it("an open gap is not called a compliance issue (1.41.7)", () => {
    expect(appliedIssuesSentence(0, 1)).toBe(
      "Applied. This schedule now has 1 open gap: open it to review.",
    );
    expect(appliedIssuesSentence(1, 2)).toBe(
      "Applied. This schedule now has 1 compliance issue and 2 open gaps: open it to review.",
    );
  });
  it("says the schedule could not be re-checked when the check itself failed", () => {
    expect(appliedIssuesSentence(null)).toBe(
      "Applied. The schedule could not be re-checked: open it and press Re-evaluate.",
    );
  });
});

describe("the builds that do not count the runs nurses arrive with (1.34.1)", () => {
  it("say whose runs were left out (1.37.3)", () => {
    expect(runsLeftOut(true, false)).toBe(", earlier runs not counted");
    expect(runsLeftOut(false, true)).toBe(", later runs not counted");
    expect(runsLeftOut(true, true)).toBe(
      ", earlier and later runs not counted",
    );
    // Made for the six-month share alone: the label of 1.35.0.
    expect(runsLeftOut(false, false)).toBe(RUNS_NOT_COUNTED);
  });

  // Figures of the finished builds of the later schedules traced on 1.34.0:
  // staff overtime, most on one nurse, most unmet, unmet, longest run over,
  // nurses over their run, most weekend shifts, weekend shifts.
  const pick = (counts: number[], plain: number[]) => {
    const pool = eligiblePool([
      member("counts", { f: counts }),
      member("plain", {
        source: `fairness own run${RUNS_NOT_COUNTED}`,
        f: plain,
      }),
    ]);
    return pickFairest(pool).tag;
  };
  it.each([
    [
      "B3 seed 1 Med-Surg: 6 unmet on one nurse, not 7",
      [0, 0, 7, 7, 0, 0, 4, 40],
      [0, 0, 6, 7, 1, 1, 4, 40],
    ],
    [
      "B3 seed 3 ICU: 5 unmet, not 6",
      [0, 0, 2, 6, 0, 0, 4, 40],
      [0, 0, 2, 5, 1, 1, 4, 40],
    ],
    [
      "B3 seed 3 Med-Surg: 3 on one nurse, not 4",
      [0, 0, 4, 8, 0, 0, 4, 40],
      [0, 0, 3, 8, 1, 1, 4, 40],
    ],
    [
      "K seed 1 Med-Surg: 22 unmet, not 24",
      [12, 4, 13, 24, 4, 2, 4, 40],
      [12, 4, 13, 22, 4, 3, 4, 40],
    ],
  ])("preferences come before a shorter run: %s", (_, counts, plain) => {
    expect(pick(counts, plain)).toBe("plain");
  });

  it("equal on overtime and preferences, the shorter run wins; equal on all, the build that counts them", () => {
    expect(pick([0, 0, 2, 5, 0, 0, 4, 40], [0, 0, 2, 5, 1, 1, 4, 40])).toBe(
      "counts",
    );
    expect(pick([0, 0, 2, 5, 0, 0, 4, 40], [0, 0, 2, 5, 0, 0, 4, 40])).toBe(
      "counts",
    );
  });

  it("Cost is the cheapest of all ten, a build that does not count them included (1.34.2)", () => {
    // B3 seed 1 ICU, second schedule: Cost cost $58,171 with 4 overtime shifts
    // on one nurse while a build at $58,132 had 2.
    const fair = member("fair", {
      f: [0, 0, 2, 4, 0, 0, 4, 40],
      dollars: 61_164,
    });
    const counts = member("counts", {
      f: [8, 4, 4, 6, 1, 1, 4, 40],
      dollars: 58_171,
    });
    const plain = member("plain", {
      source: `cost own run${RUNS_NOT_COUNTED}`,
      f: [8, 2, 4, 7, 1, 1, 4, 40],
      dollars: 58_132,
    });
    const pool = eligiblePool([fair, counts, plain]);
    expect(pickFairest(pool).tag).toBe("fair");
    expect(decideCost(pool, fair).pick?.tag).toBe("plain");
  });
});
