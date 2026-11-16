import { describe, it, expect } from "vitest";
import { weekBars } from "@/lib/cost/week-bars";
import {
  costFigure,
  overtimePremiumLine,
  formatDollars,
} from "@/lib/cost/format";

const week = (weekStart: string, total: number, perDiem = 0, agency = 0) => ({
  weekStart,
  total,
  perDiem,
  agency,
});

describe("weekBars", () => {
  it("scales to the largest week and the segments sum to the week's share of it", () => {
    const bars = weekBars([
      week("2026-11-16", 1000, 200, 100),
      week("2026-11-23", 500, 0, 250),
    ]);
    expect(bars).toHaveLength(2);
    const [a, b] = bars;
    // largest week fills the whole track: regular = 1000 - 200 - 100
    expect(a.regular).toBeCloseTo(70);
    expect(a.perDiem).toBeCloseTo(20);
    expect(a.agency).toBeCloseTo(10);
    expect(a.regular + a.perDiem + a.agency).toBeCloseTo(100);
    // the half-size week fills half of it
    expect(b.regular).toBeCloseTo(25);
    expect(b.agency).toBeCloseTo(25);
    expect(b.regular + b.perDiem + b.agency).toBeCloseTo(50);
  });

  it("keeps the weeks in the order given", () => {
    const bars = weekBars([week("2026-11-16", 10), week("2026-11-23", 20)]);
    expect(bars.map((b) => b.weekStart)).toEqual(["2026-11-16", "2026-11-23"]);
  });

  it("a zero week has zero widths", () => {
    const bars = weekBars([week("2026-11-16", 0), week("2026-11-23", 300)]);
    expect(bars[0]).toMatchObject({ regular: 0, perDiem: 0, agency: 0 });
    expect(bars[1].regular).toBeCloseTo(100);
  });

  it("no NaN when every week is zero, and none for no weeks", () => {
    const bars = weekBars([week("2026-11-16", 0), week("2026-11-23", 0)]);
    for (const b of bars) {
      expect(b.regular).toBe(0);
      expect(b.perDiem).toBe(0);
      expect(b.agency).toBe(0);
    }
    expect(weekBars([])).toEqual([]);
  });

  it("never gives a negative regular segment", () => {
    const [b] = weekBars([week("2026-11-16", 100, 60, 60)]);
    expect(b.regular).toBeGreaterThanOrEqual(0);
  });
});

describe("costFigure", () => {
  it("a unit with no current schedule is a dash", () => {
    expect(costFigure(null)).toEqual({ kind: "dash" });
  });
  it("nothing costed and something uncosted asks for rates, never $0", () => {
    expect(
      costFigure({ total: 0, uncosted: { staffCount: 2, hours: 48 } }),
    ).toEqual({ kind: "add-rates" });
  });
  it("an empty schedule is a dash", () => {
    expect(
      costFigure({ total: 0, uncosted: { staffCount: 0, hours: 0 } }),
    ).toEqual({ kind: "dash" });
  });
  it("an absent cost (undefined) reads like no schedule, not an error", () => {
    expect(costFigure(undefined)).toEqual({ kind: "dash" });
  });
  it("a total above zero that rounds to $0 reads under $1, never $0", () => {
    expect(
      costFigure({ total: 0.3, uncosted: { staffCount: 0, hours: 0 } }),
    ).toEqual({ kind: "amount", text: "under $1" });
    expect(
      costFigure({ total: 0.5, uncosted: { staffCount: 0, hours: 0 } }),
    ).toEqual({ kind: "amount", text: "$1" });
  });
  it("a known total is whole dollars", () => {
    expect(
      costFigure({ total: 12480.4, uncosted: { staffCount: 0, hours: 0 } }),
    ).toEqual({ kind: "amount", text: formatDollars(12480.4) });
    expect(formatDollars(12480.4)).toBe("$12,480");
  });
});

describe("overtimePremiumLine", () => {
  it("names the premium in whole dollars", () => {
    expect(overtimePremiumLine(1240)).toBe("$1,240 overtime premium");
  });
  it("says there is none when it rounds to $0", () => {
    expect(overtimePremiumLine(0)).toBe("No overtime premium");
    expect(overtimePremiumLine(0.3)).toBe("No overtime premium");
  });
  it("does not claim there is none while some hours are uncosted", () => {
    expect(overtimePremiumLine(0, 24)).toBeNull();
    expect(overtimePremiumLine(0.3, 8)).toBeNull();
    // a real premium is still shown, and no uncosted hours still says none
    expect(overtimePremiumLine(1240, 24)).toBe("$1,240 overtime premium");
    expect(overtimePremiumLine(0, 0)).toBe("No overtime premium");
  });
});
