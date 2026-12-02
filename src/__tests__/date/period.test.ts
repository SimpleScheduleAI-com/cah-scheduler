import { describe, it, expect } from "vitest";
import {
  earliestPeriodEnd,
  periodEndError,
  endBeforeStart,
} from "@/lib/date/period";

describe("earliestPeriodEnd", () => {
  it("is the day after the start date", () => {
    expect(earliestPeriodEnd("2026-12-07")).toBe("2026-12-08");
  });

  it("rolls over month, year and leap-day boundaries", () => {
    expect(earliestPeriodEnd("2026-12-31")).toBe("2027-01-01");
    expect(earliestPeriodEnd("2026-01-31")).toBe("2026-02-01");
    expect(earliestPeriodEnd("2028-02-28")).toBe("2028-02-29");
  });

  it("is the same in every time zone", () => {
    const original = process.env.TZ;
    try {
      for (const tz of ["America/Chicago", "Pacific/Auckland", "UTC"]) {
        process.env.TZ = tz;
        expect(earliestPeriodEnd("2026-03-07"), tz).toBe("2026-03-08");
      }
    } finally {
      if (original === undefined) delete process.env.TZ;
      else process.env.TZ = original;
    }
  });

  it("is undefined while no start date is chosen", () => {
    expect(earliestPeriodEnd("")).toBeUndefined();
  });
});

describe("periodEndError", () => {
  it("accepts an end date after the start date", () => {
    expect(periodEndError("2026-12-07", "2026-12-08")).toBeNull();
    expect(periodEndError("2026-12-07", "2027-01-17")).toBeNull();
  });

  it("refuses an end date equal to or before the start date", () => {
    const message = "The end date must be after the start date.";
    expect(periodEndError("2026-12-07", "2026-12-07")).toBe(message);
    expect(periodEndError("2026-12-07", "2026-12-06")).toBe(message);
  });

  it("says nothing while either date is missing", () => {
    expect(periodEndError("", "2026-12-07")).toBeNull();
    expect(periodEndError("2026-12-07", "")).toBeNull();
  });
});

describe("endBeforeStart", () => {
  it("is true only when both dates are set and the end is earlier", () => {
    expect(endBeforeStart("2026-12-07", "2026-12-06")).toBe(true);
    expect(endBeforeStart("2026-12-07", "2026-12-07")).toBe(false);
    expect(endBeforeStart("2026-12-07", "2026-12-08")).toBe(false);
    expect(endBeforeStart("", "2026-12-06")).toBe(false);
    expect(endBeforeStart("2026-12-07", "")).toBe(false);
  });
});
