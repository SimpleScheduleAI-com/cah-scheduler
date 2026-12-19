/**
 * Overtime that a one-step or two-step move can relieve (spec 5.1).
 *
 * Found on short-staffed rosters: every overtime shift the generator produced
 * was a charge nurse's fourth shift of the week, made in construction and never
 * changed later. In one week Denise (charge-qualified) worked three ordinary
 * shifts on days when per-diem RNs who had offered those days went unused, and
 * on Sunday the only charge nurse still allowed to work was Carol, on her
 * fourth shift. One per-diem shift earlier in the week would have left Denise
 * free to lead Sunday.
 *
 * - relievableOvertime lists the overtime assignments for which a move exists.
 * - relieveOvertime applies such moves until none is left; every move lowers
 *   the total hours over 40, so it ends.
 * - generateSchedule runs it after the weekend sweep and before the agency pass.
 */
// No database queries here, but imported modules open @/db: an empty scratch file.
import "../helpers/empty-scratch-db";
import { describe, it, expect, vi } from "vitest";
import {
  relievableOvertime,
  relieveOvertime,
} from "@/lib/engine/scheduler/overtime-relief";
import { recomputeOvertimeFlags } from "@/lib/engine/scheduler/local-search";
import { levelAndRelieve } from "@/lib/engine/scheduler/level-and-relieve";
import { levelHours } from "@/lib/engine/scheduler/levelling";
import { greedyConstruct } from "@/lib/engine/scheduler/greedy";
import {
  BALANCED,
  COST_OPTIMIZED,
  FAIR,
} from "@/lib/engine/scheduler/weight-profiles";
import type {
  AssignmentDraft,
  SchedulerContext,
} from "@/lib/engine/scheduler/types";
import type { ShiftInfo, StaffInfo } from "@/lib/engine/rules/types";
import { addDays, getWeekStart } from "@/lib/date/week";
import { canBeCharge } from "@/lib/staffing/qualifications";
import {
  defaultUnitConfig,
  makeNeed,
  makeShift,
  makeStaff,
} from "../helpers/context";

// Wrapped so a test can see each flag refresh (one per applied move) and the
// pipeline order.
vi.mock("@/lib/engine/scheduler/local-search", async () => {
  const actual = await vi.importActual<
    typeof import("@/lib/engine/scheduler/local-search")
  >("@/lib/engine/scheduler/local-search");
  return {
    ...actual,
    recomputeOvertimeFlags: vi.fn(actual.recomputeOvertimeFlags),
    weekendRedistributionSweep: vi.fn(actual.weekendRedistributionSweep),
  };
});
vi.mock("@/lib/engine/scheduler/overtime-relief", async () => {
  const actual = await vi.importActual<
    typeof import("@/lib/engine/scheduler/overtime-relief")
  >("@/lib/engine/scheduler/overtime-relief");
  return { ...actual, relieveOvertime: vi.fn(actual.relieveOvertime) };
});
vi.mock("@/lib/engine/scheduler/agency", async () => {
  const actual = await vi.importActual<
    typeof import("@/lib/engine/scheduler/agency")
  >("@/lib/engine/scheduler/agency");
  return {
    ...actual,
    replaceAgencyShifts: vi.fn(actual.replaceAgencyShifts),
  };
});
vi.mock("@/lib/engine/scheduler/levelling", async () => {
  const actual = await vi.importActual<
    typeof import("@/lib/engine/scheduler/levelling")
  >("@/lib/engine/scheduler/levelling");
  return { ...actual, levelHours: vi.fn(actual.levelHours) };
});
vi.mock("@/lib/engine/scheduler/greedy", async () => {
  const actual = await vi.importActual<
    typeof import("@/lib/engine/scheduler/greedy")
  >("@/lib/engine/scheduler/greedy");
  return { ...actual, greedyConstruct: vi.fn(actual.greedyConstruct) };
});
vi.mock("@/lib/engine/rule-engine", () => ({ buildContext: vi.fn() }));

// 2026-02-02 is a Monday: two Monday-to-Sunday weeks of Med-Surg day shifts.
const MONDAY = "2026-02-02";
const UNIT = "Med-Surg";
const day = (offset: number) => addDays(MONDAY, offset);
const THURSDAY = day(3);
const FRIDAY = day(4);
const SATURDAY = day(5);
const SUNDAY = day(6);

/** The 12-hour day shift of a date; the Sunday of week 1 needs a charge nurse. */
function dayShift(date: string): ShiftInfo {
  return makeShift({
    id: `sh-${date}`,
    date,
    unit: UNIT,
    requiredStaffCount: 1,
    requiresChargeNurse: date === SUNDAY,
  });
}

function nurse(id: string, overrides: Partial<StaffInfo> = {}): StaffInfo {
  return makeStaff({ id, fte: 0.9, homeUnit: UNIT, ...overrides });
}
const chargeRN = (id: string, overrides: Partial<StaffInfo> = {}) =>
  nurse(id, {
    isChargeNurseQualified: true,
    icuCompetencyLevel: 4,
    ...overrides,
  });
const perDiemRN = (id: string, overrides: Partial<StaffInfo> = {}) =>
  nurse(id, { employmentType: "per_diem", fte: 0, ...overrides });

function buildCtx(
  staff: StaffInfo[],
  overrides: Partial<SchedulerContext> = {},
  extraShifts: ShiftInfo[] = [],
): SchedulerContext {
  const shifts: ShiftInfo[] = [];
  for (let i = 0; i < 14; i++) shifts.push(dayShift(day(i)));
  shifts.push(...extraShifts);
  return {
    scheduleId: "sched-1",
    shifts,
    shiftMap: new Map(shifts.map((s) => [s.id, s])),
    staffList: staff,
    staffMap: new Map(staff.map((s) => [s.id, s])),
    prnAvailability: [],
    staffLeaves: [],
    unitConfig: { ...defaultUnitConfig, name: UNIT },
    scheduleUnit: UNIT,
    publicHolidays: [],
    priorAssignments: [],
    ...overrides,
  };
}

function onShift(
  staffId: string,
  shift: ShiftInfo,
  isChargeNurse = false,
): AssignmentDraft {
  return {
    shiftId: shift.id,
    staffId,
    date: shift.date,
    shiftType: shift.shiftType,
    startTime: shift.startTime,
    endTime: shift.endTime,
    durationHours: shift.durationHours,
    unit: shift.unit,
    isChargeNurse,
    isOvertime: false,
    isFloat: false,
    floatFromUnit: null,
  };
}
const draft = (staffId: string, date: string, isChargeNurse = false) =>
  onShift(staffId, dayShift(date), isChargeNurse);
const holds = (staffId: string, ...offsets: number[]) =>
  offsets.map((o) => draft(staffId, day(o)));
const leads = (staffId: string, ...offsets: number[]) =>
  offsets.map((o) => draft(staffId, day(o), true));

/** A 12-hour row worked in another unit (an outside row of the context). */
function outsideRow(staffId: string, date: string): AssignmentDraft {
  return {
    ...onShift(
      staffId,
      makeShift({ id: `outside:icu-${staffId}-${date}`, date, unit: "ICU" }),
    ),
    outside: true,
    outsideWindow: "inside",
  };
}

const whoOn = (list: AssignmentDraft[], date: string) =>
  list.filter((a) => a.date === date).map((a) => a.staffId);
const pairs = (list: AssignmentDraft[]) =>
  list.map((a) => `${a.shiftId}:${a.staffId}:${a.isChargeNurse}`).sort();

/** Total hours over 40 per nurse and week, her outside rows included. */
function hoursOver40(
  list: AssignmentDraft[],
  outside: AssignmentDraft[] = [],
): number {
  const week = new Map<string, number>();
  for (const a of [
    ...list,
    ...outside.filter((o) => o.countsTowardStaffing !== false),
  ]) {
    const key = `${a.staffId}:${getWeekStart(a.date)}`;
    week.set(key, (week.get(key) ?? 0) + a.durationHours);
  }
  let over = 0;
  for (const h of week.values()) over += Math.max(0, h - 40);
  return over;
}

describe("relievableOvertime and relieveOvertime", () => {
  it("two steps: a per-diem nurse takes Denise's Friday, so Denise leads Sunday instead of Carol's fourth shift", () => {
    // carol (charge): Mon, Tue, Wed and Sun as charge (48 h; Sunday is overtime).
    // denise (charge): Wed, Thu, Fri ordinary (36 h). pd offered Friday only.
    const list = [...leads("carol", 0, 1, 2, 6), ...holds("denise", 2, 3, 4)];
    const ctx = buildCtx(
      [chargeRN("carol"), chargeRN("denise"), perDiemRN("pd")],
      {
        prnAvailability: [{ staffId: "pd", availableDates: [FRIDAY] }],
      },
    );

    const before = relievableOvertime(list, ctx);
    expect(before.map((a) => a.date)).toEqual([SUNDAY]);
    const out = relieveOvertime(list, ctx, BALANCED);
    recomputeOvertimeFlags(out, []);
    expect(out.filter((a) => a.isOvertime)).toEqual([]);
    expect(whoOn(out, FRIDAY)).toContain("pd");
    expect(out.find((a) => a.date === SUNDAY && a.isChargeNurse)?.staffId).toBe(
      "denise",
    );
    expect(relievableOvertime(out, ctx)).toEqual([]);
  });

  it("one step: a free nurse with no overtime takes one of the overtime nurse's shifts", () => {
    // x works Monday to Thursday (48 h, Thursday is overtime); f works nothing.
    const list = holds("x", 0, 1, 2, 3);
    const ctx = buildCtx([nurse("x"), nurse("f")]);

    expect(relievableOvertime(list, ctx).map((a) => a.date)).toEqual([
      THURSDAY,
    ]);
    const out = relieveOvertime(list, ctx, BALANCED);
    recomputeOvertimeFlags(out, []);
    expect(out.filter((a) => a.isOvertime)).toEqual([]);
    // The flagged assignment is offered first.
    expect(whoOn(out, THURSDAY)).toEqual(["f"]);
    expect(out.filter((a) => a.staffId === "x")).toHaveLength(3);
  });

  it("leaves overtime nobody can relieve, and does not mutate its input", () => {
    // The only other nurse is on leave both weeks. Input flags are stale
    // (all false): a function that refreshed them in place would set Thursday's.
    const list = holds("x", 0, 1, 2, 3);
    const ctx = buildCtx([nurse("x"), nurse("y")], {
      staffLeaves: [
        {
          staffId: "y",
          startDate: day(0),
          endDate: day(13),
          status: "approved",
        },
      ],
    });
    const snapshot = JSON.stringify(list);

    expect(relievableOvertime(list, ctx)).toEqual([]);
    const out = relieveOvertime(list, ctx, BALANCED);
    expect(out).not.toBe(list);
    expect(pairs(out)).toEqual(pairs(list));
    expect(JSON.stringify(list)).toBe(snapshot);
  });

  it("never uses an agency nurse, a weekend-exempt nurse on a weekend, or a nurse who cannot be charge on a charge place", () => {
    const overWeekdays = holds("x", 0, 1, 2, 3);
    // Agency: free, but never a taker.
    const agency = buildCtx([
      nurse("x"),
      nurse("ag", { employmentType: "agency", fte: 0, homeUnit: null }),
    ]);
    expect(relievableOvertime(overWeekdays, agency)).toEqual([]);
    expect(pairs(relieveOvertime(overWeekdays, agency, BALANCED))).toEqual(
      pairs(overWeekdays),
    );

    // Weekend-exempt: x works Thursday to Sunday (Sunday is overtime); the
    // per-diem nurse offered only the weekend. Exempt, she is never a taker;
    // the same nurse not exempt is (the control).
    const overWeekend = holds("x", 3, 4, 5, 6);
    const weekendOnly = {
      prnAvailability: [{ staffId: "e", availableDates: [SATURDAY, SUNDAY] }],
    };
    const exempt = buildCtx(
      [nurse("x"), perDiemRN("e", { weekendExempt: true })],
      weekendOnly,
    );
    expect(relievableOvertime(overWeekend, exempt)).toEqual([]);
    const notExempt = buildCtx([nurse("x"), perDiemRN("e")], weekendOnly);
    expect(relievableOvertime(overWeekend, notExempt)).toHaveLength(1);

    // Charge places: x leads Monday to Thursday; a free nurse who cannot be
    // charge is never a taker; a charge-qualified one is (the control).
    const overCharge = leads("x", 0, 1, 2, 3);
    const notCharge = buildCtx([chargeRN("x"), nurse("n")]);
    expect(relievableOvertime(overCharge, notCharge)).toEqual([]);
    const canCharge = buildCtx([chargeRN("x"), chargeRN("n")]);
    expect(relievableOvertime(overCharge, canCharge)).toHaveLength(1);
  });

  it("counts a taker's hours in another unit that week (outside rows) and never moves an outside row", () => {
    const list = holds("x", 0, 1, 2, 3);
    // t works Friday, Saturday and Sunday in ICU (36 h): any shift of x's
    // would take her to 48. With only Friday and Saturday there (24 h) she can.
    const busy = buildCtx([nurse("x"), nurse("t")], {
      priorAssignments: [FRIDAY, SATURDAY, SUNDAY].map((d) =>
        outsideRow("t", d),
      ),
    });
    const busyOutside = JSON.stringify(busy.priorAssignments);
    expect(relievableOvertime(list, busy)).toEqual([]);
    const notGiven = relieveOvertime(list, busy, BALANCED);
    expect(notGiven.filter((a) => a.staffId === "t")).toEqual([]);
    expect(JSON.stringify(busy.priorAssignments)).toBe(busyOutside);
    const lighter = buildCtx([nurse("x"), nurse("t")], {
      priorAssignments: [FRIDAY, SATURDAY].map((d) => outsideRow("t", d)),
    });
    expect(relievableOvertime(list, lighter)).toHaveLength(1);

    // x works Monday and Tuesday in ICU (outside) and Wednesday and Thursday
    // here: Thursday is overtime. The per-diem nurse offered Monday only, the
    // day of an outside row: that row is never moved, so nothing is relieved.
    const xOutside = [day(0), day(1)].map((d) => outsideRow("x", d));
    const own = holds("x", 2, 3);
    const ctx = buildCtx([nurse("x"), perDiemRN("pd")], {
      priorAssignments: xOutside,
      prnAvailability: [{ staffId: "pd", availableDates: [day(0)] }],
    });
    const outsideBefore = JSON.stringify(ctx.priorAssignments);
    expect(relievableOvertime(own, ctx)).toEqual([]);
    const out = relieveOvertime(own, ctx, BALANCED);
    expect(pairs(out)).toEqual(pairs(own));
    // The outside rows are as they were: still x's, still on their days.
    expect(JSON.stringify(ctx.priorAssignments)).toBe(outsideBefore);
  });

  it("with 8-hour shifts, a taker at 32 hours is a taker (40) and one at 36 is not (44)", () => {
    // x works Monday to Wednesday on 12-hour days (36 h) and an 8-hour
    // Thursday (44 h, Thursday is overtime).
    const eight = (date: string, start: "07:00" | "15:00"): ShiftInfo =>
      makeShift({
        id: `${start === "07:00" ? "d8" : "e8"}-${date}`,
        date,
        unit: UNIT,
        startTime: start,
        endTime: start === "07:00" ? "15:00" : "23:00",
        durationHours: 8,
        requiredStaffCount: 1,
      });
    const extra: ShiftInfo[] = [];
    for (let i = 0; i < 7; i++) {
      extra.push(eight(day(i), "07:00"), eight(day(i), "15:00"));
    }
    const thursday8 = extra.find((s) => s.id === `d8-${THURSDAY}`)!;
    const list = [...holds("x", 0, 1, 2), onShift("x", thursday8)];
    // At32: 8-hour evenings Monday, Friday, Saturday and Sunday (32 h).
    const at32 = [0, 4, 5, 6].map((o) =>
      onShift(
        "at32",
        extra.find((s) => s.id === `e8-${day(o)}`)!,
      ),
    );
    // At36: 12-hour days Friday, Saturday and Sunday (36 h).
    const at36 = holds("at36", 4, 5, 6);

    const with36 = buildCtx([nurse("x"), nurse("at36")], {}, extra);
    expect(relievableOvertime([...list, ...at36], with36)).toEqual([]);

    const with32 = buildCtx([nurse("x"), nurse("at32")], {}, extra);
    const roster = [...list, ...at32];
    expect(relievableOvertime(roster, with32).map((a) => a.shiftId)).toEqual([
      thursday8.id,
    ]);
    const out = relieveOvertime(roster, with32, BALANCED);
    recomputeOvertimeFlags(out, []);
    expect(out.filter((a) => a.isOvertime)).toEqual([]);
    expect(out.find((a) => a.shiftId === thursday8.id)?.staffId).toBe("at32");
  });

  it("keeps the number of people on every shift and every shift's charge nurse", () => {
    for (const { ctx, built } of [denise(), builtRoster()]) {
      const out = relieveOvertime(built, ctx, BALANCED);
      const count = (list: AssignmentDraft[]) => {
        const m = new Map<string, number>();
        for (const a of list) m.set(a.shiftId, (m.get(a.shiftId) ?? 0) + 1);
        return [...m.entries()].sort();
      };
      expect(count(out)).toEqual(count(built));
      const chargeShifts = (list: AssignmentDraft[]) =>
        list
          .filter((a) => a.isChargeNurse)
          .map((a) => a.shiftId)
          .sort();
      expect(chargeShifts(out)).toEqual(chargeShifts(built));
      for (const a of out.filter((x) => x.isChargeNurse))
        expect(canBeCharge(ctx.staffMap.get(a.staffId))).toBe(true);
    }
  });

  it("ends: every move lowers total hours over 40", async () => {
    const { recomputeOvertimeFlags: spy } = vi.mocked(
      await import("@/lib/engine/scheduler/local-search"),
    );
    const actual = await vi.importActual<
      typeof import("@/lib/engine/scheduler/local-search")
    >("@/lib/engine/scheduler/local-search");
    for (const weights of [BALANCED, FAIR]) {
      const { ctx, built } = builtRoster();
      recomputeOvertimeFlags(built, []);
      const overtimeBefore = built.filter((a) => a.isOvertime).length;
      const reliefBefore = relievableOvertime(built, ctx).length;

      // One flag refresh at the start and one after each applied move: the
      // total hours over 40 seen at each refresh (read at the time of the
      // call: the list is changed in place) strictly falls.
      const totals: number[] = [];
      spy.mockImplementation((list, outside) => {
        totals.push(hoursOver40(list, [...(outside ?? [])]));
        actual.recomputeOvertimeFlags(list, outside);
      });
      let out: AssignmentDraft[];
      try {
        out = relieveOvertime(built, ctx, weights);
      } finally {
        spy.mockImplementation(actual.recomputeOvertimeFlags);
      }
      for (let k = 1; k < totals.length; k++)
        expect(totals[k]).toBeLessThan(totals[k - 1]);

      recomputeOvertimeFlags(out, []);
      const overtimeAfter = out.filter((a) => a.isOvertime).length;
      // The roster has relievable overtime, a move was made, overtime fell,
      // and nothing relievable is left. Measured (BALANCED and FAIR alike):
      // 13 overtime assignments, 7 relievable, 7 moves, 6 left.
      expect(reliefBefore).toBeGreaterThan(0);
      expect(totals.length).toBeGreaterThan(1);
      expect(overtimeAfter).toBeLessThan(overtimeBefore);
      expect(relievableOvertime(out, ctx)).toEqual([]);
    }
  });

  it("keeps an ICU shift's supervisor: a nurse who cannot supervise never replaces the only one", () => {
    // x (Level 4, the only RN who can supervise on Thursday) works Monday to
    // Thursday in ICU (48 h, Thursday is overtime); o works Thursday with her.
    // f (Level 3) offered Thursday only: a valid taker but for supervision.
    const icu = (date: string) =>
      makeShift({
        id: `icu-${date}`,
        date,
        unit: "ICU",
        requiredStaffCount: 2,
      });
    const icuShifts = [0, 1, 2, 3].map((o) => icu(day(o)));
    const list = [
      ...icuShifts.map((sh) => onShift("x", sh)),
      onShift("o", icuShifts[3]),
    ];
    const staffWith = (oLevel: number) => [
      nurse("x", { homeUnit: "ICU", icuCompetencyLevel: 4 }),
      nurse("o", { homeUnit: "ICU", icuCompetencyLevel: oLevel }),
      perDiemRN("f", { homeUnit: "ICU", icuCompetencyLevel: 3 }),
    ];
    const offered = {
      prnAvailability: [{ staffId: "f", availableDates: [THURSDAY] }],
    };

    const alone = buildCtx(staffWith(3), offered, icuShifts);
    expect(relievableOvertime(list, alone)).toEqual([]);
    expect(pairs(relieveOvertime(list, alone, BALANCED))).toEqual(pairs(list));

    // With a second supervisor on the shift the move happens.
    const covered = buildCtx(staffWith(4), offered, icuShifts);
    expect(relievableOvertime(list, covered)).toHaveLength(1);
    const out = relieveOvertime(list, covered, BALANCED);
    expect(whoOn(out, THURSDAY).sort()).toEqual(["f", "o"]);
  });
});

describe("relieveOvertime gives an agency booking the same search (final review I1)", () => {
  // Week 2, ICU, two people a shift. The agency nurse (Level 4) holds Sunday
  // with o (Level 3). y works Monday to Wednesday (36 h): she could take
  // Sunday only as a fourth shift (48 h), which no step asks of her. z, a
  // per-diem nurse (Level 4, so y's Tuesday keeps a supervisor), offered
  // Tuesday only. Two steps remove the agency shift: z takes y's Tuesday, y
  // takes Sunday.
  const MON2 = day(7);
  const TUE2 = day(8);
  const SUN2 = day(13);
  const icu = (date: string) =>
    makeShift({ id: `icu-${date}`, date, unit: "ICU", requiredStaffCount: 2 });
  const icuShifts = [7, 8, 9, 10, 11, 12, 13].map((o) => icu(day(o)));
  const icuOn = (date: string) => icuShifts.find((s) => s.date === date)!;
  const list = () => [
    ...[7, 8, 9].map((o) => onShift("y", icuOn(day(o)))),
    onShift("ag", icuOn(SUN2)),
    onShift("o", icuOn(SUN2)),
  ];
  const team = (yLevel = 4, withZ = true) => [
    nurse("y", { homeUnit: "ICU", icuCompetencyLevel: yLevel }),
    nurse("o", { homeUnit: "ICU", icuCompetencyLevel: 3 }),
    ...(withZ
      ? [perDiemRN("z", { homeUnit: "ICU", icuCompetencyLevel: 4 })]
      : []),
    nurse("ag", {
      employmentType: "agency",
      fte: 0,
      homeUnit: "ICU",
      icuCompetencyLevel: 4,
    }),
  ];
  const offered = {
    prnAvailability: [{ staffId: "z", availableDates: [TUE2] }],
  };
  const rates = new Map<string, number | null>([
    ["y", 45],
    ["o", 45],
    ["z", 42],
    ["ag", 85],
  ]);
  const agencyRows = (out: AssignmentDraft[]) =>
    out.filter((a) => a.staffId === "ag");

  for (const [label, weights, withRates] of [
    ["Balanced", BALANCED, false],
    ["Fairness", FAIR, false],
    ["Cost (with rates)", COST_OPTIMIZED, true],
  ] as const) {
    it(`${label}: z takes y's Tuesday, y takes the agency Sunday; no agency, no overtime`, () => {
      const ctx = buildCtx(
        team(),
        { ...offered, ...(withRates ? { hourlyRates: rates } : {}) },
        icuShifts,
      );
      const out = relieveOvertime(list(), ctx, weights);
      recomputeOvertimeFlags(out, []);
      expect(agencyRows(out)).toEqual([]);
      expect(out.filter((a) => a.isOvertime)).toEqual([]);
      expect(whoOn(out, TUE2)).toEqual(["z"]);
      expect(whoOn(out, SUN2).sort()).toEqual(["o", "y"]);
      expect(whoOn(out, MON2)).toEqual(["y"]);
      // Every shift keeps its number of people.
      expect(out).toHaveLength(list().length);
    });
  }

  it("leaves the agency booking alone when no move exists", () => {
    const ctx = buildCtx(team(4, false), {}, icuShifts);
    expect(pairs(relieveOvertime(list(), ctx, FAIR))).toEqual(pairs(list()));
  });

  it("refuses a move that would leave the ICU Sunday without a supervisor", () => {
    // y at Level 3 cannot supervise; the agency nurse is the only one who can.
    const ctx = buildCtx(team(3), offered, icuShifts);
    expect(pairs(relieveOvertime(list(), ctx, FAIR))).toEqual(pairs(list()));
  });

  it("refuses a move that breaks a hard rule: y on approved leave on the Sunday", () => {
    const ctx = buildCtx(
      team(),
      {
        ...offered,
        staffLeaves: [
          { staffId: "y", startDate: SUN2, endDate: SUN2, status: "approved" },
        ],
      },
      icuShifts,
    );
    expect(pairs(relieveOvertime(list(), ctx, BALANCED))).toEqual(
      pairs(list()),
    );
  });

  it("ends: every move removes one agency row and adds no hours over 40", async () => {
    const { recomputeOvertimeFlags: spy } = vi.mocked(
      await import("@/lib/engine/scheduler/local-search"),
    );
    const actual = await vi.importActual<
      typeof import("@/lib/engine/scheduler/local-search")
    >("@/lib/engine/scheduler/local-search");
    // A second agency booking, on Saturday, that the free nurse f (Level 4)
    // can take directly (one step).
    const start = [...list(), onShift("ag", icuOn(day(12)))];
    const ctx = buildCtx(
      [...team(), nurse("f", { homeUnit: "ICU", icuCompetencyLevel: 4 })],
      offered,
      icuShifts,
    );
    const seen: { agency: number; over: number }[] = [];
    spy.mockImplementation((l, outside) => {
      seen.push({
        agency: l.filter((a) => a.staffId === "ag").length,
        over: hoursOver40(l, [...(outside ?? [])]),
      });
      actual.recomputeOvertimeFlags(l, outside);
    });
    let out: AssignmentDraft[];
    try {
      out = relieveOvertime(start, ctx, BALANCED);
    } finally {
      spy.mockImplementation(actual.recomputeOvertimeFlags);
    }
    expect(seen.map((x) => x.agency)).toEqual([2, 1, 0]);
    expect(seen.every((x) => x.over === 0)).toBe(true);
    expect(agencyRows(out)).toEqual([]);
  });
});

describe("relieveOvertime: the weekend limit on an agency hand-back (fairness)", () => {
  // Day shifts from Monday 2026-12-28 to Sunday 2027-01-31, one person each.
  // Saturdays: 2027-01-02, 01-09, 01-16, 01-23; Sundays: 01-03, 01-10, 01-17.
  // The unit allows 2 weekends in a row (defaultUnitConfig).
  const W = (monthDay: string) => `2027-${monthDay}`;
  const wShift = (date: string) =>
    makeShift({ id: `w-${date}`, date, unit: UNIT, requiredStaffCount: 1 });
  const wShifts = Array.from({ length: 35 }, (_, i) =>
    wShift(addDays("2026-12-28", i)),
  );
  const on = (staffId: string, ...monthDays: string[]) =>
    monthDays.map((md) => onShift(staffId, wShift(W(md))));
  /** The charge place of that day's shift. */
  const lead = (staffId: string, monthDay: string) =>
    onShift(staffId, wShift(W(monthDay)), true);
  const agencyNurse = () =>
    nurse("ag", { employmentType: "agency", fte: 0, homeUnit: null });
  const wCtx = (
    staff: StaffInfo[],
    overrides: Partial<SchedulerContext> = {},
  ) => buildCtx(staff, overrides, wShifts);
  /** A row of another schedule (an outside row of the context). */
  const outside = (
    staffId: string,
    monthDay: string,
    window: "before" | "inside",
  ): AssignmentDraft => ({
    ...outsideRow(staffId, W(monthDay)),
    outsideWindow: window,
  });

  /** Case 8: people per shift and charge places unchanged, no new overtime. */
  function expectSafe(
    before: AssignmentDraft[],
    after: AssignmentDraft[],
    ctx: SchedulerContext,
  ) {
    const count = (list: AssignmentDraft[]) => {
      const m = new Map<string, number>();
      for (const a of list) m.set(a.shiftId, (m.get(a.shiftId) ?? 0) + 1);
      return [...m.entries()].sort();
    };
    expect(count(after)).toEqual(count(before));
    const charge = (list: AssignmentDraft[]) =>
      list
        .filter((a) => a.isChargeNurse)
        .map((a) => a.shiftId)
        .sort();
    expect(charge(after)).toEqual(charge(before));
    const flagged = (list: AssignmentDraft[]) => {
      const copy = list.map((a) => ({ ...a }));
      recomputeOvertimeFlags(copy, ctx.priorAssignments ?? []);
      return copy
        .filter((a) => a.isOvertime)
        .map((a) => `${a.shiftId}:${a.staffId}`);
    };
    const wasFlagged = new Set(flagged(before));
    for (const key of flagged(after)) expect(wasFlagged.has(key)).toBe(true);
  }

  it("the only taker works Sat 01-02 and 01-09: under FAIR the agency booking on Sat 01-16 stays; under BALANCED and COST she takes it", () => {
    // The booking is the charge place and n can be charge, so the charge
    // check of expectSafe compares a real charge place.
    const list = [lead("ag", "01-16"), ...on("n", "01-02", "01-09")];
    const ctx = wCtx([chargeRN("n"), agencyNurse()]);

    const fair = relieveOvertime(list, ctx, FAIR);
    expect(pairs(fair)).toEqual(pairs(list));
    expectSafe(list, fair, ctx);
    for (const weights of [BALANCED, COST_OPTIMIZED]) {
      const out = relieveOvertime(list, ctx, weights);
      expect(whoOn(out, W("01-16"))).toEqual(["n"]);
      expect(out.find((a) => a.date === W("01-16"))?.isChargeNurse).toBe(true);
      expectSafe(list, out, ctx);
    }
  });

  it("a per-diem taker past the limit still takes the agency Saturday under FAIR (she offered the day herself)", () => {
    const list = [...on("ag", "01-16"), ...on("pd", "01-02", "01-09")];
    const ctx = wCtx([perDiemRN("pd"), agencyNurse()], {
      prnAvailability: [
        {
          staffId: "pd",
          availableDates: [W("01-02"), W("01-09"), W("01-16")],
        },
      ],
    });
    const out = relieveOvertime(list, ctx, FAIR);
    expect(whoOn(out, W("01-16"))).toEqual(["pd"]);
    expectSafe(list, out, ctx);
  });

  it("a second weekend in a row is inside the limit: with only Sat 01-09 worked she takes it under FAIR", () => {
    const list = [...on("ag", "01-16"), ...on("n", "01-09")];
    const ctx = wCtx([nurse("n"), agencyNurse()]);
    const out = relieveOvertime(list, ctx, FAIR);
    expect(whoOn(out, W("01-16"))).toEqual(["n"]);
    expectSafe(list, out, ctx);
  });

  it("two takers: the first in staff-list order would break the limit, so the second takes it under FAIR", () => {
    // a works Sat 01-02 and 01-09 (01-16 would be her third weekend in a
    // row); b works Sat 01-02 and 01-23 (01-16 makes a run of two).
    const list = [
      ...on("ag", "01-16"),
      ...on("a", "01-02", "01-09"),
      ...on("b", "01-02", "01-23"),
    ];
    const ctx = wCtx([nurse("a"), nurse("b"), agencyNurse()]);
    const out = relieveOvertime(list, ctx, FAIR);
    expect(whoOn(out, W("01-16"))).toEqual(["b"]);
    expectSafe(list, out, ctx);
    // Under BALANCED b takes it too since 1.26.0: the order of choice puts a
    // nurse with weekend room (within the limit and the weekends-in-a-row
    // maximum, `hasWeekendRoom`) before one without, for every policy; until
    // then the first in staff-list order, a, took it.
    const balanced = relieveOvertime(list, ctx, BALANCED);
    expect(whoOn(balanced, W("01-16"))).toEqual(["b"]);
    expectSafe(list, balanced, ctx);
    // The control: when b is not there, a takes it under BALANCED (the tier
    // only orders, it never leaves the shift with agency) but not under FAIR
    // (handBackBreaksWeekendLimit refuses her).
    const aOnly = [...on("ag", "01-16"), ...on("a", "01-02", "01-09")];
    const aCtx = wCtx([nurse("a"), agencyNurse()]);
    expect(whoOn(relieveOvertime(aOnly, aCtx, BALANCED), W("01-16"))).toEqual([
      "a",
    ]);
    expect(whoOn(relieveOvertime(aOnly, aCtx, FAIR), W("01-16"))).toEqual([
      "ag",
    ]);
  });

  it("two steps: the limit applies to Y, who would take the agency Saturday", () => {
    // y works Wed 01-13, Thu 01-14 and Fri 01-15 (36 h), so she can take Sat
    // 01-16 only once the per-diem nurse z (offered Fri 01-15 only) takes her
    // Friday. y also works Sat 01-02 and 01-09.
    const list = [
      ...on("ag", "01-16"),
      ...on("y", "01-02", "01-09", "01-13", "01-14", "01-15"),
    ];
    const ctx = wCtx([nurse("y"), perDiemRN("z"), agencyNurse()], {
      prnAvailability: [{ staffId: "z", availableDates: [W("01-15")] }],
    });

    const fair = relieveOvertime(list, ctx, FAIR);
    expect(pairs(fair)).toEqual(pairs(list));
    expectSafe(list, fair, ctx);
    // The control: without the limit the two steps are made.
    const balanced = relieveOvertime(list, ctx, BALANCED);
    expect(whoOn(balanced, W("01-15"))).toEqual(["z"]);
    expect(whoOn(balanced, W("01-16"))).toEqual(["y"]);
    expectSafe(list, balanced, ctx);
  });

  it("two steps: the limit applies to Z, who would take Y's Sunday", () => {
    // y works Wed 01-13, Thu 01-14 and Sun 01-17 (36 h), inside the limit for
    // Sat 01-16. z, part-time, is on leave Mon 01-11 to Sat 01-16, so she can
    // take only y's Sunday; she works Sun 01-03 and 01-10, so 01-17 would be
    // her third weekend in a row.
    const list = [
      ...on("ag", "01-16"),
      ...on("y", "01-13", "01-14", "01-17"),
      ...on("z", "01-03", "01-10"),
    ];
    const ctx = wCtx(
      [nurse("y"), nurse("z", { employmentType: "part_time" }), agencyNurse()],
      {
        staffLeaves: [
          {
            staffId: "z",
            startDate: W("01-11"),
            endDate: W("01-16"),
            status: "approved",
          },
        ],
      },
    );

    const fair = relieveOvertime(list, ctx, FAIR);
    expect(pairs(fair)).toEqual(pairs(list));
    expectSafe(list, fair, ctx);
    const balanced = relieveOvertime(list, ctx, BALANCED);
    expect(whoOn(balanced, W("01-17"))).toEqual(["z"]);
    expect(whoOn(balanced, W("01-16"))).toEqual(["y"]);
    expectSafe(list, balanced, ctx);
  });

  describe("two steps: Y trades one day of a weekend for the other", () => {
    // y works Sat 01-02, 01-09 and 01-16 (already past the limit) and Thu
    // 01-14, Fri 01-15 (36 h that week), so she cannot take the agency Sunday
    // 01-17 directly. z, part-time, is on leave every other day of that week,
    // so she can take only y's Saturday. The trade leaves y's weekends as
    // they were.
    const list = [
      ...on("ag", "01-17"),
      ...on("y", "01-02", "01-09", "01-14", "01-15", "01-16"),
    ];
    const zLeave = {
      staffLeaves: [
        {
          staffId: "z",
          startDate: W("01-11"),
          endDate: W("01-15"),
          status: "approved",
        },
        {
          staffId: "z",
          startDate: W("01-17"),
          endDate: W("01-17"),
          status: "approved",
        },
      ],
    };
    const team = [
      nurse("y"),
      nurse("z", { employmentType: "part_time" }),
      agencyNurse(),
    ];

    it("Y is not limited: z takes her Saturday and she takes the agency Sunday under FAIR", () => {
      const ctx = wCtx(team, zLeave);
      const out = relieveOvertime(list, ctx, FAIR);
      expect(whoOn(out, W("01-16"))).toEqual(["z"]);
      expect(whoOn(out, W("01-17"))).toEqual(["y"]);
      expectSafe(list, out, ctx);
    });

    it("Z still is: when z works Sat 01-02 and 01-09, no move under FAIR", () => {
      const withZ = [...list, ...on("z", "01-02", "01-09")];
      const ctx = wCtx(team, zLeave);
      const out = relieveOvertime(withZ, ctx, FAIR);
      expect(pairs(out)).toEqual(pairs(withZ));
      expectSafe(withZ, out, ctx);
    });
  });

  it("the weekend before the period counts: Sat 01-02 is an outside row of the previous schedule, Sat 01-09 a row of this one", () => {
    // The period starts Monday 01-04; the state holds the 7 days before it
    // as outside rows, so her Saturday 01-02 is there.
    const list = [...on("ag", "01-16"), ...on("n", "01-09")];
    const ctx = buildCtx(
      [nurse("n"), agencyNurse()],
      { priorAssignments: [outside("n", "01-02", "before")] },
      wShifts.filter((sh) => sh.date >= W("01-04")),
    );

    const fair = relieveOvertime(list, ctx, FAIR);
    expect(pairs(fair)).toEqual(pairs(list));
    expectSafe(list, fair, ctx);
    const balanced = relieveOvertime(list, ctx, BALANCED);
    expect(whoOn(balanced, W("01-16"))).toEqual(["n"]);
  });

  it("an overtime move is not limited: a staff nurse's overtime Saturday goes to the nurse on her third weekend in a row", () => {
    // x works Wed 01-13 to Sat 01-16 (48 h, Saturday is overtime); t works
    // Sat 01-02 and 01-09.
    const list = [
      ...on("x", "01-13", "01-14", "01-15", "01-16"),
      ...on("t", "01-02", "01-09"),
    ];
    const ctx = wCtx([nurse("x"), nurse("t")]);
    const out = relieveOvertime(list, ctx, FAIR);
    expect(whoOn(out, W("01-16"))).toEqual(["t"]);
    recomputeOvertimeFlags(out, []);
    expect(out.filter((a) => a.isOvertime)).toEqual([]);
    expectSafe(list, out, ctx);
  });

  it("an agency booking that is itself overtime is handled as overtime: not limited", () => {
    // The agency nurse works Wed 01-13 to Fri 01-15 in another unit (36 h),
    // so her Saturday here is overtime. t works Sat 01-02 and 01-09.
    const list = [...on("ag", "01-16"), ...on("t", "01-02", "01-09")];
    const ctx = wCtx([nurse("t"), agencyNurse()], {
      priorAssignments: ["01-13", "01-14", "01-15"].map((md) =>
        outside("ag", md, "inside"),
      ),
    });
    const flaggedFirst = list.map((a) => ({ ...a }));
    recomputeOvertimeFlags(flaggedFirst, ctx.priorAssignments ?? []);
    expect(flaggedFirst.find((a) => a.staffId === "ag")?.isOvertime).toBe(true);

    const out = relieveOvertime(list, ctx, FAIR);
    expect(whoOn(out, W("01-16"))).toEqual(["t"]);
    expectSafe(list, out, ctx);
  });
});

describe("levelAndRelieve: levelling and relief in turn until relief finds nothing", () => {
  it("levels again after a relief move: the relieved nurse gets a per-diem shift back and ends at her share", () => {
    // x (0.9 FTE, share 72 h over the two weeks) works Monday to Thursday of
    // week 1 (48 h, Thursday is overtime) and Monday and Tuesday of week 2:
    // 72 h, at her share. pd (per diem, share 0) works Wednesday of week 2 and
    // also offered Monday of week 1. Levelling first moves nothing (the gap is
    // one shift). Relief gives x's Monday to pd: x is 12 h below her share
    // while pd holds 24 h. Levelling then hands pd's Wednesday to x.
    const list = [...holds("x", 0, 1, 2, 3, 7, 8), draft("pd", day(9))];
    const ctx = buildCtx([nurse("x"), perDiemRN("pd")], {
      prnAvailability: [{ staffId: "pd", availableDates: [day(0), day(9)] }],
    });
    const hoursOf = (out: AssignmentDraft[], id: string) =>
      out
        .filter((a) => a.staffId === id)
        .reduce((h, a) => h + a.durationHours, 0);

    // Round-1 order (levelling, then relief last): not stable under levelling.
    const reliefLast = relieveOvertime(levelHours(list, ctx), ctx, BALANCED);
    expect(pairs(levelHours(reliefLast, ctx))).not.toEqual(pairs(reliefLast));
    expect(hoursOf(reliefLast, "x")).toBe(60);

    const final = levelAndRelieve(list, ctx, BALANCED);
    expect(pairs(levelHours(final, ctx))).toEqual(pairs(final));
    expect(relievableOvertime(final, ctx)).toEqual([]);
    expect(final.filter((a) => a.isOvertime)).toEqual([]);
    expect(hoursOf(final, "x")).toBe(72);
    expect(whoOn(final, day(0))).toEqual(["pd"]);
    expect(whoOn(final, day(9))).toEqual(["x"]);
  });

  it("with no overtime calls levelling once and relief once, and returns levelling's list", async () => {
    const relief = vi.mocked(
      await import("@/lib/engine/scheduler/overtime-relief"),
    );
    const levelling = vi.mocked(
      await import("@/lib/engine/scheduler/levelling"),
    );
    relief.relieveOvertime.mockClear();
    levelling.levelHours.mockClear();
    const list = [...holds("a", 0, 1, 2), ...holds("b", 3, 4, 5)];
    const ctx = buildCtx([nurse("a"), nurse("b")]);

    const out = levelAndRelieve(list, ctx, BALANCED);
    expect(levelling.levelHours.mock.calls).toHaveLength(1);
    expect(relief.relieveOvertime.mock.calls).toHaveLength(1);
    expect(out).toBe(levelling.levelHours.mock.results[0].value);
  });

  it("on a generated roster with overtime: a further levelling changes nothing and nothing is relievable", async () => {
    const levelling = vi.mocked(
      await import("@/lib/engine/scheduler/levelling"),
    );
    for (const weights of [BALANCED, FAIR]) {
      const { ctx, built } = builtRoster();
      recomputeOvertimeFlags(built, []);
      expect(relievableOvertime(built, ctx).length).toBeGreaterThan(0);
      levelling.levelHours.mockClear();
      const final = levelAndRelieve(built, ctx, weights);
      // Measured: 2 rounds (levelling twice) under both weights.
      expect(levelling.levelHours.mock.calls.length).toBeGreaterThan(1);
      expect(pairs(levelHours(final, ctx))).toEqual(pairs(final));
      expect(relievableOvertime(final, ctx)).toEqual([]);
    }
  });
});

/** The Denise fixture, as a roster. */
function denise() {
  const ctx = buildCtx(
    [chargeRN("carol"), chargeRN("denise"), perDiemRN("pd")],
    {
      prnAvailability: [{ staffId: "pd", availableDates: [FRIDAY] }],
    },
  );
  return {
    ctx,
    built: [...leads("carol", 0, 1, 2, 6), ...holds("denise", 2, 3, 4)],
  };
}

/**
 * Six weeks of day shifts, three RN places each and a charge nurse, built by
 * the generator's own construction on a short roster: six full-time RNs
 * (two charge-qualified) and two per-diem RNs who each offered every third
 * day. Construction leaves 13 overtime assignments, 7 of them relievable.
 */
function builtRoster() {
  const start = "2026-01-05"; // a Monday
  const shifts: ShiftInfo[] = [];
  for (let d = 0; d < 42; d++) {
    const date = addDays(start, d);
    shifts.push(
      makeShift({
        id: `b-${date}`,
        date,
        unit: UNIT,
        requiredStaffCount: 3,
        requiresChargeNurse: true,
        need: makeNeed(3, 0, 0),
      }),
    );
  }
  const staff = [
    ...["c0", "c1"].map((id) => chargeRN(id)),
    ...["n0", "n1", "n2", "n3"].map((id) => nurse(id)),
    perDiemRN("pd0"),
    perDiemRN("pd1"),
  ];
  const offered = (from: number) =>
    shifts.map((s) => s.date).filter((_, i) => i % 3 === from);
  const ctx: SchedulerContext = {
    scheduleId: "sched-built",
    shifts,
    shiftMap: new Map(shifts.map((s) => [s.id, s])),
    staffList: staff,
    staffMap: new Map(staff.map((s) => [s.id, s])),
    prnAvailability: [
      { staffId: "pd0", availableDates: offered(0) },
      { staffId: "pd1", availableDates: offered(1) },
    ],
    staffLeaves: [],
    unitConfig: { ...defaultUnitConfig, name: UNIT },
    scheduleUnit: UNIT,
    publicHolidays: [],
    priorAssignments: [],
  };
  return { ctx, built: greedyConstruct(ctx, BALANCED).assignments };
}

describe("generateSchedule runs relieveOvertime after the weekend sweep and in turn with levelling as the last step", () => {
  it("calls the weekend sweep, relieveOvertime, the agency pass, then levelAndRelieve (levelling, relief)", async () => {
    const { generateSchedule } = await import("@/lib/engine/scheduler");
    const localSearch = await import("@/lib/engine/scheduler/local-search");
    const relief = await import("@/lib/engine/scheduler/overtime-relief");
    const agency = await import("@/lib/engine/scheduler/agency");
    const levelling = await import("@/lib/engine/scheduler/levelling");

    const base = buildCtx([nurse("a"), nurse("b"), nurse("c")]);
    await mockContext(base);
    vi.mocked(localSearch.weekendRedistributionSweep).mockClear();
    vi.mocked(relief.relieveOvertime).mockClear();
    vi.mocked(agency.replaceAgencyShifts).mockClear();
    vi.mocked(levelling.levelHours).mockClear();

    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    let result: ReturnType<typeof generateSchedule>;
    try {
      result = generateSchedule("sched-1", BALANCED, 20, undefined, 1);
    } finally {
      log.mockRestore();
    }

    const sweep = vi.mocked(localSearch.weekendRedistributionSweep).mock;
    const reliefCalls = vi.mocked(relief.relieveOvertime).mock;
    const agencyCalls = vi.mocked(agency.replaceAgencyShifts).mock;
    const levelCalls = vi.mocked(levelling.levelHours).mock;
    expect(reliefCalls.calls).toHaveLength(2);
    const order = [
      sweep.invocationCallOrder[0],
      reliefCalls.invocationCallOrder[0],
      agencyCalls.invocationCallOrder[0],
      levelCalls.invocationCallOrder[0],
      reliefCalls.invocationCallOrder[1],
    ];
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // Each step gets the one before it's result. No overtime here, so the
    // relief after levelling changes nothing and the schedule returned is
    // levelling's.
    expect(levelCalls.calls).toHaveLength(1);
    expect(reliefCalls.calls[0][0]).toBe(sweep.results[0].value);
    expect(agencyCalls.calls[0][0]).toBe(reliefCalls.results[0].value);
    expect(levelCalls.calls[0][0]).toBe(agencyCalls.results[0].value);
    expect(reliefCalls.calls[1][0]).toBe(levelCalls.results[0].value);
    expect(pairs(reliefCalls.results[1].value)).toEqual(
      pairs(reliefCalls.calls[1][0]),
    );
    expect(result.assignments).toBe(levelCalls.results[0].value);
    expect(reliefCalls.calls.map((c) => c[2])).toEqual([BALANCED, BALANCED]);
  });

  it("the last pass relieves overtime the agency pass creates: the final schedule has none a move could relieve", async () => {
    const { generateSchedule } = await import("@/lib/engine/scheduler");
    const greedy = await import("@/lib/engine/scheduler/greedy");
    const levelling = await import("@/lib/engine/scheduler/levelling");

    // One week, one RN a day. n (weekend-exempt) works Tuesday to Thursday,
    // y Monday, Friday and Saturday (36 h each); an agency nurse is booked for
    // Sunday. The per-diem nurse offered Wednesday only. Nobody can take
    // Sunday without overtime, and no move removes the agency booking (n is
    // never a weekend taker; nobody can take one of y's days at 40 hours or
    // under), so the agency pass gives Sunday to y as an extra shift (48 h). A
    // move then relieves it: the per-diem nurse takes n's Wednesday and n
    // takes y's Monday.
    const shifts = [0, 1, 2, 3, 4, 5, 6].map((o) =>
      makeShift({
        id: `w-${day(o)}`,
        date: day(o),
        unit: UNIT,
        requiredStaffCount: 1,
        need: makeNeed(1, 0, 0),
      }),
    );
    const staff = [
      nurse("n", { weekendExempt: true }),
      nurse("y"),
      perDiemRN("pd"),
      nurse("ag", { employmentType: "agency", fte: 0, homeUnit: null }),
    ];
    const ctx: SchedulerContext = {
      ...buildCtx(staff, {
        prnAvailability: [{ staffId: "pd", availableDates: [day(2)] }],
        unitConfig: {
          ...defaultUnitConfig,
          name: UNIT,
          minStaffDay: 1,
          minStaffNight: 1,
        },
      }),
      shifts,
      shiftMap: new Map(shifts.map((sh) => [sh.id, sh])),
    };
    const who = ["y", "n", "n", "n", "y", "y", "ag"];
    const built = shifts.map((sh, k) => onShift(who[k], sh));
    await mockContext(ctx);
    vi.mocked(greedy.greedyConstruct).mockReturnValueOnce({
      assignments: built,
      understaffed: [],
    });
    vi.mocked(levelling.levelHours).mockClear();

    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    let result: ReturnType<typeof generateSchedule>;
    try {
      result = generateSchedule("sched-1", BALANCED, 0, undefined, 1);
    } finally {
      log.mockRestore();
    }

    // Before the last pass: the agency shift went to a staff nurse as an
    // extra shift, and a move could relieve it.
    const levelled = vi.mocked(levelling.levelHours).mock.results[0].value;
    expect(levelled.some((a: AssignmentDraft) => a.staffId === "ag")).toBe(
      false,
    );
    expect(relievableOvertime(levelled, ctx)).toHaveLength(1);
    // The final schedule: nobody in overtime, nothing left to relieve.
    expect(result.assignments.some((a) => a.staffId === "ag")).toBe(false);
    expect(result.assignments.filter((a) => a.isOvertime)).toEqual([]);
    expect(relievableOvertime(result.assignments, ctx)).toEqual([]);
    expect(whoOn(result.assignments, day(2))).toEqual(["pd"]);
    expect(whoOn(result.assignments, day(0))).toEqual(["n"]);
    expect(whoOn(result.assignments, SUNDAY)).toEqual(["y"]);
  });
});

/** Makes the mocked buildContext return `ctx`'s data. */
async function mockContext(ctx: SchedulerContext) {
  const { buildContext } = await import("@/lib/engine/rule-engine");
  vi.mocked(buildContext).mockReturnValue({
    staffMap: ctx.staffMap,
    shiftMap: ctx.shiftMap,
    prnAvailability: ctx.prnAvailability,
    staffLeaves: [],
    unitConfig: ctx.unitConfig,
    scheduleUnit: UNIT,
    publicHolidays: [],
    historicalWeekendCounts: new Map(),
    priorAssignments: [],
  } as unknown as ReturnType<typeof buildContext>);
}
