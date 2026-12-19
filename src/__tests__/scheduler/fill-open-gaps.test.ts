/**
 * The final fill (fillOpenGaps, repair.ts, 1.27.0): every build runs it after
 * its last step that moves shifts. Repair runs early; a later step can free a
 * nurse who could take a place repair left open, and before the final fill
 * no step filled it (stress test K seed 2, ICU night of 2027-01-21: the
 * baseline's closing phase gave the day's charge to Alvarez, which left Megan
 * Foley free and legal for the open night; the night stayed without a charge
 * nurse).
 */
import { describe, it, expect } from "vitest";
import { fillOpenGaps } from "@/lib/engine/scheduler/repair";
import { passesHardRules } from "@/lib/engine/scheduler/eligibility";
import { buildStateFrom } from "@/lib/engine/scheduler/understaffed";
import type {
  AssignmentDraft,
  SchedulerContext,
} from "@/lib/engine/scheduler/types";
import type { ShiftInfo, StaffInfo } from "@/lib/engine/rules/types";
import { canBeCharge } from "@/lib/staffing/qualifications";
import {
  defaultUnitConfig,
  makeNeed,
  makeShift,
  makeStaff,
} from "../helpers/context";

const DATE = "2027-01-21";

const day = makeShift({
  id: "day",
  date: DATE,
  shiftType: "day",
  startTime: "07:00",
  endTime: "19:00",
  requiredStaffCount: 2,
  requiresChargeNurse: true,
  need: makeNeed(2, 0, 0),
});
const night = makeShift({
  id: "night",
  date: DATE,
  shiftType: "night",
  startTime: "19:00",
  endTime: "07:00",
  requiredStaffCount: 2,
  requiresChargeNurse: true,
  need: makeNeed(2, 0, 0),
});

const megan = makeStaff({
  id: "megan",
  icuCompetencyLevel: 5,
  isChargeNurseQualified: true,
});
const alvarez = makeStaff({
  id: "alvarez",
  icuCompetencyLevel: 4,
  isChargeNurseQualified: true,
});
const rnA = makeStaff({ id: "rnA", icuCompetencyLevel: 3 });
const rnB = makeStaff({ id: "rnB", icuCompetencyLevel: 3 });

function ctxOf(shifts: ShiftInfo[], staff: StaffInfo[]): SchedulerContext {
  return {
    scheduleId: "sched-1",
    shifts,
    shiftMap: new Map(shifts.map((s) => [s.id, s])),
    staffList: staff,
    staffMap: new Map(staff.map((s) => [s.id, s])),
    prnAvailability: [],
    staffLeaves: [],
    unitConfig: defaultUnitConfig,
    scheduleUnit: "ICU",
    publicHolidays: [],
  };
}

function on(
  staffId: string,
  shift: ShiftInfo,
  isChargeNurse = false,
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
    isChargeNurse,
    isOvertime: false,
    isFloat: false,
    floatFromUnit: null,
  };
}

/** The night's valid charge nurse, or null. */
function nightCharge(list: AssignmentDraft[], ctx: SchedulerContext) {
  return (
    list.find(
      (a) =>
        a.shiftId === "night" &&
        a.isChargeNurse &&
        canBeCharge(ctx.staffMap.get(a.staffId)),
    )?.staffId ?? null
  );
}

/** Every assignment still passes the hard rules with the rest of the list in place. */
function everyAssignmentLegal(list: AssignmentDraft[], ctx: SchedulerContext) {
  return list.every((a) => {
    const rest = buildStateFrom(
      list.filter((x) => x !== a),
      ctx.priorAssignments,
    );
    return passesHardRules(
      ctx.staffMap.get(a.staffId)!,
      ctx.shiftMap.get(a.shiftId)!,
      rest,
      ctx,
    );
  });
}

describe("fillOpenGaps: a gap a nurse can legally take is filled after the last step that moves shifts", () => {
  const ctx = ctxOf([day, night], [megan, alvarez, rnA, rnB]);

  it("the K shape: the night is open while Megan is the day's charge; once a later step gives the day to Alvarez, the final fill gives Megan the night as charge", () => {
    // Before the later step: Megan holds the day's charge and cannot also take
    // the night (no rest between them); Alvarez works the day beside her.
    // Nobody free can be charge, so the night stays without one (no hard rule
    // is broken); its open RN place is filled by rnA, who is free.
    const before = [
      on("megan", day, true),
      on("alvarez", day),
      on("rnB", night),
    ];
    const keptOpen = fillOpenGaps(before, ctx);
    expect(nightCharge(keptOpen, ctx)).toBeNull();
    expect(everyAssignmentLegal(keptOpen, ctx)).toBe(true);

    // After the later step (the closing phase's exchange, in K): Alvarez has
    // the day's charge, Megan is free.
    const after = [on("alvarez", day, true), on("rnA", day), on("rnB", night)];
    const filled = fillOpenGaps(after, ctx);
    expect(nightCharge(filled, ctx)).toBe("megan");
    expect(filled.filter((a) => a.shiftId === "night")).toHaveLength(2);
    expect(everyAssignmentLegal(filled, ctx)).toBe(true);
    // Nobody already placed was moved.
    for (const a of after)
      expect(
        filled.some((f) => f.shiftId === a.shiftId && f.staffId === a.staffId),
      ).toBe(true);
  });

  it("returns its input itself when nothing open can be taken, and never changes the input's drafts", () => {
    const full = [
      on("megan", day, true),
      on("rnA", day),
      on("alvarez", night, true),
      on("rnB", night),
    ];
    const snapshot = JSON.stringify(full);
    expect(fillOpenGaps(full, ctx)).toBe(full);

    const after = [on("alvarez", day, true), on("rnA", day), on("rnB", night)];
    const afterSnapshot = JSON.stringify(after);
    fillOpenGaps(after, ctx);
    expect(JSON.stringify(after)).toBe(afterSnapshot);
    expect(JSON.stringify(full)).toBe(snapshot);
  });

  it("follows repair's cost order: a free regular nurse without overtime before an agency nurse", () => {
    const agency = makeStaff({
      id: "agency",
      employmentType: "agency",
      fte: 0,
      icuCompetencyLevel: 5,
      isChargeNurseQualified: true,
    });
    const ctx2 = ctxOf([day, night], [megan, alvarez, rnA, rnB, agency]);
    const after = [on("alvarez", day, true), on("rnA", day), on("rnB", night)];
    expect(nightCharge(fillOpenGaps(after, ctx2), ctx2)).toBe("megan");
  });

  it("does not move a nurse off another shift to fill a place (no swap, no release)", () => {
    // The night needs a second RN; the only RNs are on the day. Repair could
    // release one; the final fill adds only a person who is free.
    const ctx3 = ctxOf([day, night], [megan, alvarez, rnA]);
    const list = [
      on("megan", day, true),
      on("rnA", day),
      on("alvarez", night, true),
    ];
    expect(fillOpenGaps(list, ctx3)).toBe(list);
  });
});
