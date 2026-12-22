import { describe, it, expect } from "vitest";
import {
  countPreferenceFlags,
  leaveNightsNote,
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
