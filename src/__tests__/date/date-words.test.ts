import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { entryWords } from "@/lib/audit/words";
import { composeLeaveCancelled } from "@/lib/notifications/notify";
import {
  datesInWords,
  formatDateRange,
  formatDay,
  formatDayRange,
  formatStamp,
} from "@/lib/date/display";

describe("one way to write a date", () => {
  it("a day, and a period with the year that belongs to it", () => {
    expect(formatDay("2027-01-16")).toBe("Sat, Jan 16");
    expect(formatDateRange("2027-01-04", "2027-01-31")).toBe(
      "Jan 4 – Jan 31, 2027",
    );
    // Across the year end each date has its own year.
    expect(formatDateRange("2026-12-21", "2027-01-17")).toBe(
      "Dec 21, 2026 – Jan 17, 2027",
    );
    expect(formatDateRange("2027-01-04", "2027-01-04")).toBe("Jan 4, 2027");
  });

  it("the days of a leave, with their weekdays; one day is not a range", () => {
    expect(formatDayRange("2027-01-04", "2027-01-06")).toBe(
      "Mon, Jan 4 – Wed, Jan 6",
    );
    expect(formatDayRange("2027-01-04", "2027-01-04")).toBe("Mon, Jan 4");
    expect(formatDayRange("2027-01-04", "2027-01-06", true)).toBe(
      "Mon, Jan 4 – Wed, Jan 6, 2027",
    );
    expect(formatDayRange("2026-12-30", "2027-01-02", true)).toBe(
      "Wed, Dec 30, 2026 – Sat, Jan 2, 2027",
    );
  });

  it("the change log writes one day once, and a range with a dash", () => {
    const words = (text: string) => entryWords(text, () => undefined);
    expect(words("Leave approved (vacation, 2026-12-28 to 2026-12-28)")).toBe(
      "Leave approved (vacation, Mon, Dec 28, 2026)",
    );
    expect(words("vacation from 2027-01-04 to 2027-01-06")).toBe(
      "vacation, Mon, Jan 4 – Wed, Jan 6, 2027",
    );
    expect(words("Put back on Night Shift on 2027-01-08")).toBe(
      "Put back on Night Shift on Fri, Jan 8, 2027",
    );
  });

  it("the message of a cancelled leave", () => {
    const { body } = composeLeaveCancelled({
      staffId: "s",
      startDate: "2027-01-04",
      endDate: "2027-01-06",
      reason: "Trip off.",
      backOn: [],
      notPutBack: [],
    });
    expect(body).toBe(
      "Your leave for Mon, Jan 4 – Wed, Jan 6 was cancelled. Reason: Trip off.",
    );
  });

  it("a stored time, without seconds", () => {
    const text = formatStamp("2026-12-24T01:53:16");
    expect(text).toBe("Dec 24, 2026, 1:53 AM");
    expect(formatStamp(null)).toBe("—");
  });

  it("dates inside a message that is already stored", () => {
    expect(datesInWords("MedSurg: 2027-01-04 – 2027-01-31")).toBe(
      "MedSurg: Jan 4 – Jan 31, 2027",
    );
    expect(datesInWords("2026-12-30 to 2027-01-02. Denied: short")).toBe(
      "Dec 30, 2026 – Jan 2, 2027. Denied: short",
    );
    expect(datesInWords("Night Shift on 2027-02-20 (ICU)")).toBe(
      "Night Shift on Sat, Feb 20 (ICU)",
    );
    expect(datesInWords("2027-03-01 ↔ your shift")).toBe(
      "Mon, Mar 1 ↔ your shift",
    );
  });

  it("no page writes a date its own way, or as it is stored", () => {
    const own = ["app", "components"].flatMap((dir) => {
      const root = join(process.cwd(), "src", dir);
      return readdirSync(root, { recursive: true, encoding: "utf8" })
        .filter((f) => f.endsWith(".tsx"))
        .filter((f) =>
          /\?\.toLocale(Date|Time)?String\(|"[^"]*MMMM d|Dates\.slice\([^)]*\)\.join/.test(
            readFileSync(join(root, f), "utf8"),
          ),
        );
    });
    expect(own).toEqual([]);
  });
});
