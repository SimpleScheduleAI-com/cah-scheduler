/**
 * The runner's measure of a candidate (final review m-c): the verdict compares
 * unrounded scores; only what is stored is rounded to two decimals. Rounded
 * first, weekend scores of 0.1251 and 0.1249 read as 0.13 and 0.12, a
 * difference of 0.01 that passes SCORE_EPSILON (0.005), so a candidate no
 * kinder than Balanced was offered as kinder.
 */
import { describe, it, expect, vi } from "vitest";
import { measureCandidate } from "@/lib/engine/scheduler/runner";
import { weekendShareFairness } from "@/lib/engine/scheduler/weekend-share";
import { chooseCandidate, isKinder } from "@/lib/scenarios/variants";
import type {
  AssignmentDraft,
  SchedulerContext,
} from "@/lib/engine/scheduler/types";
import { defaultUnitConfig, makeShift, makeStaff } from "../helpers/context";

// The runner module opens the database on import; nothing here reads it.
vi.mock("@/db", () => ({ db: {}, sqlite: {} }));
vi.mock("@/lib/engine/scheduler/weekend-share", async () => {
  const actual = await vi.importActual<
    typeof import("@/lib/engine/scheduler/weekend-share")
  >("@/lib/engine/scheduler/weekend-share");
  return {
    ...actual,
    weekendShareFairness: vi.fn(actual.weekendShareFairness),
  };
});

const shift = makeShift({ id: "sh-1", date: "2026-02-02", unit: "Med-Surg" });
const staff = [
  makeStaff({ id: "a", homeUnit: "Med-Surg" }),
  makeStaff({ id: "b", homeUnit: "Med-Surg" }),
];
const context: SchedulerContext = {
  scheduleId: "sched-1",
  shifts: [shift],
  shiftMap: new Map([[shift.id, shift]]),
  staffList: staff,
  staffMap: new Map(staff.map((s) => [s.id, s])),
  prnAvailability: [],
  staffLeaves: [],
  unitConfig: { ...defaultUnitConfig, name: "Med-Surg" },
  scheduleUnit: "Med-Surg",
  publicHolidays: [],
  priorAssignments: [],
};
const on = (staffId: string): AssignmentDraft => ({
  shiftId: shift.id,
  staffId,
  date: shift.date,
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

describe("measureCandidate", () => {
  it("carries unrounded scores to the verdict: weekend scores 0.1251 and 0.1249 are not kinder; the stored scores are rounded", () => {
    vi.mocked(weekendShareFairness)
      .mockReturnValueOnce(0.1251) // Balanced
      .mockReturnValueOnce(0.1249); // the candidate
    const balancedDrafts = [on("a")];
    const balanced = measureCandidate(
      "balanced",
      balancedDrafts,
      [],
      "fairness",
      context,
      balancedDrafts,
    );
    const candidate = measureCandidate(
      "own run",
      [on("b")],
      [],
      "fairness",
      context,
      balancedDrafts,
    );

    expect(balanced.weekendScore).toBe(0.1251);
    expect(candidate.weekendScore).toBe(0.1249);
    expect(balanced.score.fairness).toBe(0.13);
    expect(candidate.score.fairness).toBe(0.12);
    expect(candidate.changedPairs).toBe(1);
    expect(isKinder(candidate, balanced)).toBe(false);
    expect(chooseCandidate(candidate, candidate, balanced, "fairness")).toBe(
      null,
    );
  });
});
