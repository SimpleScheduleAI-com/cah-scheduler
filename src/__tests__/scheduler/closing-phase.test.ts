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
import { addDays } from "@/lib/date/week";
import { defaultUnitConfig, makeShift, makeStaff } from "../helpers/context";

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
): { out: AssignmentDraft[]; reasons: Set<RefusalReason> } {
  const reasons = new Set<RefusalReason>();
  const out = closingPhase(input, c, FAIR, {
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
    // holds three weekend shifts, all charge places Cara cannot take, so the
    // weekend-shift ceiling (3) leaves room for Cara's third.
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
      ...["01-09", "01-10", "01-24"].map((d) =>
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
      quickTurnarounds: { most: 0, total: 0 },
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
      quickTurnarounds: { most: 0, total: 0 },
    });
    everyRowPasses(out, c);
  });

  it("the two pursuits are judged by the founder's fairness order first, the closing objectives only on a tie", () => {
    // A: Ann holds 3 weekend shifts and Bob a quick turnaround (night 01-04,
    // day 01-06). B: Ann holds 4 weekend shifts and Bob none (day 01-08, 72
    // hours after the night). Unmet preferences and runs are equal. The
    // closing objectives prefer B (no turnaround); the fairness order prefers
    // A (most weekend shifts on one nurse, 3 against 4), and decides.
    const c = ctx([nurse("ann"), nurse("bob")]);
    const a = [
      day("ann", "01-09"),
      day("ann", "01-10"),
      day("ann", "01-23"),
      night("bob", "01-04"),
      day("bob", "01-06"),
    ];
    const b = [
      day("ann", "01-09"),
      day("ann", "01-10"),
      day("ann", "01-23"),
      day("ann", "01-24"),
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
    const a2 = [...a.slice(0, 3), day("ann", "01-24"), ...a.slice(3)];
    expect(compareClosingResults(b, a2, c)).toBeLessThan(0);
    expect(compareClosingResults(a2, a2, c)).toBe(0);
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
