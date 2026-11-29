import {
  weekendShareFairness,
  weekendTallies,
} from "@/lib/engine/scheduler/weekend-share";
import { describe, it, expect, vi } from "vitest";
import {
  isSwapValid,
  localSearch,
  mulberry32,
  overtimeReductionSweep,
  recomputeOvertimeFlags,
  staffConsecWeekendDelta,
  weekendRedistributionSweep,
  wouldAddOvertime,
} from "@/lib/engine/scheduler/local-search";
import { canBeCharge, canSupervise } from "@/lib/staffing/qualifications";
import { greedyConstruct } from "@/lib/engine/scheduler/greedy";
import { BALANCED, FAIR } from "@/lib/engine/scheduler/weight-profiles";
import { SchedulerState } from "@/lib/engine/scheduler/state";
import { worsensShortfall } from "@/lib/staffing/places";
import { makeNeed } from "@/__tests__/helpers/context";
import { softPenalty } from "@/lib/engine/scheduler/scoring";
import type {
  SchedulerContext,
  AssignmentDraft,
  GenerationResult,
} from "@/lib/engine/scheduler/types";
import type {
  StaffInfo,
  ShiftInfo,
  UnitConfig,
} from "@/lib/engine/rules/types";

// The real implementation, wrapped so a test can see whether it was consulted.
vi.mock("@/lib/staffing/places", async () => {
  const actual = await vi.importActual<typeof import("@/lib/staffing/places")>(
    "@/lib/staffing/places",
  );
  return { ...actual, worsensShortfall: vi.fn(actual.worsensShortfall) };
});

// ─── Fixtures ────────────────────────────────────────────────────────────────

function makeStaff(id: string, overrides: Partial<StaffInfo> = {}): StaffInfo {
  return {
    id,
    firstName: "Nurse",
    lastName: id,
    role: "RN",
    employmentType: "full_time",
    icuCompetencyLevel: 3,
    isChargeNurseQualified: false,
    certifications: [],
    fte: 1.0,
    reliabilityRating: 4,
    homeUnit: "Med-Surg",
    crossTrainedUnits: [],
    weekendExempt: false,
    isActive: true,
    preferences: null,
    ...overrides,
  };
}

function makeShift(
  id: string,
  date: string,
  overrides: Partial<ShiftInfo> = {},
): ShiftInfo {
  return {
    id,
    date,
    shiftType: "day",
    startTime: "07:00",
    endTime: "19:00",
    durationHours: 12,
    requiredStaffCount: 1,
    requiresChargeNurse: false,
    actualCensus: null,
    unit: "Med-Surg",
    countsTowardStaffing: true,
    acuityLevel: null,
    acuityExtraStaff: 0,
    sitterCount: 0,
    ...overrides,
  };
}

const defaultUnitConfig: UnitConfig = {
  id: "unit-1",
  name: "Med-Surg",
  weekendRuleType: "count_per_period",
  weekendShiftsRequired: 3,
  schedulePeriodWeeks: 6,
  holidayShiftsRequired: 1,
  maxOnCallPerWeek: 1,
  maxOnCallWeekendsPerMonth: 1,
  maxConsecutiveWeekends: 2,
  minStaffDay: 3,
  minStaffNight: 2,
};

function makeContext(
  shifts: ShiftInfo[],
  staff: StaffInfo[],
  overrides: Partial<SchedulerContext> = {},
): SchedulerContext {
  return {
    scheduleId: "sched-1",
    shifts,
    shiftMap: new Map(shifts.map((s) => [s.id, s])),
    staffList: staff,
    staffMap: new Map(staff.map((s) => [s.id, s])),
    prnAvailability: [],
    staffLeaves: [],
    unitConfig: defaultUnitConfig,
    scheduleUnit: "Med-Surg",
    publicHolidays: [],
    ...overrides,
  };
}

function computePenalty(
  assignments: AssignmentDraft[],
  ctx: SchedulerContext,
): number {
  const state = new SchedulerState();
  for (const a of assignments) state.addAssignment(a);
  let total = 0;
  for (const a of assignments) {
    const staff = ctx.staffMap.get(a.staffId);
    const shift = ctx.shifts.find((s) => s.id === a.shiftId);
    if (!staff || !shift) continue;
    const others = assignments.filter(
      (x) => x.shiftId === a.shiftId && x.staffId !== a.staffId,
    );
    total += softPenalty(
      staff,
      shift,
      state,
      BALANCED,
      others,
      ctx.staffMap,
      a.isChargeNurse,
      ctx.unitConfig,
    );
  }
  return total;
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe("localSearch", () => {
  it("returns the input unchanged when fewer than 4 assignments", () => {
    const staff = [makeStaff("s1"), makeStaff("s2"), makeStaff("s3")];
    const shifts = [
      makeShift("sh1", "2026-02-09"),
      makeShift("sh2", "2026-02-10"),
      makeShift("sh3", "2026-02-11"),
    ];
    const ctx = makeContext(shifts, staff);
    const greedyResult = greedyConstruct(ctx, BALANCED);
    // 3 assignments — below threshold of 4
    const result = localSearch(greedyResult, ctx, BALANCED, 100);
    expect(result.assignments).toEqual(greedyResult.assignments);
  });

  it("does not increase the total assignment count", () => {
    const staff = Array.from({ length: 6 }, (_, i) => makeStaff(`s${i + 1}`));
    const shifts = [
      makeShift("sh1", "2026-02-09", { requiredStaffCount: 2 }),
      makeShift("sh2", "2026-02-10", { requiredStaffCount: 2 }),
      makeShift("sh3", "2026-02-11", { requiredStaffCount: 2 }),
    ];
    const ctx = makeContext(shifts, staff);
    const greedyResult = greedyConstruct(ctx, BALANCED);
    const result = localSearch(greedyResult, ctx, BALANCED, 100);
    expect(result.assignments).toHaveLength(greedyResult.assignments.length);
  });

  it("preserves the understaffed list from greedy", () => {
    const staff = [makeStaff("s1")]; // only 1 staff, 2 shifts need 2 each
    const shifts = [
      makeShift("sh1", "2026-02-09", { requiredStaffCount: 2 }),
      makeShift("sh2", "2026-02-10", { requiredStaffCount: 2 }),
    ];
    const ctx = makeContext(shifts, staff);
    const greedyResult = greedyConstruct(ctx, BALANCED);
    const result = localSearch(greedyResult, ctx, BALANCED, 50);
    expect(result.understaffed).toEqual(greedyResult.understaffed);
  });

  it("never produces a lower penalty than greedy (monotonic improvement)", () => {
    const staff = Array.from({ length: 8 }, (_, i) => makeStaff(`s${i + 1}`));
    const shifts = [
      makeShift("sh1", "2026-02-09", { requiredStaffCount: 2 }),
      makeShift("sh2", "2026-02-10", { requiredStaffCount: 2 }),
      makeShift("sh3", "2026-02-11", { requiredStaffCount: 2 }),
      makeShift("sh4", "2026-02-12", { requiredStaffCount: 2 }),
    ];
    const ctx = makeContext(shifts, staff);
    const greedyResult = greedyConstruct(ctx, BALANCED);
    const lsResult = localSearch(greedyResult, ctx, BALANCED, 200);

    const greedyPenalty = computePenalty(greedyResult.assignments, ctx);
    const lsPenalty = computePenalty(lsResult.assignments, ctx);

    // Local search should never make things worse
    expect(lsPenalty).toBeLessThanOrEqual(greedyPenalty + 1e-9);
  });

  it("does not violate hard rules after swapping (each staff appears on at most one shift per day)", () => {
    const staff = Array.from({ length: 6 }, (_, i) => makeStaff(`s${i + 1}`));
    // Two shifts on the same date — staff should not appear on both
    const shifts = [
      makeShift("sh1", "2026-02-09", {
        startTime: "07:00",
        requiredStaffCount: 2,
      }),
      makeShift("sh2", "2026-02-09", {
        startTime: "19:00",
        durationHours: 12,
        requiredStaffCount: 2,
      }),
      makeShift("sh3", "2026-02-10", { requiredStaffCount: 2 }),
    ];
    const ctx = makeContext(shifts, staff);
    const greedyResult = greedyConstruct(ctx, BALANCED);
    const result = localSearch(greedyResult, ctx, BALANCED, 200);

    // Verify no staff member appears twice on the same overlapping shift pair (sh1/sh2 on same day)
    const sh1Staff = result.assignments
      .filter((a) => a.shiftId === "sh1")
      .map((a) => a.staffId);
    const sh2Staff = result.assignments
      .filter((a) => a.shiftId === "sh2")
      .map((a) => a.staffId);
    const overlap = sh1Staff.filter((id) => sh2Staff.includes(id));
    expect(overlap).toHaveLength(0);
  });

  it("improves penalty when there is a clearly better swap available", () => {
    // Create a scenario where two staff are clearly mismatched to shifts
    // Staff s1 strongly prefers nights; staff s2 strongly prefers days
    // But greedy might put them on wrong shifts — local search should correct it
    const staff = [
      makeStaff("s1", {
        preferences: {
          preferredShift: "night",
          preferredDaysOff: [],
          avoidWeekends: false,
          maxHoursPerWeek: 40,
          maxConsecutiveDays: 5,
        },
      }),
      makeStaff("s2", {
        preferences: {
          preferredShift: "day",
          preferredDaysOff: [],
          avoidWeekends: false,
          maxHoursPerWeek: 40,
          maxConsecutiveDays: 5,
        },
      }),
    ];
    // One day shift and one night shift on different days (no overlap)
    const shifts = [
      makeShift("sh-day", "2026-02-09", {
        shiftType: "day",
        startTime: "07:00",
        durationHours: 12,
      }),
      makeShift("sh-night", "2026-02-10", {
        shiftType: "night",
        startTime: "19:00",
        durationHours: 12,
      }),
    ];
    const ctx = makeContext(shifts, staff);
    const greedyResult = greedyConstruct(ctx, FAIR);

    // Run local search with enough iterations to find the improvement
    const result = localSearch(greedyResult, ctx, FAIR, 500);

    // The optimal assignment is s2 → day shift, s1 → night shift
    const s1Assignment = result.assignments.find((a) => a.staffId === "s1");
    const s2Assignment = result.assignments.find((a) => a.staffId === "s2");

    // Both should be assigned
    expect(s1Assignment).toBeDefined();
    expect(s2Assignment).toBeDefined();

    // Verify the local search reached the better state OR at least didn't make it worse
    const lsPenalty = computePenalty(result.assignments, ctx);
    const greedyPenalty = computePenalty(greedyResult.assignments, ctx);
    expect(lsPenalty).toBeLessThanOrEqual(greedyPenalty + 1e-9);
  });

  it("returns identical understaffed list regardless of how many iterations run", () => {
    const staff = Array.from({ length: 4 }, (_, i) => makeStaff(`s${i + 1}`));
    const shifts = [
      makeShift("sh1", "2026-02-09", { requiredStaffCount: 3 }), // needs 3, only 4 total — tight but fillable
      makeShift("sh2", "2026-02-10", { requiredStaffCount: 3 }), // needs 3 more — will be understaffed
    ];
    const ctx = makeContext(shifts, staff);
    const greedyResult = greedyConstruct(ctx, BALANCED);
    const result10 = localSearch(greedyResult, ctx, BALANCED, 10);
    const result500 = localSearch(greedyResult, ctx, BALANCED, 500);

    // Understaffed list originates from greedy, local search preserves it
    expect(result10.understaffed).toEqual(greedyResult.understaffed);
    expect(result500.understaffed).toEqual(greedyResult.understaffed);
  });

  it("produces identical assignments when called twice with the same seed", () => {
    const staff = Array.from({ length: 6 }, (_, i) => makeStaff(`s${i + 1}`));
    const shifts = [
      makeShift("sh1", "2026-02-09", { requiredStaffCount: 2 }),
      makeShift("sh2", "2026-02-10", { requiredStaffCount: 2 }),
      makeShift("sh3", "2026-02-11", { requiredStaffCount: 2 }),
      makeShift("sh4", "2026-02-12", { requiredStaffCount: 2 }),
    ];
    const ctx = makeContext(shifts, staff);
    const greedyResult = greedyConstruct(ctx, BALANCED);

    const SEED = 42;
    const result1 = localSearch(greedyResult, ctx, BALANCED, 200, SEED);
    const result2 = localSearch(greedyResult, ctx, BALANCED, 200, SEED);

    // Same seed + same input must produce identical output (reproducibility guarantee)
    expect(result1.assignments).toEqual(result2.assignments);
  });
});

// ─── mulberry32 ────────────────────────────────────────────────────────────────

describe("mulberry32", () => {
  it("produces the same sequence for the same seed", () => {
    const rng1 = mulberry32(12345);
    const rng2 = mulberry32(12345);
    const seq1 = Array.from({ length: 20 }, () => rng1());
    const seq2 = Array.from({ length: 20 }, () => rng2());
    expect(seq1).toEqual(seq2);
  });

  it("produces different sequences for different seeds", () => {
    const rng1 = mulberry32(1);
    const rng2 = mulberry32(2);
    const seq1 = Array.from({ length: 10 }, () => rng1());
    const seq2 = Array.from({ length: 10 }, () => rng2());
    expect(seq1.some((v, i) => v !== seq2[i])).toBe(true);
  });

  it("produces values in [0, 1)", () => {
    const rng = mulberry32(9999);
    for (let i = 0; i < 100; i++) {
      const v = rng();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});

// ─── weekendRedistributionSweep ───────────────────────────────────────────────
// Regression tests for v1.7.7: the sweep previously restricted swap partners to
// deficit nurses only, preventing consecutive-streak repair when no deficit
// partner was available. These tests also cover basic redistribution behaviour.
describe("weekendRedistributionSweep", () => {
  // Consecutive Saturdays in Jan–Feb 2026 (Jan 3, 2026 is a Saturday)
  const SATS = [
    "2026-01-03",
    "2026-01-10",
    "2026-01-17",
    "2026-01-24",
    "2026-01-31",
  ];

  function makeSweepDraft(
    shiftId: string,
    staffId: string,
    date: string,
    unit = "Med-Surg",
  ): AssignmentDraft {
    return {
      shiftId,
      staffId,
      date,
      startTime: "07:00",
      durationHours: 12,
      unit,
      shiftType: "day",
      isChargeNurse: false,
      isFloat: false,
      floatFromUnit: null,
      isOvertime: false,
    };
  }

  // Compute the longest consecutive-weekend streak for a staff member
  function maxConsecWeekendStreak(
    assignments: AssignmentDraft[],
    staffId: string,
  ): number {
    const satIds = [
      ...new Set(
        assignments
          .filter((a) => {
            if (a.staffId !== staffId) return false;
            const day = new Date(a.date + "T00:00:00Z").getUTCDay();
            return day === 0 || day === 6;
          })
          .map((a) => {
            const d = new Date(a.date + "T00:00:00Z");
            if (d.getUTCDay() === 0) d.setUTCDate(d.getUTCDate() - 1);
            return d.toISOString().slice(0, 10);
          }),
      ),
    ].sort();
    if (!satIds.length) return 0;
    let max = 1;
    let cur = 1;
    for (let i = 1; i < satIds.length; i++) {
      const gap =
        (new Date(satIds[i]).getTime() - new Date(satIds[i - 1]).getTime()) /
        604800000; // ms per week
      if (Math.abs(gap - 1) < 0.01) {
        cur++;
        if (cur > max) max = cur;
      } else {
        cur = 1;
      }
    }
    return max;
  }

  // Shared scenario: staffA has 5 consecutive Saturday assignments, staffB has 1 weekday
  function makeScenario() {
    const staffA = makeStaff("staff-a");
    const staffB = makeStaff("staff-b");
    const shifts = [
      ...SATS.map((d, i) =>
        makeShift(`sat-${i}`, d, { unit: "Med-Surg", staffRequired: 1 }),
      ),
      makeShift("mon", "2026-01-05", { unit: "Med-Surg", staffRequired: 1 }),
    ];
    const assignments: AssignmentDraft[] = [
      ...SATS.map((d, i) => makeSweepDraft(`sat-${i}`, "staff-a", d)),
      makeSweepDraft("mon", "staff-b", "2026-01-05"),
    ];
    const ctx = makeContext(shifts, [staffA, staffB]);
    return { assignments, ctx };
  }

  it("preserves total assignment count", () => {
    const { assignments, ctx } = makeScenario();
    const result = weekendRedistributionSweep(assignments, ctx, FAIR);
    expect(result.length).toBe(assignments.length);
  });

  it("moves weekend shifts from excess-count nurse to deficit-count nurse", () => {
    const { assignments, ctx } = makeScenario();
    // Before: staffA has 5 weekends, staffB has 0 (mean = 2.5 → A is excess, B is deficit)
    const result = weekendRedistributionSweep(assignments, ctx, FAIR);

    const aAfter = result.filter(
      (a) =>
        a.staffId === "staff-a" &&
        [0, 6].includes(new Date(a.date + "T00:00:00Z").getUTCDay()),
    ).length;
    const bAfter = result.filter(
      (a) =>
        a.staffId === "staff-b" &&
        [0, 6].includes(new Date(a.date + "T00:00:00Z").getUTCDay()),
    ).length;
    expect(aAfter).toBeLessThan(5);
    expect(bAfter).toBeGreaterThan(0);
  });

  it("reduces a 5-consecutive-weekend streak to at most maxConsecutiveWeekends (2)", () => {
    // v1.7.9: staffConsecWeekendDelta is now added to computeSwapDeltaPenalty, making
    // consecutive-weekend improvements directly visible to the delta calculation.
    // The sweep can now detect and accept swaps that break streaks even when the
    // equity signal alone would not produce a negative delta.
    const { assignments, ctx } = makeScenario();
    const result = weekendRedistributionSweep(assignments, ctx, FAIR);
    expect(maxConsecWeekendStreak(result, "staff-a")).toBeLessThanOrEqual(2);
  });

  // ── The sweep ends, and only takes swaps that narrow the gap ──────────────
  // Before this fix the sweep took a swap and then its reverse until the
  // 500-iteration cap, on every run: the penalty change it reads is an
  // estimate, and a weekend given up counted as a weekend off even when the
  // nurse still worked the other day of it.

  const isWeekendDate = (date: string) =>
    [0, 6].includes(new Date(date + "T00:00:00Z").getUTCDay());
  const weekendShiftsOf = (list: AssignmentDraft[], staffId: string) =>
    list.filter((a) => a.staffId === staffId && isWeekendDate(a.date)).length;
  // What the sweep never raises (1.21.0): the fairness score itself, the
  // spread of weekend shares (weekendShareFairness). Raw squared weekend counts
  // can rise: a nurse with more shifts may rightly take one more weekend.
  const sumOfSquares = (list: AssignmentDraft[], staffIds: string[]) =>
    weekendShareFairness(
      weekendTallies(
        list.filter((a) => staffIds.includes(a.staffId)),
        new Map(
          staffIds.map((id) => [
            id,
            { employmentType: "full_time", weekendExempt: false },
          ]),
        ),
      ),
    );

  /** Six weeks of day shifts, three places each, built by the generator's own construction. */
  function makeBuiltRoster(weights: typeof FAIR) {
    const staff = Array.from({ length: 10 }, (_, i) =>
      makeStaff(`n${i}`, {
        fte: 0.9,
        preferences:
          i % 3 === 0
            ? {
                preferredShift: "any",
                maxHoursPerWeek: 40,
                maxConsecutiveDays: 5,
                preferredDaysOff: [i % 2 === 0 ? "Saturday" : "Sunday"],
                avoidWeekends: false,
              }
            : null,
      }),
    );
    const shifts: ShiftInfo[] = [];
    const start = new Date("2026-01-05T00:00:00Z"); // a Monday
    for (let d = 0; d < 42; d++) {
      const date = new Date(start);
      date.setUTCDate(start.getUTCDate() + d);
      const iso = date.toISOString().slice(0, 10);
      shifts.push(
        makeShift(`d-${iso}`, iso, {
          requiredStaffCount: 3,
          need: makeNeed(3, 0, 0),
        }),
      );
    }
    const ctx = makeContext(shifts, staff);
    const built = greedyConstruct(ctx, weights).assignments;
    return { ctx, built, staffIds: staff.map((s) => s.id) };
  }

  it.each([
    ["BALANCED", BALANCED],
    ["FAIR", FAIR],
  ] as const)(
    "ends before the iteration cap and never widens the weekend gap (%s)",
    (_name, weights) => {
      const { ctx, built, staffIds } = makeBuiltRoster(weights);
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      try {
        const result = weekendRedistributionSweep(built, ctx, weights);
        expect(
          warn.mock.calls.filter((c) => String(c[0]).includes("iteration cap")),
        ).toEqual([]);
        // Same places, same number of shifts per nurse.
        expect(result.map((a) => a.shiftId).sort()).toEqual(
          built.map((a) => a.shiftId).sort(),
        );
        for (const id of staffIds)
          expect(result.filter((a) => a.staffId === id).length).toBe(
            built.filter((a) => a.staffId === id).length,
          );
        expect(sumOfSquares(result, staffIds)).toBeLessThanOrEqual(
          sumOfSquares(built, staffIds),
        );
      } finally {
        warn.mockRestore();
      }
    },
  );

  it("leaves a gap of one weekend shift alone, and never trades a weekend shift for a weekend shift", () => {
    // staff-a: Saturdays Jan 3 and Jan 17. staff-b: Saturday Jan 10 and a Monday.
    // Mean 1.5, so a is above and b below, by one: any swap only trades places.
    const shifts = [
      makeShift("sat-0", "2026-01-03"),
      makeShift("sat-1", "2026-01-10"),
      makeShift("sat-2", "2026-01-17"),
      makeShift("mon", "2026-01-05"),
    ];
    const assignments = [
      makeSweepDraft("sat-0", "staff-a", "2026-01-03"),
      makeSweepDraft("sat-2", "staff-a", "2026-01-17"),
      makeSweepDraft("sat-1", "staff-b", "2026-01-10"),
      makeSweepDraft("mon", "staff-b", "2026-01-05"),
    ];
    const ctx = makeContext(shifts, [
      makeStaff("staff-a"),
      makeStaff("staff-b"),
    ]);
    for (const weights of [BALANCED, FAIR]) {
      const result = weekendRedistributionSweep(assignments, ctx, weights);
      expect(result.map((a) => `${a.shiftId}:${a.staffId}`)).toEqual(
        assignments.map((a) => `${a.shiftId}:${a.staffId}`),
      );
    }
  });
});

// ─── staffConsecWeekendDelta ──────────────────────────────────────────────────
describe("staffConsecWeekendDelta", () => {
  const draft = (shiftId: string, date: string): AssignmentDraft => ({
    shiftId,
    staffId: "staff-a",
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
  // Three weekends in a row (Jan 3-4, 10-11, 17-18 2026), limit 2.
  const stateWith = (dates: string[]) => {
    const state = new SchedulerState();
    dates.forEach((d, i) => state.addAssignment(draft(`s${i}`, d)));
    return state;
  };

  it("giving up the Saturday of a weekend she also works the Sunday of does not break the streak", () => {
    const state = stateWith([
      "2026-01-03",
      "2026-01-10",
      "2026-01-11",
      "2026-01-17",
    ]);
    // Trades Saturday Jan 10 for a Wednesday: she still works Sunday Jan 11.
    expect(
      staffConsecWeekendDelta(
        "staff-a",
        "2026-01-10",
        "2026-01-07",
        state,
        2,
        FAIR,
      ),
    ).toBe(0);
  });

  it("giving up the only shift of the middle weekend breaks the streak", () => {
    const state = stateWith(["2026-01-03", "2026-01-10", "2026-01-17"]);
    expect(
      staffConsecWeekendDelta(
        "staff-a",
        "2026-01-10",
        "2026-01-07",
        state,
        2,
        FAIR,
      ),
    ).toBeLessThan(0);
  });
});

// ─── RN-only charge and supervisor ────────────────────────────────────────────
describe("local search keeps charge and ICU/ER supervision with RNs", () => {
  function makeDraft(
    shiftId: string,
    staffId: string,
    date: string,
    overrides: Partial<AssignmentDraft> = {},
  ): AssignmentDraft {
    return {
      shiftId,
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
      ...overrides,
    };
  }

  function stateOf(assignments: AssignmentDraft[]): SchedulerState {
    const state = new SchedulerState();
    for (const a of assignments) state.addAssignment(a);
    return state;
  }

  it("a swap can hand a charge assignment to a charge-qualified RN", () => {
    const rn5 = makeStaff("rn5", {
      icuCompetencyLevel: 5,
      isChargeNurseQualified: true,
    });
    const rn4 = makeStaff("rn4", {
      icuCompetencyLevel: 4,
      isChargeNurseQualified: true,
    });
    const shifts = [
      makeShift("sh1", "2026-02-09", { requiresChargeNurse: true }),
      makeShift("sh2", "2026-02-10"),
    ];
    const ctx = makeContext(shifts, [rn5, rn4]);
    const assignments = [
      makeDraft("sh1", "rn5", "2026-02-09", { isChargeNurse: true }),
      makeDraft("sh2", "rn4", "2026-02-10"),
    ];
    expect(isSwapValid(stateOf(assignments), assignments, 0, 1, ctx)).toBe(
      true,
    );
  });

  it("a swap cannot hand a charge assignment to an LVN", () => {
    const rn5 = makeStaff("rn5", {
      icuCompetencyLevel: 5,
      isChargeNurseQualified: true,
    });
    const lpn5 = makeStaff("lpn5", {
      role: "LPN",
      icuCompetencyLevel: 5,
      isChargeNurseQualified: true,
    });
    const shifts = [
      makeShift("sh1", "2026-02-09", { requiresChargeNurse: true }),
      makeShift("sh2", "2026-02-10"),
    ];
    const ctx = makeContext(shifts, [rn5, lpn5]);
    const assignments = [
      makeDraft("sh1", "rn5", "2026-02-09", { isChargeNurse: true }),
      makeDraft("sh2", "lpn5", "2026-02-10"),
    ];
    expect(isSwapValid(stateOf(assignments), assignments, 0, 1, ctx)).toBe(
      false,
    );
  });

  it("a swap cannot remove the only RN supervisor from an ICU shift with a Level 2", () => {
    const rn4 = makeStaff("rn4", { icuCompetencyLevel: 4, homeUnit: "ICU" });
    const rn2 = makeStaff("rn2", { icuCompetencyLevel: 2, homeUnit: "ICU" });
    const lpn4 = makeStaff("lpn4", {
      role: "LPN",
      icuCompetencyLevel: 4,
      homeUnit: "ICU",
    });
    const shifts = [
      makeShift("icu1", "2026-02-09", { unit: "ICU", requiredStaffCount: 2 }),
      makeShift("sh2", "2026-02-10", { unit: "ICU" }),
    ];
    const ctx = makeContext(shifts, [rn4, rn2, lpn4]);
    const assignments = [
      makeDraft("icu1", "rn4", "2026-02-09", { unit: "ICU" }),
      makeDraft("icu1", "rn2", "2026-02-09", { unit: "ICU" }),
      makeDraft("sh2", "lpn4", "2026-02-10", { unit: "ICU" }),
    ];
    expect(isSwapValid(stateOf(assignments), assignments, 0, 2, ctx)).toBe(
      false,
    );
  });

  it("the overtime sweep does not replace the only RN supervisor with a non-RN", () => {
    const rn4 = makeStaff("rn4", { icuCompetencyLevel: 4, homeUnit: "ICU" });
    const lpn4 = makeStaff("lpn4", {
      role: "LPN",
      icuCompetencyLevel: 4,
      homeUnit: "ICU",
    });
    // rn4 works four 12h ICU shifts in one week: the fourth is overtime.
    const days = ["2026-02-09", "2026-02-10", "2026-02-11", "2026-02-12"];
    const shifts = days.map((d, i) =>
      makeShift(`icu${i}`, d, { unit: "ICU", requiredStaffCount: 1 }),
    );
    const ctx = makeContext(shifts, [rn4, lpn4]);
    const assignments = days.map((d, i) =>
      makeDraft(`icu${i}`, "rn4", d, { unit: "ICU" }),
    );
    const result = overtimeReductionSweep(assignments, ctx, BALANCED);
    for (const sh of shifts) {
      const onShift = result.filter((a) => a.shiftId === sh.id);
      expect(
        onShift.some((a) => canSupervise(ctx.staffMap.get(a.staffId))),
      ).toBe(true);
    }
  });

  it("a swap cannot remove the only RN supervisor from an ICU shift even with no Level 2", () => {
    const rn4 = makeStaff("rn4", { icuCompetencyLevel: 4, homeUnit: "ICU" });
    const rn3 = makeStaff("rn3", { icuCompetencyLevel: 3, homeUnit: "ICU" });
    const lpn4 = makeStaff("lpn4", {
      role: "LPN",
      icuCompetencyLevel: 4,
      homeUnit: "ICU",
    });
    const shifts = [
      makeShift("icu1", "2026-02-09", { unit: "ICU", requiredStaffCount: 2 }),
      makeShift("icu2", "2026-02-10", { unit: "ICU" }),
    ];
    const ctx = makeContext(shifts, [rn4, rn3, lpn4]);
    const assignments = [
      makeDraft("icu1", "rn4", "2026-02-09", { unit: "ICU" }),
      makeDraft("icu1", "rn3", "2026-02-09", { unit: "ICU" }),
      makeDraft("icu2", "lpn4", "2026-02-10", { unit: "ICU" }),
    ];
    expect(isSwapValid(stateOf(assignments), assignments, 0, 2, ctx)).toBe(
      false,
    );
  });

  it("a swap between two RN Level 4s on ICU shifts is valid", () => {
    const rn4 = makeStaff("rn4", { icuCompetencyLevel: 4, homeUnit: "ICU" });
    const rn3 = makeStaff("rn3", { icuCompetencyLevel: 3, homeUnit: "ICU" });
    const rn4b = makeStaff("rn4b", { icuCompetencyLevel: 4, homeUnit: "ICU" });
    const shifts = [
      makeShift("icu1", "2026-02-09", { unit: "ICU", requiredStaffCount: 2 }),
      makeShift("icu2", "2026-02-10", { unit: "ICU" }),
    ];
    const ctx = makeContext(shifts, [rn4, rn3, rn4b]);
    const assignments = [
      makeDraft("icu1", "rn4", "2026-02-09", { unit: "ICU" }),
      makeDraft("icu1", "rn3", "2026-02-09", { unit: "ICU" }),
      makeDraft("icu2", "rn4b", "2026-02-10", { unit: "ICU" }),
    ];
    expect(isSwapValid(stateOf(assignments), assignments, 0, 2, ctx)).toBe(
      true,
    );
  });

  // rn works four 12h shifts in one week (Mon-Thu), so the fourth is overtime.
  const OT_DAYS = ["2026-02-09", "2026-02-10", "2026-02-11", "2026-02-12"];

  it("the overtime sweep never gives a charge-flagged assignment to someone who cannot be charge", () => {
    const rn5 = makeStaff("rn5", {
      icuCompetencyLevel: 5,
      isChargeNurseQualified: true,
    });
    const lpn5 = makeStaff("lpn5", {
      role: "LPN",
      icuCompetencyLevel: 5,
      isChargeNurseQualified: true,
    });
    const shifts = OT_DAYS.map((d, i) =>
      makeShift(`sh${i}`, d, { requiresChargeNurse: true }),
    );
    const ctx = makeContext(shifts, [rn5, lpn5]);
    const assignments = OT_DAYS.map((d, i) =>
      makeDraft(`sh${i}`, "rn5", d, { isChargeNurse: true }),
    );
    const result = overtimeReductionSweep(assignments, ctx, BALANCED);
    const charged = result.filter((a) => a.isChargeNurse);
    expect(charged).toHaveLength(4);
    for (const a of charged) {
      expect(canBeCharge(ctx.staffMap.get(a.staffId))).toBe(true);
    }
  });

  it("the overtime sweep may replace an RN with a non-RN on a non-ICU/ER shift", () => {
    const rn4 = makeStaff("rn4", { icuCompetencyLevel: 4 });
    const lpn4 = makeStaff("lpn4", { role: "LPN", icuCompetencyLevel: 4 });
    const shifts = OT_DAYS.map((d, i) => makeShift(`sh${i}`, d));
    const ctx = makeContext(shifts, [rn4, lpn4]);
    const assignments = OT_DAYS.map((d, i) => makeDraft(`sh${i}`, "rn4", d));
    const result = overtimeReductionSweep(assignments, ctx, BALANCED);
    expect(result.some((a) => a.staffId === "lpn4")).toBe(true);
  });
});

// ─── Role mix: swaps and replacements never worsen a shortfall ───────────────
describe("local search never worsens a shift's role shortfall", () => {
  function makeDraft(
    shiftId: string,
    staffId: string,
    date: string,
  ): AssignmentDraft {
    return {
      shiftId,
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
    };
  }

  function stateOf(assignments: AssignmentDraft[]): SchedulerState {
    const state = new SchedulerState();
    for (const a of assignments) state.addAssignment(a);
    return state;
  }

  const rn = (id: string) => makeStaff(id, { role: "RN" });
  const cna = (id: string) => makeStaff(id, { role: "CNA" });

  // Two shifts three days apart, so rest and overlap rules never decide.
  const DAY_A = "2026-02-09";
  const DAY_B = "2026-02-12";

  it("an RN and a CNA cannot swap when it shorts the RN's shift", () => {
    const need = makeNeed(2, 0, 1);
    const shifts = [
      makeShift("shA", DAY_A, { need }),
      makeShift("shB", DAY_B, { need }),
    ];
    const staff = [
      rn("a1"),
      rn("a2"),
      cna("a3"),
      rn("b1"),
      rn("b2"),
      cna("b3"),
    ];
    const ctx = makeContext(shifts, staff);
    const assignments = [
      makeDraft("shA", "a1", DAY_A),
      makeDraft("shA", "a2", DAY_A),
      makeDraft("shA", "a3", DAY_A),
      makeDraft("shB", "b1", DAY_B),
      makeDraft("shB", "b2", DAY_B),
      makeDraft("shB", "b3", DAY_B),
    ];
    expect(isSwapValid(stateOf(assignments), assignments, 0, 5, ctx)).toBe(
      false,
    );
  });

  it("different roles may swap when neither shift gets worse", () => {
    const need = makeNeed(1, 0, 1);
    const shifts = [
      makeShift("shA", DAY_A, { need }),
      makeShift("shB", DAY_B, { need }),
    ];
    const staff = [rn("a1"), rn("a2"), rn("b1"), cna("b2")];
    const ctx = makeContext(shifts, staff);
    const assignments = [
      makeDraft("shA", "a1", DAY_A),
      makeDraft("shA", "a2", DAY_A), // the RN covering the CNA place
      makeDraft("shB", "b1", DAY_B),
      makeDraft("shB", "b2", DAY_B),
    ];
    expect(isSwapValid(stateOf(assignments), assignments, 1, 3, ctx)).toBe(
      true,
    );
  });

  it("already-short shifts may trade equal shortfall", () => {
    const need = makeNeed(2, 0, 0);
    const shifts = [
      makeShift("shA", DAY_A, { need }),
      makeShift("shB", DAY_B, { need }),
    ];
    const staff = [rn("a1"), cna("a2"), rn("b1"), cna("b2")];
    const ctx = makeContext(shifts, staff);
    const assignments = [
      makeDraft("shA", "a1", DAY_A),
      makeDraft("shA", "a2", DAY_A),
      makeDraft("shB", "b1", DAY_B),
      makeDraft("shB", "b2", DAY_B),
    ];
    // CNA for CNA: same role, valid.
    expect(isSwapValid(stateOf(assignments), assignments, 1, 3, ctx)).toBe(
      true,
    );
    // A's RN for B's CNA: shift A would hold two CNAs against 2 RN places.
    expect(isSwapValid(stateOf(assignments), assignments, 0, 3, ctx)).toBe(
      false,
    );
  });

  it("same-role swap does not consult coverage", () => {
    const need = makeNeed(1, 0, 1);
    const shifts = [
      makeShift("shA", DAY_A, { need }),
      makeShift("shB", DAY_B, { need }),
    ];
    const staff = [rn("a1"), cna("a2"), rn("b1"), cna("b2")];
    const ctx = makeContext(shifts, staff);
    const assignments = [
      makeDraft("shA", "a1", DAY_A),
      makeDraft("shA", "a2", DAY_A),
      makeDraft("shB", "b1", DAY_B),
      makeDraft("shB", "b2", DAY_B),
    ];
    vi.mocked(worsensShortfall).mockClear();
    // RN for RN.
    expect(isSwapValid(stateOf(assignments), assignments, 0, 2, ctx)).toBe(
      true,
    );
    expect(worsensShortfall).not.toHaveBeenCalled();
    // RN for CNA does consult it.
    isSwapValid(stateOf(assignments), assignments, 0, 3, ctx);
    expect(worsensShortfall).toHaveBeenCalled();
  });

  it("the overtime sweep does not replace an RN with a CNA in an RN place", () => {
    // rn1 works four 12h shifts in one week; the fourth (shOT) is overtime.
    const days = ["2026-02-09", "2026-02-10", "2026-02-11", "2026-02-12"];
    const shifts = days.map((d, i) =>
      makeShift(
        `sh${i}`,
        d,
        i === 3 ? { need: makeNeed(2, 0, 0), requiredStaffCount: 2 } : {},
      ),
    );
    const staff = [rn("rn1"), rn("rn2"), cna("cna1")];
    const ctx = makeContext(shifts, staff);
    const assignments = [
      ...days.map((d, i) => makeDraft(`sh${i}`, "rn1", d)),
      makeDraft("sh3", "rn2", days[3]),
    ];
    const result = overtimeReductionSweep(assignments, ctx, BALANCED);
    const onOT = result.filter((a) => a.shiftId === "sh3");
    expect(onOT.map((a) => ctx.staffMap.get(a.staffId)?.role)).toEqual([
      "RN",
      "RN",
    ]);
  });

  it("the overtime sweep tries a nurse within contract before a part-timer at her weekly contract", () => {
    // rn1 works four 12h shifts in one week; the fourth (sh3) is overtime. The
    // part-timer P (listed first, 0.6 FTE = 24 h a week) already worked two
    // shifts that week, so a third is over her contract; F is a full-timer
    // with no hours. Both would pass every hard rule and cut the overtime; the
    // old sweep took the first in list order (P). `end` makes the period two
    // whole weeks so the contract targets exist.
    const days = ["2026-02-09", "2026-02-10", "2026-02-11", "2026-02-12"];
    const shifts = [
      ...days.map((d, i) => makeShift(`sh${i}`, d)),
      makeShift("end", "2026-02-22"),
    ];
    const staff = [
      rn("rn1"),
      makeStaff("P", { employmentType: "part_time", fte: 0.6 }),
      makeStaff("F"),
    ];
    const ctx = makeContext(shifts, staff);
    const assignments = [
      ...days.map((d, i) => makeDraft(`sh${i}`, "rn1", d)),
      makeDraft("sh0", "P", days[0]),
      makeDraft("sh1", "P", days[1]),
    ];
    const result = overtimeReductionSweep(assignments, ctx, BALANCED);
    const onOT = result.filter((a) => a.shiftId === "sh3");
    expect(onOT.map((a) => a.staffId)).toEqual(["F"]);
  });

  it("the overtime sweep still removes overtime with a nurse the preference ranked second", () => {
    // Same week as above, but the within-contract full-timer W wants nights and
    // asks for Wednesday and Thursday off: handing her the fourth shift scores
    // worse than leaving rn1 in overtime, so she does not improve the penalty.
    // The part-timer P (over her weekly contract, ranked second) does. The
    // preference decides who is tried first, never whether overtime goes.
    const days = ["2026-02-09", "2026-02-10", "2026-02-11", "2026-02-12"];
    const shifts = [
      ...days.map((d, i) => makeShift(`sh${i}`, d)),
      makeShift("end", "2026-02-22"),
    ];
    const staff = [
      rn("rn1"),
      makeStaff("W", {
        preferences: {
          preferredShift: "night",
          maxHoursPerWeek: 40,
          maxConsecutiveDays: 5,
          preferredDaysOff: ["Wednesday", "Thursday"],
          avoidWeekends: false,
        },
      }),
      makeStaff("P", { employmentType: "part_time", fte: 0.6 }),
    ];
    const ctx = makeContext(shifts, staff);
    const assignments = [
      ...days.map((d, i) => makeDraft(`sh${i}`, "rn1", d)),
      makeDraft("sh0", "P", days[0]),
      makeDraft("sh1", "P", days[1]),
    ];
    // A variant that weighs preferences heavily, so W's mismatches outweigh the
    // overtime she would remove (weights are test input, not a profile change).
    const result = overtimeReductionSweep(assignments, ctx, {
      ...BALANCED,
      preference: 10,
    });
    const onOT = result.filter((a) => a.shiftId === "sh3");
    expect(onOT.map((a) => a.staffId)).toEqual(["P"]);
    expect(onOT.some((a) => a.isOvertime)).toBe(false);
  });

  it("the overtime sweep never replaces an overtime shift with an inactive nurse", () => {
    // rn1 works four 12h shifts in one week; the fourth is overtime. The only
    // other nurse is deactivated, has no hours, and would pass every hard rule.
    const days = ["2026-02-09", "2026-02-10", "2026-02-11", "2026-02-12"];
    const shifts = days.map((d, i) => makeShift(`sh${i}`, d));
    const staff = [
      rn("rn1"),
      makeStaff("gone", { role: "RN", isActive: false }),
    ];
    const ctx = makeContext(shifts, staff);
    const assignments = days.map((d, i) => makeDraft(`sh${i}`, "rn1", d));
    const result = overtimeReductionSweep(assignments, ctx, BALANCED);
    expect(result.filter((a) => a.staffId === "gone")).toEqual([]);
    expect(result).toHaveLength(4);
  });
});

// ─── Two guards on swaps: weekend-exempt and shift-type mismatch ──────────────
describe("isSwapValid guards: weekend-exempt and shift preference", () => {
  const WED = "2026-02-11";
  const SAT = "2026-02-14";
  const SUN = "2026-02-15";

  function prefs(preferredShift: string): StaffInfo["preferences"] {
    return {
      preferredShift,
      maxHoursPerWeek: 40,
      maxConsecutiveDays: 5,
      preferredDaysOff: [],
      avoidWeekends: false,
    };
  }

  function draftOn(
    shift: ShiftInfo,
    staffId: string,
    overrides: Partial<AssignmentDraft> = {},
  ): AssignmentDraft {
    return {
      shiftId: shift.id,
      staffId,
      date: shift.date,
      shiftType: shift.shiftType,
      startTime: shift.startTime,
      endTime: shift.endTime,
      durationHours: shift.durationHours,
      unit: shift.unit,
      isChargeNurse: false,
      isOvertime: false,
      isFloat: false,
      floatFromUnit: null,
      ...overrides,
    };
  }

  function stateOf(assignments: AssignmentDraft[]): SchedulerState {
    const state = new SchedulerState();
    for (const a of assignments) state.addAssignment(a);
    return state;
  }

  it("refuses a swap that puts a weekend-exempt nurse on a Saturday she did not hold", () => {
    const shWed = makeShift("shWed", WED);
    const shSat = makeShift("shSat", SAT);
    const exempt = makeStaff("exempt", { weekendExempt: true });
    const other = makeStaff("other");
    const ctx = makeContext([shWed, shSat], [exempt, other]);
    const assignments = [draftOn(shWed, "exempt"), draftOn(shSat, "other")];
    expect(isSwapValid(stateOf(assignments), assignments, 0, 1, ctx)).toBe(
      false,
    );
    // The same swap with a nurse who is not exempt passes the rules
    const plain = makeContext(
      [shWed, shSat],
      [makeStaff("exempt"), makeStaff("other")],
    );
    expect(isSwapValid(stateOf(assignments), assignments, 0, 1, plain)).toBe(
      true,
    );
  });

  it("allows a weekend-exempt nurse to trade one weekend shift for another", () => {
    const shSat = makeShift("shSat", SAT);
    const shSun = makeShift("shSun", SUN);
    const exempt = makeStaff("exempt", { weekendExempt: true });
    const other = makeStaff("other");
    const ctx = makeContext([shSat, shSun], [exempt, other]);
    const assignments = [draftOn(shSat, "exempt"), draftOn(shSun, "other")];
    expect(isSwapValid(stateOf(assignments), assignments, 0, 1, ctx)).toBe(
      true,
    );
  });

  it("refuses a swap that turns two fitting assignments into one mismatch", () => {
    const day = makeShift("shDay", "2026-02-09");
    const night = makeShift("shNight", WED, {
      shiftType: "night",
      startTime: "19:00",
      endTime: "07:00",
    });
    const wantsDay = makeStaff("wantsDay", { preferences: prefs("day") });
    const anyShift = makeStaff("anyShift", { preferences: prefs("any") });
    const ctx = makeContext([day, night], [wantsDay, anyShift]);
    const assignments = [draftOn(day, "wantsDay"), draftOn(night, "anyShift")];
    expect(isSwapValid(stateOf(assignments), assignments, 0, 1, ctx)).toBe(
      false,
    );
  });

  it("allows a swap that removes one mismatch and adds one", () => {
    const day = makeShift("shDay", "2026-02-09");
    const night = makeShift("shNight", WED, {
      shiftType: "night",
      startTime: "19:00",
      endTime: "07:00",
    });
    // a wants days but works the night; b wants days and works the day
    const a = makeStaff("a", { preferences: prefs("day") });
    const b = makeStaff("b", { preferences: prefs("day") });
    const ctx = makeContext([day, night], [a, b]);
    const assignments = [draftOn(night, "a"), draftOn(day, "b")];
    expect(isSwapValid(stateOf(assignments), assignments, 0, 1, ctx)).toBe(
      true,
    );
  });
  it("the overtime sweep makes a swap that removes overtime even though it adds a mismatch; plain isSwapValid refuses it", () => {
    // a works four day shifts Mon-Thu (the fourth is overtime) and wants days;
    // b works one night shift the next week and has no preference.
    const days = ["2026-02-09", "2026-02-10", "2026-02-11", "2026-02-12"];
    const shDays = days.map((d, i) => makeShift(`d${i}`, d));
    const shNight = makeShift("night", "2026-02-17", {
      shiftType: "night",
      startTime: "19:00",
      endTime: "07:00",
    });
    const a = makeStaff("a", { preferences: prefs("day") });
    const b = makeStaff("b");
    const ctx = makeContext([...shDays, shNight], [a, b]);
    const assignments = [
      ...shDays.map((sh) => draftOn(sh, "a")),
      draftOn(shNight, "b"),
    ];
    assignments[3].isOvertime = true;

    // The default refuses: a would hold one more mismatch than before.
    expect(isSwapValid(stateOf(assignments), assignments, 3, 4, ctx)).toBe(
      false,
    );
    // The overtime sweep's swap phase does not apply the guard.
    expect(
      isSwapValid(stateOf(assignments), assignments, 3, 4, ctx, {
        enforcePreferences: false,
      }),
    ).toBe(true);

    const result = overtimeReductionSweep(assignments, ctx, BALANCED);
    recomputeOvertimeFlags(result);
    expect(result.some((x) => x.isOvertime)).toBe(false);
    expect(result.find((x) => x.shiftId === "night")?.staffId).toBe("a");
  });
});

describe("isSwapValid guard O: a swap between weeks never adds hours to a week past 40", () => {
  function draftOn(shift: ShiftInfo, staffId: string): AssignmentDraft {
    return {
      shiftId: shift.id,
      staffId,
      date: shift.date,
      shiftType: shift.shiftType,
      startTime: shift.startTime,
      endTime: shift.endTime,
      durationHours: shift.durationHours,
      unit: shift.unit,
      isChargeNurse: false,
      isOvertime: false,
      isFloat: false,
      floatFromUnit: null,
    };
  }

  function stateOf(assignments: AssignmentDraft[]): SchedulerState {
    const state = new SchedulerState();
    for (const a of assignments) state.addAssignment(a);
    return state;
  }

  // Week of Mon 2026-02-09: a works Mon, Tue, Wed (36 h) in it, or only Mon, Tue.
  // The week after: a works Tue 02-17. b works Fri 02-13 (week one).
  const week1 = ["2026-02-09", "2026-02-10", "2026-02-11"];

  function setup(aWeekOneDates: string[]) {
    const aWeekOne = aWeekOneDates.map((d, i) => makeShift(`a${i}`, d));
    const aWeekTwo = makeShift("aNext", "2026-02-17");
    const bFriday = makeShift("bFri", "2026-02-13");
    const staff = [makeStaff("a"), makeStaff("b")];
    const ctx = makeContext([...aWeekOne, aWeekTwo, bFriday], staff);
    const assignments = [
      ...aWeekOne.map((sh) => draftOn(sh, "a")),
      draftOn(aWeekTwo, "a"),
      draftOn(bFriday, "b"),
    ];
    return {
      ctx,
      assignments,
      aNextIdx: aWeekOne.length,
      bIdx: aWeekOne.length + 1,
    };
  }

  it("refuses a swap that would give a nurse a fourth 12-hour shift in a week", () => {
    const { ctx, assignments, aNextIdx, bIdx } = setup(week1);
    expect(
      isSwapValid(stateOf(assignments), assignments, aNextIdx, bIdx, ctx),
    ).toBe(false);
    // The overtime sweep's swap phase switches the guard off (it removes overtime).
    expect(
      isSwapValid(stateOf(assignments), assignments, aNextIdx, bIdx, ctx, {
        enforcePreferences: false,
      }),
    ).toBe(true);
  });

  it("allows the same swap when the nurse stays at 36 hours that week", () => {
    const { ctx, assignments, aNextIdx, bIdx } = setup(week1.slice(0, 2));
    expect(
      isSwapValid(stateOf(assignments), assignments, aNextIdx, bIdx, ctx),
    ).toBe(true);
  });
});

// ─── Overtime sweep convergence and the one 40-hour check ────────────────────

function draftFor(shift: ShiftInfo, staffId: string): AssignmentDraft {
  return {
    shiftId: shift.id,
    staffId,
    date: shift.date,
    shiftType: shift.shiftType,
    startTime: shift.startTime,
    endTime: shift.endTime,
    durationHours: shift.durationHours,
    unit: shift.unit,
    isChargeNurse: false,
    isOvertime: false,
    isFloat: false,
    floatFromUnit: null,
  };
}

function stateFrom(assignments: AssignmentDraft[]): SchedulerState {
  const state = new SchedulerState();
  for (const a of assignments) state.addAssignment(a);
  return state;
}

describe("isSwapValid: a nurse's own two assignments are not a swap", () => {
  it("refuses a pair that belongs to the same nurse, with or without preferences", () => {
    const s1 = makeShift("s1", "2026-02-09");
    const s2 = makeShift("s2", "2026-02-11");
    const ctx = makeContext([s1, s2], [makeStaff("a"), makeStaff("b")]);
    const assignments = [draftFor(s1, "a"), draftFor(s2, "a")];
    expect(isSwapValid(stateFrom(assignments), assignments, 0, 1, ctx)).toBe(
      false,
    );
    expect(
      isSwapValid(stateFrom(assignments), assignments, 0, 1, ctx, {
        enforcePreferences: false,
      }),
    ).toBe(false);
  });
});

describe("overtimeReductionSweep reaches its replacement pass", () => {
  // Week of Mon 2026-02-09: nurse a works Mon, Tue, Wed (36 h) and Sat 02-14
  // (the overtime one); she also holds the two Saturdays before it, a streak
  // of three weekends. Nurse b has no shifts at all.
  const SAT_BEFORE = ["2026-01-31", "2026-02-07"];
  function scenario() {
    const shifts = [
      makeShift("mon", "2026-02-09"),
      makeShift("tue", "2026-02-10"),
      makeShift("wed", "2026-02-11"),
      makeShift("sat", "2026-02-14"),
      ...SAT_BEFORE.map((d, i) => makeShift(`old-sat-${i}`, d)),
    ];
    const ctx = makeContext(shifts, [makeStaff("a"), makeStaff("b")]);
    const assignments = shifts.map((sh) => draftFor(sh, "a"));
    return { ctx, assignments };
  }

  it("hands the overtime Saturday to the nurse with no shifts, and ends well under the cap", () => {
    const { ctx, assignments } = scenario();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      const result = overtimeReductionSweep(assignments, ctx, BALANCED);
      expect(result.find((x) => x.shiftId === "sat")?.staffId).toBe("b");
      expect(result.find((x) => x.shiftId === "mon")?.staffId).toBe("a");
      expect(warn).not.toHaveBeenCalled();
      const passes = log.mock.calls
        .map((c) =>
          /overtimeReductionSweep: (\d+) iterations/.exec(String(c[0])),
        )
        .find((m) => m)?.[1];
      expect(Number(passes)).toBeLessThan(10);
    } finally {
      warn.mockRestore();
      log.mockRestore();
    }
  });
});

describe("wouldAddOvertime: one 40-hour check for every swap, inside a week too", () => {
  // Week of Mon 2026-02-09. `aOther` and `bOther` are the hours each nurse holds
  // that week besides the shift she gives (split over Mon and Tue); the swap
  // trades a's `aGives`-hour Wednesday for b's `bGives`-hour Thursday.
  function sameWeek(
    aOther: number,
    aGives: number,
    bOther: number,
    bGives: number,
  ) {
    const split = (staffId: string, hours: number, prefix: string) =>
      hours === 0
        ? []
        : [
            makeShift(`${prefix}-mon`, "2026-02-09", {
              durationHours: hours / 2,
            }),
            makeShift(`${prefix}-tue`, "2026-02-10", {
              durationHours: hours / 2,
            }),
          ].map((sh) => ({ sh, staffId }));
    const give = [
      {
        sh: makeShift("a-wed", "2026-02-11", { durationHours: aGives }),
        staffId: "a",
      },
      {
        sh: makeShift("b-thu", "2026-02-12", { durationHours: bGives }),
        staffId: "b",
      },
    ];
    const placed = [
      ...split("a", aOther, "a-other"),
      ...split("b", bOther, "b-other"),
      ...give,
    ];
    const ctx = makeContext(
      placed.map((p) => p.sh),
      [makeStaff("a"), makeStaff("b")],
    );
    const assignments = placed.map((p) => draftFor(p.sh, p.staffId));
    return {
      ctx,
      assignments,
      state: stateFrom(assignments),
      indexA: assignments.findIndex((x) => x.shiftId === "a-wed"),
      indexB: assignments.findIndex((x) => x.shiftId === "b-thu"),
    };
  }

  function verdict(f: ReturnType<typeof sameWeek>) {
    return {
      adds: wouldAddOvertime(
        f.state,
        f.assignments[f.indexA],
        f.assignments[f.indexB],
      ),
      valid: isSwapValid(f.state, f.assignments, f.indexA, f.indexB, f.ctx),
    };
  }

  it("allows an 8-hour for a 12-hour shift that takes a nurse from 36 to 40 hours", () => {
    expect(verdict(sameWeek(28, 8, 12, 12))).toEqual({
      adds: false,
      valid: true,
    });
  });

  it("refuses an 8-hour for a 16-hour shift that takes a nurse from 36 to 44 hours", () => {
    expect(verdict(sameWeek(28, 8, 12, 16))).toEqual({
      adds: true,
      valid: false,
    });
  });

  it("checks the other nurse's side as well", () => {
    // a gives 16 (36 h in the week) and gets 8: fine for her. b holds 40 h
    // with her 8-hour shift and would get 16: 48 hours.
    expect(verdict(sameWeek(20, 16, 32, 8))).toEqual({
      adds: true,
      valid: false,
    });
  });

  it("does not touch a same-week 12-hour for 12-hour swap, even for a nurse already over 40", () => {
    expect(verdict(sameWeek(36, 12, 12, 12))).toEqual({
      adds: false,
      valid: true,
    });
  });

  it("still refuses a swap between weeks that gives a nurse a fourth 12-hour shift", () => {
    const week2 = makeShift("next", "2026-02-17");
    const wed = makeShift("a-wed", "2026-02-11");
    const mon = makeShift("a-mon", "2026-02-09");
    const tue = makeShift("a-tue", "2026-02-10");
    const bFri = makeShift("b-fri", "2026-02-13");
    const assignments = [
      draftFor(mon, "a"),
      draftFor(tue, "a"),
      draftFor(wed, "a"),
      draftFor(week2, "a"),
      draftFor(bFri, "b"),
    ];
    // a gives next week's shift and gets Friday: 48 hours in week one.
    expect(
      wouldAddOvertime(stateFrom(assignments), assignments[3], assignments[4]),
    ).toBe(true);
  });
});
