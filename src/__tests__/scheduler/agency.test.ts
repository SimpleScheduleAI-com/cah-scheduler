/**
 * Agency shifts after construction (2026-11-29 leave test on the 12-week
 * Med-Surg schedule): an agency nurse booked for a short leave week was moved
 * by the weekend sweep onto a normal Saturday where two per-diem RNs were
 * free, and no later step looked at agency shifts again.
 *
 * - Swaps may still move an agency booking (the overtime sweep needs that to
 *   take overtime off a staff nurse); the agency pass then looks at it again.
 * - replaceAgencyShifts gives an agency shift to a free nurse when the
 *   generator's order of choice prefers that nurse to the agency one, without
 *   overtime and without breaking a hard rule.
 * - generateSchedule runs it before levelling.
 */
// No database queries here, but imported modules open @/db: an empty scratch file.
import "../helpers/empty-scratch-db";
import { describe, it, expect, vi } from "vitest";
import {
  overtimeReductionSweep,
  recomputeOvertimeFlags,
  weekendRedistributionSweep,
} from "@/lib/engine/scheduler/local-search";
import {
  replaceAgencyShifts,
  replaceStaffOvertimeWithAgency,
  weekendsKeptWithAgency,
} from "@/lib/engine/scheduler/agency";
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
import { addDays } from "@/lib/date/week";
import { defaultUnitConfig, makeShift, makeStaff } from "../helpers/context";

vi.mock("@/lib/engine/scheduler/levelling", async () => {
  const actual = await vi.importActual<
    typeof import("@/lib/engine/scheduler/levelling")
  >("@/lib/engine/scheduler/levelling");
  return { ...actual, levelHours: vi.fn(actual.levelHours) };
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

// 2026-02-02 is a Monday: two Monday-to-Sunday weeks, one day shift a day
// needing one RN, all on Med-Surg. Offsets 5, 6, 12, 13 are weekend days.
const MONDAY = "2026-02-02";
const UNIT = "Med-Surg";
const WEDNESDAY = addDays(MONDAY, 2);

function dayShift(date: string): ShiftInfo {
  return makeShift({
    id: `sh-${date}`,
    date,
    unit: UNIT,
    requiredStaffCount: 1,
  });
}

function nurse(id: string, overrides: Partial<StaffInfo> = {}): StaffInfo {
  return makeStaff({ id, fte: 0.9, homeUnit: UNIT, ...overrides });
}
const agencyRN = (id = "ag") =>
  nurse(id, { employmentType: "agency", fte: 0, homeUnit: null });
const perDiemRN = (id = "pd") =>
  nurse(id, { employmentType: "per_diem", fte: 0 });

function buildCtx(
  staff: StaffInfo[],
  overrides: Partial<SchedulerContext> = {},
): SchedulerContext {
  const shifts: ShiftInfo[] = [];
  for (let i = 0; i < 14; i++) shifts.push(dayShift(addDays(MONDAY, i)));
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
    ...overrides,
  };
}

function draft(staffId: string, date: string): AssignmentDraft {
  return {
    shiftId: `sh-${date}`,
    staffId,
    date,
    shiftType: "day",
    startTime: "07:00",
    endTime: "19:00",
    durationHours: 12,
    unit: UNIT,
    isChargeNurse: false,
    isOvertime: false,
    isFloat: false,
    floatFromUnit: null,
  };
}
const holds = (staffId: string, ...offsets: number[]) =>
  offsets.map((o) => draft(staffId, addDays(MONDAY, o)));

const whoOn = (list: AssignmentDraft[], date: string) =>
  list.filter((a) => a.date === date).map((a) => a.staffId);

describe("swaps and agency bookings", () => {
  const list = [...holds("r", 5, 6, 12, 13), draft("x", WEDNESDAY)];
  // The weekend score counts weekends, not weekend days: with a quota of one,
  // r's two weekends are above it and x's none below it.
  const quotaOfOne = {
    unitConfig: { ...defaultUnitConfig, name: UNIT, weekendShiftsRequired: 1 },
  };
  const SATURDAY = addDays(MONDAY, 5);

  it("weekend balancing never hands a weekend to an agency or per-diem nurse (1.21.0: they are outside the measure)", () => {
    for (const other of [agencyRN("x"), perDiemRN("x")]) {
      const ctx = buildCtx([nurse("r"), other], {
        ...quotaOfOne,
        prnAvailability: [{ staffId: "x", availableDates: [SATURDAY] }],
      });
      const swept = weekendRedistributionSweep(list, ctx, FAIR);
      expect(whoOn(swept, WEDNESDAY)).toEqual(["x"]);
      expect(whoOn(swept, SATURDAY)).toEqual(["r"]);
    }
  });

  it("the overtime sweep swaps a staff nurse's overtime shift with an agency shift in a week she is under 40", () => {
    // r works Monday to Thursday of week 1 (48 h, Thursday is overtime); the
    // agency nurse works Wednesday of week 2, when r works nothing.
    const ctx = buildCtx([nurse("r", { fte: 1 }), agencyRN("x")]);
    const start = [...holds("r", 0, 1, 2, 3), draft("x", addDays(MONDAY, 9))];
    recomputeOvertimeFlags(start, []);
    expect(start.filter((a) => a.isOvertime)).toHaveLength(1);
    const out = overtimeReductionSweep(start, ctx, BALANCED);
    recomputeOvertimeFlags(out, []);
    expect(out.filter((a) => a.isOvertime)).toHaveLength(0);
    expect(out.filter((a) => a.staffId === "x")).toHaveLength(1);
  });
});

describe("overtimeReductionSweep and the cost order", () => {
  it("does not replace a staff nurse's one extra shift with agency", () => {
    // r works Monday to Thursday (48 h, Thursday is overtime); the only free
    // nurse on Thursday is the agency nurse.
    const ctx = buildCtx([nurse("r", { fte: 1 }), agencyRN("x")]);
    const start = holds("r", 0, 1, 2, 3);
    recomputeOvertimeFlags(start, []);
    const out = overtimeReductionSweep(start, ctx, COST_OPTIMIZED);
    expect(out.some((a) => a.staffId === "x")).toBe(false);
  });
});

describe("overtimeReductionSweep under FAIR", () => {
  it("hands a staff nurse's one extra shift to the free agency nurse when the soft penalty falls", () => {
    // Same list as the cost-order test above: r works Monday to Thursday
    // (48 h) and the only free nurse on Thursday is the agency nurse. Under
    // FAIR the sweep's replacement pass takes the swap, so the agency shift
    // is not ruled out by the sweep (under COST_OPTIMIZED it is).
    const ctx = buildCtx([nurse("r", { fte: 1 }), agencyRN("x")]);
    const start = holds("r", 0, 1, 2, 3);
    recomputeOvertimeFlags(start, []);
    const out = overtimeReductionSweep(start, ctx, FAIR);
    expect(whoOn(out, WEDNESDAY)).toEqual(["r"]);
    expect(whoOn(out, addDays(MONDAY, 3))).toEqual(["x"]);
  });
});

describe("overtimeReductionSweep tries replacements cheapest first", () => {
  it("relieves a nurse past 48 hours with a free per-diem nurse before agency, whatever the staff-list order", () => {
    // h works Monday to Friday of week 1 (60 h). Thursday's shift, with her
    // other four, is past 48 hours. The agency nurse is listed before the
    // per-diem nurse, who offered Thursday and Friday.
    const ctx = buildCtx([nurse("h", { fte: 1 }), agencyRN("x"), perDiemRN()], {
      prnAvailability: [
        {
          staffId: "pd",
          availableDates: [addDays(MONDAY, 3), addDays(MONDAY, 4)],
        },
      ],
    });
    const start = holds("h", 0, 1, 2, 3, 4);
    recomputeOvertimeFlags(start, []);
    for (const weights of [BALANCED, FAIR, COST_OPTIMIZED]) {
      const out = overtimeReductionSweep(start, ctx, weights);
      expect(out.some((a) => a.staffId === "x")).toBe(false);
      expect(out.some((a) => a.staffId === "pd")).toBe(true);
    }
  });
});

describe("replaceAgencyShifts", () => {
  it("gives the agency shift to a per-diem nurse available that day", () => {
    const ctx = buildCtx([agencyRN(), perDiemRN()], {
      prnAvailability: [{ staffId: "pd", availableDates: [WEDNESDAY] }],
    });
    const out = replaceAgencyShifts([draft("ag", WEDNESDAY)], ctx, BALANCED);
    expect(whoOn(out, WEDNESDAY)).toEqual(["pd"]);
  });

  it("prefers a regular nurse under contract to a per-diem nurse", () => {
    const ctx = buildCtx([agencyRN(), perDiemRN(), nurse("r")], {
      prnAvailability: [{ staffId: "pd", availableDates: [WEDNESDAY] }],
    });
    const out = replaceAgencyShifts([draft("ag", WEDNESDAY)], ctx, BALANCED);
    expect(whoOn(out, WEDNESDAY)).toEqual(["r"]);
  });

  it("keeps the agency nurse when the per-diem nurse has not offered that day", () => {
    const ctx = buildCtx([agencyRN(), perDiemRN()], {
      prnAvailability: [
        { staffId: "pd", availableDates: [addDays(MONDAY, 3)] },
      ],
    });
    const out = replaceAgencyShifts([draft("ag", WEDNESDAY)], ctx, BALANCED);
    expect(whoOn(out, WEDNESDAY)).toEqual(["ag"]);
  });

  it("gives the agency shift to a staff nurse as one extra shift (36 to 48 hours)", () => {
    // r already works Monday, Tuesday, Thursday of week 1 (36 h).
    const ctx = buildCtx([agencyRN(), nurse("r", { fte: 1 })]);
    const list = [draft("ag", WEDNESDAY), ...holds("r", 0, 1, 3)];
    const out = replaceAgencyShifts(list, ctx, BALANCED);
    expect(whoOn(out, WEDNESDAY)).toEqual(["r"]);
  });

  it("FAIR: keeps the agency nurse when the only free nurse is at 36 hours (an extra shift comes after agency)", () => {
    const ctx = buildCtx([agencyRN(), nurse("r", { fte: 1 })]);
    const list = [draft("ag", WEDNESDAY), ...holds("r", 0, 1, 3)];
    const out = replaceAgencyShifts(list, ctx, FAIR);
    expect(whoOn(out, WEDNESDAY)).toEqual(["ag"]);
  });

  it("FAIR: still gives the agency shift to a nurse with no overtime", () => {
    const ctx = buildCtx([
      agencyRN(),
      nurse("busy", { fte: 1 }),
      nurse("fresh", { fte: 1 }),
    ]);
    const list = [draft("ag", WEDNESDAY), ...holds("busy", 0, 1, 3)];
    const out = replaceAgencyShifts(list, ctx, FAIR);
    expect(whoOn(out, WEDNESDAY)).toEqual(["fresh"]);
  });

  it("keeps the agency nurse when the only free nurse would pass 48 hours that week", () => {
    // r already works Monday, Tuesday, Thursday and Friday of week 1 (48 h).
    const ctx = buildCtx([agencyRN(), nurse("r", { fte: 1 })]);
    const list = [draft("ag", WEDNESDAY), ...holds("r", 0, 1, 3, 4)];
    const out = replaceAgencyShifts(list, ctx, BALANCED);
    expect(whoOn(out, WEDNESDAY)).toEqual(["ag"]);
  });

  it("COST_OPTIMIZED with rates: a staff nurse at 48 hours takes the agency shift when it costs less ($810 < $1,020); without rates she does not", () => {
    // r already works Monday, Tuesday, Thursday and Friday of week 1 (48 h).
    const staff = [agencyRN(), nurse("r", { fte: 1 })];
    const list = [draft("ag", WEDNESDAY), ...holds("r", 0, 1, 3, 4)];
    const rates = new Map<string, number | null>([
      ["r", 45],
      ["ag", 85],
    ]);
    const withRates = replaceAgencyShifts(
      list,
      buildCtx(staff, { hourlyRates: rates }),
      COST_OPTIMIZED,
    );
    expect(whoOn(withRates, WEDNESDAY)).toEqual(["r"]);
    const without = replaceAgencyShifts(list, buildCtx(staff), COST_OPTIMIZED);
    expect(whoOn(without, WEDNESDAY)).toEqual(["ag"]);
    // Balanced never reads the rates.
    const balanced = replaceAgencyShifts(
      list,
      buildCtx(staff, { hourlyRates: rates }),
      BALANCED,
    );
    expect(whoOn(balanced, WEDNESDAY)).toEqual(["ag"]);
  });

  it("COST_OPTIMIZED: the 48-hour rule stays when any staff candidate has no rate", () => {
    const list = [draft("ag", WEDNESDAY), ...holds("r", 0, 1, 3, 4)];
    const out = replaceAgencyShifts(
      list,
      buildCtx([agencyRN(), nurse("r", { fte: 1 })], {
        hourlyRates: new Map<string, number | null>([
          ["r", null],
          ["ag", 85],
        ]),
      }),
      COST_OPTIMIZED,
    );
    expect(whoOn(out, WEDNESDAY)).toEqual(["ag"]);
  });

  it("COST_OPTIMIZED with rates: the agency nurse stays when she is the cheaper shift, and a nurse within contract still comes first", () => {
    const rates = new Map<string, number | null>([
      ["r", 120], // 12 h at 1.5 x $120 = $2,160 > agency $1,020
      ["ag", 85],
      ["fresh", 200],
    ]);
    const tight = replaceAgencyShifts(
      [draft("ag", WEDNESDAY), ...holds("r", 0, 1, 3, 4)],
      buildCtx([agencyRN(), nurse("r", { fte: 1 })], { hourlyRates: rates }),
      COST_OPTIMIZED,
    );
    expect(whoOn(tight, WEDNESDAY)).toEqual(["ag"]);
    // fresh is within contract (no hours yet): she comes first at any rate.
    const first = replaceAgencyShifts(
      [draft("ag", WEDNESDAY)],
      buildCtx([agencyRN(), nurse("fresh", { fte: 1 })], {
        hourlyRates: rates,
      }),
      COST_OPTIMIZED,
    );
    expect(whoOn(first, WEDNESDAY)).toEqual(["fresh"]);
  });

  it("prefers a staff nurse with no overtime to one working an extra shift", () => {
    const ctx = buildCtx([
      agencyRN(),
      nurse("busy", { fte: 1 }),
      nurse("fresh", { fte: 1 }),
    ]);
    const list = [draft("ag", WEDNESDAY), ...holds("busy", 0, 1, 3)];
    const out = replaceAgencyShifts(list, ctx, BALANCED);
    expect(whoOn(out, WEDNESDAY)).toEqual(["fresh"]);
  });

  it("keeps the agency nurse when the free nurse is on approved leave", () => {
    const ctx = buildCtx([agencyRN(), nurse("r")], {
      staffLeaves: [
        {
          staffId: "r",
          startDate: MONDAY,
          endDate: addDays(MONDAY, 6),
          status: "approved",
        },
      ],
    });
    const out = replaceAgencyShifts([draft("ag", WEDNESDAY)], ctx, BALANCED);
    expect(whoOn(out, WEDNESDAY)).toEqual(["ag"]);
  });

  it("does not give an RN's agency shift to a free nurse of another role", () => {
    const ctx = buildCtx([agencyRN(), nurse("v", { role: "LVN" })]);
    const out = replaceAgencyShifts([draft("ag", WEDNESDAY)], ctx, BALANCED);
    expect(whoOn(out, WEDNESDAY)).toEqual(["ag"]);
  });

  it("keeps the agency nurse when the only free nurse is weekend-exempt and the shift is on a weekend", () => {
    const SATURDAY = addDays(MONDAY, 5);
    const ctx = buildCtx([agencyRN(), nurse("e", { weekendExempt: true })]);
    const out = replaceAgencyShifts([draft("ag", SATURDAY)], ctx, BALANCED);
    expect(whoOn(out, SATURDAY)).toEqual(["ag"]);
  });

  it("replaces an agency nurse whose own week would pass 40 hours, even with a free nurse who prefers nights", () => {
    // The agency nurse works Monday, Tuesday and Thursday too (48 h with
    // Wednesday); the only free nurse prefers nights. Construction would not
    // have held the agency nurse in its no-overtime tier.
    const ctx = buildCtx([agencyRN(), perDiemRN()], {
      prnAvailability: [{ staffId: "pd", availableDates: [WEDNESDAY] }],
    });
    ctx.staffMap.get("pd")!.preferences = {
      preferredShift: "night",
      maxHoursPerWeek: 40,
      maxConsecutiveDays: 5,
      preferredDaysOff: [],
      avoidWeekends: false,
    } as never;
    const list = [draft("ag", WEDNESDAY), ...holds("ag", 0, 1, 3)];
    const out = replaceAgencyShifts(list, ctx, BALANCED);
    expect(whoOn(out, WEDNESDAY)).toEqual(["pd"]);
  });

  it("gives an agency charge place to a Level 5 before a Level 4, and keeps it the charge place", () => {
    const charge = { isChargeNurseQualified: true };
    const ctx = buildCtx([
      agencyRN(),
      nurse("l4", { ...charge, icuCompetencyLevel: 4, lastName: "Adams" }),
      nurse("l5", { ...charge, icuCompetencyLevel: 5, lastName: "Young" }),
    ]);
    const booked = { ...draft("ag", WEDNESDAY), isChargeNurse: true };
    const out = replaceAgencyShifts([booked], ctx, BALANCED);
    expect(whoOn(out, WEDNESDAY)).toEqual(["l5"]);
    expect(out[0].isChargeNurse).toBe(true);
  });

  it("does not give an agency charge place to a nurse who cannot be charge", () => {
    const ctx = buildCtx([agencyRN(), nurse("r")]);
    const booked = { ...draft("ag", WEDNESDAY), isChargeNurse: true };
    const out = replaceAgencyShifts([booked], ctx, BALANCED);
    expect(whoOn(out, WEDNESDAY)).toEqual(["ag"]);
  });

  it("counts a hand-over toward the next one: two agency shifts in one week, one nurse with room for one", () => {
    // r works Monday, Tuesday and Friday (36 h). Wednesday is her one extra
    // shift (48 h); Thursday would take her to 60, so the agency nurse keeps it.
    const THURSDAY = addDays(MONDAY, 3);
    const ctx = buildCtx([agencyRN(), nurse("r", { fte: 1 })]);
    const list = [
      draft("ag", WEDNESDAY),
      draft("ag", THURSDAY),
      ...holds("r", 0, 1, 4),
    ];
    const out = replaceAgencyShifts(list, ctx, BALANCED);
    expect(whoOn(out, WEDNESDAY)).toEqual(["r"]);
    expect(whoOn(out, THURSDAY)).toEqual(["ag"]);
  });

  it("does not take the only ICU supervisor off a shift", () => {
    const ICU_WED = makeShift({
      id: "icu-wed",
      date: WEDNESDAY,
      unit: "ICU",
      requiredStaffCount: 2,
    });
    const ctx = buildCtx(
      [
        agencyRN("ag"),
        nurse("lvl2", { icuCompetencyLevel: 2, homeUnit: "ICU" }),
        nurse("lvl3", { icuCompetencyLevel: 3, homeUnit: "ICU" }),
      ],
      {
        unitConfig: { ...defaultUnitConfig, name: "ICU" },
        scheduleUnit: "ICU",
      },
    );
    ctx.staffMap.get("ag")!.icuCompetencyLevel = 4;
    ctx.shifts.push(ICU_WED);
    ctx.shiftMap.set(ICU_WED.id, ICU_WED);
    const onShift = (staffId: string): AssignmentDraft => ({
      ...draft(staffId, WEDNESDAY),
      shiftId: "icu-wed",
      unit: "ICU",
    });
    const out = replaceAgencyShifts(
      [onShift("ag"), onShift("lvl2")],
      ctx,
      BALANCED,
    );
    expect(out.map((a) => a.staffId).sort()).toEqual(["ag", "lvl2"]);
  });

  it("never changes how many people a shift holds and does not mutate its input", () => {
    const ctx = buildCtx([agencyRN(), perDiemRN(), nurse("r")], {
      prnAvailability: [{ staffId: "pd", availableDates: [WEDNESDAY] }],
    });
    const list = [draft("ag", WEDNESDAY), ...holds("r", 0, 7)];
    const copy = structuredClone(list);
    const out = replaceAgencyShifts(list, ctx, BALANCED);
    expect(list).toEqual(copy);
    expect(out).toHaveLength(list.length);
    for (const d of [WEDNESDAY, MONDAY, addDays(MONDAY, 7)])
      expect(whoOn(out, d)).toHaveLength(1);
  });
});

describe("replaceAgencyShifts: the weekend limit (fairness)", () => {
  // Day shifts from Monday 2026-12-28 to Sunday 2027-01-31. Saturdays:
  // 2027-01-02, 01-09, 01-16, 01-23. The unit allows 2 weekends in a row.
  const W = (monthDay: string) => `2027-${monthDay}`;
  const wShifts = Array.from({ length: 35 }, (_, i) =>
    dayShift(addDays("2026-12-28", i)),
  );
  const wCtx = (
    staff: StaffInfo[],
    overrides: Partial<SchedulerContext> = {},
  ) =>
    buildCtx(staff, {
      shifts: wShifts,
      shiftMap: new Map(wShifts.map((s) => [s.id, s])),
      ...overrides,
    });
  const on = (staffId: string, ...monthDays: string[]) =>
    monthDays.map((md) => draft(staffId, W(md)));
  /** A row the nurse works in another unit (an outside row of the context). */
  const outside = (staffId: string, monthDay: string): AssignmentDraft => ({
    ...draft(staffId, W(monthDay)),
    shiftId: `outside:icu-${staffId}-${monthDay}`,
    unit: "ICU",
    outside: true,
    outsideWindow: "inside",
  });

  it("the only staff candidate works Sat 01-02 and 01-09: under FAIR the booking on Sat 01-16 stays; under BALANCED she takes it", () => {
    const list = [...on("ag", "01-16"), ...on("n", "01-02", "01-09")];
    const ctx = wCtx([agencyRN(), nurse("n")]);
    expect(whoOn(replaceAgencyShifts(list, ctx, FAIR), W("01-16"))).toEqual([
      "ag",
    ]);
    expect(whoOn(replaceAgencyShifts(list, ctx, BALANCED), W("01-16"))).toEqual(
      ["n"],
    );
  });

  it("a second candidate inside the limit takes it under FAIR", () => {
    // n (regular, under contract) would be preferred but would break the
    // limit; the per-diem nurse offered Sat 01-16 and works no weekend.
    const list = [...on("ag", "01-16"), ...on("n", "01-02", "01-09")];
    const ctx = wCtx([agencyRN(), nurse("n"), perDiemRN("pd")], {
      prnAvailability: [{ staffId: "pd", availableDates: [W("01-16")] }],
    });
    expect(whoOn(replaceAgencyShifts(list, ctx, FAIR), W("01-16"))).toEqual([
      "pd",
    ]);
    // The control: without the limit the regular nurse is preferred.
    expect(whoOn(replaceAgencyShifts(list, ctx, BALANCED), W("01-16"))).toEqual(
      ["n"],
    );
  });

  it("a per-diem candidate past the limit still takes it under FAIR (she offered the day herself)", () => {
    const list = [...on("ag", "01-16"), ...on("pd", "01-02", "01-09")];
    const ctx = wCtx([agencyRN(), perDiemRN("pd")], {
      prnAvailability: [
        {
          staffId: "pd",
          availableDates: [W("01-02"), W("01-09"), W("01-16")],
        },
      ],
    });
    expect(whoOn(replaceAgencyShifts(list, ctx, FAIR), W("01-16"))).toEqual([
      "pd",
    ]);
  });

  describe("overtime is judged by the agency nurse's hours, not by the flag", () => {
    // The agency nurse works Wed 01-13 to Fri 01-15 in another unit (36 h),
    // so with her Saturday here her week is 48 h.
    const busyWeek = {
      priorAssignments: ["01-13", "01-14", "01-15"].map((md) =>
        outside("ag", md),
      ),
    };
    const withFlag = (isOvertime: boolean) => [
      { ...draft("ag", W("01-16")), isOvertime },
      ...on("n", "01-02", "01-09"),
    ];

    it("a booking in overtime (flagged) is not limited: under FAIR the candidate who would break the limit takes it", () => {
      const ctx = wCtx([agencyRN(), nurse("n")], busyWeek);
      expect(
        whoOn(replaceAgencyShifts(withFlag(true), ctx, FAIR), W("01-16")),
      ).toEqual(["n"]);
    });

    it("a stale flag on a booking at 40 hours or under does not lift the limit", () => {
      const ctx = wCtx([agencyRN(), nurse("n")]);
      expect(
        whoOn(replaceAgencyShifts(withFlag(true), ctx, FAIR), W("01-16")),
      ).toEqual(["ag"]);
    });

    describe("the limit is never the reason a staff nurse gets overtime", () => {
      // n (under 40 h) would break the limit. o already works Sun 01-17 and
      // Wed 01-13, Thu 01-14 (36 h): Saturday would be her extra shift (48 h),
      // and the limit does not refuse her (she already works that weekend).
      const team = () => [agencyRN(), nurse("n"), nurse("o")];
      const list = (isOvertime: boolean) => [
        ...withFlag(isOvertime),
        ...on("o", "01-13", "01-14", "01-17"),
      ];

      it("the agency nurse at 40 hours or under keeps the booking: it does not go to o as overtime", () => {
        const ctx = wCtx(team());
        expect(
          whoOn(replaceAgencyShifts(list(false), ctx, FAIR), W("01-16")),
        ).toEqual(["ag"]);
      });

      it("the agency nurse over 40 hours, flag not set (roster D, seed 2): n takes it, not o as overtime", () => {
        const ctx = wCtx(team(), busyWeek);
        expect(
          whoOn(replaceAgencyShifts(list(false), ctx, FAIR), W("01-16")),
        ).toEqual(["n"]);
      });
    });

    it("a booking over 40 hours whose flag is not set is not limited", () => {
      const ctx = wCtx([agencyRN(), nurse("n")], busyWeek);
      expect(
        whoOn(replaceAgencyShifts(withFlag(false), ctx, FAIR), W("01-16")),
      ).toEqual(["n"]);
    });
  });
});

describe("replaceAgencyShifts: a nurse below contract and the weekend limit (1.27.0)", () => {
  // Day shifts Monday 2026-12-28 to Sunday 2027-01-31 (5 weeks). Limit: 1
  // weekend. n (0.3 FTE: 12 h a week, target 60 h = 5 shifts) works Sat
  // 01-02, so a second weekend is over her limit. Sat 01-23 is not in a run.
  const W = (monthDay: string) => `2027-${monthDay}`;
  const wShifts = Array.from({ length: 35 }, (_, i) =>
    dayShift(addDays("2026-12-28", i)),
  );
  const ctx = (staff: StaffInfo[]) =>
    buildCtx(staff, {
      shifts: wShifts,
      shiftMap: new Map(wShifts.map((s) => [s.id, s])),
      unitConfig: {
        ...defaultUnitConfig,
        name: UNIT,
        weekendShiftsRequired: 1,
        maxConsecutiveWeekends: 2,
      },
    });
  const on = (staffId: string, ...monthDays: string[]) =>
    monthDays.map((md) => draft(staffId, W(md)));
  const team = () => [agencyRN(), nurse("n", { fte: 0.3 })];

  it("below her target (36 of 60 h), she takes the agency weekend shift under FAIR", () => {
    const list = [...on("ag", "01-23"), ...on("n", "01-02", "01-05", "01-06")];
    expect(
      whoOn(replaceAgencyShifts(list, ctx(team()), FAIR), W("01-23")),
    ).toEqual(["n"]);
  });

  it("at her target (60 h), the weekend limit refuses her as before: the booking stays", () => {
    const list = [
      ...on("ag", "01-23"),
      ...on("n", "01-02", "01-05", "01-06", "01-12", "01-13"),
    ];
    expect(
      whoOn(replaceAgencyShifts(list, ctx(team()), FAIR), W("01-23")),
    ).toEqual(["ag"]);
  });

  it("below her target with an agency weekday shift she can take: she gets the weekday, the weekend stays with agency", () => {
    // 48 h: one weekday (Wed 01-27) brings her to her target.
    const list = [
      ...on("ag", "01-23", "01-27"),
      ...on("n", "01-02", "01-05", "01-06", "01-12"),
    ];
    const out = replaceAgencyShifts(list, ctx(team()), FAIR);
    expect(whoOn(out, W("01-27"))).toEqual(["n"]);
    expect(whoOn(out, W("01-23"))).toEqual(["ag"]);
  });

  it("the weekday shift offered instead misses none of her ordinary preferences", () => {
    // Wed 01-27 is a Wednesday she asked off: not offered instead, so she
    // takes the weekend shift. (The Wednesday is then judged by the pass as
    // before 1.27.0, where a preference does not keep a booking with agency.)
    const list = [
      ...on("ag", "01-23", "01-27"),
      ...on("n", "01-02", "01-05", "01-06", "01-12"),
    ];
    const staff = [
      agencyRN(),
      nurse("n", {
        fte: 0.3,
        preferences: {
          preferredShift: "any",
          maxHoursPerWeek: 40,
          maxConsecutiveDays: 5,
          preferredDaysOff: ["Wednesday"],
          avoidWeekends: false,
        },
      }),
    ];
    const out = replaceAgencyShifts(list, ctx(staff), FAIR);
    expect(whoOn(out, W("01-23"))).toEqual(["n"]);
  });

  it("below her target, but the weekend shift misses her shift-type preference: the limit still refuses her", () => {
    // The contract exception gives her the shift she wants, not one she
    // asked against (the hand-off's guard: no ordinary unmet preference).
    const list = [...on("ag", "01-23"), ...on("n", "01-02", "01-05", "01-06")];
    const staff = [
      agencyRN(),
      nurse("n", {
        fte: 0.3,
        preferences: {
          preferredShift: "night",
          maxHoursPerWeek: 40,
          maxConsecutiveDays: 5,
          preferredDaysOff: [],
          avoidWeekends: false,
        },
      }),
    ];
    expect(
      whoOn(replaceAgencyShifts(list, ctx(staff), FAIR), W("01-23")),
    ).toEqual(["ag"]);
  });

  it("the run maximum still refuses a nurse below her target", () => {
    // Sat 01-09 and 01-16 worked: Sat 01-23 would be a third in a row.
    const c = ctx(team());
    c.unitConfig = { ...c.unitConfig!, weekendShiftsRequired: 4 };
    const list = [...on("ag", "01-23"), ...on("n", "01-09", "01-16")];
    const out = replaceAgencyShifts(list, c, FAIR);
    expect(whoOn(out, W("01-23"))).toEqual(["ag"]);
    // Counted as kept with agency for the run maximum.
    expect(weekendsKeptWithAgency(out, c, "fairness")).toEqual({
      limit: 0,
      run: 1,
    });
  });

  it("weekendsKeptWithAgency counts a booking kept only for the limit, under FAIR only", () => {
    const list = [
      ...on("ag", "01-23"),
      ...on("n", "01-02", "01-05", "01-06", "01-12", "01-13"),
    ];
    const c = ctx(team());
    expect(weekendsKeptWithAgency(list, c, "fairness")).toEqual({
      limit: 1,
      run: 0,
    });
    expect(weekendsKeptWithAgency(list, c, "balanced")).toEqual({
      limit: 0,
      run: 0,
    });
    // A per-diem nurse free that Saturday: not kept for the limit.
    const withPd = ctx([...team(), perDiemRN("pd")]);
    withPd.prnAvailability = [{ staffId: "pd", availableDates: [W("01-23")] }];
    expect(weekendsKeptWithAgency(list, withPd, "fairness")).toEqual({
      limit: 0,
      run: 0,
    });
  });
});

describe("generateSchedule runs the agency pass before levelling", () => {
  it("calls replaceAgencyShifts, then levelHours", async () => {
    const { buildContext } = await import("@/lib/engine/rule-engine");
    const { generateSchedule } = await import("@/lib/engine/scheduler");
    const levelling = await import("@/lib/engine/scheduler/levelling");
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

    generateSchedule("sched-1", BALANCED, 20, undefined, 1);

    const agencyCall = vi.mocked(agency.replaceAgencyShifts).mock
      .invocationCallOrder[0];
    const levelCall = vi.mocked(levelling.levelHours).mock
      .invocationCallOrder[0];
    expect(agencyCall).toBeDefined();
    expect(agencyCall).toBeLessThan(levelCall);
  });
});

describe("replaceStaffOvertimeWithAgency", () => {
  const THURSDAY = addDays(MONDAY, 3);
  const FRIDAY = addDays(MONDAY, 4);

  it("gives a staff nurse's fourth shift (36 to 48 hours) to a free agency nurse", () => {
    const ctx = buildCtx([nurse("r", { fte: 1 }), agencyRN("x")]);
    const start = holds("r", 0, 1, 2, 3);
    const out = replaceStaffOvertimeWithAgency(start, ctx);
    expect(whoOn(out, THURSDAY)).toEqual(["x"]);
    expect(out.filter((a) => a.staffId === "r")).toHaveLength(3);
  });

  it("works through a fifth shift too, one hand-over at a time", () => {
    // Thursday (48 h) and Friday (60 h) are both overtime; after Thursday
    // goes, Friday is still the nurse's fourth shift, so it goes as well.
    const ctx = buildCtx([nurse("r", { fte: 1 }), agencyRN("x")]);
    const out = replaceStaffOvertimeWithAgency(holds("r", 0, 1, 2, 3, 4), ctx);
    expect(whoOn(out, THURSDAY)).toEqual(["x"]);
    expect(whoOn(out, FRIDAY)).toEqual(["x"]);
    expect(out.filter((a) => a.staffId === "r")).toHaveLength(3);
  });

  it("does not move a charge place", () => {
    const ctx = buildCtx([nurse("r", { fte: 1 }), agencyRN("x")]);
    const start = holds("r", 0, 1, 2, 3);
    start[3].isChargeNurse = true;
    const out = replaceStaffOvertimeWithAgency(start, ctx);
    expect(whoOn(out, THURSDAY)).toEqual(["r"]);
  });

  it("as the last step it moves a charge place too, only to an agency nurse who can be charge (1.34.1)", () => {
    // Roster D, seed 1: a staff nurse kept a charge night as overtime while an
    // agency charge nurse was free.
    const start = holds("r", 0, 1, 2, 3);
    start[3].isChargeNurse = true;
    const handed = (over: Partial<StaffInfo>) =>
      replaceStaffOvertimeWithAgency(
        start,
        buildCtx([nurse("r", { fte: 1 }), { ...agencyRN("x"), ...over }]),
        true,
      );
    const charge = { isChargeNurseQualified: true, icuCompetencyLevel: 4 };
    const thursday = handed(charge).filter((a) => a.date === THURSDAY);
    expect(thursday.map((a) => [a.staffId, a.isChargeNurse])).toEqual([
      ["x", true],
    ]);
    expect(
      whoOn(handed({ ...charge, isChargeNurseQualified: false }), THURSDAY),
    ).toEqual(["r"]);
  });

  it("never leaves a shift without its only nurse who can be charge, though she has no flag yet (1.34.2)", () => {
    // The charge flag is set after this step, so r works Thursday unflagged.
    const charge = { isChargeNurseQualified: true, icuCompetencyLevel: 4 };
    const handed = (agency: Partial<StaffInfo>, others: string[] = []) => {
      const ctx = buildCtx([
        nurse("r", { fte: 1, ...charge }),
        ...others.map((id) => nurse(id, charge)),
        { ...agencyRN("x"), isChargeNurseQualified: false, ...agency },
      ]);
      for (const s of ctx.shifts) s.requiresChargeNurse = true;
      const start = [
        ...holds("r", 0, 1, 2, 3),
        ...others.map((id) => draft(id, THURSDAY)),
      ];
      return [false, true].map((chargeToo) =>
        whoOn(replaceStaffOvertimeWithAgency(start, ctx, chargeToo), THURSDAY),
      );
    };
    expect(handed({})).toEqual([["r"], ["r"]]);
    // An agency nurse who can be charge, or another one on the shift: it goes.
    expect(handed(charge)).toEqual([["x"], ["x"]]);
    expect(handed({}, ["c"])).toEqual([
      ["x", "c"],
      ["x", "c"],
    ]);
  });

  it("does not use an agency nurse who would pass 40 hours that week", () => {
    // x already works Friday to Sunday (36 h); Thursday would take her to 48.
    const ctx = buildCtx([nurse("r", { fte: 1 }), agencyRN("x")]);
    const start = [...holds("r", 0, 1, 2, 3), ...holds("x", 4, 5, 6)];
    const out = replaceStaffOvertimeWithAgency(start, ctx);
    expect(whoOn(out, THURSDAY)).toEqual(["r"]);
  });

  it("counts the agency nurse's hours from the prior period", () => {
    // x worked three shifts earlier in week 1 outside this schedule.
    const prior = holds("x", 0, 1, 2).map((a) => ({
      ...a,
      shiftId: `prior-${a.date}`,
    }));
    const ctx = buildCtx([nurse("r", { fte: 1 }), agencyRN("x")], {
      priorAssignments: prior,
    });
    const out = replaceStaffOvertimeWithAgency(holds("r", 3, 4, 5, 6), ctx);
    expect(out.some((a) => a.staffId === "x")).toBe(false);
  });

  it("leaves an agency booking, a staff nurse at 40 hours or under, and coverage alone, and does not change its input", () => {
    const ctx = buildCtx([
      nurse("r", { fte: 1 }),
      nurse("s", { fte: 1 }),
      agencyRN("x"),
    ]);
    const start = [...holds("r", 0, 1, 2, 3), ...holds("s", 7, 8, 9)];
    start.push(draft("x", addDays(MONDAY, 11)));
    const before = JSON.stringify(start);
    const out = replaceStaffOvertimeWithAgency(start, ctx);
    expect(JSON.stringify(start)).toBe(before);
    expect(out).not.toBe(start);
    expect(out).toHaveLength(start.length);
    const shiftsOf = (list: AssignmentDraft[]) =>
      list.map((a) => a.shiftId).sort();
    expect(shiftsOf(out)).toEqual(shiftsOf(start));
    // s's three shifts and x's own booking stay.
    expect(out.filter((a) => a.staffId === "s")).toHaveLength(3);
    expect(whoOn(out, addDays(MONDAY, 11))).toEqual(["x"]);
  });

  it("does not hand over a shift that would leave an ICU shift without an RN who can supervise", () => {
    // ICU, two people a shift. r (Level 4) works Monday to Thursday (48 h,
    // Thursday is overtime) and is the only one on Thursday who can
    // supervise; o (Level 3) works Thursday with her.
    const icuShifts = Array.from({ length: 14 }, (_, i) =>
      makeShift({
        id: `sh-${addDays(MONDAY, i)}`,
        date: addDays(MONDAY, i),
        unit: "ICU",
        requiredStaffCount: 2,
      }),
    );
    const icu = (a: AssignmentDraft) => ({ ...a, unit: "ICU" });
    const start = [...holds("r", 0, 1, 2, 3), draft("o", THURSDAY)].map(icu);
    const ctxWith = (agencyLevel: number) =>
      buildCtx(
        [
          nurse("r", { fte: 1, homeUnit: "ICU", icuCompetencyLevel: 4 }),
          nurse("o", { homeUnit: "ICU", icuCompetencyLevel: 3 }),
          nurse("x", {
            employmentType: "agency",
            fte: 0,
            homeUnit: "ICU",
            icuCompetencyLevel: agencyLevel,
          }),
        ],
        {
          shifts: icuShifts,
          shiftMap: new Map(icuShifts.map((s) => [s.id, s])),
        },
      );
    // The agency nurse at Level 3 cannot supervise: r keeps Thursday.
    const refused = replaceStaffOvertimeWithAgency(start, ctxWith(3));
    expect(whoOn(refused, THURSDAY).sort()).toEqual(["o", "r"]);
    // The control: at Level 4 she can, and takes it.
    const handed = replaceStaffOvertimeWithAgency(start, ctxWith(4));
    expect(whoOn(handed, THURSDAY).sort()).toEqual(["o", "x"]);
  });

  it("does nothing when there is no agency nurse", () => {
    const ctx = buildCtx([nurse("r", { fte: 1 })]);
    const out = replaceStaffOvertimeWithAgency(holds("r", 0, 1, 2, 3), ctx);
    expect(whoOn(out, THURSDAY)).toEqual(["r"]);
  });
});
