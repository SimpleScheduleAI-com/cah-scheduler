/**
 * The flag for a night shift that ends on the first day of approved leave
 * (1.32.0; founder, 2026-12-22). A Staff Preference Match flag, so no rule is
 * added; it is shown to the manager and counted in no fairness figure (the
 * figures of a generated schedule are checked with and without it in
 * integration/night-before-leave.test.ts).
 */
import { describe, it, expect } from "vitest";
import { preferenceMatchRule } from "@/lib/engine/rules/preference-match";
import {
  compareFairness,
  fairnessFigures,
} from "@/lib/scenarios/fairness-order";
import { shownFigureOptions } from "@/lib/engine/scheduler/weekends-worked";
import type { StaffInfo } from "@/lib/engine/rules/types";
import {
  defaultUnitConfig,
  makeAssignment,
  makeContext,
  makeStaff,
} from "../helpers/context";

const kevin = makeStaff({ id: "k", firstName: "Kevin", lastName: "Turner" });
const night = makeAssignment({
  shiftId: "n12",
  staffId: "k",
  date: "2026-02-12",
  shiftType: "night",
  startTime: "19:00",
  endTime: "07:00",
});
const leave = (startDate: string, status = "approved") => ({
  staffId: "k",
  startDate,
  endDate: "2026-02-16",
  status,
});
const contextOf = (
  staff: StaffInfo = kevin,
  leaves = [leave("2026-02-13")],
  assignment = night,
) =>
  makeContext({
    assignments: [assignment],
    staffMap: new Map([[staff.id, staff]]),
    staffLeaves: leaves,
  });
const flags = (ctx: ReturnType<typeof contextOf>) =>
  preferenceMatchRule
    .evaluate(ctx)
    .filter((v) => v.description.includes("leave"));

describe("preference-match: a night that ends on the first day of approved leave", () => {
  it("one soft flag on that shift, in plain words, for a nurse with no preferences on file", () => {
    expect(flags(contextOf())).toEqual([
      expect.objectContaining({
        ruleId: "preference-match",
        ruleName: "Staff Preference Match",
        ruleType: "soft",
        kind: "night-before-leave",
        shiftId: "n12",
        staffId: "k",
        description:
          "Kevin Turner's night shift on 2026-02-12 ends at 7 a.m. on the first day of approved leave (2026-02-13)",
      }),
    ]);
  });

  it("the time is the shift's own end", () => {
    const at = (startTime: string, endTime: string, durationHours: number) =>
      flags(
        contextOf(kevin, undefined, {
          ...night,
          startTime,
          endTime,
          durationHours,
        }),
      )[0].description;
    expect(at("19:30", "07:30", 12)).toContain("ends at 7:30 a.m. on");
    expect(at("16:00", "00:30", 8.5)).toContain("ends at 12:30 a.m. on");
  });

  it("no flag without approved leave the next day, or for a day shift", () => {
    expect(flags(contextOf(kevin, []))).toEqual([]);
    expect(flags(contextOf(kevin, [leave("2026-02-13", "pending")]))).toEqual(
      [],
    );
    expect(flags(contextOf(kevin, [leave("2026-02-14")]))).toEqual([]);
    expect(
      flags(
        contextOf(kevin, undefined, {
          ...night,
          shiftType: "day",
          startTime: "07:00",
          endTime: "19:00",
        }),
      ),
    ).toEqual([]);
  });

  it("an on-call shift that runs past midnight into leave is flagged too", () => {
    const onCall = { ...night, shiftType: "on_call" };
    const found = flags(contextOf(kevin, undefined, onCall));
    expect(found).toHaveLength(1);
    expect(found[0].description).toContain("on-call shift on 2026-02-12");
  });

  it("the other flags of this rule carry no marker", () => {
    const wantsDays = {
      ...kevin,
      preferences: {
        preferredShift: "day",
        maxHoursPerWeek: 40,
        maxConsecutiveDays: 5,
        preferredDaysOff: [],
        avoidWeekends: false,
      },
    };
    const all = preferenceMatchRule.evaluate(contextOf(wantsDays));
    expect(all.map((v) => v.kind)).toEqual([undefined, "night-before-leave"]);
  });

  it("regular staff only", () => {
    for (const employmentType of ["full_time", "part_time", "float"])
      expect(flags(contextOf({ ...kevin, employmentType }))).toHaveLength(1);
    for (const employmentType of ["per_diem", "agency"])
      expect(flags(contextOf({ ...kevin, employmentType }))).toEqual([]);
  });

  it("no fairness figure counts it", () => {
    const figures = (ctx: ReturnType<typeof contextOf>) =>
      fairnessFigures(
        ctx.assignments,
        ctx.staffMap,
        shownFigureOptions({
          shifts: [{ date: "2026-02-02" }, { date: "2026-03-15" }],
          unitConfig: defaultUnitConfig,
        }),
      );
    const flagged = contextOf();
    const plain = contextOf(kevin, []);
    expect(flags(flagged)).toHaveLength(1);
    expect(flags(plain)).toEqual([]);
    expect(figures(flagged)).toEqual(figures(plain));
    expect(figures(flagged).unmetPreferences).toBe(0);
    expect(compareFairness(figures(flagged), figures(plain))).toBe(0);
  });
});
