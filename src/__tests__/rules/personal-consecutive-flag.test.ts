/**
 * The flag for days in a row above a nurse's own limit (founder, 2026-12-02).
 * Her own limit is a preference, so working past it is a Staff Preference
 * Match flag, never a compliance issue; the hospital's limit stays the hard
 * rule (max-consecutive.test.ts).
 */
import { describe, it, expect } from "vitest";
import { preferenceMatchRule } from "@/lib/engine/rules/preference-match";
import { maxConsecutiveRule } from "@/lib/engine/rules/max-consecutive";
import { makeContext, makeAssignment, makeStaff } from "../helpers/context";

const ownLimit = (maxConsecutiveDays: number) => ({
  preferredShift: "any",
  maxHoursPerWeek: 40,
  maxConsecutiveDays,
  preferredDaysOff: [],
  avoidWeekends: false,
});
const day = (n: number) => `2026-02-${String(9 + n).padStart(2, "0")}`; // day(0) = Mon 9 Feb

function contextFor(
  limit: number | null,
  days: number[],
  prior: string[] = [],
) {
  const staff = makeStaff({
    id: "n",
    firstName: "Samuel",
    lastName: "Okafor",
    preferences: limit === null ? null : ownLimit(limit),
  });
  return makeContext({
    assignments: days.map((n) =>
      makeAssignment({
        id: `a${n}`,
        shiftId: `s${n}`,
        staffId: "n",
        date: day(n),
      }),
    ),
    staffMap: new Map([["n", staff]]),
    priorAssignments: prior.map((date) => ({
      staffId: "n",
      date,
      startTime: "07:00",
      endTime: "19:00",
      durationHours: 12,
      shiftType: "day",
      unit: "ICU",
      outside: true,
    })),
  });
}
const runFlags = (ctx: ReturnType<typeof makeContext>) =>
  preferenceMatchRule
    .evaluate(ctx)
    .filter((v) => v.description.includes("days in a row"));

describe("preference-match: days in a row above the nurse's own limit", () => {
  it("no flag at her limit", () => {
    expect(runFlags(contextFor(3, [0, 1, 2]))).toEqual([]);
  });

  it("flags the fourth day at a limit of 3, on that day's shift, as a soft flag", () => {
    const flags = runFlags(contextFor(3, [0, 1, 2, 3]));
    expect(flags).toHaveLength(1);
    expect(flags[0]).toMatchObject({
      ruleId: "preference-match",
      ruleType: "soft",
      staffId: "n",
      shiftId: "s3",
    });
    expect(flags[0].description).toBe(
      "Samuel Okafor works 4 days in a row (2026-02-09 to 2026-02-12); own limit is 3",
    );
    expect(flags[0].penaltyScore).toBeGreaterThan(0);
  });

  it("flags every day past her limit: the fourth and the fifth", () => {
    const flags = runFlags(contextFor(3, [0, 1, 2, 3, 4]));
    expect(flags.map((f) => f.shiftId)).toEqual(["s3", "s4"]);
    expect(flags[1].description).toContain("works 5 days in a row");
  });

  it("a day off starts the count again", () => {
    expect(runFlags(contextFor(3, [0, 1, 2, 4, 5, 6]))).toEqual([]);
  });

  it("no flag for a nurse with no preferences, or whose own limit is the hospital's", () => {
    expect(runFlags(contextFor(null, [0, 1, 2, 3, 4]))).toEqual([]);
    expect(runFlags(contextFor(5, [0, 1, 2, 3, 4]))).toEqual([]);
  });

  it("days she works in another schedule extend the run, and only this schedule's days are flagged", () => {
    // Sat and Sun before the schedule, then Mon and Tue in it: Tuesday is her fourth day.
    const flags = runFlags(contextFor(3, [0, 1], ["2026-02-07", "2026-02-08"]));
    expect(flags.map((f) => f.shiftId)).toEqual(["s1"]);
    expect(flags[0].description).toContain(
      "works 4 days in a row (2026-02-07 to 2026-02-10)",
    );
  });

  it("it is never a compliance issue: the hard rule still looks only at the hospital's limit", () => {
    const ctx = contextFor(3, [0, 1, 2, 3, 4]);
    expect(
      maxConsecutiveRule.evaluate({
        ...ctx,
        ruleParameters: { maxConsecutiveDays: 5 },
      }),
    ).toEqual([]);
  });

  it("the hard rule never flags the first day of a run, whatever limit is stored (a cleared field stores 0)", () => {
    const one = contextFor(null, [0]);
    const two = contextFor(null, [0, 1]);
    const at = (ctx: ReturnType<typeof contextFor>, limit: number) =>
      maxConsecutiveRule
        .evaluate({ ...ctx, ruleParameters: { maxConsecutiveDays: limit } })
        .map((v) => v.shiftId);
    expect(at(one, 0)).toEqual([]);
    expect(at(two, 0)).toEqual(["s1"]);
  });
});
