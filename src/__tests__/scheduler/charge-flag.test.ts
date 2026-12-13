/**
 * The charge flag on a nurse already on the shift (1.25.1, stress test B3):
 * `ensureChargeFlags`, the invariant every build ends with, and repair, which
 * used to bring a charge-capable nurse onto a shift without a charge nurse
 * unflagged (filling a short RN place) and then look only for another person.
 */
import { describe, it, expect } from "vitest";
import {
  chargeToFlag,
  ensureChargeFlags,
} from "@/lib/engine/scheduler/charge-flag";
import { repairHardViolations } from "@/lib/engine/scheduler/repair";
import {
  countCoverFlags,
  describeUnderstaffed,
} from "@/lib/engine/scheduler/understaffed";
import type {
  AssignmentDraft,
  SchedulerContext,
} from "@/lib/engine/scheduler/types";
import type { ShiftInfo, StaffInfo } from "@/lib/engine/rules/types";
import { canBeCharge } from "@/lib/staffing/qualifications";
import { chargeNurseRule } from "@/lib/engine/rules/charge-nurse";
import {
  defaultUnitConfig,
  makeContext,
  makeNeed,
  makeShift,
  makeStaff,
} from "../helpers/context";

function draft(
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

/** The checker's own charge rule on a list of drafts. */
function chargeBreaches(list: AssignmentDraft[], ctx: SchedulerContext) {
  return chargeNurseRule.evaluate(
    makeContext({
      assignments: list.map((a, i) => ({ id: `a${i}`, ...a })),
      staffMap: ctx.staffMap,
      shiftMap: ctx.shiftMap,
    }),
  );
}

const night = makeShift({
  id: "night",
  shiftType: "night",
  startTime: "19:00",
  endTime: "07:00",
  requiredStaffCount: 2,
  requiresChargeNurse: true,
});
const l5 = makeStaff({
  id: "l5",
  icuCompetencyLevel: 5,
  isChargeNurseQualified: true,
});
const l4 = makeStaff({
  id: "l4",
  icuCompetencyLevel: 4,
  isChargeNurseQualified: true,
});
const l3 = makeStaff({ id: "l3", icuCompetencyLevel: 3 });
const l3Qualified = makeStaff({
  id: "l3q",
  icuCompetencyLevel: 3,
  isChargeNurseQualified: true,
});
const lvn5 = makeStaff({
  id: "lvn5",
  role: "LPN",
  icuCompetencyLevel: 5,
  isChargeNurseQualified: true,
});
const cna5 = makeStaff({
  id: "cna5",
  role: "CNA",
  icuCompetencyLevel: 5,
  isChargeNurseQualified: true,
});
const l4NotQualified = makeStaff({ id: "l4nq", icuCompetencyLevel: 4 });
const agency5 = makeStaff({
  id: "ag5",
  employmentType: "agency",
  icuCompetencyLevel: 5,
  isChargeNurseQualified: true,
});

describe("ensureChargeFlags: a nurse on the shift who may be charge is flagged", () => {
  it("flags the charge-capable nurse on a shift reported without a charge nurse", () => {
    const ctx = ctxOf([night], [l3, l4]);
    const list = [draft("l3", night), draft("l4", night)];
    expect(countCoverFlags(list, ctx).chargeMissing).toBe(1);
    expect(chargeBreaches(list, ctx)).toHaveLength(1);

    const out = ensureChargeFlags(list, ctx);
    expect(out.find((a) => a.staffId === "l4")!.isChargeNurse).toBe(true);
    expect(out.find((a) => a.staffId === "l3")!.isChargeNurse).toBe(false);
    expect(countCoverFlags(out, ctx).chargeMissing).toBe(0);
    expect(chargeBreaches(out, ctx)).toEqual([]);
    expect(describeUnderstaffed(out, ctx)).toEqual([]);
    // The input is not changed, nobody moves.
    expect(list.every((a) => !a.isChargeNurse)).toBe(true);
    expect(out.map((a) => a.staffId)).toEqual(list.map((a) => a.staffId));
  });

  it("prefers a Level 5 over a Level 4, and a staff nurse over an agency nurse of the same level", () => {
    const ctx = ctxOf([night], [l4, l5, agency5]);
    const out = ensureChargeFlags(
      [draft("l4", night), draft("ag5", night), draft("l5", night)],
      ctx,
    );
    expect(out.filter((a) => a.isChargeNurse).map((a) => a.staffId)).toEqual([
      "l5",
    ]);
    const agencyOrFour = ensureChargeFlags(
      [draft("l4", night), draft("ag5", night)],
      ctx,
    );
    expect(
      agencyOrFour.filter((a) => a.isChargeNurse).map((a) => a.staffId),
    ).toEqual(["ag5"]);
  });

  it("leaves a truthful gap when nobody on the shift may be charge, and never flags a nurse who may not", () => {
    const ctx = ctxOf([night], [l3, l3Qualified, lvn5, cna5, l4NotQualified]);
    const list = [
      draft("l3", night),
      draft("l3q", night),
      draft("lvn5", night),
      draft("cna5", night),
      draft("l4nq", night),
    ];
    for (const s of ctx.staffList) expect(canBeCharge(s)).toBe(false);
    const out = ensureChargeFlags(list, ctx);
    expect(out).toBe(list);
    expect(out.some((a) => a.isChargeNurse)).toBe(false);
    expect(countCoverFlags(out, ctx).chargeMissing).toBe(1);
    expect(describeUnderstaffed(out, ctx)[0].reasons).toContain(
      "no eligible charge nurse",
    );
  });

  it("changes nothing on a shift that has a valid charge nurse or does not require one", () => {
    const day = makeShift({ id: "day", requiresChargeNurse: false });
    const ctx = ctxOf([night, day], [l4, l5]);
    const list = [
      draft("l4", night, true),
      draft("l5", night),
      draft("l5", day),
    ];
    expect(ensureChargeFlags(list, ctx)).toBe(list);
    expect(chargeToFlag(day, [draft("l5", day)], ctx)).toBeNull();
  });
});

describe("repair: a charge-capable nurse it brings onto a shift without a charge nurse is flagged", () => {
  it("flags the nurse released from the day shift onto the night that has no charge nurse (B3, ICU 2027-01-08)", () => {
    // The ICU night needs 2 RNs and a charge nurse and holds one Level 3. The
    // only nurse who could be charge and is not charge elsewhere, a Level 4,
    // works the day shift of the same date in its LVN place, beside the day's
    // Level 5 charge nurse. Neither can be added to the night directly (rest
    // after the day), and the day is not raided for charge (every ICU shift
    // that requires a charge nurse is equally critical). The short RN place is
    // then filled by release: the Level 4 moves to the night and a free LVN
    // back-fills the day's LVN place.
    const date = "2026-02-10";
    const day = makeShift({
      id: "day",
      date,
      requiredStaffCount: 2,
      need: makeNeed(1, 1, 0),
      requiresChargeNurse: true,
    });
    const nightShift = makeShift({
      id: "night",
      date,
      shiftType: "night",
      startTime: "19:00",
      endTime: "07:00",
      requiredStaffCount: 2,
      need: makeNeed(2, 0, 0),
      requiresChargeNurse: true,
    });
    const freeLvn = makeStaff({
      id: "lvn",
      role: "LPN",
      icuCompetencyLevel: 3,
    });
    const staff = [l5, l4, l3, freeLvn];
    const ctx = ctxOf([day, nightShift], staff);
    const result = repairHardViolations(
      {
        assignments: [
          draft("l5", day, true),
          draft("l4", day),
          draft("l3", nightShift),
        ],
        understaffed: [],
      },
      ctx,
    );
    const onNight = result.assignments.filter((a) => a.shiftId === "night");
    expect(onNight.map((a) => a.staffId).sort()).toEqual(["l3", "l4"]);
    expect(onNight.find((a) => a.staffId === "l4")!.isChargeNurse).toBe(true);
    expect(countCoverFlags(result.assignments, ctx).chargeMissing).toBe(0);
    expect(
      result.understaffed.filter((u) =>
        u.reasons.includes("no eligible charge nurse"),
      ),
    ).toEqual([]);
  });
});
