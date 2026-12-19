/**
 * A date's weekday and its display do not depend on the time zone.
 *
 * A schedule date is a YYYY-MM-DD string; `new Date("2027-01-02")` is UTC
 * midnight, and `getDay()` or `toLocaleDateString` then read it in the
 * server's (or the browser's) time zone: in Texas (UTC-6) Saturday 2 January
 * 2027 read as Friday 1 January. Every weekday read goes through
 * `src/lib/date/week.ts`; every display of a date-only string goes through
 * `src/lib/date/display.ts`. This file runs the pure functions that read a
 * weekday under America/Chicago.
 *
 * The time zone is set here, before any date is read; it is restored after.
 */
const ORIGINAL_TZ = process.env.TZ;
process.env.TZ = "America/Chicago";

// No database queries here, but imported modules open @/db: an empty scratch file.
import "../helpers/empty-scratch-db";
import { describe, it, expect, afterAll, afterEach, vi } from "vitest";
import { utcDayOfWeek } from "@/lib/date/week";
import { formatDateAs } from "@/lib/date/display";
import { expandWeekdayNamesToDates } from "@/lib/prn-availability";
import {
  weekendCountRule,
  consecutiveWeekendRule,
} from "@/lib/engine/rules/weekend-holiday-fairness";
import { weekendFairnessRule } from "@/lib/engine/rules/weekend-fairness";
import { overtimeCostRule } from "@/lib/engine/rules/overtime-cost";
import { passesHardRules } from "@/lib/engine/scheduler/eligibility";
import { getShiftPriority } from "@/lib/engine/scheduler/greedy";
import { SchedulerState } from "@/lib/engine/scheduler/state";
import type { SchedulerContext } from "@/lib/engine/scheduler/types";
import {
  defaultUnitConfig,
  makeAssignment,
  makeContext,
  makeShift,
  makeStaff,
} from "../helpers/context";

afterAll(() => {
  if (ORIGINAL_TZ === undefined) delete process.env.TZ;
  else process.env.TZ = ORIGINAL_TZ;
});

afterEach(() => {
  vi.useRealTimers();
});

const SATURDAY = "2027-01-02";
const SUNDAY = "2027-01-03";
const MONDAY = "2027-01-04";

describe("the test runs west of UTC", () => {
  it("the local reading of a Saturday is the day before", () => {
    expect(new Date(SATURDAY).getDay()).toBe(5);
    expect(utcDayOfWeek(SATURDAY)).toBe(6);
  });
});

describe("weekend-count reads a weekend in UTC", () => {
  const ctxFor = (dates: string[]) =>
    makeContext({
      unitConfig: { ...defaultUnitConfig, weekendShiftsRequired: 0 },
      scheduleStartDate: "2026-12-28",
      scheduleEndDate: "2027-02-07",
      assignments: dates.map((date, i) =>
        makeAssignment({ id: `a${i}`, staffId: "s1", date }),
      ),
      staffMap: new Map([["s1", makeStaff({ id: "s1" })]]),
    });

  // The limit is never below one weekend (1.26.0), so two weekends one week
  // apart are one over it.
  const weekLater = (date: string) =>
    new Date(Date.parse(`${date}T00:00:00Z`) + 7 * 86_400_000)
      .toISOString()
      .slice(0, 10);

  it("a Saturday and a Sunday are weekend shifts", () => {
    expect(
      weekendCountRule.evaluate(ctxFor([SATURDAY, weekLater(SATURDAY)])),
    ).toHaveLength(1);
    expect(
      weekendCountRule.evaluate(ctxFor([SUNDAY, weekLater(SUNDAY)])),
    ).toHaveLength(1);
  });

  it("a Monday is not", () => {
    expect(
      weekendCountRule.evaluate(ctxFor([MONDAY, weekLater(MONDAY)])),
    ).toHaveLength(0);
  });
});

describe("consecutive-weekends reads a weekend in UTC", () => {
  const ctxFor = (dates: string[], max: number) =>
    makeContext({
      unitConfig: { ...defaultUnitConfig, maxConsecutiveWeekends: max },
      assignments: dates.map((date, i) =>
        makeAssignment({ id: `a${i}`, staffId: "s1", date }),
      ),
      staffMap: new Map([["s1", makeStaff({ id: "s1" })]]),
    });

  it("a Saturday is a weekend, a Monday is not", () => {
    expect(consecutiveWeekendRule.evaluate(ctxFor([SATURDAY], 0))).toHaveLength(
      1,
    );
    expect(consecutiveWeekendRule.evaluate(ctxFor([MONDAY], 0))).toHaveLength(
      0,
    );
  });

  it("a Saturday and its Sunday are one weekend", () => {
    expect(
      consecutiveWeekendRule.evaluate(ctxFor([SATURDAY, SUNDAY], 1)),
    ).toHaveLength(0);
  });

  it("two Saturdays a week apart across New Year are two in a row", () => {
    const violations = consecutiveWeekendRule.evaluate(
      ctxFor(["2026-12-26", SATURDAY], 1),
    );
    expect(violations).toHaveLength(1);
    expect(violations[0].description).toContain("2 consecutive weekends");
  });
});

describe("weekend-fairness (not registered) reads a weekend in UTC", () => {
  it("counts Saturdays as weekend shifts", () => {
    const saturdays = ["2027-01-02", "2027-01-09", "2027-01-16", "2027-01-23"];
    const staffMap = new Map(
      ["a", "b", "c", "d"].map((id) => [id, makeStaff({ id })]),
    );
    const assignments = [
      ...saturdays.map((date, i) =>
        makeAssignment({ id: `w${i}`, staffId: "a", date }),
      ),
      ...["b", "c", "d"].map((id) =>
        makeAssignment({ id: `m-${id}`, staffId: id, date: MONDAY }),
      ),
    ];
    const violations = weekendFairnessRule.evaluate(
      makeContext({ assignments, staffMap }),
    );
    expect(violations.map((v) => v.staffId)).toEqual(["a"]);
  });
});

describe("overtime-cost groups days into the Monday-to-Sunday week in UTC", () => {
  it("Saturday and Sunday belong to the week of the Monday before", () => {
    const assignments = [SATURDAY, SATURDAY, SUNDAY, SUNDAY].map((date, i) =>
      makeAssignment({ id: `a${i}`, staffId: "s1", date, durationHours: 12 }),
    );
    const violations = overtimeCostRule.evaluate(
      makeContext({
        assignments,
        staffMap: new Map([["s1", makeStaff({ id: "s1", fte: 1 })]]),
      }),
    );
    expect(violations).toHaveLength(1);
    expect(violations[0].description).toContain("week of 2026-12-28");
  });

  it("a Monday starts a new week", () => {
    const assignments = [SUNDAY, MONDAY, MONDAY, MONDAY, MONDAY].map(
      (date, i) =>
        makeAssignment({ id: `a${i}`, staffId: "s1", date, durationHours: 12 }),
    );
    const violations = overtimeCostRule.evaluate(
      makeContext({
        assignments,
        staffMap: new Map([["s1", makeStaff({ id: "s1", fte: 1 })]]),
      }),
    );
    expect(violations).toHaveLength(1);
    expect(violations[0].description).toContain("week of 2027-01-04");
  });
});

describe("the generator reads a weekend in UTC", () => {
  const schedulerContext = (): SchedulerContext =>
    ({
      scheduleId: "sched-1",
      shifts: [],
      staffList: [],
      staffMap: new Map(),
      prnAvailability: [],
      staffLeaves: [],
      unitConfig: defaultUnitConfig,
      scheduleUnit: "Med-Surg",
      publicHolidays: [],
    }) as unknown as SchedulerContext;

  const staff = makeStaff({
    id: "staff-1",
    homeUnit: "Med-Surg",
    crossTrainedUnits: [],
  });
  const onCall = (date: string) =>
    makeShift({ date, shiftType: "on_call", unit: "Med-Surg" });

  function stateWithOnCallWeekend() {
    const state = new SchedulerState();
    state.addAssignment({
      shiftId: "sh-existing",
      staffId: "staff-1",
      date: "2027-01-16",
      shiftType: "on_call",
      startTime: "07:00",
      endTime: "19:00",
      durationHours: 12,
      unit: "Med-Surg",
      isChargeNurse: false,
      isOvertime: false,
      isFloat: false,
      floatFromUnit: null,
    });
    return state;
  }

  it("the on-call weekend limit: a second Saturday on call in the month is refused", () => {
    const state = stateWithOnCallWeekend();
    const ctx = schedulerContext();
    expect(passesHardRules(staff, onCall(SATURDAY), state, ctx)).toBe(false);
  });

  it("the on-call weekend limit: a Monday on call is not a weekend", () => {
    const state = stateWithOnCallWeekend();
    expect(
      passesHardRules(staff, onCall(MONDAY), state, schedulerContext()),
    ).toBe(true);
  });

  it("weekend ICU charge shifts are placed before weekday ones", () => {
    const charge = (date: string) =>
      makeShift({ date, unit: "ICU", requiresChargeNurse: true });
    expect(getShiftPriority(charge(SATURDAY))).toBe(1);
    expect(getShiftPriority(charge(SUNDAY))).toBe(1);
    expect(getShiftPriority(charge(MONDAY))).toBe(2);
  });
});

describe("per-diem availability days, expanded from day names", () => {
  it("'Monday' gives only Mondays when it is 8 pm on a Monday in Texas", () => {
    // Monday 4 January 2027, 8 pm in Texas is already Tuesday in UTC.
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2027-01-05T02:00:00Z"));
    const dates = expandWeekdayNamesToDates(["Monday"]);
    expect(dates.length).toBeGreaterThan(50);
    expect(dates.every((d) => utcDayOfWeek(d) === 1)).toBe(true);
    expect(dates[0]).toBe(MONDAY);
  });

  it("Saturday and Sunday give weekend days", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2027-01-05T02:00:00Z"));
    const dates = expandWeekdayNamesToDates(["Saturday", "Sunday"]);
    expect(dates.every((d) => [0, 6].includes(utcDayOfWeek(d)))).toBe(true);
    expect(dates[0]).toBe("2027-01-09");
  });

  it("no days gives no dates, unknown names are ignored", () => {
    expect(expandWeekdayNamesToDates([])).toEqual([]);
    expect(expandWeekdayNamesToDates(["Funday"])).toEqual([]);
  });
});

describe("a date-only string is shown as the day it holds", () => {
  it("formatDateAs: Saturday 2 January 2027 is 2 January in Texas", () => {
    expect(formatDateAs(SATURDAY, "EEE, MMM d")).toBe("Sat, Jan 2");
    expect(formatDateAs(SATURDAY, "M/d/yyyy")).toBe("1/2/2027");
    expect(formatDateAs(MONDAY, "MMM d")).toBe("Jan 4");
  });
});
