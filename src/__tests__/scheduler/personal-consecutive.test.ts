/**
 * Days in a row: the nurse's own limit and the hospital's (founder, 2026-12-02).
 *
 * The hospital's limit (5 days) is a hard rule. A nurse's own limit (3 in the
 * sample) is her preference. The generator keeps to her own limit everywhere
 * except one place: repair's last resort for a shift that would otherwise have
 * no charge nurse, or no RN supervisor in the ICU/ER. There her own limit gives
 * way, never the hospital's, and never while anyone else can take the place
 * within every limit.
 */
import { describe, it, expect } from "vitest";
import {
  passesHardRules,
  HOSPITAL_MAX_CONSECUTIVE_DAYS,
} from "@/lib/engine/scheduler/eligibility";
import { SchedulerState } from "@/lib/engine/scheduler/state";
import { repairHardViolations } from "@/lib/engine/scheduler/repair";
import type {
  AssignmentDraft,
  SchedulerContext,
} from "@/lib/engine/scheduler/types";
import type { StaffInfo, ShiftInfo } from "@/lib/engine/rules/types";
import { canBeCharge, canSupervise } from "@/lib/staffing/qualifications";
import {
  makeShift,
  makeStaff,
  makeNeed,
  defaultUnitConfig,
} from "../helpers/context";

const UNIT = "Med-Surg";
// Monday 2026-02-09 to Sunday 2026-02-15
const MON = "2026-02-09";
const TUE = "2026-02-10";
const WED = "2026-02-11";
const THU = "2026-02-12";
const FRI = "2026-02-13";
const SAT = "2026-02-14";

const ownLimit = (maxConsecutiveDays: number) => ({
  preferredShift: "any",
  maxHoursPerWeek: 40,
  maxConsecutiveDays,
  preferredDaysOff: [],
  avoidWeekends: false,
});

function draft(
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

function ctxOf(
  shifts: ShiftInfo[],
  staff: StaffInfo[],
  unit = UNIT,
): SchedulerContext {
  return {
    scheduleId: "sched-1",
    shifts,
    shiftMap: new Map(shifts.map((s) => [s.id, s])),
    staffList: staff,
    staffMap: new Map(staff.map((s) => [s.id, s])),
    prnAvailability: [],
    staffLeaves: [],
    unitConfig: { ...defaultUnitConfig, name: unit },
    scheduleUnit: unit,
    publicHolidays: [],
  };
}

/** A day shift of `unit` on `date` that needs `rn` RNs. */
function dayShift(
  id: string,
  date: string,
  opts: { charge?: boolean; rn?: number; unit?: string } = {},
): ShiftInfo {
  const need = makeNeed(opts.rn ?? 1, 0, 0);
  return makeShift({
    id,
    date,
    unit: opts.unit ?? UNIT,
    requiresChargeNurse: opts.charge ?? false,
    need,
    requiredStaffCount: need.total,
  });
}

const rn = (id: string, extra: Partial<StaffInfo> = {}) =>
  makeStaff({ id, firstName: id, homeUnit: UNIT, ...extra });
const chargeRn = (id: string, limit: number, extra: Partial<StaffInfo> = {}) =>
  rn(id, {
    icuCompetencyLevel: 4,
    isChargeNurseQualified: true,
    preferences: ownLimit(limit),
    ...extra,
  });

describe("passesHardRules: the nurse's own days-in-a-row limit", () => {
  const nurse = rn("n", { preferences: ownLimit(3) });
  const shifts = [MON, TUE, WED, THU, FRI, SAT].map((d, i) =>
    dayShift(`d${i}`, d),
  );
  const ctx = ctxOf(shifts, [nurse]);
  const stateWith = (days: number) => {
    const state = new SchedulerState();
    for (const s of shifts.slice(0, days)) state.addAssignment(draft("n", s));
    return state;
  };

  it("the hospital's limit is 5 days", () => {
    expect(HOSPITAL_MAX_CONSECUTIVE_DAYS).toBe(5);
  });

  it("is kept by default: a fourth day in a row is refused at a limit of 3", () => {
    expect(passesHardRules(nurse, shifts[3], stateWith(3), ctx)).toBe(false);
    // a third day is fine
    expect(passesHardRules(nurse, shifts[2], stateWith(2), ctx)).toBe(true);
  });

  it("gives way when asked: a fourth and a fifth day in a row pass", () => {
    const giveWay = { personalConsecutiveGivesWay: true };
    expect(passesHardRules(nurse, shifts[3], stateWith(3), ctx, giveWay)).toBe(
      true,
    );
    expect(passesHardRules(nurse, shifts[4], stateWith(4), ctx, giveWay)).toBe(
      true,
    );
  });

  it("the hospital's 5 days never give way: a sixth day in a row is refused", () => {
    // A nurse with no hours limit in play: 8-hour shifts, so 60 hours in 7
    // days is not what refuses the sixth day.
    const short = shifts.map((s) => ({
      ...s,
      durationHours: 8,
      endTime: "15:00",
    }));
    const c = ctxOf(short, [nurse]);
    const state = new SchedulerState();
    for (const s of short.slice(0, 5)) state.addAssignment(draft("n", s));
    expect(
      passesHardRules(nurse, short[5], state, c, {
        personalConsecutiveGivesWay: true,
      }),
    ).toBe(false);
  });

  it("no other rule gives way with it: rest between shifts still refuses", () => {
    const night = makeShift({
      id: "night",
      date: WED,
      unit: UNIT,
      shiftType: "night",
      startTime: "19:00",
      endTime: "07:00",
    });
    const c = ctxOf([...shifts, night], [nurse]);
    const state = new SchedulerState();
    state.addAssignment(draft("n", shifts[0]));
    state.addAssignment(draft("n", shifts[1]));
    state.addAssignment(draft("n", night)); // Wed night ends Thu 07:00
    // Thu day starts as the night ends: no rest, whatever her days-in-a-row limit
    expect(
      passesHardRules(nurse, shifts[3], state, c, {
        personalConsecutiveGivesWay: true,
      }),
    ).toBe(false);
  });
});

describe("SchedulerState.consecutiveRunWith", () => {
  const shifts = [MON, TUE, WED, THU, FRI].map((d, i) => dayShift(`d${i}`, d));
  it("counts the run the day would join, on both sides", () => {
    const state = new SchedulerState();
    state.addAssignment(draft("n", shifts[0]));
    state.addAssignment(draft("n", shifts[1]));
    expect(state.consecutiveRunWith("n", WED)).toBe(3);
    expect(state.consecutiveRunWith("n", THU)).toBe(1);
    state.addAssignment(draft("n", shifts[3]));
    state.addAssignment(draft("n", shifts[4]));
    // Wednesday joins Mon-Tue to Thu-Fri
    expect(state.consecutiveRunWith("n", WED)).toBe(5);
    expect(state.consecutiveRunWith("nobody", WED)).toBe(1);
  });
});

describe("repair: last resort for a shift with no charge nurse or supervisor", () => {
  // Mon to Wed: each needs one RN and a charge nurse; `c` holds all three.
  const m1 = dayShift("m1", MON, { charge: true });
  const m2 = dayShift("m2", TUE, { charge: true });
  const m3 = dayShift("m3", WED, { charge: true });
  // Thursday: the shift in question.
  const target = dayShift("target", THU, { charge: true });
  const held = (id: string) => [
    draft(id, m1, true),
    draft(id, m2, true),
    draft(id, m3, true),
  ];
  const chargeOn = (list: AssignmentDraft[], shiftId: string) =>
    list
      .filter((a) => a.shiftId === shiftId && a.isChargeNurse)
      .map((a) => a.staffId);
  const on = (list: AssignmentDraft[], shiftId: string) =>
    list
      .filter((a) => a.shiftId === shiftId)
      .map((a) => a.staffId)
      .sort();

  it("the only charge nurse works a fourth day in a row, and takes the place of the nurse on the full shift", () => {
    const staff = [chargeRn("c", 3), rn("other")];
    const ctx = ctxOf([m1, m2, m3, target], staff);
    const out = repairHardViolations(
      { assignments: [...held("c"), draft("other", target)], understaffed: [] },
      ctx,
    );
    expect(chargeOn(out.assignments, "target")).toEqual(["c"]);
    // The shift needs one RN and had one: the charge nurse replaces her, the
    // shift does not end with one nurse too many.
    expect(on(out.assignments, "target")).toEqual(["c"]);
    expect(out.understaffed).toEqual([]);
  });

  it("she fills an open place when the shift is short, and nobody is taken off", () => {
    const two = dayShift("target", THU, { charge: true, rn: 2 });
    const staff = [chargeRn("c", 3), rn("other")];
    const ctx = ctxOf([m1, m2, m3, two], staff);
    const out = repairHardViolations(
      { assignments: [...held("c"), draft("other", two)], understaffed: [] },
      ctx,
    );
    expect(on(out.assignments, "target")).toEqual(["c", "other"]);
    expect(chargeOn(out.assignments, "target")).toEqual(["c"]);
  });

  it("is not used while another charge nurse can take the shift within every limit (an agency charge nurse comes first)", () => {
    const staff = [
      chargeRn("c", 3),
      rn("other"),
      chargeRn("agency", 5, { employmentType: "agency", fte: 0 }),
    ];
    const ctx = ctxOf([m1, m2, m3, target], staff);
    const out = repairHardViolations(
      { assignments: [...held("c"), draft("other", target)], understaffed: [] },
      ctx,
    );
    expect(chargeOn(out.assignments, "target")).toEqual(["agency"]);
    expect(on(out.assignments, "target")).not.toContain("c");
  });

  it("never goes past the hospital's 5 days: the shift stays without a charge nurse", () => {
    // `c` has worked Sat, Sun, Mon, Tue, Wed: Thursday would be a sixth day.
    const s0 = dayShift("s0", "2026-02-07", { charge: true });
    const s1 = dayShift("s1", "2026-02-08", { charge: true });
    const short = [s0, s1, m1, m2, m3, target].map((s) => ({
      ...s,
      durationHours: 8,
      endTime: "15:00",
    }));
    const staff = [chargeRn("c", 3), rn("other")];
    const ctx = ctxOf(short, staff);
    const out = repairHardViolations(
      {
        assignments: [
          ...short.slice(0, 5).map((s) => draft("c", s, true)),
          draft("other", short[5]),
        ],
        understaffed: [],
      },
      ctx,
    );
    expect(chargeOn(out.assignments, "target")).toEqual([]);
    expect(on(out.assignments, "target")).toEqual(["other"]);
  });

  it("is not used for an ordinary place: a short RN place stays short rather than break her own limit", () => {
    const plain = dayShift("target", THU, { rn: 1 });
    const p1 = dayShift("m1", MON);
    const p2 = dayShift("m2", TUE);
    const p3 = dayShift("m3", WED);
    const staff = [rn("n", { preferences: ownLimit(3) })];
    const ctx = ctxOf([p1, p2, p3, plain], staff);
    const out = repairHardViolations(
      {
        assignments: [draft("n", p1), draft("n", p2), draft("n", p3)],
        understaffed: [],
      },
      ctx,
    );
    expect(on(out.assignments, "target")).toEqual([]);
  });

  it("of two charge nurses past their own limit, the one with the shorter run is taken", () => {
    // `long` (own limit 4) has worked Sun to Wed: Thursday would be her fifth
    // day. `short` (own limit 3) has worked Mon to Wed: her fourth. Every one
    // of their shifts needs its charge nurse, so none can be given up for
    // Thursday. `long` has the fewer hours (4 x 6 h against 3 x 10 h), so the
    // usual pick (the least loaded) would take her; the shorter run decides.
    const hours = (s: ShiftInfo, h: number) => ({ ...s, durationHours: h });
    const S0 = hours(dayShift("s0", "2026-02-08", { charge: true }), 6);
    const L = [m1, m2, m3].map((s) => hours(s, 6));
    const X = [MON, TUE, WED].map((d, i) =>
      hours(dayShift(`x${i}`, d, { charge: true }), 10),
    );
    const T = hours(target, 8);
    const staff = [chargeRn("long", 4), chargeRn("short", 3), rn("other")];
    const ctx = ctxOf([S0, ...L, ...X, T], staff);
    const out = repairHardViolations(
      {
        assignments: [
          draft("long", S0, true),
          ...L.map((s) => draft("long", s, true)),
          ...X.map((s) => draft("short", s, true)),
          draft("other", T),
        ],
        understaffed: [],
      },
      ctx,
    );
    expect(chargeOn(out.assignments, "target")).toEqual(["short"]);
  });

  it("ICU: a supervisor works past her own limit when the shift would have no RN Level 4+", () => {
    const icu = (id: string, date: string, rnNeed = 1) =>
      dayShift(id, date, { unit: "ICU", rn: rnNeed });
    const i1 = icu("i1", MON);
    const i2 = icu("i2", TUE);
    const i3 = icu("i3", WED);
    const t = icu("target", THU, 2);
    const sup = makeStaff({
      id: "sup",
      icuCompetencyLevel: 4,
      preferences: ownLimit(3),
    });
    const l2 = makeStaff({ id: "l2", icuCompetencyLevel: 2 });
    const l3 = makeStaff({ id: "l3", icuCompetencyLevel: 3 });
    const ctx = ctxOf([i1, i2, i3, t], [sup, l2, l3], "ICU");
    const out = repairHardViolations(
      {
        assignments: [
          draft("sup", i1),
          draft("sup", i2),
          draft("sup", i3),
          draft("l2", t),
          draft("l3", t),
        ],
        understaffed: [],
      },
      ctx,
    );
    const people = out.assignments.filter((a) => a.shiftId === "target");
    expect(people.map((a) => a.staffId)).toContain("sup");
    expect(people.some((a) => canSupervise(ctx.staffMap.get(a.staffId)))).toBe(
      true,
    );
    // Two RN places, two people: the supervisor replaced one of them.
    expect(people).toHaveLength(2);
    expect(canBeCharge(sup)).toBe(false);
  });

  // ── Found by the review of this change ─────────────────────────────────────

  it("a nurse within every limit is taken before one past her own limit, also for a nurse the last resort itself has just freed", () => {
    // ICU, Thursday. W (day): needs a charge nurse and 2 RNs, holds l (RN
    // Level 4, not charge-qualified, no limit of her own, who also worked Tue
    // and Wed) and m. X (night):
    // holds only a Level 2, so it has no supervisor. j is the only charge
    // nurse (own limit 3, worked Mon to Wed). k is an RN Level 4 with an own
    // limit of 1 who worked Wednesday. The last resort puts j on W and l
    // leaves it; l is then free for X within every limit (her third day), so
    // k must not be taken past hers, although k's run (2 days) is the shorter.
    const icu = (
      id: string,
      date: string,
      o: { charge?: boolean; rn?: number } = {},
    ) => dayShift(id, date, { unit: "ICU", ...o });
    const i1 = icu("i1", MON, { charge: true });
    const i2 = icu("i2", TUE, { charge: true });
    const i3 = icu("i3", WED, { charge: true });
    const kWed = icu("kWed", WED);
    const lTue = icu("lTue", TUE);
    const lWed = icu("lWed", WED);
    const W = icu("W", THU, { charge: true, rn: 2 });
    const X = {
      ...icu("X", THU),
      shiftType: "night",
      startTime: "19:00",
      endTime: "07:00",
    };
    const s = (id: string, extra: Partial<StaffInfo> = {}) =>
      makeStaff({ id, firstName: id, ...extra });
    const staff = [
      s("j", {
        icuCompetencyLevel: 5,
        isChargeNurseQualified: true,
        preferences: ownLimit(3),
      }),
      s("l", { icuCompetencyLevel: 4 }),
      s("m"),
      s("k", { icuCompetencyLevel: 4, preferences: ownLimit(1) }),
      s("l2", { icuCompetencyLevel: 2 }),
    ];
    const ctx = ctxOf([i1, i2, i3, kWed, lTue, lWed, W, X], staff, "ICU");
    const out = repairHardViolations(
      {
        assignments: [
          draft("j", i1, true),
          draft("j", i2, true),
          draft("j", i3, true),
          draft("k", kWed),
          draft("l", lTue),
          draft("l", lWed),
          draft("l", W),
          draft("m", W),
          draft("l2", X),
        ],
        understaffed: [],
      },
      ctx,
    );
    expect(chargeOn(out.assignments, "W")).toEqual(["j"]);
    // X needs one RN and held the unsupervised Level 2: l takes that place.
    expect(on(out.assignments, "X")).toEqual(["l"]);
    expect(
      out.assignments
        .filter((a) => a.shiftId === "X")
        .some((a) => canSupervise(ctx.staffMap.get(a.staffId))),
    ).toBe(true);
  });

  it("the hospital's limit as the Rules page sets it is the ceiling: at 4, a fifth day is refused and a fourth allowed", () => {
    // 8-hour shifts, so hours are not what decides.
    const eight = (s: ShiftInfo) => ({
      ...s,
      durationHours: 8,
      endTime: "15:00",
    });
    const s0 = eight(dayShift("s0", "2026-02-08", { charge: true }));
    const [M1, M2, M3, T] = [m1, m2, m3, target].map(eight);

    // Own limit 4, worked Sun to Wed: Thursday would be her fifth day.
    const fifth = ctxOf([s0, M1, M2, M3, T], [chargeRn("c", 4), rn("other")]);
    fifth.hospitalMaxConsecutiveDays = 4;
    const refused = repairHardViolations(
      {
        assignments: [
          ...[s0, M1, M2, M3].map((x) => draft("c", x, true)),
          draft("other", T),
        ],
        understaffed: [],
      },
      fifth,
    );
    expect(chargeOn(refused.assignments, "target")).toEqual([]);

    // Own limit 3, worked Mon to Wed: Thursday is her fourth day, within 4.
    const fourth = ctxOf([M1, M2, M3, T], [chargeRn("c", 3), rn("other")]);
    fourth.hospitalMaxConsecutiveDays = 4;
    const allowed = repairHardViolations(
      {
        assignments: [
          ...[M1, M2, M3].map((x) => draft("c", x, true)),
          draft("other", T),
        ],
        understaffed: [],
      },
      fourth,
    );
    expect(chargeOn(allowed.assignments, "target")).toEqual(["c"]);
  });

  it("she takes the place of an RN, not of the CNA: the shift keeps its mix of roles", () => {
    for (const cnaType of ["full_time", "per_diem"]) {
      const need = { ...makeNeed(1, 0, 1), chargeRequired: true };
      const mixed = makeShift({
        id: "target",
        date: THU,
        unit: UNIT,
        requiresChargeNurse: true,
        need,
        requiredStaffCount: need.total,
      });
      const staff = [
        chargeRn("c", 3),
        rn("r"),
        rn("aide", { role: "CNA", employmentType: cnaType }),
      ];
      const ctx: SchedulerContext = {
        ...ctxOf([m1, m2, m3, mixed], staff),
        prnAvailability: [
          { staffId: "aide", availableDates: [THU] },
        ] as SchedulerContext["prnAvailability"],
      };
      const out = repairHardViolations(
        {
          assignments: [...held("c"), draft("r", mixed), draft("aide", mixed)],
          understaffed: [],
        },
        ctx,
      );
      expect(on(out.assignments, "target"), cnaType).toEqual(["aide", "c"]);
    }
  });

  it("a shift with neither a charge nurse nor a supervisor gets a supervisor past her own limit when no charge nurse can come", () => {
    const icu = (
      id: string,
      date: string,
      o: { charge?: boolean; rn?: number } = {},
    ) => dayShift(id, date, { unit: "ICU", ...o });
    const i1 = icu("i1", MON);
    const i2 = icu("i2", TUE);
    const i3 = icu("i3", WED);
    const t = icu("target", THU, { charge: true, rn: 2 });
    const sup = makeStaff({
      id: "sup",
      icuCompetencyLevel: 4,
      preferences: ownLimit(3),
    });
    const l2 = makeStaff({ id: "l2", icuCompetencyLevel: 2 });
    const ctx = ctxOf([i1, i2, i3, t], [sup, l2], "ICU");
    const out = repairHardViolations(
      {
        assignments: [
          draft("sup", i1),
          draft("sup", i2),
          draft("sup", i3),
          draft("l2", t),
        ],
        understaffed: [],
      },
      ctx,
    );
    // No charge-qualified nurse exists; the Level 2 is at least supervised.
    expect(on(out.assignments, "target")).toEqual(["l2", "sup"]);
    expect(chargeOn(out.assignments, "target")).toEqual([]);
  });

  it("a Level 1 with no Level 5 already on the shift does not stop someone leaving: the shift does not end one over", () => {
    const t = dayShift("target", THU, { charge: true, rn: 2 });
    const staff = [
      chargeRn("c", 3),
      rn("orientee", { icuCompetencyLevel: 1 }),
      rn("x"),
    ];
    const ctx = ctxOf([m1, m2, m3, t], staff);
    const out = repairHardViolations(
      {
        assignments: [...held("c"), draft("orientee", t), draft("x", t)],
        understaffed: [],
      },
      ctx,
    );
    expect(chargeOn(out.assignments, "target")).toEqual(["c"]);
    expect(on(out.assignments, "target")).toHaveLength(2);
  });
});
