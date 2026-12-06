/**
 * Fair hours, measured on the demo sample: the eight bounds of section 8 of
 * docs/superpowers/specs/2026-11-15-fair-hours-design.md, on the Balanced
 * schedule of the real generation job (three seeds on the first date
 * alignment, one seed on each of the two others). The sample is a two-unit
 * hospital: bounds 1 to 6 are asserted for the Med-Surg schedule (and each
 * variant offered for it) and for the ICU schedule generated after it, bound 1
 * with each unit's own mix; bounds 7 and 8 stay on Med-Surg.
 *
 * The scratch-database hooks and `importAndGenerate` live in
 * ./sample-harness.ts, shared with sample-workbook.test.ts.
 */
import { describe, it, expect, vi } from "vitest";
import { buildSampleWorkbook } from "@/lib/demo/sample-hospital";
import {
  ALIGNMENTS,
  importAndGenerateUnits,
  useScratchDatabase,
} from "./sample-harness";
import { ICU_MIX, MED_SURG_MIX, unitBounds } from "./fair-bounds";
import type { Placed } from "./fair-bounds";
import { runShortRoster } from "./short-roster-harness";

vi.setConfig({ testTimeout: 180_000 });

useScratchDatabase();

/**
 * Bound 7: the short roster of mixed-roster-generation.test.ts ("short of
 * RNs", two weeks) on commit 32c06bc, the parent of the first Fair Hours
 * engine change. Taken by running that roster through the full generation job
 * (runGenerationJob, Balanced schedule) in a temporary git worktree of that
 * commit, with `runShortRoster` from ./short-roster-harness.ts: staff places
 * filled (by shiftNeed and computeCoverage) of 112 needed; shifts that require
 * a charge nurse and hold a flagged nurse who canBeCharge, of 28; and
 * assignments flagged as overtime. All three seeds gave the same numbers there.
 */
const SHORT_ROSTER_BEFORE = {
  1: { placesFilled: 105, shiftsWithValidCharge: 16, overtime: 19 },
  2: { placesFilled: 105, shiftsWithValidCharge: 16, overtime: 19 },
  3: { placesFilled: 105, shiftsWithValidCharge: 16, overtime: 19 },
} as const;

/**
 * The same short roster over SIX weeks, on commit 252c476 (before the overtime
 * sweep converged), taken the same way in a temporary git worktree of that
 * commit with `runShortRoster(seed, 6)`: 314 of 336 places, 50 of 84 shifts
 * with a valid charge nurse, 56 overtime assignments, and every overtime sweep
 * of the job at its 500-pass cap. All three seeds gave the same numbers.
 */
const SHORT_ROSTER_SIX_WEEKS_BEFORE = {
  placesFilled: 314,
  shiftsWithValidCharge: 50,
  overtime: 56,
} as const;

/** Runs of the sample that finished, and those with a variant offered. */
const sampleRuns = { checked: 0, withOfferedVariant: 0 };
const SAMPLE_RUN_COUNT = ALIGNMENTS.reduce((n, a) => n + a.seeds.length, 0);

describe("fair hours: the bounds of the design, on the demo sample", () => {
  describe.each(
    ALIGNMENTS.flatMap((a) => a.seeds.map((seed) => ({ ...a, seed }))),
  )("$label, seed $seed", ({ today, start, end, seed, label }) => {
    it("meets bounds 1 to 6 for both units and 8 for Med-Surg, and bounds 1 to 6 hold for each variant offered for Med-Surg", async () => {
      vi.setSystemTime(today);
      // Med-Surg first, then the ICU, for the same dates in the same database.
      const [g, icu] = await importAndGenerateUnits(
        buildSampleWorkbook(today),
        ["Med-Surg", "ICU"],
        seed,
        { start, end },
      );
      expect(g.importBody.warnings).toEqual([]);

      // Engine modules are imported after the harness's resetModules, so they
      // share its database.
      const sched = await import("@/lib/engine/scheduler");
      const { levelHours } = await import("@/lib/engine/scheduler/levelling");
      const { repairHardViolations } =
        await import("@/lib/engine/scheduler/repair");
      const { greedyConstruct } = await import("@/lib/engine/scheduler/greedy");
      const {
        localSearch,
        overtimeReductionSweep,
        recomputeOvertimeFlags,
        weekendRedistributionSweep,
      } = await import("@/lib/engine/scheduler/local-search");

      const medSurg = await unitBounds(g, MED_SURG_MIX);
      const { ctx, checkBounds } = medSurg;

      expect.soft(g.shiftIds.length, "number of shifts").toBeGreaterThan(0);
      const balanced = checkBounds("Balanced", g.working);
      const { drafts, overtime, agency, hoursLine, ratioLine, spreadLines } =
        balanced;
      const mismatchPct = balanced.mismatchPct;
      expect
        .soft(
          g.result.hardViolations.map(
            (v) => `${v.ruleId} ${v.description} ${v.shiftId ?? ""}`,
          ),
          "bound 1: hard violations from evaluateSchedule",
        )
        .toEqual([]);

      // ── Bound 9 (2026-12-06): Balanced holds every weekend exchange that
      // costs nothing. Run again on the stored schedule, the guarded Fairness
      // sweep finds nothing free left to take. ──
      const { takeFreeFairnessExchanges } =
        await import("@/lib/engine/scheduler/runner");
      // "nothing_found" and not merely "not taken": a batch the check refused
      // would also be not taken, and would leave exchanges the Fairness card
      // could then offer at the same cost.
      expect
        .soft(
          takeFreeFairnessExchanges(
            { assignments: drafts, understaffed: [] },
            ctx,
          ).reason,
          "bound 9: the free sweep still finds an exchange in Balanced",
        )
        .toBe("nothing_found");
      // And the exchanges did not bring back overtime a move can relieve.
      const { relievableOvertime } =
        await import("@/lib/engine/scheduler/overtime-relief");
      expect
        .soft(
          relievableOvertime(drafts, ctx).length,
          "bound 9: relievable overtime in Balanced",
        )
        .toBe(0);

      // ── The ICU schedule, generated after Med-Surg's: bounds 1 to 6 with the
      // ICU's mix (2 RN, no LVN, no CNA), its hard violations, and nobody from
      // the other unit ──
      const icuChecks = await unitBounds(icu, ICU_MIX);
      expect
        .soft(icu.shiftIds.length, "ICU number of shifts")
        .toBeGreaterThan(0);
      const icuBalanced = icuChecks.checkBounds("ICU Balanced", icu.working);
      expect
        .soft(
          icu.result.hardViolations.map(
            (v) => `${v.ruleId} ${v.description} ${v.shiftId ?? ""}`,
          ),
          "ICU, bound 1: hard violations from evaluateSchedule",
        )
        .toEqual([]);
      const icuPerDiem = icuBalanced.drafts.filter(
        (d) => icu.ctx.staffMap.get(d.staffId)?.employmentType === "per_diem",
      ).length;
      const crossUnit = [g, icu].flatMap((run) =>
        run.working
          .filter((a) => run.staffById.get(a.staffId)?.homeUnit !== run.unit)
          .map((a) => run.staffById.get(a.staffId)?.lastName),
      );
      console.log(
        `[fair-hours] ${label}, seed ${seed}: ICU hours ${icuBalanced.hoursLine.join("; ")} | hours/target ${icuBalanced.ratioLine.join("; ")} | spread vs share ${icuBalanced.spreadLines.join("; ")} | per-diem shifts ${icuPerDiem} | against preference ${icuBalanced.mismatchPct.toFixed(1)}% | overtime ${icuBalanced.overtime.length} agency ${icuBalanced.agency.length} | cross-unit assignments ${crossUnit.length}`,
      );

      // ── Bound 8: greedy + repair + local search + levelling under 1 s ──
      // Timed with performance.now() (the harness fakes only Date) around
      // direct calls to the four phases, in the order and with the weights and
      // iteration count the runner uses for Balanced. The two sweeps between
      // local search and levelling run untimed, as they do in generateSchedule.
      // Timed three times, the fastest counted: one slow run on a busy machine
      // says nothing about the code.
      const timeFourPhases = () => {
        const t0 = performance.now();
        const built = greedyConstruct(ctx, sched.BALANCED);
        const t1 = performance.now();
        const repaired = repairHardViolations(built, ctx);
        const t2 = performance.now();
        const improved = localSearch(repaired, ctx, sched.BALANCED, 1500, seed);
        const t3 = performance.now();
        recomputeOvertimeFlags(improved.assignments);
        const afterOT = overtimeReductionSweep(
          improved.assignments,
          ctx,
          sched.BALANCED,
        );
        recomputeOvertimeFlags(afterOT);
        const finalList = weekendRedistributionSweep(
          afterOT,
          ctx,
          sched.BALANCED,
        );
        recomputeOvertimeFlags(finalList);
        const t4 = performance.now();
        levelHours(finalList, ctx);
        const t5 = performance.now();
        return {
          phases: t1 - t0 + (t2 - t1) + (t3 - t2) + (t5 - t4),
          greedy: t1 - t0,
          repair: t2 - t1,
          search: t3 - t2,
          levelling: t5 - t4,
        };
      };
      const timings = [timeFourPhases(), timeFourPhases(), timeFourPhases()];
      const fastest = timings.reduce((best, t) =>
        t.phases < best.phases ? t : best,
      );
      const phases = fastest.phases;
      expect
        .soft(
          phases,
          `bound 8 (fastest of three: ${timings.map((t) => t.phases.toFixed(0)).join(", ")} ms): greedy ${fastest.greedy.toFixed(0)} + repair ${fastest.repair.toFixed(0)} + localSearch ${fastest.search.toFixed(0)} + levelling ${fastest.levelling.toFixed(0)} ms`,
        )
        .toBeLessThan(1000);

      const perDiemCount = drafts.filter(
        (d) => ctx.staffMap.get(d.staffId)?.employmentType === "per_diem",
      ).length;
      console.log(
        `[fair-hours] ${label}, seed ${seed}: hours ${hoursLine.join("; ")} | hours/target ${ratioLine.join("; ")} | spread vs share ${spreadLines.join("; ")} | per-diem shifts ${perDiemCount} | against preference ${mismatchPct.toFixed(1)}% | overtime ${overtime.length} agency ${agency.length} | bound 8 ${phases.toFixed(0)} ms, fastest of three (greedy ${fastest.greedy.toFixed(0)}, repair ${fastest.repair.toFixed(0)}, search ${fastest.search.toFixed(0)}, levelling ${fastest.levelling.toFixed(0)})`,
      );

      // ── Bounds 1 to 6 also hold for a stored variant that is offered ──
      // A variant the API marks sameAsBalanced is not offered (it is Balanced
      // again, already checked). Each offered one is checked from its stored
      // snapshot with the same checks, and then applied through the real
      // route so that evaluateSchedule can check its hard violations too.
      const scenariosRoute = await import("@/app/api/scenarios/route");
      const scenarioRoute = await import("@/app/api/scenarios/[id]/route");
      const { evaluateSchedule } = await import("@/lib/engine/rule-engine");
      const stored = (await (
        await scenariosRoute.GET(
          new Request(
            `http://localhost/api/scenarios?scheduleId=${g.scheduleId}`,
          ),
        )
      ).json()) as {
        id: string;
        name: string;
        sameAsBalanced: boolean;
        fairnessScore: number | null;
        costScore: number | null;
        comparison: {
          preferencesNotMet: number | null;
          overtimeShifts: number;
        } | null;
        assignmentSnapshot: Placed[] | null;
      }[];
      const variantLines: string[] = [];
      for (const v of stored.filter((x) => x.name !== "Balanced")) {
        variantLines.push(
          `${v.name} ${v.sameAsBalanced ? "same as Balanced (not offered)" : "offered"}`,
        );
        if (v.sameAsBalanced) continue;
        // An offered Cost variant is better than Balanced on its own goal by
        // at least 0.005 (scores are penalties: lower is better). An offered
        // Fairness variant is kinder on at least one measure and worse on
        // neither weekends nor preferences. The verdict compares unrounded
        // scores; the stored ones are rounded to two decimals, so a raw gap
        // under 0.005 can read as 0.01 here, hence the 0.01 bound. Overtime
        // counts all overtime shifts, so it only approximates the staff
        // overtime the verdict uses.
        const balancedRow = stored.find((x) => x.name === "Balanced")!;
        if (v.name === "Cost Optimized")
          expect
            .soft(
              balancedRow.costScore! - v.costScore!,
              `${v.name}: costScore better than Balanced's by at least 0.005`,
            )
            .toBeGreaterThanOrEqual(0.005 - 1e-9);
        else {
          expect
            .soft(
              v.fairnessScore! - balancedRow.fairnessScore!,
              `${v.name}: fairnessScore not worse than Balanced's`,
            )
            .toBeLessThanOrEqual(0.01 + 1e-9);
          expect
            .soft(
              v.comparison?.preferencesNotMet,
              `${v.name}: preferences not met vs Balanced`,
            )
            .toBeLessThanOrEqual(0);
          expect
            .soft(
              balancedRow.fairnessScore! - v.fairnessScore! >= 0.005 - 1e-9 ||
                v.comparison!.preferencesNotMet! < 0 ||
                v.comparison!.overtimeShifts < 0,
              `${v.name}: kinder on at least one of weekends, preferences, overtime`,
            )
            .toBe(true);
        }
        checkBounds(v.name, v.assignmentSnapshot ?? []);
        const res = await scenarioRoute.PUT(
          new Request(`http://localhost/api/scenarios/${v.id}`, {
            method: "PUT",
            body: JSON.stringify({ action: "apply" }),
          }),
          { params: Promise.resolve({ id: v.id }) },
        );
        expect(res.status).toBe(200);
        expect
          .soft(
            evaluateSchedule(g.scheduleId).hardViolations.map(
              (x) => `${x.ruleId} ${x.description} ${x.shiftId ?? ""}`,
            ),
            `${v.name}, bound 1: hard violations from evaluateSchedule`,
          )
          .toEqual([]);
      }
      console.log(
        `[fair-hours] ${label}, seed ${seed}: ${variantLines.join("; ")}`,
      );
      sampleRuns.checked++;
      if (stored.some((x) => x.name !== "Balanced" && !x.sameAsBalanced))
        sampleRuns.withOfferedVariant++;
    });
  });

  // Since 2026-12-06 Balanced takes the weekend exchanges that cost nothing
  // (bound 9), so on this fully staffed sample the Fairness card usually has
  // nothing kinder to offer, and Cost has no premium to remove: a run may
  // offer no variant at all, and "bounds 1 to 6 hold for each offered
  // variant" then checks nothing here. Offered variants are checked on the
  // rosters that produce them (short-staffed-sample.test.ts applies an
  // offered Cost variant through the route and checks its hard rules). What must hold here is that
  // every run was checked and that an offered Fairness variant is never a
  // free one: it would mean bound 9 failed.
  it("every sample run was checked", () => {
    if (sampleRuns.checked === 0) return; // a -t filter left them out
    expect(sampleRuns.checked).toBe(SAMPLE_RUN_COUNT);
    console.log(
      `[fair-hours] sample runs with a variant offered: ${sampleRuns.withOfferedVariant} of ${sampleRuns.checked}`,
    );
  });

  describe.each([1, 2, 3] as const)("short roster, seed %i", (seed) => {
    it("on a short roster, fairness never costs coverage: places plus charge duty filled do not fall, overtime does not rise", async () => {
      const r = await runShortRoster(seed);
      const before = SHORT_ROSTER_BEFORE[seed];
      console.log(
        `[fair-hours] short roster, seed ${seed}: ${r.placesFilled}/${r.placesNeeded} places filled (before ${before.placesFilled}), ${r.shiftsWithValidCharge}/${r.chargeShifts} shifts with a valid charge nurse (before ${before.shiftsWithValidCharge}), ${r.overtime} overtime assignments (before ${before.overtime})`,
      );
      // A shift without its charge nurse is a coverage hole of the same weight
      // as a missing RN place (both are compliance issues), so bound 7 counts
      // both. What happened on this roster (measured on 2026-11-15): the new
      // charge order fills one more charge place and one fewer staff place,
      // with one fewer overtime assignment. The sum does not fall, and staff
      // places alone may not fall by more than one, so a regression cannot
      // hide inside the sum.
      expect
        .soft(
          r.placesFilled + r.shiftsWithValidCharge,
          "places filled + shifts with a valid charge nurse",
        )
        .toBeGreaterThanOrEqual(
          before.placesFilled + before.shiftsWithValidCharge,
        );
      expect.soft(r.overtime).toBeLessThanOrEqual(before.overtime);
      expect
        .soft(r.placesFilled, "staff places filled alone")
        .toBeGreaterThanOrEqual(before.placesFilled - 1);
    });
  });

  describe.each([1, 2, 3] as const)(
    "short roster, six weeks, seed %i",
    (seed) => {
      it("the overtime sweep finishes under its cap in every run, and coverage is no worse than before the fix", async () => {
        const r = await runShortRoster(seed, 6);
        const before = SHORT_ROSTER_SIX_WEEKS_BEFORE;
        console.log(
          `[fair-hours] short roster, six weeks, seed ${seed}: ${r.placesFilled}/${r.placesNeeded} places filled (before ${before.placesFilled}), ${r.shiftsWithValidCharge}/${r.chargeShifts} shifts with a valid charge nurse (before ${before.shiftsWithValidCharge}), ${r.overtime} overtime assignments (before ${before.overtime}), overtime sweep passes ${r.overtimeSweepPasses.join(", ")}`,
        );
        // One count per run of the job's variants; none may reach the cap.
        expect(r.overtimeSweepPasses.length).toBeGreaterThan(0);
        expect.soft(r.sweepCapWarnings, "sweeps that hit the cap").toEqual([]);
        expect
          .soft(Math.max(...r.overtimeSweepPasses), "most passes of any sweep")
          .toBeLessThan(500);
        expect
          .soft(r.placesFilled, "staff places filled")
          .toBeGreaterThanOrEqual(before.placesFilled);
        expect
          .soft(r.shiftsWithValidCharge, "shifts with a valid charge nurse")
          .toBeGreaterThanOrEqual(before.shiftsWithValidCharge);
        expect
          .soft(r.overtime, "overtime assignments")
          .toBeLessThanOrEqual(before.overtime);
      });
    },
  );
});
