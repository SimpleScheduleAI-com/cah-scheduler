/**
 * The weekend sweep and weekend share (1.21.0). The sweep decides by the
 * fairness score itself (weekendShareFairness): a Phase 1 swap must lower it,
 * a Phase 2 swap must not raise it. A stand-in (the sum of w^2 / t) agreed with
 * the score only when every nurse held the same number of shifts; with a nurse
 * holding very few it took a swap that moved the score from 0.43 to 1.0
 * (found in review).
 */
import { describe, it, expect } from "vitest";
import { weekendRedistributionSweep } from "@/lib/engine/scheduler/local-search";
import {
  BALANCED,
  COST_OPTIMIZED,
  FAIR,
} from "@/lib/engine/scheduler/weight-profiles";
import {
  weekendShareFairness,
  weekendTallies,
} from "@/lib/engine/scheduler/weekend-share";
import type {
  AssignmentDraft,
  SchedulerContext,
} from "@/lib/engine/scheduler/types";
import type { ShiftInfo, StaffInfo } from "@/lib/engine/rules/types";
import { defaultUnitConfig, makeShift, makeStaff } from "../helpers/context";

// Six weeks from Monday 2026-01-05, one 8-hour day shift a day needing three
// people. day(w, d): week w, d 0 = Monday ... 5 = Saturday, 6 = Sunday.
const MONDAY = Date.UTC(2026, 0, 5);
const iso = (offset: number) =>
  new Date(MONDAY + offset * 86_400_000).toISOString().slice(0, 10);
const day = (w: number, d: number) => w * 7 + d;
const shifts: ShiftInfo[] = Array.from({ length: 42 }, (_, i) =>
  makeShift({
    id: `d-${iso(i)}`,
    date: iso(i),
    unit: "Med-Surg",
    startTime: "07:00",
    endTime: "15:00",
    durationHours: 8,
    requiredStaffCount: 3,
  }),
);
const draft = (staffId: string, offset: number): AssignmentDraft => ({
  shiftId: `d-${iso(offset)}`,
  staffId,
  date: iso(offset),
  shiftType: "day",
  startTime: "07:00",
  endTime: "15:00",
  durationHours: 8,
  unit: "Med-Surg",
  isChargeNurse: false,
  isOvertime: false,
  isFloat: false,
  floatFromUnit: null,
});
const nurse = (id: string, o: Partial<StaffInfo> = {}) =>
  makeStaff({ id, lastName: id, homeUnit: "Med-Surg", fte: 1, ...o });

function ctxFor(staff: StaffInfo[], quota = 3): SchedulerContext {
  return {
    scheduleId: "s",
    shifts,
    shiftMap: new Map(shifts.map((s) => [s.id, s])),
    staffList: staff,
    staffMap: new Map(staff.map((s) => [s.id, s])),
    prnAvailability: [],
    staffLeaves: [],
    unitConfig: {
      ...defaultUnitConfig,
      name: "Med-Surg",
      weekendShiftsRequired: quota,
    },
    scheduleUnit: "Med-Surg",
    publicHolidays: [],
  };
}
const score = (list: AssignmentDraft[], ctx: SchedulerContext) =>
  weekendShareFairness(weekendTallies(list, ctx.staffMap));

describe("weekendRedistributionSweep and the fairness score", () => {
  it("never makes the weekend-share score worse, with a nurse who holds very few shifts (review repro)", () => {
    // A: part-timer with 2 shifts, one a Saturday she would rather have off.
    // B: full-timer with 20 shifts, 4 on weekends. C: per-diem filling in.
    const staff = [
      nurse("A", {
        employmentType: "part_time",
        fte: 0.2,
        preferences: {
          preferredShift: "any",
          maxHoursPerWeek: 40,
          maxConsecutiveDays: 5,
          preferredDaysOff: ["Saturday"],
          avoidWeekends: false,
        },
      }),
      nurse("B"),
      nurse("C", { employmentType: "per_diem" }),
    ];
    const list: AssignmentDraft[] = [
      draft("A", day(4, 5)),
      draft("A", day(2, 1)),
    ];
    for (const [w, d] of [
      [0, 5],
      [0, 6],
      [2, 5],
      [2, 6],
    ])
      list.push(draft("B", day(w, d)));
    for (let w = 0; w < 5; w++)
      for (const d of [0, 1, 2]) list.push(draft("B", day(w, d)));
    list.push(draft("B", day(5, 0)));
    for (let w = 0; w < 6; w++)
      for (const d of [3, 4]) list.push(draft("C", day(w, d)));

    for (const quota of [0, 1, 2, 3]) {
      const ctx = ctxFor(staff, quota);
      for (const weights of [BALANCED, FAIR, COST_OPTIMIZED]) {
        const out = weekendRedistributionSweep(list, ctx, weights);
        expect(score(out, ctx)).toBeLessThanOrEqual(score(list, ctx) + 1e-12);
      }
    }
  });

  it("moves a part-timer's weekend to a full-timer with as many weekend shifts but a lower share, which raw counts never allowed", () => {
    // P (part-time): Saturdays of weeks 0, 1 and 2 (three in a row) and three
    // Tuesdays: 6 shifts, share 0.5. F (full-time): Saturday of week 3, both
    // days of week 5, nine weekdays: 12 shifts, share 0.25. Equal raw weekend
    // counts (3 and 3), so the old "at least two fewer" rule, and streak repair
    // ("fewer weekend shifts"), could never move one. By share, P's middle
    // Saturday goes to F: 2 of 6 and 4 of 12, and P's streak is broken.
    const staff = [
      nurse("P", { employmentType: "part_time", fte: 0.5 }),
      nurse("F"),
    ];
    const list = [
      draft("P", day(0, 5)),
      draft("P", day(1, 5)),
      draft("P", day(2, 5)),
      draft("P", day(3, 1)),
      draft("P", day(4, 1)),
      draft("P", day(5, 1)),
      draft("F", day(3, 5)),
      draft("F", day(5, 5)),
      draft("F", day(5, 6)),
      ...[0, 1, 2, 3, 4].flatMap((w) =>
        w < 4
          ? [draft("F", day(w, 2)), draft("F", day(w, 3))]
          : [draft("F", day(w, 2))],
      ),
    ];
    const ctx = ctxFor(staff);
    const out = weekendRedistributionSweep(list, ctx, FAIR);
    expect(score(list, ctx)).toBeGreaterThan(0.3);
    expect(score(out, ctx)).toBeCloseTo(0, 10);
  });

  it("never gives a weekend shift to an agency or per-diem nurse, with two regular nurses in play", () => {
    // R1 holds four weekend days, R2 one weekday and one weekend day; X
    // (agency or per-diem) holds one weekday. Without the exclusion, X (no
    // weekends) is the obvious taker.
    for (const employmentType of ["agency", "per_diem"] as const) {
      const staff = [
        nurse("R1"),
        nurse("R2"),
        nurse("X", { employmentType, fte: 0 }),
      ];
      const ctx = ctxFor(staff, 1);
      ctx.prnAvailability = [
        { staffId: "X", availableDates: shifts.map((s) => s.date) },
      ];
      const list = [
        draft("R1", day(0, 5)),
        draft("R1", day(0, 6)),
        draft("R1", day(1, 5)),
        draft("R1", day(1, 6)),
        draft("R2", day(2, 1)),
        draft("R2", day(2, 5)),
        draft("X", day(3, 2)),
      ];
      const out = weekendRedistributionSweep(list, ctx, FAIR);
      expect(out.filter((a) => a.staffId === "X").map((a) => a.date)).toEqual([
        iso(day(3, 2)),
      ]);
    }
  });
});
