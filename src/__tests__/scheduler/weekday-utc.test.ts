/**
 * The preference measure reads a date's weekday in UTC (final review I6).
 *
 * A schedule date is a YYYY-MM-DD string; `new Date("2027-01-02")` is UTC
 * midnight, and `getDay()` or `toLocaleDateString` then read it in the
 * server's time zone: on a server west of UTC that is the evening before, so
 * Saturday 2 January 2027 read as Friday. The card's count, the stored
 * preference score, the generator's soft penalty and the schedule page's
 * preference flags are one measure and read the weekday the same way, through
 * `weekdayName` and `utcDayOfWeek` (`src/lib/date/week.ts`).
 *
 * The time zone is set here, before any date is read; it is restored after.
 */
const ORIGINAL_TZ = process.env.TZ;
process.env.TZ = "America/Chicago";

import { describe, it, expect, afterAll } from "vitest";
import { weekdayName } from "@/lib/date/week";
import { preferenceChecks } from "@/lib/scenarios/preference-misses";
import { softPenalty, WEEKEND_DAY_OFF } from "@/lib/engine/scheduler/scoring";
import { SchedulerState } from "@/lib/engine/scheduler/state";
import { BALANCED } from "@/lib/engine/scheduler/weight-profiles";
import { preferenceMatchRule } from "@/lib/engine/rules/preference-match";
import type { StaffInfo } from "@/lib/engine/rules/types";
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

const SATURDAY = "2027-01-02";

const prefs = (
  over: Partial<NonNullable<StaffInfo["preferences"]>> = {},
): NonNullable<StaffInfo["preferences"]> => ({
  preferredShift: "any",
  maxHoursPerWeek: 40,
  maxConsecutiveDays: 5,
  preferredDaysOff: [],
  avoidWeekends: false,
  ...over,
});

describe("the weekday of a date, read in UTC, on a server west of UTC", () => {
  it("the test runs west of UTC: the local reading is the day before", () => {
    expect(new Date(SATURDAY).getDay()).toBe(5);
  });

  it("weekdayName: 2027-01-02 is a Saturday", () => {
    expect(weekdayName(SATURDAY)).toBe("Saturday");
    expect(weekdayName("2027-01-03")).toBe("Sunday");
    expect(weekdayName("2027-01-04")).toBe("Monday");
  });

  it("preferenceChecks (the card's count and the stored score): Saturday off and no weekends are missed, Friday off is not", () => {
    expect(
      preferenceChecks(
        prefs({ preferredDaysOff: ["Saturday"] }),
        SATURDAY,
        "day",
      ),
    ).toEqual({ checks: 2, misses: 1 });
    expect(
      preferenceChecks(
        prefs({ preferredDaysOff: ["Friday"] }),
        SATURDAY,
        "day",
      ),
    ).toEqual({ checks: 2, misses: 0 });
    expect(
      preferenceChecks(prefs({ avoidWeekends: true }), SATURDAY, "day"),
    ).toEqual({ checks: 2, misses: 1 });
  });

  it("softPenalty (what the generator optimises): a Saturday-off wish costs on Saturday, a Friday-off wish does not", () => {
    const shift = makeShift({ id: "sat", date: SATURDAY });
    const penalty = (
      p: NonNullable<StaffInfo["preferences"]>,
      employmentType = "full_time",
    ) =>
      softPenalty(
        makeStaff({ id: "n", preferences: p, employmentType }),
        shift,
        new SchedulerState(),
        BALANCED,
        [],
        new Map(),
        false,
        defaultUnitConfig,
      );
    const none = penalty(prefs());
    // A regular nurse's Saturday off gives way to the weekend terms (1.26.0):
    // it costs the weekend weight times WEEKEND_DAY_OFF; a per-diem nurse's
    // is an ordinary day-off wish.
    expect(penalty(prefs({ preferredDaysOff: ["Saturday"] }))).toBeCloseTo(
      none + BALANCED.weekendCount * WEEKEND_DAY_OFF,
    );
    expect(
      penalty(prefs({ preferredDaysOff: ["Saturday"] }), "per_diem"),
    ).toBeCloseTo(penalty(prefs(), "per_diem") + BALANCED.preference * 0.7);
    expect(penalty(prefs({ preferredDaysOff: ["Friday"] }))).toBeCloseTo(none);
    expect(penalty(prefs({ avoidWeekends: true }))).toBeCloseTo(
      none + BALANCED.preference * 0.6,
    );
  });

  it("preference-match (the schedule page's flags): Saturday off and no weekends are flagged on Saturday", () => {
    const flags = (p: NonNullable<StaffInfo["preferences"]>) =>
      preferenceMatchRule.evaluate(
        makeContext({
          assignments: [
            makeAssignment({ staffId: "n", shiftType: "day", date: SATURDAY }),
          ],
          staffMap: new Map([["n", makeStaff({ id: "n", preferences: p })]]),
        }),
      );
    const off = flags(prefs({ preferredDaysOff: ["Saturday"] }));
    expect(off).toHaveLength(1);
    expect(off[0].description).toContain("prefers Saturday off");
    expect(flags(prefs({ preferredDaysOff: ["Friday"] }))).toHaveLength(0);
    expect(flags(prefs({ avoidWeekends: true }))).toHaveLength(1);
  });
});
