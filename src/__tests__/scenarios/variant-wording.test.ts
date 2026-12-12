/**
 * The words on a variant card: the facts line, the weekend line and the
 * "Compared with Balanced" sentence. Pure; the card only prints them.
 */
import { describe, it, expect } from "vitest";
import {
  COPY_OF_BALANCED_SENTENCE,
  COST_CHECK_PREFIX,
  FAIRNESS_CHECK_PREFIX,
  checkLine,
  NOTHING_TO_CHOOSE_SENTENCE,
  comparisonSentence,
  costCheckLine,
  factsLine,
  isCopyOfBalanced,
  notOfferedSentence,
  nothingToChoose,
  showsAsCostCheck,
  variantGridClass,
  visibleCards,
  weekendLine,
} from "@/lib/scenarios/variant-wording";
import type { NotOfferedReason } from "@/lib/scenarios/variants";
import type {
  VariantComparison,
  VariantFacts,
} from "@/lib/scenarios/variant-facts";

const facts = (over: Partial<VariantFacts> = {}): VariantFacts => ({
  overtimeShifts: 10,
  agencyShifts: 2,
  floatShifts: 0,
  weekendSpread: { fewest: 2, most: 5 },
  weekendByStaff: {},
  preferencesNotMet: null,
  ...over,
});

const cmp = (over: Partial<VariantComparison> = {}): VariantComparison => ({
  dollars: null,
  overtimeShifts: 0,
  agencyShifts: 0,
  floatShifts: null,
  weekendSpread: null,
  weekendFairness: null,
  weekendStaffChanged: 0,
  weekendSpreadStill: null,
  preferencesNotMet: null,
  ...over,
});

describe("factsLine", () => {
  it("lists overtime, agency and float shifts", () => {
    expect(factsLine(facts())).toBe(
      "Overtime shifts 10 · Agency shifts 2 · Float shifts 0",
    );
  });
  it("leaves the float part out when it is not known (null), never says 0", () => {
    expect(factsLine(facts({ floatShifts: null }))).toBe(
      "Overtime shifts 10 · Agency shifts 2",
    );
  });
});

describe("factsLine: preferences", () => {
  it("adds 'Preferences not met N' after the float part when known, 0 included", () => {
    expect(factsLine(facts({ preferencesNotMet: 12 }))).toBe(
      "Overtime shifts 10 · Agency shifts 2 · Float shifts 0 · Preferences not met 12",
    );
    expect(factsLine(facts({ preferencesNotMet: 0 }))).toBe(
      "Overtime shifts 10 · Agency shifts 2 · Float shifts 0 · Preferences not met 0",
    );
    expect(factsLine(facts({ floatShifts: null, preferencesNotMet: 3 }))).toBe(
      "Overtime shifts 10 · Agency shifts 2 · Preferences not met 3",
    );
  });
  it("leaves it out when unknown (null): the line is as it was", () => {
    expect(factsLine(facts({ preferencesNotMet: null }))).toBe(
      "Overtime shifts 10 · Agency shifts 2 · Float shifts 0",
    );
  });
});

describe("weekendLine", () => {
  it("gives the range", () => {
    expect(weekendLine(facts())).toBe(
      "Weekend shifts per regular staff member: 2–5",
    );
  });
  it("gives one number when fewest equals most", () => {
    expect(weekendLine(facts({ weekendSpread: { fewest: 3, most: 3 } }))).toBe(
      "Weekend shifts per regular staff member: 3",
    );
  });
  it("is null when there is no spread", () => {
    expect(weekendLine(facts({ weekendSpread: null }))).toBeNull();
  });
});

describe("comparisonSentence", () => {
  it("the full example, in order: dollars, agency, overtime, weekend spread", () => {
    expect(
      comparisonSentence(
        cmp({
          dollars: -2340,
          agencyShifts: -2,
          overtimeShifts: -6,
          weekendSpread: {
            from: { fewest: 1, most: 5 },
            to: { fewest: 2, most: 4 },
          },
        }),
      ),
    ).toBe(
      "Compared with Balanced: $2,340 less; 2 fewer agency shifts; 6 fewer overtime shifts; weekend spread 2–4 instead of 1–5.",
    );
  });
  it("formats dollars through formatDollars: $1 less, $1,240 less, $120 more", () => {
    expect(comparisonSentence(cmp({ dollars: -1, overtimeShifts: -1 }))).toBe(
      "Compared with Balanced: $1 less; 1 fewer overtime shift.",
    );
    expect(
      comparisonSentence(cmp({ dollars: -1240.4, agencyShifts: -1 })),
    ).toBe("Compared with Balanced: $1,240 less; 1 fewer agency shift.");
    expect(comparisonSentence(cmp({ dollars: 120, agencyShifts: -1 }))).toBe(
      "Compared with Balanced: $120 more; 1 fewer agency shift.",
    );
  });
  it("leaves out dollars when null", () => {
    expect(comparisonSentence(cmp({ dollars: null, agencyShifts: -1 }))).toBe(
      "Compared with Balanced: 1 fewer agency shift.",
    );
  });
  it("dollars that round to $0 read 'same cost' first, when something else differs", () => {
    expect(comparisonSentence(cmp({ dollars: 0.4, agencyShifts: -1 }))).toBe(
      "Compared with Balanced: same cost; 1 fewer agency shift.",
    );
    expect(comparisonSentence(cmp({ dollars: -0.4, agencyShifts: -1 }))).toBe(
      "Compared with Balanced: same cost; 1 fewer agency shift.",
    );
    expect(
      comparisonSentence(
        cmp({
          dollars: 0,
          weekendStaffChanged: 4,
          weekendSpreadStill: { fewest: 1, most: 7 },
        }),
      ),
    ).toBe(
      "Compared with Balanced: same cost; weekend shifts change for 4 people (spread still 1–7).",
    );
  });
  it("dollars rounding to $0 with nothing else different is the no-difference sentence", () => {
    expect(comparisonSentence(cmp({ dollars: 0.3 }))).toBe(
      "Same overtime, agency and weekend shifts as Balanced.",
    );
  });
  it("rounds the absolute value: -1.5 reads $2 less, 1.5 reads $2 more, -0.5 reads $1 less", () => {
    expect(comparisonSentence(cmp({ dollars: -1.5 }))).toBe(
      "Compared with Balanced: $2 less.",
    );
    expect(comparisonSentence(cmp({ dollars: 1.5 }))).toBe(
      "Compared with Balanced: $2 more.",
    );
    expect(comparisonSentence(cmp({ dollars: -0.5 }))).toBe(
      "Compared with Balanced: $1 less.",
    );
  });
  it("weekend shifts that moved without changing the ends", () => {
    expect(
      comparisonSentence(
        cmp({
          overtimeShifts: -2,
          weekendStaffChanged: 4,
          weekendSpreadStill: { fewest: 1, most: 7 },
        }),
      ),
    ).toBe(
      "Compared with Balanced: 2 fewer overtime shifts; weekend shifts change for 4 people (spread still 1–7).",
    );
    expect(
      comparisonSentence(
        cmp({
          weekendStaffChanged: 1,
          weekendSpreadStill: { fewest: 3, most: 3 },
        }),
      ),
    ).toBe(
      "Compared with Balanced: weekend shifts change for 1 person (spread still 3).",
    );
    // No spread known on a side: no parenthetical.
    expect(comparisonSentence(cmp({ weekendStaffChanged: 2 }))).toBe(
      "Compared with Balanced: weekend shifts change for 2 people.",
    );
  });
  it("a changed spread wins over the people count", () => {
    expect(
      comparisonSentence(
        cmp({
          weekendStaffChanged: 5,
          weekendSpread: {
            from: { fewest: 1, most: 5 },
            to: { fewest: 2, most: 4 },
          },
        }),
      ),
    ).toBe("Compared with Balanced: weekend spread 2–4 instead of 1–5.");
  });
  it("says more for a worse difference, singular and plural", () => {
    expect(comparisonSentence(cmp({ overtimeShifts: 1 }))).toBe(
      "Compared with Balanced: 1 more overtime shift.",
    );
    expect(
      comparisonSentence(cmp({ agencyShifts: 1, overtimeShifts: 3 })),
    ).toBe(
      "Compared with Balanced: 1 more agency shift; 3 more overtime shifts.",
    );
  });
  it("float part only when a non-zero number, after overtime", () => {
    expect(
      comparisonSentence(cmp({ overtimeShifts: -1, floatShifts: -2 })),
    ).toBe(
      "Compared with Balanced: 1 fewer overtime shift; 2 fewer float shifts.",
    );
    expect(comparisonSentence(cmp({ floatShifts: 1 }))).toBe(
      "Compared with Balanced: 1 more float shift.",
    );
    expect(comparisonSentence(cmp({ floatShifts: 0, agencyShifts: -1 }))).toBe(
      "Compared with Balanced: 1 fewer agency shift.",
    );
    expect(
      comparisonSentence(cmp({ floatShifts: null, agencyShifts: -1 })),
    ).toBe("Compared with Balanced: 1 fewer agency shift.");
  });
  it("a spread where fewest equals most reads as one number", () => {
    expect(
      comparisonSentence(
        cmp({
          weekendSpread: {
            from: { fewest: 1, most: 4 },
            to: { fewest: 3, most: 3 },
          },
        }),
      ),
    ).toBe("Compared with Balanced: weekend spread 3 instead of 1–4.");
  });
  it("nothing different gives the no-difference sentence", () => {
    expect(comparisonSentence(cmp())).toBe(
      "Same overtime, agency and weekend shifts as Balanced.",
    );
    expect(comparisonSentence(cmp({ dollars: 0.2, floatShifts: 0 }))).toBe(
      "Same overtime, agency and weekend shifts as Balanced.",
    );
  });
  it("dollars alone still make a sentence", () => {
    expect(comparisonSentence(cmp({ dollars: -500 }))).toBe(
      "Compared with Balanced: $500 less.",
    );
  });
});

describe("comparisonSentence: preferences", () => {
  it("fewer not met reads 'more preferences met', after the weekend part", () => {
    expect(
      comparisonSentence(
        cmp({
          overtimeShifts: -2,
          weekendSpread: {
            from: { fewest: 1, most: 5 },
            to: { fewest: 2, most: 4 },
          },
          preferencesNotMet: -6,
        }),
      ),
    ).toBe(
      "Compared with Balanced: 2 fewer overtime shifts; weekend spread 2–4 instead of 1–5; 6 more preferences met.",
    );
  });
  it("more not met reads 'fewer preferences met'", () => {
    expect(comparisonSentence(cmp({ preferencesNotMet: 4 }))).toBe(
      "Compared with Balanced: 4 fewer preferences met.",
    );
  });
  it("singular: 1 more preference met, 1 fewer preference met", () => {
    expect(comparisonSentence(cmp({ preferencesNotMet: -1 }))).toBe(
      "Compared with Balanced: 1 more preference met.",
    );
    expect(comparisonSentence(cmp({ preferencesNotMet: 1 }))).toBe(
      "Compared with Balanced: 1 fewer preference met.",
    );
  });
  it("comes after the weekend-people part too", () => {
    expect(
      comparisonSentence(
        cmp({
          weekendStaffChanged: 2,
          weekendSpreadStill: { fewest: 1, most: 7 },
          preferencesNotMet: -3,
        }),
      ),
    ).toBe(
      "Compared with Balanced: weekend shifts change for 2 people (spread still 1–7); 3 more preferences met.",
    );
  });
  it("is left out when the difference is 0 or null", () => {
    expect(
      comparisonSentence(cmp({ agencyShifts: -1, preferencesNotMet: 0 })),
    ).toBe("Compared with Balanced: 1 fewer agency shift.");
    expect(
      comparisonSentence(cmp({ agencyShifts: -1, preferencesNotMet: null })),
    ).toBe("Compared with Balanced: 1 fewer agency shift.");
    expect(comparisonSentence(cmp({ preferencesNotMet: 0 }))).toBe(
      "Same overtime, agency and weekend shifts as Balanced.",
    );
    expect(comparisonSentence(cmp({ preferencesNotMet: null }))).toBe(
      "Same overtime, agency and weekend shifts as Balanced.",
    );
  });
  it("preferences alone make a sentence, with 'same cost' in front when dollars round to $0", () => {
    expect(
      comparisonSentence(cmp({ dollars: 0.2, preferencesNotMet: -2 })),
    ).toBe("Compared with Balanced: same cost; 2 more preferences met.");
  });
});

describe("notOfferedSentence", () => {
  const cases: [NotOfferedReason, string][] = [
    [
      "cost_no_premium",
      "No overtime or agency to remove, and no schedule at least $50 cheaper was found.",
    ],
    [
      "cost_forced_overtime",
      "The only overtime left is on charge shifts, and no schedule at least $50 cheaper was found.",
    ],
    ["cost_none_cheaper", "No schedule at least $50 cheaper was found."],
    // The Fairness reason of rows stored before the two-card design is no
    // longer a reason of its own: such a row reads as no cheaper schedule.
    [
      "fairness_nothing_kinder" as NotOfferedReason,
      "No schedule at least $50 cheaper was found.",
    ],
  ];
  it.each(cases)("%s", (reason, sentence) => {
    expect(notOfferedSentence(reason)).toBe(sentence);
  });
});

describe("the Cost check line and the page's layout decisions", () => {
  const row = (
    name: string,
    offered: boolean | null,
    notOfferedReason: NotOfferedReason | null = null,
  ) => ({ name, offered, notOfferedReason });
  const bal = row("Balanced", null);
  // A Fairness row of the earlier design that was not offered.
  const fairOff = row(
    "Fairness Optimized",
    false,
    "fairness_nothing_kinder" as NotOfferedReason,
  );
  const costOff = row("Cost Optimized", false, "cost_no_premium");
  const fairOn = row("Fairness Optimized", true);
  const costOn = row("Cost Optimized", true);
  const fairOld = row("Fairness Optimized", null);
  const costOld = row("Cost Optimized", null);

  it("the constants", () => {
    expect(COST_CHECK_PREFIX).toBe("Cost check:");
    expect(NOTHING_TO_CHOOSE_SENTENCE).toBe(
      "This roster covers the schedule one way. There is nothing cheaper or kinder to choose.",
    );
  });

  it("showsAsCostCheck: only a Cost row that was judged not offered", () => {
    expect(showsAsCostCheck(costOff)).toBe(true);
    expect(showsAsCostCheck(costOn)).toBe(false);
    expect(showsAsCostCheck(fairOff)).toBe(false);
    expect(showsAsCostCheck(bal)).toBe(false);
  });

  it("a variant generated before the verdict (offered null) is never a Cost check, a Cost copy stays a card", () => {
    expect(showsAsCostCheck(costOld)).toBe(false);
    expect(visibleCards([bal, fairOld, costOld])).toEqual([
      bal,
      fairOld,
      costOld,
    ]);
    expect(nothingToChoose([bal, fairOld, costOld])).toBe(false);
  });

  it("costCheckLine is 'Cost check: ' + the reason sentence, capital letter kept; null when not a Cost check", () => {
    expect(costCheckLine(costOff)).toBe(
      "Cost check: No overtime or agency to remove, and no schedule at least $50 cheaper was found.",
    );
    expect(
      costCheckLine(row("Cost Optimized", false, "cost_none_cheaper")),
    ).toBe("Cost check: No schedule at least $50 cheaper was found.");
    expect(costCheckLine(costOn)).toBeNull();
    expect(costCheckLine(fairOff)).toBeNull();
    expect(costCheckLine(costOld)).toBeNull();
  });

  it("a Cost row not offered without a reason is not hidden (nothing to say in its place)", () => {
    expect(showsAsCostCheck(row("Cost Optimized", false, null))).toBe(false);
  });

  it("visibleCards leaves out both check rows and keeps order (2026-12-06: a Fairness variant not offered is a line too, not a second card that copies Balanced)", () => {
    expect(visibleCards([bal, fairOff, costOff])).toEqual([bal]);
    expect(visibleCards([bal, fairOff, costOn])).toEqual([bal, costOn]);
    expect(visibleCards([bal, fairOn, costOff])).toEqual([bal, fairOn]);
    expect(visibleCards([bal, fairOn, costOn])).toEqual([bal, fairOn, costOn]);
    // A Fairness row from before the verdict was stored keeps its card.
    expect(visibleCards([bal, fairOld, costOff])).toEqual([bal, fairOld]);
  });

  it("checkLine: 'Fairness check: ' or 'Cost check: ' + the reason sentence; null for a card", () => {
    expect(FAIRNESS_CHECK_PREFIX).toBe("Fairness check:");
    // The prefix, then the reason's sentence (the removed Fairness reason
    // now reads as no cheaper schedule; the page is reworded in a later task).
    expect(checkLine(fairOff)).toBe(
      "Fairness check: No schedule at least $50 cheaper was found.",
    );
    expect(checkLine(costOff)).toBe(costCheckLine(costOff));
    expect(checkLine(fairOn)).toBeNull();
    expect(checkLine(costOn)).toBeNull();
    expect(checkLine(fairOld)).toBeNull();
    expect(checkLine(bal)).toBeNull();
    expect(checkLine(row("Fairness Optimized", false, null))).toBeNull();
  });

  it("nothingToChoose only when both variants were judged not offered", () => {
    expect(nothingToChoose([bal, fairOff, costOff])).toBe(true);
    expect(nothingToChoose([bal, fairOn, costOff])).toBe(false);
    expect(nothingToChoose([bal, fairOff, costOn])).toBe(false);
    expect(nothingToChoose([bal, fairOff])).toBe(false);
    expect(nothingToChoose([])).toBe(false);
  });

  it("the grid has as many columns as cards: two cards leave no empty third column", () => {
    expect(variantGridClass(3)).toBe(
      "grid gap-4 md:grid-cols-2 lg:grid-cols-3",
    );
    expect(variantGridClass(2)).toBe("grid gap-4 md:grid-cols-2");
    expect(variantGridClass(1)).toBe("grid gap-4 md:grid-cols-2");
    expect(variantGridClass(0)).toBe("grid gap-4 md:grid-cols-2");
  });
});

describe("isCopyOfBalanced", () => {
  it("is true for a variant that was not offered and holds Balanced's exact schedule", () => {
    expect(
      isCopyOfBalanced({ sameAsBalanced: true, changedAssignments: 0 }),
    ).toBe(true);
  });

  it("is false for an offered variant, even one that changes nothing it is scored on", () => {
    expect(
      isCopyOfBalanced({ sameAsBalanced: false, changedAssignments: 8 }),
    ).toBe(false);
  });

  it("is false for a variant not offered whose stored schedule still differs (rows stored by an older generator)", () => {
    expect(
      isCopyOfBalanced({ sameAsBalanced: true, changedAssignments: 3 }),
    ).toBe(false);
  });

  it("is false when there is no Balanced to compare with", () => {
    expect(
      isCopyOfBalanced({ sameAsBalanced: false, changedAssignments: null }),
    ).toBe(false);
    expect(
      isCopyOfBalanced({ sameAsBalanced: true, changedAssignments: null }),
    ).toBe(false);
  });

  it("the card's sentence says it is Balanced's schedule", () => {
    expect(COPY_OF_BALANCED_SENTENCE).toBe("Same schedule as Balanced.");
  });
});

describe("comparisonSentence: weekend fairness leads for the Fairness goal", () => {
  const spread = {
    from: { fewest: 1, most: 5 },
    to: { fewest: 2, most: 4 },
  };

  it("fairness goal: the percentage first, then the other clauses, cost last", () => {
    expect(
      comparisonSentence(
        cmp({ dollars: 0.2, weekendFairness: { from: 86, to: 90 } }),
        "fairness",
      ),
    ).toBe(
      "Compared with Balanced: weekend fairness 90% instead of 86%; same cost.",
    );
    expect(
      comparisonSentence(
        cmp({
          dollars: 15,
          weekendFairness: { from: 86, to: 90 },
          weekendSpread: spread,
          preferencesNotMet: -2,
        }),
        "fairness",
      ),
    ).toBe(
      "Compared with Balanced: weekend fairness 90% instead of 86%; 2 more preferences met; $15 more.",
    );
    expect(
      comparisonSentence(
        cmp({
          dollars: -48,
          overtimeShifts: -1,
          agencyShifts: -2,
          floatShifts: -3,
          weekendFairness: { from: 86, to: 90 },
          preferencesNotMet: 1,
        }),
        "fairness",
      ),
    ).toBe(
      "Compared with Balanced: weekend fairness 90% instead of 86%; 1 fewer preference met; 1 fewer overtime shift; 2 fewer agency shifts; 3 fewer float shifts; $48 less.",
    );
  });

  it("fairness goal, weekend percentage down: the weekend clause follows the preferences", () => {
    expect(
      comparisonSentence(
        cmp({
          dollars: 0,
          weekendFairness: { from: 90, to: 89 },
          preferencesNotMet: -2,
        }),
        "fairness",
      ),
    ).toBe(
      "Compared with Balanced: 2 more preferences met; weekend fairness 89% instead of 90%; same cost.",
    );
    // The cost goal keeps its order.
    expect(
      comparisonSentence(
        cmp({
          dollars: 0,
          weekendFairness: { from: 90, to: 89 },
          preferencesNotMet: -2,
        }),
        "cost",
      ),
    ).toBe(
      "Compared with Balanced: same cost; weekend fairness 89% instead of 90%; 2 more preferences met.",
    );
  });

  it("cost goal (the default): today's order, the percentage in the weekend place", () => {
    const c = cmp({
      dollars: -282,
      weekendFairness: { from: 79, to: 81 },
      weekendSpread: spread,
      preferencesNotMet: 14,
    });
    const expected =
      "Compared with Balanced: $282 less; weekend fairness 81% instead of 79%; 14 fewer preferences met.";
    expect(comparisonSentence(c, "cost")).toBe(expected);
    expect(comparisonSentence(c)).toBe(expected);
  });

  it("equal percentages print the spread clauses as today, no fairness clause", () => {
    for (const goal of ["fairness", "cost"] as const) {
      expect(
        comparisonSentence(
          cmp({ weekendFairness: { from: 88, to: 88 }, weekendSpread: spread }),
          goal,
        ),
      ).toBe("Compared with Balanced: weekend spread 2–4 instead of 1–5.");
      expect(
        comparisonSentence(
          cmp({
            weekendFairness: { from: 88, to: 88 },
            weekendStaffChanged: 4,
            weekendSpreadStill: { fewest: 1, most: 7 },
          }),
          goal,
        ),
      ).toBe(
        "Compared with Balanced: weekend shifts change for 4 people (spread still 1–7).",
      );
    }
  });

  it("null fairness: the spread clause as today, for either goal", () => {
    for (const goal of ["fairness", "cost"] as const)
      expect(
        comparisonSentence(cmp({ weekendSpread: spread, dollars: 15 }), goal),
      ).toBe(
        goal === "cost"
          ? "Compared with Balanced: $15 more; weekend spread 2–4 instead of 1–5."
          : "Compared with Balanced: weekend spread 2–4 instead of 1–5; $15 more.",
      );
  });

  it("nothing different is the no-difference sentence for either goal", () => {
    for (const goal of ["fairness", "cost"] as const)
      expect(comparisonSentence(cmp({ dollars: 0 }), goal)).toBe(
        "Same overtime, agency and weekend shifts as Balanced.",
      );
  });
});
