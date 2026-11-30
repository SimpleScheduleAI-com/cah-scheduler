/**
 * The preference part of scoreFromDrafts: mismatches over checks (shift type,
 * preferred days off, avoid weekends). Pinned in values that do not depend on
 * the machine's time zone, so the count can move to preference-misses.ts
 * without the score changing.
 */
import { describe, it, expect, vi } from "vitest";
import { scoreFromDrafts } from "@/lib/engine/scheduler/runner";
import type {
  AssignmentDraft,
  SchedulerContext,
} from "@/lib/engine/scheduler/types";
import type { StaffInfo } from "@/lib/engine/rules/types";
import { defaultUnitConfig, makeShift, makeStaff } from "../helpers/context";

// The runner module opens the database on import; nothing here reads it.
vi.mock("@/db", () => ({ db: {}, sqlite: {} }));

const ALL_DAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

const prefs = (over: Partial<NonNullable<StaffInfo["preferences"]>> = {}) => ({
  preferredShift: "any",
  maxHoursPerWeek: 40,
  maxConsecutiveDays: 3,
  preferredDaysOff: [] as string[],
  avoidWeekends: false,
  ...over,
});

const draft = (staffId: string, date: string): AssignmentDraft => ({
  shiftId: `sh-${date}`,
  staffId,
  date,
  shiftType: "day",
  startTime: "07:00",
  endTime: "19:00",
  durationHours: 12,
  unit: "Med-Surg",
  isChargeNurse: false,
  isOvertime: false,
  isFloat: false,
  floatFromUnit: null,
});

function contextFor(staff: StaffInfo[], dates: string[]): SchedulerContext {
  const shifts = dates.map((date) =>
    makeShift({ id: `sh-${date}`, date, unit: "Med-Surg" }),
  );
  return {
    scheduleId: "sched-1",
    shifts,
    shiftMap: new Map(shifts.map((s) => [s.id, s])),
    staffList: staff,
    staffMap: new Map(staff.map((s) => [s.id, s])),
    prnAvailability: [],
    staffLeaves: [],
    unitConfig: { ...defaultUnitConfig, name: "Med-Surg" },
    scheduleUnit: "Med-Surg",
    publicHolidays: [],
  };
}

describe("scoreFromDrafts: preference", () => {
  const dates = ["2026-01-05", "2026-01-06"];

  it("is 0 when nobody has preferences", () => {
    const ctx = contextFor([makeStaff({ id: "a" })], dates);
    expect(scoreFromDrafts([draft("a", dates[0])], ctx).preference).toBe(0);
  });

  it("an 'any' nurse with no days off is one check and no miss", () => {
    const ctx = contextFor(
      [makeStaff({ id: "a", preferences: prefs() })],
      dates,
    );
    expect(scoreFromDrafts([draft("a", dates[0])], ctx).preference).toBe(0);
  });

  it("a night nurse on a day shift is one miss in one check", () => {
    const ctx = contextFor(
      [makeStaff({ id: "a", preferences: prefs({ preferredShift: "night" }) })],
      dates,
    );
    expect(scoreFromDrafts([draft("a", dates[0])], ctx).preference).toBe(1);
  });

  it("a nurse who prefers the shift she works has no miss", () => {
    const ctx = contextFor(
      [makeStaff({ id: "a", preferences: prefs({ preferredShift: "day" }) })],
      dates,
    );
    expect(scoreFromDrafts([draft("a", dates[0])], ctx).preference).toBe(0);
  });

  it("a nurse who prefers every day off adds a second check and a second miss", () => {
    const ctx = contextFor(
      [
        makeStaff({
          id: "a",
          preferences: prefs({
            preferredShift: "night",
            preferredDaysOff: ALL_DAYS,
          }),
        }),
        makeStaff({ id: "b", preferences: prefs() }),
      ],
      dates,
    );
    // a: 2 checks, 2 misses; b: 1 check, 0 misses: 2 / 3, rounded to 0.67.
    expect(
      scoreFromDrafts([draft("a", dates[0]), draft("b", dates[0])], ctx)
        .preference,
    ).toBe(0.67);
  });
});
