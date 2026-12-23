/**
 * The scheduler's working state answers "does she work that weekend" for the
 * weekends before the schedule from the record of earlier schedules (1.34.0),
 * and everything that counts a run while building asks it: first placement,
 * placement scoring, the hand-back from agency, the search and the sweep.
 *
 * The schedule starts Monday 2027-02-01. Nurse "two" arrives with the weekends
 * of 23 and 30 January; nurse "none" with nothing. The unit allows 2 in a row.
 * The shift asked about is the day shift of Saturday 2027-02-06.
 */
import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import { hasWeekendRoom } from "@/lib/engine/scheduler/choice";
import { staffConsecWeekendDelta } from "@/lib/engine/scheduler/local-search";
import { softPenalty } from "@/lib/engine/scheduler/scoring";
import { SchedulerState } from "@/lib/engine/scheduler/state";
import type { AssignmentDraft } from "@/lib/engine/scheduler/types";
import { buildStateFrom } from "@/lib/engine/scheduler/understaffed";
import { handBackBreaksWeekendLimit } from "@/lib/engine/scheduler/weekend-limit";
import { BALANCED, FAIR } from "@/lib/engine/scheduler/weight-profiles";
import type { FairnessHistory } from "@/lib/history/fairness-history";
import { defaultUnitConfig, makeShift, makeStaff } from "../helpers/context";

const START = "2027-02-01";
const [JAN16, JAN23, JAN30] = ["2027-01-16", "2027-01-23", "2027-01-30"];
const FEB6 = "2027-02-06";

const record = (
  weekends: Record<string, string[]>,
  before = START,
): FairnessHistory => ({
  before,
  from: "2026-08-03",
  schedulesRead: [],
  earlierWeekends: new Map(
    Object.entries(weekends).map(([id, w]) => [id, new Set(w)]),
  ),
  available: new Map(),
});
const RECORD = record({ two: [JAN23, JAN30] });

const row = (
  staffId: string,
  date: string,
  over: Partial<AssignmentDraft> = {},
): AssignmentDraft => ({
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
  ...over,
});
/** A row of the 7 days before the start, as the context seeds it. */
const seeded = (staffId: string, date: string) =>
  row(staffId, date, { outside: true, outsideWindow: "before" });

const unitConfig = {
  ...defaultUnitConfig,
  weekendShiftsRequired: 3,
  maxConsecutiveWeekends: 2,
};
const shift = makeShift({ id: "sat", date: FEB6 });
const two = makeStaff({ id: "two" });
const none = makeStaff({ id: "none" });
const stateOf = (
  rows: AssignmentDraft[] = [],
  history: FairnessHistory | undefined = RECORD,
  priorAssignments: AssignmentDraft[] = [],
) => buildStateFrom(rows, { priorAssignments, fairnessHistory: history });

describe("SchedulerState and the record", () => {
  it("answers earlier weekends from the record, and hours and days from its rows alone", () => {
    const s = stateOf();
    expect(s.worksWeekend("two", JAN23)).toBe(true);
    expect(s.worksWeekend("two", JAN30)).toBe(true);
    expect(s.worksWeekend("two", JAN16)).toBe(false);
    expect(s.weekendRunWith("two", FEB6, 6)).toBe(3);
    expect(s.weekendRunWith("none", FEB6, 6)).toBe(1);
    expect(s.hasWorkedDate("two", JAN30)).toBe(false);
    expect(s.getStaffAssignments("two")).toEqual([]);
    expect(s.getWeeklyHours("two", JAN30)).toBe(0);
    expect(s.getWeekendCount("two")).toBe(0);
    expect(s.totalAssignmentCount()).toBe(0);
  });

  it("a seeded row the record does not hold makes no earlier weekend; without a record it does", () => {
    const rows = [seeded("none", JAN30)];
    expect(stateOf([], RECORD, rows).worksWeekend("none", JAN30)).toBe(false);
    const bare = buildStateFrom([], { priorAssignments: rows });
    expect(bare.worksWeekend("none", JAN30)).toBe(true);
    expect(bare.weekendsBeforeSchedule("none")).toBeNull();
  });

  it("a weekend the start splits: either day makes it hers, once", () => {
    const sunday = "2027-01-31";
    const h = record({ two: [JAN23, JAN30] }, sunday);
    expect(stateOf([], h).worksWeekend("two", JAN30)).toBe(true);
    const s = stateOf([row("none", sunday)], h);
    expect(s.worksWeekend("none", JAN30)).toBe(true);
    expect(s.weekendRunWith("none", FEB6, 6)).toBe(2);
    // Saturday from the record and Sunday here: still one weekend.
    expect(
      stateOf([row("two", sunday)], h).weekendRunWith("two", FEB6, 6),
    ).toBe(3);
  });

  it("a clone keeps the record", () => {
    expect(stateOf().clone().worksWeekend("two", JAN30)).toBe(true);
  });
});

describe("the places that count a run while building", () => {
  it("first placement: no room for a third weekend in a row across the start", () => {
    const room = (s: typeof two, state: SchedulerState) =>
      hasWeekendRoom(s, shift, state, { unitConfig });
    expect(room(two, stateOf())).toBe(false);
    expect(room(none, stateOf())).toBe(true);
    expect(room(two, stateOf([], record({ two: [JAN30] })))).toBe(true);
    // She was off on the last weekend: the run ended there.
    expect(room(two, stateOf([], record({ two: [JAN16, JAN23] })))).toBe(true);
  });

  it("placement scoring: the run penalty counts the record's weekends, and grows with each", () => {
    const score = (weekends: string[]) =>
      softPenalty(
        two,
        shift,
        stateOf([], record({ two: weekends })),
        FAIR,
        [],
        new Map([["two", two]]),
        false,
        unitConfig,
      );
    const level = score([]);
    expect(score([JAN30]) - level).toBeCloseTo(0);
    expect(score([JAN30, JAN23]) - level).toBeCloseTo(
      FAIR.consecutiveWeekends * 1,
    );
    expect(score([JAN30, JAN23, JAN16]) - level).toBeCloseTo(
      FAIR.consecutiveWeekends * 1.5,
    );
  });

  it("a weekend-exempt nurse is scored as before: the run is not her measure", () => {
    const exempt = makeStaff({ id: "two", weekendExempt: true });
    const score = (h: FairnessHistory) =>
      softPenalty(
        exempt,
        shift,
        stateOf([], h),
        BALANCED,
        [],
        new Map([["two", exempt]]),
        false,
        unitConfig,
      );
    expect(score(RECORD)).toBe(score(record({})));
  });

  it("the hand-back from agency: refused on Fairness when she arrives with two, not on Cost", () => {
    const refused = (policy: "fairness" | "cost", staff = two) =>
      handBackBreaksWeekendLimit(policy, staff, FEB6, stateOf(), {
        unitConfig,
      });
    expect(refused("fairness")).toBe(true);
    expect(refused("cost")).toBe(false);
    expect(refused("fairness", none)).toBe(false);
    expect(
      refused(
        "fairness",
        makeStaff({ id: "two", employmentType: "per_diem", fte: 0 }),
      ),
    ).toBe(false);
  });

  it("the search: gaining a third in a row costs a streak, giving it up saves one", () => {
    const delta = (
      state: SchedulerState,
      removed: string | null,
      gained: string | null,
      id = "two",
    ) => staffConsecWeekendDelta(id, removed, gained, state, 2, BALANCED);
    expect(delta(stateOf(), null, FEB6)).toBeGreaterThan(0);
    expect(delta(stateOf(), null, FEB6, "none")).toBe(0);
    expect(delta(stateOf([row("two", FEB6)]), FEB6, null)).toBeLessThan(0);
    // Her seeded Sunday of 30/31 January is not hers to give away here.
    const withSeed = stateOf([row("two", FEB6)], RECORD, [
      seeded("two", "2027-01-31"),
    ]);
    expect(delta(withSeed, null, "2027-02-07")).toBe(0);
    // An abandoned draft's weekend adds none.
    expect(
      delta(
        stateOf([row("none", FEB6)], RECORD, [seeded("none", JAN30)]),
        null,
        "2027-02-13",
        "none",
      ),
    ).toBe(0);
  });
});

/**
 * A state built without the record would quietly stop at the start of the
 * schedule again. Two files build one of their own on purpose: they check hard
 * rules only, where a weekend is not a question.
 */
it("every scheduler state is built from the context, by buildStateFrom", () => {
  const root = path.join(process.cwd(), "src");
  const files = (fs.readdirSync(root, { recursive: true }) as string[]).filter(
    (f) => /\.tsx?$/.test(f) && !f.includes("__tests__"),
  );
  const holding = (text: RegExp) =>
    files
      .filter((f) => text.test(fs.readFileSync(path.join(root, f), "utf8")))
      .sort();
  expect(holding(/new SchedulerState\(/)).toEqual([
    "app/api/shifts/[id]/eligible-staff/route.ts",
    "lib/coverage/place-check.ts",
    "lib/engine/scheduler/state.ts", // clone
    "lib/engine/scheduler/understaffed.ts", // buildStateFrom
  ]);
  expect(holding(/(?<!function )buildStateFrom\([^)]*[pP]rior/)).toEqual([]);
});
