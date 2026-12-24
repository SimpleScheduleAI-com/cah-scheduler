import { describe, expect, it } from "vitest";
import { printedStatus, scheduleHeading } from "@/lib/schedules/heading";

const s = (status: string) => ({
  status,
  startDate: "2026-12-28",
  endDate: "2027-01-24",
});

describe("what is said over a schedule's name", () => {
  it("a draft is a draft, whenever it starts", () => {
    for (const today of ["2026-12-24", "2027-01-02", "2027-03-01"])
      expect(scheduleHeading(s("draft"), today)).toBe(
        "Draft, nurses cannot see it yet",
      );
  });
  it("a published one is current only while its dates hold today", () => {
    expect(scheduleHeading(s("published"), "2026-12-27")).toBe(
      "Coming schedule",
    );
    expect(scheduleHeading(s("published"), "2026-12-28")).toBe(
      "Current schedule",
    );
    expect(scheduleHeading(s("published"), "2027-01-24")).toBe(
      "Current schedule",
    );
    expect(scheduleHeading(s("published"), "2027-01-25")).toBe("Past schedule");
    expect(scheduleHeading(s("archived"), "2027-01-02")).toBe(
      "Archived schedule",
    );
  });
  it("on paper the status is words", () => {
    expect(printedStatus("draft")).toBe("Draft, not published");
    expect(printedStatus("published")).toBe("Published");
  });
});
