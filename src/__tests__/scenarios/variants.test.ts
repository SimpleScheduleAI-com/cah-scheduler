import { describe, it, expect } from "vitest";
import {
  SAME_AS_BALANCED_SENTENCE,
  SCORE_EPSILON,
  chooseCandidate,
  differingShare,
  isAcceptable,
  isBetterScore,
  isRealAlternative,
  variantDescription,
  withSameAsBalanced,
  type CandidateMeasure,
} from "@/lib/scenarios/variants";

const balanced: CandidateMeasure = {
  placesFilled: 100,
  overtime: 2,
  agency: 0,
  goalScore: 0.5,
};
// A candidate differs from Balanced in half the pairs unless a test says otherwise.
const cand = (
  over: Partial<CandidateMeasure & { differsFromBalanced: number }>,
  tag = "c",
) => ({
  ...balanced,
  differsFromBalanced: 0.5,
  ...over,
  tag,
});

describe("choosing the stored candidate", () => {
  it("a candidate is acceptable when it fills no fewer places and has no more overtime or agency", () => {
    expect(isAcceptable(cand({}), balanced)).toBe(true);
    expect(isAcceptable(cand({ placesFilled: 99 }), balanced)).toBe(false);
    expect(isAcceptable(cand({ overtime: 3 }), balanced)).toBe(false);
    expect(isAcceptable(cand({ agency: 1 }), balanced)).toBe(false);
    expect(
      isAcceptable(cand({ placesFilled: 101, overtime: 1 }), balanced),
    ).toBe(true);
  });

  it("a score is better only by at least 0.005, lower being better", () => {
    expect(SCORE_EPSILON).toBe(0.005);
    expect(isBetterScore(0.49, 0.5)).toBe(true);
    expect(isBetterScore(0.497, 0.5)).toBe(false);
    expect(isBetterScore(0.5, 0.5)).toBe(false);
    expect(isBetterScore(0.51, 0.5)).toBe(false);
  });

  it("stores the better acceptable candidate", () => {
    const derived = cand({ goalScore: 0.4 }, "derived");
    const own = cand({ goalScore: 0.3 }, "own");
    expect(chooseCandidate(derived, own, balanced).tag).toBe("own");
    expect(
      chooseCandidate(
        cand({ goalScore: 0.3 }, "derived"),
        cand({ goalScore: 0.4 }, "own"),
        balanced,
      ).tag,
    ).toBe("derived");
  });

  it("when neither candidate is a real alternative, the derived one is kept on a tie or a difference under 0.005", () => {
    // Neither is better than Balanced (0.5) by 0.005: not real alternatives.
    expect(
      chooseCandidate(
        cand({ goalScore: 0.52 }, "d"),
        cand({ goalScore: 0.517 }, "o"),
        balanced,
      ).tag,
    ).toBe("d");
    // Both better than Balanced but both differ in under 5% of pairs: not real alternatives either.
    expect(
      chooseCandidate(
        cand({ goalScore: 0.4, differsFromBalanced: 0.02 }, "d"),
        cand({ goalScore: 0.397, differsFromBalanced: 0.03 }, "o"),
        balanced,
      ).tag,
    ).toBe("d");
    // ... and the lower penalty wins when it is lower by 0.005 or more.
    expect(
      chooseCandidate(
        cand({ goalScore: 0.4, differsFromBalanced: 0.02 }, "d"),
        cand({ goalScore: 0.39, differsFromBalanced: 0.03 }, "o"),
        balanced,
      ).tag,
    ).toBe("o");
  });

  it("when both are real alternatives, the lower penalty wins and a difference under 0.005 keeps the own run", () => {
    expect(
      chooseCandidate(
        cand({ goalScore: 0.4 }, "d"),
        cand({ goalScore: 0.397 }, "o"),
        balanced,
      ).tag,
    ).toBe("o");
    expect(
      chooseCandidate(
        cand({ goalScore: 0.397 }, "d"),
        cand({ goalScore: 0.4 }, "o"),
        balanced,
      ).tag,
    ).toBe("o");
    expect(
      chooseCandidate(
        cand({ goalScore: 0.39 }, "d"),
        cand({ goalScore: 0.4 }, "o"),
        balanced,
      ).tag,
    ).toBe("d");
  });

  it("when exactly one is a real alternative, it is stored even if the other scores marginally better", () => {
    // Own: better than Balanced and 48% different. Derived: a little better
    // still, but only 2% different, so it is not a choice.
    expect(
      chooseCandidate(
        cand({ goalScore: 0.2, differsFromBalanced: 0.02 }, "d"),
        cand({ goalScore: 0.22, differsFromBalanced: 0.48 }, "o"),
        balanced,
      ).tag,
    ).toBe("o");
    // The other way round: the derived one is the real alternative.
    expect(
      chooseCandidate(
        cand({ goalScore: 0.3, differsFromBalanced: 0.3 }, "d"),
        cand({ goalScore: 0.1, differsFromBalanced: 0.01 }, "o"),
        balanced,
      ).tag,
    ).toBe("d");
    // An own run that is different but not better than Balanced is not a real alternative.
    expect(
      chooseCandidate(
        cand({ goalScore: 0.45, differsFromBalanced: 0.02 }, "d"),
        cand({ goalScore: 0.55, differsFromBalanced: 0.48 }, "o"),
        balanced,
      ).tag,
    ).toBe("d");
  });

  it("an own run worse than Balanced is not stored when the derived one is acceptable and better", () => {
    expect(
      chooseCandidate(
        cand({ goalScore: 0.45 }, "d"),
        cand({ goalScore: 0.7 }, "o"),
        balanced,
      ).tag,
    ).toBe("d");
  });

  it("a real alternative is never stored if it is not acceptable", () => {
    const derived = cand({ goalScore: 0.45, differsFromBalanced: 0.02 }, "d");
    for (const bad of [
      { placesFilled: 90 },
      { overtime: 5 },
      { agency: 2 },
    ] as const)
      expect(
        chooseCandidate(
          derived,
          cand({ goalScore: 0.1, differsFromBalanced: 0.5, ...bad }, "o"),
          balanced,
        ).tag,
      ).toBe("d");
    // and the other way round: an unacceptable derived candidate never beats an acceptable own run
    expect(
      chooseCandidate(
        cand({ goalScore: 0.1, differsFromBalanced: 0.5, overtime: 5 }, "d"),
        cand({ goalScore: 0.6, differsFromBalanced: 0.01 }, "o"),
        balanced,
      ).tag,
    ).toBe("o");
  });

  it("a real alternative is the same test the scenarios API applies (not sameAsBalanced)", () => {
    expect(isRealAlternative(0.4, 0.5, 0.05)).toBe(true);
    expect(isRealAlternative(0.4, 0.5, 0.049)).toBe(false);
    expect(isRealAlternative(0.497, 0.5, 0.5)).toBe(false);
    expect(isRealAlternative(null, 0.5, 0.5)).toBe(false);
    expect(isRealAlternative(0.4, null, 0.5)).toBe(false);
  });

  it("skips an unacceptable candidate even when it scores better", () => {
    const derived = cand({ goalScore: 0.45 }, "derived");
    const ownFewer = cand({ goalScore: 0.1, placesFilled: 90 }, "own");
    const ownOvertime = cand({ goalScore: 0.1, overtime: 5 }, "own");
    const ownAgency = cand({ goalScore: 0.1, agency: 2 }, "own");
    for (const own of [ownFewer, ownOvertime, ownAgency])
      expect(chooseCandidate(derived, own, balanced).tag).toBe("derived");
  });

  it("stores the own run when only it is acceptable, and the derived one when neither is", () => {
    const bad = (tag: string) => cand({ placesFilled: 90 }, tag);
    expect(
      chooseCandidate(bad("derived"), cand({ goalScore: 0.6 }, "own"), balanced)
        .tag,
    ).toBe("own");
    expect(chooseCandidate(bad("derived"), bad("own"), balanced).tag).toBe(
      "derived",
    );
  });
});

const pairs = (n: number, from = 0) =>
  Array.from({ length: n }, (_, i) => ({
    shiftId: `s${i + from}`,
    staffId: `p${i + from}`,
  }));

describe("how different a variant is from Balanced", () => {
  it("counts the share of Balanced's pairs the variant does not have", () => {
    const b = pairs(100);
    expect(differingShare(b, b)).toBe(0);
    const v = [...pairs(80), ...pairs(20, 1000)];
    expect(differingShare(b, v)).toBeCloseTo(0.2);
  });

  it("does not call a variant the same for having dropped or added people", () => {
    const b = pairs(100);
    expect(differingShare(b, pairs(60))).toBeCloseTo(0.4);
    expect(differingShare(b, [...pairs(100), ...pairs(30, 1000)])).toBeCloseTo(
      0.3,
    );
  });

  it("handles an empty Balanced", () => {
    expect(differingShare([], [])).toBe(0);
    expect(differingShare([], pairs(3))).toBe(1);
  });
});

describe("withSameAsBalanced", () => {
  const row = (
    id: string,
    scheduleId: string,
    name: string,
    snap: ReturnType<typeof pairs>,
    scores: { fairnessScore: number | null; costScore: number | null },
  ) => ({
    id,
    scheduleId,
    name,
    ...scores,
    assignmentSnapshot: snap,
  });
  const b = pairs(100);
  const twenty = [...pairs(80), ...pairs(20, 1000)];

  it("flags a copy of Balanced, and a variant that is not better on its own goal", () => {
    const out = withSameAsBalanced([
      row("1", "A", "Balanced", b, { fairnessScore: 0.5, costScore: 0.5 }),
      row("2", "A", "Fairness Optimized", b, {
        fairnessScore: 0.1,
        costScore: 0.5,
      }),
      row("3", "A", "Cost Optimized", twenty, {
        fairnessScore: 0.1,
        costScore: 0.5,
      }),
    ]);
    expect(out.map((r) => r.sameAsBalanced)).toEqual([false, true, true]);
  });

  it("does not flag a variant 20% different and better on its own goal", () => {
    const out = withSameAsBalanced([
      row("1", "A", "Balanced", b, { fairnessScore: 0.5, costScore: 0.5 }),
      row("2", "A", "Fairness Optimized", twenty, {
        fairnessScore: 0.4,
        costScore: 0.5,
      }),
      row("3", "A", "Cost Optimized", twenty, {
        fairnessScore: 0.5,
        costScore: 0.4,
      }),
    ]);
    expect(out.map((r) => r.sameAsBalanced)).toEqual([false, false, false]);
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
      row("4", "A", "Fairness Optimized", twenty, {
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
  });

  it("a missing score cannot show an improvement", () => {
    const out = withSameAsBalanced([
      row("1", "A", "Balanced", b, { fairnessScore: 0.5, costScore: 0.5 }),
      row("2", "A", "Fairness Optimized", twenty, {
        fairnessScore: null,
        costScore: 0.5,
      }),
    ]);
    expect(out[1].sameAsBalanced).toBe(true);
  });
});

describe("the text a card shows", () => {
  it("replaces the final coverage sentence with the same-as-Balanced sentence", () => {
    expect(SAME_AS_BALANCED_SENTENCE).toBe(
      "Same schedule as Balanced: nothing better was found for this goal.",
    );
    expect(
      variantDescription(
        "Maximises weekend equity. Full coverage achieved.",
        true,
      ),
    ).toBe(
      "Maximises weekend equity. Same schedule as Balanced: nothing better was found for this goal.",
    );
    expect(
      variantDescription(
        "Minimises overtime and float/agency use. 3 shift(s) short of a required role.",
        true,
      ),
    ).toBe(
      "Minimises overtime and float/agency use. Same schedule as Balanced: nothing better was found for this goal.",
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

  it("works without a description or without a coverage sentence", () => {
    expect(variantDescription(null, true)).toBe(SAME_AS_BALANCED_SENTENCE);
    expect(variantDescription("Some text.", true)).toBe(
      `Some text. ${SAME_AS_BALANCED_SENTENCE}`,
    );
  });
});
