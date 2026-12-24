/**
 * Holidays over a rolling twelve months (1.36.0): which days are one holiday,
 * the window, the record, a nurse's fair number, and what
 * the holiday exchange, the flag and the words make of it. Calendar: Monday
 * 2026-11-30 to Sunday 2026-12-27; the record holds November, with Thanksgiving
 * on the 26th.
 */
import { describe, expect, it } from "vitest";
import { holidayFairnessRule } from "@/lib/engine/rules/weekend-holiday-fairness";
import type { StaffInfo, StaffLeaveInfo } from "@/lib/engine/rules/types";
import { exchangeHolidays } from "@/lib/engine/scheduler/closing-phase";
import {
  holidayExchangeRefusal,
  withExchangeRefusal,
} from "@/lib/engine/scheduler/holiday-exchange-step";
import {
  holidayCounts,
  holidayFacts,
  holidayNumbers,
  holidayShareFigures,
  holidaysWorkedByStaff,
} from "@/lib/engine/scheduler/holiday-share";
import type {
  AssignmentDraft,
  SchedulerContext,
} from "@/lib/engine/scheduler/types";
import { buildFairnessHistory } from "@/lib/history/fairness-history";
import {
  buildHolidayHistory,
  holidayWindowStart,
} from "@/lib/history/holiday-history";
import type { HistorySchedule } from "@/lib/history/record-schedules";
import { holidaysOf } from "@/lib/holidays/holiday-groups";
import { holidayShareWords } from "@/lib/scenarios/variant-wording";
import {
  defaultUnitConfig,
  makeAssignment,
  makeContext,
  makeShift,
  makeStaff,
} from "../helpers/context";
import { addDays } from "@/lib/date/week";

const UNIT = "Med-Surg";
const START = "2026-11-30";
const END = "2026-12-27";
const LIST = [
  { date: "2025-11-27", name: "Thanksgiving" },
  { date: "2025-12-24", name: "Christmas Eve" },
  { date: "2025-12-25", name: "Christmas Day" },
  { date: "2026-01-01", name: "New Year's Day" },
  { date: "2026-11-26", name: "Thanksgiving" },
  { date: "2026-12-24", name: "Christmas Eve" },
  { date: "2026-12-25", name: "Christmas Day" },
  { date: "2027-01-01", name: "New Year's Day" },
];
const THANKSGIVING = "2026-11-26";
const EVE = "2026-12-24";
const DAY = "2026-12-25";

const nurse = (id: string, over: Partial<StaffInfo> = {}): StaffInfo =>
  makeStaff({
    id,
    firstName: id,
    lastName: "N",
    homeUnit: UNIT,
    isActive: true,
    ...over,
  });
const past = (
  id: string,
  startDate: string,
  endDate: string,
  over: Partial<HistorySchedule> = {},
): HistorySchedule =>
  ({
    id,
    name: id,
    unit: UNIT,
    startDate,
    endDate,
    status: "published",
    publishedAt: `${startDate}T00:00:00.000Z`,
    createdAt: `${startDate}T00:00:00.000Z`,
    isEmpty: false,
    ...over,
  }) as unknown as HistorySchedule;
const NOVEMBER = past("nov", "2026-11-02", "2026-11-29");
const LAST_WINTER = past("winter", "2025-11-24", "2026-01-04");
const scheduleOn = (date: string) => (date < "2026-06-01" ? "winter" : "nov");
const leave = (staffId: string, startDate: string, endDate: string) =>
  ({ staffId, startDate, endDate, status: "approved" }) as StaffLeaveInfo;

/** `worked`: earlier dates each nurse worked; null: no earlier schedule. */
function world(
  staff: StaffInfo[],
  worked: Record<string, string[]> | null,
  leaves: StaffLeaveInfo[] = [],
  schedules = [NOVEMBER],
): SchedulerContext {
  const target = { id: "s1", unit: UNIT, startDate: START, endDate: END };
  const shifts = [];
  for (let d = START; d <= END; d = addDays(d, 1))
    shifts.push(
      makeShift({ id: `d-${d}`, date: d, unit: UNIT, requiredStaffCount: 1 }),
    );
  const rows = Object.entries(worked ?? {}).flatMap(([staffId, dates]) =>
    dates.map((date) => ({
      staffId,
      date,
      scheduleId: scheduleOn(date),
      unit: UNIT,
    })),
  );
  const past = worked ? schedules : [];
  return {
    scheduleId: "s1",
    shifts,
    shiftMap: new Map(shifts.map((s) => [s.id, s])),
    staffList: staff,
    staffMap: new Map(staff.map((s) => [s.id, s])),
    prnAvailability: [],
    staffLeaves: leaves,
    unitConfig: { ...defaultUnitConfig, name: UNIT },
    scheduleUnit: UNIT,
    publicHolidays: LIST.filter((h) => h.date >= START && h.date <= END),
    fairnessHistory: {
      ...buildFairnessHistory(target, past, rows, staff, leaves),
      holidays: buildHolidayHistory(target, LIST, past, rows, staff, leaves),
    },
  };
}
const on = (
  staffId: string,
  dates: string[],
  isChargeNurse = false,
): AssignmentDraft[] =>
  dates.map((date) => ({
    shiftId: `d-${date}`,
    staffId,
    date,
    shiftType: "day",
    startTime: "07:00",
    endTime: "19:00",
    durationHours: 12,
    unit: UNIT,
    isChargeNurse,
    isOvertime: false,
    isFloat: false,
    floatFromUnit: null,
  }));
const countsOf = (rows: AssignmentDraft[], c: SchedulerContext) =>
  holidayCounts(holidayFacts(c), holidaysWorkedByStaff(rows, c));
const who = (rows: AssignmentDraft[], date: string) =>
  rows.filter((r) => r.date === date).map((r) => r.staffId);

describe("which days are one holiday, and the window", () => {
  it("Christmas Eve and Christmas Day are one; two of the same name in two years are two", () => {
    expect(holidaysOf(LIST).map((h) => [h.key, h.days.length])).toEqual([
      ["2025-11-27", 1],
      ["Christmas 2025", 2],
      ["2026-01-01", 1],
      ["2026-11-26", 1],
      ["Christmas 2026", 2],
      ["2027-01-01", 1],
    ]);
  });

  it("is the twelve months that end on the schedule's last day", () => {
    expect(holidayWindowStart("2027-01-10")).toBe("2026-01-11");
    expect(holidayWindowStart("2028-02-29")).toBe("2027-03-01");
  });

  it("a schedule over New Year counts this New Year's Day and not the one twelve months before", () => {
    const target = {
      id: "s1",
      unit: UNIT,
      startDate: "2026-12-14",
      endDate: "2027-01-10",
    };
    const rows = [
      { staffId: "a", date: "2026-01-01", scheduleId: "winter", unit: UNIT },
      { staffId: "a", date: THANKSGIVING, scheduleId: "nov", unit: UNIT },
    ];
    const h = buildHolidayHistory(target, LIST, [LAST_WINTER, NOVEMBER], rows, [
      nurse("a"),
    ]);
    expect(h.worked.get("a")).toEqual(new Set([THANKSGIVING]));
    // She worked it the last time, which only settles a tie.
    expect(h.lastTime.get("2027-01-01")).toEqual(new Set(["a"]));
  });

  it("two Thanksgivings within twelve months are two holidays", () => {
    const target = {
      id: "s1",
      unit: UNIT,
      startDate: "2026-11-20",
      endDate: THANKSGIVING,
    };
    const a = nurse("a");
    const rows = [
      { staffId: "a", date: "2025-11-27", scheduleId: "winter", unit: UNIT },
    ];
    const context = makeContext({
      staffMap: new Map([["a", a]]),
      scheduleUnit: UNIT,
      publicHolidays: [{ date: THANKSGIVING, name: "Thanksgiving" }],
      fairnessHistory: {
        ...buildFairnessHistory(target, [LAST_WINTER], rows, [a]),
        holidays: buildHolidayHistory(target, LIST, [LAST_WINTER], rows, [a]),
      },
    });
    const facts = holidayFacts(context);
    const counts = holidayCounts(
      facts,
      new Map([["a", new Set([THANKSGIVING])]]),
    );
    expect(counts.get("a")!.worked).toBe(2);
  });
});

describe("the record", () => {
  it("reads real schedules only: an archived draft that was never posted does not count", () => {
    const draft = past("nov", "2026-11-02", "2026-11-29", {
      status: "archived",
      publishedAt: null,
    } as Partial<HistorySchedule>);
    const c = world([nurse("a")], { a: [THANKSGIVING] }, [], [draft]);
    expect(countsOf([], c).get("a")!.worked).toBe(0);
  });

  it("a holiday on her leave or before her hire date is not one she had", () => {
    const c = world(
      [
        nurse("a"),
        nurse("b"),
        nurse("l"),
        nurse("new", { hireDate: "2026-11-30" }),
      ],
      { a: [THANKSGIVING] },
      [leave("l", "2026-11-23", "2026-11-29")],
    );
    const counts = countsOf([], c);
    // One Thanksgiving between the two who could have worked it.
    expect(counts.get("a")!.fair).toBeCloseTo(0.5);
    expect(counts.get("b")!.fair).toBeCloseTo(0.5);
    expect(counts.get("l")!.fair).toBe(0);
    expect(counts.get("new")!.fair).toBe(0);
    // So those two start level, and b behind.
    expect(counts.get("l")!.ahead).toBeCloseTo(0);
    expect(counts.get("new")!.ahead).toBeCloseTo(0);
    expect(counts.get("b")!.ahead).toBeCloseTo(-0.5);
    expect(counts.get("a")!.ahead).toBeCloseTo(0.5);
  });

  it("is shared equally whatever the hours, within the role; exempt, per-diem and agency nurses are outside", () => {
    const c = world(
      [
        nurse("a"),
        nurse("p", { fte: 0.5, employmentType: "part_time" }),
        nurse("lvn", { role: "LVN" as StaffInfo["role"] }),
        nurse("x", { weekendExempt: true }),
        nurse("pd", { employmentType: "per_diem" }),
      ],
      { a: [THANKSGIVING], pd: [THANKSGIVING] },
    );
    const counts = countsOf([], c);
    expect([...counts.keys()]).toEqual(["a", "p", "lvn"]);
    expect(counts.get("p")!.fair).toBeCloseTo(0.5);
    expect(counts.get("lvn")!.fair).toBe(0);
    expect(holidayNumbers(on("pd", [DAY]), c).get("pd")).toEqual({
      here: 1,
      twelveMonths: 2,
      fairNumber: null,
    });
  });
});

describe("the holiday exchange", () => {
  const fair = { costPolicy: "fairness" as const };
  const rows = [
    ...on("a", ["2026-12-21", DAY]),
    ...on("b", ["2026-12-22", "2026-12-23"]),
  ];

  it("Thanksgiving, then Christmas: it goes to the nurse who had neither, for one of her other shifts", () => {
    const c = world([nurse("a"), nurse("b")], { a: [THANKSGIVING] });
    const after = exchangeHolidays(rows, c, fair);
    expect(who(after, DAY)).toEqual(["b"]);
    for (const id of ["a", "b"])
      expect(after.filter((r) => r.staffId === id)).toHaveLength(2);
    expect(holidayExchangeRefusal(after, rows, c)).toBeNull();
    expect(holidayExchangeRefusal(rows, after, c)).toBe("no nurse helped");
  });

  it("Christmas Eve and Christmas Day go together", () => {
    const c = world([nurse("a"), nurse("b")], { a: [THANKSGIVING] });
    const both = [
      ...on("a", [EVE, DAY]),
      ...on("b", ["2026-12-21", "2026-12-22"]),
    ];
    const after = exchangeHolidays(both, c, fair);
    expect([...who(after, EVE), ...who(after, DAY)]).toEqual(["b", "b"]);
  });

  it("one holiday apart stays as it is, unless she worked this one the last time too", () => {
    const staff = [nurse("a"), nurse("b")];
    expect(exchangeHolidays(rows, world(staff, { b: [] }), fair)).toBe(rows);
    const again = world(
      staff,
      { a: ["2025-12-25"], b: [] },
      [],
      [LAST_WINTER, NOVEMBER],
    );
    expect(who(exchangeHolidays(rows, again, fair), DAY)).toEqual(["b"]);
  });

  it("nobody makes up for leave: back from a Thanksgiving off, she is not handed Christmas", () => {
    const staff = [nurse("a"), nurse("b"), nurse("l")];
    const c = world(staff, { a: [], b: [] }, [
      leave("l", "2026-11-23", "2026-11-29"),
    ]);
    expect(
      exchangeHolidays([...rows, ...on("l", ["2026-12-22"])], c, fair),
    ).toHaveLength(rows.length + 1);
    expect(countsOf(rows, c).get("l")!.fair).toBeCloseTo(1 / 3);
  });

  it("cover wins: the only charge nurse keeps it, and the words say so", () => {
    const charge = { isChargeNurseQualified: true, icuCompetencyLevel: 4 };
    const c = world([nurse("a", charge), nurse("b")], { a: [THANKSGIVING] });
    const mine = [
      ...on("a", ["2026-12-21"]),
      ...on("a", [DAY], true),
      ...on("b", ["2026-12-22", "2026-12-23"]),
    ];
    expect(exchangeHolidays(mine, c, fair)).toBe(mine);
    const words = holidayShareWords(
      holidayShareFigures(mine, c),
      { a: "Ann Lee", b: "Bea Hill" },
      "generated",
    )!;
    expect(words.range).toBe(
      "Holidays worked per nurse over the last twelve months: 0 to 2.",
    );
    expect(words.high!.shown).toBe(
      "Many holidays: Ann Lee, 2 holidays (fair number 1; the only charge nurse free on Christmas).",
    );
    expect(words.low!.shown).toBe(
      "Few holidays: Bea Hill, 0 holidays (fair number 1; no exchange was possible).",
    );
  });

  it("takes no week below a nurse's contract hours, though both would work as many hours in all (1.37.0)", () => {
    const c = world([nurse("a"), nurse("b")], { a: [THANKSGIVING] });
    // b's shifts are in the week before: for one of them a would work 24
    // hours at Christmas instead of 36, and b 24 the week before.
    const apart = [
      ...on("a", ["2026-12-21", "2026-12-22", DAY]),
      ...on("b", ["2026-12-14", "2026-12-15", "2026-12-16"]),
    ];
    const seen = new Set<string>();
    expect(
      exchangeHolidays(apart, c, fair, {
        onRefused: (_goal, _nurse, reason) => seen.add(reason),
      }),
    ).toBe(apart);
    expect([...seen]).toContain("below contract");
    // Whatever the steps after the exchange do, the finished build is held to it.
    const moved = apart.map((r) =>
      r.date === DAY
        ? { ...r, staffId: "b" }
        : r.date === "2026-12-14"
          ? { ...r, staffId: "a" }
          : r,
    );
    expect(holidayExchangeRefusal(moved, apart, c)).toBe("below contract");
  });

  it("does nothing without an earlier holiday on record", () => {
    const c = world([nurse("a"), nurse("b")], null);
    expect(exchangeHolidays(rows, c, fair)).toBe(rows);
  });
});

describe("the words", () => {
  const staff = [
    nurse("a"),
    nurse("b"),
    nurse("l"),
    nurse("new", { hireDate: "2026-12-01" }),
  ];
  const c = world(staff, { a: [THANKSGIVING] }, [
    leave("l", "2026-11-23", "2026-11-29"),
  ]);
  const figures = holidayShareFigures(on("a", [DAY]), c)!;
  const names = { a: "Ann", b: "Bea", l: "Lou", new: "Nia" };

  it("give leave and the hire date as the reason", () => {
    const { low } = holidayShareWords(figures, names, "now")!;
    const all = [low!.shown, ...low!.rest].join(" ");
    expect(all).toContain(
      "Lou, 0 holidays (fair number 0.3; on leave for Thanksgiving)",
    );
    expect(all).toContain(
      "Nia, 0 holidays (fair number 0.3; started on Dec 1, 2026)",
    );
    expect(all).toContain("Bea, 0 holidays (fair number 0.8)");
  });

  it("say what an exchange that was refused would have cost", () => {
    const marked = withExchangeRefusal(figures, {
      kept: false,
      refused: null,
      holidays: { kept: false, refused: "unmetPreferences", wouldHelp: ["a"] },
    });
    expect(
      holidayShareWords(marked, names, "generated")!.high!.shown,
    ).toContain(
      "exchanging holidays would have made the schedule worse in another way: more unmet preferences",
    );
  });

  it("do not name a nurse who is at her fair number but for a fraction", () => {
    const others = Array.from({ length: 10 }, (_, i) => nurse(`o${i}`));
    const all = world(
      [nurse("a"), ...others],
      {
        a: ["2026-01-01", THANKSGIVING],
        ...Object.fromEntries(others.map((o) => [o.id, [THANKSGIVING]])),
      },
      [],
      [LAST_WINTER, NOVEMBER],
    );
    // a has 3, the others 1 with a fair number of 1.2: only she stands out.
    const f = holidayShareFigures(on("a", [DAY]), all)!;
    expect(f.high.map((n) => n.staffId)).toEqual(["a"]);
    expect(f.low).toEqual([]);
  });

  it("say nothing for an option stored before", () => {
    expect(holidayShareWords(undefined, names, "generated")).toBeNull();
  });
});

describe("the Holiday Fairness flag", () => {
  it("names the days she really worked, and what she could have worked when she worked none", () => {
    const staff = ["a", "b", "c", "d"].map((id) => nurse(id));
    const winterDays = ["2026-01-01", THANKSGIVING];
    const c = world(
      staff,
      { a: winterDays, c: winterDays, d: winterDays },
      [],
      [LAST_WINTER, NOVEMBER],
    );
    const flags = holidayFairnessRule.evaluate(
      makeContext({
        staffMap: c.staffMap,
        scheduleUnit: UNIT,
        publicHolidays: c.publicHolidays,
        fairnessHistory: c.fairnessHistory,
        assignments: [
          makeAssignment({ staffId: "a", date: DAY }),
          makeAssignment({ staffId: "b", date: "2026-12-16" }),
          makeAssignment({ staffId: "c", date: "2026-12-16" }),
        ],
      }),
    );
    expect(flags.map((f) => f.description)).toEqual([
      "a N has worked or is scheduled for New Year's Day (Thu, Jan 1), Thanksgiving (Thu, Nov 26) and Christmas (Fri, Dec 25); 3 of the 3 holidays she could work in the twelve months that end with this schedule, above her fair number of 1.8",
      "b N has worked or is scheduled for none of the 3 holidays she could work in the twelve months that end with this schedule: New Year's Day (Thu, Jan 1), Thanksgiving (Thu, Nov 26) and Christmas (Thu, Dec 24 and Fri, Dec 25); below her fair number of 1.8",
    ]);
  });

  it("counts the same twelve months: over New Year, last year's holidays still count and nobody's twice", () => {
    const staff = ["a", "b", "c"].map((id) => nurse(id));
    const c = world(
      staff,
      { a: ["2025-12-25", "2026-01-01", THANKSGIVING] },
      [],
      [LAST_WINTER, NOVEMBER],
    );
    // Dec 28, 2025 to Dec 27, 2026: New Year's Day and Thanksgiving, then Christmas.
    const flags = holidayFairnessRule.evaluate(
      makeContext({
        staffMap: c.staffMap,
        scheduleUnit: UNIT,
        publicHolidays: c.publicHolidays,
        fairnessHistory: c.fairnessHistory,
        assignments: [
          makeAssignment({ staffId: "a", date: EVE }),
          makeAssignment({ staffId: "a", date: DAY }),
          makeAssignment({ staffId: "b", date: "2026-12-16" }),
        ],
      }),
    );
    expect(flags.map((f) => f.description)).toEqual([
      "a N has worked or is scheduled for New Year's Day (Thu, Jan 1), Thanksgiving (Thu, Nov 26) and Christmas (Thu, Dec 24 and Fri, Dec 25); 3 of the 3 holidays she could work in the twelve months that end with this schedule, above her fair number of 1.0",
    ]);
  });
});
