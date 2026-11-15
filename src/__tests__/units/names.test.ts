import { describe, it, expect } from "vitest";
import { matchUnitName } from "@/lib/units/names";

describe("matchUnitName", () => {
  const units = ["Med-Surg", "ICU"];

  it("matches ignoring case and surrounding spaces, returning the stored name", () => {
    expect(matchUnitName(" icu ", units)).toBe("ICU");
    expect(matchUnitName("med-surg", units)).toBe("Med-Surg");
    expect(matchUnitName("ICU", units)).toBe("ICU");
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
