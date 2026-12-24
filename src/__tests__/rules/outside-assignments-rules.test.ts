/**
 * The per-nurse rules count outside assignments (other schedules' working
 * assignments, design 7.5) and report only against the schedule being checked.
 * Pure rule tests: hand-built contexts. The database-backed cases (overlap
 * message, rest and 60 hours across units and across the boundary) are in
 * src/__tests__/engine/outside-assignments.test.ts.
 */
// No database queries here, but imported modules open @/db: an empty scratch file.
import "../helpers/empty-scratch-db";
import { describe, it, expect } from "vitest";
import { maxConsecutiveRule } from "@/lib/engine/rules/max-consecutive";
import { restHoursRule } from "@/lib/engine/rules/rest-hours";
import { noOverlappingShiftsRule } from "@/lib/engine/rules/no-overlapping-shifts";
import { overtimeRulesV2 } from "@/lib/engine/rules/overtime-v2";
import {
  consecutiveWeekendRule,
  weekendCountRule,
} from "@/lib/engine/rules/weekend-holiday-fairness";
import type { PriorAssignmentInfo } from "@/lib/engine/rules/types";
import {
  makeAssignment,
  makeContext,
  makeShift,
  makeStaff,
} from "../helpers/context";

const staff = makeStaff({ id: "s1", fte: 1.0 });
const staffMap = new Map([["s1", staff]]);
// Two weeks: Monday 2026-03-02 to Sunday 2026-03-15.
const START = "2026-03-02";
const END = "2026-03-15";

function outside(
  date: string,
  opts: Partial<PriorAssignmentInfo> = {},
): PriorAssignmentInfo {
  return {
    staffId: "s1",
    date,
    startTime: "07:00",
    endTime: "19:00",
    durationHours: 12,
    shiftType: "day",
    unit: "ICU",
    outside: true,
    shiftName: "Day Shift",
    window: date < START ? "before" : date > END ? "after" : "inside",
    countsTowardStaffing: true,
    ...opts,
  };
}

function own(dates: string[]) {
  const shifts = dates.map((d) => makeShift({ id: `sh-${d}`, date: d }));
  const assignments = dates.map((d) =>
    makeAssignment({
      id: `a-${d}`,
      shiftId: `sh-${d}`,
      staffId: "s1",
      date: d,
    }),
  );
  return { shifts, assignments };
}

function ctxFor(
  dates: string[],
  outsideRows: PriorAssignmentInfo[],
  overrides: Parameters<typeof makeContext>[0] = {},
) {
  const { shifts, assignments } = own(dates);
  return makeContext({
    assignments,
    shiftMap: new Map(shifts.map((s) => [s.id, s])),
    staffMap,
    scheduleStartDate: START,
    scheduleEndDate: END,
    priorAssignments: outsideRows,
    ...overrides,
  });
}

describe("max-consecutive with outside days", () => {
  it("flags this schedule's sixth day in a row when the run began in another unit", () => {
    const ctx = ctxFor(
      ["2026-03-02", "2026-03-03", "2026-03-04", "2026-03-05"],
      [outside("2026-02-28"), outside("2026-03-01")],
    );
    const v = maxConsecutiveRule.evaluate(ctx);
    expect(v).toHaveLength(1);
    expect(v[0].shiftId).toBe("sh-2026-03-05");
  });

  it("does not flag the schedule when the day that exceeds the limit is another schedule's", () => {
    // Own Mon-Fri, then another unit's Saturday after... inside the dates.
    const ctx = ctxFor(
      ["2026-03-02", "2026-03-03", "2026-03-04", "2026-03-05", "2026-03-06"],
      [outside("2026-03-07")],
    );
    expect(maxConsecutiveRule.evaluate(ctx)).toEqual([]);
  });

  it("flags a run that continues into the 7 days after the schedule only on the schedule's own days", () => {
    const ctx = ctxFor(
      ["2026-03-11", "2026-03-12", "2026-03-13", "2026-03-14", "2026-03-15"],
      [outside("2026-03-16"), outside("2026-03-17")],
    );
    expect(maxConsecutiveRule.evaluate(ctx)).toEqual([]);
  });
});

describe("rest-hours with outside shifts after the schedule", () => {
  it("flags the schedule's last night shift when another unit starts her next morning, on the schedule's own shift", () => {
    const ctx = ctxFor(["2026-03-15"], [outside("2026-03-16")], {});
    // Make the own shift a night shift 19:00-07:00.
    ctx.assignments[0] = {
      ...ctx.assignments[0],
      shiftType: "night",
      startTime: "19:00",
      endTime: "07:00",
    };
    const v = restHoursRule.evaluate(ctx);
    expect(v).toHaveLength(1);
    expect(v[0].shiftId).toBe("sh-2026-03-15");
  });

  it("never flags a pair of two outside shifts", () => {
    const ctx = ctxFor(
      ["2026-03-10"],
      [
        outside("2026-03-16", { startTime: "19:00", endTime: "07:00" }),
        outside("2026-03-17"),
      ],
    );
    expect(restHoursRule.evaluate(ctx)).toEqual([]);
  });
});

describe("no-overlapping-shifts with outside shifts", () => {
  it("names the other unit and shift, reports on the own shift, and ignores two outside shifts", () => {
    const ctx = ctxFor(
      ["2026-03-04"],
      [
        outside("2026-03-04", { unit: "ICU", shiftName: "Day Shift" }),
        outside("2026-03-09"),
        outside("2026-03-09", { unit: "ER", shiftName: "Early" }),
      ],
    );
    const v = noOverlappingShiftsRule.evaluate(ctx);
    expect(v).toHaveLength(1);
    expect(v[0].shiftId).toBe("sh-2026-03-04");
    expect(v[0].description).toContain(
      "also working ICU Day Shift on 2026-03-04",
    );
  });
});

describe("overtime-v2 with outside hours", () => {
  it("adds the week's outside hours and flags only this schedule's shift", () => {
    // Outside Mon-Wed (36 h), own Friday: 48 h, the own shift crosses 40.
    const ctx = ctxFor(
      ["2026-03-06"],
      ["2026-03-02", "2026-03-03", "2026-03-04"].map((d) => outside(d)),
    );
    const v = overtimeRulesV2.evaluate(ctx);
    expect(v).toHaveLength(1);
    expect(v[0].ruleId).toBe("overtime-v2");
    expect(v[0].shiftId).toBe("sh-2026-03-06");
  });

  it("does not count an outside shift that is in another week", () => {
    const ctx = ctxFor(
      ["2026-03-06"],
      ["2026-03-09", "2026-03-10", "2026-03-11"].map((d) => outside(d)),
    );
    expect(overtimeRulesV2.evaluate(ctx)).toEqual([]);
  });
});

describe("weekend rules with outside weekends", () => {
  it("weekend-count counts weekend shifts in other units too and flags only the schedule's own", () => {
    // Required 3 per 6 weeks (default config), scaled to these two weeks: 1
    // weekend (1.26.0). Outside inside the dates: 03-07 and 03-08 (one
    // weekend) and 03-14; own: Sunday 03-15, the same weekend as 03-14. Two
    // weekends in all, one over the limit, flagged on the schedule's own
    // shift of the latest weekend.
    const ctx = ctxFor(
      ["2026-03-15"],
      [outside("2026-03-07"), outside("2026-03-08"), outside("2026-03-14")],
    );
    const v = weekendCountRule.evaluate(ctx);
    expect(v).toHaveLength(1);
    expect(v[0].shiftId).toBe("sh-2026-03-15");
    expect(v[0].description).toContain(
      "works 2 of the 2 weekends in this schedule (1 of them in other schedules); the unit's limit is 1",
    );
  });

  it("weekend-count does not count outside weekends beyond the schedule's dates", () => {
    const ctx = ctxFor(
      ["2026-03-14"],
      [outside("2026-02-28"), outside("2026-03-21"), outside("2026-03-22")],
    );
    expect(weekendCountRule.evaluate(ctx)).toEqual([]);
  });

  it("consecutive-weekends: weekends worked elsewhere extend the streak", () => {
    // Outside weekends 03-07 and 03-21, own 03-14: three in a row (max 2).
    const ctx = ctxFor(
      ["2026-03-14"],
      [
        outside("2026-03-07", { window: "inside" }),
        outside("2026-03-21", { window: "inside" }),
      ],
    );
    const v = consecutiveWeekendRule.evaluate(ctx);
    expect(v).toHaveLength(1);
    expect(v[0].staffId).toBe("s1");
  });
});

describe("consecutive-weekends reports only streaks this schedule takes part in", () => {
  // Saturdays: 03-07 (W10), 03-14 (W11), 03-21 (W12), 03-28 (W13), 04-04 (W14).
  it("a streak made only of other schedules' weekends is not reported (own W1, outside W3-W5)", () => {
    const ctx = ctxFor(
      ["2026-03-07"],
      [outside("2026-03-21"), outside("2026-03-28"), outside("2026-04-04")],
    );
    expect(consecutiveWeekendRule.evaluate(ctx)).toEqual([]);
  });

  it("a streak that mixes own and outside weekends is reported, saying how many are elsewhere (own W3, outside W4-W5)", () => {
    const elsewhere = (window: "inside" | "after") =>
      ctxFor(
        ["2026-03-21"],
        [outside("2026-03-28", { window }), outside("2026-04-04", { window })],
      );
    // A later schedule reports the run itself (1.37.0).
    expect(consecutiveWeekendRule.evaluate(elsewhere("after"))).toEqual([]);
    const v = consecutiveWeekendRule.evaluate(elsewhere("inside"));
    expect(v).toHaveLength(1);
    expect(v[0].description).toContain("3 consecutive weekends");
    expect(v[0].description).toContain("2 of them in other schedules");
  });

  it("three own weekends in a row are reported as before, with no note", () => {
    const ctx = ctxFor(["2026-03-07", "2026-03-14", "2026-03-21"], []);
    const v = consecutiveWeekendRule.evaluate(ctx);
    expect(v).toHaveLength(1);
    expect(v[0].description).toContain("3 consecutive weekends");
    expect(v[0].description).not.toContain("other schedules");
  });

  it("weeks 9 and 10 are consecutive whatever the string order", () => {
    // 02-28 is W9, 03-07 is W10, 03-14 is W11.
    const ctx = ctxFor(["2026-02-28", "2026-03-07", "2026-03-14"], []);
    expect(consecutiveWeekendRule.evaluate(ctx)).toHaveLength(1);
  });
});

describe("consecutive-weekends reads the record of earlier schedules (1.34.0)", () => {
  const record = (weekends: string[]) => ({
    fairnessHistory: {
      before: START,
      from: "2025-09-01",
      schedulesRead: [],
      earlierWeekends: new Map([["s1", new Set(weekends)]]),
      available: new Map(),
    },
  });

  it("two weekends before the schedule and its first are three in a row, and the flag says where", () => {
    const v = consecutiveWeekendRule.evaluate(
      ctxFor(["2026-03-07"], [], record(["2026-02-21", "2026-02-28"])),
    );
    expect(v).toHaveLength(1);
    expect(v[0].penaltyScore).toBe(0.8);
    expect(v[0].description).toBe(
      "Alice Smith is scheduled for 3 consecutive weekends, exceeding max of 2 (2 of them in other schedules, counting the weekends before this schedule)",
    );
  });

  it("a row of the week before that the record does not hold (an abandoned draft's) adds nothing", () => {
    const rows = [outside("2026-02-28")];
    const own = ["2026-03-07", "2026-03-14"];
    expect(consecutiveWeekendRule.evaluate(ctxFor(own, rows))).toHaveLength(1);
    expect(
      consecutiveWeekendRule.evaluate(ctxFor(own, rows, record([]))),
    ).toEqual([]);
  });

  it("a run across a year end is one run", () => {
    const { shifts, assignments } = own(["2027-01-02", "2027-01-09"]);
    const v = consecutiveWeekendRule.evaluate(
      makeContext({
        assignments,
        shiftMap: new Map(shifts.map((s) => [s.id, s])),
        staffMap,
        fairnessHistory: {
          ...record(["2026-12-26"]).fairnessHistory,
          before: "2026-12-28",
        },
      }),
    );
    expect(v).toHaveLength(1);
    expect(v[0].description).toContain("3 consecutive weekends");
  });

  it("per-diem and agency staff are still never flagged", () => {
    for (const employmentType of ["per_diem", "agency"])
      expect(
        consecutiveWeekendRule.evaluate(
          ctxFor(["2026-03-07"], [], {
            ...record(["2026-02-21", "2026-02-28"]),
            staffMap: new Map([["s1", { ...staff, employmentType }]]),
          }),
        ),
      ).toEqual([]);
  });
});

describe("messages say when the hours are in another schedule", () => {
  it("rest: an outside shift before the own one is named with its unit, shift and date", () => {
    // ICU night Sunday 03-01 19:00-07:00, then own Med-Surg day Monday 07:00.
    const ctx = ctxFor(
      ["2026-03-02"],
      [
        outside("2026-03-01", {
          startTime: "19:00",
          endTime: "07:00",
          shiftType: "night",
          shiftName: "Night Shift",
        }),
      ],
    );
    const v = restHoursRule.evaluate(ctx);
    expect(v).toHaveLength(1);
    expect(v[0].description).toContain(
      "after working ICU Night Shift on 2026-03-01",
    );
  });

  it("rest: an outside shift after the own one is named too", () => {
    const ctx = ctxFor(["2026-03-15"], [outside("2026-03-16")]);
    ctx.assignments[0] = {
      ...ctx.assignments[0],
      shiftType: "night",
      startTime: "19:00",
      endTime: "07:00",
    };
    const v = restHoursRule.evaluate(ctx);
    expect(v).toHaveLength(1);
    expect(v[0].description).toContain(
      "before working ICU Day Shift on 2026-03-16",
    );
  });

  it("rest: two shifts of this schedule keep the plain message", () => {
    const ctx = ctxFor(["2026-03-02", "2026-03-03"], []);
    ctx.assignments[0] = {
      ...ctx.assignments[0],
      shiftType: "night",
      startTime: "19:00",
      endTime: "07:00",
    };
    const v = restHoursRule.evaluate(ctx);
    expect(v).toHaveLength(1);
    expect(v[0].description).not.toContain("working");
  });

  it("overtime: the hours of the week held in other schedules are stated", () => {
    const ctx = ctxFor(
      ["2026-03-06"],
      ["2026-03-02", "2026-03-03", "2026-03-04"].map((d) => outside(d)),
    );
    const v = overtimeRulesV2.evaluate(ctx);
    expect(v).toHaveLength(1);
    expect(v[0].description).toContain("(36 h of the week in other schedules)");
  });

  it("overtime: a week of this schedule's shifts only has no note", () => {
    const ctx = ctxFor(
      ["2026-03-02", "2026-03-03", "2026-03-04", "2026-03-05"],
      [],
    );
    const v = overtimeRulesV2.evaluate(ctx);
    expect(v).toHaveLength(1);
    expect(v[0].description).not.toContain("other schedules");
  });

  it("consecutive days: the days of the run worked only elsewhere are counted", () => {
    const ctx = ctxFor(
      ["2026-03-02", "2026-03-03", "2026-03-04", "2026-03-05"],
      [outside("2026-02-28"), outside("2026-03-01")],
    );
    const v = maxConsecutiveRule.evaluate(ctx);
    expect(v).toHaveLength(1);
    expect(v[0].description).toContain("(2 of them in other schedules)");
  });

  it("consecutive days: a run of this schedule's days only has no note", () => {
    const ctx = ctxFor(
      [
        "2026-03-02",
        "2026-03-03",
        "2026-03-04",
        "2026-03-05",
        "2026-03-06",
        "2026-03-07",
      ],
      [],
    );
    const v = maxConsecutiveRule.evaluate(ctx);
    expect(v).toHaveLength(1);
    expect(v[0].description).not.toContain("other schedules");
  });
});
