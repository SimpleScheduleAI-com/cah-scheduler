import { describe, it, expect } from "vitest";
import { canBeCharge, canSupervise } from "@/lib/staffing/qualifications";

describe("canBeCharge", () => {
  it("accepts an RN at Level 4 who is charge-qualified", () => {
    expect(
      canBeCharge({
        role: "RN",
        icuCompetencyLevel: 4,
        isChargeNurseQualified: true,
      }),
    ).toBe(true);
  });

  it("rejects an LVN at Level 5 even when charge-qualified", () => {
    expect(
      canBeCharge({
        role: "LPN",
        icuCompetencyLevel: 5,
        isChargeNurseQualified: true,
      }),
    ).toBe(false);
  });

  it("rejects an RN below Level 4", () => {
    expect(
      canBeCharge({
        role: "RN",
        icuCompetencyLevel: 3,
        isChargeNurseQualified: true,
      }),
    ).toBe(false);
  });

  it("rejects an RN at Level 5 who is not charge-qualified", () => {
    expect(
      canBeCharge({
        role: "RN",
        icuCompetencyLevel: 5,
        isChargeNurseQualified: false,
      }),
    ).toBe(false);
  });

  it("rejects missing staff", () => {
    expect(canBeCharge(undefined)).toBe(false);
    expect(canBeCharge(null)).toBe(false);
  });
});

describe("canSupervise", () => {
  it("accepts an RN at Level 4", () => {
    expect(canSupervise({ role: "RN", icuCompetencyLevel: 4 })).toBe(true);
  });

  it("rejects an LVN at Level 5", () => {
    expect(canSupervise({ role: "LPN", icuCompetencyLevel: 5 })).toBe(false);
  });

  it("honours a higher minimum level", () => {
    expect(canSupervise({ role: "RN", icuCompetencyLevel: 4 }, 5)).toBe(false);
    expect(canSupervise({ role: "RN", icuCompetencyLevel: 5 }, 5)).toBe(true);
  });

  it("rejects missing staff", () => {
    expect(canSupervise(null)).toBe(false);
    expect(canSupervise(undefined)).toBe(false);
  });
});
