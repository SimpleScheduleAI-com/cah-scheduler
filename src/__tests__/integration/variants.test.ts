/**
 * Variants (Task 5 of Fair Hours, design section 7.5), on the demo sample with
 * the real generation job and the real scenarios API:
 *  - the stored Fairness and Cost schedules fill as many places as Balanced,
 *    with no more overtime or agency, and are no worse on their own goal
 *    (scores are penalties: lower is better);
 *  - the API marks a variant `sameAsBalanced` when it differs from Balanced in
 *    fewer than 5% of pairs or is not better on its own goal, and does not
 *    when it differs in 20% of pairs and is better.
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
  sameAsBalanced: boolean;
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

describe("variants: own run, kept only when acceptable and better", () => {
  it("stored Fairness and Cost are no worse than Balanced on places, overtime, agency and own goal, and the API marks sameAsBalanced (seed 1)", async () => {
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
      return {
        placesFilled,
        overtime: snap.filter((a) => a.isOvertime).length,
        agency: snap.filter(
          (a) => g.staffById.get(a.staffId)?.employmentType === "agency",
        ).length,
      };
    };

    const base = measure(balanced);
    expect(base.placesFilled).toBeGreaterThan(0);
    for (const [name, goal] of [
      ["Fairness Optimized", "fairnessScore"],
      ["Cost Optimized", "costScore"],
    ] as const) {
      const variant = byName.get(name);
      expect(variant, `${name} scenario is stored`).toBeDefined();
      const v = measure(variant!);
      expect
        .soft(v.placesFilled, `${name}: places filled`)
        .toBeGreaterThanOrEqual(base.placesFilled);
      expect
        .soft(v.overtime, `${name}: overtime assignments`)
        .toBeLessThanOrEqual(base.overtime);
      expect
        .soft(v.agency, `${name}: agency assignments`)
        .toBeLessThanOrEqual(base.agency);
      // Scores are penalties (the page shows 1 - score): lower is better, so
      // "score at least as good as Balanced's" is "not above it".
      expect
        .soft(variant![goal]!, `${name}: ${goal} (lower is better)`)
        .toBeLessThanOrEqual(balanced[goal]!);
    }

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
        candidates?: { ownRun?: { goalScore?: number } };
      } | null;
      expect(state?.variantSeed, `${variantKey} variantSeed`).toEqual(
        expect.any(Number),
      );
      expect(["own run", "derived from Balanced"]).toContain(
        state?.storedCandidate,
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
    const store = (
      name: string,
      snap: typeof snapshot,
      scores: { fairnessScore: number; costScore: number },
    ) => {
      db.update(scenario)
        .set({ assignmentSnapshot: snap, ...scores })
        .where(eq(scenario.id, rows.find((r) => r.name === name)!.id))
        .run();
    };
    const flagOf = async (name: string) =>
      (await getScenarios(g.scheduleId)).find((r) => r.name === name)!
        .sameAsBalanced;

    // A stored copy of Balanced is the same, even with a better score.
    store("Fairness Optimized", withDifferent(0), {
      fairnessScore: 0.2,
      costScore: 0.5,
    });
    expect(await flagOf("Fairness Optimized")).toBe(true);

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

    // Better, but under 5% different: the same; at 5% different: offered.
    store("Cost Optimized", withDifferent(Math.floor(n * 0.04)), {
      fairnessScore: 0.5,
      costScore: 0.3,
    });
    expect(await flagOf("Cost Optimized")).toBe(true);
    store("Cost Optimized", withDifferent(Math.ceil(n * 0.05)), {
      fairnessScore: 0.5,
      costScore: 0.3,
    });
    expect(await flagOf("Cost Optimized")).toBe(false);

    // Balanced itself is never the same.
    expect(await flagOf("Balanced")).toBe(false);
  });
});
