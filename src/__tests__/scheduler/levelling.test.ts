// No database queries here, but imported modules open @/db: an empty scratch file.
import "../helpers/empty-scratch-db";
import { describe, it, expect, vi } from "vitest";
import {
  buildShares,
  canMoveShift,
  levelHours,
} from "@/lib/engine/scheduler/levelling";
import { choiceInputs } from "@/lib/engine/scheduler/choice";
import { buildTargets } from "@/lib/engine/scheduler/contract";
import { buildStateFrom } from "@/lib/engine/scheduler/understaffed";
import { canBeCharge } from "@/lib/staffing/qualifications";
import * as eligibility from "@/lib/engine/scheduler/eligibility";
import type {
  AssignmentDraft,
  SchedulerContext,
} from "@/lib/engine/scheduler/types";
import type { ShiftInfo, StaffInfo } from "@/lib/engine/rules/types";
import { addDays, isWeekend } from "@/lib/date/week";
import { defaultUnitConfig, makeShift, makeStaff } from "../helpers/context";

// The real functions, wrapped so a test can count the calls or replace the
// pipeline's levelling step for one run.
vi.mock("@/lib/engine/scheduler/eligibility", async () => {
  const actual = await vi.importActual<
    typeof import("@/lib/engine/scheduler/eligibility")
  >("@/lib/engine/scheduler/eligibility");
  return { ...actual, passesHardRules: vi.fn(actual.passesHardRules) };
});
vi.mock("@/lib/engine/scheduler/levelling", async () => {
  const actual = await vi.importActual<
    typeof import("@/lib/engine/scheduler/levelling")
  >("@/lib/engine/scheduler/levelling");
  return { ...actual, levelHours: vi.fn(actual.levelHours) };
});
vi.mock("@/lib/engine/scheduler/repair", async () => {
  const actual = await vi.importActual<
    typeof import("@/lib/engine/scheduler/repair")
  >("@/lib/engine/scheduler/repair");
  return { ...actual, fillOpenGaps: vi.fn(actual.fillOpenGaps) };
});
vi.mock("@/lib/engine/rule-engine", () => ({ buildContext: vi.fn() }));

// 2026-02-02 is a Monday. The period is two whole Monday-to-Sunday weeks, one
// day shift a day, all on Med-Surg (no ICU supervision rules). A 0.9 FTE
// nurse's target is 6 twelve-hour shifts; the weekly allowance is 3.
const MONDAY = "2026-02-02";
const UNIT = "Med-Surg";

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

function buildCtx(
  staff: StaffInfo[],
  extraShifts: ShiftInfo[] = [],
  overrides: Partial<SchedulerContext> = {},
): SchedulerContext {
  const shifts: ShiftInfo[] = [];
  for (let i = 0; i < 14; i++) shifts.push(dayShift(addDays(MONDAY, i)));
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
    ...overrides,
  };
}

/** One day-shift assignment for `staffId` on `date`. */
function draft(
  staffId: string,
  date: string,
  opts: Partial<AssignmentDraft> = {},
): AssignmentDraft {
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
    ...opts,
  };
}

/** Offsets from MONDAY (0 = Monday of week 1). */
function holds(staffId: string, ...offsets: number[]): AssignmentDraft[] {
  return offsets.map((o) => draft(staffId, addDays(MONDAY, o)));
}

const countFor = (list: AssignmentDraft[], staffId: string) =>
  list.filter((a) => a.staffId === staffId).length;

const peopleByShift = (list: AssignmentDraft[]) => {
  const m = new Map<string, number>();
  for (const a of list) m.set(a.shiftId, (m.get(a.shiftId) ?? 0) + 1);
  return m;
};

describe("buildShares", () => {
  it("a regular nurse's share is target * min(1, H / T); per-diem and agency are 0", () => {
    const staff = [
      nurse("a"),
      nurse("b"),
      nurse("pd", { employmentType: "per_diem", fte: 0 }),
      nurse("ag", { employmentType: "agency", fte: 0 }),
    ];
    const ctx = buildCtx(staff);
    const inputs = choiceInputs(ctx);
    // a 3 shifts, b 0, per-diem 3, agency 2 (not counted): H = 72, T = 144
    const list = [
      ...holds("a", 0, 1, 2),
      ...holds("pd", 7, 8, 9),
      ...holds("ag", 3, 4),
    ];
    const shares = buildShares(list, ctx, inputs.targets);
    expect(shares.get("a")).toBe(36);
    expect(shares.get("b")).toBe(36);
    expect(shares.get("pd")).toBe(0);
    expect(shares.get("ag")).toBe(0);
  });

  it("is capped at the target when the role holds more than the targets", () => {
    const staff = [nurse("a"), nurse("b")];
    const ctx = buildCtx(staff);
    const list = [
      ...holds("a", 0, 1, 2, 7, 8, 9),
      ...holds("b", 3, 4, 5, 10, 11, 12),
    ];
    const shares = buildShares(list, ctx, choiceInputs(ctx).targets);
    expect(shares.get("a")).toBe(72);
    expect(shares.get("b")).toBe(72);
  });

  it("a nurse on leave for the second week has half the share of a nurse who is not", () => {
    const staff = [nurse("a"), nurse("b")];
    const ctx = buildCtx(staff, [], {
      staffLeaves: [
        {
          staffId: "b",
          startDate: addDays(MONDAY, 7),
          endDate: addDays(MONDAY, 13),
          status: "approved",
        },
      ],
    });
    const list = holds("a", 0, 1, 2, 7, 8, 9);
    const shares = buildShares(list, ctx, choiceInputs(ctx).targets);
    // targets 72 and 36, T = 108, H = 72 -> factor 2/3
    expect(shares.get("a")).toBeCloseTo(48);
    expect(shares.get("b")).toBeCloseTo(24);
  });
});

describe("buildShares: a nurse with no home unit", () => {
  it("one trained for ICU only is no part of Med-Surg's shares: the Med-Surg nurses' shares are what they are without her", () => {
    const list = [...holds("a", 0, 1, 2), ...holds("b", 3, 4)];
    const float = nurse("f", {
      employmentType: "float",
      homeUnit: null,
      crossTrainedUnits: ["ICU"],
    });
    const without = buildShares(
      list,
      buildCtx([nurse("a"), nurse("b")]),
      buildTargets(buildCtx([nurse("a"), nurse("b")])),
    );
    const withFloatCtx = buildCtx([nurse("a"), nurse("b"), float]);
    const withFloat = buildShares(
      list,
      withFloatCtx,
      buildTargets(withFloatCtx),
    );
    expect(withFloat.get("f")).toBe(0);
    expect(withFloat.get("a")).toBe(without.get("a"));
    expect(withFloat.get("b")).toBe(without.get("b"));
  });

  it("one trained for Med-Surg as well is home staff here and takes a share", () => {
    const list = [...holds("a", 0, 1, 2), ...holds("b", 3, 4)];
    const float = nurse("f", {
      employmentType: "float",
      homeUnit: null,
      crossTrainedUnits: ["ICU", UNIT],
    });
    const ctx = buildCtx([nurse("a"), nurse("b"), float]);
    expect(buildTargets(ctx).get("f")).toBe(72);
    expect(buildShares(list, ctx, buildTargets(ctx)).get("f")).toBeGreaterThan(
      0,
    );
  });
});

describe("canMoveShift", () => {
  it("is false when the receiver would pass her weekly contract rounded up to a shift", () => {
    const giver = nurse("a");
    // 0.6 FTE: 24 contract hours a week, two twelve-hour shifts
    const receiver = nurse("c", { fte: 0.6 });
    const ctx = buildCtx([giver, receiver]);
    const list = [...holds("a", 2), ...holds("c", 0, 1)];
    const state = buildStateFrom(list, ctx.priorAssignments);
    const inputs = choiceInputs(ctx);
    expect(canMoveShift(list[0], receiver, state, ctx, inputs)).toBe(false);

    // With only one shift that week the same move is allowed
    const lighter = [...holds("a", 2), ...holds("c", 0)];
    const state2 = buildStateFrom(lighter, ctx.priorAssignments);
    expect(canMoveShift(lighter[0], receiver, state2, ctx, inputs)).toBe(true);
  });

  it("leaves the state exactly as it found it, on both outcomes", () => {
    const a = nurse("a");
    const c = nurse("c", { fte: 0.6 });
    const ctx = buildCtx([a, c]);
    const list = [...holds("a", 2), ...holds("c", 0, 1)];
    const state = buildStateFrom(list, ctx.priorAssignments);
    const inputs = choiceInputs(ctx);
    canMoveShift(list[0], c, state, ctx, inputs);
    expect(state.totalAssignmentCount()).toBe(3);
    expect(state.getStaffAssignments("a")).toEqual([list[0]]);
    expect(state.getShiftAssignments(list[0].shiftId)).toEqual([list[0]]);
  });

  it("refuses a different role, a weekend-exempt receiver on a weekend, and a new shift-type mismatch", () => {
    const giver = nurse("a");
    const inputs = (ctx: SchedulerContext) => choiceInputs(ctx);

    const lvn = nurse("l", { role: "LPN" });
    let ctx = buildCtx([giver, lvn]);
    let list = holds("a", 2);
    expect(
      canMoveShift(list[0], lvn, buildStateFrom(list), ctx, inputs(ctx)),
    ).toBe(false);

    const exempt = nurse("e", { weekendExempt: true });
    ctx = buildCtx([giver, exempt]);
    list = holds("a", 5); // a Saturday
    const exemptOnSat = canMoveShift(
      list[0],
      exempt,
      buildStateFrom(list),
      ctx,
      inputs(ctx),
    );
    expect(exemptOnSat).toBe(false);
    list = holds("a", 2); // a Wednesday: the same nurse may take it
    expect(
      canMoveShift(list[0], exempt, buildStateFrom(list), ctx, inputs(ctx)),
    ).toBe(true);

    const nightOwl = nurse("n", {
      preferences: {
        preferredShift: "night",
        maxHoursPerWeek: 40,
        maxConsecutiveDays: 5,
        preferredDaysOff: [],
        avoidWeekends: false,
      },
    });
    ctx = buildCtx([giver, nightOwl]);
    list = holds("a", 2);
    expect(
      canMoveShift(list[0], nightOwl, buildStateFrom(list), ctx, inputs(ctx)),
    ).toBe(false);
    // ... unless it was already a mismatch for the giver
    const dayOnly = nurse("d", {
      preferences: {
        preferredShift: "day",
        maxHoursPerWeek: 40,
        maxConsecutiveDays: 5,
        preferredDaysOff: [],
        avoidWeekends: false,
      },
    });
    ctx = buildCtx([nightOwl, dayOnly]);
    list = holds("n", 2);
    expect(
      canMoveShift(list[0], dayOnly, buildStateFrom(list), ctx, inputs(ctx)),
    ).toBe(true);
  });

  it("keeps a Level 5 where the shift holds a Level 1", () => {
    const l5 = nurse("l5", { icuCompetencyLevel: 5 });
    const l1 = nurse("l1", { icuCompetencyLevel: 1 });
    const other5 = nurse("o5", { icuCompetencyLevel: 5 });
    const other3 = nurse("o3", { icuCompetencyLevel: 3 });
    const ctx = buildCtx([l5, l1, other5, other3]);
    const date = addDays(MONDAY, 2);
    const list = [draft("l5", date), draft("l1", date)];
    const state = buildStateFrom(list);
    const inputs = choiceInputs(ctx);
    // The Level 5 may not hand her place to a Level 3 and leave the Level 1 alone
    expect(canMoveShift(list[0], other3, state, ctx, inputs)).toBe(false);
    // ... but may hand it to another Level 5
    expect(canMoveShift(list[0], other5, state, ctx, inputs)).toBe(true);
  });
});

describe("levelHours", () => {
  it("two 0.9 FTE RNs with 6 shifts and 0: they end within one shift of each other, shifts and rosters unchanged", () => {
    const ctx = buildCtx([nurse("a"), nurse("b")]);
    const list = holds("a", 0, 1, 2, 7, 8, 9);
    const out = levelHours(list, ctx);
    expect(out).toHaveLength(list.length);
    expect(countFor(out, "a")).toBe(3);
    expect(countFor(out, "b")).toBe(3);
    // every shift still holds exactly the same number of people
    expect(peopleByShift(out)).toEqual(peopleByShift(list));
    // the input list is not mutated
    expect(list.every((x) => x.staffId === "a")).toBe(true);
  });

  it("per-diem staff hold nothing once a regular nurse who can take the shifts is below her share", () => {
    const pd = nurse("pd", { employmentType: "per_diem", fte: 0 });
    const ctx = buildCtx([nurse("reg"), pd], [], {
      prnAvailability: [],
    });
    const list = holds("pd", 1, 2, 3);
    const out = levelHours(list, ctx);
    expect(countFor(out, "pd")).toBe(0);
    expect(countFor(out, "reg")).toBe(3);
  });

  it("a move that would break the receiver's rest is not made; the next legal one is", () => {
    const a = nurse("a");
    const b = nurse("b");
    // b works a night on Feb 2 that ends at 07:00 on Feb 3
    const night = makeShift({
      id: "sh-night-0202",
      date: addDays(MONDAY, 0),
      shiftType: "night",
      startTime: "19:00",
      endTime: "07:00",
      unit: UNIT,
      requiredStaffCount: 1,
    });
    const ctx = buildCtx([a, b], [night]);
    const nightDraft = draft("b", addDays(MONDAY, 0), {
      shiftId: "sh-night-0202",
      shiftType: "night",
      startTime: "19:00",
      endTime: "07:00",
    });
    const list = [...holds("a", 1, 2, 3, 8, 9, 10), nightDraft];
    const state = buildStateFrom(list);
    const inputs = choiceInputs(ctx);
    // Tuesday's day shift starts at 07:00, right when b's night ends
    expect(canMoveShift(list[0], b, state, ctx, inputs)).toBe(false);
    expect(canMoveShift(list[1], b, state, ctx, inputs)).toBe(true);

    const out = levelHours(list, ctx);
    const owner = (offset: number) =>
      out.find((x) => x.shiftId === `sh-${addDays(MONDAY, offset)}`)?.staffId;
    expect(owner(1)).toBe("a"); // never moved
    expect(out.some((x) => x.staffId === "b" && x.date > list[0].date)).toBe(
      true,
    );
  });

  it("a charge assignment is not moved to a nurse who cannot be charge", () => {
    const charge1 = nurse("a", {
      icuCompetencyLevel: 4,
      isChargeNurseQualified: true,
    });
    const plain = nurse("b");
    const charge2 = nurse("c", {
      icuCompetencyLevel: 4,
      isChargeNurseQualified: true,
    });
    const ctx = buildCtx([charge1, plain, charge2]);
    const list = [0, 1, 2, 7, 8, 9].map((o) =>
      draft("a", addDays(MONDAY, o), { isChargeNurse: true }),
    );
    const out = levelHours(list, ctx);
    for (const x of out) {
      if (x.isChargeNurse) {
        expect(canBeCharge(ctx.staffMap.get(x.staffId)), x.staffId).toBe(true);
      }
    }
    expect(countFor(out, "b")).toBe(0);
    expect(countFor(out, "a")).toBe(3);
    expect(countFor(out, "c")).toBe(3);
  });

  it("a nurse on leave for the second week gets no week-two shifts and is not under-scheduled against a full target", () => {
    const a = nurse("a");
    const b = nurse("b");
    const ctx = buildCtx([a, b], [], {
      staffLeaves: [
        {
          staffId: "b",
          startDate: addDays(MONDAY, 7),
          endDate: addDays(MONDAY, 13),
          status: "approved",
        },
      ],
    });
    const list = holds("a", 0, 1, 2, 7, 8, 9);
    const out = levelHours(list, ctx);
    expect(
      out.some((x) => x.staffId === "b" && x.date >= addDays(MONDAY, 7)),
    ).toBe(false);
    // her share is two shifts (24 h), not the three a full target would give
    expect(countFor(out, "b")).toBe(2);
    expect(countFor(out, "a")).toBe(4);
  });

  it("a roster larger than the work: three 0.9 FTE RNs, work for two, end within one shift and none above target", () => {
    const ctx = buildCtx([nurse("a"), nurse("b"), nurse("c")]);
    const list = [
      ...holds("a", 0, 1, 2, 7, 8, 9),
      ...holds("b", 3, 4, 5, 10, 11, 12),
    ];
    const out = levelHours(list, ctx);
    const counts = ["a", "b", "c"].map((id) => countFor(out, id));
    expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1);
    for (const n of counts) expect(n).toBeLessThanOrEqual(6);
    expect(out).toHaveLength(list.length);
    expect(peopleByShift(out)).toEqual(peopleByShift(list));
  });

  it("stops at maxMoves", () => {
    const ctx = buildCtx([nurse("a"), nurse("b")]);
    const list = holds("a", 0, 1, 2, 7, 8, 9);
    const out = levelHours(list, ctx, { maxMoves: 1 });
    expect(countFor(out, "b")).toBe(1);
  });

  it("makes no overtime for the receiver and never touches agency staff", () => {
    const ag = nurse("ag", { employmentType: "agency", fte: 0 });
    const ctx = buildCtx([nurse("a"), nurse("b"), ag]);
    const list = [...holds("a", 0, 1, 2, 7, 8, 9), ...holds("ag", 3, 4)];
    const out = levelHours(list, ctx);
    expect(countFor(out, "ag")).toBe(2);
    const hoursPerWeek = new Map<string, number>();
    for (const x of out) {
      const wk = x.date < addDays(MONDAY, 7) ? 1 : 2;
      const key = `${x.staffId}:${wk}`;
      hoursPerWeek.set(key, (hoursPerWeek.get(key) ?? 0) + x.durationHours);
    }
    for (const h of hoursPerWeek.values()) expect(h).toBeLessThanOrEqual(40);
  });

  it("counts its passesHardRules calls (frequency)", () => {
    const ctx = buildCtx([nurse("a"), nurse("b"), nurse("c")]);
    const list = [
      ...holds("a", 0, 1, 2, 7, 8, 9),
      ...holds("b", 3, 4, 5, 10, 11, 12),
    ];
    const spy = vi.mocked(eligibility.passesHardRules);
    spy.mockClear();
    const out = levelHours(list, ctx);
    // Four moves (c ends with 4 shifts), one hard-rule check each: the cheap
    // checks before it leave nothing to waste a check on.
    expect(countFor(out, "c")).toBe(4);
    expect(spy.mock.calls.length).toBe(4);
  });
});

describe("levelling is scoped to the unit's own active staff", () => {
  it("an active other-unit RN at 0 hours gets nothing, and the home shares are what they are without her", () => {
    const home = [nurse("a"), nurse("b")];
    const elsewhere = nurse("o", { homeUnit: "ICU" });
    const inactive = nurse("z", { isActive: false });
    const list = holds("a", 0, 1, 2, 7, 8, 9);

    const without = buildCtx(home);
    const withThem = buildCtx([...home, elsewhere, inactive]);
    const sharesWithout = buildShares(
      list,
      without,
      choiceInputs(without).targets,
    );
    const sharesWith = buildShares(
      list,
      withThem,
      choiceInputs(withThem).targets,
    );
    expect(sharesWith.get("a")).toBe(sharesWithout.get("a"));
    expect(sharesWith.get("b")).toBe(sharesWithout.get("b"));
    expect(sharesWith.get("o")).toBe(0);
    expect(sharesWith.get("z")).toBe(0);

    const out = levelHours(list, withThem);
    expect(countFor(out, "o")).toBe(0);
    expect(countFor(out, "z")).toBe(0);
    expect(countFor(out, "a")).toBe(3);
    expect(countFor(out, "b")).toBe(3);
  });

  it("an other-unit RN holding 3 shifts here hands them to a home RN who is 3 shifts under her share", () => {
    const ctx = buildCtx([nurse("b"), nurse("o", { homeUnit: "ICU" })]);
    const list = holds("o", 1, 2, 3);
    const out = levelHours(list, ctx);
    expect(countFor(out, "o")).toBe(0);
    expect(countFor(out, "b")).toBe(3);
  });
});

describe("canMoveShift never makes supervision worse", () => {
  const icuShift = makeShift({
    id: "icu-1",
    date: addDays(MONDAY, 2),
    unit: "ICU",
    requiredStaffCount: 2,
  });
  const onIcu = (staffId: string) =>
    draft(staffId, icuShift.date, { shiftId: "icu-1", unit: "ICU" });
  const icuNurse = (id: string, level: number) =>
    nurse(id, { homeUnit: "ICU", icuCompetencyLevel: level });
  const icuCtx = (staff: StaffInfo[]) =>
    buildCtx(staff, [icuShift], { scheduleUnit: "ICU" });

  it("refuses when the giver is the shift's only Level 4+ RN and the receiver is Level 3", () => {
    const giver = icuNurse("g", 4);
    const mate = icuNurse("m", 3);
    const receiver = icuNurse("r", 3);
    const ctx = icuCtx([giver, mate, receiver]);
    const list = [onIcu("g"), onIcu("m")];
    expect(
      canMoveShift(
        list[0],
        receiver,
        buildStateFrom(list),
        ctx,
        choiceInputs(ctx),
      ),
    ).toBe(false);
    // ... but a Level 4 receiver keeps the supervisor
    const l4 = icuNurse("r4", 4);
    const ctx4 = icuCtx([giver, mate, l4]);
    expect(
      canMoveShift(list[0], l4, buildStateFrom(list), ctx4, choiceInputs(ctx4)),
    ).toBe(true);
  });

  it("is not refused for supervision when the shift already had no one who can supervise", () => {
    const giver = icuNurse("g", 3);
    const mate = icuNurse("m", 3);
    const receiver = icuNurse("r", 3);
    const ctx = icuCtx([giver, mate, receiver]);
    const list = [onIcu("g"), onIcu("m")];
    expect(
      canMoveShift(
        list[0],
        receiver,
        buildStateFrom(list),
        ctx,
        choiceInputs(ctx),
      ),
    ).toBe(true);
  });
});

describe("levelHours and weekends", () => {
  it("a giver holding more weekend shifts than the receiver gives a weekend shift first", () => {
    const ctx = buildCtx([nurse("a"), nurse("b")]);
    // weekend days: offsets 5, 6, 12, 13
    const list = holds("a", 0, 1, 5, 6, 7, 8, 12, 13);
    const out = levelHours(list, ctx, { maxMoves: 1 });
    const moved = out.filter((x) => x.staffId === "b");
    expect(moved).toHaveLength(1);
    expect(isWeekend(moved[0].date)).toBe(true);
  });

  it("otherwise a weekday shift goes first", () => {
    const ctx = buildCtx([nurse("a"), nurse("b")]);
    // a: 2 weekend shifts; b: 2 weekend shifts on other days
    const list = [...holds("a", 0, 1, 2, 7, 8, 9, 12, 13), ...holds("b", 5, 6)];
    const out = levelHours(list, ctx, { maxMoves: 1 });
    const moved = out.filter(
      (x) =>
        x.staffId === "b" && x.date !== list[8].date && x.date !== list[9].date,
    );
    expect(moved).toHaveLength(1);
    expect(isWeekend(moved[0].date)).toBe(false);
  });
});

describe("levelHours and the prior-period seed", () => {
  it("never moves or returns a prior-period assignment", () => {
    const base = buildCtx([nurse("a"), nurse("b")]);
    const prior: AssignmentDraft = {
      ...draft("a", addDays(MONDAY, -2)),
      shiftId: "prior:a:x:0",
    };
    const ctx = { ...base, priorAssignments: [prior] };
    const list = holds("a", 0, 1, 2, 7, 8, 9);
    const out = levelHours(list, ctx);
    expect(out.some((x) => x.shiftId.startsWith("prior:"))).toBe(false);
    expect(out).toHaveLength(list.length);
    expect(countFor(out, "b")).toBe(3);
  });
});

describe("levelHours and outside assignments", () => {
  /** A row seeded from another unit's schedule, inside the period. */
  const outside = (staffId: string, offset: number): AssignmentDraft =>
    draft(staffId, addDays(MONDAY, offset), {
      shiftId: `outside:${staffId}:${offset}`,
      unit: "ICU",
      outside: true,
      outsideWindow: "inside",
    });

  it("never moves or returns an outside row, and the list keeps its length", () => {
    const base = buildCtx([nurse("a"), nurse("b")]);
    const ctx = { ...base, priorAssignments: [outside("a", 4)] };
    const list = holds("a", 0, 1, 2, 7, 8, 9);
    const out = levelHours(list, ctx);
    expect(out.some((x) => x.outside)).toBe(false);
    expect(out.some((x) => x.shiftId.startsWith("outside:"))).toBe(false);
    expect(out).toHaveLength(list.length);
  });

  it("never gives a shift to a nurse whose reduced target is met by her hours in other units", () => {
    // b's 0.9 FTE target over two weeks is 72 h; 6 outside shifts take all of it.
    const rows = [0, 2, 4, 6, 8, 10].map((o) => outside("b", o));
    const ctx = {
      ...buildCtx([nurse("a"), nurse("b")]),
      priorAssignments: rows,
    };
    expect(buildTargets(ctx).get("b")).toBe(0);
    const list = holds("a", 0, 1, 2, 7, 8, 9);
    const out = levelHours(list, ctx);
    expect(countFor(out, "b")).toBe(0);
    expect(countFor(out, "a")).toBe(6);
  });

  it("levels against reduced targets: the nurse with hours elsewhere is given less here", () => {
    // Both nurses 72 h; b holds 3 outside shifts (36 h), so her target here is 36.
    const rows = [1, 3, 5].map((o) => outside("b", o));
    const ctx = {
      ...buildCtx([nurse("a"), nurse("b"), nurse("c")]),
      priorAssignments: rows,
    };
    const targets = buildTargets(ctx);
    expect(targets.get("a")).toBe(72);
    expect(targets.get("b")).toBe(36);
    const list = holds("a", 0, 1, 2, 7, 8, 9);
    const out = levelHours(list, ctx);
    expect(countFor(out, "b")).toBeLessThanOrEqual(3);
    // b's own hours stay within her reduced target.
    expect(countFor(out, "b") * 12).toBeLessThanOrEqual(36);
  });
});

describe("generateSchedule", () => {
  /** Runs the pipeline with levelling dropping one whole shift; what levelling saw and the result. */
  async function runDroppingAShift(finalFill: boolean) {
    const { buildContext } = await import("@/lib/engine/rule-engine");
    const { generateSchedule } = await import("@/lib/engine/scheduler");
    const levelling = await import("@/lib/engine/scheduler/levelling");
    const repair = await import("@/lib/engine/scheduler/repair");
    // Without the final fill (fillOpenGaps), the list levelling returns is
    // the list generateSchedule returns.
    if (!finalFill)
      vi.mocked(repair.fillOpenGaps).mockImplementationOnce((list) => list);

    const staff = [nurse("a"), nurse("b"), nurse("c")];
    const base = buildCtx(staff);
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

    // levelling's output replaces the schedule: here it drops one whole shift
    const dropped = `sh-${addDays(MONDAY, 3)}`;
    let seen: AssignmentDraft[] = [];
    vi.mocked(levelling.levelHours).mockImplementationOnce((list) => {
      seen = list;
      return list.filter((x) => x.shiftId !== dropped);
    });

    const result = generateSchedule(
      "sched-1",
      {
        overtime: 1,
        preference: 1,
        weekendCount: 1,
        consecutiveWeekends: 1,
        holidayFairness: 1,
        skillMix: 1,
        float: 1,
        chargeClustering: 1,
        agency: 1,
        costPolicy: "balanced",
      },
      20,
      undefined,
      1,
    );
    return { seen, result, dropped };
  }

  it("returns the levelled list, and understaffed describes it", async () => {
    const { seen, result, dropped } = await runDroppingAShift(false);
    expect(seen.some((x) => x.shiftId === dropped)).toBe(true);
    expect(result.assignments.some((x) => x.shiftId === dropped)).toBe(false);
    expect(result.assignments).toEqual(
      seen.filter((x) => x.shiftId !== dropped),
    );
    const entry = result.understaffed.find((u) => u.shiftId === dropped);
    expect(entry?.assigned).toBe(0);
  });

  it("the final fill refills a shift a later step emptied while a nurse is free for it, and understaffed describes the result (1.27.0)", async () => {
    const { result, dropped } = await runDroppingAShift(true);
    expect(result.assignments.some((x) => x.shiftId === dropped)).toBe(true);
    expect(
      result.understaffed.find((u) => u.shiftId === dropped)?.assigned ?? 1,
    ).toBeGreaterThan(0);
  });
});

describe("levelHours ties break by name, not by id", () => {
  // Staff ids are random per import. Two rosters with the same names and the
  // same everything else, but opposite id order, must give the same schedule
  // by name.
  function run(idOf: { adams: string; baker: string }) {
    const staff = [
      nurse("giver", { firstName: "Gail", lastName: "Zimmer" }),
      nurse(idOf.adams, { firstName: "Ann", lastName: "Adams" }),
      nurse(idOf.baker, { firstName: "Bea", lastName: "Baker" }),
    ];
    const ctx = buildCtx(staff);
    const list = holds("giver", 0, 1, 2, 3, 7, 8, 9, 10);
    const out = levelHours(list, ctx);
    const nameOf = new Map(staff.map((s) => [s.id, s.lastName]));
    return out.map((a) => `${a.shiftId}:${nameOf.get(a.staffId)}`).sort();
  }

  it("two rosters that differ only in staff ids give the same assignments by name", () => {
    const one = run({ adams: "id-1", baker: "id-2" });
    const two = run({ adams: "id-2", baker: "id-1" });
    expect(two).toEqual(one);
    // and the pass did move something, so the comparison is not empty
    expect(one.some((x) => !x.endsWith(":Zimmer"))).toBe(true);
  });
});
