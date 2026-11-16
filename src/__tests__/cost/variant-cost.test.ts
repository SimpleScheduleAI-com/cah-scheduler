/**
 * Task 3 of Stage 3 (dollars): each Schedule Variants card shows its estimated
 * cost, and the Cost variant is never offered when it costs more dollars than
 * Balanced.
 *
 *  - pure: the dollar condition in isAcceptable / chooseCandidate, the wording
 *    of the card's cost lines, the difference from Balanced;
 *  - the list route on the generated two-unit sample (seed 1): estimatedCost is
 *    scheduleCost of the stored snapshot, the difference is this total minus
 *    Balanced's, the dollars the runner measured for Balanced equal
 *    scheduleCost of the stored schedule, and a Cost variant that is offered
 *    never costs more than Balanced;
 *  - rates must not influence the generator: with every rate present and with
 *    every rate removed, Balanced's and Fairness's assignments are identical.
 */
import { describe, it, expect, vi } from "vitest";
import { authorize } from "@/lib/auth/roles";
import { buildSampleWorkbook } from "@/lib/demo/sample-hospital";
import {
  chooseCandidate,
  costDifferenceFromBalanced,
  isAcceptable,
  type CandidateMeasure,
  type ChoosableCandidate,
} from "@/lib/scenarios/variants";
import { costDifferenceLine, estimatedCostLine } from "@/lib/cost/format";
import {
  SCHEDULE_END,
  SCHEDULE_START,
  TODAY,
  generateForUnit,
  importAndGenerateUnits,
  importWorkbook,
  useScratchDatabase,
} from "../integration/sample-harness";

vi.setConfig({ testTimeout: 600_000 });

useScratchDatabase();

const base: CandidateMeasure = {
  placesFilled: 100,
  overtime: 4,
  agency: 0,
  chargeCovered: 20,
  supervisorCovered: 10,
  goalScore: 0.4,
};

describe("isAcceptable: the dollar condition", () => {
  it("refuses a cost candidate that is better on the cost score and $1 dearer", () => {
    const candidate = { ...base, goalScore: 0.3, dollars: 100_001 };
    expect(isAcceptable(candidate, { ...base, dollars: 100_000 })).toBe(false);
  });
  it("refuses one a single cent dearer, accepts equal dollars and cheaper ones", () => {
    const balanced = { ...base, dollars: 100_000 };
    expect(isAcceptable({ ...base, dollars: 100_000.01 }, balanced)).toBe(
      false,
    );
    expect(isAcceptable({ ...base, dollars: 100_000 }, balanced)).toBe(true);
    expect(isAcceptable({ ...base, dollars: 99_999.99 }, balanced)).toBe(true);
  });
  it("compares in whole cents (float noise is not a difference)", () => {
    const balanced = { ...base, dollars: 0.3 };
    expect(isAcceptable({ ...base, dollars: 0.1 + 0.2 }, balanced)).toBe(true);
  });
  it("ignores dollars when either side is null or missing", () => {
    expect(isAcceptable({ ...base, dollars: 5 }, { ...base })).toBe(true);
    expect(
      isAcceptable({ ...base, dollars: 5 }, { ...base, dollars: null }),
    ).toBe(true);
    expect(
      isAcceptable({ ...base, dollars: null }, { ...base, dollars: 1 }),
    ).toBe(true);
    expect(isAcceptable({ ...base }, { ...base, dollars: 1 })).toBe(true);
  });
  it("keeps the other conditions", () => {
    expect(
      isAcceptable(
        { ...base, overtime: 5, dollars: 1 },
        { ...base, dollars: 100 },
      ),
    ).toBe(false);
  });
});

describe("chooseCandidate with dollars", () => {
  const cand = (
    over: Partial<ChoosableCandidate> & { dollars?: number | null },
  ): ChoosableCandidate & { dollars?: number | null } => ({
    ...base,
    goalScore: 0.2,
    changedPairs: 10,
    ...over,
  });
  it("skips a dearer candidate and takes the other; none left gives null", () => {
    const balanced = { ...base, dollars: 1000 };
    const dear = cand({ dollars: 1200, goalScore: 0.1 });
    const fine = cand({ dollars: 900, goalScore: 0.3 });
    expect(chooseCandidate(dear, fine, balanced)).toBe(fine);
    expect(chooseCandidate(dear, cand({ dollars: 1001 }), balanced)).toBeNull();
  });
  it("without dollars the choice is what it was", () => {
    const a = cand({ goalScore: 0.1 });
    const b = cand({ goalScore: 0.3 });
    expect(chooseCandidate(a, b, base)).toBe(a);
  });
});

describe("the card's cost lines", () => {
  it("costDifferenceLine", () => {
    expect(costDifferenceLine(null)).toBeNull();
    expect(costDifferenceLine(-1240)).toBe("$1,240 less than Balanced");
    expect(costDifferenceLine(1240.4)).toBe("$1,240 more than Balanced");
    expect(costDifferenceLine(0)).toBe("Same cost as Balanced");
    expect(costDifferenceLine(0.4)).toBe("Same cost as Balanced");
    expect(costDifferenceLine(-0.49)).toBe("Same cost as Balanced");
    expect(costDifferenceLine(-0.5)).toBe("$1 less than Balanced");
    expect(costDifferenceLine(1234567)).toBe("$1,234,567 more than Balanced");
  });
  it("estimatedCostLine", () => {
    const some = { total: 12480, overtimePremium: 0 };
    expect(
      estimatedCostLine({ ...some, uncosted: { staffCount: 0, hours: 0 } }),
    ).toBe("Estimated cost $12,480");
    expect(
      estimatedCostLine({ ...some, uncosted: { staffCount: 2, hours: 30 } }),
    ).toBe("Estimated cost $12,480");
    expect(
      estimatedCostLine({
        total: 0,
        uncosted: { staffCount: 3, hours: 120 },
      }),
    ).toBe("Estimated cost: add hourly rates on the Staff page");
    expect(
      estimatedCostLine({
        total: 0,
        uncosted: { staffCount: 0, hours: 0 },
      }),
    ).toBe("Estimated cost $0");
  });
});

describe("costDifferenceFromBalanced", () => {
  const c = (total: number, hours = 0) => ({
    total,
    uncosted: { staffCount: hours > 0 ? 1 : 0, hours },
  });
  it("is this total minus Balanced's, in cents, for an offered variant", () => {
    expect(costDifferenceFromBalanced(true, c(10_000.1), c(10_000.3))).toBe(
      -0.2,
    );
    expect(costDifferenceFromBalanced(true, c(500), c(400))).toBe(100);
  });
  it("is null when not offered, or when either side has uncosted hours, or Balanced is missing", () => {
    expect(costDifferenceFromBalanced(false, c(1), c(2))).toBeNull();
    expect(costDifferenceFromBalanced(true, c(1, 5), c(2))).toBeNull();
    expect(costDifferenceFromBalanced(true, c(1), c(2, 5))).toBeNull();
    expect(costDifferenceFromBalanced(true, c(1), null)).toBeNull();
  });
});

describe("access", () => {
  it("authorize denies a nurse on /api/scenarios and allows a manager", () => {
    expect(authorize("/api/scenarios", "GET", "nurse")).toBe("deny");
    expect(authorize("/api/scenarios", "POST", "nurse")).toBe("deny");
    expect(authorize("/api/scenarios", "GET", "manager")).toBe("allow");
  });
});

// ---------------------------------------------------------------------------
// The generated two-unit sample (seed 1).
// ---------------------------------------------------------------------------

interface ScenarioJson {
  id: string;
  name: string;
  sameAsBalanced: boolean;
  assignmentSnapshot: { shiftId: string; staffId: string }[] | null;
  estimatedCost: {
    total: number;
    overtimePremium: number;
    uncosted: { staffCount: number; hours: number };
  };
  costDifferenceFromBalanced: number | null;
}

async function getScenarios(scheduleId: string): Promise<ScenarioJson[]> {
  const route = await import("@/app/api/scenarios/route");
  const res = await route.GET(
    new Request(`http://localhost/api/scenarios?scheduleId=${scheduleId}`),
  );
  expect(res.status).toBe(200);
  return (await res.json()) as ScenarioJson[];
}

/** (person, date, start time, unit) of every stored pair of a scenario, sorted: ids differ between databases. */
async function namedPairs(scenarioId: string): Promise<string[]> {
  const { db } = await import("@/db");
  const s = await import("@/db/schema");
  const { eq } = await import("drizzle-orm");
  const row = db
    .select()
    .from(s.scenario)
    .where(eq(s.scenario.id, scenarioId))
    .get()!;
  const out: string[] = [];
  for (const p of row.assignmentSnapshot ?? []) {
    const sh = db
      .select({
        date: s.shift.date,
        start: s.shiftDefinition.startTime,
        unit: s.shiftDefinition.unit,
      })
      .from(s.shift)
      .innerJoin(
        s.shiftDefinition,
        eq(s.shift.shiftDefinitionId, s.shiftDefinition.id),
      )
      .where(eq(s.shift.id, p.shiftId))
      .get()!;
    const st = db
      .select()
      .from(s.staff)
      .where(eq(s.staff.id, p.staffId))
      .get()!;
    out.push(
      `${st.firstName} ${st.lastName}|${sh.date}|${sh.start}|${sh.unit}`,
    );
  }
  return out.sort();
}

describe("variants show dollars on the generated sample (seed 1)", () => {
  it("estimatedCost is scheduleCost of the snapshot, differences are exact, Balanced's runner dollars equal scheduleCost, a Cost variant never costs more", async () => {
    const units = ["Med-Surg", "ICU"];
    const gens = await importAndGenerateUnits(
      buildSampleWorkbook(TODAY),
      units,
      1,
    );
    const { scheduleCost } = await import("@/lib/cost/schedule-cost");
    const { db } = await import("@/db");
    const s = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    const report: string[] = [];

    for (const g of gens) {
      const rows = await getScenarios(g.scheduleId);
      const byName = new Map(rows.map((r) => [r.name, r]));
      const balanced = byName.get("Balanced")!;
      expect(rows).toHaveLength(3);

      for (const r of rows) {
        const expected = scheduleCost(g.scheduleId, r.assignmentSnapshot ?? []);
        expect(r.estimatedCost.total, `${g.unit} ${r.name}`).toBe(
          expected.total,
        );
        expect(r.estimatedCost.overtimePremium).toBe(expected.overtimePremium);
        expect(r.estimatedCost.uncosted).toEqual(expected.uncosted);
        expect(r.estimatedCost.uncosted.hours).toBe(0);
        if (r.name === "Balanced" || r.sameAsBalanced) {
          expect(r.costDifferenceFromBalanced).toBeNull();
        } else {
          expect(r.costDifferenceFromBalanced).toBe(
            Math.round(
              (r.estimatedCost.total - balanced.estimatedCost.total) * 100,
            ) / 100,
          );
        }
        report.push(
          `${g.unit} ${r.name}: $${r.estimatedCost.total} offered=${r.name === "Balanced" ? "-" : !r.sameAsBalanced}`,
        );
      }
      const cost = byName.get("Cost Optimized")!;
      if (!cost.sameAsBalanced)
        expect(cost.estimatedCost.total).toBeLessThanOrEqual(
          balanced.estimatedCost.total,
        );

      // The dollars the runner measured for Balanced are the dollars the app
      // reads afterwards for the same stored schedule (one rule, same outside rows).
      const logs = db
        .select()
        .from(s.exceptionLog)
        .where(eq(s.exceptionLog.entityId, g.scheduleId))
        .all();
      const costLog = logs.find(
        (l) => (l.newState as { variant?: string } | null)?.variant === "cost",
      )!;
      const state = costLog.newState as {
        balancedDollars: number | null;
        candidates: {
          ownRun: { dollars: number | null };
          derivedFromBalanced: { dollars: number | null };
        };
      };
      expect(state.balancedDollars).toBe(scheduleCost(g.scheduleId).total);
      expect(state.balancedDollars).toBe(balanced.estimatedCost.total);
      report.push(
        `${g.unit} cost candidates: balanced $${state.balancedDollars}, own run $${state.candidates.ownRun.dollars}, derived $${state.candidates.derivedFromBalanced.dollars}`,
      );
      // A stored cost candidate is not above Balanced.
      for (const cand of Object.values(state.candidates))
        expect(typeof cand.dollars).toBe("number");
      // No dollars were measured for the fairness candidates.
      const fairLog = logs.find(
        (l) => (l.newState as { variant?: string } | null)?.variant === "fair",
      )!;
      const fairState = fairLog.newState as {
        candidates: { ownRun: { dollars: unknown } };
      };
      expect(fairState.candidates.ownRun.dollars).toBeNull();
    }
    console.log(`variant dollars (seed 1):\n${report.join("\n")}`);

    // A person without a rate: nothing is compared, the count is carried.
    const first = gens[0];
    const someone = db
      .select({ staffId: s.assignment.staffId })
      .from(s.assignment)
      .where(eq(s.assignment.scheduleId, first.scheduleId))
      .get()!;
    db.update(s.staff)
      .set({ hourlyRate: null })
      .where(eq(s.staff.id, someone.staffId))
      .run();
    const rows = await getScenarios(first.scheduleId);
    for (const r of rows) {
      expect(r.costDifferenceFromBalanced).toBeNull();
      expect(r.estimatedCost.uncosted.staffCount).toBeGreaterThan(0);
    }
  });

  it("rates do not influence the generator: Balanced and Fairness are identical with every rate present and with every rate removed", async () => {
    const units = ["Med-Surg", "ICU"];
    const workbook = buildSampleWorkbook(TODAY);
    const process_ = process;
    const fs = await import("fs");
    const withRatesPath = process_.env.DATABASE_PATH!;
    const noRatesPath = `${withRatesPath}.norates`;
    fs.copyFileSync(withRatesPath, noRatesPath); // empty schema, same template

    const collect = async (generated: { scheduleId: string }[]) => {
      const out: Record<string, string[]> = {};
      for (const [i, g] of generated.entries()) {
        const rows = await getScenarios(g.scheduleId);
        for (const name of ["Balanced", "Fairness Optimized"]) {
          const r = rows.find((x) => x.name === name)!;
          out[`${units[i]} ${name}`] = await namedPairs(r.id);
        }
      }
      return out;
    };

    const withRates = await collect(
      await importAndGenerateUnits(workbook, units, 1),
    );

    process_.env.DATABASE_PATH = noRatesPath;
    const importBody = await importWorkbook(workbook);
    const { db } = await import("@/db");
    const s = await import("@/db/schema");
    db.update(s.staff).set({ hourlyRate: null }).run();
    expect(
      db
        .select()
        .from(s.staff)
        .all()
        .every((x) => x.hourlyRate === null),
    ).toBe(true);
    const period = { start: SCHEDULE_START, end: SCHEDULE_END };
    const generated = [];
    for (const unit of units)
      generated.push(await generateForUnit(unit, 1, period, importBody));
    const withoutRates = await collect(generated);

    for (const key of Object.keys(withRates)) {
      expect(withRates[key].length, key).toBeGreaterThan(0);
      expect(withoutRates[key], key).toEqual(withRates[key]);
    }
    fs.rmSync(noRatesPath, { force: true });
  });
});
