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
import {
  fillOpenGaps,
  type FinalFillReport,
} from "@/lib/engine/scheduler/repair";
import {
  buildTargets,
  periodHours,
  periodInfo,
} from "@/lib/engine/scheduler/contract";
import {
  choiceInputs,
  finalFillInputs,
  narrowForPlace,
  type ChoiceInputs,
} from "@/lib/engine/scheduler/choice";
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

  it("fills a short place only with a person who is free: no swap or release takes a nurse off another shift", () => {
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

// ── 1.27.1: who may give up a place to a charge nurse in the final fill ─────
//
// The week is Monday 2027-01-18 to Sunday 2027-01-24; the schedule's period
// is Thursday 2027-01-21 to Wednesday 2027-01-27 (seven days, 12-hour
// shifts), so a full-time nurse's period target is 36 hours and a 0.5 FTE
// nurse's 24 (buildTargets). The Thursday day shift needs two RNs and a
// charge nurse and already holds two RNs, neither of whom may be charge. The
// only charge nurse, Chris, worked Tuesday and Wednesday (the previous
// schedule's rows) and keeps to two days in a row herself, so only the last
// resort can bring her in: past her own limit, within the hospital's five.
// The other shifts are places to hold hours and need nobody.

const MS = "Med-Surg";
const thursday = makeShift({
  id: "thu",
  date: "2027-01-21",
  unit: MS,
  requiredStaffCount: 2,
  requiresChargeNurse: true,
  need: makeNeed(2, 0, 0),
});
const holder = (date: string) =>
  makeShift({
    id: `hold-${date}`,
    date,
    unit: MS,
    requiredStaffCount: 0,
    need: makeNeed(0, 0, 0),
  });
const friday = holder("2027-01-22");
const saturday = holder("2027-01-23");
const lastDay = holder("2027-01-27");
const PERIOD_SHIFTS = [thursday, friday, saturday, lastDay];

/** A row of the previous schedule (before the period) on a day shift of `date`. */
function before(staffId: string, date: string): AssignmentDraft {
  return {
    ...on(staffId, makeShift({ id: `prev-${date}`, date, unit: MS })),
    outside: true,
    outsideWindow: "before",
  };
}

const chris = makeStaff({
  id: "chris",
  homeUnit: MS,
  icuCompetencyLevel: 5,
  isChargeNurseQualified: true,
  preferences: { maxConsecutiveDays: 2 } as StaffInfo["preferences"],
});
const regular = (id: string, fte = 1) =>
  makeStaff({
    id,
    homeUnit: MS,
    employmentType: fte === 1 ? "full_time" : "part_time",
    fte,
  });

function msCtx(staff: StaffInfo[], prior: AssignmentDraft[] = []) {
  return {
    ...ctxOf(PERIOD_SHIFTS, [chris, ...staff]),
    scheduleUnit: MS,
    priorAssignments: [
      before("chris", "2027-01-19"),
      before("chris", "2027-01-20"),
      ...prior,
    ],
  };
}

const onThursday = (list: AssignmentDraft[]) =>
  list
    .filter((a) => a.shiftId === "thu")
    .map((a) => a.staffId)
    .sort();

function fill(list: AssignmentDraft[], ctx: SchedulerContext) {
  const report: FinalFillReport = { gaveUpPlace: 0, keptExtra: 0 };
  const result = fillOpenGaps(list, ctx, "balanced", report);
  return { result, report };
}

describe("fillOpenGaps: a charge nurse joins a full shift only by taking a place that may be given up (1.27.1)", () => {
  it("(a) only regular nurses who would drop below their period target: nobody leaves, the shift keeps one extra nurse", () => {
    const ctx = msCtx([regular("rnA"), regular("rnB")]);
    const { result, report } = fill(
      [on("rnA", thursday), on("rnB", thursday)],
      ctx,
    );
    expect(onThursday(result)).toEqual(["chris", "rnA", "rnB"]);
    expect(chargeOn(result, "thu", ctx)).toBe("chris");
    expect(report).toEqual({ gaveUpPlace: 0, keptExtra: 1 });
  });

  it("(b) an agency nurse on the shift gives up her place", () => {
    const agency = makeStaff({
      id: "agency",
      homeUnit: MS,
      employmentType: "agency",
      fte: 0,
    });
    const ctx = msCtx([regular("rnA"), agency]);
    const { result, report } = fill(
      [on("rnA", thursday), on("agency", thursday)],
      ctx,
    );
    expect(onThursday(result)).toEqual(["chris", "rnA"]);
    expect(report).toEqual({ gaveUpPlace: 1, keptExtra: 0 });
  });

  it("(c) a regular nurse above her target by at least the shift gives up her place and is still at or above it", () => {
    // rnC (0.5 FTE, target 24) holds Thursday, Friday and Saturday: 36 hours,
    // not overtime (36 in the week).
    const ctx = msCtx([regular("rnA"), regular("rnC", 0.5)]);
    const { result, report } = fill(
      [
        on("rnA", thursday),
        on("rnC", thursday),
        on("rnC", friday),
        on("rnC", saturday),
      ],
      ctx,
    );
    expect(onThursday(result)).toEqual(["chris", "rnA"]);
    expect(report).toEqual({ gaveUpPlace: 1, keptExtra: 0 });
    const period = periodInfo(ctx);
    const target = buildTargets(ctx).get("rnC")!;
    expect(target).toBe(24);
    expect(
      periodHours("rnC", buildStateFrom(result, ctx.priorAssignments), period),
    ).toBeGreaterThanOrEqual(target);
  });

  it("(d) a nurse exactly at her target stays: losing the shift would put her below it", () => {
    // rnD (0.5 FTE, target 24) holds Thursday and Friday: 24 hours.
    const ctx = msCtx([regular("rnA"), regular("rnD", 0.5)]);
    const { result, report } = fill(
      [on("rnA", thursday), on("rnD", thursday), on("rnD", friday)],
      ctx,
    );
    expect(onThursday(result)).toEqual(["chris", "rnA", "rnD"]);
    expect(report).toEqual({ gaveUpPlace: 0, keptExtra: 1 });
  });

  it("(e) a nurse for whom the shift is overtime that week gives up her place, though below her period target", () => {
    // rnE worked Monday to Wednesday in the previous schedule: Thursday makes
    // 48 hours in the week. Her period hours are 12, under her target of 36.
    const ctx = msCtx(
      [regular("rnA"), regular("rnE")],
      ["2027-01-18", "2027-01-19", "2027-01-20"].map((d) => before("rnE", d)),
    );
    const { result, report } = fill(
      [on("rnA", thursday), on("rnE", thursday)],
      ctx,
    );
    expect(onThursday(result)).toEqual(["chris", "rnA"]);
    expect(report).toEqual({ gaveUpPlace: 1, keptExtra: 0 });
  });

  // A regular nurse floated from the ICU (cross-trained for Med-Surg): this
  // schedule cannot see her contract in her own unit, so only overtime that
  // week lets her give up her place.
  const floater = makeStaff({
    id: "floater",
    homeUnit: "ICU",
    crossTrainedUnits: [MS],
    employmentType: "full_time",
    fte: 1,
  });

  it("(f) a regular nurse of another unit at 40 hours or fewer that week stays, beside a home nurse below target: the shift keeps one extra nurse", () => {
    const ctx = msCtx([regular("rnA"), floater]);
    const { result, report } = fill(
      [on("rnA", thursday), on("floater", thursday)],
      ctx,
    );
    expect(onThursday(result)).toEqual(["chris", "floater", "rnA"]);
    expect(report).toEqual({ gaveUpPlace: 0, keptExtra: 1 });
  });

  it("(g) the same nurse of another unit gives up her place when the shift is overtime for her that week", () => {
    const ctx = msCtx(
      [regular("rnA"), floater],
      ["2027-01-18", "2027-01-19", "2027-01-20"].map((d) =>
        before("floater", d),
      ),
    );
    const { result, report } = fill(
      [on("rnA", thursday), on("floater", thursday)],
      ctx,
    );
    expect(onThursday(result)).toEqual(["chris", "rnA"]);
    expect(report).toEqual({ gaveUpPlace: 1, keptExtra: 0 });
  });

  it("without a report the result is the same", () => {
    const ctx = msCtx([regular("rnA"), regular("rnB")]);
    const list = [on("rnA", thursday), on("rnB", thursday)];
    expect(onThursday(fillOpenGaps(list, ctx))).toEqual([
      "chris",
      "rnA",
      "rnB",
    ]);
  });
});

/** The shift's valid charge nurse, or null. */
function chargeOn(
  list: AssignmentDraft[],
  shiftId: string,
  ctx: SchedulerContext,
) {
  return (
    list.find(
      (a) =>
        a.shiftId === shiftId &&
        a.isChargeNurse &&
        canBeCharge(ctx.staffMap.get(a.staffId)),
    )?.staffId ?? null
  );
}

describe("fillOpenGaps: the night before leave (1.32.0)", () => {
  // One open place on the night of 01-21. Ann's leave starts on 01-22; Bea is
  // as good a choice, but busier (a day shift three days before), so without
  // the preference the least loaded nurse, Ann, is taken.
  const open = { ...night, requiredStaffCount: 1, need: makeNeed(1, 0, 0) };
  const early = {
    ...day,
    id: "early",
    date: "2027-01-18",
    requiredStaffCount: 1,
    requiresChargeNurse: false,
    need: makeNeed(1, 0, 0),
  };
  const ann = makeStaff({ id: "ann", icuCompetencyLevel: 4 });
  const bea = makeStaff({ id: "bea", icuCompetencyLevel: 4 });
  const onLeave = (staffId: string) => ({
    staffId,
    startDate: "2027-01-22",
    endDate: "2027-01-24",
    status: "approved",
  });
  const run = (
    staff: StaffInfo[],
    opts: { charge?: boolean; leaves?: string[]; policy?: "cost" } = {},
  ) => {
    const shift = { ...open, requiresChargeNurse: opts.charge ?? false };
    const ctx = {
      ...ctxOf([early, shift], staff),
      staffLeaves: (opts.leaves ?? ["ann"]).map(onLeave),
      hourlyRates: new Map(staff.map((s) => [s.id, 50])),
    };
    const out = fillOpenGaps(
      [on("bea", early)],
      ctx,
      opts.policy ?? "fairness",
    );
    return out.filter((a) => a.shiftId === "night").map((a) => a.staffId);
  };

  it("an open night goes to the nurse who is not starting leave", () => {
    expect(run([ann, bea], { leaves: [] })).toEqual(["ann"]);
    expect(run([ann, bea])).toEqual(["bea"]);
    expect(run([ann, bea], { policy: "cost" })).toEqual(["bea"]);
  });

  it("the charge place too", () => {
    const can = { isChargeNurseQualified: true };
    const staff = [
      { ...ann, ...can },
      { ...bea, ...can },
    ];
    expect(run(staff, { charge: true, leaves: [] })).toEqual(["ann"]);
    expect(run(staff, { charge: true })).toEqual(["bea"]);
  });

  it("she still takes it when she is the only one, or everyone starts leave", () => {
    const off = { ...bea, isActive: false };
    expect(run([ann, off])).toEqual(["ann"]);
    expect(run([ann, bea], { leaves: ["ann", "bea"] })).toEqual(["ann"]);
  });

  it("agency stays last: she takes it before an agency nurse does", () => {
    const agency = makeStaff({
      id: "bea",
      icuCompetencyLevel: 4,
      employmentType: "agency",
    });
    expect(run([ann, agency])).toEqual(["ann"]);
    expect(run([ann, agency], { policy: "cost" })).toEqual(["ann"]);
  });

  it("only the final fill asks: construction and repair choose as before", () => {
    const ctx = {
      ...ctxOf([open], [ann, bea]),
      staffLeaves: [onLeave("ann")],
    };
    const state = buildStateFrom([], []);
    const ids = (inputs: ChoiceInputs) =>
      narrowForPlace([ann, bea], open, state, ctx, inputs).map((s) => s.id);
    expect(ids(choiceInputs(ctx))).toEqual(["ann", "bea"]);
    expect(ids(finalFillInputs(ctx))).toEqual(["bea"]);
  });
});
