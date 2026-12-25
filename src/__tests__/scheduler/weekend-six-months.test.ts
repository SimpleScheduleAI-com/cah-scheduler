/**
 * Weekends over six months (1.35.0; founder, 2026-12-23: in proportion to her
 * hours): the fair number over the look-back window and the schedule together
 * (weekend-fair-number.ts), what the placement score and the trade make of it,
 * and the words. Calendar: Monday 2027-03-01 to Sunday 2027-03-28; the record
 * holds the eight weekends from 2027-01-02 to 2027-02-20 unless said.
 */
import { describe, expect, it } from "vitest";
import { addDays } from "@/lib/date/week";
import {
  buildFairnessHistory,
  recentWeekends,
  type FairnessHistory,
} from "@/lib/history/fairness-history";
import type { HistorySchedule } from "@/lib/history/record-schedules";
import type { StaffInfo, StaffLeaveInfo } from "@/lib/engine/rules/types";
import type {
  AssignmentDraft,
  SchedulerContext,
} from "@/lib/engine/scheduler/types";
import {
  clearlyAbove,
  clearlyBelow,
  weekendShareFigures,
  weekendSharers,
  weekendShares,
  weekendsWorkedByStaff,
  weekendTargets,
} from "@/lib/engine/scheduler/weekend-fair-number";
import {
  OWED_WEEKEND,
  OWED_WEEKENDS_COUNTED,
  pickByPenalty,
  softPenalty,
} from "@/lib/engine/scheduler/scoring";
import { withWeekendReasons } from "@/lib/engine/scheduler/weekend-reasons";
import { withTradeRefusal } from "@/lib/engine/scheduler/weekend-share-step";
import { tradeWeekends } from "@/lib/engine/scheduler/closing-phase";
import { buildStateFrom } from "@/lib/engine/scheduler/understaffed";
import {
  BALANCED,
  COST_OPTIMIZED,
  FAIR,
} from "@/lib/engine/scheduler/weight-profiles";
import { weekendShareWords } from "@/lib/scenarios/variant-wording";
import { defaultUnitConfig, makeShift, makeStaff } from "../helpers/context";

const UNIT = "Med-Surg";
const START = "2027-03-01";
const END = "2027-03-28";
/** The eight Saturdays of the record. */
const EARLIER = Array.from({ length: 8 }, (_, i) =>
  addDays("2027-01-02", 7 * i),
);
/** The four Saturdays of the schedule. */
const HERE = Array.from({ length: 4 }, (_, i) => addDays("2027-03-06", 7 * i));

const nurse = (id: string, over: Partial<StaffInfo> = {}): StaffInfo =>
  makeStaff({
    id,
    firstName: id,
    lastName: "N",
    homeUnit: UNIT,
    isActive: true,
    ...over,
  });

const EARLIER_SCHEDULE: HistorySchedule = {
  id: "earlier",
  name: "Earlier",
  unit: UNIT,
  startDate: "2026-12-28",
  endDate: "2027-02-21",
  status: "published",
  publishedAt: "2026-12-20T00:00:00.000Z",
  createdAt: "2026-12-10T00:00:00.000Z",
  isEmpty: false,
} as unknown as HistorySchedule;

const leave = (staffId: string, startDate: string, endDate: string) =>
  ({ staffId, startDate, endDate, status: "approved" }) as StaffLeaveInfo;

/** `worked`: how many of the earlier weekends each nurse worked, the first ones. */
function world(
  staff: StaffInfo[],
  worked: Record<string, number> | null,
  leaves: StaffLeaveInfo[] = [],
): SchedulerContext {
  const shifts = [];
  for (let d = START; d <= END; d = addDays(d, 1))
    shifts.push(
      makeShift({ id: `d-${d}`, date: d, unit: UNIT, requiredStaffCount: 4 }),
    );
  const fairnessHistory: FairnessHistory = buildFairnessHistory(
    { id: "s1", unit: UNIT, startDate: START },
    worked ? [EARLIER_SCHEDULE] : [],
    Object.entries(worked ?? {}).flatMap(([staffId, n]) =>
      EARLIER.slice(0, n).map((date) => ({
        staffId,
        date,
        scheduleId: "earlier",
        unit: UNIT,
      })),
    ),
    staff,
    leaves,
  );
  return {
    scheduleId: "s1",
    shifts,
    shiftMap: new Map(shifts.map((s) => [s.id, s])),
    staffList: staff,
    staffMap: new Map(staff.map((s) => [s.id, s])),
    prnAvailability: [],
    staffLeaves: leaves,
    unitConfig: { ...defaultUnitConfig, name: UNIT, maxConsecutiveWeekends: 2 },
    scheduleUnit: UNIT,
    publicHolidays: [],
    fairnessHistory,
  };
}

const on = (staffId: string, dates: string[]): AssignmentDraft[] =>
  dates.map((date) => ({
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
  }));
/** The first `n` weekends of the schedule, both days. */
const weekends = (staffId: string, n: number) =>
  on(
    staffId,
    HERE.slice(0, n).flatMap((s) => [s, addDays(s, 1)]),
  );
const sharesOf = (rows: AssignmentDraft[], c: SchedulerContext) =>
  weekendShares(weekendSharers(c), weekendsWorkedByStaff(rows, c));

describe("the fair number over six months", () => {
  it("covers the record and the schedule together; the trade measures against what is left for this schedule", () => {
    const c = world([nurse("a"), nurse("b")], { a: 6, b: 2 });
    // 8 earlier + 2 here = 10 weekends, 5 each. a is past it, b has 3 to go.
    const s = sharesOf([...weekends("a", 1), ...weekends("b", 1)], c);
    expect(s.get("a")).toMatchObject({
      worked: 1,
      total: 7,
      fair: 5,
      below: 0,
    });
    expect(s.get("b")).toMatchObject({
      worked: 1,
      total: 3,
      fair: 5,
      belowFair: 2,
      below: 2,
    });
  });

  it("without an earlier schedule it is the count inside the schedule, with no six-month figures", () => {
    const c = world([nurse("a"), nurse("b")], null);
    const rows = weekends("a", 4);
    expect(sharesOf(rows, c).get("b")).toEqual({
      worked: 0,
      total: 0,
      fair: 2,
      belowFair: 2,
      below: 2,
    });
    expect(weekendTargets(c).size).toBe(0);
    expect(weekendShareFigures(rows, c)).toEqual(
      weekendShareFigures(rows, { ...c, fairnessHistory: undefined }),
    );
    expect(weekendShareFigures(rows, c)).not.toHaveProperty("sixMonths");
  });

  it("is in proportion to her hours: a nurse at half time is owed half", () => {
    const c = world([nurse("full"), nurse("half", { fte: 0.5 })], {
      full: 6,
      half: 3,
    });
    const s = sharesOf([...weekends("full", 2), ...weekends("half", 1)], c);
    expect(s.get("full")!.fair).toBeCloseTo(8);
    expect(s.get("half")!.fair).toBeCloseTo(4);
    expect([...s.values()].map((x) => x.belowFair)).toEqual([0, 0]);
  });

  it("four weeks of leave are not made up for", () => {
    const back = leave("l", "2027-01-25", "2027-02-21"); // the last four earlier weekends
    const c = world([nurse("a"), nurse("l")], { a: 4, l: 2 }, [back]);
    const s = sharesOf([...weekends("a", 2), ...weekends("l", 1)], c);
    // a had 12 weekends, l 8 (4 earlier, 4 here): 9 weekends, 5.4 and 3.6.
    expect(s.get("l")!.fair).toBeCloseTo(3.6);
    expect(s.get("l")!.below).toBe(0);
  });

  it("a new nurse is owed her share of the weekends since she came, not of those before", () => {
    const c = world(
      [nurse("a"), nurse("b"), nurse("new", { hireDate: "2027-03-01" })],
      { a: 4, b: 4 },
    );
    // Half of the weekends each: 2 of the 4 here, for all three.
    expect(weekendTargets(c).get("new")).toBeCloseTo(2);
    expect(weekendTargets(c).get("a")).toBeCloseTo(2);
  });

  it("switched off, the share is this schedule's alone and nobody is owed a weekend", () => {
    const c = world([nurse("a"), nurse("b")], { a: 8, b: 0 });
    const off: SchedulerContext = {
      ...c,
      fairnessHistory: { ...c.fairnessHistory!, shareOff: true },
    };
    const rows = [...weekends("a", 1), ...weekends("b", 1)];
    expect(weekendTargets(off).size).toBe(0);
    expect(sharesOf(rows, off)).toEqual(
      sharesOf(rows, world([nurse("a"), nurse("b")], null)),
    );
  });

  it("the tie-break of those builds counts the weeks just before, less the last seven days", () => {
    const { fairnessHistory } = world([nurse("a"), nurse("b")], { a: 8, b: 0 });
    // Before Monday 1 March: three weeks back is 8 February; 20 February is
    // more than seven days before the start, 13 February too.
    expect(recentWeekends(fairnessHistory!, 3)).toEqual(new Map([["a", 2]]));
    expect(recentWeekends(fairnessHistory!, 26)).toEqual(new Map([["a", 8]]));
  });

  it("a weekend the start cuts in two is one weekend", () => {
    const c = world([nurse("a"), nurse("b")], { a: 1, b: 1 });
    const cut: SchedulerContext = {
      ...c,
      fairnessHistory: {
        ...c.fairnessHistory!,
        earlierWeekends: new Map([["a", new Set([HERE[0]])]]),
        available: new Map([
          ["a", new Set([HERE[0]])],
          ["b", new Set([HERE[0]])],
        ]),
      },
    };
    const s = sharesOf(on("a", [addDays(HERE[0], 1)]), cut);
    expect(s.get("a")).toMatchObject({ worked: 1, total: 1 });
    // One weekend in all, half each.
    expect(s.get("b")!.fair).toBeCloseTo(0.5);
  });

  it("never asks for more weekends than she has here", () => {
    const c = world([nurse("a"), nurse("b")], { a: 8, b: 0 }, [
      leave("b", HERE[1], END),
    ]);
    // b had 9 weekends (8 earlier, 1 here) and works the one she has.
    const rows = [...weekends("a", 4), ...weekends("b", 1)];
    expect(sharesOf(rows, c).get("b")).toMatchObject({ total: 1, below: 0 });
    expect(weekendTargets(c).get("b")).toBe(1);
    const figures = weekendShareFigures(rows, c)!;
    expect(figures.low).toEqual([
      expect.objectContaining({
        staffId: "b",
        worked: 1,
        leaveWeekends: 3,
        ofWeekends: 12,
        allSheCould: true,
      }),
    ]);
    const words = weekendShareWords(figures, { b: "Bea N" }, "generated")!;
    expect(words.low!.shown).toContain(
      "on leave for 3 of the 12; works every weekend possible in this schedule",
    );
    expect(words.low!.shown).not.toContain("no trade was possible");
  });

  it("the gap is in whole weekends, from the furthest above to the furthest below", () => {
    const c = world([nurse("a"), nurse("b")], { a: 6, b: 1 });
    // 7 weekends, 3.5 each: +2.5 and -2.5.
    expect(weekendShareFigures([], c)!.sixMonths).toEqual({
      fewest: 1,
      most: 6,
      widestGap: 5,
    });
  });
});

describe("who is above her number, and why (1.35.1)", () => {
  // a and b full-time, p half-time: p has 8 of the 8 earlier weekends.
  const staff = [
    nurse("a"),
    nurse("b"),
    nurse("p", { fte: 0.5, employmentType: "part_time" }),
  ];
  const wordsOf = (rows: AssignmentDraft[], c: SchedulerContext) =>
    weekendShareWords(
      weekendShareFigures(rows, c),
      { a: "Ann N", b: "Bea N", p: "Pat N" },
      "generated",
    )!;
  const c = world(staff, { a: 1, b: 1, p: 8 });

  it("the full-time nurses below their number are at the weekend limit", () => {
    // 17 weekends in proportion to hours: 6.8, 6.8 and 3.4.
    const words = wordsOf(
      [...weekends("a", 3), ...weekends("b", 3), ...weekends("p", 1)],
      c,
    );
    expect(words.high!.shown).toBe(
      "Still high over six months: Pat N, 9 weekends (fair number 3.4; the full-time RNs below their number already work the weekend limit, 3 of 4).",
    );
    expect(words.low!.shown).toContain(
      "Ann N, 4 weekends (fair number 6.8; works the weekend limit in this schedule, 3 of 4)",
    );
  });

  it("does not claim the limit when one of them could work more", () => {
    const rows = [
      ...weekends("a", 3),
      ...weekends("b", 2),
      ...weekends("p", 1),
    ];
    expect(wordsOf(rows, c).high!.shown).toContain("no trade was possible");
    const figures = weekendShareFigures(rows, c)!;
    const marked = withTradeRefusal(figures, {
      kept: false,
      refused: "unmetPreferences",
      wouldHelp: ["p"],
    });
    expect(weekendShareWords(marked, {}, "generated")!.high!.shown).toContain(
      "made the schedule worse in another way: more unmet preferences",
    );
    // The schedule page says nothing about trades.
    expect(weekendShareWords(figures, {}, "now")!.high!.shown).toMatch(
      /\(fair number [\d.]+\)\.$/,
    );
  });

  it("weekends that are all from before are said to be", () => {
    const rows = [...weekends("a", 3), ...weekends("b", 3)];
    expect(wordsOf(rows, c).high!.shown).toContain(
      "8 weekends (fair number 3.2; none in this schedule, all from before)",
    );
  });

  it("without an earlier schedule nobody is named", () => {
    const alone = world(staff, null);
    expect(wordsOf(weekends("p", 4), alone).high).toBeNull();
  });
});

/** The reviewer's case (1.37.0): few nurses can lead, and the others are away. */
describe("why the weekends stay with a nurse who is above her number", () => {
  const wordsOf = (
    rows: AssignmentDraft[],
    c: SchedulerContext,
    where: "generated" | "now" = "generated",
  ) =>
    weekendShareWords(
      withWeekendReasons(weekendShareFigures(rows, c)!, rows, c),
      { andre: "Andre Castillo", mia: "Mia N" },
      where,
    )!.high!.shown;
  const inCharge = (rows: AssignmentDraft[]) =>
    rows.map((r) => ({ ...r, isChargeNurse: true }));
  const lead = { isChargeNurseQualified: true, icuCompetencyLevel: 4 };
  const plain = { isChargeNurseQualified: false, icuCompetencyLevel: 3 };
  const before = { andre: 8, cleo: 0, bo: 0, dee: 0 };
  const staff = [
    nurse("andre", lead),
    nurse("cleo", lead),
    nurse("bo", plain),
    nurse("dee", plain),
  ];

  it("the only charge nurse free, while the other one is on leave", () => {
    const c = world(staff, before, [leave("cleo", START, END)]);
    const rows = inCharge(weekends("andre", 4));
    const why =
      /^Still high over six months: Andre Castillo, 12 weekends \(fair number [\d.]+; the only charge nurse free on all 4 weekends worked in this schedule\)\.$/;
    expect(wordsOf(rows, c)).toMatch(why);
    // The schedule page says it too: it is about the schedule, not a trade.
    expect(wordsOf(rows, c, "now")).toMatch(why);
  });

  it("on some of them only: the rest keeps what is said of trades", () => {
    const c = world(staff, before, [
      leave("cleo", HERE[0], addDays(HERE[1], 1)),
    ]);
    expect(wordsOf(inCharge(weekends("andre", 4)), c)).toContain(
      "the only charge nurse free on 2 of the 4 weekends worked in this schedule; no trade was possible)",
    );
  });

  it("the only one who can supervise a Level 2 nurse in the ICU", () => {
    const team = [
      nurse("andre", { ...lead, isChargeNurseQualified: false }),
      nurse("mia", { ...plain, icuCompetencyLevel: 2 }),
      nurse("bo", plain),
    ].map((s) => ({ ...s, crossTrainedUnits: ["ICU"] }));
    const c = world(team, { andre: 8, mia: 0, bo: 0 });
    for (const s of c.shifts) s.unit = "ICU";
    const rows = [...weekends("andre", 2), ...weekends("mia", 2)];
    expect(wordsOf(rows, c)).toContain(
      "the only RN free to supervise a Level 2 nurse on all 2 weekends worked in this schedule)",
    );
  });

  it("every other nurse on leave, working already or at the limit", () => {
    const c = world(staff, before, [
      leave("cleo", START, END),
      leave("dee", START, END),
    ]);
    const rows = [...weekends("andre", 1), ...weekends("bo", 1)];
    expect(wordsOf(rows, c)).toContain(
      "on the weekend worked in this schedule, every other RN who shares weekends was on leave or already working that weekend)",
    );
  });

  it("falls back to the trade when somebody could have worked", () => {
    const c = world(staff, before);
    const rows = inCharge(weekends("andre", 2));
    expect(wordsOf(rows, c)).toMatch(
      /\(fair number [\d.]+; no trade was possible\)/,
    );
    expect(wordsOf(rows, c, "now")).toMatch(/\(fair number [\d.]+\)/);
  });
});

describe("the placement score", () => {
  const c = world([nurse("a"), nurse("b")], { a: 8, b: 0 });
  const score = (id: string, w = FAIR) =>
    softPenalty(
      c.staffMap.get(id)!,
      c.shiftMap.get(`d-${HERE[2]}`)!,
      buildStateFrom([], c),
      w,
      [],
      c.staffMap,
      false,
      c.unitConfig,
      weekendTargets(c),
    );

  it("a nurse behind over six months comes before one who is ahead, on every profile", () => {
    for (const w of [FAIR, BALANCED, COST_OPTIMIZED])
      expect(score("b", w)).toBeLessThan(score("a", w));
  });

  it("weighs less than the weekend limit and a run, and more than the cost terms", () => {
    const one = FAIR.weekendCount * OWED_WEEKEND;
    const most = one * OWED_WEEKENDS_COUNTED;
    expect(score("a") - score("b")).toBeCloseTo(most);
    expect(most).toBeLessThan(FAIR.weekendCount * 0.9); // reaching the weekend limit
    expect(most).toBeLessThan(FAIR.consecutiveWeekends); // a run one over
    expect(one).toBeGreaterThan(FAIR.float * 0.3); // floating a trained nurse
    expect(one).toBeGreaterThan(FAIR.overtime * 0.3); // a shift over contract, under 40
    // On Cost a tie-break: below the float.
    const onCost =
      COST_OPTIMIZED.weekendCount * OWED_WEEKEND * OWED_WEEKENDS_COUNTED;
    expect(onCost).toBeLessThan(COST_OPTIMIZED.float * 0.3);
  });

  // 1.35.2: at 0.495 it outweighed 8 hours over 40 (0.333), and over the rows
  // of one swap a missed preference. It is now read only between equals.
  describe("never pays for overtime or a missed preference, however small", () => {
    const parts = (base: Record<string, number>) => (s: StaffInfo) => ({
      base: base[s.id],
      share: s.id === "b" ? -5 : 0,
    });
    const pick = (
      staff: StaffInfo[],
      base: Record<string, number>,
      held: AssignmentDraft[] = [],
      duration = 12,
    ) => {
      const w = world(staff, { a: 8, b: 0 });
      const shift = {
        ...w.shiftMap.get(`d-${HERE[2]}`)!,
        durationHours: duration,
      };
      return pickByPenalty(staff, shift, buildStateFrom(held, w), parts(base))
        .id;
    };
    const [a, b] = [nurse("a"), nurse("b")];
    const wish = (over: object) =>
      ({
        preferredShift: "any",
        preferredDaysOff: [],
        maxConsecutiveDays: 5,
        maxHoursPerWeek: 40,
        avoidWeekends: false,
        ...over,
      }) as StaffInfo["preferences"];

    it("between equals the nurse who is owed goes first", () => {
      expect(pick([a, b], { a: 0, b: 0.4 })).toBe("b");
    });

    it("four hours over 40 are enough to stop it", () => {
      const week = [1, 2, 3].map((n) => addDays(HERE[2], -n));
      expect(pick([a, b], { a: 0, b: 0.01 }, on("b", week), 8)).toBe("a");
    });

    it("of two nurses who would both miss a wish, not the one who misses more already", () => {
      const nights = { preferences: wish({ preferredShift: "night" }) };
      const both = [
        { ...a, ...nights },
        { ...b, ...nights },
      ];
      expect(pick(both, { a: 0, b: 0.01 })).toBe("b");
      // b already has a day shift she did not want: the most on one nurse
      // counts before the total.
      const missed = on("b", [addDays(HERE[2], -10)]);
      expect(pick(both, { a: 0, b: 0.01 }, missed)).toBe("a");
    });

    it("and so is one missed wish, a Saturday off included", () => {
      for (const preferences of [
        wish({ preferredShift: "night" }),
        wish({ preferredDaysOff: ["Saturday"] }),
      ])
        expect(pick([a, { ...b, preferences }], { a: 0, b: 0.01 })).toBe("a");
    });
  });
});

describe("the weekend trade", () => {
  it("gives a weekend to the nurse who is behind over six months, though both work as many here", () => {
    const staff = [nurse("a"), nurse("b")];
    const week = ["2027-03-02", "2027-03-03"];
    const later = ["2027-03-16", "2027-03-17"];
    const rows = [
      ...weekends("a", 1),
      ...on("b", week),
      ...on("a", later),
      ...on("b", [HERE[2], addDays(HERE[2], 1)]),
    ];
    const count = (c: SchedulerContext) =>
      weekendsWorkedByStaff(tradeWeekends(rows, c, FAIR), c).get("b")!.size;
    expect(count(world(staff, null))).toBe(1);
    expect(count(world(staff, { a: 5, b: 1 }))).toBe(2);
  });
});

describe("a nurse clearly above her number", () => {
  const staff = [
    nurse("half", { fte: 0.5 }),
    nurse("a"),
    nurse("b"),
    nurse("c"),
  ];
  // Everybody works four of the eight: half is about two above, nobody a whole
  // weekend below.
  const record = { half: 4, a: 4, b: 4, c: 4 };
  const weekday = ["2027-03-09", "2027-03-10"];
  const rows = [
    ...on("half", [HERE[1], addDays(HERE[1], 1)]),
    ...["a", "b", "c"].flatMap((id) => on(id, weekday)),
  ];

  it("is counted only with an earlier schedule on record", () => {
    const of = (c: SchedulerContext) =>
      clearlyAbove(weekendSharers(c), weekendsWorkedByStaff(rows, c));
    expect([...of(world(staff, record)).keys()]).toEqual(["half"]);
    expect(of(world(staff, null)).size).toBe(0);
  });

  it("gives her weekend to a colleague, who keeps her Saturday and Sunday wishes", () => {
    const c = world(staff, record);
    expect(
      clearlyBelow(weekendSharers(c), weekendsWorkedByStaff(rows, c)).size,
    ).toBe(0);
    const taker = (list: StaffInfo[]) =>
      tradeWeekends(rows, world(list, record), FAIR)
        .filter((r) => r.date === HERE[1])
        .map((r) => r.staffId);
    expect(taker(staff)).toEqual(["a"]);
    const wish = {
      preferredShift: "any",
      preferredDaysOff: ["Saturday"],
      maxConsecutiveDays: 5,
      maxHoursPerWeek: 40,
      avoidWeekends: false,
    } as StaffInfo["preferences"];
    expect(
      taker(staff.map((s) => (s.id === "a" ? { ...s, preferences: wish } : s))),
    ).toEqual(["b"]);
    // Without a record nothing is traded: half is not a whole weekend out.
    expect(tradeWeekends(rows, world(staff, null), FAIR)).toBe(rows);
  });
});

describe("what a trade may not do (1.35.2)", () => {
  it("only a nurse behind her number goes above the most weekends anybody works here", () => {
    // a works two weekends here, b and c one: the ceiling is two, the limit
    // three. b takes a third weekend only when she is behind.
    const staff = [nurse("a"), nurse("b"), nurse("c")];
    const refusals = (record: Record<string, number>) => {
      const seen = new Set<string>();
      const rows = [
        ...weekends("a", 2),
        ...on(
          "b",
          [HERE[2], HERE[3]].flatMap((d) => [d, addDays(d, 1)]),
        ),
        ...on("b", ["2027-03-02", "2027-03-03", "2027-03-09", "2027-03-10"]),
        ...on("c", ["2027-03-16", "2027-03-17"]),
      ];
      const after = tradeWeekends(rows, world(staff, record), FAIR, {
        onRefused: (_goal, id, reason) => {
          if (id === "b") seen.add(reason);
        },
      });
      const b = weekendsWorkedByStaff(after, world(staff, record)).get("b")!;
      return { seen, weekends: b.size };
    };
    expect(refusals({ a: 8, b: 0, c: 6 }).weekends).toBe(3);
    const level = refusals({ a: 8, b: 6, c: 4 });
    expect(level.weekends).toBe(2);
  });

  describe("contract hours in every week", () => {
    const trade = (
      staff: StaffInfo[],
      record: Record<string, number>,
      rows: AssignmentDraft[],
    ) => {
      const seen = new Set<string>();
      const c = world(staff, record);
      const below = clearlyBelow(
        weekendSharers(c),
        weekendsWorkedByStaff(rows, c),
      ).size;
      const after = tradeWeekends(rows, c, FAIR, {
        onRefused: (_goal, _id, reason) => seen.add(reason),
      });
      return { made: after !== rows, seen, below };
    };

    it("hold for a weekend given away by a nurse above her number", () => {
      // As above, but the others' free shifts are in the week after: whoever
      // took the weekend would have a week below contract, though her hours in
      // all stay the same.
      const { made, seen, below } = trade(
        [nurse("half", { fte: 0.5 }), nurse("a"), nurse("b"), nurse("c")],
        { half: 4, a: 4, b: 4, c: 4 },
        [
          ...on("half", [HERE[1], addDays(HERE[1], 1)]),
          ...["a", "b", "c"].flatMap((id) =>
            on(id, ["2027-03-16", "2027-03-17"]),
          ),
        ],
      );
      expect([below, made]).toEqual([0, false]);
      expect([...seen]).toContain("below contract");
    });

    it("hold for the trade of a nurse a whole weekend below as well (1.37.5)", () => {
      // b would give two shifts of the week after for the weekend: her week
      // of March 15 would go from 24 hours to none.
      const { made, seen, below } = trade(
        [nurse("a"), nurse("b"), nurse("c")],
        { a: 8, b: 0, c: 4 },
        [...weekends("a", 1), ...on("b", ["2027-03-16", "2027-03-17"])],
      );
      expect(below).toBeGreaterThan(0);
      expect(made).toBe(false);
      expect([...seen]).toContain("below contract");
    });

    it("the same trade is made when her shifts are in the weekend's own week", () => {
      const sameWeek = [1, 2].map((d) => addDays(HERE[0], -d));
      const { made, below } = trade(
        [nurse("a"), nurse("b"), nurse("c")],
        { a: 8, b: 0, c: 4 },
        [...weekends("a", 1), ...on("b", sameWeek)],
      );
      expect(below).toBeGreaterThan(0);
      expect(made).toBe(true);
    });
  });
});

describe("the words", () => {
  it("give both figures and the fair number", () => {
    const c = world([nurse("a"), nurse("b")], { a: 6, b: 2 });
    const f = weekendShareFigures(
      [...weekends("a", 1), ...weekends("b", 2)],
      c,
    )!;
    const words = weekendShareWords(f, { b: "Bea N" }, "now")!;
    expect(words.range).toBe(
      "Weekends worked per regular nurse in this schedule: 1 to 2. Over the last six months, this schedule included: 4 to 7.",
    );
    expect(words.low!.shown).toBe(
      "Still low over six months: Bea N, 4 weekends (fair number 5.5).",
    );
  });

  it("an option stored before reads as it did", () => {
    const words = weekendShareWords(
      { weekends: 4, fewest: 1, most: 2, low: [] },
      {},
      "generated",
    )!;
    expect(words.range).toBe("Weekends worked per regular nurse: 1 to 2.");
  });
});
