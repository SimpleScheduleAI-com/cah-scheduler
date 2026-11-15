import { describe, it, expect } from "vitest";
import { gridHeaders } from "@/lib/schedules/grid-headers";

describe("gridHeaders", () => {
  it("takes the times from the schedule's own day and night shifts", () => {
    expect(
      gridHeaders([
        { shiftType: "day", startTime: "06:00", endTime: "18:00" },
        { shiftType: "night", startTime: "18:00", endTime: "06:00" },
      ]),
    ).toEqual({
      day: "Day Shift (06:00-18:00)",
      night: "Night Shift (18:00-06:00)",
    });
  });

  it("falls back to the standard text when a schedule has no such shift or no times", () => {
    const standard = {
      day: "Day Shift (07:00-19:00)",
      night: "Night Shift (19:00-07:00)",
    };
    expect(gridHeaders([])).toEqual(standard);
    expect(gridHeaders([{ shiftType: "day" }])).toEqual(standard);
    expect(
      gridHeaders([
        { shiftType: "night", startTime: "20:00", endTime: "08:00" },
      ]),
    ).toEqual({ ...standard, night: "Night Shift (20:00-08:00)" });
  });
});
