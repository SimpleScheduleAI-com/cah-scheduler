/**
 * breakWeekendRuns: the last step of every build, which breaks runs of
 * weekends in a row longer than the unit allows by exchanging shifts of the
 * same length between nurses, when every guard holds.
 *
 * Calendar: the period is Monday 2027-01-04 to Sunday 2027-01-31, one 12-hour
 * day shift a day on Med-Surg. Saturdays: 01-09, 01-16, 01-23, 01-30 (and
 * 01-02, the Saturday before the period). Weeks run Monday to Sunday: 01-04,
 * 01-11, 01-18, 01-25. Tuesday 01-26 is in the last week, apart from the
 * Saturdays of a run on 01-09/16/23. The unit allows 2 weekends in a row.
 */
import { describe, it, expect } from "vitest";
import {
  breakWeekendRuns,
  weekendRunObjective,
  type RefusalReason,
} from "@/lib/engine/scheduler/weekend-runs";
import {
  BALANCED,
  COST_OPTIMIZED,
  FAIR,
} from "@/lib/engine/scheduler/weight-profiles";
import { buildStateFrom } from "@/lib/engine/scheduler/understaffed";
import { passesHardRules } from "@/lib/engine/scheduler/eligibility";
import type {
  AssignmentDraft,
  SchedulerContext,
} from "@/lib/engine/scheduler/types";
import type { ShiftInfo, StaffInfo } from "@/lib/engine/rules/types";
import { addDays, isWeekend } from "@/lib/date/week";
import {
  decidingRunRows,
  longestRunByStaff,
  nurseRuns,
  runOutsideRows,
} from "@/lib/engine/scheduler/weekend-run-facts";
import type { FairnessHistory } from "@/lib/history/fairness-history";
import { defaultUnitConfig, makeShift, makeStaff } from "../helpers/context";

const UNIT = "Med-Surg";
const START = "2027-01-04";
const END = "2027-01-31";

function dayShift(date: string): ShiftInfo {
  return makeShift({
    id: `d-${date}`,
    date,
    unit: UNIT,
    requiredStaffCount: 4,
  });
}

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
  for (let d = START; d <= END; d = addDays(d, 1)) shifts.push(dayShift(d));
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
function row(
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

/** A row of another schedule (or just before the period), as the context carries it. */
function outside(
  staffId: string,
  date: string,
  window: "before" | "inside" | "after",
  unit = UNIT,
): AssignmentDraft {
  return {
    ...row(staffId, "01-01"),
    shiftId: `${window === "before" ? "prior" : "outside"}:${staffId}:${date}`,
    date,
    unit,
    outside: true,
    outsideWindow: window,
  };
}

const daysOf = (list: AssignmentDraft[], staffId: string) =>
  list
    .filter((a) => a.staffId === staffId)
    .map((a) => a.date.slice(5))
    .sort();

const weekendsOf = (list: AssignmentDraft[], staffId: string) =>
  daysOf(list, staffId).filter((md) => isWeekend(`2027-${md}`));

/** Every row of the result passes the hard rules against all the others. */
function everyRowPasses(list: AssignmentDraft[], c: SchedulerContext): void {
  for (const a of list) {
    const others = list.filter((x) => x !== a);
    const state = buildStateFrom(others, c.priorAssignments);
    const shift = c.shiftMap.get(a.shiftId)!;
    expect(
      passesHardRules(c.staffMap.get(a.staffId)!, shift, state, c),
      `${a.staffId} on ${a.date}`,
    ).toBe(true);
  }
}

const hoursOf = (list: AssignmentDraft[], staffId: string) =>
  list
    .filter((a) => a.staffId === staffId)
    .reduce((s, a) => s + a.durationHours, 0);

describe("breakWeekendRuns: moves", () => {
  it("two nurses: the nurse on three weekends in a row gives one to a nurse with none and takes her weekday", () => {
    // Raymond / Curtis: Raymond works three Saturdays in a row; Curtis works
    // Tuesday 01-26 and no weekend.
    const c = ctx([nurse("raymond"), nurse("curtis")]);
    const input = [
      row("raymond", "01-09"),
      row("raymond", "01-16"),
      row("raymond", "01-23"),
      row("curtis", "01-26"),
    ];
    const out = breakWeekendRuns(input, c, BALANCED);
    expect(weekendRunObjective(input, c).staffOver).toBe(1);
    expect(weekendRunObjective(out, c)).toEqual({
      longestOver: 0,
      staffOver: 0,
      totalOver: 0,
    });
    // Raymond keeps two weekends that are not in a row with a third, and takes Tuesday.
    expect(weekendsOf(out, "raymond")).toHaveLength(2);
    expect(daysOf(out, "raymond")).toContain("01-26");
    expect(weekendsOf(out, "curtis")).toHaveLength(1);
    expect(hoursOf(out, "raymond")).toBe(36);
    expect(hoursOf(out, "curtis")).toBe(12);
    everyRowPasses(out, c);
  });

  it("breaks a run of four with one exchange, in the middle", () => {
    // Hector / Renee: four Saturdays in a row; one weekend taken out of the
    // middle leaves runs of 1 and 2 (or 2 and 1).
    const c = ctx([nurse("hector"), nurse("renee")]);
    const input = [
      row("hector", "01-09"),
      row("hector", "01-16"),
      row("hector", "01-23"),
      row("hector", "01-30"),
      row("renee", "01-26"),
    ];
    const out = breakWeekendRuns(input, c, BALANCED);
    expect(weekendRunObjective(out, c).staffOver).toBe(0);
    expect(weekendsOf(out, "hector")).toHaveLength(3);
    const given = ["01-09", "01-16", "01-23", "01-30"].filter(
      (d) => !weekendsOf(out, "hector").includes(d),
    );
    expect(given).toHaveLength(1);
    expect(["01-16", "01-23"]).toContain(given[0]);
    everyRowPasses(out, c);
  });

  it("three nurses: a rotation, keeping the charge place on a charge nurse", () => {
    // Laura (not charge) works three Saturdays. Denise (charge) holds only the
    // charge place on Wednesday 01-13; Laura cannot take a charge place.
    // Marcus (charge, weekend-exempt) holds Monday 01-11 and cannot take a
    // weekend. Laura's Saturday 01-16 goes to Denise, Denise's charge
    // Wednesday to Marcus, Marcus's Monday to Laura.
    const charge = { isChargeNurseQualified: true, icuCompetencyLevel: 5 };
    const c = ctx([
      nurse("laura"),
      nurse("denise", charge),
      nurse("marcus", { ...charge, weekendExempt: true }),
    ]);
    const input = [
      row("laura", "01-09"),
      row("laura", "01-16"),
      row("laura", "01-23"),
      row("denise", "01-13", { isChargeNurse: true }),
      row("marcus", "01-11"),
    ];
    const out = breakWeekendRuns(input, c, BALANCED);
    expect(weekendRunObjective(out, c).staffOver).toBe(0);
    expect(daysOf(out, "laura")).toEqual(["01-09", "01-11", "01-23"]);
    expect(daysOf(out, "denise")).toEqual(["01-16"]);
    expect(daysOf(out, "marcus")).toEqual(["01-13"]);
    const wed = out.find((a) => a.date === "2027-01-13")!;
    expect(wed.isChargeNurse).toBe(true);
    expect(out.some((a) => a.staffId === "laura" && a.isChargeNurse)).toBe(
      false,
    );
    everyRowPasses(out, c);
  });

  it("a weekend for a weekend: the partner's shift may be on a weekend the nurse already works", () => {
    // The founder's Med-Surg shape (Raymond / Curtis, 2026-12-13): Raymond
    // works three Saturdays in a row; Curtis works only Sunday 01-24, the
    // Sunday of a weekend Raymond already works. Curtis has no weekday shift
    // to give. Curtis takes Raymond's Saturday 01-16; Raymond takes Curtis's
    // Sunday 01-24. Raymond's weekends become 01-09 and 01-23/24 (no run over
    // 2); Curtis keeps one weekend.
    const c = ctx([nurse("raymond"), nurse("curtis")]);
    const input = [
      row("raymond", "01-09"),
      row("raymond", "01-16"),
      row("raymond", "01-23"),
      row("curtis", "01-24"),
    ];
    const out = breakWeekendRuns(input, c, FAIR);
    expect(weekendRunObjective(out, c)).toEqual({
      longestOver: 0,
      staffOver: 0,
      totalOver: 0,
    });
    expect(daysOf(out, "raymond")).toEqual(["01-09", "01-23", "01-24"]);
    expect(daysOf(out, "curtis")).toEqual(["01-16"]);
    everyRowPasses(out, c);
  });

  it("a weekend for a weekend in a rotation: the nurse may take a weekend shift from the second partner", () => {
    // Laura (not charge) works three Saturdays. Denise (charge) holds only the
    // charge place on Wednesday 01-13, which Laura cannot take. Marcus
    // (charge) holds only Sunday 01-24, of a weekend Laura already works, and
    // is on leave on 01-16 (so no direct exchange with Laura). Laura's
    // Saturday 01-16 goes to Denise, Denise's charge Wednesday to Marcus,
    // Marcus's Sunday to Laura.
    const charge = { isChargeNurseQualified: true, icuCompetencyLevel: 5 };
    const c = ctx(
      [nurse("laura"), nurse("denise", charge), nurse("marcus", charge)],
      {
        staffLeaves: [
          {
            staffId: "marcus",
            startDate: "2027-01-16",
            endDate: "2027-01-16",
            status: "approved",
          },
        ],
      },
    );
    const input = [
      row("laura", "01-09"),
      row("laura", "01-16"),
      row("laura", "01-23"),
      row("denise", "01-13", { isChargeNurse: true }),
      row("marcus", "01-24"),
    ];
    const out = breakWeekendRuns(input, c, FAIR);
    expect(weekendRunObjective(out, c).staffOver).toBe(0);
    expect(daysOf(out, "laura")).toEqual(["01-09", "01-23", "01-24"]);
    expect(out.some((a) => a.staffId === "laura" && a.isChargeNurse)).toBe(
      false,
    );
    everyRowPasses(out, c);
  });

  it("an agency nurse may take the weekend and give the staff nurse her weekday", () => {
    const c = ctx([
      nurse("ray"),
      nurse("agency1", { employmentType: "agency", fte: 0, homeUnit: null }),
    ]);
    const input = [
      row("ray", "01-09"),
      row("ray", "01-16"),
      row("ray", "01-23"),
      row("agency1", "01-26"),
    ];
    const out = breakWeekendRuns(input, c, FAIR);
    expect(weekendRunObjective(out, c).staffOver).toBe(0);
    expect(weekendsOf(out, "agency1")).toHaveLength(1);
    expect(daysOf(out, "ray")).toContain("01-26");
    everyRowPasses(out, c);
  });

  it("counts a weekend worked just before the period", () => {
    // Sat 01-02 is in the 7 days before the period: with 01-09 and 01-16 it
    // makes three in a row.
    const c = ctx([nurse("n"), nurse("p")], {
      priorAssignments: [outside("n", "2027-01-02", "before")],
    });
    const input = [row("n", "01-09"), row("n", "01-16"), row("p", "01-26")];
    expect(weekendRunObjective(input, c).staffOver).toBe(1);
    const out = breakWeekendRuns(input, c, BALANCED);
    expect(weekendRunObjective(out, c).staffOver).toBe(0);
    expect(weekendsOf(out, "n")).toHaveLength(1);
    everyRowPasses(out, c);
  });

  it("counts a weekend worked in another unit's schedule, and never moves it", () => {
    // Sat 01-16 is in the ICU's schedule; with 01-09 and 01-23 here, three in a row.
    const icuShift = outside("n", "2027-01-16", "inside", "ICU");
    const c = ctx([nurse("n", { crossTrainedUnits: ["ICU"] }), nurse("p")], {
      priorAssignments: [icuShift],
    });
    const input = [row("n", "01-09"), row("n", "01-23"), row("p", "01-26")];
    expect(weekendRunObjective(input, c).staffOver).toBe(1);
    const out = breakWeekendRuns(input, c, BALANCED);
    expect(weekendRunObjective(out, c).staffOver).toBe(0);
    expect(weekendsOf(out, "n")).toHaveLength(1);
    expect(c.priorAssignments).toEqual([icuShift]);
    everyRowPasses(out, c);
  });

  it("leaves a per-diem nurse's run alone: per-diem staff are not limited", () => {
    const c = ctx(
      [nurse("prn", { employmentType: "per_diem", fte: 0 }), nurse("p")],
      {
        prnAvailability: [
          {
            staffId: "prn",
            availableDates: [
              "2027-01-09",
              "2027-01-16",
              "2027-01-23",
              "2027-01-26",
            ],
          },
        ],
      },
    );
    const input = [
      row("prn", "01-09"),
      row("prn", "01-16"),
      row("prn", "01-23"),
      row("p", "01-26"),
    ];
    expect(weekendRunObjective(input, c).staffOver).toBe(0);
    expect(breakWeekendRuns(input, c, BALANCED)).toEqual(input);
  });

  it("returns the schedule unchanged when nobody is over the maximum", () => {
    const c = ctx([nurse("a"), nurse("b")]);
    const input = [
      row("a", "01-09"),
      row("a", "01-16"),
      row("a", "01-30"),
      row("b", "01-23"),
      row("b", "01-26"),
    ];
    // The input itself: nothing copied, nothing recomputed.
    expect(breakWeekendRuns(input, c, FAIR)).toBe(input);
  });

  it("ends, unchanged, when no move is possible", () => {
    const c = ctx([nurse("alone")]);
    const input = [
      row("alone", "01-09"),
      row("alone", "01-16"),
      row("alone", "01-23"),
      row("alone", "01-30"),
    ];
    expect(breakWeekendRuns(input, c, FAIR)).toEqual(input);
  });

  it("takes a move only when the objective strictly improves, so it always ends", () => {
    // Two nurses over the maximum and partners for both: each accepted move
    // must leave a strictly better (longest over, staff over, total over).
    const c = ctx([nurse("a"), nurse("b"), nurse("p"), nurse("q")]);
    const input = [
      ...["01-09", "01-16", "01-23", "01-30"].map((d) => row("a", d)),
      ...["01-09", "01-16", "01-23"].map((d) => row("b", d)),
      row("p", "01-26"),
      row("q", "01-27"),
      row("q", "01-05"),
    ];
    const seen: ReturnType<typeof weekendRunObjective>[] = [
      weekendRunObjective(input, c),
    ];
    const out = breakWeekendRuns(input, c, BALANCED, {
      onMove: (o) => seen.push(o),
    });
    expect(seen.length).toBeGreaterThan(1);
    for (let i = 1; i < seen.length; i++) {
      const [p, n] = [seen[i - 1], seen[i]];
      const lower =
        n.longestOver - p.longestOver ||
        n.staffOver - p.staffOver ||
        n.totalOver - p.totalOver;
      expect(lower).toBeLessThan(0);
    }
    expect(seen[seen.length - 1]).toEqual(weekendRunObjective(out, c));
  });

  it("under the cost policy it still exchanges when dollars do not change", () => {
    const c = ctx([nurse("n"), nurse("p")], {
      hourlyRates: new Map([
        ["n", 40],
        ["p", 50],
      ]),
    });
    const input = [
      row("n", "01-09"),
      row("n", "01-16"),
      row("n", "01-23"),
      row("p", "01-26"),
    ];
    const out = breakWeekendRuns(input, c, COST_OPTIMIZED);
    expect(weekendRunObjective(out, c).staffOver).toBe(0);
  });
});

/** The result, and the guards that refused a move. */
function refusals(
  input: AssignmentDraft[],
  c: SchedulerContext,
): { out: AssignmentDraft[]; reasons: Set<RefusalReason> } {
  const reasons = new Set<RefusalReason>();
  const out = breakWeekendRuns(input, c, FAIR, {
    onRefused: (_, r) => reasons.add(r),
  });
  return { out, reasons };
}

describe("breakWeekendRuns: guards (each case has one obstacle; without its guard the move would be taken)", () => {
  const runOfThree = (partner: string, ...extra: AssignmentDraft[]) => [
    row("n", "01-09"),
    row("n", "01-16"),
    row("n", "01-23"),
    row(partner, "01-26"),
    ...extra,
  ];

  it("hard rule: a partner on approved leave over the three weekends takes none", () => {
    const c = ctx([nurse("n"), nurse("p")], {
      staffLeaves: [
        {
          staffId: "p",
          startDate: "2027-01-08",
          endDate: "2027-01-24",
          status: "approved",
        },
      ],
    });
    const input = runOfThree("p");
    const { out, reasons } = refusals(input, c);
    expect(out).toEqual(input);
    expect(reasons).toContain("hard rule");
  });

  it("overtime: no partner's hours over 40 in a week may rise", () => {
    // The agency nurse already works 36 hours on the ICU's schedule in each
    // week holding one of the three Saturdays; any of them would be her
    // fourth shift (48 hours). Agency has no contract week, so only the
    // overtime guard stands.
    const busy = [
      "01-04",
      "01-05",
      "01-06",
      "01-11",
      "01-12",
      "01-13",
      "01-18",
      "01-19",
      "01-20",
    ];
    const c = ctx(
      [
        nurse("n"),
        nurse("ag", { employmentType: "agency", fte: 0, homeUnit: null }),
      ],
      {
        priorAssignments: busy.map((d) =>
          outside("ag", `2027-${d}`, "inside", "ICU"),
        ),
      },
    );
    const input = runOfThree("ag");
    const { out, reasons } = refusals(input, c);
    expect(out).toEqual(input);
    expect(reasons).toContain("overtime");
  });

  it("contract week: no week is pushed above a nurse's contract", () => {
    // A 0.6 FTE nurse (24 hours a week) already holds 24 hours on the ICU's
    // schedule in each week holding one of the Saturdays.
    const busy = ["01-04", "01-06", "01-11", "01-13", "01-18", "01-20"];
    const c = ctx(
      [nurse("n"), nurse("p", { fte: 0.6, crossTrainedUnits: ["ICU"] })],
      {
        priorAssignments: busy.map((d) =>
          outside("p", `2027-${d}`, "inside", "ICU"),
        ),
      },
    );
    const input = runOfThree("p");
    const { out, reasons } = refusals(input, c);
    expect(out).toEqual(input);
    expect(reasons).toContain("contract week");
  });

  it("unmet preferences: no nurse may end with more", () => {
    const c = ctx([
      nurse("n"),
      nurse("p", {
        preferences: {
          preferredShift: "any",
          maxHoursPerWeek: 40,
          maxConsecutiveDays: 5,
          preferredDaysOff: [],
          avoidWeekends: true,
        },
      }),
    ]);
    const input = runOfThree("p");
    const { out, reasons } = refusals(input, c);
    expect(out).toEqual(input);
    expect(reasons).toContain("preferences");
  });

  it("a weekend-exempt nurse never takes a weekend shift", () => {
    const c = ctx([nurse("n"), nurse("p", { weekendExempt: true })]);
    const input = runOfThree("p");
    const { out, reasons } = refusals(input, c);
    expect(out).toEqual(input);
    expect(reasons).toContain("weekend-exempt");
  });

  it("a weekend-exempt nurse over the maximum is never given a partner's weekend shift (the weekend-for-weekend offer)", () => {
    // Raymond is weekend-exempt but works three Saturdays in a row (a last
    // resort earlier in the build). Curtis's only shift is Sunday 01-24, of a
    // weekend Raymond already works: the exchange would hand Raymond a
    // weekend shift, which an exempt nurse never takes.
    const c = ctx([nurse("raymond", { weekendExempt: true }), nurse("curtis")]);
    const input = [
      row("raymond", "01-09"),
      row("raymond", "01-16"),
      row("raymond", "01-23"),
      row("curtis", "01-24"),
    ];
    const { out, reasons } = refusals(input, c);
    expect(out).toEqual(input);
    expect(reasons).toContain("weekend-exempt");
  });

  it("no partner is pushed over the maximum", () => {
    // n works four Saturdays in a row. p works Saturdays 01-09 and 01-23 and
    // is on leave over 01-30. The only weekend p can take is 01-16, which
    // fixes n (runs of 1 and 2) but gives p three in a row: refused, though
    // the objective alone would take it (longest over 2 -> 1).
    const c = ctx([nurse("n"), nurse("p")], {
      staffLeaves: [
        {
          staffId: "p",
          startDate: "2027-01-29",
          endDate: "2027-01-31",
          status: "approved",
        },
      ],
    });
    const input = [
      ...["01-09", "01-16", "01-23", "01-30"].map((d) => row("n", d)),
      row("p", "01-09"),
      row("p", "01-23"),
      row("p", "01-26"),
    ];
    const { out, reasons } = refusals(input, c);
    expect(out).toEqual(input);
    expect(reasons).toContain("partner's run");
  });

  it("a partner already over the maximum is never given more weekends over it", () => {
    // n works Saturdays 01-09, 01-16, 01-23 (three in a row). p works 01-02
    // (before the period) and 01-09 (two in a row), and 01-30 with 02-06,
    // 02-13 and 02-20 of the next schedules (four in a row, already over).
    // n gives 01-16 to p and takes p's Tuesday 01-26: n is fixed, p's longest
    // run stays 4, but p's first run becomes three, so her weekends over the
    // maximum rise from 2 to 3. The objective improves ((2, 2, 3) ->
    // (2, 1, 3)); the guard refuses. n is on leave over 01-30 so that she
    // cannot take p's Saturday instead.
    const c = ctx([nurse("n"), nurse("p")], {
      priorAssignments: [
        outside("p", "2027-01-02", "before"),
        outside("p", "2027-02-06", "after"),
        outside("p", "2027-02-13", "after"),
        outside("p", "2027-02-20", "after"),
      ],
      staffLeaves: [
        {
          staffId: "n",
          startDate: "2027-01-30",
          endDate: "2027-01-31",
          status: "approved",
        },
      ],
    });
    const input = [
      row("n", "01-09"),
      row("n", "01-16"),
      row("n", "01-23"),
      row("p", "01-09"),
      row("p", "01-30"),
      row("p", "01-26"),
    ];
    expect(weekendRunObjective(input, c)).toEqual({
      longestOver: 2,
      staffOver: 2,
      totalOver: 3,
    });
    const { out, reasons } = refusals(input, c);
    expect(out).toEqual(input);
    expect(reasons).toContain("partner's run");
  });

  it("a partner already over the maximum is never given a longer run", () => {
    // n: Saturday 01-02 (before the period) and 01-09 to 01-30, five in a
    // row. p: 01-09, then 01-23, 01-30 and Saturday 02-06 of the next
    // schedule (three in a row, already over). n can give only 01-16 (p works
    // the others): n's runs become 2 and 2, but p's becomes five. The
    // objective improves ((3, 2, 4) -> (3, 1, 3)); the guard refuses.
    const c = ctx([nurse("n"), nurse("p")], {
      priorAssignments: [
        outside("n", "2027-01-02", "before"),
        outside("p", "2027-02-06", "after"),
      ],
    });
    const input = [
      ...["01-09", "01-16", "01-23", "01-30"].map((d) => row("n", d)),
      row("p", "01-09"),
      row("p", "01-23"),
      row("p", "01-30"),
      row("p", "01-26"),
    ];
    expect(weekendRunObjective(input, c)).toEqual({
      longestOver: 3,
      staffOver: 2,
      totalOver: 4,
    });
    const { out, reasons } = refusals(input, c);
    expect(out).toEqual(input);
    expect(reasons).toContain("partner's run");
  });

  it("weekend ceiling: no nurse ends with more weekends than the most any regular nurse of her role had", () => {
    // Counted in weekends since 1.26.0 (Saturday + Sunday one weekend). Six
    // weeks to 14 February, the unit's limit raised to 5 so that only the
    // ceiling is at work. n works 3 weekends (her run); p works 3 (both days
    // of the weekends of 01-09, 01-30 and 02-13). Taking 01-16 or 01-23
    // keeps p's runs within 2 but gives her a fourth weekend, above the most
    // before (3): refused. n is on leave on p's other weekend days, so that
    // she cannot take one of them instead (a weekend for a weekend).
    const shifts: ShiftInfo[] = [];
    for (let d = START; d <= "2027-02-14"; d = addDays(d, 1))
      shifts.push(dayShift(d));
    const c = ctx([nurse("n"), nurse("p")], {
      shifts,
      shiftMap: new Map(shifts.map((s) => [s.id, s])),
      unitConfig: {
        ...defaultUnitConfig,
        name: UNIT,
        maxConsecutiveWeekends: 2,
        weekendShiftsRequired: 5,
      },
      staffLeaves: [
        {
          staffId: "n",
          startDate: "2027-01-10",
          endDate: "2027-01-10",
          status: "approved",
        },
        {
          staffId: "n",
          startDate: "2027-01-30",
          endDate: "2027-01-31",
          status: "approved",
        },
        {
          staffId: "n",
          startDate: "2027-02-13",
          endDate: "2027-02-14",
          status: "approved",
        },
      ],
    });
    const input = runOfThree(
      "p",
      row("p", "01-09"),
      row("p", "01-10"),
      row("p", "01-30"),
      row("p", "01-31"),
      row("p", "02-13"),
      row("p", "02-14"),
    );
    const { out, reasons } = refusals(input, c);
    expect(out).toEqual(input);
    expect(reasons).toContain("weekend ceiling");
    // What blocks the run: each move counted once, the moves that would have
    // broken it named with their guard. Giving p 01-16 or 01-23 for her
    // Tuesday is refused by the ceiling; taking p's own weekend days instead
    // is refused by n's leave (a hard rule). A summary of what blocks a run
    // must name those, not the guard refused most often.
    const helpful = new Map<string, RefusalReason>();
    breakWeekendRuns(input, c, FAIR, {
      onRefused: (_, r, move) => {
        if (move?.helps) helpful.set(move.key, r);
      },
    });
    const byGuard = (r: RefusalReason) =>
      [...helpful].filter(([, x]) => x === r).map(([k]) => k);
    // Since 1.26.0 the weekend guards are read before the hard rules (they
    // cost little and refuse most moves), so a move both would refuse is
    // named by the ceiling. Pinned exactly (measured 2026-12-19): 14 moves,
    // every one named by the ceiling: each of 01-16 and 01-23 given to p for
    // any of her six other shifts (12), and p's Sunday 01-10 for either (2).
    // The moves that n's leave would also refuse (p's weekend days of 01-30
    // and 02-13) are among them, so "hard rule" no longer appears.
    expect(byGuard("weekend ceiling")).toHaveLength(14);
    expect(new Set(helpful.values())).toEqual(new Set(["weekend ceiling"]));
  });
});

/** What earlier schedules say, for `ctx`: each nurse's weekends before the period. */
function record(
  weekends: Record<string, string[]>,
  before = START,
): FairnessHistory {
  return {
    before,
    from: addDays(before, -182),
    schedulesRead: [],
    earlierWeekends: new Map(
      Object.entries(weekends).map(([id, w]) => [id, new Set(w)]),
    ),
    available: new Map(),
  };
}

describe("runs that begin in an earlier schedule (1.34.0)", () => {
  const runOf = (earlier: string[], own: string[], before = START) => {
    const outsideRows = runOutsideRows([], record({ n: earlier }, before));
    return nurseRuns(new Set(own), new Set(outsideRows.map((r) => r.date)), 2);
  };

  it("runOutsideRows without a record returns the outside rows unchanged", () => {
    const rows = [outside("n", "2027-01-02", "before")];
    expect(runOutsideRows(rows, undefined)).toEqual(rows);
  });

  it("with a record, the rows before the start give way to it; the others stay", () => {
    const rows = [
      // An abandoned draft's weekend: the record does not hold it.
      outside("n", "2027-01-02", "before"),
      outside("n", "2027-01-16", "inside", "ICU"),
      outside("n", "2027-02-06", "after"),
    ];
    const datesOf = (weekends: string[]) =>
      decidingRunRows({
        priorAssignments: rows,
        fairnessHistory: record({ n: weekends }),
      })
        .map((r) => r.date)
        .sort();
    expect(datesOf([])).toEqual(["2027-01-16", "2027-02-06"]);
    expect(datesOf(["2026-12-26", "2027-01-02"])).toEqual([
      "2026-12-26",
      "2027-01-02",
      "2027-01-16",
      "2027-02-06",
    ]);
    // The figures look back only: the later schedule's weekend is not theirs.
    expect(runOutsideRows(rows, record({ n: [] })).map((r) => r.date)).toEqual([
      "2027-01-16",
    ]);
  });

  it("at the limit, one over and two over across the start: the count is not capped", () => {
    const back = ["2027-01-02", "2026-12-26", "2026-12-19"];
    for (const [n, longest, totalOver] of [
      [1, 2, 0],
      [2, 3, 1],
      [3, 4, 2],
    ])
      expect(runOf(back.slice(0, n), ["2027-01-09"])).toEqual({
        longest,
        longestOver: Math.max(0, longest - 2),
        totalOver,
      });
  });

  it("a weekend off before the start, or a week no schedule covers, ends the run", () => {
    expect(runOf(["2026-12-19", "2026-12-26"], ["2027-01-09"]).longest).toBe(1);
  });

  it("a weekend the start splits is one weekend", () => {
    const sunday = "2027-01-10";
    // Saturday 01-09 in the earlier schedule, Sunday 01-10 (weekend 01-09) here.
    expect(runOf(["2027-01-09"], ["2027-01-09"], sunday).longest).toBe(1);
    expect(
      runOf(["2027-01-02", "2027-01-09"], ["2027-01-09", "2027-01-16"], sunday),
    ).toEqual({ longest: 3, longestOver: 1, totalOver: 1 });
    // She worked only the Sunday of it: the run still joins through it.
    expect(
      runOf(["2026-12-26", "2027-01-02"], ["2027-01-09"], sunday).longest,
    ).toBe(3);
  });

  it("the weekend repair moves the shift that would make three in a row across the start", () => {
    const input = [
      row("n", "01-09"),
      row("n", "01-14"),
      row("other", "01-05"),
      row("other", "01-19"),
    ];
    const staff = [nurse("n"), nurse("other")];
    const c = ctx(staff, {
      fairnessHistory: record({ n: ["2026-12-26", "2027-01-02"] }),
    });
    expect(weekendRunObjective(input, c).staffOver).toBe(1);
    const out = breakWeekendRuns(input, c, FAIR);
    expect(weekendRunObjective(out, c).staffOver).toBe(0);
    expect(weekendsOf(out, "n")).toEqual([]);
    expect(weekendsOf(out, "other")).toEqual(["01-09"]);
    // Without the record nothing is wrong and nothing moves.
    expect(breakWeekendRuns(input, ctx(staff), FAIR)).toBe(input);
  });

  it("nobody free to take it: the shift stays filled and the run stays counted", () => {
    const input = [row("n", "01-09")];
    const c = ctx([nurse("n")], {
      fairnessHistory: record({ n: ["2026-12-26", "2027-01-02"] }),
    });
    expect(breakWeekendRuns(input, c, FAIR)).toBe(input);
    expect(weekendRunObjective(input, c)).toEqual({
      longestOver: 1,
      staffOver: 1,
      totalOver: 1,
    });
  });

  it("longestRunByStaff names the weekends and which are elsewhere", () => {
    const own = [row("n", "01-09"), row("n", "01-23"), row("idle", "01-05")];
    const runs = longestRunByStaff(
      own,
      runOutsideRows([], record({ n: ["2027-01-02"] })),
      () => true,
    );
    expect([...runs]).toEqual([
      [
        "n",
        { weekends: ["2027-01-02", "2027-01-09"], elsewhere: ["2027-01-02"] },
      ],
    ]);
  });
});
