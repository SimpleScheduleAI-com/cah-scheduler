import { describe, it, expect } from "vitest";
import {
  COST_MIN_SAVING_DOLLARS,
  SAME_AS_BALANCED_SENTENCE,
  SCORE_EPSILON,
  appliedIssuesSentence,
  changesSentence,
  chooseCandidate,
  comparePairs,
  coverageSentence,
  coversAsWellAs,
  isBetterScore,
  isCheaper,
  isKinder,
  isOffered,
  notOfferedReason,
  notOfferedSentence,
  variantDescription,
  withoutCoverageSentence,
  withSameAsBalanced,
  type CandidateMeasure,
  type NotOfferedReason,
} from "@/lib/scenarios/variants";

const balanced: CandidateMeasure = {
  placesFilled: 100,
  overtime: 2,
  staffOvertime: 2,
  chargeOvertime: 0,
  agency: 0,
  chargeCovered: 20,
  supervisorCovered: 10,
  goalScore: 0.5,
  weekendScore: 0.2,
  preferenceScore: 0.03,
  preferenceMisses: 75,
  dollars: 100_000,
};
// A candidate equal to Balanced on every measure and differing in 40 pairs
// unless a test says otherwise.
const cand = (
  over: Partial<CandidateMeasure & { changedPairs: number }>,
  tag = "c",
) => ({
  ...balanced,
  changedPairs: 40,
  ...over,
  tag,
});
const noDollars = { ...balanced, dollars: null };

describe("covering as well as Balanced", () => {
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

describe("Cost: cheaper by at least $50", () => {
  it("cost: offered at $50 less, not at $49.99, never with fewer places", () => {
    expect(COST_MIN_SAVING_DOLLARS).toBe(50);
    expect(isCheaper(cand({ dollars: 99_950 }), balanced)).toBe(true);
    expect(isCheaper(cand({ dollars: 99_950.01 }), balanced)).toBe(false);
    expect(
      chooseCandidate(
        cand({ dollars: 99_000, placesFilled: 99 }),
        cand({ dollars: 100_000 }),
        balanced,
        "cost",
      ),
    ).toBeNull();
  });

  it("compares dollars in whole cents (float noise is not a difference)", () => {
    expect(isCheaper(cand({ dollars: 100_000 - 50 + 1e-9 }), balanced)).toBe(
      true,
    );
    expect(
      isCheaper(cand({ dollars: 0.1 + 0.2 }), { ...balanced, dollars: 50.3 }),
    ).toBe(true);
  });

  it("cost may hold more overtime when it is cheaper", () => {
    expect(
      chooseCandidate(
        cand({ dollars: 99_000, overtime: 5, staffOvertime: 5 }),
        cand({}),
        balanced,
        "cost",
      ),
    ).not.toBeNull();
    expect(
      chooseCandidate(
        cand({ dollars: 99_000, agency: 3 }),
        cand({}),
        balanced,
        "cost",
      ),
    ).not.toBeNull();
  });

  it("without dollars on either side the old rule holds: no more agency, no more overtime and agency together, a better score", () => {
    const better = { goalScore: 0.4 };
    expect(isCheaper(cand({ ...better, dollars: null }), balanced)).toBe(true);
    expect(isCheaper(cand(better), noDollars)).toBe(true);
    expect(isCheaper(cand({ ...better, goalScore: 0.497 }), noDollars)).toBe(
      false,
    );
    expect(isCheaper(cand({ ...better, overtime: 3 }), noDollars)).toBe(false);
    expect(isCheaper(cand({ ...better, agency: 1 }), noDollars)).toBe(false);
  });

  it("an agency shift replaced by one extra staff shift is not worse (overtime before agency, 1.20.0)", () => {
    const withAgency = { ...noDollars, overtime: 2, agency: 1 };
    const better = { goalScore: 0.4 };
    // One agency shift traded for one overtime shift: cheaper.
    expect(
      isCheaper(cand({ ...better, overtime: 3, agency: 0 }), withAgency),
    ).toBe(true);
    // Two overtime shifts for one agency shift: more overtime than it saves.
    expect(
      isCheaper(cand({ ...better, overtime: 4, agency: 0 }), withAgency),
    ).toBe(false);
    // More overtime with the agency shift still there: worse.
    expect(
      isCheaper(cand({ ...better, overtime: 3, agency: 1 }), withAgency),
    ).toBe(false);
    // More agency is never cheaper, even with less overtime.
    expect(
      isCheaper(cand({ ...better, overtime: 0, agency: 2 }), withAgency),
    ).toBe(false);
  });

  it("when only one side carries dollars the dollars are skipped", () => {
    const better = { goalScore: 0.4 };
    expect(isCheaper(cand({ ...better, dollars: 1 }), noDollars)).toBe(true);
    expect(isCheaper(cand({ ...better, dollars: null }), balanced)).toBe(true);
    expect(
      isCheaper(cand({ ...better, dollars: null, goalScore: 0.5 }), balanced),
    ).toBe(false);
  });

  it("two cheaper candidates: the lower dollars, then the own run", () => {
    expect(
      chooseCandidate(
        cand({ dollars: 99_000 }, "d"),
        cand({ dollars: 98_000 }, "o"),
        balanced,
        "cost",
      )?.tag,
    ).toBe("o");
    expect(
      chooseCandidate(
        cand({ dollars: 98_000 }, "d"),
        cand({ dollars: 99_000 }, "o"),
        balanced,
        "cost",
      )?.tag,
    ).toBe("d");
    expect(
      chooseCandidate(
        cand({ dollars: 99_000 }, "d"),
        cand({ dollars: 99_000 }, "o"),
        balanced,
        "cost",
      )?.tag,
    ).toBe("o");
  });

  it("two candidates without dollars: the lower cost score, then the own run", () => {
    expect(
      chooseCandidate(
        cand({ goalScore: 0.4, dollars: null }, "d"),
        cand({ goalScore: 0.3, dollars: null }, "o"),
        noDollars,
        "cost",
      )?.tag,
    ).toBe("o");
    expect(
      chooseCandidate(
        cand({ goalScore: 0.3, dollars: null }, "d"),
        cand({ goalScore: 0.4, dollars: null }, "o"),
        noDollars,
        "cost",
      )?.tag,
    ).toBe("d");
    expect(
      chooseCandidate(
        cand({ goalScore: 0.4, dollars: null }, "d"),
        cand({ goalScore: 0.4, dollars: null }, "o"),
        noDollars,
        "cost",
      )?.tag,
    ).toBe("o");
  });

  it("the tie-break uses dollars only when Balanced and both candidates carry them", () => {
    // Balanced has no dollars: both pass on the cost score, and the lower cost
    // score wins even though the other one's dollars are lower.
    expect(
      chooseCandidate(
        cand({ goalScore: 0.4, dollars: 50_000 }, "d"),
        cand({ goalScore: 0.3, dollars: 90_000 }, "o"),
        noDollars,
        "cost",
      )?.tag,
    ).toBe("o");
    // A candidate without dollars: the cost score as well.
    expect(
      chooseCandidate(
        cand({ goalScore: 0.3, dollars: null }, "d"),
        cand({ goalScore: 0.4, dollars: 90_000 }, "o"),
        balanced,
        "cost",
      )?.tag,
    ).toBe("d");
  });

  it("without dollars a candidate with more overtime or more agency than Balanced is not stored", () => {
    const worse = (over: Partial<CandidateMeasure>) =>
      chooseCandidate(
        cand({ goalScore: 0.3, dollars: null, ...over }, "d"),
        cand({ goalScore: 0.3, dollars: null, ...over }, "o"),
        noDollars,
        "cost",
      );
    expect(worse({ overtime: 3, staffOvertime: 3 })).toBeNull();
    expect(worse({ agency: 1 })).toBeNull();
    expect(worse({})).not.toBeNull();
  });

  it("a dearer candidate does not compete: the cheaper one is stored, and none left gives null", () => {
    const dear = cand({ dollars: 101_000 }, "d");
    const cheap = cand({ dollars: 90_000 }, "o");
    expect(chooseCandidate(dear, cheap, balanced, "cost")?.tag).toBe("o");
    expect(chooseCandidate(cheap, dear, balanced, "cost")?.tag).toBe("o");
    expect(
      chooseCandidate(dear, cand({ dollars: 99_960 }), balanced, "cost"),
    ).toBeNull();
  });

  it("a candidate that changes no pair is not offered", () => {
    expect(
      chooseCandidate(
        cand({ dollars: 90_000, changedPairs: 0 }),
        cand({ dollars: 80_000, changedPairs: 0 }),
        balanced,
        "cost",
      ),
    ).toBeNull();
  });
});

describe("Fairness: kinder to staff", () => {
  it("fairness: kinder on one measure and worse on none; it may cost more or use more agency", () => {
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
    expect(
      chooseCandidate(
        cand({ staffOvertime: 0, agency: 2, dollars: 100_800 }),
        cand({}),
        balanced,
        "fairness",
      ),
    ).not.toBeNull();
  });

  it("preferences are judged by the count the card shows, with no tolerance: one more miss is not kinder, even when the score barely moves", () => {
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
    // The preference score no longer takes part.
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

  it("two kinder candidates: fewer staff overtime shifts, then fewer preference misses, then the lower weekend score, then the own run", () => {
    expect(
      chooseCandidate(
        cand({ staffOvertime: 1 }, "d"),
        cand({ staffOvertime: 0, weekendScore: 0.19 }, "o"),
        balanced,
        "fairness",
      )?.tag,
    ).toBe("o");
    expect(
      chooseCandidate(
        cand({ staffOvertime: 0, weekendScore: 0.19 }, "d"),
        cand({ staffOvertime: 1 }, "o"),
        balanced,
        "fairness",
      )?.tag,
    ).toBe("d");
    // Same staff overtime and equal misses: the lower weekend score decides,
    // however few pairs change.
    expect(
      chooseCandidate(
        cand({ staffOvertime: 1, weekendScore: 0.15, changedPairs: 3 }, "d"),
        cand({ staffOvertime: 1, weekendScore: 0.18, changedPairs: 300 }, "o"),
        balanced,
        "fairness",
      )?.tag,
    ).toBe("d");
    // Same staff overtime: fewer misses win, whatever the weekend scores.
    expect(
      chooseCandidate(
        cand(
          { staffOvertime: 1, weekendScore: 0.19, preferenceMisses: 70 },
          "d",
        ),
        cand(
          { staffOvertime: 1, weekendScore: 0.1, preferenceMisses: 74 },
          "o",
        ),
        balanced,
        "fairness",
      )?.tag,
    ).toBe("d");
    expect(
      chooseCandidate(
        cand(
          { staffOvertime: 1, weekendScore: 0.1, preferenceMisses: 74 },
          "d",
        ),
        cand(
          { staffOvertime: 1, weekendScore: 0.19, preferenceMisses: 70 },
          "o",
        ),
        balanced,
        "fairness",
      )?.tag,
    ).toBe("o");
    // A full tie: the own run.
    expect(
      chooseCandidate(
        cand({ staffOvertime: 1 }, "d"),
        cand({ staffOvertime: 1 }, "o"),
        balanced,
        "fairness",
      )?.tag,
    ).toBe("o");
  });

  it("only a kinder candidate competes: the other one is stored when only it is kinder", () => {
    expect(
      chooseCandidate(
        cand(
          { staffOvertime: 0, weekendScore: 0.1, preferenceMisses: 150 },
          "d",
        ),
        cand({ staffOvertime: 1 }, "o"),
        balanced,
        "fairness",
      )?.tag,
    ).toBe("o");
    expect(
      chooseCandidate(
        cand({ staffOvertime: 1 }, "d"),
        cand(
          { staffOvertime: 0, weekendScore: 0.1, preferenceMisses: 150 },
          "o",
        ),
        balanced,
        "fairness",
      )?.tag,
    ).toBe("d");
  });

  it("is null when neither candidate is kinder, or the kinder one changes no pair", () => {
    expect(
      chooseCandidate(cand({}, "d"), cand({}, "o"), balanced, "fairness"),
    ).toBeNull();
    expect(
      chooseCandidate(
        cand({ staffOvertime: 0, changedPairs: 0 }, "d"),
        cand({ staffOvertime: 1, changedPairs: 0 }, "o"),
        balanced,
        "fairness",
      ),
    ).toBeNull();
  });
});

describe("a candidate that differs from Balanced in a single pair", () => {
  it("is offered when it qualifies on its goal, for both goals", () => {
    expect(
      chooseCandidate(
        cand({ staffOvertime: 1, changedPairs: 1 }, "d"),
        cand({ changedPairs: 1 }, "o"),
        balanced,
        "fairness",
      )?.tag,
    ).toBe("d");
    expect(
      chooseCandidate(
        cand({ dollars: 99_000, changedPairs: 1 }, "d"),
        cand({ changedPairs: 1 }, "o"),
        balanced,
        "cost",
      )?.tag,
    ).toBe("d");
  });
});

describe("a candidate that covers less is never stored, whatever it gains", () => {
  it("for either goal", () => {
    for (const bad of [
      { placesFilled: 90 },
      { chargeCovered: 19 },
      { supervisorCovered: 9 },
    ] as const) {
      expect(
        chooseCandidate(
          cand({ staffOvertime: 0, ...bad }, "d"),
          cand({ staffOvertime: 1 }, "o"),
          balanced,
          "fairness",
        )?.tag,
      ).toBe("o");
      expect(
        chooseCandidate(
          cand({ dollars: 50_000, ...bad }, "d"),
          cand({ dollars: 90_000 }, "o"),
          balanced,
          "cost",
        )?.tag,
      ).toBe("o");
      expect(
        chooseCandidate(
          cand({ staffOvertime: 0, ...bad }, "d"),
          cand({ staffOvertime: 0, ...bad }, "o"),
          balanced,
          "fairness",
        ),
      ).toBeNull();
    }
  });
});

describe("the reason a variant is not offered", () => {
  it("the reason a variant is not offered", () => {
    expect(
      notOfferedReason("cost", { ...balanced, overtime: 0, agency: 0 }),
    ).toBe("cost_no_premium");
    expect(
      notOfferedReason("cost", {
        ...balanced,
        overtime: 3,
        chargeOvertime: 3,
        agency: 0,
      }),
    ).toBe("cost_forced_overtime");
    expect(
      notOfferedReason("cost", {
        ...balanced,
        overtime: 3,
        chargeOvertime: 1,
        agency: 0,
      }),
    ).toBe("cost_none_cheaper");
    expect(notOfferedReason("fairness", balanced)).toBe(
      "fairness_nothing_kinder",
    );
  });

  it("agency in Balanced is never 'no premium' or 'forced overtime'", () => {
    expect(
      notOfferedReason("cost", {
        ...balanced,
        overtime: 0,
        agency: 2,
        chargeOvertime: 0,
      }),
    ).toBe("cost_none_cheaper");
    expect(
      notOfferedReason("cost", {
        ...balanced,
        overtime: 3,
        agency: 1,
        chargeOvertime: 3,
      }),
    ).toBe("cost_none_cheaper");
  });
});

describe("notOfferedSentence", () => {
  it("gives the cost_none_cheaper sentence for a stored reason it does not know", () => {
    const unknown = "reason_from_a_later_version" as NotOfferedReason;
    expect(notOfferedSentence(unknown)).toBe(
      notOfferedSentence("cost_none_cheaper"),
    );
    expect(notOfferedSentence(unknown)).toEqual(expect.any(String));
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

  it("offered (for a row with no stored verdict) is better by 0.005 and not the same pairs", () => {
    expect(isOffered(0.4, 0.5, 6)).toBe(true);
    expect(isOffered(0.4, 0.5, 0)).toBe(false);
    expect(isOffered(0.497, 0.5, 50)).toBe(false);
    expect(isOffered(null, 0.5, 50)).toBe(false);
    expect(isOffered(0.4, null, 50)).toBe(false);
  });
});

const pairs = (n: number, from = 0) =>
  Array.from({ length: n }, (_, i) => ({
    shiftId: `s${i + from}`,
    staffId: `p${i + from}`,
  }));

describe("how a variant's pairs compare with Balanced's", () => {
  it("counts the pairs the variant has that Balanced does not, out of Balanced's", () => {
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

  it("handles an empty Balanced", () => {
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

describe("withSameAsBalanced", () => {
  const row = (
    id: string,
    scheduleId: string,
    name: string,
    snap: ReturnType<typeof pairs> | null,
    scores: { fairnessScore: number | null; costScore: number | null },
  ) => ({
    id,
    scheduleId,
    name,
    ...scores,
    assignmentSnapshot: snap,
  });
  const b = pairs(378);
  const sixChanged = [...pairs(372), ...pairs(6, 1000)];

  it("flags a copy of Balanced, and a variant that is not better on its own goal", () => {
    const out = withSameAsBalanced([
      row("1", "A", "Balanced", b, { fairnessScore: 0.5, costScore: 0.5 }),
      row("2", "A", "Fairness Optimized", b, {
        fairnessScore: 0.1,
        costScore: 0.5,
      }),
      row("3", "A", "Cost Optimized", sixChanged, {
        fairnessScore: 0.1,
        costScore: 0.5,
      }),
    ]);
    expect(out.map((r) => r.sameAsBalanced)).toEqual([false, true, true]);
  });

  it("offers a better variant that changes 6 of 378 assignments, and says so", () => {
    const out = withSameAsBalanced([
      row("1", "A", "Balanced", b, { fairnessScore: 0.5, costScore: 0.5 }),
      row("2", "A", "Fairness Optimized", sixChanged, {
        fairnessScore: 0.4,
        costScore: 0.5,
      }),
      row("3", "A", "Cost Optimized", sixChanged, {
        fairnessScore: 0.5,
        costScore: 0.497,
      }),
    ]);
    expect(out.map((r) => r.sameAsBalanced)).toEqual([false, false, true]);
    expect(out[1].changedAssignments).toBe(6);
    expect(out[1].balancedAssignments).toBe(378);
    expect(
      changesSentence(out[1].changedAssignments!, out[1].balancedAssignments!),
    ).toBe("Changes 6 of 378 assignments compared with Balanced.");
    // Balanced itself has no such numbers.
    expect(out[0].changedAssignments).toBeNull();
  });

  it("compares each variant with the Balanced scenario of its own schedule", () => {
    const out = withSameAsBalanced([
      row("1", "A", "Balanced", b, { fairnessScore: 0.5, costScore: 0.5 }),
      row("2", "B", "Balanced", pairs(100, 5000), {
        fairnessScore: 0.5,
        costScore: 0.5,
      }),
      row("3", "B", "Fairness Optimized", pairs(100, 5000), {
        fairnessScore: 0.1,
        costScore: 0.5,
      }),
      row("4", "A", "Fairness Optimized", sixChanged, {
        fairnessScore: 0.1,
        costScore: 0.5,
      }),
    ]);
    expect(out.map((r) => r.sameAsBalanced)).toEqual([
      false,
      false,
      true,
      false,
    ]);
  });

  it("never flags a schedule without a Balanced scenario or an unknown scenario name", () => {
    const out = withSameAsBalanced([
      row("1", "A", "Fairness Optimized", b, {
        fairnessScore: 0.1,
        costScore: 0.5,
      }),
      row("2", "B", "Balanced", b, { fairnessScore: 0.5, costScore: 0.5 }),
      row("3", "B", "Custom", b, { fairnessScore: 0.5, costScore: 0.5 }),
    ]);
    expect(out.map((r) => r.sameAsBalanced)).toEqual([false, false, false]);
    expect(out.map((r) => r.changedAssignments)).toEqual([null, null, null]);
  });

  it("a missing score cannot show an improvement", () => {
    const out = withSameAsBalanced([
      row("1", "A", "Balanced", b, { fairnessScore: 0.5, costScore: 0.5 }),
      row("2", "A", "Fairness Optimized", sixChanged, {
        fairnessScore: null,
        costScore: 0.5,
      }),
    ]);
    expect(out[1].sameAsBalanced).toBe(true);
  });

  it("rows with no stored snapshot (old rows) do not throw", () => {
    const out = withSameAsBalanced([
      row("1", "A", "Balanced", null, { fairnessScore: 0.5, costScore: 0.5 }),
      row("2", "A", "Fairness Optimized", null, {
        fairnessScore: 0.2,
        costScore: 0.5,
      }),
    ]);
    expect(out.map((r) => r.sameAsBalanced)).toEqual([false, true]);
  });

  describe("a stored verdict", () => {
    const withVerdict = (
      offered: boolean | null | undefined,
      snap: ReturnType<typeof pairs>,
      scores: { fairnessScore: number | null; costScore: number | null },
      name = "Cost Optimized",
    ) => ({
      ...row("2", "A", name, snap, scores),
      ...(offered === undefined ? {} : { offered }),
    });
    const balancedRow = row("1", "A", "Balanced", b, {
      fairnessScore: 0.5,
      costScore: 0.5,
    });

    it("offered: true is offered even when its stored score is not better (Cost with more overtime but fewer dollars)", () => {
      const out = withSameAsBalanced([
        balancedRow,
        withVerdict(true, sixChanged, { fairnessScore: 0.5, costScore: 0.6 }),
      ]);
      expect(out[1].sameAsBalanced).toBe(false);
      expect(out[1].changedAssignments).toBe(6);
    });

    it("offered: false is the same as Balanced even when its stored score is far better", () => {
      const out = withSameAsBalanced([
        balancedRow,
        withVerdict(false, sixChanged, { fairnessScore: 0.5, costScore: 0.1 }),
      ]);
      expect(out[1].sameAsBalanced).toBe(true);
    });

    it("Balanced itself is never the same, whatever it stores", () => {
      const out = withSameAsBalanced([
        { ...balancedRow, offered: false },
        withVerdict(true, sixChanged, { fairnessScore: 0.5, costScore: 0.4 }),
      ]);
      expect(out[0].sameAsBalanced).toBe(false);
    });

    it("a row generated before the verdict was stored (field missing or null) is judged exactly as before", () => {
      const scores = { fairnessScore: 0.5, costScore: 0.4 };
      for (const offered of [undefined, null] as const) {
        const better = withSameAsBalanced([
          balancedRow,
          withVerdict(offered, sixChanged, scores),
        ]);
        expect(better[1].sameAsBalanced, `better, ${offered}`).toBe(false);
        const worse = withSameAsBalanced([
          balancedRow,
          withVerdict(offered, sixChanged, {
            fairnessScore: 0.5,
            costScore: 0.6,
          }),
        ]);
        expect(worse[1].sameAsBalanced, `worse, ${offered}`).toBe(true);
        const copy = withSameAsBalanced([
          balancedRow,
          withVerdict(offered, b, { fairnessScore: 0.5, costScore: 0.1 }),
        ]);
        expect(copy[1].sameAsBalanced, `copy, ${offered}`).toBe(true);
      }
    });
  });
});

describe("the text a card shows", () => {
  it("replaces the final coverage sentence with the same-as-Balanced sentence", () => {
    expect(SAME_AS_BALANCED_SENTENCE).toBe(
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
    const stored = `Maximises weekend equity. ${SAME_AS_BALANCED_SENTENCE}`;
    expect(variantDescription(stored, true)).toBe(stored);
  });

  it("with a reason, the lead is followed by the reason's sentence instead", () => {
    expect(
      variantDescription(
        `Maximises weekend equity. ${SAME_AS_BALANCED_SENTENCE}`,
        true,
        "fairness_nothing_kinder",
      ),
    ).toBe(
      "Maximises weekend equity. No kinder schedule was found: none had less staff overtime, more even weekends or more preferences met without being worse on another.",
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
    expect(variantDescription(SAME_AS_BALANCED_SENTENCE, true)).toBe(
      SAME_AS_BALANCED_SENTENCE,
    );
    expect(
      variantDescription(
        SAME_AS_BALANCED_SENTENCE,
        true,
        "fairness_nothing_kinder",
      ),
    ).toBe(notOfferedSentence("fairness_nothing_kinder"));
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
      `Maximises weekend equity. ${SAME_AS_BALANCED_SENTENCE}`,
    );
  });

  it("works without a description or without a coverage sentence", () => {
    expect(variantDescription(null, true)).toBe(SAME_AS_BALANCED_SENTENCE);
    expect(variantDescription("Some text.", true)).toBe(
      `Some text. ${SAME_AS_BALANCED_SENTENCE}`,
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
        `Some lead. ${SAME_AS_BALANCED_SENTENCE}`,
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
  it("says the schedule could not be re-checked when the check itself failed", () => {
    expect(appliedIssuesSentence(null)).toBe(
      "Applied. The schedule could not be re-checked: open it and press Re-evaluate.",
    );
  });
});
