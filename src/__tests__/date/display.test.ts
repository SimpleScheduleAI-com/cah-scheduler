import { describe, it, expect, afterEach } from "vitest";
import { formatDateOnly } from "@/lib/date/display";

const ORIGINAL_TZ = process.env.TZ;
afterEach(() => {
  if (ORIGINAL_TZ === undefined) delete process.env.TZ;
  else process.env.TZ = ORIGINAL_TZ;
});

describe("formatDateOnly", () => {
  it("prints the stored day, with or without the year", () => {
    expect(formatDateOnly("2026-11-16")).toBe("Nov 16");
    expect(formatDateOnly("2026-11-16", true)).toBe("Nov 16, 2026");
    expect(formatDateOnly("2027-01-03")).toBe("Jan 3");
  });

  it("prints the same day in every time zone (new Date('YYYY-MM-DD') shows the day before west of UTC)", () => {
    for (const tz of [
      "America/Chicago",
      "America/Los_Angeles",
      "Pacific/Auckland",
      "UTC",
    ]) {
      process.env.TZ = tz;
      expect(formatDateOnly("2026-11-16"), tz).toBe("Nov 16");
      expect(formatDateOnly("2026-12-27", true), tz).toBe("Dec 27, 2026");
    }
  });
});
