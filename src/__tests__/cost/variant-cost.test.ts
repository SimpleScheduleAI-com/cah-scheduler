/**
 * Task 3 of Stage 3 (dollars): each Schedule Variants card shows its estimated
 * cost, and the Cost variant is never offered when it costs more dollars than
 * Balanced.
 *
 *  - pure: the dollar condition in isCheaper / chooseCandidate, the wording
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
  isCheaper,
  type CandidateMeasure,
  type ChoosableCandidate,
} from "@/lib/scenarios/variants";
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
  goalScore: 0.4,
  weekendScore: 0.2,
  preferenceScore: 0.03,
  preferenceMisses: 75,
};

describe("isCheaper: the dollar condition", () => {
  it("refuses a cost candidate that is better on the cost score and $1 dearer", () => {
    const candidate = { ...base, goalScore: 0.3, dollars: 100_001 };
    expect(isCheaper(candidate, { ...base, dollars: 100_000 })).toBe(false);
  });
  it("refuses one a single cent dearer, equal dollars and one under $50 cheaper; accepts $50 cheaper", () => {
    const balanced = { ...base, dollars: 100_000 };
    expect(isCheaper({ ...base, dollars: 100_000.01 }, balanced)).toBe(false);
    expect(isCheaper({ ...base, dollars: 100_000 }, balanced)).toBe(false);
    expect(isCheaper({ ...base, dollars: 99_950.01 }, balanced)).toBe(false);
    expect(isCheaper({ ...base, dollars: 99_950 }, balanced)).toBe(true);
    expect(isCheaper({ ...base, dollars: 90_000 }, balanced)).toBe(true);
  });
  it("compares in whole cents (float noise is not a difference)", () => {
    const balanced = { ...base, dollars: 100_000 };
    expect(isCheaper({ ...base, dollars: 99_950.00000000001 }, balanced)).toBe(
      true,
    );
  });
  it("skips the dollars when either side is null or missing: the old rule on the cost score", () => {
    const better = { ...base, goalScore: 0.3 };
    expect(isCheaper({ ...better, dollars: 5 }, { ...base })).toBe(true);
    expect(
      isCheaper({ ...better, dollars: 5 }, { ...base, dollars: null }),
    ).toBe(true);
    expect(
      isCheaper({ ...better, dollars: null }, { ...base, dollars: 1 }),
    ).toBe(true);
    expect(isCheaper({ ...better }, { ...base, dollars: 1 })).toBe(true);
    // Not a better score: not cheaper.
    expect(isCheaper({ ...base, dollars: 5 }, { ...base })).toBe(false);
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
    expect(chooseCandidate(dear, fine, balanced, "cost")).toBe(fine);
    expect(
      chooseCandidate(dear, cand({ dollars: 1001 }), balanced, "cost"),
    ).toBeNull();
  });
  it("a cheaper candidate is offered even with more overtime and agency, never with fewer places", () => {
    const balanced = { ...base, dollars: 1000 };
    const cheaper = cand({
      dollars: 900,
      overtime: 9,
      staffOvertime: 9,
      agency: 2,
    });
    expect(chooseCandidate(cheaper, cheaper, balanced, "cost")).toBe(cheaper);
    const fewer = cand({ dollars: 900, placesFilled: 99 });
    expect(chooseCandidate(fewer, fewer, balanced, "cost")).toBeNull();
  });
  it("without dollars the choice is the lower cost score", () => {
    const a = cand({ goalScore: 0.1 });
    const b = cand({ goalScore: 0.3 });
    expect(chooseCandidate(a, b, base, "cost")).toBe(a);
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
      "It costs more than Balanced at today's rates. Generate again to re-check.",
    );
    expect(costlierAtTodaysRatesLine(0.4)).toBeNull();
    expect(costlierAtTodaysRatesLine(0)).toBeNull();
    expect(costlierAtTodaysRatesLine(-12)).toBeNull();
    expect(costlierAtTodaysRatesLine(null)).toBeNull();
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
      // Like with like: the runner measured Balanced's dollars at job time, with
      // the outside rows that existed then. A unit generated earlier has since
      // gained the later unit's rows as outside hours, so the read-time cost can
      // differ for it; the unit generated last has seen everything the read sees.
      if (g === gens[gens.length - 1]) {
        expect(state.balancedDollars).toBe(scheduleCost(g.scheduleId).total);
        expect(state.balancedDollars).toBe(balanced.estimatedCost.total);
      } else {
        expect(typeof state.balancedDollars).toBe("number");
      }
      report.push(
        `${g.unit} cost candidates: balanced $${state.balancedDollars}, own run $${state.candidates.ownRun.dollars}, derived $${state.candidates.derivedFromBalanced.dollars}`,
      );
      // Both Cost candidates were measured in dollars (that a dearer one is not
      // offered is tested below, where the dollars decide).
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
    // The no-dollars rule of isCheaper holds: the real overtime and agency counts
    // of the candidate are no higher than Balanced's.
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
      goalScore: number,
    ) => ({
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
      goalScore,
      changedPairs: 10,
      dollars: dollarsOf(rows, rate),
    });

    // Rates X: the candidate is dearer.
    const balancedX = measure(balancedRows, dearerCandidate, 0.4);
    const candidateX = measure(candidateRows, dearerCandidate, 0.2);
    expect(candidateX.dollars).toBeGreaterThan(balancedX.dollars);
    expect(
      chooseCandidate(candidateX, { ...candidateX }, balancedX, "cost"),
    ).toBeNull();
    // The dollars are what refuses it: take them away and it is offered.
    expect(
      chooseCandidate(
        { ...candidateX, dollars: null },
        { ...candidateX, dollars: null },
        { ...balancedX, dollars: null },
        "cost",
      ),
    ).not.toBeNull();

    // Rates Y (swapped): the same candidate is cheaper and is offered.
    const balancedY = measure(balancedRows, cheaperCandidate, 0.4);
    const candidateY = measure(candidateRows, cheaperCandidate, 0.2);
    expect(candidateY.dollars).toBeLessThan(balancedY.dollars);
    expect(
      chooseCandidate(candidateY, { ...candidateY }, balancedY, "cost"),
    ).toEqual(candidateY);
  });
});
