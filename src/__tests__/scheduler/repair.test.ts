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

// ── Repair uses the one order of choice ───────────────────────────────────────

describe("repairHardViolations — order of choice", () => {
  // The period is two whole Monday-to-Sunday weeks (the contract targets read
  // it from the shifts), so a full-timer's target is 6 twelve-hour shifts and a
  // 0.6 FTE part-timer's is 4, and her week allows two. 2026-02-02 is a Monday.
  const shiftOn = (
    id: string,
    date: string,
    need: ReturnType<typeof makeNeed>,
  ) =>
    makeShift({
      id,
      date,
      unit: MS.unit,
      need,
      requiredStaffCount: need.total,
    });
  const draftOn = (staffId: string, shiftId: string, date: string) => ({
    ...draft(staffId, shiftId),
    date,
    unit: MS.unit,
  });
  const none = makeNeed(0, 0, 0, 0, true);

  it("a direct fill prefers a nurse within contract over a part-timer at her weekly contract", () => {
    // Part-timer P (listed first) and full-timer F have the same load: two
    // shifts on Monday and Tuesday. Wednesday's third shift is over P's
    // contract (24 h a week), not F's. Old order: tie on load, first listed.
    const mon = shiftOn("mon", "2026-02-02", makeNeed(2, 0, 0));
    const tue = shiftOn("tue", "2026-02-03", makeNeed(2, 0, 0));
    const wed = shiftOn("wed", "2026-02-04", makeNeed(1, 0, 0));
    const end = shiftOn("end", "2026-02-15", none);
    const staff = [
      makeStaff({
        id: "P",
        homeUnit: MS.homeUnit,
        employmentType: "part_time",
        fte: 0.6,
      }),
      makeStaff({ id: "F", homeUnit: MS.homeUnit }),
    ];
    const ctx = buildCtx([mon, tue, wed, end], staff);
    const out = repairHardViolations(
      {
        assignments: [
          draftOn("P", "mon", "2026-02-02"),
          draftOn("F", "mon", "2026-02-02"),
          draftOn("P", "tue", "2026-02-03"),
          draftOn("F", "tue", "2026-02-03"),
        ],
        understaffed: [],
      },
      ctx,
    );
    const onWed = out.assignments
      .filter((a) => a.shiftId === "wed")
      .map((a) => a.staffId);
    expect(onWed).toEqual(["F"]);
  });

  it("a release back-fills with a nurse within contract over a part-timer at her weekly contract", () => {
    // A (Wed, 2 RN) has rn1; Y (Wed, 1 RN + 1 CNA) has rn2 and rn3, so only a
    // release can staff A. Two free CNAs can back-fill Y; the part-timer (listed
    // first) is at her weekly contract with the same load as the full-timer.
    const mon = shiftOn("mon", "2026-02-02", makeNeed(0, 0, 2));
    const tue = shiftOn("tue", "2026-02-03", makeNeed(0, 0, 2));
    const a = shiftOn("A", "2026-02-04", makeNeed(2, 0, 0));
    const y = shiftOn("Y", "2026-02-04", makeNeed(1, 0, 1));
    const end = shiftOn("end", "2026-02-15", none);
    const staff = [
      makeStaff({ id: "rn1", homeUnit: MS.homeUnit }),
      makeStaff({ id: "rn2", homeUnit: MS.homeUnit }),
      makeStaff({ id: "rn3", homeUnit: MS.homeUnit }),
      makeStaff({
        id: "cnaP",
        role: "CNA",
        homeUnit: MS.homeUnit,
        employmentType: "part_time",
        fte: 0.6,
      }),
      makeStaff({ id: "cnaF", role: "CNA", homeUnit: MS.homeUnit }),
    ];
    const ctx = buildCtx([mon, tue, a, y, end], staff);
    const out = repairHardViolations(
      {
        assignments: [
          draftOn("cnaP", "mon", "2026-02-02"),
          draftOn("cnaF", "mon", "2026-02-02"),
          draftOn("cnaP", "tue", "2026-02-03"),
          draftOn("cnaF", "tue", "2026-02-03"),
          draftOn("rn1", "A", "2026-02-04"),
          draftOn("rn2", "Y", "2026-02-04"),
          draftOn("rn3", "Y", "2026-02-04"),
        ],
        understaffed: [],
      },
      ctx,
    );
    expect(rolesOn(out.assignments, ctx, "A")).toEqual(["RN", "RN"]);
    const cnaOnY = out.assignments
      .filter((x) => x.shiftId === "Y")
      .map((x) => x.staffId)
      .filter((id) => id.startsWith("cna"));
    expect(cnaOnY).toEqual(["cnaF"]);
  });

  // R worked three 10 h days (Mon-Wed, 30 h): a 12 h Thursday shift takes her
  // to 42 h, overtime. The per-diem D has 0 hours this week but 36 h in the
  // rolling seven days (Fri-Sun before), so "least loaded" alone would pick R.
  function overtimeSetup(withPerDiem: boolean) {
    const longShift = (id: string, date: string) =>
      makeShift({
        id,
        date,
        unit: MS.unit,
        durationHours: 10,
        need: none,
        requiredStaffCount: 0,
      });
    const worked = (staffId: string, shiftId: string, date: string) => ({
      ...draftOn(staffId, shiftId, date),
      durationHours: 10,
    });
    const shifts = [
      longShift("r1", "2026-02-09"),
      longShift("r2", "2026-02-10"),
      longShift("r3", "2026-02-11"),
      longShift("d1", "2026-02-06"),
      longShift("d2", "2026-02-07"),
      longShift("d3", "2026-02-08"),
      shiftOn("thu", "2026-02-12", makeNeed(1, 0, 0)),
      shiftOn("end", "2026-02-22", none),
      shiftOn("start", "2026-02-02", none),
    ];
    const staff = [
      makeStaff({ id: "R", homeUnit: MS.homeUnit }),
      ...(withPerDiem
        ? [
            makeStaff({
              id: "D",
              homeUnit: MS.homeUnit,
              employmentType: "per_diem",
            }),
          ]
        : []),
    ];
    const ctx = buildCtx(
      shifts,
      staff,
      withPerDiem
        ? [
            {
              staffId: "D",
              availableDates: [
                "2026-02-06",
                "2026-02-07",
                "2026-02-08",
                "2026-02-12",
              ],
            },
          ]
        : [],
    );
    const assignments = [
      worked("R", "r1", "2026-02-09"),
      worked("R", "r2", "2026-02-10"),
      worked("R", "r3", "2026-02-11"),
      ...(withPerDiem
        ? [
            worked("D", "d1", "2026-02-06"),
            worked("D", "d2", "2026-02-07"),
            worked("D", "d3", "2026-02-08"),
          ]
        : []),
    ];
    return { ctx, assignments };
  }

  it("a direct fill takes a nurse who stays within 40 hours over one who would be in overtime", () => {
    const { ctx, assignments } = overtimeSetup(true);
    const out = repairHardViolations({ assignments, understaffed: [] }, ctx);
    const onThu = out.assignments
      .filter((a) => a.shiftId === "thu")
      .map((a) => a.staffId);
    expect(onThu).toEqual(["D"]);
    expect(
      out.assignments.some((a) => a.shiftId === "thu" && a.isOvertime),
    ).toBe(false);
  });

  it("a direct fill still uses the nurse in overtime when nobody else can work (coverage wins)", () => {
    const { ctx, assignments } = overtimeSetup(false);
    const out = repairHardViolations({ assignments, understaffed: [] }, ctx);
    const onThu = out.assignments.filter((a) => a.shiftId === "thu");
    expect(onThu.map((a) => a.staffId)).toEqual(["R"]);
    expect(onThu[0].isOvertime).toBe(true);
  });

  // The cost order (1.20.0), as in construction: staff with no overtime, staff
  // working one extra shift (up to 48 h), agency, then the rest; a higher
  // license working an extra shift comes after exact-role agency. RN works
  // Monday to Wednesday when `rnBusy` (36 h), so Thursday is her extra shift.
  function costSetup(rnBusy: boolean, place: "rn" | "cna") {
    const need = place === "rn" ? makeNeed(1, 0, 0) : makeNeed(0, 0, 1);
    const shifts = [
      shiftOn("mon", "2026-02-02", none),
      shiftOn("tue", "2026-02-03", none),
      shiftOn("wed", "2026-02-04", none),
      shiftOn("thu", "2026-02-05", need),
      shiftOn("end", "2026-02-15", none),
    ];
    const staff = [
      makeStaff({
        id: "AG",
        role: place === "rn" ? "RN" : "CNA",
        employmentType: "agency",
        fte: 0,
        homeUnit: null,
      }),
      makeStaff({ id: "RN", homeUnit: MS.homeUnit, fte: 0.9 }),
    ];
    const assignments = rnBusy
      ? [
          draftOn("RN", "mon", "2026-02-02"),
          draftOn("RN", "tue", "2026-02-03"),
          draftOn("RN", "wed", "2026-02-04"),
        ]
      : [];
    return { ctx: buildCtx(shifts, staff), assignments };
  }
  const onThursday = (out: { assignments: AssignmentDraft[] }) =>
    out.assignments.filter((a) => a.shiftId === "thu").map((a) => a.staffId);

  it("a direct fill gives an RN place to a staff RN working one extra shift before an agency RN", () => {
    const { ctx, assignments } = costSetup(true, "rn");
    const out = repairHardViolations({ assignments, understaffed: [] }, ctx);
    expect(onThursday(out)).toEqual(["RN"]);
  });

  it("fairness: a direct fill gives an RN place to the agency RN before a staff RN working an extra shift", () => {
    const { ctx, assignments } = costSetup(true, "rn");
    const out = repairHardViolations(
      { assignments, understaffed: [] },
      ctx,
      "fairness",
    );
    expect(onThursday(out)).toEqual(["AG"]);
  });

  it("a direct fill gives a CNA place to a staff RN with no overtime before an agency CNA", () => {
    const { ctx, assignments } = costSetup(false, "cna");
    const out = repairHardViolations({ assignments, understaffed: [] }, ctx);
    expect(onThursday(out)).toEqual(["RN"]);
  });

  it("a direct fill gives a CNA place to an agency CNA before a staff RN who would work an extra shift", () => {
    const { ctx, assignments } = costSetup(true, "cna");
    const out = repairHardViolations({ assignments, understaffed: [] }, ctx);
    expect(onThursday(out)).toEqual(["AG"]);
  });
});

describe("repairHardViolations — charge and supervisor picks follow the order of choice", () => {
  const prefersNight = {
    preferredShift: "night",
    maxHoursPerWeek: 40,
    maxConsecutiveDays: 5,
    preferredDaysOff: [],
    avoidWeekends: false,
  };

  it("a missing charge nurse is filled by the Level 5 before the Level 4 who is listed first", () => {
    // The shift has its RN place filled but no charge nurse. Both candidates
    // are free; the old pick (least loaded, first listed on a tie) took the
    // Level 4, the charge order of choice takes Level 5 before Level 4.
    const day = makeShift({
      id: "day",
      date: "2026-02-10",
      unit: MS.unit,
      requiresChargeNurse: true,
      need: makeNeed(1, 0, 0),
      requiredStaffCount: 1,
    });
    const staff = [
      makeStaff({ id: "other", homeUnit: MS.homeUnit }),
      makeStaff({
        id: "L4",
        homeUnit: MS.homeUnit,
        icuCompetencyLevel: 4,
        isChargeNurseQualified: true,
      }),
      makeStaff({
        id: "L5",
        homeUnit: MS.homeUnit,
        icuCompetencyLevel: 5,
        isChargeNurseQualified: true,
      }),
    ];
    const ctx = buildCtx([day], staff);
    const out = repairHardViolations(
      {
        assignments: [{ ...draft("other", "day"), unit: MS.unit }],
        understaffed: [],
      },
      ctx,
    );
    expect(
      out.assignments.filter((a) => a.isChargeNurse).map((a) => a.staffId),
    ).toEqual(["L5"]);
  });

  it("a missing ICU supervisor is the Level 4 whose shift preference fits, not the one listed first", () => {
    const day = makeShift({
      id: "day",
      date: "2026-02-10",
      unit: "ICU",
      need: makeNeed(2, 0, 0),
      requiredStaffCount: 2,
    });
    const staff = [
      makeStaff({ id: "l2", icuCompetencyLevel: 2 }),
      makeStaff({
        id: "night4",
        icuCompetencyLevel: 4,
        preferences: prefersNight,
      }),
      makeStaff({ id: "any4", icuCompetencyLevel: 4 }),
    ];
    const ctx = { ...buildCtx([day], staff), scheduleUnit: "ICU" };
    const out = repairHardViolations(
      { assignments: [draft("l2", "day")], understaffed: [] },
      ctx,
    );
    const added = out.assignments
      .filter((a) => a.staffId !== "l2")
      .map((a) => a.staffId);
    expect(added).toEqual(["any4"]);
  });
});
