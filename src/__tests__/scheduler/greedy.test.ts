import { describe, it, expect } from "vitest";
import { greedyConstruct } from "@/lib/engine/scheduler/greedy";
import {
  BALANCED,
  FAIR,
  COST_OPTIMIZED,
} from "@/lib/engine/scheduler/weight-profiles";
import type { SchedulerContext } from "@/lib/engine/scheduler/types";
import type {
  StaffInfo,
  ShiftInfo,
  UnitConfig,
} from "@/lib/engine/rules/types";
import { makeNeed } from "../helpers/context";
import { addDays } from "@/lib/date/week";

// ─── Minimal fixture helpers ──────────────────────────────────────────────────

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
    // Qualified for the ICU too, so tests that use ICU shifts keep testing
    // what they name (Unit Qualification has its own tests).
    crossTrainedUnits: ["ICU"],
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
    requiredStaffCount: 2,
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
  // Floors of 1 keep each shift's need equal to its requiredStaffCount: the
  // generator now reads the shift's need, and a higher floor would top it up.
  minStaffDay: 1,
  minStaffNight: 1,
};

function makeContext(
  shifts: ShiftInfo[],
  staff: StaffInfo[],
  overrides: Partial<SchedulerContext> = {},
): SchedulerContext {
  return {
    scheduleId: "sched-1",
    shifts,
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

// ─── Tests ────────────────────────────────────────────────────────────────────

describe("greedyConstruct", () => {
  it("fills all slots when enough staff are available", () => {
    const staff = Array.from({ length: 5 }, (_, i) => makeStaff(`s${i + 1}`));
    const shifts = [
      makeShift("sh1", "2026-02-09", { requiredStaffCount: 2 }),
      makeShift("sh2", "2026-02-10", { requiredStaffCount: 2 }),
    ];
    const ctx = makeContext(shifts, staff);
    const result = greedyConstruct(ctx, BALANCED);

    expect(result.understaffed).toHaveLength(0);
    expect(result.assignments).toHaveLength(4);
  });

  it("does not assign the same staff member twice on the same shift", () => {
    const staff = Array.from({ length: 4 }, (_, i) => makeStaff(`s${i + 1}`));
    const shifts = [makeShift("sh1", "2026-02-09", { requiredStaffCount: 3 })];
    const ctx = makeContext(shifts, staff);
    const result = greedyConstruct(ctx, BALANCED);

    const assignedToShift1 = result.assignments.filter(
      (a) => a.shiftId === "sh1",
    );
    const staffIds = assignedToShift1.map((a) => a.staffId);
    const uniqueIds = new Set(staffIds);
    expect(uniqueIds.size).toBe(staffIds.length);
  });

  it("respects hard rule: fills charge nurse slot when requiresChargeNurse is true", () => {
    // Charge nurse must be Level 4+ qualified
    const chargeNurse = makeStaff("charge-1", {
      isChargeNurseQualified: true,
      icuCompetencyLevel: 5,
    });
    const regular = Array.from({ length: 4 }, (_, i) =>
      makeStaff(`rn${i + 1}`, { isChargeNurseQualified: false }),
    );
    const staff = [chargeNurse, ...regular];
    const shifts = [
      makeShift("sh1", "2026-02-09", {
        requiresChargeNurse: true,
        requiredStaffCount: 3,
      }),
    ];
    const ctx = makeContext(shifts, staff);
    const result = greedyConstruct(ctx, BALANCED);

    const chargeAssignment = result.assignments.find((a) => a.isChargeNurse);
    expect(chargeAssignment).toBeDefined();
    expect(chargeAssignment!.staffId).toBe("charge-1");
  });

  it("charge goes to the RN, not the higher-level LVN", () => {
    const lvn = makeStaff("lvn-5", {
      role: "LPN",
      icuCompetencyLevel: 5,
      isChargeNurseQualified: true,
    });
    const rn = makeStaff("rn-4", {
      role: "RN",
      icuCompetencyLevel: 4,
      isChargeNurseQualified: true,
    });
    const shifts = [
      makeShift("sh1", "2026-02-09", {
        unit: "ICU",
        requiresChargeNurse: true,
        requiredStaffCount: 2,
      }),
    ];
    const ctx = makeContext(shifts, [lvn, rn]);
    const result = greedyConstruct(ctx, BALANCED);

    const chargeAssignment = result.assignments.find((a) => a.isChargeNurse);
    expect(chargeAssignment).toBeDefined();
    expect(chargeAssignment!.staffId).toBe("rn-4");
  });

  it("never assigns a Level 2 nurse as charge even when isChargeNurseQualified is true", () => {
    // Level 2 with charge flag set (bad data / legacy) — must be blocked as a hard rule.
    // The shift slots are still filled by regular assignment; the missing charge nurse is
    // then caught as a hard violation by the rule engine evaluator (not the scheduler).
    const level2BadData = makeStaff("charge-l2", {
      icuCompetencyLevel: 2,
      isChargeNurseQualified: true,
    });
    const regularStaff = makeStaff("rn1");
    const staff = [level2BadData, regularStaff];
    const shifts = [
      makeShift("sh1", "2026-02-09", {
        requiresChargeNurse: true,
        requiredStaffCount: 2,
      }),
    ];
    const ctx = makeContext(shifts, staff);
    const result = greedyConstruct(ctx, BALANCED);

    // Level 2 must NOT be assigned as charge
    const level2Assignment = result.assignments.find(
      (a) => a.staffId === "charge-l2",
    );
    expect(level2Assignment?.isChargeNurse).toBeFalsy();
    // All staff slots are still filled (charge absence is a rule violation, not an understaffing gap)
    expect(result.assignments.filter((a) => a.shiftId === "sh1")).toHaveLength(
      2,
    );
  });

  it("prefers Level 5 over Level 4 for charge when both are eligible", () => {
    // Level 5 = primary charge; Level 4 = stand-in. Level 5 should always win.
    const level4Charge = makeStaff("charge-l4", {
      icuCompetencyLevel: 4,
      isChargeNurseQualified: true,
    });
    const level5Charge = makeStaff("charge-l5", {
      icuCompetencyLevel: 5,
      isChargeNurseQualified: true,
    });
    const staff = [level4Charge, level5Charge];
    const shifts = [
      makeShift("sh1", "2026-02-09", {
        requiresChargeNurse: true,
        requiredStaffCount: 1,
      }),
    ];
    const ctx = makeContext(shifts, staff);
    const result = greedyConstruct(ctx, BALANCED);

    const chargeAssignment = result.assignments.find((a) => a.isChargeNurse);
    expect(chargeAssignment).toBeDefined();
    expect(chargeAssignment!.staffId).toBe("charge-l5");
  });

  it("uses Level 4 as charge when no Level 5 is available", () => {
    const level4Charge = makeStaff("charge-l4", {
      icuCompetencyLevel: 4,
      isChargeNurseQualified: true,
    });
    const regularStaff = makeStaff("rn1");
    const shifts = [
      makeShift("sh1", "2026-02-09", {
        requiresChargeNurse: true,
        requiredStaffCount: 2,
      }),
    ];
    const ctx = makeContext(shifts, [level4Charge, regularStaff]);
    const result = greedyConstruct(ctx, BALANCED);

    const chargeAssignment = result.assignments.find((a) => a.isChargeNurse);
    expect(chargeAssignment).toBeDefined();
    expect(chargeAssignment!.staffId).toBe("charge-l4");
  });

  it("records understaffed shift when not enough eligible staff", () => {
    // 1 staff, shift requires 3
    const staff = [makeStaff("s1")];
    const shifts = [makeShift("sh1", "2026-02-09", { requiredStaffCount: 3 })];
    const ctx = makeContext(shifts, staff);
    const result = greedyConstruct(ctx, BALANCED);

    expect(result.understaffed).toHaveLength(1);
    expect(result.understaffed[0].shiftId).toBe("sh1");
    expect(result.understaffed[0].required).toBe(3);
    expect(result.understaffed[0].assigned).toBe(1);
  });

  it("enforces rest-hours hard rule across shifts", () => {
    // 1 staff member; two overlapping shifts (no rest between them)
    const staff = [makeStaff("s1")];
    // Shift 1: 07:00–19:00, Shift 2 starts 08:00 same day (overlaps)
    const shifts = [
      makeShift("sh1", "2026-02-09", { startTime: "07:00", durationHours: 12 }),
      makeShift("sh2", "2026-02-09", { startTime: "08:00", durationHours: 12 }),
    ];
    const ctx = makeContext(shifts, staff);
    const result = greedyConstruct(ctx, BALANCED);

    // Staff can only be on one of the two overlapping shifts
    const assignmentsForS1 = result.assignments.filter(
      (a) => a.staffId === "s1",
    );
    expect(assignmentsForS1.length).toBe(1);
  });

  it("skips inactive staff", () => {
    const inactive = makeStaff("inactive-1", { isActive: false });
    const active = makeStaff("active-1");
    const shifts = [makeShift("sh1", "2026-02-09", { requiredStaffCount: 1 })];
    const ctx = makeContext(shifts, [inactive, active]);
    const result = greedyConstruct(ctx, BALANCED);

    expect(result.assignments.every((a) => a.staffId !== "inactive-1")).toBe(
      true,
    );
  });

  it("places only the nurse trained for the unit, never the other one", () => {
    const qualified = makeStaff("q1");
    const unqualified = makeStaff("u1", {
      homeUnit: "ICU",
      crossTrainedUnits: [],
    });
    const shifts = [
      makeShift("sh1", "2026-02-09", { requiredStaffCount: 1 }),
      makeShift("sh2", "2026-02-10", { requiredStaffCount: 1 }),
    ];
    const ctx = makeContext(shifts, [unqualified, qualified]);
    const result = greedyConstruct(ctx, BALANCED);

    expect(result.assignments.length).toBe(2);
    expect(result.assignments.every((a) => a.staffId === "q1")).toBe(true);
  });

  it("leaves a place unfilled when only unqualified nurses are left", () => {
    const unqualified = [
      makeStaff("u1", { homeUnit: "ICU", crossTrainedUnits: [] }),
      makeStaff("u2", { homeUnit: null, crossTrainedUnits: [] }),
    ];
    const shifts = [makeShift("sh1", "2026-02-09", { requiredStaffCount: 1 })];
    const ctx = makeContext(shifts, unqualified);
    const result = greedyConstruct(ctx, BALANCED);

    expect(result.assignments).toHaveLength(0);
  });

  it("marks float assignments when staff assigned outside home unit", () => {
    const floatStaff = makeStaff("float-1", {
      homeUnit: "ICU",
      crossTrainedUnits: ["Med-Surg"],
    });
    const shifts = [
      makeShift("sh1", "2026-02-09", {
        unit: "Med-Surg",
        requiredStaffCount: 1,
      }),
    ];
    const ctx = makeContext(shifts, [floatStaff]);
    const result = greedyConstruct(ctx, BALANCED);

    const floatAssignment = result.assignments.find(
      (a) => a.staffId === "float-1",
    );
    expect(floatAssignment?.isFloat).toBe(true);
    expect(floatAssignment?.floatFromUnit).toBe("ICU");
  });

  it("marks overtime assignments when weekly hours exceed 40", () => {
    // Staff with 36h already this week (Mon–Wed = 3×12h)
    // But we can't pre-populate state directly in greedyConstruct — instead use
    // a scenario where staff gets 4 shifts (Mon–Thu = 48h total → last is OT)
    const staff = [makeStaff("s1")];
    // 4 shifts spread over Mon–Thu, each 12h
    const shifts = [
      makeShift("sh1", "2026-02-09", { requiredStaffCount: 1 }), // Mon (12h)
      makeShift("sh2", "2026-02-10", { requiredStaffCount: 1 }), // Tue (24h)
      makeShift("sh3", "2026-02-11", { requiredStaffCount: 1 }), // Wed (36h)
      makeShift("sh4", "2026-02-12", { requiredStaffCount: 1 }), // Thu (48h → OT)
    ];
    const ctx = makeContext(shifts, staff);
    const result = greedyConstruct(ctx, BALANCED);

    const sh4Assignment = result.assignments.find((a) => a.shiftId === "sh4");
    expect(sh4Assignment?.isOvertime).toBe(true);
  });

  it("places harder-constrained ICU shifts before Med-Surg shifts", () => {
    // Verify shift ordering by observing which shifts get filled first.
    // Use Level 4 ICU staff — Level 4+ is the minimum to self-supervise an ICU slot
    // (the new Pass 1.5 requires a Level 4+ present before any other ICU slots are filled).
    const icuStaff = makeStaff("icu-1", { icuCompetencyLevel: 4 });
    // Level 3 can work Med-Surg independently (Level 1 would need a preceptor)
    const medSurgStaff = makeStaff("ms-1", { icuCompetencyLevel: 3 });

    const icuShift = makeShift("icu-sh", "2026-02-09", {
      unit: "ICU",
      requiredStaffCount: 1,
    });
    const medSurgShift = makeShift("ms-sh", "2026-02-09", {
      unit: "Med-Surg",
      requiredStaffCount: 1,
    });

    const ctx = makeContext([medSurgShift, icuShift], [icuStaff, medSurgStaff]);
    const result = greedyConstruct(ctx, BALANCED);

    // ICU shift should be filled (with the ICU-qualified nurse)
    expect(
      result.assignments.some(
        (a) => a.shiftId === "icu-sh" && a.staffId === "icu-1",
      ),
    ).toBe(true);
    // Med-Surg should also be filled with the remaining staff
    expect(result.assignments.some((a) => a.shiftId === "ms-sh")).toBe(true);
  });

  it("produces the same count of assignments across all 3 weight profiles", () => {
    const staff = Array.from({ length: 6 }, (_, i) => makeStaff(`s${i + 1}`));
    const shifts = [
      makeShift("sh1", "2026-02-09", { requiredStaffCount: 2 }),
      makeShift("sh2", "2026-02-10", { requiredStaffCount: 2 }),
      makeShift("sh3", "2026-02-11", { requiredStaffCount: 2 }),
    ];
    const ctx = makeContext(shifts, staff);

    const balanced = greedyConstruct(ctx, BALANCED);
    const fair = greedyConstruct(ctx, FAIR);
    const cost = greedyConstruct(ctx, COST_OPTIMIZED);

    // All variants should achieve full coverage with identical staff pool
    expect(balanced.assignments).toHaveLength(6);
    expect(fair.assignments).toHaveLength(6);
    expect(cost.assignments).toHaveLength(6);
    expect(balanced.understaffed).toHaveLength(0);
    expect(fair.understaffed).toHaveLength(0);
    expect(cost.understaffed).toHaveLength(0);
  });

  it("records understaffed shift reasons", () => {
    // Force understaffing by making staff on leave
    const staff = [makeStaff("s1")];
    const shifts = [makeShift("sh1", "2026-02-09", { requiredStaffCount: 2 })];
    const ctx = makeContext(shifts, staff, {
      staffLeaves: [
        {
          staffId: "s1",
          status: "approved",
          startDate: "2026-02-09",
          endDate: "2026-02-09",
        },
      ],
    });
    const result = greedyConstruct(ctx, BALANCED);

    expect(result.understaffed).toHaveLength(1);
    expect(result.understaffed[0].assigned).toBe(0);
    // Reasons should mention leave
    expect(
      result.understaffed[0].reasons.some((r) => r.includes("leave")),
    ).toBe(true);
  });
});

describe("greedyConstruct — prior-schedule boundary", () => {
  const priorDraft = (date: string) => ({
    shiftId: `prior-${date}`,
    staffId: "n1",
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

  it("refuses a 6th consecutive day inherited from the prior schedule period", () => {
    // Nurse n1 worked the last 5 days of the prior period (Feb 25 – Mar 1).
    // The new period's first shift (Mar 2) must NOT be assigned to them.
    const shift = makeShift("s1", "2026-03-02", { requiredStaffCount: 1 });
    const ctx = makeContext([shift], [makeStaff("n1")], {
      priorAssignments: [
        priorDraft("2026-02-25"),
        priorDraft("2026-02-26"),
        priorDraft("2026-02-27"),
        priorDraft("2026-02-28"),
        priorDraft("2026-03-01"),
      ],
    });
    const result = greedyConstruct(ctx, BALANCED);
    expect(result.assignments.filter((a) => a.staffId === "n1")).toHaveLength(
      0,
    );
    expect(result.understaffed).toHaveLength(1);
  });

  it("refuses a first-day shift that violates rest hours against the prior period's last shift", () => {
    // Prior night shift ends 07:00 on Mar 2 (started 19:00 Mar 1); a Mar 2 day
    // shift starting 07:00 would mean 0h rest.
    const shift = makeShift("s1", "2026-03-02", { requiredStaffCount: 1 });
    const ctx = makeContext([shift], [makeStaff("n1")], {
      priorAssignments: [
        {
          ...priorDraft("2026-03-01"),
          shiftType: "night",
          startTime: "19:00",
          endTime: "07:00",
        },
      ],
    });
    const result = greedyConstruct(ctx, BALANCED);
    expect(result.assignments.filter((a) => a.staffId === "n1")).toHaveLength(
      0,
    );
  });

  it("does not include prior assignments in the generation result", () => {
    const shift = makeShift("s1", "2026-03-02", { requiredStaffCount: 1 });
    const ctx = makeContext([shift], [makeStaff("n1")], {
      priorAssignments: [priorDraft("2026-02-20")],
    });
    const result = greedyConstruct(ctx, BALANCED);
    expect(
      result.assignments.every((a) => !a.shiftId.startsWith("prior-")),
    ).toBe(true);
    expect(result.assignments).toHaveLength(1); // n1 fills the shift normally
  });
});

describe("greedyConstruct — fills by role", () => {
  const roster = (rn: number, lpn: number, cna: number): StaffInfo[] => [
    ...Array.from({ length: rn }, (_, i) =>
      makeStaff(`rn${i + 1}`, { role: "RN" }),
    ),
    ...Array.from({ length: lpn }, (_, i) =>
      makeStaff(`lpn${i + 1}`, { role: "LPN" }),
    ),
    ...Array.from({ length: cna }, (_, i) =>
      makeStaff(`cna${i + 1}`, { role: "CNA" }),
    ),
  ];

  const rolesOn = (
    ctx: SchedulerContext,
    result: ReturnType<typeof greedyConstruct>,
    shiftId: string,
  ) =>
    result.assignments
      .filter((a) => a.shiftId === shiftId)
      .map((a) => ctx.staffMap.get(a.staffId)!.role)
      .sort();

  // Thu 2026-02-12; Mon–Wed of that week hold the seeded prior hours.
  const priorWeek = (staffId: string) =>
    ["2026-02-09", "2026-02-10", "2026-02-11"].map((date) => ({
      shiftId: `prior-${staffId}-${date}`,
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
    }));

  it("fills the grid by role", () => {
    const shifts = [
      makeShift("sh1", "2026-02-12", { need: makeNeed(2, 1, 1) }),
    ];
    const ctx = makeContext(shifts, roster(3, 2, 3));
    const result = greedyConstruct(ctx, BALANCED);

    expect(rolesOn(ctx, result, "sh1")).toEqual(["CNA", "LPN", "RN", "RN"]);
    expect(result.understaffed).toHaveLength(0);
  });

  it("an RN covers the LVN place when there is no LVN", () => {
    const shifts = [
      makeShift("sh1", "2026-02-12", { need: makeNeed(2, 1, 1) }),
    ];
    const ctx = makeContext(shifts, roster(4, 0, 2));
    const result = greedyConstruct(ctx, BALANCED);

    expect(rolesOn(ctx, result, "sh1")).toEqual(["CNA", "RN", "RN", "RN"]);
    expect(result.understaffed).toHaveLength(0);
  });

  it("reports the role it could not fill, and still fills the rest", () => {
    const shifts = [
      makeShift("sh1", "2026-02-12", { need: makeNeed(2, 1, 1) }),
    ];
    const ctx = makeContext(shifts, roster(1, 1, 2));
    const result = greedyConstruct(ctx, BALANCED);

    expect(rolesOn(ctx, result, "sh1")).toEqual(["CNA", "LPN", "RN"]);
    expect(result.understaffed).toHaveLength(1);
    const u = result.understaffed[0];
    expect(u.shortByRole).toBe("1 RN");
    expect(u.required).toBe(4);
    expect(u.assigned).toBe(3);
    expect(u.reasons.some((r) => r.startsWith("RN:"))).toBe(true);
  });

  it("a CNA is never placed in an RN place", () => {
    const shifts = [
      makeShift("sh1", "2026-02-12", { need: makeNeed(2, 0, 0) }),
    ];
    const ctx = makeContext(shifts, roster(1, 0, 5));
    const result = greedyConstruct(ctx, BALANCED);

    expect(rolesOn(ctx, result, "sh1")).toEqual(["RN"]);
    expect(result.understaffed[0].shortByRole).toBe("1 RN");
  });

  it("exact role in overtime loses to a higher license without overtime", () => {
    const shifts = [
      makeShift("sh1", "2026-02-12", { need: makeNeed(0, 0, 1) }),
    ];
    const ctx = makeContext(shifts, roster(1, 0, 1), {
      priorAssignments: priorWeek("cna1"),
    });
    const result = greedyConstruct(ctx, BALANCED);

    expect(rolesOn(ctx, result, "sh1")).toEqual(["RN"]);
  });

  it("when everyone is in overtime the exact role is used", () => {
    const shifts = [
      makeShift("sh1", "2026-02-12", { need: makeNeed(0, 0, 1) }),
    ];
    const ctx = makeContext(shifts, roster(1, 0, 1), {
      priorAssignments: [...priorWeek("cna1"), ...priorWeek("rn1")],
    });
    const result = greedyConstruct(ctx, BALANCED);

    expect(rolesOn(ctx, result, "sh1")).toEqual(["CNA"]);
  });

  it("an any-role place is chosen by soft score, not by license", () => {
    // Soft factor used: preferred shift type (preference mismatch penalty).
    const prefs = (preferredShift: string) => ({
      preferredShift,
      maxHoursPerWeek: 40,
      maxConsecutiveDays: 5,
      preferredDaysOff: [],
      avoidWeekends: false,
    });
    const shifts = [
      makeShift("sh1", "2026-02-12", { need: makeNeed(1, 0, 0, 1) }),
    ];

    // Two RNs prefer days, the CNA prefers nights: both places go to RNs.
    const rnsPreferDay = [
      makeStaff("rn1", { role: "RN", preferences: prefs("day") }),
      makeStaff("rn2", { role: "RN", preferences: prefs("day") }),
      makeStaff("cna1", { role: "CNA", preferences: prefs("night") }),
    ];
    const ctxA = makeContext(shifts, rnsPreferDay);
    expect(rolesOn(ctxA, greedyConstruct(ctxA, BALANCED), "sh1")).toEqual([
      "RN",
      "RN",
    ]);

    // The CNA prefers days and the second RN prefers nights: 1 RN + 1 CNA.
    const cnaPrefersDay = [
      makeStaff("rn1", { role: "RN", preferences: prefs("day") }),
      makeStaff("rn2", { role: "RN", preferences: prefs("night") }),
      makeStaff("cna1", { role: "CNA", preferences: prefs("day") }),
    ];
    const ctxB = makeContext(shifts, cnaPrefersDay);
    expect(rolesOn(ctxB, greedyConstruct(ctxB, BALANCED), "sh1")).toEqual([
      "CNA",
      "RN",
    ]);
  });

  it("an unknown role fills only an any-role place", () => {
    const blank = makeStaff("blank1", { role: "" });
    const staff = [makeStaff("rn1", { role: "RN" }), blank];

    const withAny = [
      makeShift("sh1", "2026-02-12", { need: makeNeed(1, 0, 0, 1) }),
    ];
    const ctxAny = makeContext(withAny, staff);
    const resultAny = greedyConstruct(ctxAny, BALANCED);
    expect(rolesOn(ctxAny, resultAny, "sh1")).toEqual(["", "RN"]);
    expect(resultAny.understaffed).toHaveLength(0);

    const twoRn = [makeShift("sh2", "2026-02-12", { need: makeNeed(2, 0, 0) })];
    const ctxRn = makeContext(twoRn, staff);
    const resultRn = greedyConstruct(ctxRn, BALANCED);
    expect(rolesOn(ctxRn, resultRn, "sh2")).toEqual(["RN"]);
  });

  it("no LVNs and no spare RN ends and reports", () => {
    const shifts = [
      makeShift("sh1", "2026-02-12", { need: makeNeed(1, 1, 0) }),
    ];
    const ctx = makeContext(shifts, roster(1, 0, 0));
    const result = greedyConstruct(ctx, BALANCED);

    expect(result.assignments.filter((a) => a.shiftId === "sh1")).toHaveLength(
      1,
    );
    expect(result.understaffed[0].shortByRole).toBe("1 LVN");
  });
});

describe("greedyConstruct — one order of choice", () => {
  // 2026-02-02 is a Monday: two whole Monday-to-Sunday weeks of shifts.
  const MONDAY = "2026-02-02";

  function prefs(preferredShift: string): StaffInfo["preferences"] {
    return {
      preferredShift,
      maxHoursPerWeek: 40,
      maxConsecutiveDays: 5,
      preferredDaysOff: [],
      avoidWeekends: false,
    };
  }

  function countBy(
    assignments: { staffId: string; isChargeNurse: boolean }[],
    onlyCharge = false,
  ): Record<string, number> {
    const out: Record<string, number> = {};
    for (const a of assignments) {
      if (onlyCharge && !a.isChargeNurse) continue;
      out[a.staffId] = (out[a.staffId] ?? 0) + 1;
    }
    return out;
  }

  it("a day-preferring Level 5 gets no night charge while a night-preferring charge nurse is within contract", () => {
    // Night charge shifts Monday to Friday, two weeks. A night-preferring
    // charge nurse covers three a week without overtime, so the fourth and
    // fifth night of a week are the test: the old order handed them to the
    // day-preferring Level 5, the new one to the night-preferring Level 4.
    const chargeNurse = (id: string, level: number, pref: string) =>
      makeStaff(id, {
        isChargeNurseQualified: true,
        icuCompetencyLevel: level,
        preferences: prefs(pref),
      });
    const staff = [
      chargeNurse("L5day", 5, "day"),
      chargeNurse("L5night", 5, "night"),
      chargeNurse("L4day", 4, "day"),
      chargeNurse("L4night", 4, "night"),
      ...["p1", "p2", "p3", "p4"].map((id) =>
        makeStaff(id, { preferences: prefs("any") }),
      ),
    ];
    const shifts: ShiftInfo[] = [];
    for (let w = 0; w < 2; w++) {
      for (let d = 0; d < 5; d++) {
        const date = addDays(MONDAY, w * 7 + d);
        shifts.push(
          makeShift(`n-${date}`, date, {
            shiftType: "night",
            startTime: "19:00",
            endTime: "07:00",
            requiredStaffCount: 2,
            requiresChargeNurse: true,
          }),
        );
      }
    }
    const result = greedyConstruct(makeContext(shifts, staff), BALANCED);

    expect(result.understaffed).toHaveLength(0);
    const charges = countBy(result.assignments, true);
    expect(charges["L5day"] ?? 0).toBe(0);
    expect(charges["L4day"] ?? 0).toBe(0);
    expect(charges["L5night"] + charges["L4night"]).toBe(10);
  });

  it("a charge-qualified RN is not starved of regular places while she is within contract", () => {
    // Three RNs, two charge-qualified, every shift needs 2 RN and no charge
    // nurse is required. The non-charge RN is a 0.6 FTE part-timer (two
    // 12-hour shifts a week). Old order: the charge-qualified second RN was
    // passed over whenever the part-timer could work at all (RN B got 2 of
    // 12 places against 6 for the part-timer). New order: the part-timer
    // stops at her contract and B works the rest.
    const staff = [
      makeStaff("A", { isChargeNurseQualified: true, icuCompetencyLevel: 5 }),
      makeStaff("B", { isChargeNurseQualified: true, icuCompetencyLevel: 4 }),
      makeStaff("C", { employmentType: "part_time", fte: 0.6 }),
    ];
    const shifts: ShiftInfo[] = [];
    for (let w = 0; w < 2; w++) {
      for (const offset of [0, 3, 6]) {
        const date = addDays(MONDAY, w * 7 + offset);
        shifts.push(makeShift(`d-${date}`, date, { requiredStaffCount: 2 }));
      }
    }
    const result = greedyConstruct(makeContext(shifts, staff), BALANCED);

    expect(result.understaffed).toHaveLength(0);
    const worked = countBy(result.assignments);
    expect(worked.B).toBeGreaterThanOrEqual(worked.C - 1);
    expect(worked.C).toBe(4); // her contract: 0.6 FTE over two weeks = 4 shifts
  });

  it("a roster too small to fill every place fills exactly as many places as before", () => {
    // Four RNs (full-time, 0.6 FTE, per-diem preferring nights, and a
    // weekend-exempt charge-qualified one) against 3 RN places every day for
    // two weeks: 42 places, not enough people. Numbers taken on the parent
    // commit 32c06bc (git worktree, same roster, BALANCED): 30 placed,
    // 4 understaffed shifts, 12 overtime assignments. The new order must
    // neither fill fewer places nor add overtime.
    const staff = [
      makeStaff("ft1"),
      makeStaff("pt", { employmentType: "part_time", fte: 0.6 }),
      makeStaff("pd", {
        employmentType: "per_diem",
        preferences: prefs("night"),
      }),
      makeStaff("ex", {
        weekendExempt: true,
        isChargeNurseQualified: true,
        icuCompetencyLevel: 4,
      }),
    ];
    const shifts: ShiftInfo[] = [];
    for (let i = 0; i < 14; i++) {
      const date = addDays(MONDAY, i);
      shifts.push(makeShift(`d-${date}`, date, { requiredStaffCount: 3 }));
    }
    const result = greedyConstruct(makeContext(shifts, staff), BALANCED);

    expect(result.assignments).toHaveLength(30);
    expect(result.understaffed).toHaveLength(4);
    expect(
      result.assignments.filter((a) => a.isOvertime).length,
    ).toBeLessThanOrEqual(12);
  });
});

// ─── Overtime before agency, up to one extra shift (1.20.0) ────────────────
// 2026-02-09 is a Monday. One staff RN and one agency RN; one RN place a day.
// Monday to Wednesday take the staff nurse to 36 h with no overtime; Thursday
// is her one extra shift (48 h), which now comes before agency; Friday would
// take her to 60 h, so agency takes it.
describe("greedyConstruct: overtime before agency up to 48 hours", () => {
  const MON = "2026-02-09";
  const staff = [
    makeStaff("staffRN"),
    makeStaff("agencyRN", {
      employmentType: "agency",
      fte: 0,
      homeUnit: null,
      crossTrainedUnits: [],
    }),
  ];
  const dayShifts = (n: number) =>
    Array.from({ length: n }, (_, i) =>
      makeShift(`d${i}`, addDays(MON, i), { requiredStaffCount: 1 }),
    );
  const who = (result: ReturnType<typeof greedyConstruct>, shiftId: string) =>
    result.assignments
      .filter((a) => a.shiftId === shiftId)
      .map((a) => a.staffId);

  for (const [name, weights] of [
    ["BALANCED", BALANCED],
    ["COST_OPTIMIZED", COST_OPTIMIZED],
  ] as const) {
    it(`${name}: the staff nurse takes Thursday as one extra shift; agency takes Friday`, () => {
      const result = greedyConstruct(makeContext(dayShifts(5), staff), weights);
      expect(who(result, "d0")).toEqual(["staffRN"]);
      expect(who(result, "d3")).toEqual(["staffRN"]);
      expect(who(result, "d4")).toEqual(["agencyRN"]);
    });
  }

  it("FAIR: agency takes Thursday and Friday; nobody is asked to stay on an extra shift while agency can work", () => {
    const result = greedyConstruct(makeContext(dayShifts(5), staff), FAIR);
    expect(who(result, "d0")).toEqual(["staffRN"]);
    expect(who(result, "d3")).toEqual(["agencyRN"]);
    expect(who(result, "d4")).toEqual(["agencyRN"]);
    expect(
      result.assignments.filter((a) => a.staffId === "staffRN"),
    ).toHaveLength(3);
  });
});
