/**
 * Weekends in a row that go on into schedules made already (1.37.2). The
 * generator saw the 7 days after a schedule's end and no more, so its last
 * weekend and the first two of the next, three in a row, were counted as two.
 * Now it reads the later weekends as far as a run goes, for the counts of
 * weekends in a row and nothing else.
 *
 * The schedule is February 2027 (Monday 1 to Sunday 28, last weekend 27) unless
 * a test says otherwise; the unit allows 2 in a row. Every context here carries
 * the 7 days after the end as rows too, as the real one does.
 */
import { describe, expect, it } from "vitest";
import { hasWeekendRoom } from "@/lib/engine/scheduler/choice";
import { closingObjectives } from "@/lib/engine/scheduler/closing-phase";
import {
  staffConsecWeekendDelta,
  weekendRedistributionSweep,
} from "@/lib/engine/scheduler/local-search";
import { softPenalty } from "@/lib/engine/scheduler/scoring";
import type {
  AssignmentDraft,
  SchedulerContext,
} from "@/lib/engine/scheduler/types";
import { buildStateFrom } from "@/lib/engine/scheduler/understaffed";
import { handBackBreaksWeekendLimit } from "@/lib/engine/scheduler/weekend-limit";
import {
  breakWeekendRuns,
  weekendRunObjective,
} from "@/lib/engine/scheduler/weekend-runs";
import {
  decidingRunRows,
  runsByStaff,
} from "@/lib/engine/scheduler/weekend-run-facts";
import {
  decidingFigureOptions,
  shownFigureOptions,
} from "@/lib/engine/scheduler/weekends-worked";
import { BALANCED, FAIR } from "@/lib/engine/scheduler/weight-profiles";
import { addDays, isWeekend } from "@/lib/date/week";
import { buildFairnessHistory } from "@/lib/history/fairness-history";
import { buildLaterWeekends, outgoingRun } from "@/lib/history/later-weekends";
import type { HistorySchedule } from "@/lib/history/record-schedules";
import { defaultUnitConfig, makeShift, makeStaff } from "../helpers/context";

const UNIT = "Med-Surg";
const FEBRUARY = { startDate: "2027-02-01", endDate: "2027-02-28" };
const unitConfig = {
  ...defaultUnitConfig,
  name: UNIT,
  weekendShiftsRequired: 6,
  maxConsecutiveWeekends: 2,
};

const sched = (over: Partial<HistorySchedule>): HistorySchedule => ({
  id: "later",
  name: "later",
  unit: UNIT,
  startDate: "2027-03-01",
  endDate: "2027-12-31",
  status: "draft",
  publishedAt: null,
  createdAt: "2027-01-01 08:00:00",
  hasWork: true,
  ...over,
});
const LATER = sched({});
const EARLIER = sched({
  id: "earlier",
  startDate: "2026-08-03",
  endDate: "2027-01-31",
});

const draft = (
  staffId: string,
  date: string,
  over: Partial<AssignmentDraft> = {},
): AssignmentDraft => ({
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
  ...over,
});

interface World {
  period?: { startDate: string; endDate: string };
  /** Days worked by "n" in schedules before and after this one: a date, or [date, schedule id]. */
  elsewhere?: (string | [string, string])[];
  schedules?: HistorySchedule[];
  staff?: string[];
}

function ctx({
  period = FEBRUARY,
  elsewhere = [],
  schedules = [EARLIER, LATER],
  staff = ["n", "other"],
}: World = {}): SchedulerContext {
  const target = { id: "T", unit: UNIT, ...period };
  const rows = elsewhere.map((e) => {
    const [date, id] =
      typeof e === "string"
        ? [e, e < period.startDate ? "earlier" : "later"]
        : e;
    return { staffId: "n", date, scheduleId: id };
  });
  const unitOf = (id: string) => schedules.find((s) => s.id === id)!.unit;
  const people = staff.map((id) =>
    makeStaff({ id, homeUnit: UNIT, fte: 0.6, icuCompetencyLevel: 3 }),
  );
  const shifts = [];
  for (let d = period.startDate; d <= period.endDate; d = addDays(d, 1))
    shifts.push(makeShift({ id: `d-${d}`, date: d, unit: UNIT }));
  const later = buildLaterWeekends(target, schedules, rows);
  return {
    scheduleId: "T",
    shifts,
    shiftMap: new Map(shifts.map((s) => [s.id, s])),
    staffList: people,
    staffMap: new Map(people.map((s) => [s.id, s])),
    prnAvailability: [],
    staffLeaves: [],
    unitConfig,
    scheduleUnit: UNIT,
    publicHolidays: [],
    // The 7 days on either side, as `loadOutsideAssignments` gives them.
    priorAssignments: rows
      .filter(
        (r) =>
          r.date >= addDays(period.startDate, -7) &&
          r.date <= addDays(period.endDate, 7) &&
          !schedules.some(
            (s) => s.id === r.scheduleId && s.status === "archived",
          ),
      )
      .map((r) =>
        draft("n", r.date, {
          shiftId: `o-${r.date}`,
          outside: true,
          outsideWindow: r.date > period.endDate ? "after" : "before",
        }),
      ),
    fairnessHistory: buildFairnessHistory(
      target,
      schedules,
      rows.map((r) => ({ ...r, unit: unitOf(r.scheduleId) })),
    ),
    laterWeekends: later.worked.size > 0 ? later : undefined,
  };
}

/** Longest run of "n" as the generator counts it, with `own` worked in this schedule. */
function longest(own: string[], world: World): number {
  const c = ctx(world);
  const rows = own.map((d) => draft("n", d));
  const n =
    runsByStaff(rows, decidingRunRows(c), () => true, 2).get("n")?.longest ?? 0;
  // The objective of the closing phase and of the comparison between builds agree.
  const over = Math.max(0, n - 2);
  expect(weekendRunObjective(rows, c).longestOver).toBe(over);
  expect(closingObjectives(rows, c).weekendRuns.longestOver).toBe(over);
  return n;
}

describe("the run the generator counts", () => {
  it.each([
    ["one later weekend", ["2027-03-06"], 2],
    ["two later weekends", ["2027-03-06", "2027-03-13"], 3],
    ["three later weekends", ["2027-03-06", "2027-03-13", "2027-03-20"], 4],
    ["the second one off", ["2027-03-06", "2027-03-20"], 2],
    ["the first one off", ["2027-03-13", "2027-03-20"], 1],
    [
      "Saturday and Sunday of each",
      ["2027-03-06", "2027-03-07", "2027-03-13", "2027-03-14"],
      3,
    ],
    ["only the Sundays", ["2027-03-07", "2027-03-14"], 3],
    ["weekdays between", ["2027-03-03", "2027-03-06", "2027-03-10"], 2],
  ])("her last weekend here and %s", (_, elsewhere, n) => {
    expect(longest(["2027-02-27", "2027-02-28"], { elsewhere })).toBe(n);
  });

  it("nothing of a later run that does not touch this schedule", () => {
    const elsewhere = ["2027-03-06", "2027-03-13", "2027-03-20"];
    expect(longest(["2027-02-20"], { elsewhere })).toBe(1);
    expect(longest([], { elsewhere })).toBe(0);
  });

  it("a weekend the end splits is one weekend, whoever has which day", () => {
    const period = { startDate: "2027-02-01", endDate: "2027-02-27" };
    const from = (elsewhere: string[]) => ({
      period,
      elsewhere,
      schedules: [sched({ startDate: "2027-02-28" })],
    });
    // Saturday here, Sunday there.
    expect(longest(["2027-02-27"], from(["2027-02-28"]))).toBe(1);
    expect(longest(["2027-02-27"], from(["2027-02-28", "2027-03-06"]))).toBe(2);
    // The Sunday of the next weekend is 8 days after the end.
    expect(longest(["2027-02-27"], from(["2027-03-07", "2027-03-14"]))).toBe(3);
    // She works the Sunday there and not the Saturday here: the run joins.
    expect(longest(["2027-02-20"], from(["2027-02-28", "2027-03-06"]))).toBe(3);
  });

  it("across December and January", () => {
    expect(
      longest(["2026-12-26"], {
        period: { startDate: "2026-11-30", endDate: "2026-12-27" },
        elsewhere: ["2027-01-02", "2027-01-09"],
        schedules: [sched({ startDate: "2026-12-28" })],
      }),
    ).toBe(3);
  });

  it("over several later schedules, and across units", () => {
    const schedules = [
      sched({ id: "march", endDate: "2027-03-14" }),
      sched({ id: "icu", unit: "ICU", startDate: "2027-03-15" }),
    ];
    const elsewhere: [string, string][] = [
      ["2027-03-06", "march"],
      ["2027-03-13", "march"],
      ["2027-03-20", "icu"],
    ];
    expect(longest(["2027-02-27"], { elsewhere, schedules })).toBe(4);
  });

  it("an earlier and a later run join through this schedule", () => {
    const period = { startDate: "2027-02-01", endDate: "2027-02-07" };
    const world = {
      period,
      elsewhere: ["2027-01-23", "2027-01-30", "2027-02-13", "2027-02-20"],
      schedules: [EARLIER, sched({ startDate: "2027-02-08" })],
    };
    expect(longest(["2027-02-06"], world)).toBe(5);
    expect(longest([], world)).toBe(0);
  });

  it("only real schedules count: not a replaced draft, not a never-posted archive, a posted one that was archived", () => {
    const own = ["2027-02-27"];
    const weekends = ["2027-03-06", "2027-03-13"];
    const of = (id: string) => weekends.map((w): [string, string] => [w, id]);
    const newer = sched({ id: "new", createdAt: "2027-01-02 08:00:00" });
    expect(longest(own, { elsewhere: of("new"), schedules: [newer] })).toBe(3);
    const old = ctx({ elsewhere: of("later"), schedules: [LATER, newer] });
    expect(old.laterWeekends).toBeUndefined();
    const archived = sched({ status: "archived" });
    expect(
      longest(own, { elsewhere: of("later"), schedules: [archived] }),
    ).toBe(1);
    const posted = sched({ status: "archived", publishedAt: "2027-01-03" });
    expect(
      ctx({
        elsewhere: of("later"),
        schedules: [posted, newer],
      }).laterWeekends?.worked.get("n")?.size,
    ).toBe(2);
  });

  it("looks as far ahead as the record looks back: 26 weekends", () => {
    const elsewhere = Array.from({ length: 40 }, (_, i) =>
      addDays("2027-03-06", 7 * i),
    );
    expect(longest(["2027-02-27"], { elsewhere })).toBe(27);
  });

  it("without earlier or later schedules, and with the 7 days alone, as it was", () => {
    expect(longest(["2027-02-20", "2027-02-27"], {})).toBe(2);
    // A build that leaves the records out still reads its rows of those days.
    const c = ctx({ elsewhere: ["2027-03-06", "2027-03-13"] });
    const without = { ...c, laterWeekends: undefined };
    expect(decidingRunRows(without).map((r) => r.date)).toEqual(["2027-03-06"]);
  });

  it("what is shown looks back only; the headline does not read the later weekends", () => {
    const c = ctx({
      elsewhere: ["2027-01-30", "2027-03-06", "2027-03-13"],
    });
    const dates = (o: { outside: readonly { date: string }[] }) =>
      [...new Set(o.outside.map((r) => r.date))].sort();
    expect(dates(shownFigureOptions(c))).toEqual(["2027-01-30"]);
    expect(dates(decidingFigureOptions(c))).toEqual([
      "2027-01-30",
      "2027-03-06",
      "2027-03-13",
    ]);
  });
});

describe("the steps that count a run while building", () => {
  const TWO = ctx({ elsewhere: ["2027-03-06", "2027-03-13"] });
  const FREE = ctx();
  const LAST = "2027-02-27";
  const n = TWO.staffMap.get("n")!;
  const shift = TWO.shiftMap.get(`d-${LAST}`)!;

  it("the working state knows the weekends, and no hours or days of them", () => {
    const s = buildStateFrom([], TWO);
    expect(s.weekendRunWith("n", LAST, 6)).toBe(3);
    expect(s.clone().weekendRunWith("n", LAST, 6)).toBe(3);
    expect(s.weekendRunWith("other", LAST, 6)).toBe(1);
    // The row of the first week stays what it was; the second week adds none.
    expect(s.getStaffAssignments("n").map((r) => r.date)).toEqual([
      "2027-03-06",
    ]);
    expect(s.getWeeklyHours("n", "2027-03-13")).toBe(0);
    expect(s.getWeekendCount("n")).toBe(0);
  });

  it("first placement, scoring and the hand-back from agency see a third in a row", () => {
    const room = (c: SchedulerContext) =>
      hasWeekendRoom(n, shift, buildStateFrom([], c), { unitConfig });
    expect([room(TWO), room(FREE)]).toEqual([false, true]);
    const score = (c: SchedulerContext) =>
      softPenalty(
        n,
        shift,
        buildStateFrom([], c),
        FAIR,
        [],
        c.staffMap,
        false,
        unitConfig,
      );
    expect(score(TWO) - score(FREE)).toBeCloseTo(FAIR.consecutiveWeekends);
    const refused = (c: SchedulerContext) =>
      handBackBreaksWeekendLimit("fairness", n, LAST, buildStateFrom([], c), {
        unitConfig,
      });
    expect([refused(TWO), refused(FREE)]).toEqual([true, false]);
  });

  it("the search: gaining the third costs a streak, giving it up saves one", () => {
    const delta = (
      rows: AssignmentDraft[],
      removed: string | null,
      gained: string | null,
    ) =>
      staffConsecWeekendDelta(
        "n",
        removed,
        gained,
        buildStateFrom(rows, TWO),
        2,
        BALANCED,
      );
    expect(delta([], null, LAST)).toBeGreaterThan(0);
    expect(delta([draft("n", LAST)], LAST, null)).toBeLessThan(0);
    expect(delta([], null, "2027-02-20")).toBe(0);
    // One day of a pair: the weekend stays hers.
    expect(
      delta([draft("n", LAST), draft("n", "2027-02-28")], LAST, null),
    ).toBe(0);
  });

  it("the weekend sweep and the closing phase move the weekend that would make three", () => {
    const input = [
      draft("n", LAST),
      draft("n", "2027-02-10"),
      draft("other", "2027-02-23"),
      draft("other", "2027-02-06"),
    ];
    const holders = (rows: AssignmentDraft[]) =>
      rows
        .filter((r) => isWeekend(r.date))
        .map((r) => `${r.staffId} ${r.date}`)
        .sort();
    expect(weekendRunObjective(input, TWO).staffOver).toBe(1);
    for (const out of [
      breakWeekendRuns(input, TWO, FAIR),
      weekendRedistributionSweep([...input], TWO, FAIR),
    ]) {
      expect(weekendRunObjective(out, TWO).staffOver).toBe(0);
      expect(holders(out)).not.toContain(`n ${LAST}`);
    }
    // With nothing after the schedule there is no run and nothing moves.
    expect(breakWeekendRuns(input, FREE, FAIR)).toBe(input);
  });
});

describe("outgoingRun", () => {
  it("is empty without a record, for a nurse with no later weekend, and when the first one is free", () => {
    expect(outgoingRun(undefined, "n")).toEqual([]);
    const { laterWeekends } = ctx({ elsewhere: ["2027-03-13"] });
    expect(outgoingRun(laterWeekends, "n")).toEqual([]);
    expect(outgoingRun(laterWeekends, "other")).toEqual([]);
  });

  it.each([
    ["2027-02-26", ["2027-02-27", "2027-03-06"]], // a Friday
    ["2027-02-28", ["2027-03-06"]], // a Sunday
    ["2027-03-01", ["2027-03-06"]], // a Monday
  ])("starts at the first weekend after %s", (after, run) => {
    const worked = new Map([["n", new Set(["2027-02-27", "2027-03-06"])]]);
    expect(outgoingRun({ after, worked }, "n")).toEqual(run);
  });
});
