/**
 * The three fairness flags (Weekend Shifts Required, Consecutive Weekends
 * Penalty, Holiday Fairness) are about regular staff: full-time, part-time and
 * float. Per-diem and agency nurses choose the days they offer, so the flags
 * are noise for them; holiday fairness also leaves out a nurse who has no
 * assignment in the schedule being checked and shares over regular staff only.
 */
import { describe, it, expect } from "vitest";

import {
  weekendCountRule,
  consecutiveWeekendRule,
  holidayFairnessRule,
} from "@/lib/engine/rules/weekend-holiday-fairness";
import type { StaffInfo } from "@/lib/engine/rules/types";
import type { FairnessHistory } from "@/lib/history/fairness-history";
import { makeAssignment, makeContext, makeStaff } from "../helpers/context";

const person = (
  id: string,
  employmentType: string,
  over: Partial<StaffInfo> = {},
) => makeStaff({ id, firstName: id, lastName: "N", employmentType, ...over });

const staffMapOf = (...people: StaffInfo[]) =>
  new Map(people.map((p) => [p.id, p]));

// Five Saturdays: required 3, so two excess shifts; five weekends in a row,
// max 2, so one streak.
const FIVE_SATURDAYS = [
  "2026-02-07",
  "2026-02-14",
  "2026-02-21",
  "2026-02-28",
  "2026-03-07",
];

const saturdaysFor = (staffId: string) =>
  FIVE_SATURDAYS.map((date, i) =>
    makeAssignment({ id: `${staffId}-${i}`, staffId, date }),
  );

describe("weekend-count flags regular staff only", () => {
  const run = (employmentType: string) =>
    weekendCountRule.evaluate(
      makeContext({
        assignments: saturdaysFor("p"),
        staffMap: staffMapOf(person("p", employmentType)),
      }),
    );

  it("a full-time nurse with five weekend shifts is flagged twice", () => {
    expect(run("full_time")).toHaveLength(2);
  });

  it("part-time and float nurses are still flagged", () => {
    expect(run("part_time")).toHaveLength(2);
    expect(run("float")).toHaveLength(2);
  });

  it("a per-diem nurse who offered every weekend is not flagged", () => {
    expect(run("per_diem")).toHaveLength(0);
  });

  it("an agency nurse is not flagged", () => {
    expect(run("agency")).toHaveLength(0);
  });
});

describe("consecutive-weekends flags regular staff only", () => {
  const run = (employmentType: string) =>
    consecutiveWeekendRule.evaluate(
      makeContext({
        assignments: saturdaysFor("p"),
        staffMap: staffMapOf(person("p", employmentType)),
      }),
    );

  it("a full-time nurse with five weekends in a row is flagged", () => {
    const violations = run("full_time");
    expect(violations).toHaveLength(1);
    expect(violations[0].description).toContain("5 consecutive weekends");
  });

  it("a per-diem nurse who offered every weekend is not flagged", () => {
    expect(run("per_diem")).toHaveLength(0);
  });

  it("an agency nurse is not flagged", () => {
    expect(run("agency")).toHaveLength(0);
  });
});

describe("holiday-fairness: regular staff on this schedule, averaged over regular staff", () => {
  const H1 = { date: "2027-01-01", name: "New Year's Day" };
  const H2 = { date: "2027-05-31", name: "Memorial Day" };
  const H3 = { date: "2027-07-05", name: "Independence Day" };
  const holidays = [H1, H2, H3];
  const ordinaryDay = "2027-02-10";

  const worksHolidays = (staffId: string, days = holidays) =>
    days.map((h, i) =>
      makeAssignment({ id: `${staffId}-h${i}`, staffId, date: h.date }),
    );
  const worksOrdinaryDay = (staffId: string) =>
    makeAssignment({ id: `${staffId}-o`, staffId, date: ordinaryDay });

  const run = (
    assignments: ReturnType<typeof worksHolidays>,
    ...people: StaffInfo[]
  ) => runWith(undefined, assignments, ...people);
  const runWith = (
    fairnessHistory: FairnessHistory | undefined,
    assignments: ReturnType<typeof worksHolidays>,
    ...people: StaffInfo[]
  ) =>
    holidayFairnessRule.evaluate(
      makeContext({
        assignments,
        staffMap: staffMapOf(...people),
        publicHolidays: holidays,
        fairnessHistory,
        scheduleStartDate: "2027-01-01",
        scheduleEndDate: "2027-07-31",
      }),
    );

  it("a full-time nurse far above the average is still flagged", () => {
    const violations = run(
      [...worksHolidays("a"), worksOrdinaryDay("b"), worksOrdinaryDay("c")],
      person("a", "full_time"),
      person("b", "full_time"),
      person("c", "full_time"),
    );
    expect(violations.map((v) => v.staffId)).toEqual(["a"]);
    expect(violations[0].description).toContain("above a fair number of 1.0");
  });

  it("per-diem and agency nurses who worked every holiday are not flagged", () => {
    const violations = run(
      [
        ...worksHolidays("a"),
        ...worksHolidays("pd"),
        ...worksHolidays("ag"),
        worksOrdinaryDay("b"),
        worksOrdinaryDay("c"),
      ],
      person("a", "full_time"),
      person("b", "full_time"),
      person("c", "full_time"),
      person("pd", "per_diem"),
      person("ag", "agency"),
    );
    expect(violations.map((v) => v.staffId)).toEqual(["a"]);
  });

  it("the average ignores per-diem and agency staff (no flag from a diluted average)", () => {
    // Two regular nurses worked all three holidays and two per-diem nurses none.
    // Over everybody the average is 1.5 and 3 is more than one above it (the old
    // flag); over regular staff it is 3.0 and nobody is out of line.
    const violations = run(
      [
        ...worksHolidays("a"),
        ...worksHolidays("b"),
        worksOrdinaryDay("pd1"),
        worksOrdinaryDay("pd2"),
      ],
      person("a", "full_time"),
      person("b", "full_time"),
      person("pd1", "per_diem"),
      person("pd2", "per_diem"),
    );
    expect(violations).toHaveLength(0);
  });

  it("the average counts the regular staff's holidays only, history included", () => {
    // a: 2 holidays on record + 1 here = 3; b and c: none; a per-diem nurse with
    // 3 on record is not counted. Shared by a, b and c: 1.0 each.
    const ids = ["a", "b", "c"];
    const earlier = [
      ["2026-09-07", "Labor Day"],
      ["2026-11-26", "Thanksgiving"],
    ].map(([key, name]) => ({ key, name, days: [key] }));
    const keys = new Set(earlier.map((h) => h.key));
    const record = {
      before: "2027-01-01",
      from: "2026-07-03",
      schedulesRead: [],
      earlierWeekends: new Map(),
      available: new Map(),
      holidays: {
        from: "2026-08-01",
        earlier,
        worked: new Map([
          ["a", keys],
          ["pd", keys],
        ]),
        workedOn: new Map(
          ["a", "pd"].map((id) => [
            id,
            new Set(earlier.flatMap((h) => h.days)),
          ]),
        ),
        had: new Map(ids.map((id) => [id, keys])),
        onLeave: new Map(),
        beforeHire: new Map(),
        lastTime: new Map(),
      },
    } satisfies FairnessHistory;
    const violations = runWith(
      record,
      [
        makeAssignment({ id: "a-h", staffId: "a", date: H1.date }),
        worksOrdinaryDay("b"),
        worksOrdinaryDay("c"),
        worksOrdinaryDay("pd"),
      ],
      person("a", "full_time"),
      person("b", "full_time"),
      person("c", "full_time"),
      person("pd", "per_diem"),
    );
    expect(violations.map((v) => v.staffId)).toEqual(["a"]);
    expect(violations[0].description).toContain("; 3 of 5 possible holidays");
    expect(violations[0].description).toContain("above a fair number of 1.0");
  });

  it("a regular nurse with no assignment in this schedule is not flagged", () => {
    // a and d worked all three holidays; b has an ordinary shift; c has nothing
    // here. Average over the four regular nurses is 1.5. Below it by more than
    // one: b and c; only b is on this schedule.
    const violations = run(
      [...worksHolidays("a"), ...worksHolidays("d"), worksOrdinaryDay("b")],
      person("a", "full_time"),
      person("b", "full_time"),
      person("c", "full_time"),
      person("d", "full_time"),
    );
    const ids = violations.map((v) => v.staffId).sort();
    expect(ids).toEqual(["a", "b", "d"]);
    expect(ids).not.toContain("c");
  });

  it("a weekend-exempt regular nurse is still skipped", () => {
    const violations = run(
      [...worksHolidays("a"), worksOrdinaryDay("b"), worksOrdinaryDay("c")],
      person("a", "full_time", { weekendExempt: true }),
      person("b", "full_time"),
      person("c", "full_time"),
    );
    expect(violations.map((v) => v.staffId)).not.toContain("a");
  });
});
