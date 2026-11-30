/**
 * Variants (Task 5 of Fair Hours, design section 7.5; Task 6 of the variant
 * policies), on the demo sample with the real generation job and the real
 * scenarios API:
 *  - every stored Fairness and Cost row carries its verdict (`offered`, and
 *    when it is false the `notOfferedReason`); the API's `sameAsBalanced` is the
 *    opposite of `offered`;
 *  - an offered variant fills as many places as Balanced and covers charge and
 *    supervisor as well; Fairness is kinder to staff on at least one measure
 *    and worse on none, Cost is at least $50 cheaper (its overtime and agency
 *    are not compared);
 *  - one that is not offered is stored as Balanced's own schedule and scores;
 *  - a row stored before the verdict existed (`offered` null) is judged from its
 *    stored scores and pairs, and the API says how many pairs an offered one
 *    changes of Balanced's.
 *
 * Scratch-database hooks and `importAndGenerate` come from ./sample-harness.
 */
import { describe, it, expect, vi } from "vitest";
import { buildSampleWorkbook } from "@/lib/demo/sample-hospital";
import { TODAY, importAndGenerate, useScratchDatabase } from "./sample-harness";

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
  sameAsBalanced: boolean;
  changedAssignments: number | null;
  balancedAssignments: number | null;
  description: string | null;
  /** The card's comparison with Balanced; preferencesNotMet is variant minus Balanced. */
  comparison: { preferencesNotMet: number | null } | null;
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

describe("variants: offered when better, Balanced's numbers when not", () => {
  it("each variant carries its verdict: an offered one passes its own goal's test, one that is not offered shows Balanced's schedule and scores and says why (seed 1)", async () => {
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
    const rows = await getScenarios(g.scheduleId);
    const byName = new Map(rows.map((r) => [r.name, r]));
    const balanced = byName.get("Balanced")!;
    expect(balanced.sameAsBalanced).toBe(false);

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

    const base = measure(balanced);
    expect(base.placesFilled).toBeGreaterThan(0);
    const pairKey = (r: ScenarioRow) =>
      (r.assignmentSnapshot ?? [])
        .map((a) => `${a.shiftId}|${a.staffId}`)
        .sort();
    for (const name of ["Fairness Optimized", "Cost Optimized"] as const) {
      const variant = byName.get(name);
      expect(variant, `${name} scenario is stored`).toBeDefined();
      const v = measure(variant!);
      // The verdict is stored, and the API's flag is its opposite.
      expect(typeof variant!.offered, `${name}: offered is stored`).toBe(
        "boolean",
      );
      expect(variant!.sameAsBalanced, `${name}: sameAsBalanced`).toBe(
        !variant!.offered,
      );
      if (variant!.offered) {
        expect(variant!.notOfferedReason, `${name}: no reason`).toBeNull();
        expect
          .soft(v.placesFilled, `${name}: places filled`)
          .toBeGreaterThanOrEqual(base.placesFilled);
        expect
          .soft(v.chargeCovered, `${name}: charge-covered shifts`)
          .toBeGreaterThanOrEqual(base.chargeCovered);
        expect
          .soft(v.supervisorCovered, `${name}: supervisor-covered shifts`)
          .toBeGreaterThanOrEqual(base.supervisorCovered);
        expect
          .soft(variant!.changedAssignments, `${name} offered: changed pairs`)
          .toBeGreaterThan(0);
        expect(variant!.balancedAssignments).toBe(
          (balanced.assignmentSnapshot ?? []).length,
        );
        if (name === "Fairness Optimized") {
          // Kinder on at least one measure, worse on none (the weekend margin
          // is 0.005; preferences are the count the card shows, no margin).
          // The stored scores are rounded to two decimals, so a raw gap under
          // 0.005 can read as 0.01: "worse" is a stored gap above 0.01.
          const margin = 0.005 - 1e-9;
          const misses = variant!.comparison?.preferencesNotMet;
          expect(misses, `${name}: preferences not met compared`).toEqual(
            expect.any(Number),
          );
          const kinder =
            v.staffOvertime < base.staffOvertime ||
            balanced.fairnessScore! - variant!.fairnessScore! >= margin ||
            misses! < 0;
          const worse =
            v.staffOvertime > base.staffOvertime ||
            variant!.fairnessScore! - balanced.fairnessScore! > 0.01 + 1e-9 ||
            misses! > 0;
          // The card never shows "N fewer preferences met" on a Fairness card.
          expect
            .soft(misses!, `${name}: preferences not met vs Balanced`)
            .toBeLessThanOrEqual(0);
          expect.soft(kinder, `${name}: kinder on one measure`).toBe(true);
          expect.soft(worse, `${name}: worse on none`).toBe(false);
        } else {
          expect
            .soft(
              balanced.estimatedCost.total - variant!.estimatedCost.total,
              `${name}: at least $50 cheaper`,
            )
            .toBeGreaterThanOrEqual(50);
        }
      } else {
        // Not offered: a known reason, and Balanced's own schedule and scores.
        expect(
          [
            "cost_no_premium",
            "cost_forced_overtime",
            "cost_none_cheaper",
            "fairness_nothing_kinder",
          ],
          `${name}: reason is one of the known ones`,
        ).toContain(variant!.notOfferedReason);
        expect
          .soft(pairKey(variant!), `${name} not offered: same pairs`)
          .toEqual(pairKey(balanced));
        for (const score of ["fairnessScore", "costScore"] as const)
          expect
            .soft(variant![score], `${name} not offered: ${score}`)
            .toBe(balanced[score]);
        // No lead: the card prints the focus line above the description.
        expect
          .soft(variant!.description, `${name} not offered: description`)
          .toBe("No better schedule was found for this goal.");
      }
      if (variant!.offered) {
        // The coverage sentence alone, no lead.
        const { withoutCoverageSentence } =
          await import("@/lib/scenarios/variants");
        expect
          .soft(
            withoutCoverageSentence(variant!.description ?? "x"),
            `${name} offered: description is the coverage sentence alone`,
          )
          .toBe("");
      }
    }

    // The sample's Balanced schedule has no overtime and no agency, so there
    // is no premium for Cost to save: it is not offered, and says so.
    expect(base.overtime + base.agency).toBe(0);
    const costRow = byName.get("Cost Optimized")!;
    expect(costRow.offered).toBe(false);
    expect(costRow.notOfferedReason).toBe("cost_no_premium");

    // The Balanced row carries no verdict.
    expect(balanced.offered).toBeNull();
    expect(balanced.notOfferedReason).toBeNull();

    // The audit entry of each variant records its own seed and the candidate
    // that was stored.
    const { db } = await import("@/db");
    const { exceptionLog } = await import("@/db/schema");
    const entries = db
      .select()
      .from(exceptionLog)
      .all()
      .filter((e) => e.action === "schedule_auto_generated");
    for (const variantKey of ["fair", "cost"]) {
      const state = entries.find(
        (e) =>
          (e.newState as { variant?: string } | null)?.variant === variantKey,
      )?.newState as {
        variantSeed?: number;
        storedCandidate?: string;
        offered?: boolean;
        notOfferedReason?: string | null;
        candidates?: { ownRun?: { goalScore?: number } };
      } | null;
      expect(state?.variantSeed, `${variantKey} variantSeed`).toEqual(
        expect.any(Number),
      );
      expect(["own run", "derived from Balanced", "balanced"]).toContain(
        state?.storedCandidate,
      );
      // A variant that is not offered stores Balanced.
      const row = byName.get(
        variantKey === "fair" ? "Fairness Optimized" : "Cost Optimized",
      )!;
      expect(state?.storedCandidate === "balanced").toBe(row.sameAsBalanced);
      // The audit entry carries the same verdict as the row.
      expect(state?.offered, `${variantKey} audit offered`).toBe(row.offered);
      expect(state?.notOfferedReason, `${variantKey} audit reason`).toBe(
        row.notOfferedReason,
      );
      // The own run is always built and recorded, so it cannot silently stop
      // being one of the two candidates.
      expect(
        state?.candidates?.ownRun?.goalScore,
        `${variantKey} candidates.ownRun`,
      ).toEqual(expect.any(Number));
      // The Fairness variant's own run is not left behind Balanced on
      // fairness: within 0.05 (about four weekend shifts of the sample's 108;
      // it was 0.28 or more behind while the weekend sweep did not end).
      if (variantKey === "fair") {
        expect(
          state?.candidates?.ownRun?.goalScore,
          "fairness of the Fairness variant's own run",
        ).toBeLessThanOrEqual(balanced.fairnessScore! + 0.05);
      }
    }

    // ── The API's sameAsBalanced, on the rows of this run ──
    const { scenario } = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");

    const snapshot = balanced.assignmentSnapshot!;
    const n = snapshot.length;
    expect(n).toBeGreaterThan(100);

    // Known Balanced scores, so "better" is a chosen number.
    db.update(scenario)
      .set({ fairnessScore: 0.5, costScore: 0.5 })
      .where(eq(scenario.id, balanced.id))
      .run();

    /** A copy of Balanced with the first `k` pairs given to someone else. */
    const withDifferent = (k: number) =>
      snapshot.map((a, i) =>
        i < k ? { ...a, staffId: `someone-else-${i}` } : { ...a },
      );
    // These rows play variants stored before the verdict existed (`offered`
    // null), which the API judges from their scores and pairs; a stored verdict
    // is tried at the end.
    const store = (
      name: string,
      snap: typeof snapshot,
      scores: { fairnessScore: number; costScore: number },
    ) => {
      db.update(scenario)
        .set({
          assignmentSnapshot: snap,
          offered: null,
          notOfferedReason: null,
          ...scores,
        })
        .where(eq(scenario.id, rows.find((r) => r.name === name)!.id))
        .run();
    };
    const rowOf = async (name: string) =>
      (await getScenarios(g.scheduleId)).find((r) => r.name === name)!;
    const flagOf = async (name: string) => (await rowOf(name)).sameAsBalanced;

    // A stored copy of Balanced is the same, even with a better score.
    store("Fairness Optimized", withDifferent(0), {
      fairnessScore: 0.2,
      costScore: 0.5,
    });
    expect(await flagOf("Fairness Optimized")).toBe(true);

    // A better variant is offered however few assignments it changes: 6 of n
    // here (it was hidden below 5%), and the API says how many.
    store("Fairness Optimized", withDifferent(6), {
      fairnessScore: 0.4,
      costScore: 0.5,
    });
    const six = await rowOf("Fairness Optimized");
    expect(six.sameAsBalanced).toBe(false);
    expect(six.changedAssignments).toBe(6);
    expect(six.balancedAssignments).toBe(n);
    const { changesSentence } = await import("@/lib/scenarios/variants");
    expect(changesSentence(6, n)).toBe(
      `Changes 6 of ${n} assignments compared with Balanced.`,
    );

    // 20% of pairs different and better on its own goal: offered.
    store("Fairness Optimized", withDifferent(Math.ceil(n * 0.2)), {
      fairnessScore: 0.4,
      costScore: 0.5,
    });
    expect(await flagOf("Fairness Optimized")).toBe(false);
    store("Cost Optimized", withDifferent(Math.ceil(n * 0.2)), {
      fairnessScore: 0.5,
      costScore: 0.4,
    });
    expect(await flagOf("Cost Optimized")).toBe(false);

    // 20% different but not better on its own goal: the same.
    store("Fairness Optimized", withDifferent(Math.ceil(n * 0.2)), {
      fairnessScore: 0.5,
      costScore: 0.1,
    });
    expect(await flagOf("Fairness Optimized")).toBe(true);
    // A difference under 0.005 is not better.
    store("Fairness Optimized", withDifferent(Math.ceil(n * 0.2)), {
      fairnessScore: 0.497,
      costScore: 0.5,
    });
    expect(await flagOf("Fairness Optimized")).toBe(true);

    // A row with no snapshot (an old row) is read without throwing.
    db.update(scenario)
      .set({ assignmentSnapshot: null })
      .where(eq(scenario.id, rows.find((r) => r.name === "Cost Optimized")!.id))
      .run();
    expect(await flagOf("Cost Optimized")).toBe(true);

    // Balanced itself is never the same.
    expect(await flagOf("Balanced")).toBe(false);

    // A stored verdict wins over the stored scores: a Cost variant with a worse
    // cost score is offered when its verdict says so, and one with a far better
    // score is not when its verdict says not.
    const costId = rows.find((r) => r.name === "Cost Optimized")!.id;
    const setVerdict = (offered: boolean, reason: string | null) =>
      db
        .update(scenario)
        .set({
          assignmentSnapshot: withDifferent(6),
          costScore: offered ? 0.6 : 0.1,
          offered,
          notOfferedReason: reason,
        })
        .where(eq(scenario.id, costId))
        .run();
    setVerdict(true, null);
    const verdictTrue = await rowOf("Cost Optimized");
    expect(verdictTrue.sameAsBalanced).toBe(false);
    expect(verdictTrue.offered).toBe(true);
    expect(verdictTrue.notOfferedReason).toBeNull();
    setVerdict(false, "cost_none_cheaper");
    const verdictFalse = await rowOf("Cost Optimized");
    expect(verdictFalse.sameAsBalanced).toBe(true);
    expect(verdictFalse.offered).toBe(false);
    expect(verdictFalse.notOfferedReason).toBe("cost_none_cheaper");
  });

  it("on this sample at seed 1, the Fairness candidate derived from Balanced misses no more preferences than Balanced (a check on this sample, not a guarantee: relief and levelling run after the sweep and do not look at preferences)", async () => {
    const g = await importAndGenerate(
      buildSampleWorkbook(TODAY),
      "Med-Surg",
      1,
    );
    const rows = (await getScenarios(g.scheduleId)) as (ScenarioRow & {
      facts: { preferencesNotMet: number | null };
    })[];
    const balancedMisses = rows.find((r) => r.name === "Balanced")!.facts
      .preferencesNotMet!;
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
            candidates?: {
              derivedFromBalanced?: { preferenceMisses?: number };
            };
          } | null,
      )
      .find((state) => state?.variant === "fair");
    const derivedMisses =
      fairEntry?.candidates?.derivedFromBalanced?.preferenceMisses;
    expect(derivedMisses, "derived Fairness candidate's misses").toEqual(
      expect.any(Number),
    );
    expect(derivedMisses!).toBeLessThanOrEqual(balancedMisses);
  });
});
