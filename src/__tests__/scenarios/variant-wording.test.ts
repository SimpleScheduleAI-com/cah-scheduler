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
import type { VariantFacts } from "@/lib/scenarios/variant-facts";

const facts = (over: Partial<VariantFacts> = {}): VariantFacts => ({
  overtimeShifts: 10,
  agencyShifts: 2,
  floatShifts: 0,
  weekendSpread: { fewest: 2, most: 5 },
  weekendByStaff: {},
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
