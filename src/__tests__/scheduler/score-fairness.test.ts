/**
 * The fairness part of scoreFromDrafts (1.21.0: weekend share, see
 * weekend-share.ts): how evenly regular nurses' share of their own shifts on
 * weekends is spread, leaving weekend-exempt, per-diem, agency and unknown
 * staff out, and deciding "weekend" with the
 * time-zone-safe helper (run once under TZ=America/Chicago: a Saturday date
 * read through local getDay() there is a Friday).
 */
import { describe, it, expect, vi } from "vitest";
import { scoreFromDrafts } from "@/lib/engine/scheduler/runner";
import type {
  AssignmentDraft,
  SchedulerContext,
} from "@/lib/engine/scheduler/types";
import type { ShiftInfo, StaffInfo } from "@/lib/engine/rules/types";
import { defaultUnitConfig, makeShift, makeStaff } from "../helpers/context";

// The runner module opens the database on import; nothing here reads it.
vi.mock("@/db", () => ({ db: {}, sqlite: {} }));

// 2026-01-03 and 2026-01-10 are Saturdays, 2026-01-04 is a Sunday, the rest
// are weekdays.
const WEEKEND_DATES = ["2026-01-03", "2026-01-04", "2026-01-10", "2026-01-11"];
const WEEKDAY_DATES = ["2026-01-05", "2026-01-06", "2026-01-07"];

function shiftOn(date: string): ShiftInfo {
  return makeShift({ id: `sh-${date}`, date, unit: "Med-Surg" });
}

function draftFor(staffId: string, date: string): AssignmentDraft {
  return {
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
  };
}

function contextFor(staff: StaffInfo[]): SchedulerContext {
  const shifts = [...WEEKEND_DATES, ...WEEKDAY_DATES].map(shiftOn);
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

const regulars = ["a", "b", "c", "d"].map((id) =>
  makeStaff({ id, homeUnit: "Med-Surg" }),
);
const exempt = makeStaff({
  id: "exempt",
  homeUnit: "Med-Surg",
  weekendExempt: true,
});

/** Every regular holds `weekendDates` and the weekdays; the exempt nurse weekdays only. */
function evenDrafts(weekendDates: string[]): AssignmentDraft[] {
  const drafts: AssignmentDraft[] = [];
  for (const s of regulars) {
    for (const d of [...weekendDates, ...WEEKDAY_DATES])
      drafts.push(draftFor(s.id, d));
  }
  for (const d of WEEKDAY_DATES) drafts.push(draftFor(exempt.id, d));
  return drafts;
}

describe("scoreFromDrafts: fairness", () => {
  const ctx = contextFor([...regulars, exempt]);

  it("every non-exempt nurse with the same weekend shifts, the exempt nurse with none: fairness 0", () => {
    const drafts = evenDrafts(["2026-01-03", "2026-01-10"]);
    expect(scoreFromDrafts(drafts, ctx).fairness).toBe(0);
  });

  it("one non-exempt nurse two weekend shifts above the rest: fairness above 0", () => {
    const drafts = evenDrafts(["2026-01-03", "2026-01-10"]);
    drafts.push(draftFor("a", "2026-01-04"), draftFor("a", "2026-01-11"));
    expect(scoreFromDrafts(drafts, ctx).fairness).toBeGreaterThan(0);
  });

  it("a weekend-exempt nurse is left out, whatever she holds", () => {
    const drafts = evenDrafts(["2026-01-03", "2026-01-10"]);
    drafts.push(draftFor("exempt", "2026-01-04"));
    expect(scoreFromDrafts(drafts, ctx).fairness).toBe(0);
  });

  it("a staff member the context does not know is left out", () => {
    const drafts = evenDrafts(["2026-01-03", "2026-01-10"]);
    drafts.push(draftFor("stranger", "2026-01-04"));
    expect(scoreFromDrafts(drafts, ctx).fairness).toBe(0);
  });

  it("per-diem and agency nurses are left out, however few weekends they work", () => {
    const perDiem = makeStaff({
      id: "pd",
      homeUnit: "Med-Surg",
      employmentType: "per_diem",
    });
    const agency = makeStaff({ id: "ag", employmentType: "agency" });
    const withThem = contextFor([...regulars, exempt, perDiem, agency]);
    const drafts = evenDrafts(["2026-01-03", "2026-01-10"]);
    drafts.push(draftFor("pd", "2026-01-05"), draftFor("ag", "2026-01-04"));
    expect(scoreFromDrafts(drafts, withThem).fairness).toBe(0);
  });

  it("a part-timer with as many weekend shifts as full-timers but fewer shifts is less fair; in proportion, it is fair", () => {
    // Full-timers a-d: 2 weekend + 3 weekday shifts (share 0.4). Part-timer p:
    // the same 2 weekend shifts but 1 weekday (share 0.67): unfair. With 1
    // weekend shift of 3 (0.33) she is near the others.
    const p = makeStaff({
      id: "p",
      homeUnit: "Med-Surg",
      employmentType: "part_time",
      fte: 0.6,
    });
    const withP = contextFor([...regulars, exempt, p]);
    const heavy = [
      ...evenDrafts(["2026-01-03", "2026-01-10"]),
      draftFor("p", "2026-01-03"),
      draftFor("p", "2026-01-10"),
      draftFor("p", "2026-01-05"),
    ];
    const light = [
      ...evenDrafts(["2026-01-03", "2026-01-10"]),
      draftFor("p", "2026-01-03"),
      draftFor("p", "2026-01-05"),
      draftFor("p", "2026-01-06"),
    ];
    const fair = scoreFromDrafts(light, withP).fairness;
    expect(scoreFromDrafts(heavy, withP).fairness).toBeGreaterThan(fair);
  });

  it("a Saturday date counts as weekend, in any time zone", () => {
    // Only nurse a works the Saturday; if it read as Friday nobody would hold
    // a weekend shift and the spread would be 0.
    const drafts = [
      draftFor("a", "2026-01-03"),
      draftFor("b", "2026-01-05"),
      draftFor("c", "2026-01-05"),
      draftFor("d", "2026-01-05"),
    ];
    expect(scoreFromDrafts(drafts, ctx).fairness).toBeGreaterThan(0);
  });

  it("weekend shifts a nurse works in other units inside the period count; outside ones before the period, and exempt nurses', do not", () => {
    const row = (staffId: string, date: string) => ({
      staffId,
      date,
      startTime: "07:00",
      endTime: "19:00",
      durationHours: 12,
      shiftType: "day",
      unit: "ICU",
      outside: true as const,
      outsideWindow: "inside" as const,
    });
    const drafts = evenDrafts(["2026-01-03", "2026-01-10"]);
    // Two outside weekend shifts for nurse a, inside the period (2026-01-03 to 01-11).
    const withOutside = (rows: ReturnType<typeof row>[]) => ({
      ...ctx,
      priorAssignments: rows.map((r, i) => ({
        ...draftFor(r.staffId, r.date),
        ...r,
        shiftId: `outside:${i}`,
      })),
    });
    const inside = [row("a", "2026-01-04"), row("a", "2026-01-11")];
    expect(
      scoreFromDrafts(drafts, withOutside(inside)).fairness,
    ).toBeGreaterThan(0);
    // The same rows dated before the period, or held by an exempt nurse: nothing.
    const before = [row("a", "2025-12-27"), row("a", "2025-12-28")];
    expect(scoreFromDrafts(drafts, withOutside(before)).fairness).toBe(0);
    const exemptRows = [
      row("exempt", "2026-01-04"),
      row("exempt", "2026-01-11"),
    ];
    expect(scoreFromDrafts(drafts, withOutside(exemptRows)).fairness).toBe(0);
  });
});
