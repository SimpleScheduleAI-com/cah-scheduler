import { describe, it, expect } from "vitest";
import {
  choiceInputs,
  narrowForCharge,
  narrowForPlace,
  OVERTIME_BEFORE_AGENCY_MAX_HOURS,
  costTier,
  preferByCost,
  preferForPlace,
  shiftPreferenceFits,
  spreadExtraShifts,
} from "@/lib/engine/scheduler/choice";
import { SchedulerState } from "@/lib/engine/scheduler/state";
import type {
  AssignmentDraft,
  SchedulerContext,
} from "@/lib/engine/scheduler/types";
import type { ShiftInfo, StaffInfo } from "@/lib/engine/rules/types";
import { addDays } from "@/lib/date/week";
import { defaultUnitConfig, makeShift, makeStaff } from "../helpers/context";

// 2026-02-02 is a Monday. The period is two whole Monday-to-Sunday weeks, so a
// full-timer's target is 6 twelve-hour shifts and a 0.6 FTE part-timer's is 4.
const MONDAY = "2026-02-02";
const SATURDAY = "2026-02-07";

function prefs(preferredShift: string): StaffInfo["preferences"] {
  return {
    preferredShift,
    maxHoursPerWeek: 40,
    maxConsecutiveDays: 5,
    preferredDaysOff: [],
    avoidWeekends: false,
  };
}

function buildCtx(staff: StaffInfo[]): SchedulerContext {
  const shifts: ShiftInfo[] = [];
  for (let i = 0; i < 14; i++) {
    shifts.push(makeShift({ id: `p-${i}`, date: addDays(MONDAY, i) }));
  }
  return {
    scheduleId: "sched-1",
    shifts,
    shiftMap: new Map(shifts.map((s) => [s.id, s])),
    staffList: staff,
    staffMap: new Map(staff.map((s) => [s.id, s])),
    prnAvailability: [],
    staffLeaves: [],
    unitConfig: defaultUnitConfig,
    scheduleUnit: "ICU",
    publicHolidays: [],
  };
}

function draft(
  staffId: string,
  date: string,
  opts: Partial<AssignmentDraft> = {},
): AssignmentDraft {
  return {
    shiftId: `d-${staffId}-${date}`,
    staffId,
    date,
    shiftType: "day",
    startTime: "07:00",
    endTime: "19:00",
    durationHours: 12,
    unit: "ICU",
    isChargeNurse: false,
    isOvertime: false,
    isFloat: false,
    floatFromUnit: null,
    ...opts,
  };
}

function stateWith(...drafts: AssignmentDraft[]): SchedulerState {
  const state = new SchedulerState();
  for (const d of drafts) state.addAssignment(d);
  return state;
}

const ids = (list: StaffInfo[]) => list.map((s) => s.id);

describe("shiftPreferenceFits", () => {
  it("is true for no preference, any, or the same type; false for the other", () => {
    const shift = makeShift({ shiftType: "night" });
    expect(shiftPreferenceFits(makeStaff({ preferences: null }), shift)).toBe(
      true,
    );
    expect(
      shiftPreferenceFits(makeStaff({ preferences: prefs("any") }), shift),
    ).toBe(true);
    expect(
      shiftPreferenceFits(makeStaff({ preferences: prefs("night") }), shift),
    ).toBe(true);
    expect(
      shiftPreferenceFits(makeStaff({ preferences: prefs("day") }), shift),
    ).toBe(false);
  });
});

describe("preferByCost", () => {
  // Thursday of week 1. "busy" works Monday to Wednesday (36 h): Thursday is
  // one extra shift (48 h). "heavy" works Monday, Tuesday, Wednesday and
  // Friday (48 h): Thursday would be 60 h. "fresh" works nothing.
  const thursday = addDays(MONDAY, 3);
  const shift = makeShift({ id: "target", date: thursday });
  const saturdayShift = makeShift({ id: "sat", date: SATURDAY });
  const busy = makeStaff({ id: "busy" });
  const heavy = makeStaff({ id: "heavy" });
  const fresh = makeStaff({ id: "fresh" });
  const agency = makeStaff({ id: "agency", employmentType: "agency" });
  const exempt = makeStaff({ id: "exempt", weekendExempt: true });
  const state = () =>
    stateWith(
      draft("busy", MONDAY),
      draft("busy", addDays(MONDAY, 1)),
      draft("busy", addDays(MONDAY, 2)),
      draft("heavy", MONDAY),
      draft("heavy", addDays(MONDAY, 1)),
      draft("heavy", addDays(MONDAY, 2)),
      draft("heavy", addDays(MONDAY, 4)),
    );

  it("the limit is one extra 12-hour shift: 48 hours", () => {
    expect(OVERTIME_BEFORE_AGENCY_MAX_HOURS).toBe(48);
  });

  it("ranks staff with no overtime, staff up to 48 hours, agency, a weekend-exempt nurse on a weekend, then the rest", () => {
    const st = state();
    expect(costTier(fresh, shift, st)).toBe(0);
    expect(costTier(busy, shift, st)).toBe(1);
    expect(costTier(agency, shift, st)).toBe(2);
    expect(costTier(exempt, saturdayShift, st)).toBe(3);
    expect(costTier(heavy, shift, st)).toBe(4);
    // A weekend-exempt nurse on a weekday is ordinary staff.
    expect(costTier(exempt, shift, st)).toBe(0);
  });

  it("an agency nurse in overtime herself is in the last group", () => {
    const st = stateWith(
      draft("agency", MONDAY),
      draft("agency", addDays(MONDAY, 1)),
      draft("agency", addDays(MONDAY, 2)),
    );
    expect(costTier(agency, shift, st)).toBe(4);
  });

  it("keeps the staff with no overtime when there are any", () => {
    expect(ids(preferByCost([busy, agency, fresh], shift, state()))).toEqual([
      "fresh",
    ]);
  });

  it("puts a staff nurse working one extra shift before agency", () => {
    expect(ids(preferByCost([agency, busy], shift, state()))).toEqual(["busy"]);
  });

  it("puts agency before a staff nurse who would pass 48 hours", () => {
    expect(ids(preferByCost([heavy, agency], shift, state()))).toEqual([
      "agency",
    ]);
  });

  it("puts agency before a weekend-exempt nurse on a weekend, and her before heavy overtime", () => {
    const st = state();
    expect(ids(preferByCost([exempt, agency], saturdayShift, st))).toEqual([
      "agency",
    ]);
    // heavy's Saturday would be her fifth shift that week (60 h).
    expect(ids(preferByCost([heavy, exempt], saturdayShift, st))).toEqual([
      "exempt",
    ]);
  });

  it("fairness: agency comes before a staff nurse working an extra shift", () => {
    const st = state();
    expect(costTier(fresh, shift, st, "fairness")).toBe(0);
    expect(costTier(agency, shift, st, "fairness")).toBe(1);
    expect(costTier(busy, shift, st, "fairness")).toBe(2);
    expect(costTier(exempt, saturdayShift, st, "fairness")).toBe(3);
    expect(costTier(heavy, shift, st, "fairness")).toBe(4);
    expect(ids(preferByCost([busy, agency], shift, st, "fairness"))).toEqual([
      "agency",
    ]);
  });

  it("balanced is the default and is unchanged", () => {
    const st = state();
    expect(costTier(busy, shift, st)).toBe(
      costTier(busy, shift, st, "balanced"),
    );
    expect(ids(preferByCost([agency, busy], shift, st))).toEqual(["busy"]);
  });

  it("cost keeps the balanced tiers for now", () => {
    const st = state();
    for (const s of [fresh, busy, agency, heavy]) {
      expect(costTier(s, shift, st, "cost")).toBe(
        costTier(s, shift, st, "balanced"),
      );
    }
  });

  it("an 8-hour shift: 40 h before it is one extra shift (tier 1 balanced, tier 2 fairness); 32 h before it is no overtime", () => {
    const eight = makeShift({ id: "eight", date: thursday, durationHours: 8 });
    const at40 = makeStaff({ id: "at40" });
    const at32 = makeStaff({ id: "at32" });
    const worked = (id: string, offsets: number[]) =>
      offsets.map((i) => draft(id, addDays(MONDAY, i), { durationHours: 8 }));
    const st = stateWith(
      ...worked("at40", [0, 1, 2, 4, 5]),
      ...worked("at32", [0, 1, 2, 4]),
    );
    expect(costTier(at40, eight, st, "balanced")).toBe(1);
    expect(costTier(at40, eight, st, "fairness")).toBe(2);
    expect(costTier(at32, eight, st, "balanced")).toBe(0);
    expect(costTier(at32, eight, st, "fairness")).toBe(0);
  });

  it("keeps everyone in the lowest group present, in input order (coverage wins)", () => {
    const other = makeStaff({ id: "other" });
    const st = state();
    for (const d of [MONDAY, addDays(MONDAY, 1), addDays(MONDAY, 2)]) {
      st.addAssignment(draft("other", d, { shiftId: `o-${d}` }));
    }
    expect(ids(preferByCost([busy, other], shift, st))).toEqual([
      "busy",
      "other",
    ]);
    expect(ids(preferByCost([], shift, st))).toEqual([]);
  });
});

describe("preferForPlace", () => {
  // Thursday of week 1; "busy" works Monday to Wednesday (36 h). The place is a
  // CNA place: an RN is one license step above it (rank 1), a CNA exact (0).
  const thursday = addDays(MONDAY, 3);
  const shift = makeShift({ id: "target", date: thursday });
  const rankOf = (s: StaffInfo) => (s.role === "RN" ? 1 : 0);
  const busyRN = makeStaff({ id: "busyRN" });
  const freshRN = makeStaff({ id: "freshRN" });
  const busyCNA = makeStaff({ id: "busyCNA", role: "CNA" });
  const agencyCNA = makeStaff({
    id: "agencyCNA",
    role: "CNA",
    employmentType: "agency",
  });
  const state = () =>
    stateWith(
      ...["busyRN", "busyCNA"].flatMap((id) => [
        draft(id, MONDAY),
        draft(id, addDays(MONDAY, 1)),
        draft(id, addDays(MONDAY, 2)),
      ]),
    );

  it("a staff RN with no overtime comes before an agency CNA", () => {
    expect(
      ids(preferForPlace([agencyCNA, freshRN], shift, state(), rankOf)),
    ).toEqual(["freshRN"]);
  });

  it("an agency CNA comes before a staff RN working an extra shift in a CNA place", () => {
    expect(
      ids(preferForPlace([busyRN, agencyCNA], shift, state(), rankOf)),
    ).toEqual(["agencyCNA"]);
  });

  it("a staff CNA working an extra shift comes before an agency CNA", () => {
    expect(
      ids(preferForPlace([agencyCNA, busyCNA], shift, state(), rankOf)),
    ).toEqual(["busyCNA"]);
  });

  it("inside one cost group the exact role comes first", () => {
    const freshCNA = makeStaff({ id: "freshCNA", role: "CNA" });
    expect(
      ids(preferForPlace([freshRN, freshCNA], shift, state(), rankOf)),
    ).toEqual(["freshCNA"]);
  });
});

describe("spreadExtraShifts", () => {
  // Thursday of week 1. Everyone below works Monday to Wednesday (36 h), so the
  // Thursday shift would be an extra shift (48 h) for them. "fresh" works
  // nothing. "tired" also worked four shifts (48 h) the week before.
  const thursday = addDays(MONDAY, 3);
  const thursdayShift = makeShift({ id: "target", date: thursday });
  const lastMonday = addDays(MONDAY, -7);
  const pt = makeStaff({ id: "pt", employmentType: "part_time", fte: 0.6 });
  const ft = makeStaff({ id: "ft", employmentType: "full_time", fte: 0.9 });
  const tired = makeStaff({ id: "tired" });
  const rested = makeStaff({ id: "rested" });
  const fresh = makeStaff({ id: "fresh" });
  const thisWeek = (id: string) => [
    draft(id, MONDAY),
    draft(id, addDays(MONDAY, 1)),
    draft(id, addDays(MONDAY, 2)),
  ];
  const st = stateWith(...thisWeek("pt"), ...thisWeek("ft"));
  const st2 = stateWith(
    ...thisWeek("tired"),
    ...thisWeek("rested"),
    ...[0, 1, 2, 3].map((i) => draft("tired", addDays(lastMonday, i))),
  );

  // Both at 36 h this week. pt is 0.6 FTE (contract 24 h), ft is 0.9 FTE (36 h).
  it("prefers the nurse closest to her own contract", () => {
    expect(ids(spreadExtraShifts([pt, ft], thursdayShift, st))).toEqual(["ft"]);
  });
  it("prefers the nurse with fewer weeks over 40 hours so far", () => {
    // "tired" worked 48 h last week; "rested" did not; both at 36 h this week.
    expect(ids(spreadExtraShifts([tired, rested], thursdayShift, st2))).toEqual(
      ["rested"],
    );
  });
  it("leaves the list alone when someone has no overtime, and for a single candidate", () => {
    expect(ids(spreadExtraShifts([pt, fresh], thursdayShift, st))).toEqual([
      "pt",
      "fresh",
    ]);
    expect(ids(spreadExtraShifts([pt], thursdayShift, st))).toEqual(["pt"]);
  });
  it("leaves the list alone when an agency nurse is among the candidates", () => {
    const agency = makeStaff({ id: "agency", employmentType: "agency" });
    expect(ids(spreadExtraShifts([pt, agency], thursdayShift, st))).toEqual([
      "pt",
      "agency",
    ]);
  });
  it("counts the shift's own week when she is already over 40 hours in it", () => {
    // "over" has 48 h this week already; "rested" has 36 h. Both pass 40 with
    // Thursday, and "over" has one week over 40 against none.
    const over = makeStaff({ id: "over" });
    const state = stateWith(
      ...thisWeek("over"),
      draft("over", addDays(MONDAY, 4)),
      ...thisWeek("rested"),
    );
    expect(
      ids(spreadExtraShifts([over, rested], thursdayShift, state)),
    ).toEqual(["rested"]);
  });
  it("keeps every nurse tied on both measures, in input order", () => {
    expect(
      ids(
        spreadExtraShifts(
          [ft, ft, ft].map((s, i) => ({ ...s, id: `ft${i}` })),
          thursdayShift,
          stateWith(...thisWeek("ft0"), ...thisWeek("ft1"), ...thisWeek("ft2")),
        ),
      ),
    ).toEqual(["ft0", "ft1", "ft2"]);
  });
});

describe("narrowForPlace", () => {
  const tuesday = addDays(MONDAY, 1);
  const thursday = addDays(MONDAY, 3);
  const shift = makeShift({ id: "target", date: thursday });

  it("gives the extra shift to the 0.9 FTE nurse over the 0.6 FTE one at 36 hours each", () => {
    const pt = makeStaff({ id: "pt", employmentType: "part_time", fte: 0.6 });
    const ft = makeStaff({ id: "ft", fte: 0.9 });
    const ctx = buildCtx([pt, ft]);
    const state = stateWith(
      ...["pt", "ft"].flatMap((id) => [
        draft(id, MONDAY),
        draft(id, tuesday),
        draft(id, addDays(MONDAY, 2)),
      ]),
    );
    const out = narrowForPlace([pt, ft], shift, state, ctx, choiceInputs(ctx));
    expect(ids(out)).toEqual(["ft"]);
  });

  it("keeps a regular RN within contract over a per-diem RN", () => {
    const regular = makeStaff({ id: "regular" });
    const perDiem = makeStaff({ id: "perdiem", employmentType: "per_diem" });
    const ctx = buildCtx([regular, perDiem]);
    const out = narrowForPlace(
      [perDiem, regular],
      shift,
      stateWith(),
      ctx,
      choiceInputs(ctx),
    );
    expect(ids(out)).toEqual(["regular"]);
  });

  it("keeps a home RN within contract over an other-unit regular RN with 0 hours", () => {
    const home = makeStaff({ id: "home" });
    const elsewhere = makeStaff({ id: "elsewhere", homeUnit: "Med-Surg" });
    const ctx = buildCtx([home, elsewhere]);
    const out = narrowForPlace(
      [elsewhere, home],
      shift,
      stateWith(),
      ctx,
      choiceInputs(ctx),
    );
    expect(ids(out)).toEqual(["home"]);
    // Coverage wins: when only the other-unit nurse can work, she is kept.
    expect(
      ids(
        narrowForPlace(
          [elsewhere, makeStaff({ id: "second", homeUnit: "Med-Surg" })],
          shift,
          stateWith(),
          ctx,
          choiceInputs(ctx),
        ),
      ),
    ).toEqual(["elsewhere", "second"]);
  });

  it("keeps a full-timer over a part-timer already at her weekly contract", () => {
    // 0.6 FTE = 24 h a week: two 12 h shifts are within contract, a third is not.
    const part = makeStaff({
      id: "part",
      employmentType: "part_time",
      fte: 0.6,
    });
    const full = makeStaff({ id: "full" });
    const ctx = buildCtx([part, full]);
    const atContract = stateWith(draft("part", MONDAY), draft("part", tuesday));
    const out = narrowForPlace(
      [part, full],
      shift,
      atContract,
      ctx,
      choiceInputs(ctx),
    );
    expect(ids(out)).toEqual(["full"]);
  });

  it("lets a 0.6 FTE part-timer take her second 12 h shift in the week", () => {
    const part = makeStaff({
      id: "part",
      employmentType: "part_time",
      fte: 0.6,
    });
    const full = makeStaff({ id: "full" });
    const ctx = buildCtx([part, full]);
    const oneShift = stateWith(draft("part", MONDAY));
    const out = narrowForPlace(
      [part, full],
      shift,
      oneShift,
      ctx,
      choiceInputs(ctx),
    );
    expect(ids(out).sort()).toEqual(["full", "part"]);
  });

  it("keeps every candidate when all are over contract (never empty)", () => {
    const a = makeStaff({ id: "a", employmentType: "per_diem" });
    const b = makeStaff({
      id: "b",
      employmentType: "part_time",
      fte: 0.6,
    });
    const ctx = buildCtx([a, b]);
    const state = stateWith(draft("b", MONDAY), draft("b", tuesday));
    const out = narrowForPlace([a, b], shift, state, ctx, choiceInputs(ctx));
    expect(ids(out)).toEqual(["a", "b"]);
  });

  it("prefers a night-preferring RN for a night shift among those within contract", () => {
    const night = makeStaff({ id: "night", preferences: prefs("night") });
    const day = makeStaff({ id: "day", preferences: prefs("day") });
    const ctx = buildCtx([night, day]);
    const nightShift = makeShift({
      id: "n",
      date: thursday,
      shiftType: "night",
      startTime: "19:00",
      endTime: "07:00",
    });
    const out = narrowForPlace(
      [day, night],
      nightShift,
      stateWith(),
      ctx,
      choiceInputs(ctx),
    );
    expect(ids(out)).toEqual(["night"]);
  });

  it("puts contract before preference: a within-contract day-preferring RN beats an over-contract night-preferring one", () => {
    const dayWithin = makeStaff({ id: "day", preferences: prefs("day") });
    const nightPerDiem = makeStaff({
      id: "night",
      employmentType: "per_diem",
      preferences: prefs("night"),
    });
    const ctx = buildCtx([dayWithin, nightPerDiem]);
    const nightShift = makeShift({
      id: "n",
      date: thursday,
      shiftType: "night",
      startTime: "19:00",
      endTime: "07:00",
    });
    const out = narrowForPlace(
      [nightPerDiem, dayWithin],
      nightShift,
      stateWith(),
      ctx,
      choiceInputs(ctx),
    );
    expect(ids(out)).toEqual(["day"]);
  });

  it("separates weekend-exempt staff before spreading extra shifts: past 48 hours on a Saturday, the non-exempt nurse is chosen", () => {
    // Both work Monday to Thursday (48 h), so Saturday is a fifth shift for
    // each. "tired" also worked 48 h the week before: two weeks over 40
    // against one for "exempt". The spread alone would keep "exempt"; the
    // weekend-exempt step decides first.
    const tired = makeStaff({ id: "tired" });
    const exempt = makeStaff({ id: "exempt", weekendExempt: true });
    const ctx = buildCtx([tired, exempt]);
    const lastMonday = addDays(MONDAY, -7);
    const state = stateWith(
      ...["tired", "exempt"].flatMap((id) =>
        [0, 1, 2, 3].map((i) => draft(id, addDays(MONDAY, i))),
      ),
      ...[0, 1, 2, 3].map((i) => draft("tired", addDays(lastMonday, i))),
    );
    const saturdayShift = makeShift({ id: "sat", date: SATURDAY });
    const out = narrowForPlace(
      [exempt, tired],
      saturdayShift,
      state,
      ctx,
      choiceInputs(ctx),
    );
    expect(ids(out)).toEqual(["tired"]);
  });

  describe("charge hold-back", () => {
    const chargeOnShift = draft("lead", thursday, {
      shiftId: "target",
      isChargeNurse: true,
    });
    const lead = makeStaff({
      id: "lead",
      isChargeNurseQualified: true,
      icuCompetencyLevel: 5,
    });

    it("keeps a non-charge within-contract RN over a charge-qualified one when a charge nurse is already on the shift", () => {
      const plain = makeStaff({ id: "plain" });
      const chargeQ = makeStaff({
        id: "chargeq",
        isChargeNurseQualified: true,
        icuCompetencyLevel: 4,
      });
      const ctx = buildCtx([lead, plain, chargeQ]);
      const out = narrowForPlace(
        [chargeQ, plain],
        shift,
        stateWith(chargeOnShift),
        ctx,
        choiceInputs(ctx),
      );
      expect(ids(out)).toEqual(["plain"]);
    });

    it("keeps a within-contract charge-qualified RN over a non-charge per-diem RN", () => {
      const perDiem = makeStaff({ id: "perdiem", employmentType: "per_diem" });
      const chargeQ = makeStaff({
        id: "chargeq",
        isChargeNurseQualified: true,
        icuCompetencyLevel: 4,
      });
      const ctx = buildCtx([lead, perDiem, chargeQ]);
      const out = narrowForPlace(
        [perDiem, chargeQ],
        shift,
        stateWith(chargeOnShift),
        ctx,
        choiceInputs(ctx),
      );
      expect(ids(out)).toEqual(["chargeq"]);
    });

    it("does not hold anyone back when no charge-qualified nurse is on the shift", () => {
      const plain = makeStaff({ id: "plain" });
      const chargeQ = makeStaff({
        id: "chargeq",
        isChargeNurseQualified: true,
        icuCompetencyLevel: 4,
      });
      const ctx = buildCtx([plain, chargeQ]);
      const out = narrowForPlace(
        [chargeQ, plain],
        shift,
        stateWith(),
        ctx,
        choiceInputs(ctx),
      );
      expect(ids(out)).toEqual(["chargeq", "plain"]);
    });
  });

  describe("weekend-exempt", () => {
    const saturday = makeShift({ id: "sat", date: SATURDAY });

    it("keeps a non-exempt per-diem RN over an exempt within-contract RN on a Saturday", () => {
      const exempt = makeStaff({ id: "exempt", weekendExempt: true });
      const perDiem = makeStaff({
        id: "perdiem",
        employmentType: "per_diem",
      });
      const ctx = buildCtx([exempt, perDiem]);
      const out = narrowForPlace(
        [exempt, perDiem],
        saturday,
        stateWith(),
        ctx,
        choiceInputs(ctx),
      );
      expect(ids(out)).toEqual(["perdiem"]);
    });

    it("keeps the exempt candidates when only exempt ones can work", () => {
      const e1 = makeStaff({
        id: "e1",
        weekendExempt: true,
        employmentType: "per_diem",
      });
      const e2 = makeStaff({
        id: "e2",
        weekendExempt: true,
        employmentType: "per_diem",
      });
      const ctx = buildCtx([e1, e2]);
      const out = narrowForPlace(
        [e1, e2],
        saturday,
        stateWith(),
        ctx,
        choiceInputs(ctx),
      );
      expect(ids(out)).toEqual(["e1", "e2"]);
    });

    it("does not apply on a weekday", () => {
      const exempt = makeStaff({ id: "exempt", weekendExempt: true });
      const perDiem = makeStaff({
        id: "perdiem",
        employmentType: "per_diem",
      });
      const ctx = buildCtx([exempt, perDiem]);
      const out = narrowForPlace(
        [exempt, perDiem],
        shift,
        stateWith(),
        ctx,
        choiceInputs(ctx),
      );
      expect(ids(out)).toEqual(["exempt"]);
    });
  });
});

describe("narrowForCharge", () => {
  const thursday = addDays(MONDAY, 3);
  const nightShift = makeShift({
    id: "n",
    date: thursday,
    shiftType: "night",
    startTime: "19:00",
    endTime: "07:00",
    requiresChargeNurse: true,
  });
  const chargeStaff = (id: string, level: number, pref: string) =>
    makeStaff({
      id,
      isChargeNurseQualified: true,
      icuCompetencyLevel: level,
      preferences: prefs(pref),
    });

  it("does not spread extra shifts: the same list whatever the overtime weeks", () => {
    // Both would be on an extra shift (36 h so far); "tired" also worked 48 h
    // last week. The charge place ignores that (see narrowForCharge).
    const tired = chargeStaff("tired", 5, "any");
    const rested = chargeStaff("rested", 5, "any");
    const ctx = buildCtx([tired, rested]);
    const week = (id: string) =>
      [0, 1, 2].map((i) => draft(id, addDays(MONDAY, i)));
    const lastMonday = addDays(MONDAY, -7);
    const withHistory = stateWith(
      ...week("tired"),
      ...week("rested"),
      ...[0, 1, 2, 3].map((i) => draft("tired", addDays(lastMonday, i))),
    );
    const withoutHistory = stateWith(...week("tired"), ...week("rested"));
    const run = (st: SchedulerState) =>
      ids(
        narrowForCharge(
          [tired, rested],
          nightShift,
          st,
          ctx,
          choiceInputs(ctx),
        ),
      );
    expect(run(withHistory)).toEqual(run(withoutHistory));
    expect(run(withHistory)).toEqual(["tired", "rested"]);
  });

  it("chooses a night-preferring Level 4 over a day-preferring Level 5 for a night", () => {
    const l4 = chargeStaff("l4night", 4, "night");
    const l5 = chargeStaff("l5day", 5, "day");
    const ctx = buildCtx([l4, l5]);
    const out = narrowForCharge(
      [l5, l4],
      nightShift,
      stateWith(),
      ctx,
      choiceInputs(ctx),
    );
    expect(ids(out)).toEqual(["l4night"]);
  });

  it("chooses Level 5 when both prefer nights", () => {
    const l4 = chargeStaff("l4night", 4, "night");
    const l5 = chargeStaff("l5night", 5, "night");
    const ctx = buildCtx([l4, l5]);
    const out = narrowForCharge(
      [l4, l5],
      nightShift,
      stateWith(),
      ctx,
      choiceInputs(ctx),
    );
    expect(ids(out)).toEqual(["l5night"]);
  });

  it("chooses a nurse within contract over one who is not, whatever their levels", () => {
    const l5PerDiem = makeStaff({
      id: "l5pd",
      employmentType: "per_diem",
      isChargeNurseQualified: true,
      icuCompetencyLevel: 5,
    });
    const l4Regular = makeStaff({
      id: "l4reg",
      isChargeNurseQualified: true,
      icuCompetencyLevel: 4,
    });
    const ctx = buildCtx([l5PerDiem, l4Regular]);
    const out = narrowForCharge(
      [l5PerDiem, l4Regular],
      nightShift,
      stateWith(),
      ctx,
      choiceInputs(ctx),
    );
    expect(ids(out)).toEqual(["l4reg"]);
  });

  it("puts no overtime before everything else", () => {
    const l5Busy = chargeStaff("l5busy", 5, "night");
    const l4Fresh = chargeStaff("l4fresh", 4, "day");
    const ctx = buildCtx([l5Busy, l4Fresh]);
    // 36 h earlier this week: another 12 h is overtime.
    const busy = stateWith(
      draft("l5busy", MONDAY),
      draft("l5busy", addDays(MONDAY, 1)),
      draft("l5busy", addDays(MONDAY, 2)),
    );
    const out = narrowForCharge(
      [l5Busy, l4Fresh],
      nightShift,
      busy,
      ctx,
      choiceInputs(ctx),
    );
    expect(ids(out)).toEqual(["l4fresh"]);
  });

  it("returns the one candidate it was given", () => {
    const only = chargeStaff("only", 4, "day");
    const ctx = buildCtx([only]);
    const out = narrowForCharge(
      [only],
      nightShift,
      stateWith(),
      ctx,
      choiceInputs(ctx),
    );
    expect(ids(out)).toEqual(["only"]);
  });
});
