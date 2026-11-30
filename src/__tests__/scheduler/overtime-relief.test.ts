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
import { describe, it, expect, vi } from "vitest";
import {
  relievableOvertime,
  relieveOvertime,
} from "@/lib/engine/scheduler/overtime-relief";
import { recomputeOvertimeFlags } from "@/lib/engine/scheduler/local-search";
import { greedyConstruct } from "@/lib/engine/scheduler/greedy";
import { BALANCED, FAIR } from "@/lib/engine/scheduler/weight-profiles";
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
    expect(relievableOvertime(list, busy)).toEqual([]);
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
    expect(relievableOvertime(own, ctx)).toEqual([]);
    const out = relieveOvertime(own, ctx, BALANCED);
    expect(pairs(out)).toEqual(pairs(own));
    expect(out.some((a) => a.outside)).toBe(false);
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
    const seen: string[] = [];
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
      seen.push(
        `${weights.costPolicy}: overtime ${overtimeBefore} -> ${overtimeAfter}, relievable ${reliefBefore}, moves ${totals.length - 1}`,
      );
      expect(relievableOvertime(out, ctx)).toEqual([]);
    }
    // Construction leaves 13 overtime assignments, 7 relievable; relief
    // leaves the 6 nobody can relieve.
    expect(seen).toEqual([
      "balanced: overtime 13 -> 6, relievable 7, moves 7",
      "fairness: overtime 13 -> 6, relievable 7, moves 7",
    ]);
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

describe("generateSchedule runs relieveOvertime after the weekend sweep and before the agency pass", () => {
  it("calls weekendRedistributionSweep, then relieveOvertime, then replaceAgencyShifts", async () => {
    const { buildContext } = await import("@/lib/engine/rule-engine");
    const { generateSchedule } = await import("@/lib/engine/scheduler");
    const localSearch = await import("@/lib/engine/scheduler/local-search");
    const relief = await import("@/lib/engine/scheduler/overtime-relief");
    const agency = await import("@/lib/engine/scheduler/agency");

    const base = buildCtx([nurse("a"), nurse("b"), nurse("c")]);
    vi.mocked(buildContext).mockReturnValue({
      staffMap: base.staffMap,
      shiftMap: base.shiftMap,
      prnAvailability: [],
      staffLeaves: [],
      unitConfig: base.unitConfig,
      scheduleUnit: UNIT,
      publicHolidays: [],
      historicalWeekendCounts: new Map(),
      priorAssignments: [],
    } as unknown as ReturnType<typeof buildContext>);
    vi.mocked(localSearch.weekendRedistributionSweep).mockClear();
    vi.mocked(relief.relieveOvertime).mockClear();
    vi.mocked(agency.replaceAgencyShifts).mockClear();

    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      generateSchedule("sched-1", BALANCED, 20, undefined, 1);
    } finally {
      log.mockRestore();
    }

    const sweep = vi.mocked(localSearch.weekendRedistributionSweep).mock;
    const reliefCalls = vi.mocked(relief.relieveOvertime).mock;
    const agencyCalls = vi.mocked(agency.replaceAgencyShifts).mock;
    expect(reliefCalls.calls).toHaveLength(1);
    expect(sweep.invocationCallOrder[0]).toBeLessThan(
      reliefCalls.invocationCallOrder[0],
    );
    expect(reliefCalls.invocationCallOrder[0]).toBeLessThan(
      agencyCalls.invocationCallOrder[0],
    );
    // relieveOvertime gets the sweep's result; the agency pass gets its own.
    expect(reliefCalls.calls[0][0]).toBe(sweep.results[0].value);
    expect(agencyCalls.calls[0][0]).toBe(reliefCalls.results[0].value);
    expect(reliefCalls.calls[0][2]).toBe(BALANCED);
  });
});
