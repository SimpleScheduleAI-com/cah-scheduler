import { describe, expect, it } from "vitest";
import { openingYear, yearButtons } from "@/lib/holidays/holiday-years";

describe("the Holidays page's year", () => {
  it("opens on the year of the next holiday to come", () => {
    const list = ["2027-01-01", "2027-12-25"];
    expect(openingYear(list, "2026-12-24")).toBe(2027);
    expect(openingYear(["2026-12-25", ...list], "2026-12-24")).toBe(2026);
    expect(openingYear(["2026-12-25", ...list], "2026-12-26")).toBe(2027);
  });
  it("with none to come, opens on this year", () => {
    expect(openingYear([], "2026-12-24")).toBe(2026);
    expect(openingYear(["2025-12-25"], "2026-12-24")).toBe(2026);
  });
  it("shows each year once, in order, and offers the one after the last", () => {
    expect(yearButtons([2027, 2027], 2026)).toEqual({
      years: [2026, 2027],
      next: 2028,
    });
    expect(yearButtons([2027], 2027)).toEqual({ years: [2027], next: 2028 });
  });
});
