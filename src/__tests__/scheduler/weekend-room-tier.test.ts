/**
 * The weekend room and pair tiers of the order of choice (choice.ts) never
 * keep a nurse whose ordinary preference the shift misses over one whose it
 * does not (1.27.0; the independent check's repro of 2026-12-19). A per-diem
 * nurse is not held to the weekend limit, so she always "has room"; before
 * the fix a per-diem nurse who avoids weekends was kept over a part-time
 * nurse at her limit, and over one with room.
 *
 * Period: Monday 2026-02-02 to Sunday 2026-02-15 (two weekends). The shift
 * asked about is the day shift of Saturday 2026-02-07.
 */
import { describe, it, expect } from "vitest";
import {
  choiceInputs,
  narrowForPlace,
  preferByCost,
} from "@/lib/engine/scheduler/choice";
import { SchedulerState } from "@/lib/engine/scheduler/state";
import type {
  AssignmentDraft,
  SchedulerContext,
} from "@/lib/engine/scheduler/types";
import type { ShiftInfo, StaffInfo } from "@/lib/engine/rules/types";
import { addDays } from "@/lib/date/week";
import { defaultUnitConfig, makeShift, makeStaff } from "../helpers/context";

const MONDAY = "2026-02-02";
const SATURDAY = "2026-02-07";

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

function ctxOf(staff: StaffInfo[], limit: number): SchedulerContext {
  const shifts: ShiftInfo[] = [];
  for (let i = 0; i < 14; i++)
    shifts.push(makeShift({ id: `p-${i}`, date: addDays(MONDAY, i) }));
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
      weekendShiftsRequired: limit,
      maxConsecutiveWeekends: 2,
    },
    scheduleUnit: "ICU",
    publicHolidays: [],
  };
}

const day = (staffId: string, date: string): AssignmentDraft => ({
  shiftId: `d-${staffId}-${date}`,
  staffId,
  date,
  shiftType: "day",
  startTime: "07:00",
  endTime: "19:00",
  durationHours: 12,
  unit: "ICU",
  isChargeNurse: false,
  isOvertime: false,
  isFloat: false,
  floatFromUnit: null,
});

const pick = (staff: StaffInfo[], state: SchedulerState, limit: number) => {
  const c = ctxOf(staff, limit);
  return narrowForPlace(
    staff,
    makeShift({ id: "target", date: SATURDAY }),
    state,
    c,
    choiceInputs(c),
  ).map((s) => s.id);
};

describe("weekend room and pair tiers: an ordinary miss gets no advantage", () => {
  // Rita: part-time (0.6 FTE), two weekday shifts and the weekend of 02-14
  // already. Pam: per-diem, avoids weekends (an ordinary preference).
  const rita = makeStaff({
    id: "rita",
    employmentType: "part_time",
    fte: 0.6,
    preferences: prefs(),
  });
  const pam = makeStaff({
    id: "pam",
    employmentType: "per_diem",
    preferences: prefs({ avoidWeekends: true }),
  });
  const ritasWeek = () => {
    const st = new SchedulerState();
    for (const d of ["2026-02-14", "2026-02-03", "2026-02-04"])
      st.addAssignment(day("rita", d));
    return st;
  };

  it("a per-diem nurse who avoids weekends is not kept over a regular nurse at her limit", () => {
    // Limit 1: Rita has no room. The room tier keeps nobody, so scoring
    // decides between them (before the fix: Pam alone).
    expect(pick([rita, pam], ritasWeek(), 1).sort()).toEqual(["pam", "rita"]);
  });

  it("a regular nurse with room and no miss comes before a per-diem nurse with a miss", () => {
    // Limit 2: Rita has room (before the fix: both kept).
    expect(pick([rita, pam], ritasWeek(), 2)).toEqual(["rita"]);
  });

  it("a per-diem pair-maker with a Saturday-off wish is not kept for the pair over a regular nurse without one", () => {
    // For a per-diem nurse a Saturday off is an ordinary preference; she
    // works the Sunday, so this Saturday would make her a pair.
    const reg = makeStaff({
      id: "reg",
      employmentType: "full_time",
      preferences: prefs(),
    });
    const pd = makeStaff({
      id: "pd",
      employmentType: "per_diem",
      preferences: prefs({ preferredDaysOff: ["Saturday"] }),
    });
    const st = new SchedulerState();
    st.addAssignment(day("pd", "2026-02-08"));
    expect(pick([reg, pd], st, 2)).not.toEqual(["pd"]);
  });

  it("the pair never wins over overtime: a pair-maker the Saturday would take to 48 hours loses to a nurse at 12", () => {
    // pair: Mon, Tue and Sun of the week (36 h; Saturday makes 48). free: one
    // weekday shift. The cost order (overtime) comes before the weekend tiers.
    const pairMaker = makeStaff({
      id: "pair",
      employmentType: "full_time",
      preferences: prefs(),
    });
    const free = makeStaff({
      id: "free",
      employmentType: "full_time",
      preferences: prefs(),
    });
    const st = new SchedulerState();
    for (const d of ["2026-02-02", "2026-02-03", "2026-02-08"])
      st.addAssignment(day("pair", d));
    st.addAssignment(day("free", "2026-02-04"));
    const c = ctxOf([pairMaker, free], 2);
    const shift = makeShift({ id: "target", date: SATURDAY });
    const ordered = narrowForPlace(
      preferByCost([pairMaker, free], shift, st, "fairness"),
      shift,
      st,
      c,
      choiceInputs(c),
    ).map((s) => s.id);
    expect(ordered).toEqual(["free"]);
  });

  it("a regular nurse's Saturday off still gives way to the pair (by design)", () => {
    const pairMaker = makeStaff({
      id: "pair",
      employmentType: "full_time",
      preferences: prefs({ preferredDaysOff: ["Saturday"] }),
    });
    const other = makeStaff({
      id: "other",
      employmentType: "full_time",
      preferences: prefs(),
    });
    const st = new SchedulerState();
    st.addAssignment(day("pair", "2026-02-08"));
    expect(pick([pairMaker, other], st, 2)).toEqual(["pair"]);
  });
});
