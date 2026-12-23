import { describe, it, expect, vi } from "vitest";
import {
  buildTargets,
  isHomeStaff,
  isRegularStaff,
  outsidePeriodHours,
  periodHours,
  periodInfo,
  weeklyContractHours,
  withinContract,
} from "@/lib/engine/scheduler/contract";
import { SchedulerState } from "@/lib/engine/scheduler/state";
import type {
  AssignmentDraft,
  SchedulerContext,
} from "@/lib/engine/scheduler/types";
import type { StaffInfo, StaffLeaveInfo } from "@/lib/engine/rules/types";
import { addDays } from "@/lib/date/week";
import { defaultUnitConfig, makeShift, makeStaff } from "../helpers/context";

// 2026-02-02 is a Monday; 42 days = six whole Monday-to-Sunday weeks.
const MONDAY = "2026-02-02";

function shiftsFor(startDate: string, days: number, durationHours = 12) {
  const shifts = [];
  for (let i = 0; i < days; i++) {
    shifts.push(
      makeShift({
        id: `s-${i}`,
        date: addDays(startDate, i),
        durationHours,
      }),
    );
  }
  return shifts;
}

function buildCtx(
  staff: StaffInfo[],
  opts: {
    start?: string;
    days?: number;
    durationHours?: number;
    leaves?: StaffLeaveInfo[];
  } = {},
): SchedulerContext {
  const shifts = shiftsFor(
    opts.start ?? MONDAY,
    opts.days ?? 42,
    opts.durationHours ?? 12,
  );
  return {
    scheduleId: "sched-1",
    shifts,
    shiftMap: new Map(shifts.map((s) => [s.id, s])),
    staffList: staff,
    staffMap: new Map(staff.map((s) => [s.id, s])),
    prnAvailability: [],
    staffLeaves: opts.leaves ?? [],
    unitConfig: defaultUnitConfig,
    scheduleUnit: "ICU",
    publicHolidays: [],
  };
}

function draft(staffId: string, date: string, hours = 12): AssignmentDraft {
  return {
    shiftId: `d-${staffId}-${date}`,
    staffId,
    date,
    shiftType: "day",
    startTime: "07:00",
    endTime: "19:00",
    durationHours: hours,
    unit: "ICU",
    isChargeNurse: false,
    isOvertime: false,
    isFloat: false,
    floatFromUnit: null,
  };
}

function stateWith(...drafts: AssignmentDraft[]): SchedulerState {
  const state = new SchedulerState();
  for (const d of drafts) state.addAssignment(d);
  return state;
}

function targetOf(staff: StaffInfo, ctx: SchedulerContext): number {
  return buildTargets(ctx).get(staff.id) ?? NaN;
}

describe("isRegularStaff", () => {
  it("is true for full_time, part_time and float only", () => {
    const type = (employmentType: string) =>
      isRegularStaff(makeStaff({ employmentType }));
    expect(type("full_time")).toBe(true);
    expect(type("part_time")).toBe(true);
    expect(type("float")).toBe(true);
    expect(type("per_diem")).toBe(false);
    expect(type("agency")).toBe(false);
  });
});

describe("weeklyContractHours", () => {
  it("is maxHoursPerWeek (default 40) times fte for regular staff", () => {
    expect(weeklyContractHours(makeStaff({ fte: 0.9 }))).toBeCloseTo(36);
    expect(
      weeklyContractHours(makeStaff({ employmentType: "part_time", fte: 0.6 })),
    ).toBeCloseTo(24);
    expect(weeklyContractHours(makeStaff({ fte: 1.0 }))).toBeCloseTo(40);
    expect(
      weeklyContractHours(
        makeStaff({
          fte: 0.9,
          preferences: {
            preferredShift: "day",
            maxHoursPerWeek: 30,
            maxConsecutiveDays: 3,
            preferredDaysOff: [],
            avoidWeekends: false,
          },
        }),
      ),
    ).toBeCloseTo(27);
    expect(
      weeklyContractHours(makeStaff({ employmentType: "float", fte: 0.9 })),
    ).toBeCloseTo(36);
  });

  it("is 0 for per_diem and agency at any fte", () => {
    expect(
      weeklyContractHours(makeStaff({ employmentType: "per_diem", fte: 0.9 })),
    ).toBe(0);
    expect(
      weeklyContractHours(makeStaff({ employmentType: "per_diem", fte: 0 })),
    ).toBe(0);
    expect(
      weeklyContractHours(makeStaff({ employmentType: "agency", fte: 1.0 })),
    ).toBe(0);
  });
});

describe("periodInfo", () => {
  it("reads first and last shift date, day count and the usual shift length", () => {
    const ctx = buildCtx([makeStaff()]);
    expect(periodInfo(ctx)).toEqual({
      start: MONDAY,
      end: addDays(MONDAY, 41),
      days: 42,
      shiftHours: 12,
    });
  });

  it("takes the most common durationHours as the usual shift length", () => {
    const ctx = buildCtx([makeStaff()], { days: 6, durationHours: 8 });
    ctx.shifts.push(makeShift({ id: "odd", date: MONDAY, durationHours: 12 }));
    expect(periodInfo(ctx).shiftHours).toBe(8);
  });
});

describe("buildTargets (42-day period, 12-hour shifts)", () => {
  it("gives 0.9 FTE 216, 0.6 FTE 144 and 0.75 FTE 180", () => {
    const a = makeStaff({ id: "a", fte: 0.9 });
    const b = makeStaff({ id: "b", employmentType: "part_time", fte: 0.6 });
    const c = makeStaff({ id: "c", employmentType: "part_time", fte: 0.75 });
    const ctx = buildCtx([a, b, c]);
    const targets = buildTargets(ctx);
    expect(targets.get("a")).toBe(216);
    expect(targets.get("b")).toBe(144);
    expect(targets.get("c")).toBe(180);
  });

  it("caps 1.0 FTE at three 12-hour shifts a week (216)", () => {
    const a = makeStaff({ id: "a", fte: 1.0 });
    expect(targetOf(a, buildCtx([a]))).toBe(216);
  });

  it("halves the target for a nurse on approved leave for 21 of the 42 days", () => {
    const a = makeStaff({ id: "a", fte: 0.9 });
    const leave: StaffLeaveInfo = {
      staffId: "a",
      startDate: addDays(MONDAY, 21),
      endDate: addDays(MONDAY, 41),
      status: "approved",
    };
    expect(targetOf(a, buildCtx([a], { leaves: [leave] }))).toBe(108);
  });

  it("counts the days before her hire date like leave, once where both fall (1.35.1)", () => {
    vi.useFakeTimers({
      toFake: ["Date"],
      now: new Date(`${addDays(MONDAY, -7)}T18:00Z`),
    });
    const a = makeStaff({ id: "a", fte: 0.9, hireDate: addDays(MONDAY, 21) });
    const leave: StaffLeaveInfo = {
      staffId: "a",
      startDate: addDays(MONDAY, 14),
      endDate: addDays(MONDAY, 20),
      status: "approved",
    };
    expect(targetOf(a, buildCtx([a]))).toBe(108);
    expect(targetOf(a, buildCtx([a], { leaves: [leave] }))).toBe(108);
    const known = makeStaff({ id: "a", fte: 0.9, hireDate: "" });
    expect(targetOf(known, buildCtx([known]))).toBe(216);
    // Once she has started, the days before are not taken off (1.36.0).
    vi.setSystemTime(new Date(`${addDays(MONDAY, 21)}T18:00Z`));
    expect(targetOf(a, buildCtx([a]))).toBe(216);
    vi.useRealTimers();
  });

  it("clips leave that spills outside the period and ignores other staff's leave", () => {
    const a = makeStaff({ id: "a", fte: 0.9 });
    const leaves: StaffLeaveInfo[] = [
      {
        staffId: "a",
        startDate: addDays(MONDAY, 21),
        endDate: addDays(MONDAY, 80),
        status: "approved",
      },
      {
        staffId: "other",
        startDate: MONDAY,
        endDate: addDays(MONDAY, 41),
        status: "approved",
      },
    ];
    expect(targetOf(a, buildCtx([a], { leaves }))).toBe(108);
  });

  it("does not reduce the target for a pending leave", () => {
    const a = makeStaff({ id: "a", fte: 0.9 });
    const leave: StaffLeaveInfo = {
      staffId: "a",
      startDate: addDays(MONDAY, 21),
      endDate: addDays(MONDAY, 41),
      status: "pending",
    };
    expect(targetOf(a, buildCtx([a], { leaves: [leave] }))).toBe(216);
  });

  it("is 0 for per_diem and agency", () => {
    const p = makeStaff({ id: "p", employmentType: "per_diem", fte: 0.9 });
    const g = makeStaff({ id: "g", employmentType: "agency", fte: 1.0 });
    const targets = buildTargets(buildCtx([p, g]));
    expect(targets.get("p")).toBe(0);
    expect(targets.get("g")).toBe(0);
  });

  it("scales a period that starts mid-week: 10 days from a Thursday gives 0.9 FTE 48", () => {
    const a = makeStaff({ id: "a", fte: 0.9 });
    const thursday = "2026-02-05";
    const ctx = buildCtx([a], { start: thursday, days: 10 });
    expect(periodInfo(ctx).days).toBe(10);
    expect(targetOf(a, ctx)).toBe(48); // 36 * 10/7 = 51.4 -> nearest 12
  });

  it("rounds half up to the next whole shift", () => {
    // 0.3 FTE: 12 * 7/7 = 12 per 7 days; 3.5-shift case: 0.45 FTE = 18/week,
    // 7 days -> 18 = 1.5 shifts -> 2 shifts = 24.
    const a = makeStaff({ id: "a", employmentType: "part_time", fte: 0.45 });
    expect(targetOf(a, buildCtx([a], { days: 7 }))).toBe(24);
  });
});

describe("periodHours", () => {
  it("ignores a seeded assignment dated the day before period.start", () => {
    const ctx = buildCtx([makeStaff({ id: "a" })]);
    const period = periodInfo(ctx);
    const state = stateWith(
      draft("a", addDays(MONDAY, -1)),
      draft("a", MONDAY),
      draft("a", addDays(MONDAY, 3)),
    );
    expect(periodHours("a", state, period)).toBe(24);
  });
});

describe("withinContract", () => {
  const nurse06 = makeStaff({
    id: "a",
    employmentType: "part_time",
    fte: 0.6,
  });

  it("lets a 0.6 FTE nurse take a second 12-hour shift in a week, not a third", () => {
    const ctx = buildCtx([nurse06]);
    const period = periodInfo(ctx);
    const targets = buildTargets(ctx);
    const shift = makeShift({ id: "new", date: addDays(MONDAY, 2) });

    const one = stateWith(draft("a", MONDAY));
    expect(withinContract(nurse06, shift, one, targets, period)).toBe(true);

    const two = stateWith(draft("a", MONDAY), draft("a", addDays(MONDAY, 1)));
    expect(withinContract(nurse06, shift, two, targets, period)).toBe(false);
  });

  it("is false for 0.9 FTE with 24 h this week once period hours are at target", () => {
    const nurse09 = makeStaff({ id: "b", fte: 0.9 });
    const leave: StaffLeaveInfo = {
      staffId: "b",
      startDate: addDays(MONDAY, 21),
      endDate: addDays(MONDAY, 41),
      status: "approved",
    };
    const ctx = buildCtx([nurse09], { leaves: [leave] });
    const period = periodInfo(ctx);
    const targets = buildTargets(ctx); // 108
    expect(targets.get("b")).toBe(108);
    // Weeks 1-3 hold 4, 3 and 2 shifts = 108 h; this week (week 3) has 24 h.
    const days = [0, 1, 2, 3, 7, 8, 9, 14, 15];
    const state = stateWith(...days.map((d) => draft("b", addDays(MONDAY, d))));
    expect(periodHours("b", state, period)).toBe(108);
    expect(state.getWeeklyHours("b", addDays(MONDAY, 16))).toBe(24);
    const shift = makeShift({ id: "new", date: addDays(MONDAY, 16) });
    expect(withinContract(nurse09, shift, state, targets, period)).toBe(false);
    // The weekly limit alone (36 h) would allow it: the target is what says no.
    const loose = new Map([["b", 216]]);
    expect(withinContract(nurse09, shift, state, loose, period)).toBe(true);
  });

  it("lets 0.75 FTE with 24 h this week take a third shift while under target", () => {
    const nurse075 = makeStaff({
      id: "c",
      employmentType: "part_time",
      fte: 0.75,
    });
    const ctx = buildCtx([nurse075]);
    const period = periodInfo(ctx);
    const targets = buildTargets(ctx); // 180
    const state = stateWith(draft("c", MONDAY), draft("c", addDays(MONDAY, 1)));
    const shift = makeShift({ id: "new", date: addDays(MONDAY, 2) });
    // weekly contract 30 rounds up to 36: a third 12 h shift fits.
    expect(withinContract(nurse075, shift, state, targets, period)).toBe(true);
    // ...but a fourth does not.
    const three = stateWith(
      draft("c", MONDAY),
      draft("c", addDays(MONDAY, 1)),
      draft("c", addDays(MONDAY, 2)),
    );
    const fourth = makeShift({ id: "new2", date: addDays(MONDAY, 3) });
    expect(withinContract(nurse075, fourth, three, targets, period)).toBe(
      false,
    );
  });

  it("never passes 40 hours: a 1.0 FTE nurse with 36 h gets no fourth 12-hour shift, with 24 h she does", () => {
    const full = makeStaff({ id: "f" });
    const ctx = buildCtx([full]);
    const period = periodInfo(ctx);
    const targets = buildTargets(ctx); // 216: the target does not say no
    const shift = makeShift({ id: "new", date: addDays(MONDAY, 3) });
    const three = stateWith(
      draft("f", MONDAY),
      draft("f", addDays(MONDAY, 1)),
      draft("f", addDays(MONDAY, 2)),
    );
    expect(withinContract(full, shift, three, targets, period)).toBe(false);
    const two = stateWith(draft("f", MONDAY), draft("f", addDays(MONDAY, 1)));
    expect(withinContract(full, shift, two, targets, period)).toBe(true);
  });

  it("on 8-hour shifts a 1.0 FTE nurse with 32 h gets a fifth shift, with 40 h not", () => {
    const full = makeStaff({ id: "f" });
    const ctx = buildCtx([full], { durationHours: 8 });
    const period = periodInfo(ctx);
    const targets = buildTargets(ctx);
    const shift = makeShift({
      id: "new",
      date: addDays(MONDAY, 4),
      durationHours: 8,
    });
    const four = stateWith(
      ...[0, 1, 2, 3].map((d) => draft("f", addDays(MONDAY, d), 8)),
    );
    expect(withinContract(full, shift, four, targets, period)).toBe(true);
    const five = stateWith(
      ...[0, 1, 2, 3, 5].map((d) => draft("f", addDays(MONDAY, d), 8)),
    );
    expect(withinContract(full, shift, five, targets, period)).toBe(false);
  });

  it("is always false for per_diem and agency", () => {
    const perDiem = makeStaff({
      id: "p",
      employmentType: "per_diem",
      fte: 0.5,
    });
    const agency = makeStaff({ id: "g", employmentType: "agency" });
    const ctx = buildCtx([perDiem, agency]);
    const period = periodInfo(ctx);
    const targets = buildTargets(ctx);
    const shift = makeShift({ id: "new", date: MONDAY });
    const empty = new SchedulerState();
    expect(withinContract(perDiem, shift, empty, targets, period)).toBe(false);
    expect(withinContract(agency, shift, empty, targets, period)).toBe(false);
  });

  it("does not count prior-period seed rows toward period hours or the target", () => {
    const ctx = buildCtx([nurse06]);
    const period = periodInfo(ctx);
    const targets = buildTargets(ctx);
    // Prior-week rows sit in an earlier Monday-to-Sunday week, so they count
    // toward neither this week's check nor the period total.
    const state = stateWith(
      draft("a", addDays(MONDAY, -3)),
      draft("a", addDays(MONDAY, -2)),
      draft("a", addDays(MONDAY, -1)),
    );
    const shift = makeShift({ id: "new", date: MONDAY });
    expect(withinContract(nurse06, shift, state, targets, period)).toBe(true);
  });

  it("checks the Monday-to-Sunday week the shift falls in when the period starts mid-week", () => {
    const thursday = "2026-02-05";
    const nurse = makeStaff({ id: "a", employmentType: "part_time", fte: 0.6 });
    const ctx = buildCtx([nurse], { start: thursday, days: 10 });
    const period = periodInfo(ctx);
    const targets = buildTargets(ctx); // 24 * 10/7 = 34.3 -> 36
    expect(targets.get("a")).toBe(36);
    // Two shifts in the first (partial) week reach the weekly cap of 24.
    const state = stateWith(draft("a", thursday), draft("a", "2026-02-06"));
    const sunday = makeShift({ id: "x", date: "2026-02-08" });
    expect(withinContract(nurse, sunday, state, targets, period)).toBe(false);
    // The next Monday starts a new week: allowed (36 h period target not hit).
    const nextMonday = makeShift({ id: "y", date: "2026-02-09" });
    expect(withinContract(nurse, nextMonday, state, targets, period)).toBe(
      true,
    );
  });
});

describe("home staff: the unit's own active nurses", () => {
  it("an inactive full-timer has target 0", () => {
    const inactive = makeStaff({ id: "x", isActive: false });
    const ctx = buildCtx([inactive, makeStaff({ id: "y" })]);
    expect(isHomeStaff(inactive, ctx)).toBe(false);
    expect(targetOf(inactive, ctx)).toBe(0);
    expect(targetOf(makeStaff({ id: "y" }), ctx)).toBe(216);
  });

  it("an other-unit full-timer has target 0 and is never within contract", () => {
    const other = makeStaff({ id: "o", homeUnit: "Med-Surg" });
    const ctx = buildCtx([other]);
    expect(isHomeStaff(other, ctx)).toBe(false);
    expect(targetOf(other, ctx)).toBe(0);
    const shift = makeShift({ id: "new", date: addDays(MONDAY, 2) });
    expect(
      withinContract(
        other,
        shift,
        stateWith(),
        buildTargets(ctx),
        periodInfo(ctx),
      ),
    ).toBe(false);
  });

  it("a float nurse with no home unit is home staff of a unit she is trained for, and has a target", () => {
    const float = makeStaff({
      id: "f",
      employmentType: "float",
      homeUnit: null,
      crossTrainedUnits: ["ICU"],
    });
    const ctx = buildCtx([float]);
    expect(isHomeStaff(float, ctx)).toBe(true);
    expect(targetOf(float, ctx)).toBe(216);
  });

  it("a float nurse trained only for another unit is not home staff here: target 0, never within contract", () => {
    const float = makeStaff({
      id: "f",
      employmentType: "float",
      homeUnit: null,
      crossTrainedUnits: ["Med-Surg"],
    });
    const ctx = buildCtx([float]);
    expect(isHomeStaff(float, ctx)).toBe(false);
    expect(targetOf(float, ctx)).toBe(0);
    const shift = makeShift({ id: "new", date: addDays(MONDAY, 2) });
    expect(
      withinContract(
        float,
        shift,
        stateWith(),
        buildTargets(ctx),
        periodInfo(ctx),
      ),
    ).toBe(false);
  });

  it("a float nurse trained for no unit at all is home staff nowhere", () => {
    const float = makeStaff({
      id: "f",
      employmentType: "float",
      homeUnit: null,
      crossTrainedUnits: [],
    });
    const ctx = buildCtx([float]);
    expect(isHomeStaff(float, ctx)).toBe(false);
    expect(targetOf(float, ctx)).toBe(0);
  });

  it("a float nurse trained for both units is home staff in both, with her own target in each", () => {
    const float = makeStaff({
      id: "f",
      employmentType: "float",
      homeUnit: null,
      crossTrainedUnits: ["ICU", "Med-Surg"],
    });
    const icu = buildCtx([float]);
    const medSurg = { ...buildCtx([float]), scheduleUnit: "Med-Surg" };
    expect(isHomeStaff(float, icu)).toBe(true);
    expect(isHomeStaff(float, medSurg)).toBe(true);
    expect(targetOf(float, icu)).toBe(216);
    expect(targetOf(float, medSurg)).toBe(216);
  });

  it("a nurse with a home unit is home staff of that unit only, whatever she is cross-trained for", () => {
    const nurse = makeStaff({
      id: "n",
      homeUnit: "Med-Surg",
      crossTrainedUnits: ["ICU"],
    });
    expect(isHomeStaff(nurse, buildCtx([nurse]))).toBe(false);
  });
});

describe("outside assignments: hours the nurse holds in other units", () => {
  /** A row seeded from another schedule (an outside assignment). */
  function outsideRow(
    staffId: string,
    date: string,
    opts: Partial<AssignmentDraft> = {},
  ): AssignmentDraft {
    return {
      ...draft(staffId, date),
      shiftId: `outside:${staffId}:${date}`,
      unit: "Med-Surg",
      outside: true,
      outsideWindow: "inside",
      ...opts,
    };
  }
  const ctxWith = (staff: StaffInfo[], rows: AssignmentDraft[]) => ({
    ...buildCtx(staff),
    priorAssignments: rows,
  });
  const ann = () => makeStaff({ id: "ann", fte: 0.9 }); // 216 hours

  it("outsidePeriodHours sums only the nurse's outside rows inside the period", () => {
    const ctx = ctxWith(
      [ann()],
      [
        outsideRow("ann", addDays(MONDAY, 1)),
        outsideRow("ann", addDays(MONDAY, 2)),
        outsideRow("ann", addDays(MONDAY, 3), { durationHours: 8 }),
        // before and after the period: not period hours
        outsideRow("ann", addDays(MONDAY, -2), { outsideWindow: "before" }),
        outsideRow("ann", addDays(MONDAY, 43), { outsideWindow: "after" }),
        // someone else's
        outsideRow("bob", addDays(MONDAY, 1)),
      ],
    );
    expect(outsidePeriodHours("ann", ctx, periodInfo(ctx))).toBe(32);
    expect(outsidePeriodHours("nobody", ctx, periodInfo(ctx))).toBe(0);
  });

  it("this schedule's target is the period target less the outside hours (216 - 36 = 180), never below 0", () => {
    const rows = [1, 2, 3].map((i) => outsideRow("ann", addDays(MONDAY, i)));
    const ctx = ctxWith([ann()], rows);
    expect(targetOf(ann(), ctx)).toBe(180);

    const heavy = Array.from({ length: 20 }, (_, i) =>
      outsideRow("ann", addDays(MONDAY, i)),
    );
    expect(targetOf(ann(), ctxWith([ann()], heavy))).toBe(0);
  });

  it("a nurse with no outside rows keeps the target she had", () => {
    const ctx = ctxWith([ann()], [outsideRow("bob", addDays(MONDAY, 1))]);
    expect(targetOf(ann(), ctx)).toBe(216);
  });

  it("a float nurse with no home unit gets the reduced target in every unit's schedule", () => {
    const pool = makeStaff({
      id: "pool",
      employmentType: "float",
      homeUnit: null,
      crossTrainedUnits: ["ICU", "Med-Surg"],
      fte: 0.9,
    });
    const ctx = ctxWith([pool], [outsideRow("pool", addDays(MONDAY, 1))]);
    expect(targetOf(pool, ctx)).toBe(204);
  });

  it("periodHours counts this schedule's own rows only", () => {
    const outside = outsideRow("ann", addDays(MONDAY, 1));
    const own = draft("ann", addDays(MONDAY, 2));
    const state = stateWith(outside, own);
    const ctx = ctxWith([ann()], [outside]);
    expect(periodHours("ann", state, periodInfo(ctx))).toBe(12);
  });

  it("within contract still counts every hour of the week: a third shift in a week holding two outside shifts of a 0.6 FTE nurse is refused", () => {
    const part = makeStaff({
      id: "p",
      employmentType: "part_time",
      fte: 0.6, // 24 h a week: two 12-hour shifts
    });
    const outside = [1, 2].map((i) => outsideRow("p", addDays(MONDAY, i)));
    const ctx = ctxWith([part], outside);
    const state = stateWith(...outside);
    const shift = makeShift({ id: "new", date: addDays(MONDAY, 3) });
    expect(
      withinContract(part, shift, state, buildTargets(ctx), periodInfo(ctx)),
    ).toBe(false);
    // The same week with one outside shift still has room.
    const ctx1 = ctxWith([part], outside.slice(0, 1));
    expect(
      withinContract(
        part,
        shift,
        stateWith(outside[0]),
        buildTargets(ctx1),
        periodInfo(ctx1),
      ),
    ).toBe(true);
  });

  it("the reduced period target leaves room for one own shift and then refuses", () => {
    // Two weeks (target 72): 5 outside shifts (60 h) leave 12 h for this schedule.
    const rows = [0, 1, 2, 7, 8].map((o) =>
      outsideRow("ann", addDays(MONDAY, o)),
    );
    const base = buildCtx([ann()], { days: 14 });
    const ctx = { ...base, priorAssignments: rows };
    const targets = buildTargets(ctx);
    expect(targets.get("ann")).toBe(12);
    const first = makeShift({ id: "n", date: addDays(MONDAY, 9) });
    const state = stateWith(...rows);
    expect(withinContract(ann(), first, state, targets, periodInfo(ctx))).toBe(
      true,
    );
    state.addAssignment(draft("ann", addDays(MONDAY, 9)));
    const next = makeShift({ id: "n2", date: addDays(MONDAY, 11) });
    expect(withinContract(ann(), next, state, targets, periodInfo(ctx))).toBe(
      false,
    );
  });
});
