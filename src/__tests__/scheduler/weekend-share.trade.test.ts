/**
 * The weekend trade (1.33.0; founder, 2026-12-23: "build the trade with the
 * guard and card line"): the fair number of weekends (weekend-fair-number.ts),
 * the trade that ends the closing phase (`tradeWeekends`) with each of its
 * guards, and the guard on the whole result (weekend-share-step.ts).
 *
 * Calendar: Monday 2027-01-04 to Sunday 2027-01-31, a 12-hour day shift and a
 * 12-hour night shift every day on Med-Surg. Weekends: 01-09/10, 01-16/17,
 * 01-23/24, 01-30/31. "low" works no weekend, "hi" two; with one FTE each the
 * fair number is 1, so low is clearly below it.
 */
import { describe, expect, it } from "vitest";
import {
  tradeWeekends,
  type RefusalReason,
} from "@/lib/engine/scheduler/closing-phase";
import {
  finishWithBothTrades,
  finishWithWeekendTrade,
  weekendShareRefusal,
  withTradeRefusal,
} from "@/lib/engine/scheduler/weekend-share-step";
import {
  weekendShareFigures,
  weekendSharers,
  weekendShares,
  weekendsWorkedByStaff,
  wholeWeekendsBelow,
} from "@/lib/engine/scheduler/weekend-fair-number";
import { FAIR } from "@/lib/engine/scheduler/weight-profiles";
import { buildStateFrom } from "@/lib/engine/scheduler/understaffed";
import { passesHardRules } from "@/lib/engine/scheduler/eligibility";
import type {
  AssignmentDraft,
  SchedulerContext,
} from "@/lib/engine/scheduler/types";
import type {
  ShiftInfo,
  StaffInfo,
  StaffLeaveInfo,
} from "@/lib/engine/rules/types";
import { addDays, isWeekend } from "@/lib/date/week";
import { buildFairnessHistory } from "@/lib/history/fairness-history";
import type { HistorySchedule } from "@/lib/history/record-schedules";
import {
  defaultUnitConfig,
  makeNeed,
  makeShift,
  makeStaff,
} from "../helpers/context";

const UNIT = "Med-Surg";
const START = "2027-01-04";
const END = "2027-01-31";

type Prefs = NonNullable<StaffInfo["preferences"]>;
const prefs = (p: Partial<Prefs>): Prefs => ({
  preferredShift: "any",
  maxHoursPerWeek: 40,
  maxConsecutiveDays: 5,
  preferredDaysOff: [],
  avoidWeekends: false,
  ...p,
});

const nurse = (id: string, over: Partial<StaffInfo> = {}): StaffInfo =>
  makeStaff({ id, firstName: id, lastName: "N", homeUnit: UNIT, ...over });

function ctx(
  staff: StaffInfo[],
  over: Partial<SchedulerContext> = {},
): SchedulerContext {
  const shifts: ShiftInfo[] = [];
  for (let d = START; d <= END; d = addDays(d, 1))
    shifts.push(
      makeShift({ id: `d-${d}`, date: d, unit: UNIT, requiredStaffCount: 4 }),
      makeShift({
        id: `n-${d}`,
        date: d,
        unit: UNIT,
        shiftType: "night",
        startTime: "19:00",
        endTime: "07:00",
        requiredStaffCount: 4,
      }),
    );
  return {
    scheduleId: "s1",
    shifts,
    shiftMap: new Map(shifts.map((s) => [s.id, s])),
    staffList: staff,
    staffMap: new Map(staff.map((s) => [s.id, s])),
    prnAvailability: [],
    staffLeaves: [],
    unitConfig: { ...defaultUnitConfig, name: UNIT, maxConsecutiveWeekends: 2 },
    scheduleUnit: UNIT,
    publicHolidays: [],
    ...over,
  };
}

/** Rows of `staffId`: "01-16" a day shift, "01-16N" a night shift. */
function rows(
  staffId: string,
  list: string,
  over: Partial<AssignmentDraft> = {},
): AssignmentDraft[] {
  return list.split(" ").map((x) => {
    const isNight = x.endsWith("N");
    const date = `2027-${x.slice(0, 5)}`;
    return {
      shiftId: `${isNight ? "n" : "d"}-${date}`,
      staffId,
      date,
      shiftType: isNight ? "night" : "day",
      startTime: isNight ? "19:00" : "07:00",
      endTime: isNight ? "07:00" : "19:00",
      durationHours: 12,
      unit: UNIT,
      isChargeNurse: false,
      isOvertime: false,
      isFloat: false,
      floatFromUnit: null,
      ...over,
    };
  });
}

/** Rows in the ICU's schedule, inside the period. */
const icuRows = (staffId: string, list: string) =>
  rows(staffId, list).map((r) => ({
    ...r,
    shiftId: `outside:${staffId}:${r.date}`,
    unit: "ICU",
    outside: true as const,
    outsideWindow: "inside" as const,
  }));

const shiftsOf = (list: AssignmentDraft[], id: string) =>
  list
    .filter((a) => a.staffId === id)
    .map((a) => `${a.date.slice(5)}${a.shiftType === "night" ? "N" : ""}`)
    .sort()
    .join(" ");

const weekendRowsOf = (list: AssignmentDraft[], id: string) =>
  list.filter((a) => a.staffId === id && isWeekend(a.date)).length;

function trade(input: AssignmentDraft[], c: SchedulerContext) {
  const reasons = new Set<RefusalReason>();
  const out = tradeWeekends(input, c, FAIR, {
    onRefused: (goal, _id, r) => {
      if (goal === "weekendShare") reasons.add(r);
    },
  });
  return { out, reasons };
}

const HI = "01-13 01-16 01-17 01-28 01-30 01-31";
const LOW = "01-11 01-12 01-14 01-25 01-26 01-27";
const base = () => [...rows("low", LOW), ...rows("hi", HI)];

/** A nurse of another unit who may work here: she is not in the unit's shares. */
const FLOAT: Partial<StaffInfo> = {
  homeUnit: "ICU",
  crossTrainedUnits: [UNIT],
};

/** Every shift needs four RNs, by role. */
function withRnNeed(c: SchedulerContext): SchedulerContext {
  const shifts = c.shifts.map((s) => ({ ...s, need: makeNeed(4, 0, 0) }));
  return { ...c, shifts, shiftMap: new Map(shifts.map((s) => [s.id, s])) };
}

/** No trade: the very same list comes back, for `reason`. */
function refused(
  input: AssignmentDraft[],
  c: SchedulerContext,
  reason: RefusalReason,
) {
  const { out, reasons } = trade(input, c);
  expect([...reasons]).toContain(reason);
  expect(out).toBe(input);
}

/** Weekends as ids: the first `n` Saturdays of the period. */
const SATURDAYS = ["2027-01-09", "2027-01-16", "2027-01-23", "2027-01-30"];

describe("the fair number of weekends", () => {
  const numbers = (
    staff: StaffInfo[],
    worked: Record<string, number>,
    over: Partial<SchedulerContext> = {},
  ) => {
    const shares = weekendShares(
      weekendSharers(ctx(staff, over)),
      new Map(
        Object.entries(worked).map(([id, n]) => [
          id,
          new Set(SATURDAYS.slice(0, n)),
        ]),
      ),
    );
    const pick = (k: "fair" | "below") =>
      Object.fromEntries([...shares].map(([id, x]) => [id, x[k]]));
    return { fair: pick("fair"), below: pick("below") };
  };
  const leave = (
    staffId: string,
    startDate: string,
    endDate: string,
    status: StaffLeaveInfo["status"] = "approved",
  ): StaffLeaveInfo => ({ staffId, startDate, endDate, status });

  it("shares the weekends worked by FTE", () => {
    const { fair } = numbers([nurse("a"), nurse("b", { fte: 0.5 })], {
      a: 3,
      b: 0,
    });
    expect(fair).toEqual({ a: 2, b: 1 });
  });

  it("counts only weekends with neither day on approved leave", () => {
    const { fair } = numbers(
      [nurse("a"), nurse("b")],
      { a: 0, b: 3 },
      {
        staffLeaves: [
          // One Sunday takes the weekend 01-09/10; pending leave takes none.
          leave("a", "2027-01-10", "2027-01-16"),
          leave("a", "2027-01-23", "2027-01-24", "pending"),
        ],
      },
    );
    expect(fair).toEqual({ a: 1, b: 2 });
  });

  it("leaves out exempt and avoid-weekends nurses, per-diem, agency and other units' nurses", () => {
    const { fair, below } = numbers(
      [
        nurse("a"),
        nurse("b"),
        nurse("exempt", { weekendExempt: true }),
        nurse("avoids", { preferences: prefs({ avoidWeekends: true }) }),
        nurse("perdiem", { employmentType: "per_diem" }),
        nurse("agency", { employmentType: "agency", homeUnit: null }),
        nurse("icu", { homeUnit: "ICU" }),
      ],
      { a: 1, b: 3, perdiem: 4, agency: 4, icu: 4 },
    );
    expect(fair).toEqual({ a: 2, b: 2 });
    expect(below).toEqual({ a: 1, b: 0 });
  });

  it("is counted per role", () => {
    const { fair } = numbers(
      [nurse("a"), nurse("b"), nurse("c", { role: "CNA" })],
      { a: 2, b: 0, c: 4 },
    );
    expect(fair).toEqual({ a: 1, b: 1, c: 4 });
  });

  it("is clearly below only from a whole weekend", () => {
    expect(wholeWeekendsBelow(2, 1)).toBe(1);
    expect(wholeWeekendsBelow(1.99, 1)).toBe(0);
    expect(wholeWeekendsBelow(3.2, 1)).toBe(2);
    expect(wholeWeekendsBelow(1, 3)).toBe(0);
    expect(wholeWeekendsBelow(0.1 + 0.2 + 0.7, 0)).toBe(1);
  });

  it("no nurse's number is above the weekends she had: the rest goes to the others", () => {
    // One FTE would earn 4.5 of the 6; she has 3 (leave), so the 0.5 gets 3.
    const { fair, below } = numbers(
      [nurse("a"), nurse("b", { fte: 0.25 })],
      { a: 2, b: 4 },
      { staffLeaves: [leave("a", "2027-01-30", "2027-01-31")] },
    );
    expect(fair).toEqual({ a: 3, b: 3 });
    expect(below).toEqual({ a: 1, b: 0 });
  });

  it("a nurse who worked every weekend she had is never low", () => {
    const c = ctx([
      nurse("a"),
      nurse("b", { fte: 0.1 }),
      nurse("c", { fte: 0.1 }),
    ]);
    const shifts = c.shifts.filter(
      (s) => s.date >= "2027-01-11" && s.date <= "2027-01-17",
    );
    const oneWeekend = { ...c, shifts };
    const f = weekendShareFigures(
      ["a", "b", "c"].flatMap((id) => rows(id, "01-16 01-17")),
      oneWeekend,
    )!;
    expect(f).toMatchObject({ weekends: 1, fewest: 1, most: 1, low: [] });
  });

  /**
   * c is on leave every Sunday and works the four Saturdays, b three
   * weekends, a none. A weekend c works is one she had: the seven are shared
   * by three.
   */
  it("a nurse with no free weekend who works Saturdays: card, trade and guard see the same numbers", () => {
    const c = ctx([nurse("a"), nurse("b"), nurse("c")], {
      staffLeaves: ["01-10", "01-17", "01-24", "01-31"].map((d) =>
        leave("c", `2027-${d}`, `2027-${d}`),
      ),
    });
    const list = [
      ...rows("a", "01-11 01-12"),
      ...rows("b", "01-16 01-17 01-23 01-24 01-30 01-31"),
      ...rows("c", "01-09 01-16 01-23 01-30"),
    ];
    const shares = weekendShares(
      weekendSharers(c),
      weekendsWorkedByStaff(list, c),
    );
    expect(
      Object.fromEntries([...shares].map(([id, x]) => [id, x.below])),
    ).toEqual({ a: 2, b: 0, c: 0 });
    for (const x of shares.values()) expect(x.fair).toBeCloseTo(7 / 3);
    const f = weekendShareFigures(list, c)!;
    expect(f).toMatchObject({ fewest: 0, most: 4 });
    expect(f.low.map((n) => [n.staffId, n.fairNumber])).toEqual([["a", 2.3]]);
    // The trade's own objective starts from the same total.
    let start: number | undefined;
    const out = tradeWeekends(list, c, FAIR, {
      onMove: (_g, o) => (start ??= o.weekendShare!.total),
    });
    expect(weekendRowsOf(out, "a")).toBe(2);
    expect(start).toBe(1); // 2 below before, 1 after one weekend
  });

  it("only the days inside the schedule count, at both edges", () => {
    const base = ctx([nurse("a"), nurse("b")]);
    // Sunday 01-10 to Saturday 01-23: half a weekend at each edge, three in all.
    const cut = (staffLeaves: StaffLeaveInfo[]) => ({
      ...base,
      staffLeaves,
      shifts: base.shifts.filter(
        (s) => s.date >= "2027-01-10" && s.date <= "2027-01-23",
      ),
    });
    const list = rows("b", "01-10 01-16 01-17 01-23");
    const outside = weekendShareFigures(
      list,
      cut([
        leave("a", "2027-01-09", "2027-01-09"),
        leave("a", "2027-01-24", "2027-01-24"),
      ]),
    )!;
    expect(outside).toMatchObject({ weekends: 3, fewest: 0, most: 3 });
    expect(outside.low[0]).toMatchObject({ fairNumber: 1.5, leaveWeekends: 0 });
    // The day inside is on leave: that weekend is gone, at each edge.
    const inside = weekendSharers(
      cut([
        leave("a", "2027-01-10", "2027-01-10"),
        leave("a", "2027-01-23", "2027-01-23"),
      ]),
    );
    expect([...inside.get("a")!.free]).toEqual(["2027-01-16"]);
  });

  it("weekends before a nurse's hire date are not held against her", () => {
    const f = weekendShareFigures(
      rows("b", "01-09 01-10 01-16 01-17 01-23 01-24 01-30 01-31"),
      ctx([nurse("a", { hireDate: "2027-01-17" }), nurse("b")]),
    )!;
    // Hired on a Sunday: that weekend was not hers whole. 4 x 2 / (2 + 4).
    expect(f.low).toEqual([
      {
        staffId: "a",
        worked: 0,
        fairNumber: 1.3,
        leaveWeekends: 0,
        startedOn: "2027-01-17",
        weekendDaysOff: [],
      },
    ]);
    const early = weekendShareFigures(
      rows("b", "01-09 01-16 01-23"),
      ctx([nurse("a", { hireDate: "2020-01-01" }), nurse("b")]),
    )!;
    expect(early.low[0]).not.toHaveProperty("startedOn");
  });

  it("the figures count a weekend worked in another unit; nurses outside the share are listed apart, with why", () => {
    const c = ctx(
      [
        nurse("a", {
          preferences: prefs({ preferredDaysOff: ["Saturday", "Monday"] }),
        }),
        nurse("b"),
        nurse("exempt", { weekendExempt: true }),
        nurse("avoids", { preferences: prefs({ avoidWeekends: true }) }),
        nurse("away"),
        nurse("later", { hireDate: "2027-03-01" }),
        nurse("perdiem", { employmentType: "per_diem" }),
      ],
      {
        priorAssignments: icuRows("b", "01-23 01-24"),
        staffLeaves: [leave("away", "2027-01-01", "2027-02-10")],
      },
    );
    expect(
      weekendShareFigures(rows("b", "01-09 01-10 01-16 01-17"), c),
    ).toEqual({
      weekends: 4,
      fewest: 0,
      most: 3,
      low: [
        {
          staffId: "a",
          worked: 0,
          fairNumber: 1.5,
          leaveWeekends: 0,
          weekendDaysOff: ["Saturday"],
        },
      ],
      outside: [
        { staffId: "exempt", why: "exempt" },
        { staffId: "avoids", why: "avoids weekends" },
        { staffId: "away", why: "on leave" },
        { staffId: "later", why: "not started", startedOn: "2027-03-01" },
      ],
    });
  });

  it("nobody in the share: no range, the others still named; no regular nurse at all: no figures", () => {
    expect(
      weekendShareFigures([], ctx([nurse("e", { weekendExempt: true })])),
    ).toEqual({
      weekends: 4,
      fewest: null,
      most: null,
      low: [],
      outside: [{ staffId: "e", why: "exempt" }],
    });
    expect(
      weekendShareFigures(
        [],
        ctx([nurse("p", { employmentType: "per_diem" })]),
      ),
    ).toBeNull();
  });
});

describe("the weekend trade", () => {
  it("gives a nurse clearly below one whole weekend for two of her weekday shifts", () => {
    const c = ctx([nurse("low"), nurse("hi")]);
    const input = base();
    const { out } = trade(input, c);
    expect(weekendRowsOf(out, "low")).toBe(2);
    expect(weekendRowsOf(out, "hi")).toBe(2);
    // Same places, same number of shifts each, and every row still legal.
    expect(out.map((a) => a.shiftId).sort()).toEqual(
      input.map((a) => a.shiftId).sort(),
    );
    expect(out.filter((a) => a.staffId === "low")).toHaveLength(6);
    for (const a of out)
      expect(
        passesHardRules(
          c.staffMap.get(a.staffId)!,
          c.shiftMap.get(a.shiftId)!,
          buildStateFrom(out.filter((x) => x !== a)),
          c,
        ),
      ).toBe(true);
  });

  it("her Saturday off gives way to it", () => {
    const c = ctx([
      nurse("low", { preferences: prefs({ preferredDaysOff: ["Saturday"] }) }),
      nurse("hi"),
    ]);
    expect(weekendRowsOf(trade(base(), c).out, "low")).toBe(2);
  });

  it("a third nurse may carry a leg when the giver works her days", () => {
    const c = ctx([nurse("low"), nurse("hi"), nurse("third", FLOAT)]);
    // hi works low's only two weekdays; third has two days hi is free.
    const input = [
      ...rows("low", "01-11 01-12"),
      ...rows("hi", "01-11 01-12 01-16 01-17 01-30 01-31"),
      ...rows("third", "01-14 01-15"),
    ];
    const { out } = trade(input, c);
    expect(shiftsOf(out, "low")).toBe("01-16 01-17");
    expect(shiftsOf(out, "hi")).toBe("01-11 01-12 01-14 01-15 01-30 01-31");
    expect(shiftsOf(out, "third")).toBe("01-11 01-12");
  });

  it("nobody clearly below: the list itself comes back", () => {
    const c = ctx([nurse("low"), nurse("hi")]);
    const input = [
      ...rows("low", "01-09 01-10 01-12"),
      ...rows("hi", "01-16 01-17 01-19"),
    ];
    expect(trade(input, c).out).toBe(input);
  });

  it("takes no weekend from per-diem or agency, nor from another role", () => {
    // Two of them in the week of x's weekend, so contract hours do not stop it.
    const LOW = "01-18 01-19 01-21 01-25 01-26 01-27";
    for (const over of [
      { employmentType: "per_diem" },
      { employmentType: "agency", homeUnit: null },
      { role: "CNA" },
    ] as Partial<StaffInfo>[]) {
      // `x` alone could give: the others' weekends are single days.
      const c = ctx(
        [nurse("low"), nurse("hi"), nurse("hi2"), nurse("x", over)],
        {
          prnAvailability: [
            {
              staffId: "x",
              availableDates: LOW.split(" ").map((d) => `2027-${d}`),
            },
          ],
        },
      );
      const input = [
        ...rows("low", LOW),
        ...rows("hi", "01-09 01-16"),
        ...rows("hi2", "01-16 01-30"),
        ...rows("x", "01-23 01-24"),
      ];
      expect(trade(input, c).out).toBe(input);
    }
    // The same with a regular RN: the trade is made.
    const c = ctx([nurse("low"), nurse("hi"), nurse("hi2"), nurse("x")]);
    const input = [
      ...rows("low", LOW),
      ...rows("hi", "01-09 01-16"),
      ...rows("hi2", "01-16 01-30"),
      ...rows("x", "01-09 01-10 01-23 01-24"),
    ];
    expect(weekendRowsOf(trade(input, c).out, "low")).toBe(2);
  });

  it("the same input gives the same result twice", () => {
    const run = () =>
      trade(base(), ctx([nurse("low"), nurse("hi")])).out.map(
        (a) => `${a.shiftId} ${a.staffId}`,
      );
    expect(run()).toEqual(run());
  });
});

describe("the trade's guards: the only possible trade breaks one, so none is made", () => {
  it("a hard rule: she would work seven days in a row", () => {
    refused(
      [...rows("low", "01-11 01-12 01-25 01-26"), ...rows("hi", HI)],
      ctx([nurse("low"), nurse("hi")], {
        // Two evening hours in another unit, Monday to Friday before both weekends.
        priorAssignments: icuRows(
          "low",
          "01-11 01-12 01-13 01-14 01-15 01-25 01-26 01-27 01-28 01-29",
        ).map((r) => ({
          ...r,
          startTime: "19:00",
          endTime: "21:00",
          durationHours: 2,
        })),
      }),
      "hard rule",
    );
  });

  it("charge cover: she cannot be charge on the weekend she would take", () => {
    const input = [
      ...rows("low", LOW),
      ...rows("hi", "01-13 01-28"),
      ...rows("hi", "01-16 01-17 01-30 01-31", { isChargeNurse: true }),
    ];
    const charge = {
      isChargeNurseQualified: true,
      icuCompetencyLevel: 5,
    };
    expect(trade(input, ctx([nurse("low"), nurse("hi", charge)])).out).toBe(
      input,
    );
    // The same list with a charge-qualified nurse: the trade is made.
    const { out } = trade(
      input,
      ctx([nurse("low", charge), nurse("hi", charge)]),
    );
    expect(weekendRowsOf(out, "low")).toBe(2);
    expect(out.filter((a) => a.isChargeNurse)).toHaveLength(4);
  });

  it("supervisor cover: the giver is the preceptor of a Level 1 nurse", () => {
    const orientee = nurse("new", { icuCompetencyLevel: 1, fte: 0.1 });
    refused(
      [...base(), ...rows("new", "01-16 01-30")],
      ctx([nurse("low"), nurse("hi", { icuCompetencyLevel: 5 }), orientee]),
      "supervision",
    );
  });

  it("places filled: an LPN may not carry a leg into an RN's place", () => {
    refused(
      [
        ...rows("low", "01-11 01-12"),
        ...rows("hi", "01-11 01-12 01-16 01-17 01-30 01-31"),
        ...rows("third", "01-14 01-15"),
      ],
      withRnNeed(
        ctx([
          nurse("low"),
          nurse("hi"),
          nurse("third", { ...FLOAT, role: "LPN" }),
        ]),
      ),
      "role mix",
    );
  });

  it("staff overtime: the weekend would take her week over 40 hours", () => {
    // Both can spare 24 hours in a week, so contract hours do not stop it.
    refused(
      [
        ...rows("low", "01-04 01-05 01-06 01-07 01-08"),
        ...rows("hi", "01-13 01-14 01-16 01-17 01-28 01-29 01-30 01-31"),
      ],
      ctx([nurse("low", { fte: 0.9 }), nurse("hi", { fte: 0.6 })], {
        priorAssignments: icuRows("low", "01-11 01-12 01-13 01-25 01-26 01-27"),
      }),
      "overtime",
    );
  });

  it("the weekend limit: she would go over it", () => {
    refused(
      // Limit 1; low works one weekend, hi three: the fair number is 2.
      [
        ...rows("low", "01-09 01-10 01-19 01-20 01-26 01-27"),
        ...rows("hi", "01-16 01-17 01-23 01-24 01-30 01-31"),
      ],
      ctx([nurse("low"), nurse("hi")], {
        unitConfig: {
          ...defaultUnitConfig,
          name: UNIT,
          maxConsecutiveWeekends: 6,
          weekendShiftsRequired: 1,
        },
      }),
      "weekend limit",
    );
  });

  it("weekends in a row across the start (1.34.0): she arrives with two from the earlier schedule", () => {
    // Both weekends to give are the first one, 01-09/10. A small FTE for the
    // two who hold it puts low's fair number above 1.
    const staff = [
      nurse("low"),
      nurse("hi", { fte: 0.1 }),
      nurse("hi2", { fte: 0.1 }),
    ];
    const input = [
      ...rows("low", "01-05 01-06"),
      ...rows("hi", "01-09 01-10"),
      ...rows("hi2", "01-09 01-10"),
    ];
    const arrivesWith = (...weekends: string[]) =>
      ctx(staff, {
        fairnessHistory: {
          before: START,
          from: "2026-07-06",
          schedulesRead: [],
          earlierWeekends: new Map([["low", new Set(weekends)]]),
          available: new Map(),
        },
      });
    refused(input, arrivesWith("2026-12-26", "2027-01-02"), "partner's run");
    // With one, or with two that ended a week earlier, the trade is made.
    for (const c of [
      arrivesWith("2027-01-02"),
      arrivesWith("2026-12-19", "2026-12-26"),
    ])
      expect(weekendRowsOf(trade(input, c).out, "low")).toBe(2);
  });

  it("weekends in a row: she would work more than the unit allows", () => {
    const c = ctx([nurse("low"), nurse("hi"), nurse("hi2")], {
      unitConfig: {
        ...defaultUnitConfig,
        name: UNIT,
        maxConsecutiveWeekends: 1,
      },
    });
    refused(
      [
        ...rows("low", "01-05 01-06 01-16 01-17 01-19 01-20"),
        ...rows("hi", "01-09 01-10 01-16 01-17 01-23 01-24"),
        ...rows("hi2", "01-09 01-10 01-23 01-24"),
      ],
      c,
      "partner's run",
    );
  });

  it("the giver would end a whole weekend below her own fair number", () => {
    // Fair number 4/3 each; x, who has the most, works Saturdays alone.
    refused(
      [
        ...rows("low", LOW),
        ...rows("hi", "01-13 01-16 01-17"),
        ...rows("x", "01-09 01-23 01-30"),
      ],
      ctx([nurse("low"), nurse("hi"), nurse("x")]),
      "fair number",
    );
  });

  it("a night ending on the first day of the giver's approved leave", () => {
    refused(
      [
        ...rows("low", "01-12N 01-14N"),
        ...rows("hi", "01-16N 01-17N 01-30N 01-31N"),
      ],
      ctx([nurse("low"), nurse("hi")], {
        staffLeaves: [
          {
            staffId: "hi",
            startDate: "2027-01-15",
            endDate: "2027-01-15",
            status: "approved",
          },
        ],
      }),
      "night before leave",
    );
  });

  /** 1.33.0: who works a public holiday is not the trade's to change. */
  const holiday = (...dates: string[]) => ({
    publicHolidays: dates.map((date) => ({ date, name: "Holiday" })),
  });

  it("a holiday on the weekend: the giver keeps it and gives another one", () => {
    const people = [nurse("low"), nurse("hi")];
    const bothHoliday = ctx(people, holiday("2027-01-17", "2027-01-30"));
    refused(base(), bothHoliday, "holiday shift");
    const one = trade(base(), ctx(people, holiday("2027-01-30"))).out;
    expect(shiftsOf(one, "hi")).toContain("01-30 01-31");
    expect(shiftsOf(one, "low")).toContain("01-16 01-17");
  });

  it("a holiday on the weekday shifts the nurse would give back", () => {
    refused(
      [...rows("low", "01-13 01-14"), ...rows("hi", "01-16 01-17 01-30 01-31")],
      ctx([nurse("low"), nurse("hi")], holiday("2027-01-13")),
      "holiday shift",
    );
  });

  it("a holiday shift of the nurse who would carry a leg", () => {
    refused(
      [
        ...rows("low", "01-11 01-12"),
        ...rows("hi", "01-11 01-12 01-16 01-17 01-30 01-31"),
        ...rows("third", "01-14 01-15"),
      ],
      ctx(
        [nurse("low"), nurse("hi"), nurse("third", FLOAT)],
        holiday("2027-01-14"),
      ),
      "holiday shift",
    );
  });

  it("the giver's preferences: she would work her preferred day off", () => {
    refused(
      [...rows("low", "01-13 01-14"), ...rows("hi", "01-16 01-17 01-30 01-31")],
      ctx([
        nurse("low"),
        nurse("hi", { preferences: prefs({ preferredDaysOff: ["Thursday"] }) }),
      ]),
      "preferences",
    );
  });

  it("the taker's shift preference: only her weekend day off gives way", () => {
    refused(
      base().map((a) =>
        a.staffId === "hi"
          ? { ...a, ...rows("hi", `${a.date.slice(5)}N`)[0] }
          : a,
      ),
      ctx([
        nurse("low", { preferences: prefs({ preferredShift: "day" }) }),
        nurse("hi"),
      ]),
      "preferences",
    );
  });

  it("no single-day weekend: a giver's lone Saturday is never taken", () => {
    const c = ctx([nurse("low"), nurse("hi")]);
    const input = [...rows("low", LOW), ...rows("hi", "01-16 01-30")];
    expect(trade(input, c).out).toBe(input);
  });
});

describe("the guard on the whole result", () => {
  const c = () =>
    ctx([
      nurse("low", { preferences: prefs({ preferredDaysOff: ["Saturday"] }) }),
      nurse("hi", { preferences: prefs({ preferredDaysOff: ["Friday"] }) }),
      nurse("ag", { employmentType: "agency", homeUnit: null }),
    ]);

  it("keeps the build with the trades when nothing speaks against it", () => {
    const closed = base();
    const { result, plain, outcome } = finishWithWeekendTrade(
      closed,
      c(),
      FAIR,
      (assignments) => ({ assignments }),
    );
    expect(outcome).toEqual({ kept: true, refused: null });
    expect(plain.assignments).toBe(closed);
    expect(weekendRowsOf(result.assignments, "low")).toBe(2);
  });

  it("a later step that makes the traded build worse: the build without the trade comes out, unchanged", () => {
    const closed = base();
    const { result, plain, outcome } = finishWithWeekendTrade(
      closed,
      c(),
      FAIR,
      // Stands for a later step that, on the traded list only, hands hi a
      // Friday she asked to have off.
      (assignments) =>
        weekendRowsOf(assignments, "low") > 0
          ? { assignments: [...assignments, ...rows("hi", "01-08")] }
          : { assignments: [...assignments] },
    );
    // Who the trade would have helped: only she reads that as the reason.
    expect(outcome).toEqual({
      kept: false,
      refused: "mostUnmetPreferences",
      wouldHelp: ["low"],
    });
    expect(result).toBe(plain);
    expect(result.assignments).toEqual(base());
  });

  it("finishes once when there is nothing to trade", () => {
    let calls = 0;
    const closed = rows("low", LOW);
    const { outcome } = finishWithWeekendTrade(
      closed,
      c(),
      FAIR,
      (assignments) => {
        calls++;
        return { assignments };
      },
    );
    expect(calls).toBe(1);
    expect(outcome).toEqual({ kept: false, refused: null });
  });

  it("a build made without the record: its own trade first, then the six-month one on top", () => {
    const own = c();
    const seen: number[] = [];
    const finish = (assignments: AssignmentDraft[]) => {
      seen.push(weekendRowsOf(assignments, "low"));
      return { assignments };
    };
    // The same record on both sides: one trade, exactly as before 1.35.0.
    const one = finishWithBothTrades(base(), own, { ...own }, FAIR, finish);
    expect(one).toEqual(finishWithWeekendTrade(base(), own, FAIR, finish));

    // Over six months hi is owed the weekend (low worked ten): the second
    // trade starts from the first one's build and may give it back.
    const history = buildFairnessHistory(
      { id: "s1", unit: UNIT, startDate: START },
      [
        {
          id: "earlier",
          name: "Earlier",
          unit: UNIT,
          startDate: "2026-10-05",
          endDate: "2026-12-27",
          status: "published",
          isEmpty: false,
        } as unknown as HistorySchedule,
      ],
      Array.from({ length: 10 }, (_, i) => ({
        staffId: "low",
        date: addDays("2026-10-10", 7 * i),
        scheduleId: "earlier",
        unit: UNIT,
      })),
      own.staffList,
      [],
    );
    seen.length = 0;
    const both = finishWithBothTrades(
      base(),
      own,
      { ...own, fairnessHistory: history },
      FAIR,
      finish,
    );
    // Without a trade, with her own, and what the six months make of that.
    expect(seen.slice(0, 2)).toEqual([0, 2]);
    expect(both.plain.assignments).toEqual(base());
    expect(both.outcome.kept).toBe(true);
    // The second trade is judged against the first build, not the plain one.
    expect(weekendRowsOf(both.result.assignments, "low")).toBeLessThanOrEqual(
      2,
    );
  });

  it("names what speaks against the traded build", () => {
    const context = c();
    const plain = base();
    const traded = trade(plain, context).out;
    const against = (list: AssignmentDraft[]) =>
      weekendShareRefusal(list, plain, context);
    expect(against(traded)).toBeNull();
    expect(against(traded.slice(1))).toBe("places filled");
    expect(
      against(traded.map((a, i) => (i === 0 ? { ...a, staffId: "ag" } : a))),
    ).toBe("agency shifts");
    expect(
      against([...traded, ...rows("low", "01-18", { isOvertime: true })]),
    ).toBe("staffOvertime");
    expect(against([...traded, ...rows("hi", "01-10")])).toBe(
      "singleDayWeekends",
    );
    expect(against([...plain])).toBe("no nurse helped");
  });

  it("a build that staffs a public holiday differently is not used", () => {
    const context = {
      ...c(),
      publicHolidays: [{ date: "2027-01-18", name: "MLK Day" }],
    };
    const plain = [...base(), ...rows("ag", "01-18")];
    const traded = trade(plain, context).out;
    expect(weekendShareRefusal(traded, plain, context)).toBeNull();
    const moved = traded.map((a) =>
      a.date === "2027-01-18" ? { ...a, staffId: "low" } : a,
    );
    expect(weekendShareRefusal(moved, plain, context)).toBe("holiday shifts");
  });
});

/**
 * No trade takes a week below a nurse's contract hours (1.37.5; founder,
 * 2026-12-24: "a nurse contracted 36 hours is working 24 in one and 48 in
 * others, might not work"). At 0.9 a week is 36 hours, three shifts. The weeks
 * here are those of Monday 01-04, 01-11, 01-18 and 01-25.
 */
describe("contract hours in every week, in every trade (1.37.5)", () => {
  const at = (fte: number) => ({ fte });
  /** Hours of the four weeks. */
  const weeksOf = (list: AssignmentDraft[], id: string) =>
    ["2027-01-04", "2027-01-11", "2027-01-18", "2027-01-25"].map((w) =>
      list
        .filter(
          (a) => a.staffId === id && a.date >= w && a.date <= addDays(w, 6),
        )
        .reduce((n, a) => n + a.durationHours, 0),
    );
  // low has a full week, and room in the week of hi's weekend; hi likewise.
  const across = () => [
    ...rows("low", "01-04 01-05 01-06 01-12"),
    ...rows("hi", "01-16 01-17 01-04 01-23 01-24"),
  ];

  it("refused when the nurse who takes the weekend would have a week below", () => {
    const c = ctx([nurse("low", at(0.9)), nurse("hi", at(0.9))]);
    // The one trade of the old rule: 36 hours to 12 in the week of 01-04.
    refused(across(), c, "below contract");
    expect(weeksOf(across(), "low")).toEqual([36, 12, 0, 0]);
  });

  it("refused when only the nurse who gives it would", () => {
    // low has 48 hours in the first week and a contract of 24, so she can give
    // two shifts of it; hi would go from 36 hours to 12 in the weekend's week.
    const c = ctx([nurse("low", at(0.6)), nurse("hi", at(0.9))]);
    const input = [
      ...rows("low", "01-04 01-05 01-06 01-07"),
      ...rows("hi", "01-14 01-16 01-17 01-23 01-24 01-30 01-31"),
    ];
    refused(input, c, "below contract");
  });

  it("made when every week keeps its hours", () => {
    const c = ctx([nurse("low", at(0.9)), nurse("hi", at(0.9))]);
    const input = [
      ...rows("low", "01-11 01-12 01-14 01-25 01-26 01-27"),
      ...rows("hi", "01-13 01-16 01-17 01-28 01-30 01-31"),
    ];
    const { out } = trade(input, c);
    expect(weekendRowsOf(out, "low")).toBe(2);
    for (const id of ["low", "hi"])
      expect(weeksOf(out, id)).toEqual(weeksOf(input, id));
  });

  it("the finished build is held to it too, whatever ran after the trade", () => {
    const c = ctx([nurse("low", at(0.9)), nurse("hi", at(0.9))]);
    const plain = base();
    const traded = trade(plain, c).out;
    expect(weekendShareRefusal(traded, plain, c)).toBeNull();
    // Stands for a later step that moved a weekday shift to another week.
    const moved = traded.map((a) =>
      a.staffId === "low" && a.date === "2027-01-25"
        ? { ...a, date: "2027-01-05", shiftId: "d-2027-01-05" }
        : a,
    );
    expect(weekendShareRefusal(moved, plain, c)).toBe("below contract");
  });

  it("the card names it as the reason for the nurses it kept from a trade", () => {
    const c = ctx([nurse("low", at(0.9)), nurse("hi", at(0.9))]);
    const input = across();
    const { outcome, result } = finishWithWeekendTrade(
      input,
      c,
      FAIR,
      (assignments) => ({ assignments }),
    );
    expect(outcome).toEqual({
      kept: false,
      refused: null,
      belowContract: ["low"],
    });
    const share = weekendShareFigures(result.assignments, c)!;
    expect(withTradeRefusal(share, outcome).low).toMatchObject([
      { staffId: "low", tradeWorse: "below contract" },
    ]);
    // Kept from it by something else: that is not the reason.
    const onLeave = ctx([nurse("low", at(0.9)), nurse("hi", at(0.9))], {
      staffLeaves: SATURDAYS.slice(1, 3).map((date) => ({
        id: date,
        staffId: "low",
        startDate: date,
        endDate: date,
        status: "approved",
      })) as unknown as StaffLeaveInfo[],
    });
    expect(
      finishWithWeekendTrade(input, onLeave, FAIR, (assignments) => ({
        assignments,
      })).outcome.belowContract,
    ).toBeUndefined();
  });
});
