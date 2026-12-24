/**
 * The two rows of a generation run (design 2026-12-12, two cards), on the demo
 * sample with the real generation job and the real scenarios API:
 *  - the five builds are what they were before the job's writes moved (pin);
 *  - the Fairness row is the schedule written, selected, with no verdict; the
 *    Cost row carries its verdict (`offered`, and when it is false the
 *    `notOfferedReason`); an offered one covers as well as the best-covered build
 *    and is at least $50 cheaper; one that is not offered holds the Fairness
 *    row's schedule and scores;
 *  - the audit entries record the seeds, the build stored and every build;
 *  - with a nurse missing a rate no dollars decide a pick; when all five
 *    builds are the same schedule one card is offered and the Cost reason
 *    stored;
 *  - for a schedule generated before the two-card design (a row named
 *    Balanced), a row stored before the verdict existed (`offered` null) is
 *    judged from its stored scores and pairs, and the API says how many pairs
 *    an offered one changes of Balanced's.
 *
 * Scratch-database hooks and `importAndGenerate` come from ./sample-harness.
 */
import { describe, it, expect, vi } from "vitest";
import { buildSampleWorkbook } from "@/lib/demo/sample-hospital";
import {
  SCHEDULE_END,
  SCHEDULE_START,
  TODAY,
  generateForUnit,
  importAndGenerate,
  importWorkbook,
  trackHandle,
  useScratchDatabase,
} from "./sample-harness";

vi.setConfig({ testTimeout: 180_000 });

useScratchDatabase();

interface ScenarioRow {
  id: string;
  name: string;
  status: string;
  fairnessScore: number | null;
  costScore: number | null;
  preferenceScore: number | null;
  offered: boolean | null;
  notOfferedReason: string | null;
  estimatedCost: { total: number };
  notOffered: boolean;
  legacy: boolean;
  changedAssignments: number | null;
  fairnessAssignments: number | null;
  description: string | null;
  /** The Cost card's comparison with the Fairness card. */
  comparison: { decidingStep: string | null } | null;
  changes: unknown[] | null;
  assignmentSnapshot:
    | {
        shiftId: string;
        staffId: string;
        isChargeNurse: boolean;
        isOvertime: boolean;
      }[]
    | null;
}

async function getScenarios(scheduleId: string): Promise<ScenarioRow[]> {
  const route = await import("@/app/api/scenarios/route");
  const res = await route.GET(
    new Request(`http://localhost/api/scenarios?scheduleId=${scheduleId}`),
  );
  expect(res.status).toBe(200);
  return (await res.json()) as ScenarioRow[];
}

/**
 * The five builds of the default sample's Med-Surg schedule at base seed 1, as
 * the job recorded them on 2026-12-12 before the two-card change (when the
 * baseline was written to the schedule before the other four were built).
 * Recorded from the audit entries of that code; the same numbers must come out
 * of the job that writes nothing until the picks are made. A difference means
 * a build read the schedule's own written assignments. Re-recorded for 1.24.0
 * (2026-12-13), when every build began to end with breakWeekendRuns (which
 * since the 1.24.0 fix wave also trades a weekend shift for a weekend shift,
 * and the baseline runs it in rounds with its free exchanges): the Fairness
 * own run's unmet preferences 36 to 35 and weekend score 0.153 to 0.205; the
 * Cost own run's unmet 30 to 26 and weekend score 0.159 to 0.195; the two
 * derived builds' unmet 20 to 18 and weekend score 0.144 to 0.147 (they start
 * from the baseline, which changed). Counts, places and dollars unchanged.
 * Re-recorded for 1.25.0 (2026-12-13), when that step became the closing phase
 * (missed preferences first, then runs, then quick turnarounds): unmet
 * preferences, Fairness own run 35 to 4, fairness derived 18 to 2, Cost own
 * run 26 to 2, cost derived 18 to 3; weekend score (the spread of weekend
 * shifts, not in the fairness order) 0.205 to 0.221, 0.147 to 0.214, 0.195 to
 * 0.232, 0.147 to 0.181: swaps for preferences move weekend shifts within the
 * weekend-shift ceiling. Counts, places and dollars unchanged.
 * Re-recorded for 1.26.0 (2026-12-19, weekends counted as weekends and
 * worked as Saturday+Sunday pairs): dollars 137226 to 137190 (baseline and
 * both Cost builds: a pair moves differential hours between nurses); places,
 * overtime and agency unchanged. preferenceMisses (ordinary plus Saturday or
 * Sunday days off that gave way) Fairness own run 4 to 11, fairness derived
 * 2 to 10, Cost own run 2 to 15, cost derived 3 to 10: the days off give way
 * to pairs and the weekend limit (the founder's "Yes, give way"); ordinary
 * misses are pinned in closing-phase.test.ts. Weekend score (the spread of
 * weekend shifts, no longer in the fairness order) 0.221 to 0.338, 0.214 to
 * 0.405, 0.232 to 0.347, 0.181 to 0.405: pairs put two shifts on one nurse's
 * weekend, so shift counts spread wider while weekends worked even out.
 * Re-recorded for 1.33.0 (2026-12-23, the weekend trade, which leaves shifts
 * on a public holiday alone): weekend score Fairness own run 0.338 to 0.315,
 * fairness derived and cost derived 0.405 to 0.290, Cost own run 0.347 to
 * 0.258 (weekends spread more evenly); preferenceMisses 11 to 13, 10 to 7,
 * 10 to 7, 15 to 17: only Saturday or Sunday days off, which give way to it. Counts, places and dollars unchanged.
 * Re-recorded for 1.37.5 (2026-12-24, no weekend trade takes a week below
 * contract hours, so other trades are made; the same figures as in 1.35.2, when
 * the guard last held every trade): the two derived builds' preferenceMisses 7
 * to 6 and weekend score 0.290 to 0.295. The rest unchanged.
 */
const PINNED_BUILDS = {
  baseline: {
    assignmentCount: 378,
    dollars: 137190,
  },
  "fairness own run": {
    placesFilled: 378,
    overtime: 0,
    staffOvertime: 0,
    agency: 0,
    preferenceMisses: 13,
    weekendScore: 0.3152961942341856,
  },
  "fairness derived": {
    placesFilled: 378,
    overtime: 0,
    staffOvertime: 0,
    agency: 0,
    preferenceMisses: 6,
    weekendScore: 0.29504037918663845,
  },
  "cost own run": {
    placesFilled: 378,
    overtime: 0,
    staffOvertime: 0,
    agency: 0,
    preferenceMisses: 17,
    weekendScore: 0.25798406566788695,
    dollars: 137190,
  },
  "cost derived": {
    placesFilled: 378,
    overtime: 0,
    staffOvertime: 0,
    agency: 0,
    preferenceMisses: 6,
    weekendScore: 0.29504037918663845,
    dollars: 137190,
  },
};

describe("the five builds do not change when the job's writes move (pin)", () => {
  it("default sample, Med-Surg, base seed 1: each build's counts and dollars are what they were", async () => {
    const g = await importAndGenerate(
      buildSampleWorkbook(TODAY),
      "Med-Surg",
      1,
    );
    const { db } = await import("@/db");
    const { exceptionLog } = await import("@/db/schema");
    const states = db
      .select()
      .from(exceptionLog)
      .all()
      .filter(
        (e) =>
          e.action === "schedule_auto_generated" && e.entityId === g.scheduleId,
      )
      .map((e) => e.newState as Record<string, unknown>);
    type Summary = Record<string, number | null>;
    // Since the two-card design the first entry lists every build by source.
    const fair = states.find((s) => s.variant === "fair")!;
    const builds = fair.candidates as Record<string, Summary>;
    const pick = (s: Summary) => ({
      placesFilled: s.placesFilled,
      overtime: s.overtime,
      staffOvertime: s.staffOvertime,
      agency: s.agency,
      preferenceMisses: s.preferenceMisses,
      weekendScore: s.weekendScore,
    });
    const observed = {
      baseline: {
        assignmentCount: builds.baseline.assignmentCount,
        dollars: builds.baseline.dollars,
      },
      "fairness own run": pick(builds["fairness own run"]),
      "fairness derived": pick(builds["fairness derived"]),
      "cost own run": {
        ...pick(builds["cost own run"]),
        dollars: builds["cost own run"].dollars,
      },
      "cost derived": {
        ...pick(builds["cost derived"]),
        dollars: builds["cost derived"].dollars,
      },
    };
    console.log(`[pin] ${JSON.stringify(observed)}`);
    expect(observed).toEqual(PINNED_BUILDS);
  });
});

describe("two rows: the fairest, and the cheapest when it saves $50", () => {
  it("the two rows carry their verdicts: the Fairness row is the schedule, an offered Cost row is at least $50 cheaper and covers as well as the baseline, one that is not offered shows the Fairness row's schedule and scores and says why (seed 1)", async () => {
    const warn = vi.spyOn(console, "warn");
    const g = await importAndGenerate(
      buildSampleWorkbook(TODAY),
      "Med-Surg",
      1,
    );
    // No weekend sweep of the job runs into its iteration cap (each used to,
    // taking a swap and its reverse in turn).
    expect(
      warn.mock.calls
        .map((c) => String(c[0]))
        .filter((m) => m.includes("iteration cap")),
    ).toEqual([]);
    warn.mockRestore();
    const { shiftNeed } = await import("@/lib/staffing/need");
    const { computeCoverage } = await import("@/lib/staffing/coverage");
    const { countCoverFlags } =
      await import("@/lib/engine/scheduler/understaffed");
    const { buildSchedulerContext } = await import("@/lib/engine/scheduler");
    const schedulerContext = buildSchedulerContext(g.scheduleId);
    let rows = await getScenarios(g.scheduleId);
    const byName = new Map(rows.map((r) => [r.name, r]));
    const fairRow = byName.get("Fairness Optimized")!;
    expect(fairRow).toBeDefined();
    expect(byName.has("Balanced")).toBe(false);

    const measure = (row: ScenarioRow) => {
      const snap = row.assignmentSnapshot ?? [];
      let placesFilled = 0;
      for (const shift of g.ctx.shiftMap.values()) {
        if (shift.countsTowardStaffing === false) continue;
        const need = shiftNeed(shift, { unitConfig: g.ctx.unitConfig });
        const roles = snap
          .filter((a) => a.shiftId === shift.id)
          .map((a) => g.staffById.get(a.staffId)?.role ?? "");
        placesFilled += need.total - computeCoverage(roles, need).shortTotal;
      }
      // The shifts with a valid charge nurse and an RN supervisor, counted by
      // the runner's own test from the stored pairs.
      const drafts = snap.map((a) => {
        const sh = g.ctx.shiftMap.get(a.shiftId)!;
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
      const cover = countCoverFlags(drafts, schedulerContext);
      const agencyOf = (staffId: string) =>
        g.staffById.get(staffId)?.employmentType === "agency";
      return {
        placesFilled,
        chargeCovered: cover.chargeCovered,
        supervisorCovered: cover.supervisorCovered,
        overtime: snap.filter((a) => a.isOvertime).length,
        staffOvertime: snap.filter((a) => a.isOvertime && !agencyOf(a.staffId))
          .length,
        chargeOvertime: snap.filter((a) => a.isOvertime && a.isChargeNurse)
          .length,
        agency: snap.filter((a) => agencyOf(a.staffId)).length,
      };
    };

    // The audit entries: the first describes the Fairness pick and lists the
    // five builds; the second the Cost row.
    const { db } = await import("@/db");
    const { exceptionLog } = await import("@/db/schema");
    type Summary = {
      inPool: boolean;
      placesFilled: number;
      chargeCovered: number;
      supervisorCovered: number;
      weekendScore: number;
      figures: unknown;
    };
    const entries = db
      .select()
      .from(exceptionLog)
      .all()
      .filter((e) => e.action === "schedule_auto_generated")
      .map(
        (e) =>
          e.newState as {
            variant?: string;
            seeds?: Record<string, number>;
            storedCandidate?: string;
            offered?: boolean;
            notOfferedReason?: string | null;
            candidates?: Record<string, Summary>;
          } | null,
      );
    expect(entries).toHaveLength(2);
    // What the manager reads of the two entries (the dashboard shows them):
    // no build source in the text; the source stays in the details above.
    const descriptions = db
      .select()
      .from(exceptionLog)
      .all()
      .filter((e) => e.action === "schedule_auto_generated")
      .map((e) => e.description ?? "");
    expect(
      descriptions.find((d) => d.startsWith("Fairness Optimized")),
    ).toMatch(/^Fairness Optimized schedule auto-generated: \d+ assignments, /);
    expect(descriptions.find((d) => d.startsWith("Cost Optimized"))).toMatch(
      /^Cost Optimized (offered: \d+ assignments|not offered: [A-Z])/,
    );
    // No build source and no reason code: the code stays in the details.
    for (const d of descriptions) {
      expect(d).not.toMatch(
        /baseline|own run|derived|cost_no_premium|cost_forced_overtime|cost_none_cheaper/,
      );
    }
    const fairState = entries.find((e) => e?.variant === "fair")!;
    const costState = entries.find((e) => e?.variant === "cost")!;
    const baseline = fairState.candidates!.baseline;
    const base = measure(fairRow);
    expect(base.placesFilled).toBeGreaterThan(0);
    const pairKey = (r: ScenarioRow) =>
      (r.assignmentSnapshot ?? [])
        .map((a) => `${a.shiftId}|${a.staffId}`)
        .sort();

    // The Fairness row carries no verdict and covers as well as the baseline.
    expect(fairRow.offered).toBeNull();
    expect(fairRow.notOfferedReason).toBeNull();
    expect(fairRow.status).toBe("selected");
    expect(base.placesFilled).toBeGreaterThanOrEqual(baseline.placesFilled);
    expect(base.chargeCovered).toBeGreaterThanOrEqual(baseline.chargeCovered);
    expect(base.supervisorCovered).toBeGreaterThanOrEqual(
      baseline.supervisorCovered,
    );
    // Its lead says how it was chosen, then the coverage sentence.
    const { withoutCoverageSentence } =
      await import("@/lib/scenarios/variants");
    expect(withoutCoverageSentence(fairRow.description ?? "")).toBe(
      "The fairest of the schedules built: staff overtime first, then preferences, then weekends.",
    );

    const name = "Cost Optimized";
    const variant = byName.get(name);
    expect(variant, `${name} scenario is stored`).toBeDefined();
    const v = measure(variant!);
    // The verdict is stored.
    expect(typeof variant!.offered, `${name}: offered is stored`).toBe(
      "boolean",
    );
    if (variant!.offered) {
      expect(variant!.notOfferedReason, `${name}: no reason`).toBeNull();
      expect
        .soft(v.placesFilled, `${name}: places filled`)
        .toBeGreaterThanOrEqual(baseline.placesFilled);
      expect
        .soft(v.chargeCovered, `${name}: charge-covered shifts`)
        .toBeGreaterThanOrEqual(baseline.chargeCovered);
      expect
        .soft(v.supervisorCovered, `${name}: supervisor-covered shifts`)
        .toBeGreaterThanOrEqual(baseline.supervisorCovered);
      expect
        .soft(pairKey(variant!), `${name} offered: its own pairs`)
        .not.toEqual(pairKey(fairRow));
      expect
        .soft(
          fairRow.estimatedCost.total - variant!.estimatedCost.total,
          `${name}: at least $50 cheaper`,
        )
        .toBeGreaterThanOrEqual(50);
      // The lead, then the coverage sentence.
      expect
        .soft(
          withoutCoverageSentence(variant!.description ?? "x"),
          `${name} offered: description`,
        )
        .toBe("The cheapest of the schedules built.");
    } else {
      // Not offered: a known reason, and the Fairness row's own schedule and
      // scores. cost_below_contract is no longer produced (1.28.0: such a
      // build is offered with its cuts).
      expect(
        [
          "cost_no_premium",
          "cost_forced_overtime",
          "cost_none_cheaper",
          "cost_less_coverage",
        ],
        `${name}: reason is one of the known ones`,
      ).toContain(variant!.notOfferedReason);
      expect
        .soft(pairKey(variant!), `${name} not offered: same pairs`)
        .toEqual(pairKey(fairRow));
      for (const score of ["fairnessScore", "costScore"] as const)
        expect
          .soft(variant![score], `${name} not offered: ${score}`)
          .toBe(fairRow[score]);
      expect
        .soft(variant!.description, `${name} not offered: description`)
        .toBe("No better schedule was found for this goal.");
    }

    // On this sample at seed 1 the schedule written has no overtime and no
    // agency, so Cost has no premium to save and is not offered (one card).
    // 1.25.1 to 1.26.0 (2026-12-19): the reason was cost_below_contract (the
    // Fairness own run, $90 cheaper than the baseline then picked, gave James
    // Wilson 192 h against 204 h and was refused). Since 1.26.0 the Fairness
    // own run is the Fairness pick ($137,226); the other four builds cost
    // $137,190, $36 less, under the $50 a Cost card must save, and none is
    // refused. Before: cost_below_contract, refused "fairness own run".
    expect(base.overtime + base.agency).toBe(0);
    expect(variant!.offered).toBe(false);
    expect(variant!.notOfferedReason).toBe("cost_no_premium");
    expect(fairState.storedCandidate).toBe("fairness own run");
    expect(
      (costState as { refusedCandidate?: { source: string } | null })
        .refusedCandidate ?? null,
    ).toBeNull();

    // The audit entries record the three build seeds and the build stored.
    for (const key of ["baseline", "fairness", "cost"])
      expect(fairState.seeds?.[key], `seed of ${key}`).toEqual(
        expect.any(Number),
      );
    expect(costState.seeds).toEqual(fairState.seeds);
    const sources = [
      "baseline",
      "fairness own run",
      "fairness derived",
      "cost own run",
      "cost derived",
    ];
    expect(sources).toContain(fairState.storedCandidate);
    expect(sources).toContain(costState.storedCandidate);
    // A Cost row that is not offered stores the Fairness pick.
    expect(costState.storedCandidate === fairState.storedCandidate).toBe(
      !variant!.offered,
    );
    // The Cost entry carries the same verdict as the row.
    expect(costState.offered, "cost audit offered").toBe(variant!.offered);
    expect(costState.notOfferedReason, "cost audit reason").toBe(
      variant!.notOfferedReason,
    );
    // The own runs are always built and recorded, so neither can silently
    // stop being one of the builds.
    for (const own of ["fairness own run", "cost own run"])
      expect(fairState.candidates?.[own]?.figures, own).toBeDefined();
    // What this guards: the weekend sweep ends (while it did not, the
    // Fairness own run was 0.28 or more behind the baseline on weekend
    // fairness). Pinned since 1.24.0, when breaking runs of weekends began to
    // move weekend shifts in every build: on seed 1 the own run is 0.2049 and
    // the baseline 0.1467, a gap of 0.0582 (0.05 or less before 1.24.0). A
    // change here means the sweep or the run step changed: re-measure.
    // 1.25.0, the closing phase: own run 0.2214, baseline 0.2139, gap 0.0076.
    // 1.26.0 (2026-12-19), paired weekends: own run 0.3378, baseline 0.4052,
    // gap -0.0674 (the own run is now ahead; the weekend score spreads weekend
    // shifts, which pairs widen, and is no longer in the fairness order).
    // 1.33.0 (2026-12-23), the weekend trade in both builds: own run 0.3153,
    // baseline 0.2896, gap 0.0257.
    // 1.37.5 (2026-12-24), every trade keeps each week's contract hours, as in
    // 1.35.2: it finds other trades, gap 0.0203 again.
    expect(
      fairState.candidates!["fairness own run"].weekendScore -
        baseline.weekendScore,
      "weekend fairness of the Fairness own run, behind the baseline",
    ).toBeCloseTo(0.0203, 4);

    // ── What the API says of the stored verdict ──
    // The Fairness row is the reference: no pair numbers, no comparison.
    const { scenario } = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    expect(fairRow.legacy).toBe(false);
    expect(fairRow.notOffered).toBe(false);
    expect(fairRow.changedAssignments).toBeNull();
    expect(fairRow.fairnessAssignments).toBeNull();
    expect(fairRow.comparison).toBeNull();

    const snapshot = fairRow.assignmentSnapshot!;
    const n = snapshot.length;
    expect(n).toBeGreaterThan(100);
    /** A copy of the Fairness pairs with the first `k` given to someone else. */
    const withDifferent = (k: number) =>
      snapshot.map((a, i) =>
        i < k ? { ...a, staffId: `someone-else-${i}` } : { ...a },
      );
    const costId = byName.get("Cost Optimized")!.id;
    const rowOf = async (name: string) =>
      (await getScenarios(g.scheduleId)).find((r) => r.name === name)!;
    const setVerdict = (
      offered: boolean,
      reason: string | null,
      pairs: typeof snapshot,
    ) =>
      db
        .update(scenario)
        .set({ assignmentSnapshot: pairs, offered, notOfferedReason: reason })
        .where(eq(scenario.id, costId))
        .run();

    // An offered Cost row says how many of the Fairness row's pairs it
    // changes, however few: 6 of n here.
    setVerdict(true, null, withDifferent(6));
    const six = await rowOf("Cost Optimized");
    expect(six.notOffered).toBe(false);
    expect(six.legacy).toBe(false);
    expect(six.offered).toBe(true);
    expect(six.notOfferedReason).toBeNull();
    expect(six.changedAssignments).toBe(6);
    expect(six.fairnessAssignments).toBe(n);
    expect(six.comparison).not.toBeNull();
    const { changesSentence } = await import("@/lib/scenarios/variants");
    expect(changesSentence(6, n)).toBe(
      `Changes 6 of ${n} assignments compared with Fairness Optimized.`,
    );

    // The stored verdict decides, not the scores: a row that is not offered
    // holds the Fairness pairs and has no comparison, whatever its scores.
    db.update(scenario)
      .set({ costScore: 0.01 })
      .where(eq(scenario.id, costId))
      .run();
    setVerdict(false, "cost_none_cheaper", withDifferent(0));
    const notOffered = await rowOf("Cost Optimized");
    expect(notOffered.notOffered).toBe(true);
    expect(notOffered.offered).toBe(false);
    expect(notOffered.notOfferedReason).toBe("cost_none_cheaper");
    expect(notOffered.changedAssignments).toBe(0);
    expect(notOffered.comparison).toBeNull();
    expect(notOffered.changes).toBeNull();

    // A row with no snapshot (an old row) is read without throwing.
    db.update(scenario)
      .set({ assignmentSnapshot: null })
      .where(eq(scenario.id, costId))
      .run();
    expect((await rowOf("Cost Optimized")).changedAssignments).toBe(0);

    // ── A schedule generated before the two-card design ──
    // Such a schedule has a row named Balanced. One is stored here, so the
    // rows of this run play an earlier run's rows: every row reads as legacy
    // and none carries a comparison or a change list.
    const { LEGACY_BALANCED_NAME } = await import("@/lib/scenarios/variants");
    const fairStored = db
      .select()
      .from(scenario)
      .where(eq(scenario.id, fairRow.id))
      .get()!;
    setVerdict(true, null, withDifferent(6));
    db.insert(scenario)
      .values({
        scheduleId: g.scheduleId,
        name: LEGACY_BALANCED_NAME,
        description: fairStored.description,
        fairnessScore: fairStored.fairnessScore,
        costScore: fairStored.costScore,
        assignmentSnapshot: fairStored.assignmentSnapshot,
        status: "selected",
      })
      .run();
    rows = await getScenarios(g.scheduleId);
    expect(rows).toHaveLength(3);
    for (const r of rows) {
      expect(r.legacy, r.name).toBe(true);
      expect(r.comparison, r.name).toBeNull();
      expect(r.changes, r.name).toBeNull();
      expect(r.changedAssignments, r.name).toBeNull();
    }
  });

  it("on this sample at seed 1, the Fairness build derived from the baseline misses no more preferences than the baseline (a check on this sample, not a guarantee: relief and levelling run after the sweep and do not look at preferences)", async () => {
    await importAndGenerate(buildSampleWorkbook(TODAY), "Med-Surg", 1);
    const { db } = await import("@/db");
    const { exceptionLog } = await import("@/db/schema");
    const fairEntry = db
      .select()
      .from(exceptionLog)
      .all()
      .filter((e) => e.action === "schedule_auto_generated")
      .map(
        (e) =>
          e.newState as {
            variant?: string;
            candidates?: Record<string, { preferenceMisses?: number }>;
          } | null,
      )
      .find((state) => state?.variant === "fair");
    const baselineMisses = fairEntry?.candidates?.baseline?.preferenceMisses;
    const derivedMisses =
      fairEntry?.candidates?.["fairness derived"]?.preferenceMisses;
    expect(baselineMisses, "baseline's misses").toEqual(expect.any(Number));
    expect(derivedMisses, "derived Fairness build's misses").toEqual(
      expect.any(Number),
    );
    expect(derivedMisses!).toBeLessThanOrEqual(baselineMisses!);
  });
});

/** The first audit entry of a schedule's run (the Fairness pick, every build). */
async function fairEntryOf(scheduleId: string) {
  const { db } = await import("@/db");
  const { exceptionLog } = await import("@/db/schema");
  const states = db
    .select()
    .from(exceptionLog)
    .all()
    .filter(
      (e) =>
        e.action === "schedule_auto_generated" && e.entityId === scheduleId,
    )
    .map((e) => e.newState as Record<string, unknown>);
  return {
    fair: states.find((x) => x.variant === "fair") as {
      storedCandidate: string;
      candidates: Record<
        string,
        {
          inPool: boolean;
          dollars: number | null;
          assignmentCount: number;
          costScore: number;
          overtime: number;
          agency: number;
          figures: import("@/lib/scenarios/fairness-order").FairnessFigures;
        }
      >;
    },
    cost: states.find((x) => x.variant === "cost") as {
      storedCandidate: string;
      offered: boolean;
      notOfferedReason: string | null;
      dollars: number | null;
      fairnessDollars: number | null;
    },
  };
}

describe("picks without dollars, and a pool of one", () => {
  it("with one nurse missing a rate, generation completes and no dollars decide a pick", async () => {
    const importBody = await importWorkbook(buildSampleWorkbook(TODAY));
    const { db } = await import("@/db");
    const s = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    // A Med-Surg RN of the sample loses her rate.
    const nurse = db
      .select()
      .from(s.staff)
      .all()
      .find((p) => p.homeUnit === "Med-Surg" && p.role === "RN")!;
    db.update(s.staff)
      .set({ hourlyRate: null })
      .where(eq(s.staff.id, nurse.id))
      .run();

    // generateForUnit asserts the job completed without error.
    const g = await generateForUnit(
      "Med-Surg",
      1,
      { start: SCHEDULE_START, end: SCHEDULE_END },
      importBody,
    );
    const { fair, cost } = await fairEntryOf(g.scheduleId);
    const builds = Object.entries(fair.candidates);
    expect(builds).toHaveLength(5);
    // No build carries dollars, so none is compared.
    for (const [source, c] of builds)
      expect(c.dollars, `${source} dollars`).toBeNull();
    expect(cost.dollars).toBeNull();
    expect(cost.fairnessDollars).toBeNull();
    // The Cost row says so, for the card's words once the rate is filled in.
    const costRow = db
      .select()
      .from(s.scenario)
      .all()
      .find((r) => r.name === "Cost Optimized")!;
    expect(costRow.fairnessFigures?.pickedOn).toBe("counts");

    // The Fairness pick is the pool's first build on the order, ties to the
    // baseline, then build order: no dollar step.
    const { compareFairness } = await import("@/lib/scenarios/fairness-order");
    const pool = builds.filter(([, c]) => c.inPool);
    let expected = pool[0];
    for (const m of pool.slice(1)) {
      const d = compareFairness(m[1].figures, expected[1].figures);
      if (d < 0) expected = m;
    }
    expect(fair.storedCandidate).toBe(expected[0]);

    // Cost: only a build that passes the rule without dollars against the
    // Fairness pick; otherwise not offered, with the Fairness pick stored.
    const fairest = fair.candidates[fair.storedCandidate];
    if (cost.offered) {
      const c = fair.candidates[cost.storedCandidate];
      expect(c.inPool).toBe(true);
      expect(c.agency).toBeLessThanOrEqual(fairest.agency);
      expect(c.overtime + c.agency).toBeLessThanOrEqual(
        fairest.overtime + fairest.agency,
      );
      expect(fairest.costScore - c.costScore).toBeGreaterThanOrEqual(
        0.005 - 1e-9,
      );
    } else {
      expect(cost.storedCandidate).toBe(fair.storedCandidate);
      expect(cost.notOfferedReason).toEqual(expect.any(String));
    }
    console.log(
      `[variants] one rate missing: Fairness = ${fair.storedCandidate}, Cost ${cost.offered ? `= ${cost.storedCandidate}` : `not offered (${cost.notOfferedReason})`}`,
    );
  });

  it("on a unit where all five builds are identical, one row is offered and the Cost reason is stored", async () => {
    // One RN and two day shifts that need one RN each: there is one schedule
    // to build, and every build builds it.
    vi.resetModules();
    const dbMod = await import("@/db");
    trackHandle(dbMod.sqlite);
    const { db } = dbMod;
    const s = await import("@/db/schema");
    db.insert(s.unit)
      .values({ name: "Solo", minStaffDay: 1, minStaffNight: 1 })
      .run();
    db.insert(s.censusBand)
      .values({
        id: "solo-band",
        name: "Green",
        unit: "Solo",
        minPatients: 0,
        maxPatients: 4,
        requiredRNs: 1,
        requiredLPNs: 0,
        requiredCNAs: 0,
        color: "green",
      })
      .run();
    db.insert(s.shiftDefinition)
      .values({
        id: "solo-day",
        name: "Day",
        shiftType: "day",
        startTime: "07:00",
        endTime: "19:00",
        durationHours: 12,
        unit: "Solo",
        requiredStaffCount: 1,
        requiresChargeNurse: false,
      })
      .run();
    db.insert(s.schedule)
      .values({
        id: "solo-sched",
        name: "Solo",
        startDate: "2026-03-02",
        endDate: "2026-03-03",
        unit: "Solo",
        status: "draft",
      })
      .run();
    db.insert(s.shift)
      .values(
        ["2026-03-02", "2026-03-03"].map((date) => ({
          id: `solo-${date}`,
          scheduleId: "solo-sched",
          shiftDefinitionId: "solo-day",
          date,
          censusBandId: "solo-band",
        })),
      )
      .run();
    db.insert(s.staff)
      .values({
        id: "solo-rn",
        firstName: "Only",
        lastName: "Nurse",
        role: "RN",
        employmentType: "full_time",
        fte: 1.0,
        hireDate: "2024-01-01",
        icuCompetencyLevel: 4,
        isChargeNurseQualified: true,
        homeUnit: "Solo",
        hourlyRate: 40,
      })
      .run();
    const job = db
      .insert(s.generationJob)
      .values({
        scheduleId: "solo-sched",
        status: "pending",
        progress: 0,
        currentPhase: "Queued",
      })
      .returning()
      .get();
    const { runGenerationJob } = await import("@/lib/engine/scheduler/runner");
    await runGenerationJob(job.id, "solo-sched", { seed: 1 });
    const { eq } = await import("drizzle-orm");
    const finished = db
      .select()
      .from(s.generationJob)
      .where(eq(s.generationJob.id, job.id))
      .get()!;
    expect(finished.error).toBeNull();
    expect(finished.status).toBe("completed");

    const { fair, cost } = await fairEntryOf("solo-sched");
    const builds = Object.values(fair.candidates);
    // All five builds are the same schedule: the nurse on both shifts.
    expect(builds.map((c) => c.assignmentCount)).toEqual([2, 2, 2, 2, 2]);
    // The pool keeps one of them: the baseline.
    expect(
      Object.entries(fair.candidates)
        .filter(([, c]) => c.inPool)
        .map(([k]) => k),
    ).toEqual(["baseline"]);
    expect(fair.storedCandidate).toBe("baseline");

    const rows = db
      .select()
      .from(s.scenario)
      .where(eq(s.scenario.scheduleId, "solo-sched"))
      .all();
    expect(rows.map((r) => r.name).sort()).toEqual([
      "Cost Optimized",
      "Fairness Optimized",
    ]);
    const fairRow = rows.find((r) => r.name === "Fairness Optimized")!;
    const costRow = rows.find((r) => r.name === "Cost Optimized")!;
    expect(fairRow.offered).toBeNull();
    expect(fairRow.status).toBe("selected");
    expect(costRow.offered).toBe(false);
    // No overtime and no agency in the Fairness pick: nothing to remove.
    expect(costRow.notOfferedReason).toBe("cost_no_premium");
    expect(cost.offered).toBe(false);
    expect(cost.notOfferedReason).toBe("cost_no_premium");
    expect(costRow.assignmentSnapshot).toEqual(fairRow.assignmentSnapshot);
    // The same schedule, so the same figures; the Cost row also says that the
    // choice was made on price (every rate is in the workbook).
    expect(costRow.fairnessFigures).toEqual({
      ...fairRow.fairnessFigures,
      pickedOn: "price",
    });
    expect(costRow.description).toBe(
      "No better schedule was found for this goal.",
    );
  });
});
