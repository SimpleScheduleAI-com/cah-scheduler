import { describe, it, expect } from "vitest";
import { tiersForUnit } from "@/lib/units/band-tiers";

const band = (
  unit: string,
  color: "blue" | "green" | "yellow" | "red",
  isActive = true,
) => ({ unit, color, isActive });

describe("tiersForUnit", () => {
  const bands = [
    band("ICU", "blue"),
    band("ICU", "green"),
    band("ICU", "yellow"),
    band("Med-Surg", "blue"),
    band("Med-Surg", "green"),
    band("Med-Surg", "yellow"),
    band("Med-Surg", "red"),
  ];

  it("offers only the tiers the unit has a band for (the sample ICU has no red)", () => {
    expect(tiersForUnit(bands, "ICU")).toEqual(["blue", "green", "yellow"]);
    expect(tiersForUnit(bands, "Med-Surg")).toEqual([
      "blue",
      "green",
      "yellow",
      "red",
    ]);
  });

  it("ignores inactive bands and other units' bands", () => {
    expect(tiersForUnit([band("ICU", "red", false)], "ICU")).toEqual([]);
    expect(tiersForUnit(bands, "Surgery")).toEqual([]);
  });

  it("keeps the tier already on the shift so an old setting still shows", () => {
    expect(tiersForUnit(bands, "ICU", "red")).toEqual([
      "blue",
      "green",
      "yellow",
      "red",
    ]);
  });
});
