/**
 * The sentence on weekends per nurse (1.33.0), as the option cards and the
 * schedule page draw it: from its own figures, so it does not need a fairness
 * flag to be there.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { WeekendShareNote } from "@/components/schedule/weekend-share-note";
import type { WeekendShareFigures } from "@/lib/scenarios/fairness-order";

const low = (staffId: string) => ({
  staffId,
  worked: 0,
  fairNumber: 1.5,
  leaveWeekends: 0,
  weekendDaysOff: [],
});
const draw = (share: WeekendShareFigures | null, names = {}) =>
  renderToStaticMarkup(
    createElement(WeekendShareNote, { share, names, where: "now" }),
  );

describe("the weekends-per-nurse note", () => {
  it("names who is still low, and folds the rest", () => {
    const html = draw(
      { weekends: 6, fewest: 0, most: 3, low: ["a", "b", "c", "d"].map(low) },
      { a: "Ann Lee", b: "Bea Hill", c: "Cy Moss", d: "Dee Ray" },
    );
    expect(html).toContain("Weekends worked per regular nurse: 0 to 3.");
    expect(html).toContain("Still low: Ann Lee, 0 weekends");
    expect(html).toMatch(/<summary[^>]*>and 1 more<\/summary>.*Dee Ray/);
  });

  it("names who is not in the share, with why, and folds the rest too", () => {
    const html = draw(
      {
        weekends: 6,
        fewest: 1,
        most: 2,
        low: [],
        outside: ["a", "b", "c", "d"].map((staffId) => ({
          staffId,
          why: "exempt" as const,
        })),
      },
      { a: "Ann Lee", b: "Bea Hill", c: "Cy Moss", d: "Dee Ray" },
    );
    expect(html).toContain(
      "Not in the weekend share: Ann Lee (weekend-exempt)",
    );
    expect(html).toMatch(/<summary[^>]*>and 1 more<\/summary>.*Dee Ray/);
  });

  it("nobody low: only the range; no figures: nothing", () => {
    const html = draw({ weekends: 6, fewest: 2, most: 2, low: [] });
    expect(html).toContain("Weekends worked per regular nurse: 2.");
    expect(html).not.toContain("Still low");
    expect(draw(null)).toBe("");
  });
});
