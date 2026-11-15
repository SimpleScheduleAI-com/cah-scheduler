import { describe, it, expect } from "vitest";
import { repairHardViolations } from "@/lib/engine/scheduler/repair";
import type {
  AssignmentDraft,
  SchedulerContext,
} from "@/lib/engine/scheduler/types";
import { makeShift, makeStaff, defaultUnitConfig } from "../helpers/context";
import { canSupervise } from "@/lib/staffing/qualifications";
import type { StaffInfo } from "@/lib/engine/rules/types";
import { makeNeed } from "../helpers/context";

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

// ── Repair by role ────────────────────────────────────────────────────────────

function buildCtx(
  shifts: ReturnType<typeof makeShift>[],
  staff: StaffInfo[],
  prnAvailability: SchedulerContext["prnAvailability"] = [],
): SchedulerContext {
  return {
    scheduleId: "sched-1",
    shifts,
    shiftMap: new Map(shifts.map((s) => [s.id, s])),
    staffList: staff,
    staffMap: new Map(staff.map((s) => [s.id, s])),
    prnAvailability,
    staffLeaves: [],
    unitConfig: defaultUnitConfig,
    scheduleUnit: "Med-Surg",
    publicHolidays: [],
  };
}

function rolesOn(
  assignments: AssignmentDraft[],
  ctx: SchedulerContext,
  shiftId: string,
): string[] {
  return assignments
    .filter((a) => a.shiftId === shiftId)
    .map((a) => ctx.staffMap.get(a.staffId)?.role ?? "")
    .sort();
}

const MS = { unit: "Med-Surg", homeUnit: "Med-Surg" };

function msShift(id: string, need: ReturnType<typeof makeNeed>) {
  return makeShift({
    id,
    unit: MS.unit,
    need,
    requiredStaffCount: need.total,
  });
}

describe("repairHardViolations by role", () => {
  it("fills a short RN place with a free RN", () => {
    const a = msShift("A", makeNeed(2, 0, 0));
    const staff = [
      makeStaff({ id: "rn1", homeUnit: MS.homeUnit }),
      makeStaff({ id: "rn2", homeUnit: MS.homeUnit }),
      makeStaff({ id: "cna1", role: "CNA", homeUnit: MS.homeUnit }),
    ];
    const ctx = buildCtx([a], staff);
    const out = repairHardViolations(
      {
        assignments: [{ ...draft("rn1", "A"), unit: MS.unit }],
        understaffed: [],
      },
      ctx,
    );
    expect(rolesOn(out.assignments, ctx, "A")).toEqual(["RN", "RN"]);
    expect(out.understaffed).toEqual([]);
  });

  it("does not fill an RN place with a CNA", () => {
    const a = msShift("A", makeNeed(2, 0, 0));
    const staff = [
      makeStaff({ id: "rn1", homeUnit: MS.homeUnit }),
      makeStaff({ id: "cna1", role: "CNA", homeUnit: MS.homeUnit }),
    ];
    const ctx = buildCtx([a], staff);
    const out = repairHardViolations(
      {
        assignments: [{ ...draft("rn1", "A"), unit: MS.unit }],
        understaffed: [],
      },
      ctx,
    );
    expect(rolesOn(out.assignments, ctx, "A")).toEqual(["RN"]);
    expect(out.understaffed).toHaveLength(1);
    expect(out.understaffed[0].shortByRole).toBe("1 RN");
  });

  // Note: A and Y share a date and hours so the two RNs on Y cannot simply be
  // assigned to A as well (overlap); only a release can move one of them.
  function releaseSetup(withFreeCna: boolean) {
    const a = msShift("A", makeNeed(2, 0, 0));
    const y = msShift("Y", makeNeed(1, 0, 1));
    const staff = [
      makeStaff({ id: "rn1", homeUnit: MS.homeUnit }),
      makeStaff({ id: "rn2", homeUnit: MS.homeUnit }),
      makeStaff({ id: "rn3", homeUnit: MS.homeUnit }),
      ...(withFreeCna
        ? [makeStaff({ id: "cna1", role: "CNA", homeUnit: MS.homeUnit })]
        : []),
    ];
    const ctx = buildCtx([a, y], staff);
    const start = [
      { ...draft("rn1", "A"), unit: MS.unit },
      { ...draft("rn2", "Y"), unit: MS.unit },
      { ...draft("rn3", "Y"), unit: MS.unit },
    ];
    return { ctx, start };
  }

  it("releases an RN who is covering a CNA place elsewhere", () => {
    const { ctx, start } = releaseSetup(true);
    const out = repairHardViolations(
      { assignments: start, understaffed: [] },
      ctx,
    );
    expect(rolesOn(out.assignments, ctx, "A")).toEqual(["RN", "RN"]);
    expect(rolesOn(out.assignments, ctx, "Y")).toEqual(["CNA", "RN"]);
    expect(out.understaffed).toEqual([]);
  });

  it("does not release when the donor cannot be back-filled", () => {
    const { ctx, start } = releaseSetup(false);
    const out = repairHardViolations(
      { assignments: start, understaffed: [] },
      ctx,
    );
    expect(rolesOn(out.assignments, ctx, "A")).toEqual(["RN"]);
    expect(rolesOn(out.assignments, ctx, "Y")).toEqual(["RN", "RN"]);
    expect(out.understaffed.map((u) => u.shiftId)).toEqual(["A"]);
  });

  it("does not release the donor's only supervisor", () => {
    const a = makeShift({ id: "A", unit: "ICU", need: makeNeed(2, 0, 0) });
    const y = makeShift({ id: "Y", unit: "ICU", need: makeNeed(1, 0, 1) });
    const staff = [
      makeStaff({ id: "rn4b", icuCompetencyLevel: 4 }),
      makeStaff({ id: "rn4", icuCompetencyLevel: 4 }),
      // per diem with no availability: cannot be released onto A
      makeStaff({
        id: "rn3",
        icuCompetencyLevel: 3,
        employmentType: "per_diem",
      }),
      makeStaff({ id: "cna1", role: "CNA", icuCompetencyLevel: 3 }),
    ];
    const ctx = buildCtx([a, y], staff);
    ctx.scheduleUnit = "ICU";
    const out = repairHardViolations(
      {
        assignments: [draft("rn4b", "A"), draft("rn4", "Y"), draft("rn3", "Y")],
        understaffed: [],
      },
      ctx,
    );
    expect(rolesOn(out.assignments, ctx, "Y")).toEqual(["RN", "RN"]);
    expect(
      out.assignments.some((a) => a.shiftId === "Y" && a.staffId === "rn4"),
    ).toBe(true);
    expect(rolesOn(out.assignments, ctx, "A")).toEqual(["RN"]);
  });

  it("reports a staffed ICU shift with no supervisor", () => {
    const a = makeShift({ id: "A", unit: "ICU", need: makeNeed(2, 0, 0) });
    const staff = [
      makeStaff({ id: "rn3a", icuCompetencyLevel: 3 }),
      makeStaff({ id: "rn3b", icuCompetencyLevel: 3 }),
    ];
    const ctx = buildCtx([a], staff);
    ctx.scheduleUnit = "ICU";
    const out = repairHardViolations(
      {
        assignments: [draft("rn3a", "A"), draft("rn3b", "A")],
        understaffed: [],
      },
      ctx,
    );
    expect(out.understaffed).toHaveLength(1);
    expect(out.understaffed[0].reasons).toContain("no RN Level 4+ supervisor");
    expect(out.understaffed[0].shortByRole).toBeUndefined();
  });

  it("a blank-role person on a shift does not throw", () => {
    const a = msShift("A", makeNeed(1, 0, 0, 1));
    const staff = [makeStaff({ id: "x", role: "", homeUnit: MS.homeUnit })];
    const ctx = buildCtx([a], staff);
    let out: ReturnType<typeof repairHardViolations> | undefined;
    expect(() => {
      out = repairHardViolations(
        {
          assignments: [{ ...draft("x", "A"), unit: MS.unit }],
          understaffed: [],
        },
        ctx,
      );
    }).not.toThrow();
    expect(out!.understaffed).toHaveLength(1);
    expect(out!.understaffed[0].shortByRole).toBe("1 RN");
  });

  it("does not release when the only back-fill would make the donor worse", () => {
    // Y needs 2 RN. Moving an RN to A and back-filling Y with the only free
    // person (a CNA) would leave Y short an RN.
    const a = msShift("A", makeNeed(2, 0, 0));
    const y = msShift("Y", makeNeed(2, 0, 0));
    const staff = [
      makeStaff({ id: "rn1", homeUnit: MS.homeUnit }),
      makeStaff({ id: "rn2", homeUnit: MS.homeUnit }),
      makeStaff({ id: "rn3", homeUnit: MS.homeUnit }),
      makeStaff({ id: "cna1", role: "CNA", homeUnit: MS.homeUnit }),
    ];
    const ctx = buildCtx([a, y], staff);
    const out = repairHardViolations(
      {
        assignments: [
          { ...draft("rn1", "A"), unit: MS.unit },
          { ...draft("rn2", "Y"), unit: MS.unit },
          { ...draft("rn3", "Y"), unit: MS.unit },
        ],
        understaffed: [],
      },
      ctx,
    );
    expect(rolesOn(out.assignments, ctx, "A")).toEqual(["RN"]);
    expect(rolesOn(out.assignments, ctx, "Y")).toEqual(["RN", "RN"]);
    expect(out.understaffed.map((u) => u.shiftId)).toEqual(["A"]);
  });

  // A is a day shift and Y a night shift on the same date: a person on Y has no
  // rest before A, so Direct fails and only a release can move them. The free
  // RN worked the night before (ends 07:00 on the day), so she cannot take A
  // directly either, but can back-fill Y.
  function nightDonorSetup() {
    const a = msShift("A", makeNeed(2, 0, 0));
    const y = makeShift({
      id: "Y",
      unit: MS.unit,
      shiftType: "night",
      startTime: "19:00",
      need: makeNeed(2, 0, 0),
      requiredStaffCount: 2,
    });
    const nightDraft = (staffId: string, shiftId: string, date: string) => ({
      ...draft(staffId, shiftId),
      date,
      shiftType: "night",
      startTime: "19:00",
      endTime: "07:00",
      unit: MS.unit,
    });
    const dayDraft = (staffId: string, shiftId: string) => ({
      ...draft(staffId, shiftId),
      unit: MS.unit,
    });
    return { a, y, nightDraft, dayDraft };
  }

  it("never releases the donor's charge nurse", () => {
    const { a, nightDraft, dayDraft } = nightDonorSetup();
    const y = makeShift({
      id: "Y",
      unit: MS.unit,
      shiftType: "night",
      startTime: "19:00",
      requiresChargeNurse: true,
      need: makeNeed(1, 0, 1),
      requiredStaffCount: 2,
    });
    const staff = [
      makeStaff({ id: "rn1", homeUnit: MS.homeUnit }),
      makeStaff({
        id: "charge",
        icuCompetencyLevel: 5,
        isChargeNurseQualified: true,
        homeUnit: MS.homeUnit,
      }),
      makeStaff({ id: "cna1", role: "CNA", homeUnit: MS.homeUnit }),
      makeStaff({ id: "free", homeUnit: MS.homeUnit }),
    ];
    const ctx = buildCtx([a, y], staff);
    const out = repairHardViolations(
      {
        assignments: [
          dayDraft("rn1", "A"),
          { ...nightDraft("charge", "Y", "2026-02-10"), isChargeNurse: true },
          nightDraft("cna1", "Y", "2026-02-10"),
          nightDraft("free", "W", "2026-02-09"),
        ],
        understaffed: [],
      },
      ctx,
    );
    expect(
      out.assignments
        .filter((x) => x.shiftId === "Y")
        .map((x) => x.staffId)
        .sort(),
    ).toEqual(["charge", "cna1"]);
    expect(rolesOn(out.assignments, ctx, "A")).toEqual(["RN"]);
  });

  it("does not release the only Level 5 from a shift that keeps a Level 1", () => {
    const { a, y, nightDraft, dayDraft } = nightDonorSetup();
    const staff = [
      makeStaff({ id: "rn1", homeUnit: MS.homeUnit }),
      makeStaff({ id: "rn5", icuCompetencyLevel: 5, homeUnit: MS.homeUnit }),
      makeStaff({ id: "rnL1", icuCompetencyLevel: 1, homeUnit: MS.homeUnit }),
      makeStaff({ id: "free", homeUnit: MS.homeUnit }),
    ];
    const ctx = buildCtx([a, y], staff);
    const out = repairHardViolations(
      {
        assignments: [
          dayDraft("rn1", "A"),
          nightDraft("rn5", "Y", "2026-02-10"),
          nightDraft("rnL1", "Y", "2026-02-10"),
          nightDraft("free", "W", "2026-02-09"),
        ],
        understaffed: [],
      },
      ctx,
    );
    expect(
      out.assignments
        .filter((x) => x.shiftId === "Y")
        .map((x) => x.staffId)
        .sort(),
    ).toEqual(["rn5", "rnL1"]);
    expect(rolesOn(out.assignments, ctx, "A")).toEqual(["RN"]);
  });
});
