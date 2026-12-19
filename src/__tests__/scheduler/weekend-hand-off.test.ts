/**
 * The Fairness builds give a regular nurse's weekend over the limit to
 * per-diem, then to a regular nurse with room, then to agency
 * (`handOffExtraWeekends`, agency.ts; 1.26.0, Part B; founder, 2026-12-19:
 * "ideally fairness should have agency shifts and no extra weekend shifts").
 *
 * Calendar: Monday 2027-01-04 to Sunday 2027-01-31, a 12-hour day shift and a
 * 12-hour night shift every day on Med-Surg. Weekends: 01-09/10, 01-16/17,
 * 01-23/24, 01-30/31. The limit is 1 weekend (the context stores it scaled).
 * Kim (0.5 FTE: period target 84 h) works three weekends; she can give one
 * and stay at or above her target.
 */
import { describe, it, expect } from "vitest";
import {
  handOffExtraWeekends,
  NO_HAND_OFFS,
} from "@/lib/engine/scheduler/agency";
import {
  BALANCED,
  COST_OPTIMIZED,
  FAIR,
} from "@/lib/engine/scheduler/weight-profiles";
import { buildStateFrom } from "@/lib/engine/scheduler/understaffed";
import { passesHardRules } from "@/lib/engine/scheduler/eligibility";
import { belowContractHours } from "@/lib/engine/scheduler/contract";
import type {
  AssignmentDraft,
  SchedulerContext,
} from "@/lib/engine/scheduler/types";
import type { ShiftInfo, StaffInfo } from "@/lib/engine/rules/types";
import { addDays, isWeekend } from "@/lib/date/week";
import { defaultUnitConfig, makeShift, makeStaff } from "../helpers/context";

const UNIT = "Med-Surg";
const START = "2027-01-04";
const END = "2027-01-31";

function nurse(id: string, overrides: Partial<StaffInfo> = {}): StaffInfo {
  return makeStaff({
    id,
    firstName: id,
    lastName: "N",
    homeUnit: UNIT,
    icuCompetencyLevel: 3,
    ...overrides,
  });
}

function ctx(
  staff: StaffInfo[],
  overrides: Partial<SchedulerContext> = {},
): SchedulerContext {
  const shifts: ShiftInfo[] = [];
  for (let d = START; d <= END; d = addDays(d, 1)) {
    shifts.push(
      makeShift({ id: `d-${d}`, date: d, unit: UNIT, requiredStaffCount: 4 }),
    );
    shifts.push(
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
  }
  return {
    scheduleId: "s1",
    shifts,
    shiftMap: new Map(shifts.map((s) => [s.id, s])),
    staffList: staff,
    staffMap: new Map(staff.map((s) => [s.id, s])),
    prnAvailability: [],
    staffLeaves: [],
    unitConfig: {
      ...defaultUnitConfig,
      name: UNIT,
      maxConsecutiveWeekends: 2,
      weekendShiftsRequired: 1,
    },
    scheduleUnit: UNIT,
    publicHolidays: [],
    ...overrides,
  };
}

/** A day shift of `staffId` on `md` ("01-16" means 2027-01-16). */
function day(staffId: string, md: string): AssignmentDraft {
  const date = `2027-${md}`;
  return {
    shiftId: `d-${date}`,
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

const kim = () => nurse("kim", { fte: 0.5 });
const pat = () => nurse("pat", { employmentType: "per_diem", fte: 0 });
const ag = () =>
  nurse("ag", { employmentType: "agency", homeUnit: null, fte: 0 });

/** Kim: three weekends, both days, and six weekday shifts (144 h, three a week). */
const kimRows = () =>
  [
    "01-05",
    "01-09",
    "01-10",
    "01-12",
    "01-13",
    "01-14",
    "01-19",
    "01-23",
    "01-24",
    "01-26",
    "01-30",
    "01-31",
  ].map((d) => day("kim", d));

const shiftsOf = (list: AssignmentDraft[], id: string) =>
  list
    .filter((a) => a.staffId === id)
    .map((a) => a.date.slice(5))
    .sort();

function everyRowPasses(list: AssignmentDraft[], c: SchedulerContext): void {
  for (const a of list) {
    const state = buildStateFrom(
      list.filter((x) => x !== a),
      c.priorAssignments,
    );
    expect(
      passesHardRules(
        c.staffMap.get(a.staffId)!,
        c.shiftMap.get(a.shiftId)!,
        state,
        c,
      ),
      `${a.staffId} ${a.date}`,
    ).toBe(true);
  }
}

describe("handOffExtraWeekends: a weekend over the limit goes to per-diem, then a regular nurse with room, then agency", () => {
  it("per-diem first: Kim's latest extra weekend goes to the per-diem nurse who offered it, then the next to agency", () => {
    const c = ctx([kim(), pat(), ag()], {
      prnAvailability: [
        { staffId: "pat", availableDates: ["2027-01-30", "2027-01-31"] },
      ],
    });
    const input = kimRows();
    const { assignments: out, handedOff } = handOffExtraWeekends(
      input,
      c,
      FAIR,
    );
    // Over by 2: 01-30/31 to Pat, then 01-23/24 to agency (Pat did not offer
    // those dates). Kim keeps 01-09/10 and stays at her target (84 h).
    expect(shiftsOf(out, "pat")).toEqual(["01-30", "01-31"]);
    expect(shiftsOf(out, "ag")).toEqual(["01-23", "01-24"]);
    expect(shiftsOf(out, "kim").filter((d) => isWeekend(`2027-${d}`))).toEqual([
      "01-09",
      "01-10",
    ]);
    expect(handedOff).toEqual({ perDiem: 2, staff: 0, agency: 2, traded: 0 });
    expect(out.length).toBe(input.length);
    expect(
      belowContractHours(buildStateFrom(out, []), c)["kim"],
    ).toBeUndefined();
    everyRowPasses(out, c);
    // The input is not changed.
    expect(shiftsOf(input, "kim")).toHaveLength(12);
  });

  it("a regular nurse who can take it without going over her limit, into overtime or past her contract comes before agency", () => {
    // Kim's 01-30 is a single day; Lea already works Sunday 01-31 (one
    // weekend, at the limit): taking Kim's Saturday makes her a pair and
    // adds her no weekend. Kim's next extra weekend (01-23/24) would put Lea
    // over her limit: agency.
    const c = ctx([kim(), nurse("lea", { fte: 0.5 }), ag()]);
    const input = [
      ...kimRows().filter((a) => a.date !== "2027-01-31"),
      day("kim", "01-27"),
      day("lea", "01-31"),
      day("lea", "01-05"),
    ];
    const { assignments: out, handedOff } = handOffExtraWeekends(
      input,
      c,
      FAIR,
    );
    expect(shiftsOf(out, "lea")).toEqual(["01-05", "01-30", "01-31"]);
    expect(shiftsOf(out, "ag")).toEqual(["01-23", "01-24"]);
    expect(handedOff).toEqual({ perDiem: 0, staff: 1, agency: 2, traded: 0 });
    everyRowPasses(out, c);
  });

  it("never puts a regular nurse below contract: Kim at her target gives nothing", () => {
    // Kim at 1.0 FTE: target 144 h, she works 144 h. Nothing moves.
    const c = ctx([nurse("kim", { fte: 1 }), ag()]);
    const input = kimRows();
    const { assignments: out, handedOff } = handOffExtraWeekends(
      input,
      c,
      FAIR,
    );
    expect(handedOff).toEqual(NO_HAND_OFFS);
    expect(shiftsOf(out, "kim")).toEqual(shiftsOf(input, "kim"));
  });

  it("books nothing where nobody is over the limit", () => {
    const c = ctx([kim(), ag()]);
    const input = kimRows().filter(
      (a) =>
        !["2027-01-23", "2027-01-24", "2027-01-30", "2027-01-31"].includes(
          a.date,
        ),
    );
    const { assignments: out, handedOff } = handOffExtraWeekends(
      input,
      c,
      FAIR,
    );
    expect(handedOff).toEqual(NO_HAND_OFFS);
    expect(shiftsOf(out, "ag")).toEqual([]);
  });

  it("a trade first: the taker gives her weekday shifts of that week, so nobody's hours change", () => {
    // Kim at 1.0 FTE is at her target (144 h): she cannot simply give a
    // weekend. The agency nurse works Monday 01-25 and Wednesday 01-27; she
    // takes Kim's 01-30/31 and Kim takes her Monday and Wednesday.
    const c = ctx([nurse("kim", { fte: 1 }), ag()]);
    const input = [...kimRows(), day("ag", "01-25"), day("ag", "01-27")];
    const { assignments: out, handedOff } = handOffExtraWeekends(
      input,
      c,
      FAIR,
    );
    expect(shiftsOf(out, "ag")).toEqual(["01-30", "01-31"]);
    expect(shiftsOf(out, "kim")).toEqual(
      [
        ...shiftsOf(input, "kim").filter((d) => d < "01-30"),
        "01-25",
        "01-27",
      ].sort(),
    );
    expect(handedOff).toEqual({ perDiem: 0, staff: 0, agency: 2, traded: 2 });
    expect(
      belowContractHours(buildStateFrom(out, []), c)["kim"],
    ).toBeUndefined();
    everyRowPasses(out, c);
  });

  it("agency never takes a shift into overtime, a trade never gives the nurse over an unmet preference, and a weekend moves whole or not at all", () => {
    // The agency nurse works Monday, Wednesday and Thursday of the week of
    // 01-25 (36 h): a weekend more would be 60 h, and Kim asked for those
    // days off, so no trade. 01-30/31 stays with Kim; her weekends before
    // (01-23/24, then 01-09/10) go instead, latest first.
    const c = ctx([
      nurse("kim", {
        fte: 0.5,
        preferences: {
          preferredShift: "any",
          preferredDaysOff: ["Monday", "Wednesday", "Thursday"],
          avoidWeekends: false,
          maxConsecutiveDays: 5,
          maxHoursPerWeek: 40,
        } as StaffInfo["preferences"],
      }),
      ag(),
    ]);
    const input = [
      ...kimRows(),
      day("ag", "01-25"),
      day("ag", "01-27"),
      day("ag", "01-28"),
    ];
    const { assignments: out, handedOff } = handOffExtraWeekends(
      input,
      c,
      FAIR,
    );
    expect(shiftsOf(out, "kim").filter((d) => isWeekend(`2027-${d}`))).toEqual([
      "01-30",
      "01-31",
    ]);
    expect(shiftsOf(out, "ag")).toEqual([
      "01-09",
      "01-10",
      "01-23",
      "01-24",
      "01-25",
      "01-27",
      "01-28",
    ]);
    expect(handedOff).toEqual({ perDiem: 0, staff: 0, agency: 4, traded: 0 });
    everyRowPasses(out, c);
  });

  it("the Cost and plain builds are untouched", () => {
    const c = ctx([kim(), ag()]);
    const input = kimRows();
    for (const w of [BALANCED, COST_OPTIMIZED]) {
      const { assignments: out, handedOff } = handOffExtraWeekends(input, c, w);
      expect(out).toBe(input);
      expect(handedOff).toEqual(NO_HAND_OFFS);
    }
  });
});
