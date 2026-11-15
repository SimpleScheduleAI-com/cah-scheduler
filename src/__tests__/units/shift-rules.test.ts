import { describe, it, expect } from "vitest";
import {
  addableShiftTypes,
  isLastActiveShift,
  defaultCountsTowardStaffing,
  defaultRequiredStaffCount,
  type ShiftType,
} from "@/lib/units/shift-rules";

const shifts = [
  { id: "a", isActive: true },
  { id: "b", isActive: true },
  { id: "c", isActive: false },
];

describe("isLastActiveShift", () => {
  it("is false while the unit has two active shifts", () => {
    expect(isLastActiveShift("a", shifts)).toBe(false);
    expect(isLastActiveShift("b", shifts)).toBe(false);
  });

  it("is true for the only active shift", () => {
    const one = [
      { id: "a", isActive: true },
      { id: "c", isActive: false },
    ];
    expect(isLastActiveShift("a", one)).toBe(true);
  });

  it("is false for an inactive shift, so it can always be deleted", () => {
    const one = [
      { id: "a", isActive: true },
      { id: "c", isActive: false },
    ];
    expect(isLastActiveShift("c", one)).toBe(false);
  });

  it("is false for an id that is not in the list", () => {
    expect(isLastActiveShift("zzz", shifts)).toBe(false);
  });
});

describe("new shift defaults", () => {
  it("on-call does not count toward staffing, the others do", () => {
    expect(defaultCountsTowardStaffing("on_call")).toBe(false);
    expect(defaultCountsTowardStaffing("day")).toBe(true);
    expect(defaultCountsTowardStaffing("night")).toBe(true);
    expect(defaultCountsTowardStaffing("evening")).toBe(true);
  });

  it("uses the same staff count as the default shifts", () => {
    expect(defaultRequiredStaffCount("day")).toBe(4);
    expect(defaultRequiredStaffCount("night")).toBe(3);
    expect(defaultRequiredStaffCount("evening")).toBe(3);
    expect(defaultRequiredStaffCount("on_call")).toBe(3);
  });
});

describe("addableShiftTypes", () => {
  const shift = (id: string, shiftType: ShiftType, isActive = true) => ({
    id,
    shiftType,
    isActive,
  });

  it("offers both types to a unit with no shifts", () => {
    expect(addableShiftTypes([])).toEqual(["day", "night"]);
  });

  it("offers only a type the unit has no ACTIVE shift of", () => {
    expect(addableShiftTypes([shift("a", "day")])).toEqual(["night"]);
    expect(
      addableShiftTypes([shift("a", "day"), shift("b", "night", false)]),
    ).toEqual(["night"]);
    expect(
      addableShiftTypes([shift("a", "day", false), shift("b", "night")]),
    ).toEqual(["day"]);
  });

  it("offers nothing when a day and a night shift are active", () => {
    expect(addableShiftTypes([shift("a", "day"), shift("b", "night")])).toEqual(
      [],
    );
  });

  it("ignores evening and on-call shifts", () => {
    expect(
      addableShiftTypes([shift("a", "evening"), shift("b", "on_call")]),
    ).toEqual(["day", "night"]);
  });

  it("leaves one shift out when it is the one being edited", () => {
    const both = [shift("a", "day"), shift("b", "night")];
    expect(addableShiftTypes(both, "a")).toEqual(["day"]);
  });
});
