/**
 * An hourly rate is optional: blank is "unknown" (null), a number from 0 to
 * 500 is kept to the cent, anything else is refused with one plain message.
 * formatDollars shows whole dollars with thousands separators; formatRate
 * shows a rate with cents.
 */
import { describe, it, expect } from "vitest";
import {
  parseHourlyRate,
  MAX_HOURLY_RATE,
  HOURLY_RATE_ERROR,
} from "@/lib/cost/rate";
import { formatDollars, formatRate } from "@/lib/cost/format";

describe("parseHourlyRate", () => {
  it("treats blank, null and undefined as no rate", () => {
    for (const v of ["", "   ", null, undefined]) {
      expect(parseHourlyRate(v)).toEqual({ ok: true, rate: null });
    }
  });

  it("accepts numbers and numeric text", () => {
    expect(parseHourlyRate("42.5")).toEqual({ ok: true, rate: 42.5 });
    expect(parseHourlyRate(36)).toEqual({ ok: true, rate: 36 });
    expect(parseHourlyRate(0)).toEqual({ ok: true, rate: 0 });
    expect(parseHourlyRate(500)).toEqual({ ok: true, rate: 500 });
    expect(parseHourlyRate(" 24 ")).toEqual({ ok: true, rate: 24 });
  });

  it("accepts a leading $, spaces and thousands commas in text", () => {
    expect(parseHourlyRate("$42.50")).toEqual({ ok: true, rate: 42.5 });
    expect(parseHourlyRate(" $ 42.50 ")).toEqual({ ok: true, rate: 42.5 });
    expect(parseHourlyRate("$36")).toEqual({ ok: true, rate: 36 });
    // 1,042.50 is read as 1042.50 and is then above the 500 limit.
    expect(parseHourlyRate("1,042.50")).toEqual({
      ok: false,
      error: HOURLY_RATE_ERROR,
    });
    expect(parseHourlyRate("$1,042.50")).toEqual({
      ok: false,
      error: HOURLY_RATE_ERROR,
    });
  });

  it("still refuses anything else (misplaced commas, a second $, units, a bare $)", () => {
    for (const v of [
      "$",
      "$$42",
      "4,2.50",
      "1,04",
      ",500",
      "42,",
      "42/hr",
      "$42 an hour",
      "4 2",
      "1e2",
    ]) {
      expect(parseHourlyRate(v), v).toEqual({
        ok: false,
        error: HOURLY_RATE_ERROR,
      });
    }
  });

  it("rounds to the cent", () => {
    expect(parseHourlyRate(42.555)).toEqual({ ok: true, rate: 42.56 });
    expect(parseHourlyRate("30.004")).toEqual({ ok: true, rate: 30 });
  });

  it("refuses text, negatives and anything above 500", () => {
    expect(MAX_HOURLY_RATE).toBe(500);
    for (const v of ["abc", "12abc", -1, "-0.01", 501, "500.01", NaN, true]) {
      expect(parseHourlyRate(v)).toEqual({
        ok: false,
        error: "Hourly rate must be a number between 0 and 500.",
      });
    }
    expect(HOURLY_RATE_ERROR).toBe(
      "Hourly rate must be a number between 0 and 500.",
    );
  });
});

describe("money formatting", () => {
  it("formatDollars shows whole dollars with thousands separators", () => {
    expect(formatDollars(12480.4)).toBe("$12,480");
    expect(formatDollars(0)).toBe("$0");
    expect(formatDollars(1234567)).toBe("$1,234,567");
  });

  it("formatDollars never prints $NaN or -$0", () => {
    expect(formatDollars(NaN)).toBe("—");
    expect(formatDollars(Infinity)).toBe("—");
    expect(formatDollars(-Infinity)).toBe("—");
    expect(formatDollars(-0.3)).toBe("$0");
    expect(formatDollars(-0)).toBe("$0");
    expect(formatDollars(0.4)).toBe("$0");
    expect(formatDollars(-0.6)).toBe("-$1");
  });

  it("formatRate shows cents", () => {
    expect(formatRate(42.5)).toBe("$42.50");
    expect(formatRate(36)).toBe("$36.00");
  });
});
