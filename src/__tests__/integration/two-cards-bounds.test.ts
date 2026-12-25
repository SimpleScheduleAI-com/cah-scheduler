/**
 * The two cards' bounds as gate tests, on generated runs (design 5.9): the
 * default sample (Med-Surg, then the ICU for the same dates) and the
 * short-staffed sample (Med-Surg), and (1.25.1) the default sample with the
 * stress test's ordinary leave over four weeks (Med-Surg; `LEAVE`), base
 * seeds 1 and 2, through the real import route and the real generation job.
 * For every schedule generated:
 *  - exactly two scenario rows, Fairness Optimized and Cost Optimized;
 *  - the Fairness row's snapshot is the schedule's assignments, and it is the
 *    selected row;
 *  - its figures are first in the fairness order among the pool members the
 *    audit entry lists;
 *  - where shifts went from nurses past contract to per-diem nurses (1.41.0),
 *    its figures are those measured after that (`asShown`), no worse than the
 *    build's own;
 *  - an offered Cost row is strictly behind it on the order and at least $50
 *    cheaper; it may be level only when it is the very build picked, before
 *    those shifts moved (1.41.0); one that is not offered holds its pairs and a Cost reason;
 *  - the pool is the builds with the fewest coverage gaps in total (1.25.1:
 *    places short plus shifts without a charge nurse plus shifts without a
 *    supervisor; `coverageGaps`), neither row has more gaps than any of the
 *    five builds, and an offered Cost row is not worse than the Fairness row
 *    on any of the three;
 *  - neither row breaks a hard rule (evaluateSchedule, the Cost row applied
 *    through the real route);
 *  - (1.28.0, option B) an offered Cost row either cuts no nurse who is below
 *    her period target (fewer hours than in the Fairness row while below it:
 *    `cutBelowContract`) and records no cuts, or records exactly the cuts
 *    recomputed from the two stored rows (`contractCuts`: ids and hours); a
 *    cutting row is offered only when no pool build that cuts nobody and
 *    covers no less was at least $50 cheaper; a Cost row that is not offered
 *    records none.
 * The leave sample is the stress test's S1 reduced: before 1.25.1 its Cost
 * card was offered ($183 and $168 cheaper on seeds 1 and 2) with a nurse below
 * contract who is at it in Fairness Optimized; from 1.25.1 to 1.27.1 it was
 * not offered on seed 1, for `cost_below_contract`; since 1.28.0 it is
 * offered there with that nurse named. On seed 2 (since 1.26.0) the Fairness
 * pick books an agency shift to keep a nurse within the weekend limit, and the
 * cheaper baseline, which cuts nobody, is offered.
 *
 * Every schedule is generated once, by the first test that asks (each in its
 * own copy of the scratch database), and what the bounds need is read from it
 * then: the scratch database does not outlive a test.
 */
import { describe, it, expect, vi } from "vitest";
import * as fs from "fs";
import { buildSampleWorkbook } from "@/lib/demo/sample-hospital";
import {
  compareFairness,
  type FairnessFigures,
} from "@/lib/scenarios/fairness-order";
import {
  contractCuts,
  costRefusal,
  cutBelowContract,
  type CostGuardMeasure,
} from "@/lib/scenarios/variants";
import {
  SCHEDULE_END,
  SCHEDULE_START,
  TODAY,
  generateForUnit,
  importWorkbook,
  useScratchDatabase,
  type Generated,
} from "./sample-harness";
import { ICU_MIX, MED_SURG_MIX, unitBounds, type Placed } from "./fair-bounds";

vi.setConfig({ testTimeout: 600_000 });

useScratchDatabase();

const SEEDS = [1, 2] as const;
/** The stress test's ordinary leave (S1), from the period's first day: who, first day, days. */
const LEAVE = [
  { who: "Marcus Reyes", from: 0, days: 14 },
  { who: "Brian Sanders", from: 7, days: 7 },
  { who: "Yolanda Long", from: 7, days: 14 },
  { who: "Felicia Ward", from: 7, days: 7 },
] as const;

const SAMPLES: {
  name: string;
  shortStaffed: boolean;
  units: string[];
  leave?: boolean;
  /** Weeks of the period from SCHEDULE_START; 6 (SCHEDULE_END) when not given. */
  weeks?: number;
}[] = [
  { name: "default", shortStaffed: false, units: ["Med-Surg", "ICU"] },
  { name: "short-staffed", shortStaffed: true, units: ["Med-Surg"] },
  {
    name: "leave",
    shortStaffed: false,
    units: ["Med-Surg"],
    leave: true,
    weeks: 4,
  },
];

const addDaysIso = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000)
    .toISOString()
    .slice(0, 10);

/** Approved leave for `LEAVE`, written straight to the scratch database. */
async function addLeave(start: string) {
  const { db } = await import("@/db");
  const s = await import("@/db/schema");
  const staff = db.select().from(s.staff).all();
  for (const l of LEAVE) {
    const who = staff.find((p) => `${p.firstName} ${p.lastName}` === l.who);
    expect(who, l.who).toBeDefined();
    db.insert(s.staffLeave)
      .values({
        staffId: who!.id,
        leaveType: "vacation",
        startDate: addDaysIso(start, l.from),
        endDate: addDaysIso(start, l.from + l.days - 1),
        status: "approved",
        approvedAt: new Date().toISOString(),
        reason: "two-cards-bounds leave sample",
      })
      .run();
  }
}

interface Row {
  id: string;
  name: string;
  status: string | null;
  description: string | null;
  offered: boolean | null;
  notOfferedReason: string | null;
  fairnessFigures: FairnessFigures | null;
  pairs: string[];
}

interface Summary {
  inPool: boolean;
  dollars: number | null;
  figures: FairnessFigures;
  placesFilled: number;
  chargeCovered: number;
  supervisorCovered: number;
  placesShort: number;
  chargeMissing: number;
  supervisorMissing: number;
}

interface Cover extends CostGuardMeasure {
  placesFilled: number;
  chargeCovered: number;
  supervisorCovered: number;
}

/** What the bounds read of one generated schedule. */
interface Observed {
  label: string;
  rows: Row[];
  writtenPairs: string[];
  fair: {
    storedCandidate: string;
    candidates: Record<string, Summary>;
    /** The schedule shown, when shifts went to per-diem nurses after the pick (1.41.0). */
    asShown: Summary | null;
    perDiemMoves: unknown[];
  };
  cost: {
    storedCandidate: string;
    offered: boolean;
    notOfferedReason: string | null;
    dollars: number | null;
    fairnessDollars: number | null;
    refusedCandidate: { source: string; dollars: number | null } | null;
    /** The nurses each pool build cuts below contract against the Fairness pick, by id (1.28.0). */
    cutsBySource: Record<string, string[]>;
  };
  cover: Record<string, Cover>;
  hardViolations: Record<string, string[]>;
  belowTarget: Record<string, string[]>;
  /** The same list by the runtime rule's function (`belowContractHours`), by name. */
  runtimeBelow: Record<string, string[]>;
  /** The nurses the Cost row records as cut below contract (1.28.0), by name. */
  recordedCutNames: string[];
}

const pairKey = (p: { shiftId: string; staffId: string }) =>
  `${p.shiftId}|${p.staffId}`;

/**
 * Places filled, charge- and supervisor-covered shifts of a stored snapshot,
 * and what the Cost pick is judged on (`costRefusal`, 1.25.1: places short by
 * kind, shifts without a charge nurse or supervisor, the nurses below
 * contract with their hours by `belowContractHours`; 1.28.0: every nurse with
 * a contract, with hours and target, by `contractHours`), by the runner's own
 * measures.
 */
async function coverOf(run: Generated, snap: Placed[]): Promise<Cover> {
  const { shiftNeed } = await import("@/lib/staffing/need");
  const { computeCoverage } = await import("@/lib/staffing/coverage");
  const { buildStateFrom, countCoverFlags } =
    await import("@/lib/engine/scheduler/understaffed");
  const { belowContractOf, contractHours } =
    await import("@/lib/engine/scheduler/contract");
  const { buildSchedulerContext } = await import("@/lib/engine/scheduler");
  const ctx = buildSchedulerContext(run.scheduleId);
  let placesFilled = 0;
  const shortByRole = { rn: 0, lvn: 0, cna: 0, anyRole: 0 };
  for (const shift of ctx.shifts) {
    if (shift.countsTowardStaffing === false) continue;
    const need = shiftNeed(shift, { unitConfig: ctx.unitConfig });
    const roles = snap
      .filter((a) => a.shiftId === shift.id)
      .map((a) => ctx.staffMap.get(a.staffId)?.role ?? "");
    const { short, shortTotal } = computeCoverage(roles, need);
    placesFilled += need.total - shortTotal;
    for (const k of ["rn", "lvn", "cna", "anyRole"] as const)
      shortByRole[k] += short[k];
  }
  const drafts = snap.map((a) => {
    const sh = ctx.shiftMap.get(a.shiftId)!;
    return {
      shiftId: a.shiftId,
      staffId: a.staffId,
      date: sh.date,
      shiftType: sh.shiftType,
      startTime: sh.startTime,
      endTime: sh.endTime,
      durationHours: sh.durationHours,
      unit: sh.unit,
      isChargeNurse: a.isChargeNurse,
      isOvertime: a.isOvertime,
      isFloat: false,
      floatFromUnit: null,
    };
  });
  const flags = countCoverFlags(drafts, ctx);
  const contract = contractHours(
    buildStateFrom(drafts, ctx.priorAssignments),
    ctx,
  );
  return {
    placesFilled,
    chargeCovered: flags.chargeCovered,
    supervisorCovered: flags.supervisorCovered,
    shortByRole,
    chargeMissing: flags.chargeMissing,
    supervisorMissing: flags.supervisorMissing,
    belowContract: belowContractOf(contract),
    contractHours: contract,
  };
}

/** Reads what the bounds need from one generated schedule (all units of its database already generated). */
async function observe(label: string, run: Generated): Promise<Observed> {
  const { db } = await import("@/db");
  const s = await import("@/db/schema");
  const { eq } = await import("drizzle-orm");
  const { evaluateSchedule } = await import("@/lib/engine/rule-engine");
  const { isWorkingStatus } = await import("@/lib/staffing/load");
  const scenarioRoute = await import("@/app/api/scenarios/[id]/route");

  const stored = db
    .select()
    .from(s.scenario)
    .where(eq(s.scenario.scheduleId, run.scheduleId))
    .all();
  const rows: Row[] = stored.map((r) => ({
    id: r.id,
    name: r.name,
    status: r.status,
    description: r.description,
    offered: r.offered,
    notOfferedReason: r.notOfferedReason,
    fairnessFigures: r.fairnessFigures ?? null,
    pairs: (r.assignmentSnapshot ?? []).map(pairKey).sort(),
  }));
  const writtenPairs = db
    .select()
    .from(s.assignment)
    .where(eq(s.assignment.scheduleId, run.scheduleId))
    .all()
    .filter((a) => isWorkingStatus(a.status))
    .map(pairKey)
    .sort();

  const states = db
    .select()
    .from(s.exceptionLog)
    .where(eq(s.exceptionLog.entityId, run.scheduleId))
    .all()
    .filter((e) => e.action === "schedule_auto_generated")
    .map((e) => e.newState as Record<string, unknown>);
  const fair = states.find((x) => x.variant === "fair") as Observed["fair"];
  const cost = states.find((x) => x.variant === "cost") as Observed["cost"];

  const bounds = await unitBounds(
    run,
    run.unit === "ICU" ? ICU_MIX : MED_SURG_MIX,
  );
  const cover: Record<string, Cover> = {};
  const belowTarget: Record<string, string[]> = {};
  const hardViolations: Record<string, string[]> = {};
  const describe = (scheduleId: string) =>
    evaluateSchedule(scheduleId).hardViolations.map(
      (v) => `${v.ruleId} ${v.description} ${v.shiftId ?? ""}`,
    );
  const runtimeBelow: Record<string, string[]> = {};
  for (const r of stored) {
    const snap = (r.assignmentSnapshot ?? []) as Placed[];
    cover[r.name] = await coverOf(run, snap);
    belowTarget[r.name] = bounds.belowTarget(snap);
    runtimeBelow[r.name] = Object.keys(cover[r.name].belowContract)
      .map((id) => bounds.nameOf(id))
      .sort();
  }
  hardViolations["Fairness Optimized"] = describe(run.scheduleId);
  // The Cost row applied through the real route, checked, and the Fairness
  // row applied back, so the next schedule checked sees this one as generated.
  // A Cost row with contract cuts (1.28.0) is refused without a reason, and
  // applied with one.
  const apply = async (id: string, reason?: string, status = 200) => {
    const res = await scenarioRoute.PUT(
      new Request(`http://localhost/api/scenarios/${id}`, {
        method: "PUT",
        body: JSON.stringify(
          reason === undefined
            ? { action: "apply" }
            : { action: "apply", reason },
        ),
      }),
      { params: Promise.resolve({ id }) },
    );
    expect(res.status, label).toBe(status);
  };
  const costRow = stored.find((r) => r.name === "Cost Optimized");
  const fairRow = stored.find((r) => r.name === "Fairness Optimized");
  if (costRow && fairRow) {
    if ((costRow.fairnessFigures?.contractCuts?.length ?? 0) > 0) {
      await apply(costRow.id, undefined, 400);
      await apply(costRow.id, "two-cards-bounds check");
    } else await apply(costRow.id);
    hardViolations["Cost Optimized"] = describe(run.scheduleId);
    await apply(fairRow.id);
  }

  const recordedCutNames = (
    stored.find((r) => r.name === "Cost Optimized")?.fairnessFigures
      ?.contractCuts ?? []
  ).map((c) => bounds.nameOf(c.staffId));

  return {
    label,
    rows,
    recordedCutNames,
    writtenPairs,
    fair,
    cost,
    cover,
    hardViolations,
    belowTarget,
    runtimeBelow,
  };
}

let observed: Promise<Observed[]> | null = null;

/** Generates every sample and seed once, each in its own copy of the scratch database. */
function allRuns(): Promise<Observed[]> {
  observed ??= (async () => {
    const empty = process.env.DATABASE_PATH!;
    const out: Observed[] = [];
    let n = 0;
    for (const sample of SAMPLES)
      for (const seed of SEEDS) {
        const copy = `${empty}.run-${n++}`;
        fs.copyFileSync(empty, copy);
        process.env.DATABASE_PATH = copy;
        const workbook = buildSampleWorkbook(TODAY, {
          shortStaffed: sample.shortStaffed,
        });
        const importBody = await importWorkbook(workbook);
        if (sample.leave) await addLeave(SCHEDULE_START);
        const period = {
          start: SCHEDULE_START,
          end: sample.weeks
            ? addDaysIso(SCHEDULE_START, sample.weeks * 7 - 1)
            : SCHEDULE_END,
        };
        const runs: Generated[] = [];
        for (const unit of sample.units)
          runs.push(await generateForUnit(unit, seed, period, importBody));
        for (const run of runs) {
          const o = await observe(
            `${sample.name} ${run.unit} seed ${seed}`,
            run,
          );
          const fairSum = shownSummary(o);
          console.log(
            `[two-cards] ${o.label}: Fairness = ${o.fair.storedCandidate} ($${fairSum?.dollars}); Cost ${
              o.cost.offered
                ? `= ${o.cost.storedCandidate} ($${o.cost.dollars}, $${(
                    (Math.round(o.cost.fairnessDollars! * 100) -
                      Math.round(o.cost.dollars! * 100)) /
                    100
                  ).toFixed(2)} less)`
                : `not offered (${o.cost.notOfferedReason})`
            }; pool ${Object.entries(o.fair.candidates)
              .filter(([, c]) => c.inPool)
              .map(([k]) => k)
              .join(", ")}${
              o.recordedCutNames.length > 0
                ? `; cuts ${JSON.stringify(
                    rowOf(
                      o,
                      "Cost Optimized",
                    ).fairnessFigures?.contractCuts?.map((c, i) => ({
                      ...c,
                      name: o.recordedCutNames[i],
                    })),
                  )}`
                : ""
            }`,
          );
          out.push(o);
        }
      }
    process.env.DATABASE_PATH = empty;
    return out;
  })();
  return observed;
}

/**
 * What the leave sample's seed 1 Cost row records as cut (1.28.0): Denise
 * Walker, at her target of 144 h in Fairness Optimized, 132 h in the baseline.
 */
const SEED1_CUTS = [
  {
    name: "Denise Walker",
    targetHours: 144,
    fairnessHours: 144,
    costHours: 132,
  },
];

const rowOf = (o: Observed, name: string) =>
  o.rows.find((r) => r.name === name)!;
/** The numbers of the Fairness schedule as shown: the build picked, or what it became (1.41.0). */
const shownSummary = (o: Observed): Summary =>
  o.fair.asShown ?? o.fair.candidates[o.fair.storedCandidate];
const cents = (d: number) => Math.round(d * 100);

describe("two cards: the bounds on generated runs", () => {
  it("stores exactly two scenario rows, named Fairness Optimized and Cost Optimized", async () => {
    const runs = await allRuns();
    expect(runs).toHaveLength(8);
    for (const o of runs)
      expect(o.rows.map((r) => r.name).sort(), o.label).toEqual([
        "Cost Optimized",
        "Fairness Optimized",
      ]);
  });

  it("writes the Fairness row's snapshot as the schedule's assignments, and marks that row selected", async () => {
    for (const o of await allRuns()) {
      const fair = rowOf(o, "Fairness Optimized");
      expect(fair.pairs.length, o.label).toBeGreaterThan(0);
      expect(fair.pairs, o.label).toEqual(o.writtenPairs);
      expect(fair.status, o.label).toBe("selected");
      expect(fair.offered, o.label).toBeNull();
      expect(rowOf(o, "Cost Optimized").status, o.label).toBe("draft");
    }
  });

  it("the Fairness row's figures are first in the order among the pool members of the audit entry", async () => {
    for (const o of await allRuns()) {
      const figures = rowOf(o, "Fairness Optimized").fairnessFigures;
      expect(figures, o.label).not.toBeNull();
      const members = Object.entries(o.fair.candidates).filter(
        ([, c]) => c.inPool,
      );
      // The five builds are all listed; every pool member has the smallest
      // total of gaps among them (1.25.1), one per set of pairs.
      expect(Object.keys(o.fair.candidates).sort(), o.label).toEqual(
        [
          "baseline",
          "cost derived",
          "cost own run",
          "fairness derived",
          "fairness own run",
        ].sort(),
      );
      const gaps = (c: Summary) =>
        c.placesShort + c.chargeMissing + c.supervisorMissing;
      const best = Math.min(...Object.values(o.fair.candidates).map(gaps));
      for (const [source, c] of Object.entries(o.fair.candidates))
        if (c.inPool)
          expect(gaps(c), `${o.label}: ${source} in the pool`).toBe(best);
      expect(members.length, o.label).toBeGreaterThan(0);
      expect(o.fair.candidates[o.fair.storedCandidate].inPool, o.label).toBe(
        true,
      );
      expect(o.fair.asShown !== null, o.label).toBe(
        o.fair.perDiemMoves.length > 0,
      );
      // Plus the nurses still past contract (1.41.0), checked in
      // per-diem-before-past-contract.test.ts.
      expect({ ...figures, pastContract: undefined }, o.label).toEqual(
        shownSummary(o).figures,
      );
      for (const [source, c] of members)
        expect(
          compareFairness(figures!, c.figures),
          `${o.label}: against ${source}`,
        ).toBeLessThanOrEqual(0);
    }
  });

  it("an offered Cost row is strictly behind the Fairness row on the order and at least $50 cheaper", async () => {
    for (const o of await allRuns()) {
      const cost = rowOf(o, "Cost Optimized");
      expect(cost.offered, o.label).toBe(o.cost.offered);
      if (!cost.offered) continue;
      expect(cost.notOfferedReason, o.label).toBeNull();
      const order = compareFairness(
        rowOf(o, "Fairness Optimized").fairnessFigures!,
        cost.fairnessFigures!,
      );
      // Level only as the build picked, before its shifts went to per-diem
      // nurses (1.41.0).
      if (o.fair.asShown && o.cost.storedCandidate === o.fair.storedCandidate)
        expect(order, o.label).toBeLessThanOrEqual(0);
      else expect(order, o.label).toBeLessThan(0);
      // The build's figures, plus the cuts recorded with it (1.28.0), which
      // the bound below checks.
      // (toEqual reads a field set to undefined as absent.) Every rate is on
      // file in these runs, so the row says it was picked on price (1.32.9).
      expect(cost.fairnessFigures!.pickedOn, o.label).toBe("price");
      expect(
        {
          ...cost.fairnessFigures!,
          contractCuts: undefined,
          extraHours: undefined,
          pickedOn: undefined,
        },
        o.label,
      ).toEqual(o.fair.candidates[o.cost.storedCandidate].figures);
      expect(o.cost.dollars, o.label).toBe(
        o.fair.candidates[o.cost.storedCandidate].dollars,
      );
      expect(
        cents(o.cost.fairnessDollars!) - cents(o.cost.dollars!),
        o.label,
      ).toBeGreaterThanOrEqual(50 * 100);
      expect(cost.pairs, o.label).not.toEqual(
        rowOf(o, "Fairness Optimized").pairs,
      );
    }
  });

  it("a Cost row that is not offered holds the Fairness row's pairs and a cost reason", async () => {
    for (const o of await allRuns()) {
      const cost = rowOf(o, "Cost Optimized");
      if (cost.offered) continue;
      const fair = rowOf(o, "Fairness Optimized");
      expect(cost.offered, o.label).toBe(false);
      // cost_below_contract is no longer produced (1.28.0): such a build is
      // offered with its cuts.
      expect(
        [
          "cost_no_premium",
          "cost_forced_overtime",
          "cost_none_cheaper",
          "cost_less_coverage",
        ],
        o.label,
      ).toContain(cost.notOfferedReason);
      expect(o.cost.notOfferedReason, o.label).toBe(cost.notOfferedReason);
      expect(cost.pairs, o.label).toEqual(fair.pairs);
      // The same figures, plus what the choice was made on (1.32.9).
      expect(cost.fairnessFigures, o.label).toEqual({
        ...fair.fairnessFigures,
        pickedOn: expect.stringMatching(/^(price|counts)$/),
      });
      expect(cost.description, o.label).toBe(
        "No better schedule was found for this goal.",
      );
    }
  });

  it("neither row has more gaps in total than any of the five builds (1.25.1)", async () => {
    for (const o of await allRuns()) {
      const builds = Object.values(o.fair.candidates);
      for (const name of ["Fairness Optimized", "Cost Optimized"]) {
        const c = o.cover[name];
        const gaps =
          c.shortByRole.rn +
          c.shortByRole.lvn +
          c.shortByRole.cna +
          c.shortByRole.anyRole +
          c.chargeMissing +
          c.supervisorMissing;
        for (const b of builds)
          expect(gaps, `${o.label} ${name}`).toBeLessThanOrEqual(
            b.placesShort + b.chargeMissing + b.supervisorMissing,
          );
      }
    }
  });

  it("an offered Cost row is not worse than the Fairness row on each of the three measures (1.25.1)", async () => {
    let offered = 0;
    for (const o of await allRuns()) {
      if (!rowOf(o, "Cost Optimized").offered) continue;
      offered++;
      const fair = o.cover["Fairness Optimized"];
      const cost = o.cover["Cost Optimized"];
      const places = (c: Cover) =>
        c.shortByRole.rn +
        c.shortByRole.lvn +
        c.shortByRole.cna +
        c.shortByRole.anyRole;
      expect(places(cost), `${o.label}: places short`).toBeLessThanOrEqual(
        places(fair),
      );
      expect(
        cost.chargeMissing,
        `${o.label}: shifts without a charge nurse`,
      ).toBeLessThanOrEqual(fair.chargeMissing);
      expect(
        cost.supervisorMissing,
        `${o.label}: shifts without a supervisor`,
      ).toBeLessThanOrEqual(fair.supervisorMissing);
    }
    console.log(`[two-cards-bounds] offered Cost rows checked: ${offered}`);
  });

  it("neither row breaks a hard rule", async () => {
    for (const o of await allRuns())
      for (const name of ["Fairness Optimized", "Cost Optimized"])
        expect(o.hardViolations[name], `${o.label} ${name}`).toEqual([]);
  });

  it("the runtime rule (costRefusal, 1.25.1; 1.28.0): an offered Cost row covers no less than the Fairness row, and cuts nobody below contract unless it records those cuts", async () => {
    for (const o of await allRuns()) {
      // The bound's list of nurses below contract is the runtime's.
      for (const name of ["Fairness Optimized", "Cost Optimized"])
        expect(o.runtimeBelow[name], `${o.label} ${name}`).toEqual(
          o.belowTarget[name],
        );
      if (!rowOf(o, "Cost Optimized").offered) continue;
      const recorded =
        rowOf(o, "Cost Optimized").fairnessFigures?.contractCuts ?? [];
      expect(
        costRefusal(o.cover["Cost Optimized"], o.cover["Fairness Optimized"]),
        o.label,
      ).toBe(recorded.length > 0 ? "cost_below_contract" : null);
    }
  });

  it("an offered Cost row records exactly the cuts recomputed from the stored rows, and a cutting row only when no clean build at least $50 cheaper was in the pool (1.28.0)", async () => {
    let cutting = 0;
    for (const o of await allRuns()) {
      const row = rowOf(o, "Cost Optimized");
      const recorded = row.fairnessFigures?.contractCuts;
      if (!row.offered) {
        expect(recorded, o.label).toBeUndefined();
        continue;
      }
      const recomputed = contractCuts(
        o.cover["Cost Optimized"],
        o.cover["Fairness Optimized"],
      );
      // No cuts: no field. Cuts: the field holds exactly them (ids, target,
      // Fairness hours, Cost hours).
      if (recomputed.length === 0) expect(recorded, o.label).toBeUndefined();
      else expect(recorded, o.label).toEqual(recomputed);
      // The audit entry's list of the build stored agrees.
      expect(o.cost.cutsBySource[o.cost.storedCandidate], o.label).toEqual(
        recomputed.map((c) => c.staffId),
      );
      if (recomputed.length === 0) continue;
      cutting++;
      // No pool build that cuts nobody and covers no less than the Fairness
      // pick was at least $50 cheaper than it (it would have been offered).
      const fairSum = shownSummary(o);
      for (const [source, c] of Object.entries(o.fair.candidates)) {
        if (!c.inPool || source === o.fair.storedCandidate) continue;
        const coversNoLess =
          c.placesShort <= fairSum.placesShort &&
          c.chargeMissing <= fairSum.chargeMissing &&
          c.supervisorMissing <= fairSum.supervisorMissing;
        if (!coversNoLess || o.cost.cutsBySource[source].length > 0) continue;
        expect(
          cents(fairSum.dollars!) - cents(c.dollars!),
          `${o.label}: ${source} cuts nobody`,
        ).toBeLessThan(50 * 100);
      }
    }
    console.log(`[two-cards-bounds] offered Cost rows with cuts: ${cutting}`);
  });

  it("the leave sample (stress S1 reduced): Cost is offered with the nurse named where the cheaper build leaves a nurse below contract (1.28.0), and offered with no cuts where it cuts nobody", async () => {
    const leave = (await allRuns()).filter((o) => o.label.startsWith("leave"));
    expect(leave).toHaveLength(2);
    const [seed1, seed2] = leave;
    // Seed 1: the cheaper build (the baseline, $618 less) cuts a nurse below
    // contract. From 1.25.1 to 1.27.1 it was refused (not offered,
    // cost_below_contract, refusedCandidate the baseline); since 1.28.0 it is
    // offered with that nurse recorded (option B).
    expect(seed1.cost.offered, seed1.label).toBe(true);
    expect(seed1.cost.notOfferedReason, seed1.label).toBeNull();
    expect(seed1.cost.refusedCandidate, seed1.label).toBeNull();
    expect(seed1.cost.storedCandidate, seed1.label).toBe("baseline");
    expect(seed1.cost.dollars!, seed1.label).toBeLessThanOrEqual(
      seed1.cost.fairnessDollars! - 50,
    );
    expect(
      (rowOf(seed1, "Cost Optimized").fairnessFigures?.contractCuts ?? []).map(
        (c, i) => ({
          name: seed1.recordedCutNames[i],
          targetHours: c.targetHours,
          fairnessHours: c.fairnessHours,
          costHours: c.costHours,
        }),
      ),
      seed1.label,
    ).toEqual(SEED1_CUTS);
    // Seed 2, since 1.26.0 (2026-12-19; before, refused as on seed 1): the
    // Fairness pick is its own run, which books one agency shift ($92,019)
    // so that no nurse works 3 of the 4 weekends (limit 2); the baseline
    // ($91,395, no agency, one nurse a weekend over) cuts nobody below
    // contract (11 nurses below their target in it, 13 in the Fairness pick,
    // none with fewer hours), so it is the Cost card, $624 cheaper. The
    // bound tests below check the cut and the runtime rule on it.
    expect(seed2.cost.offered, seed2.label).toBe(true);
    expect(seed2.cost.notOfferedReason, seed2.label).toBeNull();
    expect(seed2.cost.storedCandidate, seed2.label).toBe("baseline");
    expect(
      cutBelowContract(
        seed2.cover["Cost Optimized"],
        seed2.cover["Fairness Optimized"],
      ),
      seed2.label,
    ).toEqual([]);
    expect(seed2.cost.dollars!, seed2.label).toBeLessThanOrEqual(
      seed2.cost.fairnessDollars! - 50,
    );
  });

  it("a Cost row that records no cuts cuts no nurse who is below contract: below her target in it, she has no fewer hours than in the Fairness row; one that records cuts makes no others", async () => {
    for (const o of await allRuns()) {
      const recorded = (
        rowOf(o, "Cost Optimized").fairnessFigures?.contractCuts ?? []
      ).map((c) => c.staffId);
      // The bound's own list: nobody newly below, but a nurse recorded.
      const fair = new Set(o.belowTarget["Fairness Optimized"]);
      const recordedNames = new Set(o.recordedCutNames);
      expect(
        o.belowTarget["Cost Optimized"].filter(
          (n) => !fair.has(n) && !recordedNames.has(n),
        ),
        o.label,
      ).toEqual([]);
      // And nobody further below (the runtime's definition) but those.
      expect(
        cutBelowContract(
          o.cover["Cost Optimized"],
          o.cover["Fairness Optimized"],
        ),
        o.label,
      ).toEqual(recorded);
    }
  });
});
