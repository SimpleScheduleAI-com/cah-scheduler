/**
 * Task 3 of Stage 3 (dollars), and the two-card design: each card shows its
 * estimated cost, and the Cost row is never offered unless it costs at least
 * $50 less than the Fairness row.
 *
 *  - pure: the dollar condition of pickCheapest (and the rule without dollars,
 *    isCheaperByScore), the wording of the card's cost lines, the difference
 *    from Fairness Optimized;
 *  - the list route on the generated two-unit sample (seed 1): estimatedCost is
 *    scheduleCost of the stored snapshot, the dollars the runner measured for
 *    the Fairness pick equal scheduleCost of the stored schedule, every build
 *    is measured in dollars, and a Cost row that is offered costs at least $50
 *    less than the Fairness row;
 *  - rates must not influence the builds that do not use them: with every rate
 *    present and with every rate removed, the baseline and the two Fairness
 *    builds are the same.
 */
import { describe, it, expect, vi } from "vitest";
import { authorize } from "@/lib/auth/roles";
import { buildSampleWorkbook } from "@/lib/demo/sample-hospital";
import {
  costDifferenceFromFairness,
  eligiblePool,
  pickCheapest,
  type CandidateMeasure,
  type PoolCandidate,
} from "@/lib/scenarios/variants";
import { stepValue, FAIRNESS_STEPS } from "@/lib/scenarios/fairness-order";
import {
  costDifferenceLine,
  costlierAtTodaysRatesLine,
  estimatedCostLine,
  formatDollars,
  scheduleNowLine,
} from "@/lib/cost/format";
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
  staffOvertime: 4,
  chargeOvertime: 0,
  agency: 0,
  chargeCovered: 20,
  supervisorCovered: 10,
  weekendScore: 0.2,
  preferenceScore: 0.03,
  preferenceMisses: 75,
};

/** The same six figures for everybody: only dollars and cost scores differ here. */
const sameFigures = {
  staffOvertime: 4,
  mostOvertime: { count: 1, staffIds: ["n1"] },
  mostUnmetPreferences: { count: 3, staffIds: ["n1"] },
  unmetPreferences: 75,
  mostWeekendShifts: { count: 4, staffIds: ["n1"] },
  regularWeekendShifts: 40,
};

/**
 * One unmet preference more than `sameFigures`: strictly behind it on the
 * fairness order. Without dollars a Cost pick must be (the guarantee).
 */
const lessFair = { ...sameFigures, unmetPreferences: 76 };

/** Coverage and contract equal for everybody: only dollars and cost scores differ here. */
const covered = {
  shortByRole: { rn: 0, lvn: 0, cna: 0, anyRole: 0 },
  chargeMissing: 0,
  supervisorMissing: 0,
  belowContract: {} as Record<string, number>,
  contractHours: {} as Record<string, { hours: number; target: number }>,
};

let built = 0;
/** A pool member with its own pairs; the Fairness pick when `source` is the baseline. */
const build = (
  over: Partial<PoolCandidate>,
  source: PoolCandidate["source"] = "cost own run",
): PoolCandidate => ({
  ...base,
  source,
  figures: sameFigures,
  costScore: 0.4,
  pairsKey: `pairs-${built++}`,
  ...covered,
  ...over,
});

describe("pickCheapest: the dollar condition", () => {
  it("refuses a cost candidate that is better on the cost score and $1 dearer", () => {
    const fairest = build({ dollars: 100_000 }, "baseline");
    const candidate = build({ costScore: 0.3, dollars: 100_001 });
    expect(pickCheapest([fairest, candidate], fairest)).toBeNull();
  });
  it("refuses one a single cent dearer, equal dollars and one under $50 cheaper; accepts $50 cheaper", () => {
    const fairest = build({ dollars: 100_000 }, "baseline");
    const offered = (dollars: number) =>
      pickCheapest([fairest, build({ dollars })], fairest) !== null;
    expect(offered(100_000.01)).toBe(false);
    expect(offered(100_000)).toBe(false);
    expect(offered(99_950.01)).toBe(false);
    expect(offered(99_950)).toBe(true);
    expect(offered(90_000)).toBe(true);
  });
  it("compares in whole cents (float noise is not a difference)", () => {
    const fairest = build({ dollars: 100_000 }, "baseline");
    const candidate = build({ dollars: 99_950.00000000001 });
    expect(pickCheapest([fairest, candidate], fairest)).toBe(candidate);
  });
  it("skips the dollars when any member has none: the old rule on the cost score, for a build strictly less fair", () => {
    const better = { costScore: 0.3, figures: lessFair };
    // The Fairness pick without dollars: a dearer candidate with a better
    // cost score is cheaper by the old rule.
    const unpriced = build({}, "baseline");
    const c1 = build({ ...better, dollars: 5 });
    expect(pickCheapest([unpriced, c1], unpriced)).toBe(c1);
    const nullDollars = build({ dollars: null }, "baseline");
    expect(pickCheapest([nullDollars, c1], nullDollars)).toBe(c1);
    // A candidate without dollars against a priced Fairness pick: the same.
    const priced = build({ dollars: 1 }, "baseline");
    const c2 = build({ ...better, dollars: null });
    expect(pickCheapest([priced, c2], priced)).toBe(c2);
    const c3 = build({ ...better });
    expect(pickCheapest([priced, c3], priced)).toBe(c3);
    // Not a better score: not cheaper.
    expect(
      pickCheapest(
        [unpriced, build({ dollars: 5, figures: lessFair })],
        unpriced,
      ),
    ).toBe(null);
    // As fair as the Fairness pick on all six: never offered, even with the
    // better cost score.
    expect(
      pickCheapest([unpriced, build({ costScore: 0.3, dollars: 5 })], unpriced),
    ).toBe(null);
  });
});

describe("pickCheapest with dollars, over the pool", () => {
  it("skips a dearer candidate and takes the other; none left gives null", () => {
    const fairest = build({ dollars: 1000 }, "baseline");
    const dear = build({ dollars: 1200, costScore: 0.1 });
    const fine = build({ dollars: 900, costScore: 0.3 });
    expect(pickCheapest([fairest, dear, fine], fairest)).toBe(fine);
    expect(
      pickCheapest([fairest, dear, build({ dollars: 1001 })], fairest),
    ).toBeNull();
  });
  it("a cheaper candidate is offered even with more overtime and agency, never with fewer places", () => {
    const fairest = build({ dollars: 1000 }, "baseline");
    const cheaper = build({
      dollars: 900,
      overtime: 9,
      staffOvertime: 9,
      agency: 2,
    });
    expect(pickCheapest(eligiblePool([fairest, cheaper]), fairest)).toBe(
      cheaper,
    );
    // More places short: not in the pool, so never offered.
    const fewer = build({
      dollars: 900,
      shortByRole: { rn: 1, lvn: 0, cna: 0, anyRole: 0 },
    });
    expect(pickCheapest(eligiblePool([fairest, fewer]), fairest)).toBeNull();
  });
  it("without dollars the choice is the lower cost score among the builds strictly less fair", () => {
    const fairest = build({}, "baseline");
    const a = build({ costScore: 0.1, figures: lessFair });
    const b = build({ costScore: 0.3, figures: lessFair });
    expect(pickCheapest([fairest, a, b], fairest)).toBe(a);
    expect(pickCheapest([fairest, b, a], fairest)).toBe(a);
  });
});

describe("the card's cost lines", () => {
  it("costDifferenceLine", () => {
    expect(costDifferenceLine(null)).toBeNull();
    expect(costDifferenceLine(-1240)).toBe(
      "$1,240 less than Fairness Optimized",
    );
    expect(costDifferenceLine(1240.4)).toBe(
      "$1,240 more than Fairness Optimized",
    );
    expect(costDifferenceLine(0)).toBe("Same cost as Fairness Optimized");
    expect(costDifferenceLine(0.4)).toBe("Same cost as Fairness Optimized");
    expect(costDifferenceLine(-0.49)).toBe("Same cost as Fairness Optimized");
    expect(costDifferenceLine(-0.5)).toBe("$1 less than Fairness Optimized");
    expect(costDifferenceLine(1234567)).toBe(
      "$1,234,567 more than Fairness Optimized",
    );
  });
  it("estimatedCostLine says the figure is as generated", () => {
    const some = { total: 12480, overtimePremium: 0 };
    expect(
      estimatedCostLine({ ...some, uncosted: { staffCount: 0, hours: 0 } }),
    ).toBe("Estimated cost as generated $12,480");
    expect(
      estimatedCostLine({ ...some, uncosted: { staffCount: 2, hours: 30 } }),
    ).toBe("Estimated cost as generated $12,480");
    expect(
      estimatedCostLine({
        total: 0,
        uncosted: { staffCount: 3, hours: 120 },
      }),
    ).toBe("Estimated cost: add hourly rates on the Staff page");
  });
  it("an empty or legacy snapshot (nothing costed, nothing uncosted) shows a dash, not $0", () => {
    expect(
      estimatedCostLine({
        total: 0,
        uncosted: { staffCount: 0, hours: 0 },
      }),
    ).toBe("Estimated cost as generated —");
  });
  it("scheduleNowLine: a second line when the schedule now costs $1 or more different", () => {
    const gen = { total: 137_136, uncosted: { staffCount: 0, hours: 0 } };
    expect(
      scheduleNowLine({ total: 137_616, uncosted: gen.uncosted }, gen),
    ).toBe(
      "The schedule now costs $137,616 (it has changed since it was generated).",
    );
    expect(
      scheduleNowLine({ total: 136_000.5, uncosted: gen.uncosted }, gen),
    ).toBe(
      "The schedule now costs $136,001 (it has changed since it was generated).",
    );
    expect(
      scheduleNowLine({ total: 137_136.9, uncosted: gen.uncosted }, gen),
    ).toBeNull();
    expect(scheduleNowLine({ ...gen }, gen)).toBeNull();
  });
  it("scheduleNowLine: nothing when either side is missing or the snapshot is empty", () => {
    const gen = { total: 100, uncosted: { staffCount: 0, hours: 0 } };
    const empty = { total: 0, uncosted: { staffCount: 0, hours: 0 } };
    expect(scheduleNowLine(null, gen)).toBeNull();
    expect(scheduleNowLine(undefined, gen)).toBeNull();
    expect(scheduleNowLine(gen, empty)).toBeNull();
  });
  it("costlierAtTodaysRatesLine: only for a difference above zero", () => {
    expect(costlierAtTodaysRatesLine(48)).toBe(
      "It costs more than Fairness Optimized at today's rates. Generate again to re-check.",
    );
    expect(costlierAtTodaysRatesLine(0.4)).toBeNull();
    expect(costlierAtTodaysRatesLine(0)).toBeNull();
    expect(costlierAtTodaysRatesLine(-12)).toBeNull();
    expect(costlierAtTodaysRatesLine(null)).toBeNull();
  });
});

describe("costDifferenceFromFairness", () => {
  const c = (total: number, hours = 0) => ({
    total,
    uncosted: { staffCount: hours > 0 ? 1 : 0, hours },
  });
  it("is this total minus the Fairness row's, in cents, for an offered Cost row", () => {
    expect(costDifferenceFromFairness(true, c(10_000.1), c(10_000.3))).toBe(
      -0.2,
    );
    expect(costDifferenceFromFairness(true, c(500), c(400))).toBe(100);
  });
  it("is null when not offered, or when either side has uncosted hours, or the Fairness row is missing", () => {
    expect(costDifferenceFromFairness(false, c(1), c(2))).toBeNull();
    expect(costDifferenceFromFairness(true, c(1, 5), c(2))).toBeNull();
    expect(costDifferenceFromFairness(true, c(1), c(2, 5))).toBeNull();
    expect(costDifferenceFromFairness(true, c(1), null)).toBeNull();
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
  notOffered: boolean;
  legacy: boolean;
  assignmentSnapshot: { shiftId: string; staffId: string }[] | null;
  estimatedCost: {
    total: number;
    overtimePremium: number;
    uncosted: { staffCount: number; hours: number };
  };
  costDifferenceFromFairness: number | null;
  status: string;
  scheduleCostNow: {
    total: number;
    uncosted: { staffCount: number; hours: number };
  };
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
  it("estimatedCost is scheduleCost of the snapshot, the runner's dollars for the Fairness pick equal scheduleCost, every build is measured in dollars, an offered Cost row is at least $50 cheaper", async () => {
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
      const fair = byName.get("Fairness Optimized")!;
      const cost = byName.get("Cost Optimized")!;
      expect(rows).toHaveLength(2);

      for (const r of rows) {
        const expected = scheduleCost(g.scheduleId, r.assignmentSnapshot ?? []);
        expect(r.estimatedCost.total, `${g.unit} ${r.name}`).toBe(
          expected.total,
        );
        expect(r.estimatedCost.overtimePremium).toBe(expected.overtimePremium);
        expect(r.estimatedCost.uncosted).toEqual(expected.uncosted);
        expect(r.estimatedCost.uncosted.hours).toBe(0);
        expect(r.legacy, `${g.unit} ${r.name}: a run now is not legacy`).toBe(
          false,
        );
        report.push(
          `${g.unit} ${r.name}: $${r.estimatedCost.total} offered=${r.name === "Fairness Optimized" ? "-" : !r.notOffered}`,
        );
      }
      // The Fairness row is the reference: no difference. The Cost row shows
      // this total minus the Fairness row's, in cents, when it is offered, and
      // none when it is not.
      expect(fair.costDifferenceFromFairness).toBeNull();
      if (cost.notOffered) expect(cost.costDifferenceFromFairness).toBeNull();
      else
        expect(cost.costDifferenceFromFairness).toBe(
          Math.round(
            (cost.estimatedCost.total - fair.estimatedCost.total) * 100,
          ) / 100,
        );

      const logs = db
        .select()
        .from(s.exceptionLog)
        .where(eq(s.exceptionLog.entityId, g.scheduleId))
        .all();
      const costLog = logs.find(
        (l) => (l.newState as { variant?: string } | null)?.variant === "cost",
      )!;
      const costState = costLog.newState as {
        offered: boolean;
        dollars: number | null;
        fairnessDollars: number | null;
      };
      // An offered Cost row costs at least $50 less than the Fairness row.
      if (costState.offered)
        expect(
          fair.estimatedCost.total - cost.estimatedCost.total,
        ).toBeGreaterThanOrEqual(50);

      // The dollars the runner measured for the Fairness pick are the dollars
      // the app reads afterwards for the same stored schedule (one rule, same
      // outside rows). Like with like: the runner measured them at job time,
      // with the outside rows that existed then. A unit generated earlier has
      // since gained the later unit's rows as outside hours, so the read-time
      // cost can differ for it; the unit generated last has seen everything
      // the read sees.
      if (g === gens[gens.length - 1]) {
        expect(costState.fairnessDollars).toBe(
          scheduleCost(g.scheduleId).total,
        );
        expect(costState.fairnessDollars).toBe(fair.estimatedCost.total);
      } else {
        expect(typeof costState.fairnessDollars).toBe("number");
      }
      // Every build was measured in dollars, the Fairness builds included
      // (since the two-card design all five are, so a tie on all six figures
      // can go to the cheaper).
      const fairLog = logs.find(
        (l) => (l.newState as { variant?: string } | null)?.variant === "fair",
      )!;
      const fairState = fairLog.newState as {
        candidates: Record<string, { dollars: number | null }>;
      };
      expect(Object.keys(fairState.candidates)).toHaveLength(5);
      for (const [source, c] of Object.entries(fairState.candidates))
        expect(typeof c.dollars, source).toBe("number");
      report.push(
        `${g.unit} builds: ${Object.entries(fairState.candidates)
          .map(([k, c]) => `${k} $${c.dollars}`)
          .join(", ")}`,
      );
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
      expect(r.costDifferenceFromFairness).toBeNull();
      expect(r.estimatedCost.uncosted.staffCount).toBeGreaterThan(0);
    }
  });

  it("rates do not influence the builds that do not use them: the baseline and both Fairness builds are the same with every rate present and with every rate removed", async () => {
    const units = ["Med-Surg", "ICU"];
    const workbook = buildSampleWorkbook(TODAY);
    const process_ = process;
    const fs = await import("fs");
    const withRatesPath = process_.env.DATABASE_PATH!;
    const noRatesPath = `${withRatesPath}.norates`;
    fs.copyFileSync(withRatesPath, noRatesPath); // empty schema, same template

    // Each rate-free build, as the audit entry records it: its counts, its
    // unrounded scores and the six figure values (staff ids differ between
    // databases, so the values only). Dollars are left out: without rates
    // there are none.
    const RATE_FREE = ["baseline", "fairness own run", "fairness derived"];
    const collect = async (generated: { scheduleId: string }[]) => {
      const { db } = await import("@/db");
      const s = await import("@/db/schema");
      const { eq } = await import("drizzle-orm");
      const out: Record<string, unknown> = {};
      const written: Record<string, { source: string; pairs: string[] }> = {};
      for (const [i, g] of generated.entries()) {
        const fairLog = db
          .select()
          .from(s.exceptionLog)
          .where(eq(s.exceptionLog.entityId, g.scheduleId))
          .all()
          .find(
            (l) =>
              (l.newState as { variant?: string } | null)?.variant === "fair",
          )!;
        const state = fairLog.newState as {
          storedCandidate: string;
        };
        const fairRow = db
          .select()
          .from(s.scenario)
          .where(eq(s.scenario.scheduleId, g.scheduleId))
          .all()
          .find((r) => r.name === "Fairness Optimized")!;
        written[units[i]] = {
          source: state.storedCandidate,
          pairs: await namedPairs(fairRow.id),
        };
        const candidates = (
          fairLog.newState as {
            candidates: Record<
              string,
              {
                figures: import("@/lib/scenarios/fairness-order").FairnessFigures;
                dollars: number | null;
                inPool: boolean;
              } & Record<string, unknown>
            >;
          }
        ).candidates;
        for (const source of RATE_FREE) {
          const { figures, ...rest } = candidates[source];
          const kept: Record<string, unknown> = { ...rest };
          delete kept.dollars;
          delete kept.inPool;
          out[`${units[i]} ${source}`] = {
            ...kept,
            steps: FAIRNESS_STEPS.map((step) => stepValue(figures, step)),
          };
        }
      }
      return { out, written };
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

    expect(Object.keys(withRates.out)).toHaveLength(6);
    for (const key of Object.keys(withRates.out)) {
      expect(
        (withRates.out[key] as { assignmentCount: number }).assignmentCount,
        key,
      ).toBeGreaterThan(0);
      expect(withoutRates.out[key], key).toEqual(withRates.out[key]);
    }
    // When both runs write the same rate-free build as the Fairness pick, the
    // Fairness rows hold the same schedule, pair for pair (by name, date,
    // start and unit). (Without rates the pick has no dollars to break a tie
    // on all six figures, so it may be another build of the same figures.)
    for (const unit of units) {
      const a = withRates.written[unit];
      const b = withoutRates.written[unit];
      console.log(
        `rates test, ${unit}: Fairness pick ${a.source} with rates, ${b.source} without`,
      );
      expect(a.pairs.length, unit).toBeGreaterThan(0);
      if (a.source === b.source && RATE_FREE.includes(a.source))
        expect(b.pairs, unit).toEqual(a.pairs);
    }
    fs.rmSync(noRatesPath, { force: true });
  });
});

describe("the card says what its figure is", () => {
  it("every variant carries what the schedule costs now; the active card shows a second line once the schedule has changed", async () => {
    const [gen] = await importAndGenerateUnits(
      buildSampleWorkbook(TODAY),
      ["Med-Surg"],
      1,
    );
    const { scheduleCost } = await import("@/lib/cost/schedule-cost");
    const { db } = await import("@/db");
    const s = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");

    const before = await getScenarios(gen.scheduleId);
    const nowTotal = scheduleCost(gen.scheduleId).total;
    for (const r of before) {
      expect(r.scheduleCostNow.total, r.name).toBe(nowTotal);
      expect(r.scheduleCostNow.uncosted).toEqual(
        scheduleCost(gen.scheduleId).uncosted,
      );
    }
    const active = before.find((r) => r.status === "selected")!;
    expect(active).toBeDefined();
    // Nothing has changed since generation: no second line.
    expect(scheduleNowLine(active.scheduleCostNow, active.estimatedCost)).toBe(
      null,
    );

    // A call-out: someone stops working a shift, and the schedule costs less now.
    const one = db
      .select()
      .from(s.assignment)
      .where(eq(s.assignment.scheduleId, gen.scheduleId))
      .get()!;
    db.update(s.assignment)
      .set({ status: "called_out" })
      .where(eq(s.assignment.id, one.id))
      .run();
    const after = await getScenarios(gen.scheduleId);
    const activeAfter = after.find((r) => r.status === "selected")!;
    expect(activeAfter.estimatedCost.total).toBe(active.estimatedCost.total); // as generated
    expect(activeAfter.scheduleCostNow.total).toBeLessThan(
      active.estimatedCost.total - 1,
    );
    expect(
      scheduleNowLine(activeAfter.scheduleCostNow, activeAfter.estimatedCost),
    ).toBe(
      `The schedule now costs ${formatDollars(activeAfter.scheduleCostNow.total)} (it has changed since it was generated).`,
    );
  });
});

describe("dollars decide which Cost candidate is offered, on two real generated schedules", () => {
  it("a candidate that is dearer at the rates is not offered; with the rates swapped the same candidate is", async () => {
    // The runner is one long job, so a dearer Cost candidate cannot be steered
    // out of it in a few lines. Instead: two different real schedules for the
    // same dates (Med-Surg, seed 1 and seed 2), their real overtime and agency
    // counts, and their dollars by the one cost rule under two sets of rates.
    // (hoursOf / dollarsOf below read only these generated rows.)
    // Coverage measures and scores are equal / better by construction, so the
    // dollars are the only thing that can refuse the candidate.
    const workbook = buildSampleWorkbook(TODAY);
    const [gen] = await importAndGenerateUnits(workbook, ["Med-Surg"], 1);
    const { db } = await import("@/db");
    const s = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    const { laborCost } = await import("@/lib/cost/labor-cost");
    const { isWorkingStatus } = await import("@/lib/staffing/load");

    const staffRows = new Map(
      db
        .select()
        .from(s.staff)
        .all()
        .map((p) => [p.id, p]),
    );
    const readSchedule = () =>
      db
        .select({
          staffId: s.assignment.staffId,
          status: s.assignment.status,
          isOvertime: s.assignment.isOvertime,
          date: s.shift.date,
          startTime: s.shiftDefinition.startTime,
          durationHours: s.shiftDefinition.durationHours,
          shiftType: s.shiftDefinition.shiftType,
        })
        .from(s.assignment)
        .innerJoin(s.shift, eq(s.assignment.shiftId, s.shift.id))
        .innerJoin(
          s.shiftDefinition,
          eq(s.shift.shiftDefinitionId, s.shiftDefinition.id),
        )
        .where(eq(s.assignment.scheduleId, gen.scheduleId))
        .all()
        .filter((r) => isWorkingStatus(r.status));

    const runA = readSchedule();
    await generateForUnit(
      "Med-Surg",
      2,
      { start: SCHEDULE_START, end: SCHEDULE_END },
      gen.importBody,
      gen.scheduleId,
    );
    const runB = readSchedule();
    expect(runA.length).toBeGreaterThan(0);
    expect(runB.length).toBeGreaterThan(0);

    type Rows = ReturnType<typeof readSchedule>;
    const overtimeOf = (rows: Rows) => rows.filter((r) => r.isOvertime).length;
    const agencyOf = (rows: Rows) =>
      rows.filter((r) => staffRows.get(r.staffId)?.employmentType === "agency")
        .length;
    const agencyOvertimeOf = (rows: Rows) =>
      rows.filter(
        (r) =>
          r.isOvertime && staffRows.get(r.staffId)?.employmentType === "agency",
      ).length;
    const hoursOf = (rows: Rows) => {
      const m = new Map<string, number>();
      for (const r of rows)
        m.set(r.staffId, (m.get(r.staffId) ?? 0) + r.durationHours);
      return m;
    };
    const dollarsOf = (rows: Rows, rate: (staffId: string) => number) =>
      laborCost(
        rows.map((r) => ({
          staffId: r.staffId,
          date: r.date,
          startTime: r.startTime,
          durationHours: r.durationHours,
          own: true,
          costed: r.shiftType !== "on_call",
        })),
        new Map(
          [...staffRows.values()].map((p) => [
            p.id,
            {
              hourlyRate: rate(p.id),
              role: p.role,
              employmentType: p.employmentType,
            },
          ]),
        ),
      ).total;

    // The two runs have the same hours for every nurse (hours are levelled), so
    // by themselves they cost the same at any rates. Make the candidate differ
    // the way a real Cost candidate does, in who works: in the second run, two of
    // one regular nurse's shifts are worked by another (a hand change; only the
    // dollars are under test here, so hard rules are not rechecked).
    const regular = (id: string) =>
      ["full_time", "part_time"].includes(
        staffRows.get(id)?.employmentType ?? "",
      );
    const people = [...hoursOf(runB).keys()].filter(regular);
    const from = people[0];
    const to = people[1];
    expect(from).toBeDefined();
    expect(to).toBeDefined();
    let moved = 0;
    const candidateRows: Rows = runB.map((r) =>
      r.staffId === from && moved++ < 2 ? { ...r, staffId: to } : r,
    );
    const balancedRows = runA;
    // The rule without dollars (isCheaperByScore) holds: the real overtime and
    // agency counts of the candidate are no higher than Balanced's.
    expect(overtimeOf(candidateRows)).toBeLessThanOrEqual(
      overtimeOf(balancedRows),
    );
    expect(agencyOf(candidateRows)).toBeLessThanOrEqual(agencyOf(balancedRows));
    console.log(
      `dollars-decide fixture: candidate OT ${overtimeOf(candidateRows)} agency ${agencyOf(candidateRows)}, balanced OT ${overtimeOf(balancedRows)} agency ${agencyOf(balancedRows)}`,
    );

    // Rates X: the nurse who gained the shifts is paid $200, everyone else $20,
    // so the candidate is dearer. Rates Y: the nurse who lost them is paid $200,
    // so the same candidate is cheaper.
    const dearerCandidate = (id: string) => (id === to ? 200 : 20);
    const cheaperCandidate = (id: string) => (id === from ? 200 : 20);

    const measure = (
      rows: Rows,
      rate: (id: string) => number,
      costScore: number,
      source: PoolCandidate["source"],
    ): PoolCandidate => ({
      source,
      // The candidate is strictly less fair than the Fairness pick (one more
      // unmet preference), so only dollars and cost scores decide here.
      figures: source === "baseline" ? sameFigures : lessFair,
      pairsKey: source,
      placesFilled: 100,
      chargeCovered: 20,
      supervisorCovered: 10,
      overtime: overtimeOf(rows),
      staffOvertime: overtimeOf(rows) - agencyOvertimeOf(rows),
      chargeOvertime: 0,
      agency: agencyOf(rows),
      weekendScore: 0.2,
      preferenceScore: 0.03,
      preferenceMisses: 75,
      costScore,
      dollars: dollarsOf(rows, rate),
      ...covered,
    });

    // The Fairness pick plays the first run, the candidate the second.
    // Rates X: the candidate is dearer.
    const fairestX = measure(balancedRows, dearerCandidate, 0.4, "baseline");
    const candidateX = measure(
      candidateRows,
      dearerCandidate,
      0.2,
      "cost own run",
    );
    expect(candidateX.dollars!).toBeGreaterThan(fairestX.dollars!);
    expect(pickCheapest([fairestX, candidateX], fairestX)).toBeNull();
    // The dollars are what refuses it: take them away and it is offered.
    const unpricedX = { ...fairestX, dollars: null };
    expect(
      pickCheapest([unpricedX, { ...candidateX, dollars: null }], unpricedX),
    ).not.toBeNull();

    // Rates Y (swapped): the same candidate is cheaper and is offered.
    const fairestY = measure(balancedRows, cheaperCandidate, 0.4, "baseline");
    const candidateY = measure(
      candidateRows,
      cheaperCandidate,
      0.2,
      "cost own run",
    );
    expect(candidateY.dollars!).toBeLessThan(fairestY.dollars!);
    expect(pickCheapest([fairestY, candidateY], fairestY)).toEqual(candidateY);
  });
});
