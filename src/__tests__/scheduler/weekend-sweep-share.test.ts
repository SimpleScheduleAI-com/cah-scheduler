/**
 * The weekend sweep and weekend share (1.21.0). The sweep decides by the
 * fairness score itself (weekendShareFairness): a Phase 1 swap must lower it,
 * a Phase 2 swap must not raise it. A stand-in (the sum of w^2 / t) agreed with
 * the score only when every nurse held the same number of shifts; with a nurse
 * holding very few it took a swap that moved the score from 0.43 to 1.0
 * (found in review).
 */
import { describe, it, expect } from "vitest";
import {
  weekendRedistributionSweep,
  wouldAddPreferenceMiss,
} from "@/lib/engine/scheduler/local-search";
import { preferenceChecks } from "@/lib/scenarios/preference-misses";
import { isWeekend } from "@/lib/date/week";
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

// ---------------------------------------------------------------------------
// The preference guard (1.22.0): with `protectPreferences` the sweep takes no
// exchange that adds a missed preference; plain FAIR (the own run) still does. day(w, 5) is a Saturday, day(w, 6) a Sunday.
// ---------------------------------------------------------------------------
const wishes = (o: Partial<NonNullable<StaffInfo["preferences"]>>) => ({
  preferredShift: "any",
  maxHoursPerWeek: 40,
  maxConsecutiveDays: 5,
  preferredDaysOff: [] as string[],
  avoidWeekends: false,
  ...o,
});
/** Missed preferences over a whole schedule, by the one count (preferenceChecks). */
const misses = (list: AssignmentDraft[], ctx: SchedulerContext) =>
  list.reduce(
    (sum, a) =>
      sum +
      preferenceChecks(
        ctx.staffMap.get(a.staffId)?.preferences,
        a.date,
        a.shiftType,
      ).misses,
    0,
  );
const night = (a: AssignmentDraft): AssignmentDraft => ({
  ...a,
  shiftType: "night",
});
/** The weights the runner gives the sweep of the Fairness candidate derived from Balanced. */
const protect = { ...FAIR, protectPreferences: true };

describe("wouldAddPreferenceMiss", () => {
  const ctxOf = (...staff: StaffInfo[]) => ctxFor(staff);

  it("is true when the exchange puts a nurse on her preferred day off and removes no miss", () => {
    const x = nurse("X");
    const y = nurse("Y", {
      preferences: wishes({ preferredDaysOff: ["Saturday"] }),
    });
    // X holds a Saturday, Y a Monday; Y would take the Saturday.
    expect(
      wouldAddPreferenceMiss(
        draft("X", day(0, 5)),
        draft("Y", day(0, 0)),
        ctxOf(x, y),
      ),
    ).toBe(true);
  });

  it("is false when the exchange removes as many misses as it adds, and when it removes more", () => {
    const y = nurse("Y", {
      preferences: wishes({ preferredDaysOff: ["Saturday"] }),
    });
    const z = nurse("Z", {
      preferences: wishes({ preferredDaysOff: ["Saturday"] }),
    });
    // Y holds a Saturday (one miss) and Z a Sunday (none): after, Y has the
    // Sunday and Z the Saturday. One miss before, one after.
    expect(
      wouldAddPreferenceMiss(
        draft("Y", day(0, 5)),
        draft("Z", day(0, 6)),
        ctxOf(y, z),
      ),
    ).toBe(false);
    // Y holds the Saturday she wished off, W a Monday: Y's miss goes, none added.
    const w = nurse("W");
    expect(
      wouldAddPreferenceMiss(
        draft("Y", day(0, 5)),
        draft("W", day(0, 0)),
        ctxOf(y, w),
      ),
    ).toBe(false);
  });

  it("is false when neither nurse has preferences", () => {
    expect(
      wouldAddPreferenceMiss(
        draft("X", day(0, 5)),
        draft("Y", day(0, 0)),
        ctxOf(nurse("X"), nurse("Y")),
      ),
    ).toBe(false);
  });

  it("counts the shift type: a day-preferring nurse moved to a night shift", () => {
    const x = nurse("X");
    const y = nurse("Y", { preferences: wishes({ preferredShift: "day" }) });
    // Y holds a day shift and X a night shift; the exchange puts Y on nights.
    expect(
      wouldAddPreferenceMiss(
        draft("Y", day(0, 0)),
        night(draft("X", day(0, 1))),
        ctxOf(x, y),
      ),
    ).toBe(true);
  });
});

describe("weekendRedistributionSweep with the preference guard", () => {
  // R holds a Saturday in each of weeks 0 to 4 and a Monday and Tuesday in
  // each of weeks 0 to 5; the others hold only weekdays.
  const rosterOf = (...others: [string, number[]][]) => {
    const list: AssignmentDraft[] = [];
    for (let w = 0; w < 5; w++) list.push(draft("R", day(w, 5)));
    for (let w = 0; w < 6; w++)
      for (const d of [0, 1]) list.push(draft("R", day(w, d)));
    for (const [id, days] of others)
      for (let w = 0; w < 6; w++)
        for (const d of days) list.push(draft(id, day(w, d)));
    return list;
  };

  it("Phase 1: takes no exchange that puts a nurse on her preferred day off, and takes it under plain FAIR", () => {
    // Every Saturday R holds would go to T, who wishes Saturdays off; R's
    // Sundays are not hers, so there is no free exchange.
    const staff = [
      nurse("R"),
      nurse("T", { preferences: wishes({ preferredDaysOff: ["Saturday"] }) }),
    ];
    const ctx = ctxFor(staff);
    const list = rosterOf(["T", [2, 3]]);

    const guarded = weekendRedistributionSweep(list, ctx, protect);
    expect(guarded).toEqual(list);

    const open = weekendRedistributionSweep(list, ctx, FAIR);
    expect(open).not.toEqual(list);
    expect(misses(open, ctx)).toBeGreaterThan(misses(list, ctx));
  });

  it("Phase 1: takes the partner whose exchange adds no miss, and ends with no more misses than it began with", () => {
    // T1 is tried first and wishes Saturdays off; T2 has no wishes.
    const staff = [
      nurse("R"),
      nurse("T1", { preferences: wishes({ preferredDaysOff: ["Saturday"] }) }),
      nurse("T2"),
    ];
    const ctx = ctxFor(staff);
    const list = rosterOf(["T1", [2, 3]], ["T2", [2, 3]]);

    const out = weekendRedistributionSweep(list, ctx, protect);
    const weekendsOf = (id: string) =>
      out.filter((a) => a.staffId === id && isWeekend(a.date)).length;
    expect(weekendsOf("T1")).toBe(0);
    expect(weekendsOf("T2")).toBeGreaterThan(0);
    expect(misses(out, ctx)).toBeLessThanOrEqual(misses(list, ctx));

    // With plain FAIR T1, tried first, takes a Saturday and a miss.
    const open = weekendRedistributionSweep(list, ctx, FAIR);
    expect(
      open.filter((a) => a.staffId === "T1" && isWeekend(a.date)).length,
    ).toBeGreaterThan(0);
    expect(misses(open, ctx)).toBeGreaterThan(misses(list, ctx));
  });

  it("Phase 2 (streak repair): takes no repair exchange that adds a miss, and takes it under plain FAIR", () => {
    // R and S each hold three weekend shifts of six, so no weekday exchange
    // lowers the score and Phase 1 has nothing to do. R works the Saturdays
    // of weeks 0, 1 and 2 (a streak of three). Moving R's week-1 Saturday to S
    // for S's week-3 Sunday breaks it; S wishes Saturdays off, so she would
    // gain a miss.
    const staff = [
      nurse("R"),
      nurse("S", { preferences: wishes({ preferredDaysOff: ["Saturday"] }) }),
    ];
    const ctx = ctxFor(staff);
    const list = [
      draft("R", day(0, 5)),
      draft("R", day(1, 5)),
      draft("R", day(2, 5)),
      draft("R", day(0, 1)),
      draft("R", day(3, 1)),
      draft("R", day(5, 1)),
      draft("S", day(0, 6)),
      draft("S", day(3, 6)),
      draft("S", day(5, 6)),
      draft("S", day(1, 2)),
      draft("S", day(2, 2)),
      draft("S", day(4, 2)),
    ];

    const guarded = weekendRedistributionSweep(list, ctx, protect);
    expect(guarded).toEqual(list);

    const open = weekendRedistributionSweep(list, ctx, FAIR);
    expect(open).not.toEqual(list);
    expect(misses(open, ctx)).toBeGreaterThan(misses(list, ctx));
  });
});
