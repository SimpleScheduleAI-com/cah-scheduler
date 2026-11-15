import { describe, it, expect } from "vitest";
import { isQualifiedForUnit } from "@/lib/staffing/unit-qualification";

describe("isQualifiedForUnit", () => {
  it("is true for the home unit", () => {
    expect(
      isQualifiedForUnit({ homeUnit: "ICU", crossTrainedUnits: [] }, "ICU"),
    ).toBe(true);
  });

  it("is true for a cross-trained unit", () => {
    expect(
      isQualifiedForUnit(
        { homeUnit: "ICU", crossTrainedUnits: ["Med-Surg"] },
        "Med-Surg",
      ),
    ).toBe(true);
  });

  it("is false for a unit that is neither", () => {
    expect(
      isQualifiedForUnit(
        { homeUnit: "ICU", crossTrainedUnits: ["Med-Surg"] },
        "ER",
      ),
    ).toBe(false);
  });

  it("a float nurse (no home unit) qualifies only for her cross-trained units", () => {
    const floater = { homeUnit: null, crossTrainedUnits: ["ICU", "ER"] };
    expect(isQualifiedForUnit(floater, "ICU")).toBe(true);
    expect(isQualifiedForUnit(floater, "ER")).toBe(true);
    expect(isQualifiedForUnit(floater, "Med-Surg")).toBe(false);
  });

  it("a float nurse with no cross-training qualifies nowhere", () => {
    expect(
      isQualifiedForUnit({ homeUnit: null, crossTrainedUnits: [] }, "ICU"),
    ).toBe(false);
  });

  it("compares unit names as stored (exact)", () => {
    expect(
      isQualifiedForUnit({ homeUnit: "ICU", crossTrainedUnits: [] }, "icu"),
    ).toBe(false);
  });
});
