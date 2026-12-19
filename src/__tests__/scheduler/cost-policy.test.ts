/**
 * The Cost policy (Task 3 of the variant-policies plan; the final review's
 * fix I2): among staff with no overtime the order keeps Balanced's shape (the
 * exact role, then a nurse within her contract, then the cheapest shift); when
 * everyone is overtime or agency, the candidate whose shift costs the fewest
 * dollars is picked. Without rates (or when no candidate has one) Cost behaves
 * as Balanced.
 */
// No database queries here, but imported modules open @/db: an empty scratch file.
import "../helpers/empty-scratch-db";
import { describe, it, expect, vi } from "vitest";
import {
  cheapestByDollars,
  choiceInputs,
  preferByCost,
  preferForPlace,
} from "@/lib/engine/scheduler/choice";
import {
  overtimeReductionSweep,
  recomputeOvertimeFlags,
} from "@/lib/engine/scheduler/local-search";
import { SchedulerState } from "@/lib/engine/scheduler/state";
import {
  BALANCED,
  COST_OPTIMIZED,
} from "@/lib/engine/scheduler/weight-profiles";
import type {
  AssignmentDraft,
  SchedulerContext,
} from "@/lib/engine/scheduler/types";
import type { ShiftInfo, StaffInfo } from "@/lib/engine/rules/types";
import { overRank } from "@/lib/staffing/places";
import { addDays } from "@/lib/date/week";
import { defaultUnitConfig, makeShift, makeStaff } from "../helpers/context";

vi.mock("@/lib/engine/rule-engine", () => ({ buildContext: vi.fn() }));
vi.mock("@/lib/engine/scheduler/greedy", async () => {
  const actual = await vi.importActual<
    typeof import("@/lib/engine/scheduler/greedy")
  >("@/lib/engine/scheduler/greedy");
  return { ...actual, greedyConstruct: vi.fn(actual.greedyConstruct) };
});

// 2026-02-02 is a Monday; two whole weeks, one 12-hour day shift a day. A
// full-timer's period target is 6 shifts, a 0.6 FTE part-timer's is 4.
const MONDAY = "2026-02-02";
const THURSDAY = addDays(MONDAY, 3);
const SATURDAY = addDays(MONDAY, 5);

const RATES = new Map<string, number | null>([
  ["junior", 37.5],
  ["juniorAtContract", 37.5],
  ["juniorAt36", 37.5],
  ["senior", 45],
  ["seniorAt48", 45],
  ["perDiem", 42],
  ["agency", 85],
  ["exemptJunior", 37.5],
]);

function buildCtx(
  staff: StaffInfo[],
  hourlyRates?: Map<string, number | null>,
): SchedulerContext {
  const shifts: ShiftInfo[] = [];
  for (let i = 0; i < 14; i++) {
    shifts.push(makeShift({ id: `p-${i}`, date: addDays(MONDAY, i) }));
  }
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
    ...(hourlyRates ? { hourlyRates } : {}),
  };
}

function draft(staffId: string, date: string): AssignmentDraft {
  return {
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
  };
}

// Each draft sits on the context's own shift for that day (`p-<offset>`).
const worked = (id: string, ...offsets: number[]) =>
  offsets.map((o) => ({
    ...draft(id, addDays(MONDAY, o)),
    shiftId: `p-${o}`,
  }));

function stateWith(...drafts: AssignmentDraft[]): SchedulerState {
  const state = new SchedulerState();
  for (const d of drafts) state.addAssignment(d);
  return state;
}

const ids = (list: StaffInfo[]) => list.map((s) => s.id);

describe("cheapestByDollars and the Cost order", () => {
  const thursdayShift = makeShift({ id: "target", date: THURSDAY });
  const saturdayShift = makeShift({ id: "sat", date: SATURDAY });

  // senior: no hours, full-time, within contract. junior: a 0.6 FTE part-timer
  // already at her contract (24 h). juniorAtContract is the same, as the brief
  // names her. juniorAt36: 36 h; seniorAt48: 48 h; perDiem and agency: none.
  const senior = makeStaff({ id: "senior", fte: 1 });
  const junior = makeStaff({
    id: "junior",
    employmentType: "part_time",
    fte: 0.6,
  });
  const juniorAtContract = makeStaff({
    id: "juniorAtContract",
    employmentType: "part_time",
    fte: 0.6,
  });
  const juniorAt36 = makeStaff({ id: "juniorAt36", fte: 1 });
  const seniorAt48 = makeStaff({ id: "seniorAt48", fte: 1 });
  const perDiem = makeStaff({
    id: "perDiem",
    employmentType: "per_diem",
    fte: 0,
  });
  const agency = makeStaff({ id: "agency", employmentType: "agency", fte: 0 });
  const unrated = makeStaff({
    id: "unrated",
    employmentType: "part_time",
    fte: 0.6,
  });
  const exemptJunior = makeStaff({
    id: "exemptJunior",
    weekendExempt: true,
    fte: 1,
  });
  const staff = [
    senior,
    junior,
    juniorAtContract,
    juniorAt36,
    seniorAt48,
    perDiem,
    agency,
    unrated,
    exemptJunior,
  ];
  const st = () =>
    stateWith(
      ...worked("junior", 0, 1),
      ...worked("juniorAtContract", 0, 1),
      ...worked("unrated", 0, 1),
      ...worked("juniorAt36", 0, 1, 2),
      ...worked("seniorAt48", 0, 1, 2, 4),
    );
  const pick = (
    list: StaffInfo[],
    shift: ShiftInfo,
    state: SchedulerState,
    rates: Map<string, number | null> = RATES,
  ) => {
    const context = buildCtx(staff, rates);
    return preferByCost(list, shift, state, "cost", {
      context,
      inputs: choiceInputs(context),
    });
  };

  it("a nurse within contract comes first, whatever her rate", () => {
    // senior is within contract; junior is a part-timer already at her contract.
    expect(ids(pick([junior, senior], thursdayShift, st()))).toEqual([
      "senior",
    ]);
  });

  it("beyond contracts, the cheapest shift wins: straight time, then per-diem, then overtime, then agency", () => {
    // nobody within contract. juniorAtContract: 24 h this week (straight time, $450).
    expect(
      ids(pick([agency, perDiem, juniorAtContract], thursdayShift, st())),
    ).toEqual(["juniorAtContract"]);
    // juniorAt36: 36 h this week: 4 h straight + 8 h at 1.5 = $600; perDiem $504.
    expect(
      ids(pick([agency, juniorAt36, perDiem], thursdayShift, st())),
    ).toEqual(["perDiem"]);
    // seniorAt48: 12 h at 1.5 x $45 = $810; agency $1,020.
    expect(ids(pick([agency, seniorAt48], thursdayShift, st()))).toEqual([
      "seniorAt48",
    ]);
  });

  it("when any candidate has no rate the choice uses the Balanced order; so does a choice where nobody has one", () => {
    // unrated and perDiem are both staff with no overtime: Balanced keeps both.
    expect(ids(pick([unrated, perDiem], thursdayShift, st()))).toEqual([
      "unrated",
      "perDiem",
    ]);
    // An unrated staff nurse with no overtime beats a rated agency nurse (an
    // unknown rate is not the dearest).
    expect(ids(pick([agency, unrated], thursdayShift, st()))).toEqual([
      "unrated",
    ]);
    // No rate for anyone: Balanced order. juniorAt36 is one extra shift
    // (tier 1), agency with no overtime tier 2.
    expect(
      ids(pick([agency, juniorAt36], thursdayShift, st(), new Map())),
    ).toEqual(["juniorAt36"]);
    // The same when the map has entries for nobody in the choice.
    expect(
      ids(
        pick(
          [agency, juniorAt36],
          thursdayShift,
          st(),
          new Map([["senior", 45]]),
        ),
      ),
    ).toEqual(["juniorAt36"]);
  });

  it("without hourlyRates on the context, or without the cost argument, Cost is Balanced", () => {
    const context = buildCtx(staff);
    const inputs = choiceInputs(context);
    expect(
      ids(
        preferByCost([agency, juniorAt36], thursdayShift, st(), "cost", {
          context,
          inputs,
        }),
      ),
    ).toEqual(["juniorAt36"]);
    expect(
      ids(preferByCost([agency, juniorAt36], thursdayShift, st(), "cost")),
    ).toEqual(["juniorAt36"]);
  });

  it("a weekend-exempt nurse on a weekend stays last", () => {
    expect(ids(pick([exemptJunior, agency], saturdayShift, st()))).toEqual([
      "agency",
    ]);
  });

  it("preferForPlace: dollars decide a higher license against agency, and the exact role breaks a tie", () => {
    const cna = makeStaff({
      id: "cnaAgency",
      role: "CNA",
      employmentType: "agency",
      fte: 0,
    });
    const rn = makeStaff({ id: "rnAt36", fte: 1 });
    const rates = new Map<string, number | null>([
      ["cnaAgency", 40],
      ["rnAt36", 30],
    ]);
    const context = buildCtx([cna, rn], rates);
    const rankOf = (s: StaffInfo) => (s.role === "RN" ? 1 : 0);
    const state = stateWith(...worked("rnAt36", 0, 1, 2));
    // The RN on overtime costs 12 h x 30 + 8 h x 15 = $480; the agency CNA $480:
    // a tie, so the exact role (the CNA) comes first.
    expect(
      ids(
        preferForPlace([rn, cna], thursdayShift, state, rankOf, "cost", {
          context,
          inputs: choiceInputs(context),
        }),
      ),
    ).toEqual(["cnaAgency"]);
    // Cheaper RN: the dollars decide, the 2.5 exception does not apply.
    rates.set("rnAt36", 25);
    expect(
      ids(
        preferForPlace([rn, cna], thursdayShift, state, rankOf, "cost", {
          context,
          inputs: choiceInputs(context),
        }),
      ),
    ).toEqual(["rnAt36"]);
  });

  describe("preferForPlace: among nurses with no overtime Cost keeps Balanced's shape", () => {
    // A CNA place on Thursday. rnWithin: an RN with no hours, within contract
    // ($42). cnaBeyond: a 0.6 FTE CNA who has her two-week target (4 shifts)
    // but only 24 h this week ($17, $204 at straight time). cnaPerDiem: $20,
    // $240. Nobody would pass 40 hours.
    const rnWithin = makeStaff({ id: "rnWithin", role: "RN", fte: 1 });
    const cnaBeyond = makeStaff({
      id: "cnaBeyond",
      role: "CNA",
      employmentType: "part_time",
      fte: 0.6,
    });
    const cnaWithin = makeStaff({
      id: "cnaWithin",
      role: "CNA",
      employmentType: "part_time",
      fte: 0.6,
    });
    const cnaPerDiem = makeStaff({
      id: "cnaPerDiem",
      role: "CNA",
      employmentType: "per_diem",
      fte: 0,
    });
    const rates = new Map<string, number | null>([
      ["rnWithin", 42],
      ["cnaBeyond", 17],
      ["cnaWithin", 25],
      ["cnaPerDiem", 20],
    ]);
    const rankOf = (s: StaffInfo) => overRank(s.role, "cna");
    const state = () => stateWith(...worked("cnaBeyond", 0, 1, 7, 8));
    const place = (list: StaffInfo[], policy: "balanced" | "cost") => {
      const context = buildCtx(
        [rnWithin, cnaBeyond, cnaWithin, cnaPerDiem],
        rates,
      );
      return ids(
        preferForPlace(list, thursdayShift, state(), rankOf, policy, {
          context,
          inputs: choiceInputs(context),
        }),
      );
    };

    it("Balanced and Cost both keep the CNAs, not the RN within contract", () => {
      expect(
        place([rnWithin, cnaBeyond, cnaPerDiem], "balanced").sort(),
      ).toEqual(["cnaBeyond", "cnaPerDiem"]);
      // Both CNAs are beyond contract: Cost takes the cheaper one.
      expect(place([rnWithin, cnaBeyond, cnaPerDiem], "cost")).toEqual([
        "cnaBeyond",
      ]);
    });

    it("between two CNAs Cost takes the one within contract first, even when she costs more", () => {
      // cnaWithin: no hours, within contract, $300; cnaPerDiem $240.
      expect(place([rnWithin, cnaPerDiem, cnaWithin], "cost")).toEqual([
        "cnaWithin",
      ]);
    });
  });

  it("preferForPlace under Balanced keeps the extra-shift exception, keyed on the candidate", () => {
    const rn = makeStaff({ id: "rnAt36", fte: 1 });
    const cna = makeStaff({
      id: "cnaAgency",
      role: "CNA",
      employmentType: "agency",
      fte: 0,
    });
    const rankOf = (s: StaffInfo) => (s.role === "RN" ? 1 : 0);
    const state = stateWith(...worked("rnAt36", 0, 1, 2));
    expect(
      ids(preferForPlace([rn, cna], thursdayShift, state, rankOf, "balanced")),
    ).toEqual(["cnaAgency"]);
    // "cost" without rates is Balanced, the exception included.
    expect(
      ids(preferForPlace([rn, cna], thursdayShift, state, rankOf, "cost")),
    ).toEqual(["cnaAgency"]);
  });

  describe("cheapestByDollars", () => {
    it("keeps both nurses of a tie", () => {
      const a = makeStaff({ id: "a" });
      const b = makeStaff({ id: "b" });
      const c = makeStaff({ id: "c" });
      const rates = new Map<string, number | null>([
        ["a", 40],
        ["b", 40],
        ["c", 50],
      ]);
      expect(
        ids(cheapestByDollars([a, b, c], thursdayShift, st(), rates)),
      ).toEqual(["a", "b"]);
    });

    it("returns the list unchanged when any candidate has no rate, or none has", () => {
      const a = makeStaff({ id: "a" });
      const b = makeStaff({ id: "b" });
      const rates = new Map<string, number | null>([
        ["a", null],
        ["b", 40],
      ]);
      expect(
        ids(cheapestByDollars([a, b], thursdayShift, st(), rates)),
      ).toEqual(["a", "b"]);
      expect(
        ids(cheapestByDollars([a, b], thursdayShift, st(), new Map())),
      ).toEqual(["a", "b"]);
    });

    it("every cost it compares is a finite number, whatever the rates hold", () => {
      const a = makeStaff({ id: "a" });
      const b = makeStaff({ id: "b" });
      const c = makeStaff({ id: "c" });
      const rates = new Map<string, number | null>([
        ["a", Number.NaN],
        ["b", 0],
        ["c", 12.34],
      ]);
      // a's rate is not finite: no rate, so the list is unchanged (no NaN).
      expect(
        ids(cheapestByDollars([a, b, c], thursdayShift, st(), rates)),
      ).toEqual(["a", "b", "c"]);
      const finite = new Map<string, number | null>([
        ["b", 0],
        ["c", 12.34],
      ]);
      expect(
        ids(cheapestByDollars([b, c], thursdayShift, st(), finite)),
      ).toEqual(["b"]);
    });
  });
});

describe("overtimeReductionSweep under Cost with rates", () => {
  // r works Monday to Thursday of week 1 (48 h, Thursday is overtime, $810 at
  // $45). The per-diem nurse offered Thursday: $504 at $42, 12 h of straight
  // time. The agency nurse is free too, at $1,020; dollars decide.
  // Level 4 so any of them can supervise the ICU shift.
  const staff = [
    makeStaff({ id: "r", fte: 1, icuCompetencyLevel: 4 }),
    makeStaff({
      id: "perDiem",
      employmentType: "per_diem",
      fte: 0,
      icuCompetencyLevel: 4,
    }),
    makeStaff({
      id: "agency",
      employmentType: "agency",
      fte: 0,
      icuCompetencyLevel: 4,
    }),
  ];
  const start = () => {
    const list = worked("r", 0, 1, 2, 3);
    recomputeOvertimeFlags(list, []);
    return list;
  };
  const withPrn = (ctx: SchedulerContext) => {
    ctx.prnAvailability = [{ staffId: "perDiem", availableDates: [THURSDAY] }];
    return ctx;
  };

  it("hands the overtime shift to the cheaper nurse", () => {
    const ctx = withPrn(
      buildCtx(
        staff,
        new Map([
          ["r", 45],
          ["perDiem", 42],
          ["agency", 85],
        ]),
      ),
    );
    const out = overtimeReductionSweep(start(), ctx, COST_OPTIMIZED);
    expect(
      out.filter((a) => a.date === THURSDAY).map((a) => a.staffId),
    ).toEqual(["perDiem"]);
  });

  it("does not hand it to a nurse who would cost more than the overtime shift", () => {
    const ctx = withPrn(
      buildCtx(
        staff,
        new Map([
          ["r", 45],
          ["perDiem", 70], // $840 > $810
          ["agency", 85],
        ]),
      ),
    );
    const out = overtimeReductionSweep(start(), ctx, COST_OPTIMIZED);
    expect(
      out.filter((a) => a.date === THURSDAY).map((a) => a.staffId),
    ).toEqual(["r"]);
  });

  it("a candidate with no rate makes the choice use the tier comparison (the per-diem nurse is a lower tier)", () => {
    const ctx = withPrn(
      buildCtx(
        staff,
        new Map<string, number | null>([
          ["r", 45],
          ["perDiem", null],
        ]),
      ),
    );
    const out = overtimeReductionSweep(start(), ctx, COST_OPTIMIZED);
    expect(
      out.filter((a) => a.date === THURSDAY).map((a) => a.staffId),
    ).toEqual(["perDiem"]);
  });

  it("a nurse within contract is tried before a cheaper per-diem nurse", () => {
    // ft ($45, $540) is within contract; perDiem ($42, $504) is cheaper. Both
    // are free, both are under the replaced shift's $810: ft must get it.
    const withFt = [
      ...staff,
      makeStaff({ id: "ft", fte: 1, icuCompetencyLevel: 4 }),
    ];
    const ctx = withPrn(
      buildCtx(
        withFt,
        new Map([
          ["r", 45],
          ["ft", 45],
          ["perDiem", 42],
          ["agency", 85],
        ]),
      ),
    );
    const out = overtimeReductionSweep(start(), ctx, COST_OPTIMIZED);
    expect(
      out.filter((a) => a.date === THURSDAY).map((a) => a.staffId),
    ).toEqual(["ft"]);
  });

  it("a nurse within contract qualifies even when her shift costs more than the overtime shift", () => {
    // r at $30: Thursday costs $480 (4 h straight, 8 h at time and a half).
    // ft at $45 is within contract: $540, dearer, but she has the hours.
    const withFt = [
      ...staff,
      makeStaff({ id: "ft", fte: 1, icuCompetencyLevel: 4 }),
    ];
    const ctx = buildCtx(
      withFt,
      new Map([
        ["r", 30],
        ["ft", 45],
        ["perDiem", 42],
        ["agency", 85],
      ]),
    );
    const out = overtimeReductionSweep(start(), ctx, COST_OPTIMIZED);
    expect(
      out.filter((a) => a.date === THURSDAY).map((a) => a.staffId),
    ).toEqual(["ft"]);
  });

  it("a weekend-exempt nurse within contract comes after a non-exempt nurse on a weekend shift", () => {
    // r works Thursday to Sunday of week 1 (Sunday is overtime, $810). The
    // exempt nurse ($37.5, within contract) and the per-diem nurse ($42,
    // offered Sunday) are both cheaper; the exempt nurse is the last resort.
    const SUNDAY = addDays(MONDAY, 6);
    const withExempt = [
      ...staff,
      makeStaff({
        id: "exempt",
        fte: 1,
        icuCompetencyLevel: 4,
        weekendExempt: true,
      }),
    ];
    const ctx = buildCtx(
      withExempt,
      new Map([
        ["r", 45],
        ["exempt", 37.5],
        ["perDiem", 42],
        ["agency", 85],
      ]),
    );
    ctx.prnAvailability = [{ staffId: "perDiem", availableDates: [SUNDAY] }];
    const list = worked("r", 3, 4, 5, 6);
    recomputeOvertimeFlags(list, []);
    const out = overtimeReductionSweep(list, ctx, COST_OPTIMIZED);
    expect(out.filter((a) => a.date === SUNDAY).map((a) => a.staffId)).toEqual([
      "perDiem",
    ]);
  });

  it("without rates keeps the tier comparison (the per-diem nurse is a lower tier)", () => {
    const ctx = withPrn(buildCtx(staff));
    const out = overtimeReductionSweep(start(), ctx, COST_OPTIMIZED);
    expect(
      out.filter((a) => a.date === THURSDAY).map((a) => a.staffId),
    ).toEqual(["perDiem"]);
    const balanced = overtimeReductionSweep(
      start(),
      withPrn(
        buildCtx(
          staff,
          new Map([
            ["r", 45],
            ["perDiem", 70],
          ]),
        ),
      ),
      BALANCED,
    );
    // Balanced never reads the rates.
    expect(
      balanced.filter((a) => a.date === THURSDAY).map((a) => a.staffId),
    ).toEqual(["perDiem"]);
  });
});

describe("generateSchedule gives construction the run's policy and rates", () => {
  it("passes weights.costPolicy (not greedyWeights') to greedyConstruct, and opts.hourlyRates reach the context", async () => {
    const { buildContext } = await import("@/lib/engine/rule-engine");
    const { generateSchedule } = await import("@/lib/engine/scheduler");
    const greedy = await import("@/lib/engine/scheduler/greedy");

    const nurses = [
      makeStaff({ id: "a", fte: 0.9, homeUnit: "ICU" }),
      makeStaff({ id: "b", fte: 0.9, homeUnit: "ICU" }),
    ];
    const base = buildCtx(nurses);
    vi.mocked(buildContext).mockReturnValue({
      staffMap: base.staffMap,
      shiftMap: base.shiftMap,
      prnAvailability: [],
      staffLeaves: [],
      unitConfig: base.unitConfig,
      scheduleUnit: "ICU",
      publicHolidays: [],
      historicalWeekendCounts: new Map(),
      priorAssignments: [],
    } as unknown as ReturnType<typeof buildContext>);

    const rates = new Map<string, number | null>([
      ["a", 40],
      ["b", 41],
    ]);
    generateSchedule("sched-1", COST_OPTIMIZED, 20, BALANCED, 1, {
      hourlyRates: rates,
    });
    const call = vi.mocked(greedy.greedyConstruct).mock.calls.at(-1)!;
    expect(call[2]).toBe("cost");
    expect(call[0].hourlyRates).toBe(rates);

    generateSchedule("sched-1", COST_OPTIMIZED, 20, BALANCED, 1);
    const noRates = vi.mocked(greedy.greedyConstruct).mock.calls.at(-1)!;
    expect(noRates[2]).toBe("cost");
    expect(noRates[0].hourlyRates).toBeUndefined();
  });
});
