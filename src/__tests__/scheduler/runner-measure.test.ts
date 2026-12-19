/**
 * The runner's measure of a build (final review m-c): scores are carried
 * unrounded; only what is stored is rounded to two decimals. Rounded first,
 * weekend scores of 0.1251 and 0.1249 read as 0.13 and 0.12, a difference of
 * 0.01 that passes SCORE_EPSILON (0.005), so the free-exchange guard (isKinder)
 * would take a schedule no kinder than the baseline as kinder. The measure
 * also carries the six figures of the fairness order, which agree with its
 * own staff overtime and preference counts, its cost score, its pairs key and,
 * given rates, its dollars.
 */
import { describe, it, expect, vi } from "vitest";
import { measureCandidate } from "@/lib/engine/scheduler/runner";
import { weekendShareFairness } from "@/lib/engine/scheduler/weekend-share";
import { isKinder } from "@/lib/scenarios/variants";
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
  it("carries unrounded scores: weekend scores 0.1251 and 0.1249 are not kinder; the stored scores are rounded", () => {
    vi.mocked(weekendShareFairness)
      .mockReturnValueOnce(0.1251) // the baseline
      .mockReturnValueOnce(0.1249); // the other build
    const baseline = measureCandidate("baseline", [on("a")], [], context);
    const candidate = measureCandidate(
      "fairness own run",
      [on("b")],
      [],
      context,
    );

    expect(baseline.weekendScore).toBe(0.1251);
    expect(candidate.weekendScore).toBe(0.1249);
    expect(baseline.score.fairness).toBe(0.13);
    expect(candidate.score.fairness).toBe(0.12);
    expect(candidate.pairsKey).not.toBe(baseline.pairsKey);
    expect(isKinder(candidate, baseline)).toBe(false);
  });

  it("measureCandidate carries figures that agree with staffOvertime and preferenceMisses (ordinary plus weekend days off)", () => {
    const people = [
      makeStaff({
        id: "a",
        homeUnit: "Med-Surg",
        preferences: {
          preferredShift: "night",
          maxHoursPerWeek: 40,
          maxConsecutiveDays: 3,
          preferredDaysOff: ["Saturday"],
          avoidWeekends: true,
        },
      }),
      makeStaff({ id: "b", homeUnit: "Med-Surg" }),
      makeStaff({ id: "ag", homeUnit: "Med-Surg", employmentType: "agency" }),
    ];
    const ctx: SchedulerContext = {
      ...context,
      staffList: people,
      staffMap: new Map(people.map((p) => [p.id, p])),
    };
    // A Saturday day shift: nurse a misses her shift type, her day off and her
    // weekend wish; she and the agency nurse are on overtime.
    const sat = (staffId: string, isOvertime: boolean): AssignmentDraft => ({
      ...on(staffId),
      date: "2026-02-07",
      isOvertime,
    });
    const drafts = [sat("a", true), sat("b", false), sat("ag", true)];
    const m = measureCandidate("cost derived", drafts, [], ctx);

    expect(m.source).toBe("cost derived");
    expect(m.staffOvertime).toBe(1);
    expect(m.overtime).toBe(2);
    expect(m.figures.staffOvertime).toBe(m.staffOvertime);
    expect(m.figures.mostOvertime).toEqual({ count: 1, staffIds: ["a"] });
    expect(m.preferenceMisses).toBe(3);
    // Her Saturday day off is a weekend day-off miss (1.26.0: it gives way
    // to the weekend steps), counted on step 10; the shift type and the
    // weekend wish are ordinary. The two together are preferenceMisses.
    expect(m.figures.unmetPreferences).toBe(2);
    expect(m.figures.weekendLimit?.weekendDaysOff).toEqual({
      misses: 1,
      staffIds: ["a"],
    });
    expect(
      m.figures.unmetPreferences +
        (m.figures.weekendLimit?.weekendDaysOff.misses ?? 0),
    ).toBe(m.preferenceMisses);
    expect(m.figures.mostUnmetPreferences).toEqual({
      count: 2,
      staffIds: ["a"],
    });
    // Two regular nurses on a weekend shift; the agency nurse is not one.
    expect(m.figures.regularWeekendShifts).toBe(2);
    // One weekend each: nobody over the limit.
    expect(m.figures.weekendLimit?.totalOver).toBe(0);
  });

  it("carries the unrounded cost score, a pairs key equal for equal schedules, and dollars only when given rates", () => {
    const drafts = [on("a"), on("b")];
    const m = measureCandidate("baseline", drafts, [], context);
    const reordered = measureCandidate(
      "cost own run",
      [on("b"), on("a")],
      [],
      context,
    );
    expect(reordered.pairsKey).toBe(m.pairsKey);
    expect(m.pairsKey).not.toBe(
      measureCandidate("baseline", [on("a")], [], context).pairsKey,
    );
    expect(m.costScore).toBe(0);
    const overtime = measureCandidate(
      "baseline",
      [{ ...on("a"), isOvertime: true }, on("b")],
      [],
      context,
    );
    // (4 x 0 agency + 1 x 1 overtime) / (4 x 2 assignments), unrounded.
    expect(overtime.costScore).toBe(0.125);
    expect(overtime.score.cost).toBe(0.13);

    expect(m.dollars).toBeUndefined();
    const rates = new Map([
      [
        "a",
        { hourlyRate: 40, role: "RN" as const, employmentType: "full_time" },
      ],
      [
        "b",
        { hourlyRate: 50, role: "RN" as const, employmentType: "full_time" },
      ],
    ]);
    expect(
      measureCandidate("baseline", drafts, [], context, rates).dollars,
    ).toBe(12 * 40 + 12 * 50);
    // A nurse without a rate: the dollars are not known.
    const partial = new Map([...rates].filter(([id]) => id === "a"));
    expect(
      measureCandidate("baseline", drafts, [], context, partial).dollars,
    ).toBeNull();
  });
});
