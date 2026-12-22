/**
 * The closing phase (1.25.0): the last step of every build, which swaps away
 * missed preferences, breaks runs of weekends and removes quick night-to-day
 * turnarounds, in that order, by exchanges and rotations of shifts of the same
 * length that leave no nurse worse on any of the three.
 *
 * Calendar: Monday 2027-01-04 to Sunday 2027-01-31, a 12-hour day shift
 * (07:00) and a 12-hour night shift (19:00) every day on Med-Surg. Saturdays:
 * 01-09, 01-16, 01-23, 01-30. Weeks run Monday to Sunday. The unit allows 2
 * weekends in a row. (The run goal has its own tests in weekend-runs.test.ts,
 * through `breakWeekendRuns`, the phase with that goal alone.)
 */
import { describe, it, expect } from "vitest";
import {
  CLOSING_GOALS,
  closingObjectives,
  closingPhase,
  compareClosingObjectives,
  compareClosingResults,
  type ClosingGoal,
  type ClosingObjectives,
  type RefusalReason,
} from "@/lib/engine/scheduler/closing-phase";
import {
  quickTurnaroundCount,
  type TimedRow,
} from "@/lib/engine/scheduler/quick-turnarounds";
import { FAIR } from "@/lib/engine/scheduler/weight-profiles";
import { buildStateFrom } from "@/lib/engine/scheduler/understaffed";
import { passesHardRules } from "@/lib/engine/scheduler/eligibility";
import type {
  AssignmentDraft,
  SchedulerContext,
} from "@/lib/engine/scheduler/types";
import type { ShiftInfo, StaffInfo } from "@/lib/engine/rules/types";
import { addDays, getWeekendId, isWeekend } from "@/lib/date/week";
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
    unitConfig: { ...defaultUnitConfig, name: UNIT, maxConsecutiveWeekends: 2 },
    scheduleUnit: UNIT,
    publicHolidays: [],
    ...overrides,
  };
}

/** A day shift of `staffId` on `md` ("01-16" means 2027-01-16). */
function day(
  staffId: string,
  md: string,
  opts: Partial<AssignmentDraft> = {},
): AssignmentDraft {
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
    ...opts,
  };
}

/** A night shift of `staffId` starting at 19:00 on `md`. */
const night = (
  staffId: string,
  md: string,
  opts: Partial<AssignmentDraft> = {},
): AssignmentDraft =>
  day(staffId, md, {
    shiftId: `n-2027-${md}`,
    shiftType: "night",
    startTime: "19:00",
    endTime: "07:00",
    ...opts,
  });

/** A night worked in the ICU's schedule (outside this one). */
const icuNight = (staffId: string, md: string): AssignmentDraft =>
  night(staffId, md, {
    shiftId: `outside:${staffId}:${md}`,
    unit: "ICU",
    outside: true,
    outsideWindow: "inside",
  });

const shiftsOf = (list: AssignmentDraft[], staffId: string) =>
  list
    .filter((a) => a.staffId === staffId)
    .map((a) => `${a.date.slice(5)}${a.shiftType === "night" ? "N" : "D"}`)
    .sort();

const hoursOf = (list: AssignmentDraft[], staffId: string) =>
  list
    .filter((a) => a.staffId === staffId)
    .reduce((s, a) => s + a.durationHours, 0);

/** Every row of the result passes the hard rules against all the others. */
function everyRowPasses(list: AssignmentDraft[], c: SchedulerContext): void {
  for (const a of list) {
    const others = list.filter((x) => x !== a);
    const state = buildStateFrom(others, c.priorAssignments);
    expect(
      passesHardRules(
        c.staffMap.get(a.staffId)!,
        c.shiftMap.get(a.shiftId)!,
        state,
        c,
      ),
      `${a.staffId} on ${a.date}`,
    ).toBe(true);
  }
}

function withRefusals(
  input: AssignmentDraft[],
  c: SchedulerContext,
  goals?: readonly ClosingGoal[],
): { out: AssignmentDraft[]; reasons: Set<RefusalReason> } {
  const reasons = new Set<RefusalReason>();
  const out = closingPhase(input, c, FAIR, {
    goals,
    onRefused: (_goal, _id, r) => reasons.add(r),
  });
  return { out, reasons };
}

const t = (
  md: string,
  startTime: string,
  shiftType: string,
  outside = false,
): TimedRow => ({
  date: `2027-${md}`,
  startTime,
  durationHours: 12,
  shiftType,
  ...(outside ? { outside: true } : {}),
});

describe("quick turnarounds: the definition", () => {
  it("a day shift starting 24 hours after a night ends is quick; exactly 48 hours is not", () => {
    // The night of Monday 01-04 ends Tuesday 07:00.
    expect(
      quickTurnaroundCount([
        t("01-04", "19:00", "night"),
        t("01-06", "07:00", "day"),
      ]),
    ).toBe(1);
    expect(
      quickTurnaroundCount([
        t("01-04", "19:00", "night"),
        t("01-07", "07:00", "day"),
      ]),
    ).toBe(0);
  });

  it("an evening shift counts as a day shift; a night after a night is not a turnaround", () => {
    expect(
      quickTurnaroundCount([
        t("01-04", "19:00", "night"),
        t("01-06", "15:00", "evening"),
      ]),
    ).toBe(1);
    expect(
      quickTurnaroundCount([
        t("01-04", "19:00", "night"),
        t("01-06", "19:00", "night"),
      ]),
    ).toBe(0);
  });

  it("a night in another unit's schedule counts; a turnaround wholly outside the schedule does not", () => {
    expect(
      quickTurnaroundCount([
        t("01-04", "19:00", "night", true),
        t("01-06", "07:00", "day"),
      ]),
    ).toBe(1);
    expect(
      quickTurnaroundCount([
        t("01-04", "19:00", "night"),
        t("01-06", "07:00", "day", true),
      ]),
    ).toBe(1);
    expect(
      quickTurnaroundCount([
        t("01-04", "19:00", "night", true),
        t("01-06", "07:00", "day", true),
      ]),
    ).toBe(0);
  });

  it("each day shift counts once, however many nights end before it", () => {
    expect(
      quickTurnaroundCount([
        t("01-03", "19:00", "night"),
        t("01-04", "19:00", "night"),
        t("01-06", "07:00", "day"),
      ]),
    ).toBe(1);
  });
});

describe("closingPhase: missed preferences", () => {
  it("a day-off miss is removed by a two-nurse exchange", () => {
    // Ann asked for Wednesdays off and works Wednesday 01-06; Bob works
    // Thursday 01-07 of the same week and asked for nothing.
    const c = ctx([
      nurse("ann", { preferences: prefs({ preferredDaysOff: ["Wednesday"] }) }),
      nurse("bob"),
    ]);
    const input = [day("ann", "01-06"), day("bob", "01-07")];
    expect(closingObjectives(input, c).preferences).toEqual({
      most: 1,
      total: 1,
    });
    const out = closingPhase(input, c, FAIR);
    expect(shiftsOf(out, "ann")).toEqual(["01-07D"]);
    expect(shiftsOf(out, "bob")).toEqual(["01-06D"]);
    expect(closingObjectives(out, c).preferences).toEqual({
      most: 0,
      total: 0,
    });
    everyRowPasses(out, c);
  });

  it("a shift-type miss is removed by exchanging shifts of the same day", () => {
    // Ann asked for days and works the night of Tuesday 01-05; Bob (any
    // shift) works the day shift of that Tuesday.
    const c = ctx([
      nurse("ann", { preferences: prefs({ preferredShift: "day" }) }),
      nurse("bob"),
    ]);
    const input = [night("ann", "01-05"), day("bob", "01-05")];
    const out = closingPhase(input, c, FAIR);
    expect(shiftsOf(out, "ann")).toEqual(["01-05D"]);
    expect(shiftsOf(out, "bob")).toEqual(["01-05N"]);
    everyRowPasses(out, c);
  });

  it("the nurse with the most misses is helped first", () => {
    // Ann misses two Wednesdays, Bea one; Cal's Thursday 01-07 is the only
    // shift either could take instead. Ann gets it.
    const wed = prefs({ preferredDaysOff: ["Wednesday"] });
    const c = ctx([
      nurse("bea", { preferences: wed }),
      nurse("ann", { preferences: wed }),
      nurse("cal"),
    ]);
    const input = [
      day("ann", "01-06"),
      day("ann", "01-13"),
      day("bea", "01-20"),
      day("cal", "01-07"),
    ];
    const out = closingPhase(input, c, FAIR);
    expect(shiftsOf(out, "ann")).toEqual(["01-07D", "01-13D"]);
    expect(shiftsOf(out, "bea")).toEqual(["01-20D"]);
    expect(closingObjectives(out, c).preferences).toEqual({
      most: 1,
      total: 2,
    });
  });

  it("three nurses: a rotation when no exchange can help", () => {
    // Ann (not charge) asked for Wednesdays off and works Wednesday 01-06.
    // Bob holds only the charge place on Thursday 01-07, which Ann cannot
    // take. Cal (charge) holds Friday 01-08 and is on leave on Wednesday.
    // Ann's Wednesday goes to Bob, Bob's charge Thursday to Cal, Cal's Friday
    // to Ann.
    const charge = { isChargeNurseQualified: true, icuCompetencyLevel: 5 };
    const c = ctx(
      [
        nurse("ann", {
          preferences: prefs({ preferredDaysOff: ["Wednesday"] }),
        }),
        nurse("bob", charge),
        nurse("cal", charge),
      ],
      {
        staffLeaves: [
          {
            staffId: "cal",
            startDate: "2027-01-06",
            endDate: "2027-01-06",
            status: "approved",
          },
        ],
      },
    );
    const input = [
      day("ann", "01-06"),
      day("bob", "01-07", { isChargeNurse: true }),
      day("cal", "01-08"),
    ];
    const out = closingPhase(input, c, FAIR);
    expect(shiftsOf(out, "ann")).toEqual(["01-08D"]);
    expect(shiftsOf(out, "bob")).toEqual(["01-06D"]);
    expect(shiftsOf(out, "cal")).toEqual(["01-07D"]);
    expect(out.find((a) => a.date === "2027-01-07")!.isChargeNurse).toBe(true);
    everyRowPasses(out, c);
  });
});

describe("closingPhase: quick night-to-day turnarounds", () => {
  it("a quick turnaround is removed by a two-nurse exchange", () => {
    // Cara works the night of Monday 01-04 (ends Tuesday 07:00) and the day
    // shift of Wednesday 01-06, 24 hours later. Dan works Friday 01-08.
    const c = ctx([nurse("cara"), nurse("dan")]);
    const input = [
      night("cara", "01-04"),
      day("cara", "01-06"),
      day("dan", "01-08"),
    ];
    expect(closingObjectives(input, c).quickTurnarounds).toEqual({
      most: 1,
      total: 1,
    });
    const out = closingPhase(input, c, FAIR);
    expect(closingObjectives(out, c).quickTurnarounds).toEqual({
      most: 0,
      total: 0,
    });
    expect(hoursOf(out, "cara")).toBe(24);
    expect(hoursOf(out, "dan")).toBe(12);
    everyRowPasses(out, c);
  });
});

describe("closingPhase: no move for one goal leaves a nurse worse on another", () => {
  it("a preference move is refused when it gives the partner a miss", () => {
    // Bob also asked for Wednesdays off: Ann's Wednesday would be his miss.
    const wed = prefs({ preferredDaysOff: ["Wednesday"] });
    const c = ctx([
      nurse("ann", { preferences: wed }),
      nurse("bob", { preferences: wed }),
    ]);
    const input = [day("ann", "01-06"), day("bob", "01-07")];
    const { out, reasons } = withRefusals(input, c);
    expect(out).toBe(input);
    expect(reasons).toContain("preferences");
  });

  it("a run move is refused when it gives the partner a quick turnaround (and taken when it does not)", () => {
    // Raymond works three Saturdays in a row; Curtis's only shift here is
    // Tuesday 01-26. Curtis works ICU nights on the Thursdays before each
    // Saturday: any of Raymond's Saturdays would start 24 hours after one of
    // them ends.
    const staff = [nurse("raymond"), nurse("curtis")];
    const input = [
      day("raymond", "01-09"),
      day("raymond", "01-16"),
      day("raymond", "01-23"),
      day("curtis", "01-26"),
    ];
    const thursdays = ["01-07", "01-14", "01-21"].map((d) =>
      icuNight("curtis", d),
    );
    const c = ctx(staff, { priorAssignments: thursdays });
    const { out, reasons } = withRefusals(input, c);
    expect(out).toBe(input);
    expect(reasons).toContain("quick turnaround");

    // On Wednesdays instead, the nights end 48 hours before the Saturdays:
    // not quick, and the run is broken.
    const wednesdays = ["01-06", "01-13", "01-20"].map((d) =>
      icuNight("curtis", d),
    );
    const c2 = ctx(staff, { priorAssignments: wednesdays });
    const out2 = closingPhase(input, c2, FAIR);
    expect(closingObjectives(out2, c2).weekendRuns.staffOver).toBe(0);
    expect(closingObjectives(out2, c2).quickTurnarounds.total).toBe(0);
  });

  it("a turnaround move is refused when it gives the nurse a miss (and taken when it does not)", () => {
    // Cara's only way out of her turnaround is Dan's Friday, and she asked for
    // Fridays off.
    const input = [
      night("cara", "01-04"),
      day("cara", "01-06"),
      day("dan", "01-08"),
    ];
    const c = ctx([
      nurse("cara", { preferences: prefs({ preferredDaysOff: ["Friday"] }) }),
      nurse("dan"),
    ]);
    expect(closingPhase(input, c, FAIR)).toBe(input);
    const c2 = ctx([nurse("cara"), nurse("dan")]);
    expect(
      closingObjectives(closingPhase(input, c2, FAIR), c2).quickTurnarounds
        .total,
    ).toBe(0);
  });

  it("a turnaround move is refused when it lengthens the nurse's run of weekends over the maximum (and taken when it does not)", () => {
    // Cara works Saturdays 01-09 and 01-16 (two in a row, the maximum), the
    // night of Monday 01-18 and the day of Wednesday 01-20. Dan's only shift
    // is Saturday 01-23: taking it would make her run three. Eve (charge)
    // works three weekends (1.26.0: the ceiling counts weekends), all on
    // charge places Cara cannot take, so the weekend ceiling (3) leaves room
    // for Cara's third.
    const staff = [
      nurse("cara"),
      nurse("dan"),
      nurse("eve", { isChargeNurseQualified: true, icuCompetencyLevel: 5 }),
    ];
    const cara = [
      day("cara", "01-09"),
      day("cara", "01-16"),
      night("cara", "01-18"),
      day("cara", "01-20"),
      ...["01-09", "01-10", "01-24", "01-30"].map((d) =>
        day("eve", d, { isChargeNurse: true }),
      ),
    ];
    const c = ctx(staff);
    const { out, reasons } = withRefusals([...cara, day("dan", "01-23")], c);
    expect(closingObjectives(out, c).quickTurnarounds.total).toBe(1);
    expect(reasons).toContain("partner's run");
    // Dan's Saturday 01-30 keeps her runs within the maximum.
    const out2 = closingPhase([...cara, day("dan", "01-30")], c, FAIR);
    expect(closingObjectives(out2, c).quickTurnarounds.total).toBe(0);
    expect(closingObjectives(out2, c).weekendRuns.staffOver).toBe(0);
  });
});

describe("closingPhase: weekends worked, pairs, and Saturday/Sunday days off that give way (1.26.0)", () => {
  /** Weekends (Saturday ids) a nurse works in the list. */
  const weekendsOf = (list: AssignmentDraft[], staffId: string) =>
    [
      ...new Set(
        list
          .filter((a) => a.staffId === staffId && isWeekend(a.date))
          .map((a) => getWeekendId(a.date).slice(5)),
      ),
    ].sort();
  const limitOne = {
    unitConfig: {
      ...defaultUnitConfig,
      name: UNIT,
      maxConsecutiveWeekends: 2,
      weekendShiftsRequired: 1,
    },
  };

  it("the Hector shape: he prefers Sundays off but works both days rather than leave another nurse a lone Sunday", () => {
    // Hector works Saturday 01-09 and Wednesday 01-13; Ivy works Sunday 01-10
    // alone, a single-day weekend she did not ask for. Hector takes her
    // Sunday and she takes his Wednesday: his Sunday wish gives way.
    const c = ctx([
      nurse("hector", { preferences: prefs({ preferredDaysOff: ["Sunday"] }) }),
      nurse("ivy"),
    ]);
    const input = [
      day("hector", "01-09"),
      day("hector", "01-13"),
      day("ivy", "01-10"),
    ];
    const before = closingObjectives(input, c);
    expect(before.singleDays).toBe(1);
    const out = closingPhase(input, c, FAIR);
    expect(shiftsOf(out, "hector")).toEqual(["01-09D", "01-10D"]);
    expect(shiftsOf(out, "ivy")).toEqual(["01-13D"]);
    const after = closingObjectives(out, c);
    expect(after.singleDays).toBe(0);
    expect(after.weekendDaysOff).toEqual({ most: 1, total: 1 });
    // Ordinary preferences are untouched.
    expect(after.preferences).toEqual(before.preferences);
    for (const id of ["hector", "ivy"])
      expect(hoursOf(out, id), id).toBe(hoursOf(input, id));
    everyRowPasses(out, c);
  });

  it("a Saturday/Sunday day off that costs nobody is still honoured, and the move that honours it pairs the other nurse", () => {
    // Hector (Sundays off) works Sunday 01-17 alone; Ivy works Saturday 01-16
    // alone and Wednesday 01-20. Ivy takes his Sunday (her pair) and he takes
    // her Wednesday: his wish is met and nobody has a single-day weekend.
    const c = ctx([
      nurse("hector", { preferences: prefs({ preferredDaysOff: ["Sunday"] }) }),
      nurse("ivy"),
    ]);
    const input = [
      day("hector", "01-17"),
      day("ivy", "01-16"),
      day("ivy", "01-20"),
    ];
    const out = closingPhase(input, c, FAIR);
    expect(shiftsOf(out, "hector")).toEqual(["01-20D"]);
    expect(shiftsOf(out, "ivy")).toEqual(["01-16D", "01-17D"]);
    const after = closingObjectives(out, c);
    expect(after.singleDays).toBe(0);
    expect(after.weekendDaysOff.total).toBe(0);
    everyRowPasses(out, c);
    // And with nobody on that weekend to cost: a nurse whose only weekend
    // shift is not on her day off keeps her wish (nothing moves).
    const alone = [day("hector", "01-16"), day("ivy", "01-20")];
    expect(closingPhase(alone, c, FAIR)).toBe(alone);
  });

  it("the James shape and his own limit: he prefers both days off, works a weekend only while another nurse is over the limit, and never goes over his own", () => {
    // Limit 1 weekend. Kim works three weekends (01-09, 01-23, 01-30: two
    // over); James, who prefers Saturdays and Sundays off, works weekdays.
    // James takes one of Kim's weekends, both days (his wish gives way, he
    // is then at his limit), and no second one: that would put him over his
    // own limit, so Kim stays one over.
    const c = ctx(
      [
        nurse("kim"),
        nurse("james", {
          preferences: prefs({ preferredDaysOff: ["Saturday", "Sunday"] }),
        }),
      ],
      limitOne,
    );
    const input = [
      ...["01-09", "01-10", "01-23", "01-24", "01-30", "01-31"].map((d) =>
        day("kim", d),
      ),
      ...["01-05", "01-06", "01-19", "01-20", "01-26", "01-27"].map((d) =>
        day("james", d),
      ),
    ];
    expect(closingObjectives(input, c).weekendLimit).toEqual({
      most: 2,
      total: 2,
    });
    const out = closingPhase(input, c, FAIR);
    expect(weekendsOf(out, "james")).toHaveLength(1);
    expect(weekendsOf(out, "kim")).toHaveLength(2);
    // He works both days of the weekend he took.
    const sat = weekendsOf(out, "james")[0];
    expect(
      out.filter((a) => a.staffId === "james" && isWeekend(a.date)),
    ).toHaveLength(2);
    expect(sat).toBeDefined();
    const after = closingObjectives(out, c);
    expect(after.weekendLimit).toEqual({ most: 1, total: 1 });
    expect(after.weekendDaysOff).toEqual({ most: 2, total: 2 });
    for (const id of ["kim", "james"])
      expect(hoursOf(out, id), id).toBe(hoursOf(input, id));
    everyRowPasses(out, c);
  });

  it("own limit: a nurse at her limit is never given a weekend over it to take one off a nurse further over", () => {
    // Limit 1. Kim works three weekends (two over); Lea, already at her limit
    // with the weekend of 01-16, could take one of Kim's (one over each: the
    // most on one nurse would fall from 2 to 1), but that puts Lea over her
    // own limit: refused (1.26.0), and nobody else can take it.
    const c = ctx([nurse("kim"), nurse("lea")], limitOne);
    const input = [
      ...["01-09", "01-10", "01-23", "01-24", "01-30", "01-31"].map((d) =>
        day("kim", d),
      ),
      day("lea", "01-16"),
      day("lea", "01-17"),
      ...["01-05", "01-06", "01-19", "01-20", "01-26", "01-27"].map((d) =>
        day("lea", d),
      ),
    ];
    const { out, reasons } = withRefusals(input, c);
    expect(weekendsOf(out, "lea")).toEqual(["01-16"]);
    expect(weekendsOf(out, "kim")).toHaveLength(3);
    expect(reasons).toContain("weekend limit");
  });

  it("the James shape when nobody is over: his days off are kept", () => {
    // Kim works one weekend, at the limit: James has no reason to work one.
    const c = ctx(
      [
        nurse("kim"),
        nurse("james", {
          preferences: prefs({ preferredDaysOff: ["Saturday", "Sunday"] }),
        }),
      ],
      limitOne,
    );
    const input = [
      day("kim", "01-09"),
      day("kim", "01-10"),
      day("james", "01-05"),
      day("james", "01-06"),
    ];
    expect(closingPhase(input, c, FAIR)).toBe(input);
  });
});

describe("closingPhase: nights that end on the first day of leave (1.32.0)", () => {
  // Ann works the night of Tuesday 01-12, which ends at 07:00 on Wednesday
  // 01-13, the first day of her approved leave.
  const annsLeave = {
    staffId: "ann",
    startDate: "2027-01-13",
    endDate: "2027-01-15",
    status: "approved",
  };
  const withLeave = (
    staff: StaffInfo[],
    overrides: Partial<SchedulerContext> = {},
  ) => ctx(staff, { staffLeaves: [annsLeave], ...overrides });
  const nights = (list: AssignmentDraft[], c: SchedulerContext) =>
    closingObjectives(list, c).nightsBeforeLeave.total;
  /** The phase leaves the input as it is, and `reason` is among its refusals. */
  const refused = (
    input: AssignmentDraft[],
    c: SchedulerContext,
    reason: RefusalReason,
    goals?: readonly ClosingGoal[],
  ) => {
    const { out, reasons } = withRefusals(input, c, goals);
    expect(out).toBe(input);
    expect(nights(out, c)).toBe(1);
    expect([...reasons]).toContain(reason);
  };
  const charge = { isChargeNurseQualified: true, icuCompetencyLevel: 5 };

  it("is the last goal: it never outranks preferences, weekends or turnarounds", () => {
    expect(CLOSING_GOALS.at(-1)).toBe("nightsBeforeLeave");
    expect(CLOSING_GOALS).toHaveLength(5);
  });

  it("the night is exchanged when another nurse is free to take it", () => {
    const c = withLeave([nurse("ann"), nurse("bob")]);
    const input = [night("ann", "01-12"), night("bob", "01-19")];
    expect(nights(input, c)).toBe(1);
    const out = closingPhase(input, c, FAIR);
    expect(shiftsOf(out, "ann")).toEqual(["01-19N"]);
    expect(shiftsOf(out, "bob")).toEqual(["01-12N"]);
    expect(nights(out, c)).toBe(0);
    everyRowPasses(out, c);
  });

  it("the night is not handed to a nurse whose own leave starts then", () => {
    const c = withLeave([nurse("ann"), nurse("bob")], {
      staffLeaves: [annsLeave, { ...annsLeave, staffId: "bob" }],
    });
    const input = [night("ann", "01-12"), night("bob", "01-19")];
    refused(input, c, "night before leave");
  });

  it("two nurses' leave starts the same morning: a nurse with two such nights cannot hand one to the other", () => {
    // Ann's nights 01-12 and 01-19 both end on leave of hers. Bob's leave
    // starts on 01-13 too: his taking 01-12 would lower the most on one nurse
    // from 2 to 1, but he had none and would have one. He is away on 01-19.
    const c = withLeave([nurse("ann"), nurse("bob")], {
      staffLeaves: [
        annsLeave,
        { ...annsLeave, startDate: "2027-01-20", endDate: "2027-01-21" },
        { ...annsLeave, staffId: "bob", endDate: "2027-01-22" },
      ],
    });
    const input = [
      night("ann", "01-12"),
      night("ann", "01-19"),
      night("bob", "01-27"),
    ];
    expect(closingObjectives(input, c).nightsBeforeLeave).toEqual({
      most: 2,
      total: 2,
    });
    const { out, reasons } = withRefusals(input, c);
    expect(out).toBe(input);
    expect([...reasons]).toContain("night before leave");
  });

  it("stays when it would give the other nurse one more weekend, also below the most of her role", () => {
    // Ann's Saturday night ends on her leave. Bob (agency, so no weekend
    // limit of his own) works no weekend; the most in the role is 1 (Ann's).
    // This goal alone: the weekend goal may move a single Saturday for its own
    // sake, with the guard it always had.
    const c = withLeave(
      [nurse("ann"), nurse("bob", { employmentType: "agency" })],
      {
        staffLeaves: [
          { ...annsLeave, startDate: "2027-01-17", endDate: "2027-01-18" },
        ],
      },
    );
    refused(
      [night("ann", "01-16"), night("bob", "01-20")],
      c,
      "extra weekend",
      ["nightsBeforeLeave"],
    );
    // With a weekend shift of his own to give, his weekends stay at one.
    const out = closingPhase(
      [night("ann", "01-16"), night("bob", "01-23")],
      c,
      FAIR,
      { goals: ["nightsBeforeLeave"] },
    );
    expect(shiftsOf(out, "bob")).toEqual(["01-16N"]);
    expect(nights(out, c)).toBe(0);
  });

  it("stays when the only exchange would give either nurse one more holiday shift", () => {
    // Monday 01-18 is a holiday, and the only shift Bob has to give.
    const holidays = (...dates: string[]) =>
      withLeave([nurse("ann"), nurse("bob")], {
        publicHolidays: dates.map((date) => ({ date, name: date })),
      });
    const input = [night("ann", "01-12"), night("bob", "01-18")];
    refused(input, holidays("2027-01-18"), "extra holiday");
    // The night before her leave is the holiday: Bob would gain it.
    refused(input, holidays("2027-01-12"), "extra holiday");
    // A holiday for a holiday: nobody has more than before.
    const both = holidays("2027-01-12", "2027-01-18");
    const out = closingPhase(input, both, FAIR);
    expect(shiftsOf(out, "bob")).toEqual(["01-12N"]);
    expect(nights(out, both)).toBe(0);
  });

  it("stays when the nurse going on leave would get one more weekend for it", () => {
    // Ann (per-diem) could give her Tuesday night only for a Saturday.
    const c = withLeave(
      [nurse("ann", { employmentType: "per_diem" }), nurse("bob")],
      {
        prnAvailability: [
          { staffId: "ann", availableDates: ["2027-01-12", "2027-01-23"] },
        ],
      },
    );
    refused(
      [night("ann", "01-12"), night("bob", "01-23")],
      c,
      "extra weekend",
      ["nightsBeforeLeave"],
    );
  });

  it("three nurses: the night goes by a rotation when only a rotation works", () => {
    // Bob holds only a charge place, which Ann cannot take; Cal could take it
    // but is on leave on 01-12 and cannot take Ann's night. Ann's night goes
    // to Bob, Bob's charge night to Cal, Cal's night to Ann.
    const c = withLeave(
      [nurse("ann"), nurse("bob", charge), nurse("cal", charge)],
      {
        staffLeaves: [
          annsLeave,
          {
            staffId: "cal",
            startDate: "2027-01-12",
            endDate: "2027-01-12",
            status: "approved",
          },
        ],
      },
    );
    const input = [
      night("ann", "01-12"),
      night("bob", "01-19", { isChargeNurse: true }),
      night("cal", "01-20"),
    ];
    const out = closingPhase(input, c, FAIR);
    expect(shiftsOf(out, "ann")).toEqual(["01-20N"]);
    expect(shiftsOf(out, "bob")).toEqual(["01-12N"]);
    expect(shiftsOf(out, "cal")).toEqual(["01-19N"]);
    expect(nights(out, c)).toBe(0);
    everyRowPasses(out, c);
  });

  it("stays when it would cost the other nurse a preference", () => {
    const c = withLeave([
      nurse("ann"),
      nurse("bob", { preferences: prefs({ preferredDaysOff: ["Tuesday"] }) }),
    ]);
    refused([night("ann", "01-12"), night("bob", "01-21")], c, "preferences");
  });

  it("stays when it would cost the other nurse the Saturday off she asked for, even when it gives Ann hers", () => {
    // The total of weekend days off missed would stay at 1: Bob, not Ann,
    // would be the one who misses it.
    const saturdays = prefs({ preferredDaysOff: ["Saturday"] });
    const c = withLeave(
      [
        nurse("ann", { preferences: saturdays }),
        nurse("bob", { preferences: saturdays }),
      ],
      {
        staffLeaves: [
          { ...annsLeave, startDate: "2027-01-17", endDate: "2027-01-18" },
        ],
      },
    );
    const input = [night("ann", "01-16"), night("bob", "01-20")];
    const { out, reasons } = withRefusals(input, c);
    expect(out).toBe(input);
    expect(
      reasons.has("weekend day off") || reasons.has("single-day weekend"),
    ).toBe(true);
  });

  it("stays when it would give the other nurse a weekend over her limit", () => {
    // One weekend each in the period; Bob already works 01-23.
    const c = withLeave([nurse("ann"), nurse("bob")], {
      unitConfig: {
        ...defaultUnitConfig,
        name: UNIT,
        maxConsecutiveWeekends: 2,
        weekendShiftsRequired: 1,
      },
      staffLeaves: [
        { ...annsLeave, startDate: "2027-01-17", endDate: "2027-01-18" },
      ],
    });
    const input = [
      night("ann", "01-16"),
      night("bob", "01-23"),
      night("bob", "01-24"),
      night("bob", "01-20"),
    ];
    const { out, reasons } = withRefusals(input, c);
    expect(nights(out, c)).toBe(1);
    expect(closingObjectives(out, c).weekendLimit.total).toBe(0);
    expect(reasons.has("weekend limit") || reasons.has("weekend ceiling")).toBe(
      true,
    );
  });

  it("stays when the charge place, the preceptor or the role mix would be lost", () => {
    // The charge place, and Bob cannot be charge.
    refused(
      [night("ann", "01-12", { isChargeNurse: true }), night("bob", "01-19")],
      withLeave([nurse("ann", charge), nurse("bob")]),
      "charge place",
    );
    // Ann precepts Lou (Level 1) that night; Bob is not a Level 5.
    refused(
      [night("ann", "01-12"), night("lou", "01-12"), night("bob", "01-19")],
      withLeave([
        nurse("ann", { icuCompetencyLevel: 5 }),
        nurse("lou", { icuCompetencyLevel: 1 }),
        nurse("bob"),
      ]),
      "supervision",
    );
    // The night needs an RN; Bob is a CNA.
    const c = withLeave([nurse("ann"), nurse("bob", { role: "CNA" })]);
    const shift = c.shiftMap.get("n-2027-01-12")!;
    shift.need = makeNeed(1, 0, 0);
    refused([night("ann", "01-12"), night("bob", "01-19")], c, "role mix");
  });

  it("stays when it would add hours over 40, or a week above contract", () => {
    // Bob works three shifts in the week of 01-11 and offers one of another week.
    const threeThatWeek = ["01-11", "01-14", "01-15"].map((d) =>
      icuNight("bob", d),
    );
    refused(
      [night("ann", "01-12"), night("bob", "01-19")],
      withLeave([nurse("ann"), nurse("bob")], {
        priorAssignments: threeThatWeek,
      }),
      "overtime",
    );
    // Part-time at 24 hours a week, two shifts that week: 36 would be above it.
    refused(
      [night("ann", "01-12"), night("bob", "01-19")],
      withLeave(
        [nurse("ann"), nurse("bob", { employmentType: "part_time", fte: 0.6 })],
        { priorAssignments: threeThatWeek.slice(0, 2) },
      ),
      "contract week",
    );
  });

  it("nobody going on leave: the input itself is returned", () => {
    const c = ctx([nurse("ann"), nurse("bob")]);
    const input = [night("ann", "01-12"), night("bob", "01-19")];
    expect(closingPhase(input, c, FAIR)).toBe(input);
  });
});

describe("closingPhase: order and termination", () => {
  it("every move lowers the three objectives, compared in the goals' order, so the phase ends", () => {
    // A missed Wednesday, a run of three Saturdays and a quick turnaround,
    // each with a partner who can help.
    const c = ctx([
      nurse("ann", { preferences: prefs({ preferredDaysOff: ["Wednesday"] }) }),
      nurse("raymond"),
      nurse("cara"),
      nurse("p1"),
      nurse("p2"),
      nurse("p3"),
    ]);
    const input = [
      day("ann", "01-06"),
      day("p1", "01-07"),
      day("raymond", "01-09"),
      day("raymond", "01-16"),
      day("raymond", "01-23"),
      day("p2", "01-26"),
      night("cara", "01-11"),
      day("cara", "01-13"),
      day("p3", "01-15"),
    ];
    const seen: { goal: ClosingGoal; objectives: ClosingObjectives }[] = [];
    let previous = closingObjectives(input, c);
    const out = closingPhase(input, c, FAIR, {
      onMove: (goal, objectives) => {
        expect(compareClosingObjectives(objectives, previous)).toBeLessThan(0);
        previous = objectives;
        seen.push({ goal, objectives });
      },
    });
    // A move for one goal can lower another goal's objective too (here the
    // first move, for Ann's Wednesday, also ends Cara's turnaround), so the
    // phase may need fewer moves than goals.
    expect(seen.length).toBeGreaterThanOrEqual(2);
    expect(seen[0].goal).toBe("preferences");
    expect(closingObjectives(out, c)).toEqual({
      preferences: { most: 0, total: 0 },
      weekendRuns: { longestOver: 0, staffOver: 0, totalOver: 0 },
      weekendLimit: { most: 0, total: 0 },
      // Saturdays only: nobody holds a Sunday shift to pair them with.
      singleDays: 3,
      quickTurnarounds: { most: 0, total: 0 },
      weekendDaysOff: { most: 0, total: 0 },
      nightsBeforeLeave: { most: 0, total: 0 },
    });
    for (const id of ["ann", "raymond", "cara", "p1", "p2", "p3"])
      expect(hoursOf(out, id), id).toBe(hoursOf(input, id));
    everyRowPasses(out, c);
  });

  it("when preferences first leave a run over and runs first do not, the runs-first result is kept", () => {
    // Raymond (Wednesdays and Thursdays off) works three Saturdays in a row.
    // Ann (Wednesdays off) works Wednesday 01-20. Ann and Cal are exempt from
    // weekends, so only Bob can take a Saturday, and Raymond can take only
    // Bob's Tuesday 01-19 in return. Preferences first, Ann exchanges with
    // Bob (first on the roster) and takes that Tuesday: the run stays. Runs
    // first, Raymond takes the Tuesday and Ann exchanges with Cal instead.
    const exempt = { weekendExempt: true };
    const c = ctx([
      nurse("ann", {
        ...exempt,
        preferences: prefs({ preferredDaysOff: ["Wednesday"] }),
      }),
      nurse("bob"),
      nurse("cal", exempt),
      nurse("raymond", {
        preferences: prefs({ preferredDaysOff: ["Wednesday", "Thursday"] }),
      }),
    ]);
    const input = [
      day("ann", "01-20"),
      day("bob", "01-19"),
      day("cal", "01-21"),
      day("raymond", "01-09"),
      day("raymond", "01-16"),
      day("raymond", "01-23"),
    ];
    const prefsFirst = closingPhase(input, c, FAIR, { goals: ["preferences"] });
    expect(shiftsOf(prefsFirst, "ann")).toEqual(["01-19D"]);
    const thenRuns = closingPhase(prefsFirst, c, FAIR, {
      goals: ["weekendRuns"],
    });
    expect(closingObjectives(thenRuns, c).weekendRuns.staffOver).toBe(1);

    let previous = closingObjectives(input, c);
    const goalsSeen: ClosingGoal[] = [];
    const out = closingPhase(input, c, FAIR, {
      onMove: (goal, objectives) => {
        // Only the kept order's moves are reported.
        expect(compareClosingObjectives(objectives, previous)).toBeLessThan(0);
        previous = objectives;
        goalsSeen.push(goal);
      },
    });
    expect(goalsSeen[0]).toBe("weekendRuns");
    expect(shiftsOf(out, "raymond")).toEqual(["01-09D", "01-19D", "01-23D"]);
    expect(shiftsOf(out, "bob")).toEqual(["01-16D"]);
    expect(shiftsOf(out, "ann")).toEqual(["01-21D"]);
    expect(shiftsOf(out, "cal")).toEqual(["01-20D"]);
    expect(closingObjectives(out, c)).toEqual({
      preferences: { most: 0, total: 0 },
      weekendRuns: { longestOver: 0, staffOver: 0, totalOver: 0 },
      weekendLimit: { most: 0, total: 0 },
      // Saturdays only: nobody holds a Sunday shift to pair them with.
      singleDays: 3,
      quickTurnarounds: { most: 0, total: 0 },
      weekendDaysOff: { most: 0, total: 0 },
      nightsBeforeLeave: { most: 0, total: 0 },
    });
    everyRowPasses(out, c);
  });

  it("the two pursuits are judged by the founder's fairness order first, the closing objectives only on a tie", () => {
    // A: Bob has a quick turnaround (night 01-04, day 01-06). B: Bob has none
    // (day 01-08, 72 hours after the night) but one of Ann's shifts is staff
    // overtime. Preferences and weekends are equal. The closing objectives,
    // which do not see overtime, prefer B (no turnaround); the fairness order
    // prefers A (staff overtime, its first step), and decides. (Until 1.26.0
    // this case was made on the most weekend shifts on one nurse, no longer a
    // step of the order.)
    const c = ctx([nurse("ann"), nurse("bob")]);
    const ann = [day("ann", "01-09"), day("ann", "01-10"), day("ann", "01-23")];
    const a = [...ann, night("bob", "01-04"), day("bob", "01-06")];
    const b = [
      ...ann.slice(0, 2),
      day("ann", "01-23", { isOvertime: true }),
      night("bob", "01-04"),
      day("bob", "01-08"),
    ];
    expect(
      compareClosingObjectives(
        closingObjectives(b, c),
        closingObjectives(a, c),
      ),
    ).toBeLessThan(0);
    expect(compareClosingResults(a, b, c)).toBeLessThan(0);
    expect(compareClosingResults(b, a, c)).toBeGreaterThan(0);
    // Equal on every fairness step: the closing objectives decide.
    const b2 = [...ann, night("bob", "01-04"), day("bob", "01-08")];
    expect(compareClosingResults(b2, a, c)).toBeLessThan(0);
    expect(compareClosingResults(b2, b2, c)).toBe(0);
  });

  it("returns its input itself, and ends, when no move can improve anything", () => {
    // A miss, a run over the maximum and a quick turnaround, on the one nurse
    // of the roster: nobody to exchange with.
    const c = ctx([
      nurse("ann", { preferences: prefs({ preferredDaysOff: ["Wednesday"] }) }),
    ]);
    const input = [
      day("ann", "01-06"),
      night("ann", "01-11"),
      day("ann", "01-13"),
      day("ann", "01-16"),
      day("ann", "01-23"),
      day("ann", "01-30"),
    ];
    expect(closingPhase(input, c, FAIR)).toBe(input);
  });
});
