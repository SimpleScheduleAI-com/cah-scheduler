import { describe, it, expect } from "vitest";
import {
  countPreferenceFlags,
  leaveNightsNote,
  preferenceFlagRows,
} from "@/lib/schedules/preference-flags";

const preference = {
  ruleId: "preference-match",
  ruleName: "Staff Preference Match",
};
const beforeLeave = { ...preference, kind: "night-before-leave" as const };
const overtime = { ruleId: "overtime-v2", ruleName: "Overtime" };

describe("countPreferenceFlags", () => {
  it("a night that ends on leave is counted by itself, never as a preference mismatch", () => {
    expect(
      countPreferenceFlags([preference, beforeLeave, overtime, preference]),
    ).toEqual({ mismatches: 2, nightsBeforeLeave: 1 });
    expect(countPreferenceFlags([beforeLeave])).toEqual({
      mismatches: 0,
      nightsBeforeLeave: 1,
    });
    expect(countPreferenceFlags([])).toEqual({
      mismatches: 0,
      nightsBeforeLeave: 0,
    });
  });
});

describe("leaveNightsNote", () => {
  it("one plain sentence, singular and plural, none for 0", () => {
    expect(leaveNightsNote(0)).toBeNull();
    expect(leaveNightsNote(1)).toMatch(
      /^1 shift ends on the first day of a nurse's approved leave: /,
    );
    expect(leaveNightsNote(2)).toMatch(
      /^2 shifts end on the first day of a nurse's approved leave: /,
    );
  });
});

describe("preferenceFlagRows (1.38.0)", () => {
  const flags = [preference, preference, preference, beforeLeave, overtime];
  it("the cards' two counts have a row each, never added together; the rule's other flags have rows of their own", () => {
    expect(preferenceFlagRows(flags, 1, 1)).toEqual([
      { label: "Unmet preferences", count: 1 },
      { label: "Weekend days off that gave way", count: 1 },
      { label: "Days in a row past a nurse's own limit", count: 1 },
      { label: "Shifts ending on the first day of leave", count: 1 },
    ]);
    expect(preferenceFlagRows(flags, 0, 3)).toEqual([
      { label: "Weekend days off that gave way", count: 3 },
      { label: "Shifts ending on the first day of leave", count: 1 },
    ]);
  });
  it("adds up to the flags even when the count is from a moment before", () => {
    expect(preferenceFlagRows(flags, 2, 9).map((r) => r.count)).toEqual([
      2, 1, 1,
    ]);
    expect(preferenceFlagRows([overtime], 0, 0)).toEqual([]);
  });
});
