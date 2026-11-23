/**
 * The words on a variant card: the facts line, the weekend line and the
 * "Compared with Balanced" sentence. Pure; the card only prints them.
 */
import { describe, it, expect } from "vitest";
import {
  comparisonSentence,
  factsLine,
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
  ...over,
});

const cmp = (over: Partial<VariantComparison> = {}): VariantComparison => ({
  dollars: null,
  overtimeShifts: 0,
  agencyShifts: 0,
  floatShifts: null,
  weekendSpread: null,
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
    expect(weekendLine(facts())).toBe("Weekend shifts per nurse: 2–5");
  });
  it("gives one number when fewest equals most", () => {
    expect(weekendLine(facts({ weekendSpread: { fewest: 3, most: 3 } }))).toBe(
      "Weekend shifts per nurse: 3",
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
  it("leaves out dollars when null or rounding to $0", () => {
    expect(comparisonSentence(cmp({ dollars: null, agencyShifts: -1 }))).toBe(
      "Compared with Balanced: 1 fewer agency shift.",
    );
    expect(comparisonSentence(cmp({ dollars: 0.4, agencyShifts: -1 }))).toBe(
      "Compared with Balanced: 1 fewer agency shift.",
    );
    expect(comparisonSentence(cmp({ dollars: -0.4, agencyShifts: -1 }))).toBe(
      "Compared with Balanced: 1 fewer agency shift.",
    );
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
      "Same overtime, agency and weekend spread as Balanced.",
    );
    expect(comparisonSentence(cmp({ dollars: 0.2, floatShifts: 0 }))).toBe(
      "Same overtime, agency and weekend spread as Balanced.",
    );
  });
  it("dollars alone still make a sentence", () => {
    expect(comparisonSentence(cmp({ dollars: -500 }))).toBe(
      "Compared with Balanced: $500 less.",
    );
  });
});
