import { describe, it, expect } from "vitest";
import {
  defaultHomeUnit,
  matchUnitName,
  resolveStaffUnits,
} from "@/lib/units/names";

describe("matchUnitName", () => {
  const units = ["Med-Surg", "ICU"];

  it("matches ignoring case and surrounding spaces, returning the stored name", () => {
    expect(matchUnitName(" icu ", units)).toBe("ICU");
    expect(matchUnitName("med-surg", units)).toBe("Med-Surg");
    expect(matchUnitName("ICU", units)).toBe("ICU");
  });

  it("prefers an exact stored name over an earlier case-insensitive match", () => {
    expect(matchUnitName("icu", ["ICU", "icu"])).toBe("icu");
    expect(matchUnitName(" icu ", ["ICU", "icu"])).toBe("icu");
    expect(matchUnitName("ICU", ["icu", "ICU"])).toBe("ICU");
    expect(matchUnitName("Icu", ["ICU", "icu"])).toBe("ICU");
  });

  it("returns null for a unit that is not there", () => {
    expect(matchUnitName("Surgery", units)).toBeNull();
  });

  it("returns null for a blank name, even when a stored name is blank", () => {
    expect(matchUnitName("", units)).toBeNull();
    expect(matchUnitName("   ", units)).toBeNull();
    expect(matchUnitName("", ["", "ICU"])).toBeNull();
  });
});

describe("defaultHomeUnit", () => {
  it("is the only unit when the hospital has exactly one", () => {
    expect(defaultHomeUnit(["Med-Surg"])).toBe("Med-Surg");
  });

  it("is none when there are several units (the manager must choose) or none", () => {
    expect(defaultHomeUnit(["Med-Surg", "ICU"])).toBeNull();
    expect(defaultHomeUnit([])).toBeNull();
  });
});

describe("resolveStaffUnits", () => {
  const units = ["Med-Surg", "ICU"];

  it("stores a matching name as the unit's own, for the home unit and each cross-trained one", () => {
    expect(
      resolveStaffUnits(
        { homeUnit: " icu ", crossTrainedUnits: ["med-surg", " MED-SURG "] },
        units,
      ),
    ).toEqual({ homeUnit: "ICU", crossTrainedUnits: ["Med-Surg"] });
  });

  it("leaves a value alone when it equals a stored name exactly", () => {
    expect(
      resolveStaffUnits(
        { homeUnit: "icu", crossTrainedUnits: ["icu", "ICU"] },
        ["ICU", "icu"],
      ),
    ).toEqual({ homeUnit: "icu", crossTrainedUnits: ["icu", "ICU"] });
  });

  it("accepts a value already stored for the nurse even when it names no unit", () => {
    expect(
      resolveStaffUnits(
        { homeUnit: "Surgery", crossTrainedUnits: ["PACU", "icu"] },
        units,
        { homeUnit: "Surgery", crossTrainedUnits: ["PACU"] },
      ),
    ).toEqual({ homeUnit: "Surgery", crossTrainedUnits: ["PACU", "ICU"] });
    expect(
      resolveStaffUnits({ homeUnit: "Oncology" }, units, {
        homeUnit: "Surgery",
      }),
    ).toEqual({ error: 'No unit named "Oncology". Add it under Units first.' });
  });

  it("refuses a name that matches no unit, naming it", () => {
    expect(resolveStaffUnits({ homeUnit: "Surgery" }, units)).toEqual({
      error: 'No unit named "Surgery". Add it under Units first.',
    });
    expect(
      resolveStaffUnits({ crossTrainedUnits: ["ICU", " PACU "] }, units),
    ).toEqual({ error: 'No unit named "PACU". Add it under Units first.' });
  });

  it("allows a blank or null home unit (float pool) and leaves out a field not sent", () => {
    expect(resolveStaffUnits({ homeUnit: "" }, units)).toEqual({
      homeUnit: null,
    });
    expect(resolveStaffUnits({ homeUnit: null }, units)).toEqual({
      homeUnit: null,
    });
    expect(resolveStaffUnits({}, units)).toEqual({});
  });
});
