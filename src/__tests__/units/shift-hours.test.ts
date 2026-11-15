import { describe, it, expect } from "vitest";
import { shiftHours, validateShiftTimes } from "@/lib/units/shift-hours";

describe("shiftHours", () => {
  it("07:00 to 19:00 is 12 hours", () => {
    expect(shiftHours("07:00", "19:00")).toBe(12);
  });

  it("an end earlier than the start means the shift ends the next day", () => {
    expect(shiftHours("19:00", "07:00")).toBe(12);
    expect(shiftHours("23:00", "01:00")).toBe(2);
  });

  it("keeps half hours and quarter hours", () => {
    expect(shiftHours("07:00", "15:30")).toBe(8.5);
    expect(shiftHours("07:00", "11:15")).toBe(4.25);
  });

  it("equal start and end is 0 (and is rejected by validateShiftTimes)", () => {
    expect(shiftHours("07:00", "07:00")).toBe(0);
  });
});

describe("validateShiftTimes", () => {
  it("accepts a normal and an overnight shift", () => {
    expect(validateShiftTimes("07:00", "19:00")).toBeNull();
    expect(validateShiftTimes("19:00", "07:00")).toBeNull();
  });

  it("rejects equal start and end", () => {
    expect(validateShiftTimes("07:00", "07:00")).toBe(
      "Start and end time cannot be the same.",
    );
  });

  it("rejects a missing or malformed time", () => {
    expect(validateShiftTimes("", "19:00")).toBe("Enter times as HH:MM.");
    expect(validateShiftTimes("07:00", "7pm")).toBe("Enter times as HH:MM.");
    expect(validateShiftTimes("24:00", "07:00")).toBe("Enter times as HH:MM.");
    expect(validateShiftTimes("07:60", "08:00")).toBe("Enter times as HH:MM.");
    expect(validateShiftTimes(undefined, "08:00")).toBe(
      "Enter times as HH:MM.",
    );
  });
});
