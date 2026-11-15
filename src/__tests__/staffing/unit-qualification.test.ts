import { describe, it, expect } from "vitest";
import {
  isQualifiedForUnit,
  canWorkInUnit,
  isUnschedulable,
  resolveQualificationUnits,
} from "@/lib/staffing/unit-qualification";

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

describe("canWorkInUnit", () => {
  const rn = {
    employmentType: "full_time",
    homeUnit: "ICU",
    crossTrainedUnits: [],
  };

  it("follows isQualifiedForUnit for staff on the payroll", () => {
    expect(canWorkInUnit(rn, "ICU")).toBe(true);
    expect(canWorkInUnit(rn, "Med-Surg")).toBe(false);
  });

  it("exempts agency staff, who carry no home unit", () => {
    expect(
      canWorkInUnit(
        { employmentType: "agency", homeUnit: null, crossTrainedUnits: [] },
        "Med-Surg",
      ),
    ).toBe(true);
  });
});

describe("isUnschedulable", () => {
  it("is true for a non-agency nurse with no home unit and no cross-trained unit", () => {
    expect(
      isUnschedulable({
        employmentType: "float",
        homeUnit: null,
        crossTrainedUnits: [],
      }),
    ).toBe(true);
    expect(
      isUnschedulable({
        employmentType: "full_time",
        homeUnit: "  ",
        crossTrainedUnits: ["", " "],
      }),
    ).toBe(true);
  });

  it("is false with a home unit, or with any cross-trained unit", () => {
    expect(
      isUnschedulable({
        employmentType: "full_time",
        homeUnit: "ICU",
        crossTrainedUnits: [],
      }),
    ).toBe(false);
    expect(
      isUnschedulable({
        employmentType: "float",
        homeUnit: null,
        crossTrainedUnits: ["ICU"],
      }),
    ).toBe(false);
  });

  it("is false for agency staff", () => {
    expect(
      isUnschedulable({
        employmentType: "agency",
        homeUnit: null,
        crossTrainedUnits: [],
      }),
    ).toBe(false);
  });
});

describe("resolveQualificationUnits", () => {
  it("resolves stored units to the unit table's own names and drops what names no unit", () => {
    expect(
      resolveQualificationUnits(
        { homeUnit: "icu", crossTrainedUnits: ["med-surg", "Gone"] },
        ["ICU", "Med-Surg"],
      ),
    ).toEqual({ homeUnit: "ICU", crossTrainedUnits: ["Med-Surg"] });
    expect(
      resolveQualificationUnits({ homeUnit: "Gone", crossTrainedUnits: null }, [
        "ICU",
      ]),
    ).toEqual({ homeUnit: null, crossTrainedUnits: [] });
  });
});
