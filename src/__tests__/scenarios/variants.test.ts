import { describe, it, expect } from "vitest";
import {
  SAME_AS_BALANCED_SENTENCE,
  SCORE_EPSILON,
  appliedIssuesSentence,
  changesSentence,
  chooseCandidate,
  comparePairs,
  isAcceptable,
  isBetterScore,
  isOffered,
  variantDescription,
  withSameAsBalanced,
  type CandidateMeasure,
} from "@/lib/scenarios/variants";

const balanced: CandidateMeasure = {
  placesFilled: 100,
  overtime: 2,
  agency: 0,
  chargeCovered: 20,
  supervisorCovered: 10,
  goalScore: 0.5,
};
// A candidate is better than Balanced and differs in 40 pairs unless a test says otherwise.
const cand = (
  over: Partial<CandidateMeasure & { changedPairs: number }>,
  tag = "c",
) => ({
  ...balanced,
  goalScore: 0.4,
  changedPairs: 40,
  ...over,
  tag,
});

describe("choosing the stored candidate", () => {
  it("a candidate is acceptable when it fills no fewer places, has no more overtime or agency, and covers no fewer charge and supervisor shifts", () => {
    expect(isAcceptable(cand({}), balanced)).toBe(true);
    expect(isAcceptable(cand({ placesFilled: 99 }), balanced)).toBe(false);
    expect(isAcceptable(cand({ overtime: 3 }), balanced)).toBe(false);
    expect(isAcceptable(cand({ agency: 1 }), balanced)).toBe(false);
    expect(isAcceptable(cand({ chargeCovered: 19 }), balanced)).toBe(false);
    expect(isAcceptable(cand({ supervisorCovered: 9 }), balanced)).toBe(false);
    expect(
      isAcceptable(
        cand({
          placesFilled: 101,
          overtime: 1,
          chargeCovered: 21,
          supervisorCovered: 11,
        }),
        balanced,
      ),
    ).toBe(true);
  });

  it("a score is better only by at least 0.005, lower being better", () => {
    expect(SCORE_EPSILON).toBe(0.005);
    expect(isBetterScore(0.49, 0.5)).toBe(true);
    expect(isBetterScore(0.497, 0.5)).toBe(false);
    expect(isBetterScore(0.5, 0.5)).toBe(false);
    expect(isBetterScore(0.51, 0.5)).toBe(false);
  });

  it("stores the better acceptable candidate (the lower penalty)", () => {
    expect(
      chooseCandidate(
        cand({ goalScore: 0.4 }, "derived"),
        cand({ goalScore: 0.3 }, "own"),
        balanced,
      )?.tag,
    ).toBe("own");
    expect(
      chooseCandidate(
        cand({ goalScore: 0.3 }, "derived"),
        cand({ goalScore: 0.4 }, "own"),
        balanced,
      )?.tag,
    ).toBe("derived");
  });

  it("when the two are within 0.005, the one that differs from Balanced in more pairs wins; the own run on a tie", () => {
    expect(
      chooseCandidate(
        cand({ goalScore: 0.4, changedPairs: 6 }, "d"),
        cand({ goalScore: 0.397, changedPairs: 30 }, "o"),
        balanced,
      )?.tag,
    ).toBe("o");
    expect(
      chooseCandidate(
        cand({ goalScore: 0.397, changedPairs: 30 }, "d"),
        cand({ goalScore: 0.4, changedPairs: 6 }, "o"),
        balanced,
      )?.tag,
    ).toBe("d");
    expect(
      chooseCandidate(
        cand({ goalScore: 0.4, changedPairs: 6 }, "d"),
        cand({ goalScore: 0.4, changedPairs: 6 }, "o"),
        balanced,
      )?.tag,
    ).toBe("o");
    // 0.005 or more apart: the lower penalty, however few pairs it changes.
    expect(
      chooseCandidate(
        cand({ goalScore: 0.39, changedPairs: 6 }, "d"),
        cand({ goalScore: 0.4, changedPairs: 300 }, "o"),
        balanced,
      )?.tag,
    ).toBe("d");
  });

  it("only a candidate that beats Balanced competes: the less different one is stored when only it does", () => {
    // Within 0.005 of each other; the own run changes far more pairs but is
    // not better than Balanced by 0.005, the derived one is.
    expect(
      chooseCandidate(
        cand({ goalScore: 0.495, changedPairs: 6 }, "d"),
        cand({ goalScore: 0.497, changedPairs: 200 }, "o"),
        balanced,
      )?.tag,
    ).toBe("d");
    expect(
      chooseCandidate(
        cand({ goalScore: 0.497, changedPairs: 200 }, "d"),
        cand({ goalScore: 0.495, changedPairs: 6 }, "o"),
        balanced,
      )?.tag,
    ).toBe("o");
    // An unacceptable candidate that beats Balanced does not compete either.
    expect(
      chooseCandidate(
        cand({ goalScore: 0.3, changedPairs: 6, chargeCovered: 19 }, "d"),
        cand({ goalScore: 0.49, changedPairs: 1 }, "o"),
        balanced,
      )?.tag,
    ).toBe("o");
  });

  it("when both beat Balanced within 0.005 of each other, the more different one is stored", () => {
    expect(
      chooseCandidate(
        cand({ goalScore: 0.4, changedPairs: 6 }, "d"),
        cand({ goalScore: 0.402, changedPairs: 30 }, "o"),
        balanced,
      )?.tag,
    ).toBe("o");
  });

  it("when neither beats Balanced the variant is not offered", () => {
    expect(
      chooseCandidate(
        cand({ goalScore: 0.497, changedPairs: 6 }, "d"),
        cand({ goalScore: 0.5, changedPairs: 200 }, "o"),
        balanced,
      ),
    ).toBeNull();
  });

  it("a better candidate is offered however few pairs it changes", () => {
    expect(
      chooseCandidate(
        cand({ goalScore: 0.4, changedPairs: 6 }, "d"),
        cand({ goalScore: 0.45, changedPairs: 1 }, "o"),
        balanced,
      )?.tag,
    ).toBe("d");
  });

  it("is null when neither candidate is acceptable", () => {
    const bad = (tag: string) => cand({ placesFilled: 90 }, tag);
    expect(chooseCandidate(bad("d"), bad("o"), balanced)).toBeNull();
  });

  it("is null when the winner is not better than Balanced by 0.005, or changes no pair", () => {
    expect(
      chooseCandidate(
        cand({ goalScore: 0.52 }, "d"),
        cand({ goalScore: 0.517 }, "o"),
        balanced,
      ),
    ).toBeNull();
    expect(
      chooseCandidate(
        cand({ goalScore: 0.497 }, "d"),
        cand({ goalScore: 0.5 }, "o"),
        balanced,
      ),
    ).toBeNull();
    expect(
      chooseCandidate(
        cand({ goalScore: 0.2, changedPairs: 0 }, "d"),
        cand({ goalScore: 0.3, changedPairs: 0 }, "o"),
        balanced,
      ),
    ).toBeNull();
  });

  it("an unacceptable candidate is never stored, even when it scores far better", () => {
    for (const bad of [
      { placesFilled: 90 },
      { overtime: 5 },
      { agency: 2 },
      { chargeCovered: 19 },
      { supervisorCovered: 9 },
    ] as const) {
      expect(
        chooseCandidate(
          cand({ goalScore: 0.45, changedPairs: 6 }, "d"),
          cand({ goalScore: 0.1, ...bad }, "o"),
          balanced,
        )?.tag,
      ).toBe("d");
      expect(
        chooseCandidate(
          cand({ goalScore: 0.1, ...bad }, "d"),
          cand({ goalScore: 0.45, changedPairs: 6 }, "o"),
          balanced,
        )?.tag,
      ).toBe("o");
    }
  });

  it("a candidate with one fewer charge shift than Balanced is not acceptable, so the variant is not offered", () => {
    const fewerCharge = (tag: string) =>
      cand({ goalScore: 0.1, chargeCovered: 19 }, tag);
    expect(isAcceptable(fewerCharge("c"), balanced)).toBe(false);
    expect(chooseCandidate(fewerCharge("d"), fewerCharge("o"), balanced)).toBe(
      null,
    );
  });

  it("offered is the test the scenarios API applies: better by 0.005 and not the same pairs", () => {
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

  it("works without a description or without a coverage sentence", () => {
    expect(variantDescription(null, true)).toBe(SAME_AS_BALANCED_SENTENCE);
    expect(variantDescription("Some text.", true)).toBe(
      `Some text. ${SAME_AS_BALANCED_SENTENCE}`,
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

// v1.18.1: the Cost choice also counts exact cost units (agency x4 + overtime +
// float x0.2, the cost score's own weights, not rounded and not divided by the
// number of assignments). One overtime shift on a 4-week, 31-person unit moves the
// rounded cost score by about 0.001, under SCORE_EPSILON, so a cheaper Cost
// candidate used to be dropped. Measured on the sample hospital with extra leave:
// candidates saving one overtime shift ($180) and $312 were not offered.
describe("the Cost choice on exact cost units", () => {
  const costBalanced: CandidateMeasure = {
    ...balanced,
    overtime: 9,
    goalScore: 0,
    costUnits: 9,
  };

  it("offers a Cost candidate that removes one overtime shift when the rounded scores tie", () => {
    const fewer = cand({ overtime: 8, goalScore: 0, costUnits: 8 }, "fewer");
    const same = cand({ overtime: 9, goalScore: 0, costUnits: 9 }, "same");
    expect(chooseCandidate(same, fewer, costBalanced)?.tag).toBe("fewer");
    expect(chooseCandidate(fewer, same, costBalanced)?.tag).toBe("fewer");
  });

  it("does not offer a Cost candidate with no fewer cost units and no better score", () => {
    const same = cand({ overtime: 9, goalScore: 0, costUnits: 9 }, "same");
    expect(chooseCandidate(same, same, costBalanced)).toBeNull();
  });

  it("a candidate that changes no pair is not offered, whatever its units", () => {
    const fewer = cand({
      overtime: 8,
      goalScore: 0,
      costUnits: 8,
      changedPairs: 0,
    });
    expect(chooseCandidate(fewer, fewer, costBalanced)).toBeNull();
  });

  it("of two Cost candidates that both save, the one with fewer units wins", () => {
    const four = cand({ overtime: 4, goalScore: 0, costUnits: 4 }, "four");
    const six = cand({ overtime: 6, goalScore: 0, costUnits: 6 }, "six");
    expect(chooseCandidate(six, four, costBalanced)?.tag).toBe("four");
    expect(chooseCandidate(four, six, costBalanced)?.tag).toBe("four");
  });

  it("an unacceptable candidate is still never offered, even with fewer units", () => {
    const fewerButShort = cand({
      overtime: 8,
      goalScore: 0,
      costUnits: 8,
      placesFilled: 99,
    });
    expect(
      chooseCandidate(fewerButShort, fewerButShort, costBalanced),
    ).toBeNull();
  });

  it("the scenarios API offers the same Cost variant from the stored snapshots", () => {
    const snap = (n: number, ot: number, from = 0) =>
      Array.from({ length: n }, (_, i) => ({
        shiftId: `s${i + from}`,
        staffId: `p${i + from}`,
        isChargeNurse: false,
        isOvertime: i < ot,
        isFloat: false,
      }));
    const bal = snap(252, 9);
    // One overtime shift moved to another nurse at straight time: 8 left.
    const cost = [...snap(251, 8), ...snap(1, 0, 1000)];
    const out = withSameAsBalanced([
      {
        id: "1",
        scheduleId: "A",
        name: "Balanced",
        fairnessScore: 0.2,
        costScore: 0.01,
        assignmentSnapshot: bal,
      },
      {
        id: "2",
        scheduleId: "A",
        name: "Cost Optimized",
        fairnessScore: 0.2,
        costScore: 0.01,
        assignmentSnapshot: cost,
      },
    ]);
    expect(out.map((r) => r.sameAsBalanced)).toEqual([false, false]);
  });

  it("counts agency pairs in the stored snapshots only when told which staff are agency", () => {
    const pair = (s: string, staffId: string) => ({
      shiftId: s,
      staffId,
      isChargeNurse: false,
      isOvertime: false,
      isFloat: false,
    });
    const bal = [pair("s1", "agency1"), pair("s2", "p2")];
    const cost = [pair("s1", "p9"), pair("s2", "p2")];
    const rows = [
      {
        id: "1",
        scheduleId: "A",
        name: "Balanced",
        fairnessScore: 0.2,
        costScore: 0.5,
        assignmentSnapshot: bal,
      },
      {
        id: "2",
        scheduleId: "A",
        name: "Cost Optimized",
        fairnessScore: 0.2,
        costScore: 0.5,
        assignmentSnapshot: cost,
      },
    ];
    expect(withSameAsBalanced(rows).map((r) => r.sameAsBalanced)).toEqual([
      false,
      true,
    ]);
    expect(
      withSameAsBalanced(rows, { agencyStaffIds: new Set(["agency1"]) }).map(
        (r) => r.sameAsBalanced,
      ),
    ).toEqual([false, false]);
  });
});
