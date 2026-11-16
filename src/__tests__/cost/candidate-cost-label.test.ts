import { describe, it, expect } from "vitest";
import { candidateCostLabel } from "@/lib/cost/format";

describe("candidateCostLabel", () => {
  it("shows whole dollars for straight time", () => {
    expect(candidateCostLabel({ estimatedCost: 504, overtimeHours: 0 })).toBe(
      "$504",
    );
  });

  it("adds the overtime hours, without a trailing .0", () => {
    expect(candidateCostLabel({ estimatedCost: 756, overtimeHours: 8 })).toBe(
      "$756 (8 h at overtime)",
    );
  });

  it("shows one decimal for part hours", () => {
    expect(candidateCostLabel({ estimatedCost: 700, overtimeHours: 2.5 })).toBe(
      "$700 (2.5 h at overtime)",
    );
  });

  it("uses thousands separators", () => {
    expect(
      candidateCostLabel({ estimatedCost: 1234.4, overtimeHours: 0 }),
    ).toBe("$1,234");
  });

  it("says No rate only when the cost is explicitly null", () => {
    expect(candidateCostLabel({ estimatedCost: null, overtimeHours: 0 })).toBe(
      "No rate",
    );
    expect(candidateCostLabel({ estimatedCost: null })).toBe("No rate");
  });

  it("shows nothing when the field is absent (a row stored before this change)", () => {
    expect(candidateCostLabel({})).toBeNull();
    expect(candidateCostLabel({ overtimeHours: 0 })).toBeNull();
    expect(candidateCostLabel({ estimatedCost: undefined })).toBeNull();
  });
});
