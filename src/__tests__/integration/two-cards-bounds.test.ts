/**
 * The two cards' bounds as gate tests, on generated runs (design 5.9): the
 * default sample (Med-Surg, then the ICU for the same dates) and the
 * short-staffed sample (Med-Surg), base seeds 1 and 2, through the real
 * import route and the real generation job. For every schedule generated:
 *  - exactly two scenario rows, Fairness Optimized and Cost Optimized;
 *  - the Fairness row's snapshot is the schedule's assignments, and it is the
 *    selected row;
 *  - its figures are first in the fairness order among the pool members the
 *    audit entry lists;
 *  - an offered Cost row is strictly behind it on the order and at least $50
 *    cheaper; one that is not offered holds its pairs and a Cost reason;
 *  - both rows cover as well as the baseline build;
 *  - neither row breaks a hard rule (evaluateSchedule, the Cost row applied
 *    through the real route);
 *  - no nurse is below her period target in the Cost row who is not below it
 *    in the Fairness row.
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
const SAMPLES = [
  { name: "default", shortStaffed: false, units: ["Med-Surg", "ICU"] },
  { name: "short-staffed", shortStaffed: true, units: ["Med-Surg"] },
] as const;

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
}

interface Cover {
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
  };
  cost: {
    storedCandidate: string;
    offered: boolean;
    notOfferedReason: string | null;
    dollars: number | null;
    fairnessDollars: number | null;
  };
  cover: Record<string, Cover>;
  hardViolations: Record<string, string[]>;
  belowTarget: Record<string, string[]>;
}

const pairKey = (p: { shiftId: string; staffId: string }) =>
  `${p.shiftId}|${p.staffId}`;

/** Places filled, charge- and supervisor-covered shifts of a stored snapshot, by the runner's own measures. */
async function coverOf(run: Generated, snap: Placed[]): Promise<Cover> {
  const { shiftNeed } = await import("@/lib/staffing/need");
  const { computeCoverage } = await import("@/lib/staffing/coverage");
  const { countCoverFlags } =
    await import("@/lib/engine/scheduler/understaffed");
  const { buildSchedulerContext } = await import("@/lib/engine/scheduler");
  const ctx = buildSchedulerContext(run.scheduleId);
  let placesFilled = 0;
  for (const shift of ctx.shifts) {
    if (shift.countsTowardStaffing === false) continue;
    const need = shiftNeed(shift, { unitConfig: ctx.unitConfig });
    const roles = snap
      .filter((a) => a.shiftId === shift.id)
      .map((a) => ctx.staffMap.get(a.staffId)?.role ?? "");
    placesFilled += need.total - computeCoverage(roles, need).shortTotal;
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
  return {
    placesFilled,
    chargeCovered: flags.chargeCovered,
    supervisorCovered: flags.supervisorCovered,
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
  for (const r of stored) {
    const snap = (r.assignmentSnapshot ?? []) as Placed[];
    cover[r.name] = await coverOf(run, snap);
    belowTarget[r.name] = bounds.belowTarget(snap);
  }
  hardViolations["Fairness Optimized"] = describe(run.scheduleId);
  // The Cost row applied through the real route, checked, and the Fairness
  // row applied back, so the next schedule checked sees this one as generated.
  const apply = async (id: string) => {
    const res = await scenarioRoute.PUT(
      new Request(`http://localhost/api/scenarios/${id}`, {
        method: "PUT",
        body: JSON.stringify({ action: "apply" }),
      }),
      { params: Promise.resolve({ id }) },
    );
    expect(res.status).toBe(200);
  };
  const costRow = stored.find((r) => r.name === "Cost Optimized");
  const fairRow = stored.find((r) => r.name === "Fairness Optimized");
  if (costRow && fairRow) {
    await apply(costRow.id);
    hardViolations["Cost Optimized"] = describe(run.scheduleId);
    await apply(fairRow.id);
  }

  return {
    label,
    rows,
    writtenPairs,
    fair,
    cost,
    cover,
    hardViolations,
    belowTarget,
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
        const runs: Generated[] = [];
        for (const unit of sample.units)
          runs.push(
            await generateForUnit(
              unit,
              seed,
              { start: SCHEDULE_START, end: SCHEDULE_END },
              importBody,
            ),
          );
        for (const run of runs) {
          const o = await observe(
            `${sample.name} ${run.unit} seed ${seed}`,
            run,
          );
          const fairSum = o.fair.candidates[o.fair.storedCandidate];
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
              .join(", ")}`,
          );
          out.push(o);
        }
      }
    process.env.DATABASE_PATH = empty;
    return out;
  })();
  return observed;
}

const rowOf = (o: Observed, name: string) =>
  o.rows.find((r) => r.name === name)!;
const cents = (d: number) => Math.round(d * 100);

describe("two cards: the bounds on generated runs", () => {
  it("stores exactly two scenario rows, named Fairness Optimized and Cost Optimized", async () => {
    const runs = await allRuns();
    expect(runs).toHaveLength(6);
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
      // The baseline is always a member, and the five builds are all listed.
      expect(Object.keys(o.fair.candidates).sort(), o.label).toEqual(
        [
          "baseline",
          "cost derived",
          "cost own run",
          "fairness derived",
          "fairness own run",
        ].sort(),
      );
      expect(o.fair.candidates.baseline.inPool, o.label).toBe(true);
      expect(o.fair.candidates[o.fair.storedCandidate].inPool, o.label).toBe(
        true,
      );
      expect(figures, o.label).toEqual(
        o.fair.candidates[o.fair.storedCandidate].figures,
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
      expect(
        compareFairness(
          rowOf(o, "Fairness Optimized").fairnessFigures!,
          cost.fairnessFigures!,
        ),
        o.label,
      ).toBeLessThan(0);
      expect(cost.fairnessFigures, o.label).toEqual(
        o.fair.candidates[o.cost.storedCandidate].figures,
      );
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
      expect(
        ["cost_no_premium", "cost_forced_overtime", "cost_none_cheaper"],
        o.label,
      ).toContain(cost.notOfferedReason);
      expect(o.cost.notOfferedReason, o.label).toBe(cost.notOfferedReason);
      expect(cost.pairs, o.label).toEqual(fair.pairs);
      expect(cost.fairnessFigures, o.label).toEqual(fair.fairnessFigures);
      expect(cost.description, o.label).toBe(
        "No better schedule was found for this goal.",
      );
    }
  });

  it("both rows cover as well as the baseline build", async () => {
    for (const o of await allRuns()) {
      const base = o.fair.candidates.baseline;
      for (const name of ["Fairness Optimized", "Cost Optimized"]) {
        const c = o.cover[name];
        expect(c.placesFilled, `${o.label} ${name}`).toBeGreaterThanOrEqual(
          base.placesFilled,
        );
        expect(c.chargeCovered, `${o.label} ${name}`).toBeGreaterThanOrEqual(
          base.chargeCovered,
        );
        expect(
          c.supervisorCovered,
          `${o.label} ${name}`,
        ).toBeGreaterThanOrEqual(base.supervisorCovered);
      }
    }
  });

  it("neither row breaks a hard rule", async () => {
    for (const o of await allRuns())
      for (const name of ["Fairness Optimized", "Cost Optimized"])
        expect(o.hardViolations[name], `${o.label} ${name}`).toEqual([]);
  });

  it("no nurse is below contract in the Cost row who is not below it in the Fairness row", async () => {
    for (const o of await allRuns()) {
      const fair = new Set(o.belowTarget["Fairness Optimized"]);
      expect(
        o.belowTarget["Cost Optimized"].filter((n) => !fair.has(n)),
        o.label,
      ).toEqual([]);
    }
  });
});
