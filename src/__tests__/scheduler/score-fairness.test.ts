/**
 * The fairness part of scoreFromDrafts: the spread of weekend SHIFTS per
 * nurse, leaving weekend-exempt staff out and deciding "weekend" with the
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

  it("a staff member the context does not know is still counted", () => {
    const drafts = evenDrafts(["2026-01-03", "2026-01-10"]);
    drafts.push(draftFor("stranger", "2026-01-04"));
    expect(scoreFromDrafts(drafts, ctx).fairness).toBeGreaterThan(0);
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
});
