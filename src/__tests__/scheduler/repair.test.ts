import { describe, it, expect } from "vitest";
import { repairHardViolations } from "@/lib/engine/scheduler/repair";
import type {
  AssignmentDraft,
  SchedulerContext,
} from "@/lib/engine/scheduler/types";
import { makeShift, makeStaff, defaultUnitConfig } from "../helpers/context";
import { canSupervise } from "@/lib/staffing/qualifications";

function draft(
  staffId: string,
  shiftId: string,
  isChargeNurse = false,
): AssignmentDraft {
  return {
    shiftId,
    staffId,
    date: "2026-02-10",
    shiftType: "day",
    startTime: "07:00",
    endTime: "19:00",
    durationHours: 12,
    unit: "ICU",
    isChargeNurse,
    isOvertime: false,
    isFloat: false,
    floatFromUnit: null,
  };
}

describe("repairHardViolations", () => {
  it("does not take the only supervisor from a donor ICU shift, even with no Level 2 on it", () => {
    // Target: a charge-required ICU shift (most critical) with no charge nurse.
    // Donor: a plain ICU shift at the same hours with an RN Level 4 and an RN
    // Level 3. The Level 4 cannot be assigned directly (overlap), so repair
    // tries to swap them out of the donor shift; that would leave the donor
    // shift with staff but no RN Level 4+.
    const target = makeShift({
      id: "target",
      requiredStaffCount: 2,
      requiresChargeNurse: true,
    });
    const donor = makeShift({
      id: "donor",
      requiredStaffCount: 2,
      requiresChargeNurse: false,
    });
    const rn4 = makeStaff({
      id: "rn4",
      icuCompetencyLevel: 4,
      isChargeNurseQualified: true,
    });
    const rn3a = makeStaff({ id: "rn3a", icuCompetencyLevel: 3 });
    const rn3b = makeStaff({ id: "rn3b", icuCompetencyLevel: 3 });
    const staff = [rn4, rn3a, rn3b];
    const ctx: SchedulerContext = {
      scheduleId: "sched-1",
      shifts: [target, donor],
      shiftMap: new Map([target, donor].map((s) => [s.id, s])),
      staffList: staff,
      staffMap: new Map(staff.map((s) => [s.id, s])),
      prnAvailability: [],
      staffLeaves: [],
      unitConfig: defaultUnitConfig,
      scheduleUnit: "ICU",
      publicHolidays: [],
    };

    const result = repairHardViolations(
      {
        assignments: [
          draft("rn3a", "target"),
          draft("rn4", "donor"),
          draft("rn3b", "donor"),
        ],
        understaffed: [],
      },
      ctx,
    );

    const donorStaff = result.assignments.filter((a) => a.shiftId === "donor");
    expect(donorStaff.length).toBeGreaterThan(0);
    expect(
      donorStaff.some((a) => canSupervise(ctx.staffMap.get(a.staffId))),
    ).toBe(true);
  });
});
