/**
 * The words on a variant card: the facts line, the weekend line and the
 * "Compared with Balanced" sentence. Pure; the card only prints them.
 */
import { describe, it, expect } from "vitest";
import {
  COPY_OF_BALANCED_SENTENCE,
  comparisonSentence,
  factsLine,
  isCopyOfBalanced,
  weekendLine,
} from "@/lib/scenarios/variant-wording";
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
  ...over,
});

const cmp = (over: Partial<VariantComparison> = {}): VariantComparison => ({
  dollars: null,
  overtimeShifts: 0,
  agencyShifts: 0,
  floatShifts: null,
  weekendSpread: null,
  weekendStaffChanged: 0,
  weekendSpreadStill: null,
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
