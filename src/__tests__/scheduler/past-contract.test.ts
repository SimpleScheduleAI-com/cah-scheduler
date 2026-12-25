/**
 * A per-diem nurse before a regular nurse past contract, on the schedule shown
 * as Fairness Optimized (1.41.0; founder, 2026-12-25): `settlePastContract`
 * gives a shift of a regular nurse over contract hours for the period to a
 * per-diem nurse who can take it, and leaves it when anything would be worse.
 */
// No database queries here, but imported modules open @/db: an empty scratch file.
import "../helpers/empty-scratch-db";
import { describe, expect, it } from "vitest";
import {
  extraContractHours,
  pastContractHours,
  settlePastContract,
} from "@/lib/engine/scheduler/past-contract";
import type {
  AssignmentDraft,
  SchedulerContext,
} from "@/lib/engine/scheduler/types";
import type { ShiftInfo, StaffInfo } from "@/lib/engine/rules/types";
import { addDays } from "@/lib/date/week";
import { defaultUnitConfig, makeShift, makeStaff } from "../helpers/context";

// 2026-02-02 is a Monday; two whole weeks, one day shift a day. A 0.6 FTE
// nurse's contract is 24 hours a week, 48 for the period: four shifts.
const MONDAY = "2026-02-02";
const on = (offset: number) => addDays(MONDAY, offset);

const regular = (id: string, over: Partial<StaffInfo> = {}) =>
  makeStaff({
    id,
    firstName: id,
    lastName: "Regular",
    employmentType: "part_time",
    fte: 0.6,
    homeUnit: "Med-Surg",
    ...over,
  });
const perDiem = (id: string, over: Partial<StaffInfo> = {}) =>
  regular(id, {
    lastName: "Diem",
    employmentType: "per_diem",
    fte: 0,
    ...over,
  });
const wishes = (over: Partial<NonNullable<StaffInfo["preferences"]>>) => ({
  preferredShift: "any",
  preferredDaysOff: [],
  maxConsecutiveDays: 5,
  maxHoursPerWeek: 40,
  avoidWeekends: false,
  ...over,
});

function world(
  staff: StaffInfo[],
  offers: Record<string, number[]> = {},
  over: Partial<SchedulerContext> & { unit?: string; days?: number } = {},
): SchedulerContext {
  const unit = over.unit ?? "Med-Surg";
  const shifts: ShiftInfo[] = [];
  for (let i = 0; i < (over.days ?? 14); i++)
    for (const night of [false, true])
      shifts.push(
        makeShift({
          id: `${night ? "n" : "d"}${i}`,
          date: on(i),
          unit,
          shiftType: night ? "night" : "day",
          startTime: night ? "19:00" : "07:00",
          endTime: night ? "07:00" : "19:00",
          requiredStaffCount: 1,
        }),
      );
  return {
    scheduleId: "sched-1",
    shifts,
    shiftMap: new Map(shifts.map((s) => [s.id, s])),
    staffList: staff,
    staffMap: new Map(staff.map((s) => [s.id, s])),
    prnAvailability: Object.entries(offers).map(([staffId, days]) => ({
      staffId,
      availableDates: days.map(on),
    })) as SchedulerContext["prnAvailability"],
    staffLeaves: [],
    unitConfig: { ...defaultUnitConfig, name: unit },
    scheduleUnit: unit,
    publicHolidays: [],
    ...over,
  };
}

const row = (
  staffId: string,
  offset: number,
  over: Partial<AssignmentDraft> = {},
): AssignmentDraft => ({
  shiftId: `d${offset}`,
  staffId,
  date: on(offset),
  shiftType: "day",
  startTime: "07:00",
  endTime: "19:00",
  durationHours: 12,
  unit: "Med-Surg",
  isChargeNurse: false,
  isOvertime: false,
  isFloat: false,
  floatFromUnit: null,
  ...over,
});
const holds = (staffId: string, ...offsets: number[]) =>
  offsets.map((o) => row(staffId, o));
const elsewhere = (staffId: string, ...offsets: number[]) =>
  offsets.map((o) =>
    row(staffId, o, {
      shiftId: `other-${staffId}-${o}`,
      unit: "ICU",
      outside: true,
      outsideWindow: "inside",
    }),
  );
const daysOf = (rows: AssignmentDraft[], staffId: string) =>
  rows
    .filter((r) => r.staffId === staffId)
    .map((r) => Number(r.shiftId.slice(1)))
    .sort((a, b) => a - b);

/** Six shifts, 24 hours past a contract of 48. */
const SIX = holds("tina", 0, 1, 2, 7, 8, 9);

describe("a regular nurse past contract gives the shift to a per-diem nurse", () => {
  it("down to contract, not below, the latest shift of a week over contract first", () => {
    const ctx = world([regular("tina"), perDiem("pat")], {
      pat: [0, 1, 2, 7, 8, 9],
    });
    const before = structuredClone(SIX);
    const { assignments, moves } = settlePastContract(SIX, ctx);
    // The last of each week: both weeks keep their 24 contract hours.
    expect(daysOf(assignments, "tina")).toEqual([0, 1, 7, 8]);
    expect(daysOf(assignments, "pat")).toEqual([2, 9]);
    expect(moves).toEqual([
      { shiftId: "d9", from: "tina", to: "pat" },
      { shiftId: "d2", from: "tina", to: "pat" },
    ]);
    expect(pastContractHours(assignments, ctx)).toEqual([]);
    expect(SIX).toEqual(before);
    // Nothing left to do: the same list comes back.
    expect(settlePastContract(assignments, ctx).assignments).toBe(assignments);
  });

  it("a full-time nurse too", () => {
    const ctx = world(
      [
        regular("fay", { employmentType: "full_time", fte: 0.9 }),
        perDiem("pat"),
      ],
      { pat: [4] },
    );
    const rows = holds("fay", 0, 1, 2, 4, 7, 8, 9);
    rows[3].isOvertime = true;
    expect(daysOf(settlePastContract(rows, ctx).assignments, "pat")).toEqual([
      4,
    ]);
  });

  it("the nurse most past contract gives first; the per-diem nurse with the fewest hours takes, then by name", () => {
    const staff = [
      regular("tina"),
      perDiem("zoe"),
      perDiem("abe"),
      perDiem("cal"),
    ];
    const ctx = world(staff, { zoe: [2, 9], abe: [2, 9], cal: [2, 9, 4] });
    const { moves } = settlePastContract([...SIX, ...holds("cal", 4)], ctx);
    expect(moves.map((m) => `${m.shiftId} ${m.to}`)).toEqual([
      "d9 abe",
      "d2 zoe",
    ]);
  });
});

describe("who may not take the shift", () => {
  const unchanged = (rows: AssignmentDraft[], ctx: SchedulerContext) => {
    expect(settlePastContract(rows, ctx)).toEqual({
      assignments: rows,
      moves: [],
    });
    expect(settlePastContract(rows, ctx).assignments).toBe(rows);
  };

  it("a per-diem nurse who did not offer the day: the nurse stays past contract, and is reported", () => {
    const ctx = world([regular("tina"), perDiem("pat")], { pat: [3, 4] });
    unchanged(SIX, ctx);
    expect(pastContractHours(SIX, ctx)).toEqual([
      { staffId: "tina", contractHours: 48, hours: 72, elsewhereHours: 0 },
    ]);
  });

  it("an agency nurse, or a regular nurse below contract", () => {
    unchanged(
      SIX,
      world([
        regular("tina"),
        regular("ria"),
        perDiem("ann", { employmentType: "agency" }),
      ]),
    );
  });

  it("a per-diem nurse of another role, or not trained for the unit", () => {
    const offers = { pat: [0, 1, 2, 7, 8, 9] };
    unchanged(
      SIX,
      world([regular("tina"), perDiem("pat", { role: "LPN" })], offers),
    );
    unchanged(
      SIX,
      world([regular("tina"), perDiem("pat", { homeUnit: "ICU" })], offers),
    );
  });

  it("one who would pass 40 hours that week, other units counted, or their own weekly limit", () => {
    const rows = holds("tina", 0, 1, 2, 7, 8);
    unchanged(
      rows,
      world(
        [regular("tina"), perDiem("pat")],
        { pat: [2, 4, 5, 6] },
        { priorAssignments: elsewhere("pat", 4, 5, 6) },
      ),
    );
    unchanged(
      [...rows, ...holds("pat", 4)],
      world(
        [
          regular("tina"),
          perDiem("pat", { preferences: wishes({ maxHoursPerWeek: 12 }) }),
        ],
        { pat: [2, 4] },
      ),
    );
  });

  it("one whose own wish it is against, also when the giving nurse had the same wish", () => {
    const nights = { preferences: wishes({ preferredShift: "night" }) };
    const offers = { pat: [0, 1, 2, 7, 8, 9] };
    unchanged(SIX, world([regular("tina"), perDiem("pat", nights)], offers));
    unchanged(
      SIX,
      world([regular("tina", nights), perDiem("pat", nights)], offers),
    );
  });

  it("one who would come off a night into a day shift less than 48 hours later", () => {
    const night = row("pat", 7, {
      shiftId: "n7",
      shiftType: "night",
      startTime: "19:00",
      endTime: "07:00",
    });
    const rows = [...holds("tina", 0, 1, 7, 8, 9), night];
    unchanged(rows, world([regular("tina"), perDiem("pat")], { pat: [7, 9] }));
  });

  it("anyone, when it would leave the giving nurse a single-day weekend", () => {
    const ctx = world([regular("tina"), perDiem("pat")], { pat: [6] });
    unchanged(holds("tina", 0, 5, 6, 8, 9), ctx);
  });

  it("one who cannot be charge, on the charge place; one who can takes the place with it", () => {
    const lead = { isChargeNurseQualified: true, icuCompetencyLevel: 4 };
    const rows = [
      ...holds("tina", 0, 1, 7, 8),
      row("tina", 9, { isChargeNurse: true }),
    ];
    const with_ = (pat: Partial<StaffInfo>) =>
      world([regular("tina", lead), perDiem("pat", pat)], { pat: [9] });
    unchanged(rows, with_({}));
    const { assignments } = settlePastContract(rows, with_(lead));
    expect(assignments.find((a) => a.shiftId === "d9")).toMatchObject({
      staffId: "pat",
      isChargeNurse: true,
    });
  });

  it("one who cannot supervise, when the giving nurse is the shift's only supervisor", () => {
    const icu = { homeUnit: "ICU" };
    const ctx = (level: number) =>
      world(
        [
          regular("tina", { ...icu, icuCompetencyLevel: 4 }),
          perDiem("pat", { ...icu, icuCompetencyLevel: level }),
        ],
        { pat: [9] },
        { unit: "ICU" },
      );
    const rows = holds("tina", 0, 1, 7, 8, 9).map((r) => ({
      ...r,
      unit: "ICU",
    }));
    unchanged(rows, ctx(3));
    expect(settlePastContract(rows, ctx(4)).moves).toHaveLength(1);
  });
});

describe("what the shift would do to the per-diem nurse's weekends (1.41.1)", () => {
  // Four weeks: Saturdays on 5, 12, 19 and 26. Two weekends in a row at most.
  // Tina's 0.6 FTE is 96 hours, eight shifts; the ninth is one too many.
  const four = (
    offers: Record<string, number[]>,
    staff: StaffInfo[] = [perDiem("pat")],
    over: Partial<SchedulerContext> & { limit?: number } = {},
  ) =>
    world([regular("tina"), ...staff], offers, {
      ...over,
      days: 28,
      unitConfig: {
        ...defaultUnitConfig,
        name: "Med-Surg",
        maxConsecutiveWeekends: 2,
        weekendShiftsRequired: over.limit ?? 3,
      },
    });
  const TINA = holds("tina", 0, 1, 7, 8, 12, 14, 15, 21, 22);
  const takes = (rows: AssignmentDraft[], ctx: SchedulerContext) =>
    settlePastContract(rows, ctx).moves.map((m) => `${m.shiftId} ${m.to}`);

  it("not a third weekend in a row, at the end of two or between two", () => {
    const ctx = four({ pat: [12] });
    expect(takes([...TINA, ...holds("pat", 5)], ctx)).toEqual(["d12 pat"]);
    expect(takes([...TINA, ...holds("pat", 5, 19)], ctx)).toEqual([]);
    expect(takes([...TINA, ...holds("pat", 19, 26)], ctx)).toEqual([]);
  });

  it("not a run already too long made longer", () => {
    const rows = holds("tina", 0, 1, 5, 7, 8, 14, 15, 21, 22);
    const ctx = four({ pat: [5] }, undefined, { limit: 4 });
    expect(takes([...rows, ...holds("pat", 12, 19, 26)], ctx)).toEqual([]);
  });

  it("the weekends of the schedules before and after count", () => {
    const first = holds("tina", 0, 1, 5, 7, 8, 14, 15, 21, 22);
    expect(takes(first, four({ pat: [5] }))).toEqual(["d5 pat"]);
    const fairnessHistory = {
      before: on(0),
      from: on(-180),
      schedulesRead: [],
      earlierWeekends: new Map([["pat", new Set([on(-9), on(-2)])]]),
      available: new Map<string, Set<string>>(),
    };
    expect(
      takes(first, four({ pat: [5] }, undefined, { fairnessHistory })),
    ).toEqual([]);
    const last = holds("tina", 0, 1, 7, 8, 14, 15, 21, 22, 26);
    expect(takes(last, four({ pat: [26] }))).toEqual(["d26 pat"]);
    const laterWeekends = {
      after: on(27),
      worked: new Map([["pat", new Set([on(33), on(40)])]]),
    };
    expect(
      takes(last, four({ pat: [26] }, undefined, { laterWeekends })),
    ).toEqual([]);
  });

  it("not over the unit's weekend limit; the other day of a weekend already worked is no new weekend", () => {
    const ctx = four({ pat: [12] }, undefined, { limit: 1 });
    expect(takes(TINA, ctx)).toEqual(["d12 pat"]);
    expect(takes([...TINA, ...holds("pat", 26)], ctx)).toEqual([]);
    expect(takes([...TINA, ...holds("pat", 13)], ctx)).toEqual(["d12 pat"]);
  });

  it("whose turn: this unit's own before one from another unit, then the fewest weekends, then the fewest hours", () => {
    const abe = perDiem("abe", {
      homeUnit: "ICU",
      crossTrainedUnits: ["Med-Surg"],
    });
    const [cal, zoe] = [perDiem("cal"), perDiem("zoe")];
    const all = { abe: [3, 12], cal: [3, 12], zoe: [3, 12] };
    // Zoe has more hours and no weekend; Cal has one.
    const held = [...holds("cal", 26), ...holds("zoe", 2, 10, 24)];
    expect(takes([...TINA, ...held], four(all, [abe, cal, zoe]))).toEqual([
      "d12 zoe",
    ]);
    // Abe has neither hours nor weekends, and still comes after Cal.
    expect(
      takes([...TINA, ...holds("cal", 26)], four(all, [abe, cal])),
    ).toEqual(["d12 cal"]);
    expect(takes(TINA, four({ abe: [12], cal: [3] }, [abe, cal]))).toEqual([
      "d12 abe",
    ]);
    // On a weekday the weekends do not matter, the hours do.
    const weekday = holds("tina", 0, 1, 3, 7, 8, 14, 15, 21, 22);
    expect(takes([...weekday, ...held], four(all, [abe, cal, zoe]))).toEqual([
      "d3 cal",
    ]);
  });
});

describe("the giving nurse's weeks (1.41.1)", () => {
  it("no week goes below the weekly contract, whatever the period adds up to", () => {
    // 36 and 24 hours on 24 a week: only the first week has a shift to give.
    const rows = holds("tina", 0, 1, 2, 7, 8);
    const offered = (pat: number[]) =>
      settlePastContract(
        rows,
        world([regular("tina"), perDiem("pat")], { pat }),
      );
    expect(offered([7, 8]).moves).toEqual([]);
    expect(offered([2, 7, 8]).moves).toEqual([
      { shiftId: "d2", from: "tina", to: "pat" },
    ]);
  });
});

describe("a nurse who works two units is counted on all the hours", () => {
  const offers = { pat: [0, 1, 2, 7, 8, 9] };

  it("a nurse of this unit gives only what is past contract in both units together", () => {
    const ctx = world([regular("tina"), perDiem("pat")], offers, {
      priorAssignments: elsewhere("tina", 4),
    });
    const { assignments } = settlePastContract(holds("tina", 0, 1, 7, 8), ctx);
    expect(daysOf(assignments, "tina")).toHaveLength(3);
  });

  it("a nurse of another unit is not past contract for working here, only for all hours", () => {
    const icu = regular("tina", {
      homeUnit: "ICU",
      crossTrainedUnits: ["Med-Surg"],
    });
    const atContract = world([icu, perDiem("pat")], offers, {
      priorAssignments: elsewhere("tina", 0, 1, 7),
    });
    const one = holds("tina", 9);
    expect(settlePastContract(one, atContract).assignments).toBe(one);
    const over = world([icu, perDiem("pat")], offers, {
      priorAssignments: elsewhere("tina", 0, 1, 7, 8),
    });
    expect(pastContractHours(one, over)).toEqual([
      { staffId: "tina", contractHours: 48, hours: 12, elsewhereHours: 48 },
    ]);
    expect(settlePastContract(one, over).moves).toHaveLength(1);
  });
});

describe("what Cost Optimized gives past contract that Fairness Optimized does not", () => {
  const ctx = world(
    [
      regular("tina"),
      perDiem("pat"),
      perDiem("ann", { employmentType: "agency" }),
    ],
    { pat: [2, 9] },
  );
  const four = holds("tina", 0, 1, 7, 8);
  const pay: Record<string, number | null> = { tina: 38, pat: 46, ann: 90 };
  const rateOf = (id: string) => pay[id];

  it("each such nurse with the hours, and whether per-diem nurses work them in Fairness Optimized", () => {
    expect(
      extraContractHours(SIX, [...four, ...holds("pat", 2, 9)], ctx, rateOf),
    ).toEqual({
      nurses: [
        {
          staffId: "tina",
          contractHours: 48,
          costHours: 72,
          fairnessHours: 48,
          elsewhereHours: 0,
        },
      ],
      perDiemInFairness: true,
      perDiemCostsMore: true,
    });
    expect(
      extraContractHours(
        SIX,
        [...four, ...holds("pat", 2), ...holds("ann", 9)],
        ctx,
        rateOf,
      )?.perDiemInFairness,
    ).toBe(false);
  });

  it("that a per-diem hour costs more is said only when the pay on file says so (1.41.1)", () => {
    const said = (rate: number | null | undefined) =>
      extraContractHours(SIX, [...four, ...holds("pat", 2, 9)], ctx, (id) =>
        id === "pat" ? rate : 38,
      )!;
    expect(said(46).perDiemCostsMore).toBe(true);
    for (const rate of [38, 30, null, undefined]) {
      expect(said(rate).perDiemInFairness).toBe(true);
      expect(said(rate)).not.toHaveProperty("perDiemCostsMore");
    }
  });

  it("null when nobody has more past contract than in Fairness Optimized", () => {
    expect(extraContractHours(four, SIX, ctx, rateOf)).toBeNull();
    expect(extraContractHours(SIX, SIX, ctx, rateOf)).toBeNull();
    expect(extraContractHours(four, holds("tina", 0), ctx, rateOf)).toBeNull();
  });
});
