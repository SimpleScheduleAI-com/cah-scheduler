/**
 * Fair hours, measured on the demo sample: the eight bounds of section 8 of
 * docs/superpowers/specs/2026-11-15-fair-hours-design.md, on the schedule the
 * real generation job writes (the Fairness pick; three seeds on the first date
 * alignment, one seed on each of the two others). The sample is a two-unit
 * hospital: bounds 1 to 6 are asserted for the Med-Surg schedule (and the Cost
 * schedule when it is offered) and for the ICU schedule generated after it,
 * bound 1 with each unit's own mix; bounds 7 and 8 stay on Med-Surg.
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
 * (runGenerationJob, the Balanced schedule of then) in a temporary git worktree of that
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

/** Runs of the sample that finished, and those with a Cost card offered. */
const sampleRuns = { checked: 0, withOfferedVariant: 0 };
const SAMPLE_RUN_COUNT = ALIGNMENTS.reduce((n, a) => n + a.seeds.length, 0);

describe("fair hours: the bounds of the design, on the demo sample", () => {
  describe.each(
    ALIGNMENTS.flatMap((a) => a.seeds.map((seed) => ({ ...a, seed }))),
  )("$label, seed $seed", ({ today, start, end, seed, label }) => {
    it("meets bounds 1 to 6 for both units and 8 for Med-Surg, and bounds 1 to 6 hold for the Cost schedule offered for Med-Surg", async () => {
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
      const written = checkBounds("Med-Surg written", g.working);
      const { drafts, overtime, agency, hoursLine, ratioLine, spreadLines } =
        written;
      const mismatchPct = written.mismatchPct;
      expect
        .soft(
          g.result.hardViolations.map(
            (v) => `${v.ruleId} ${v.description} ${v.shiftId ?? ""}`,
          ),
          "bound 1: hard violations from evaluateSchedule",
        )
        .toEqual([]);

      // The job's audit entry for the Fairness pick: which build was written,
      // and the six fairness figures of every build.
      const { db } = await import("@/db");
      const schema = await import("@/db/schema");
      const { eq } = await import("drizzle-orm");
      const { compareFairness } =
        await import("@/lib/scenarios/fairness-order");
      type Figures = import("@/lib/scenarios/fairness-order").FairnessFigures;
      const fairEntry = db
        .select()
        .from(schema.exceptionLog)
        .where(eq(schema.exceptionLog.entityId, g.scheduleId))
        .all()
        .map((e) => e.newState as Record<string, unknown>)
        .find((state) => state.variant === "fair") as {
        storedCandidate: string;
        candidates: Record<string, { figures: Figures; inPool: boolean }>;
      };
      expect(fairEntry, "the audit entry of the Fairness pick").toBeDefined();

      // ── Bound 9 (2026-12-06): the baseline build holds every weekend
      // exchange that costs nothing. Run again on it, the guarded Fairness
      // sweep finds nothing free left to take. The guard belongs to the
      // baseline build only (spec 2026-12-12, 5.7): the other builds are not
      // guarded, so the check runs when the schedule written is the baseline,
      // which is the build this bound has always checked. ──
      const { takeFreeFairnessExchanges } =
        await import("@/lib/engine/scheduler/runner");
      // "nothing_found" and not merely "not taken": a batch the check refused
      // would also be not taken, and would leave free exchanges in the
      // baseline. Since 1.24.0 the baseline ends with rounds of free
      // exchanges and run breaking (the runner's freeExchangesAndRuns), so
      // this also checks that the rounds end with nothing free left on this
      // sample (measured 2026-12-13: "nothing_found" in each of the three
      // runs here whose written schedule is the baseline; on the 12-week
      // vacancy roster the last round can end on "not_kinder", a batch the
      // free-exchange test itself refuses).
      if (fairEntry.storedCandidate === "baseline")
        expect
          .soft(
            takeFreeFairnessExchanges(
              { assignments: drafts, understaffed: [] },
              ctx,
            ).reason,
            "bound 9: the free sweep still finds an exchange in the baseline",
          )
          .toBe("nothing_found");
      // And the schedule written has no overtime a move can relieve.
      const { relievableOvertime } =
        await import("@/lib/engine/scheduler/overtime-relief");
      expect
        .soft(
          relievableOvertime(drafts, ctx).length,
          "bound 9: relievable overtime in the schedule written",
        )
        .toBe(0);
      // The schedule written is at least as fair as the baseline build, on
      // the fairness order (it is the fairest of the pool, which holds the
      // baseline).
      expect
        .soft(
          compareFairness(
            fairEntry.candidates[fairEntry.storedCandidate].figures,
            fairEntry.candidates.baseline.figures,
          ),
          `the schedule written (${fairEntry.storedCandidate}) is not less fair than the baseline`,
        )
        .toBeLessThanOrEqual(0);

      // ── The ICU schedule, generated after Med-Surg's: bounds 1 to 6 with the
      // ICU's mix (2 RN, no LVN, no CNA), its hard violations, and nobody from
      // the other unit ──
      const icuChecks = await unitBounds(icu, ICU_MIX);
      expect
        .soft(icu.shiftIds.length, "ICU number of shifts")
        .toBeGreaterThan(0);
      const icuWritten = icuChecks.checkBounds("ICU written", icu.working);
      expect
        .soft(
          icu.result.hardViolations.map(
            (v) => `${v.ruleId} ${v.description} ${v.shiftId ?? ""}`,
          ),
          "ICU, bound 1: hard violations from evaluateSchedule",
        )
        .toEqual([]);
      const icuPerDiem = icuWritten.drafts.filter(
        (d) => icu.ctx.staffMap.get(d.staffId)?.employmentType === "per_diem",
      ).length;
      const crossUnit = [g, icu].flatMap((run) =>
        run.working
          .filter((a) => run.staffById.get(a.staffId)?.homeUnit !== run.unit)
          .map((a) => run.staffById.get(a.staffId)?.lastName),
      );
      console.log(
        `[fair-hours] ${label}, seed ${seed}: ICU hours ${icuWritten.hoursLine.join("; ")} | hours/target ${icuWritten.ratioLine.join("; ")} | spread vs share ${icuWritten.spreadLines.join("; ")} | per-diem shifts ${icuPerDiem} | against preference ${icuWritten.mismatchPct.toFixed(1)}% | overtime ${icuWritten.overtime.length} agency ${icuWritten.agency.length} | cross-unit assignments ${crossUnit.length}`,
      );

      // ── Bound 8: greedy + repair + local search + levelling under 1 s ──
      // Timed with performance.now() (the harness fakes only Date) around
      // direct calls to the four phases, in the order and with the weights and
      // iteration count the runner uses for the baseline build. The two sweeps between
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

      // ── Bounds 1 to 6 also hold for the Cost schedule when it is offered ──
      // The Fairness row is the schedule written, checked above (its stored
      // snapshot is that schedule). A Cost row that is not offered stores the
      // Fairness schedule again. An offered one is checked from its stored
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
        offered: boolean | null;
        estimatedCost: { total: number };
        assignmentSnapshot: Placed[] | null;
      }[];
      expect(stored.map((x) => x.name).sort()).toEqual([
        "Cost Optimized",
        "Fairness Optimized",
      ]);
      const fairRow = stored.find((x) => x.name === "Fairness Optimized")!;
      const pairsOf = (rows: { shiftId: string; staffId: string }[]) =>
        rows.map((a) => `${a.shiftId}|${a.staffId}`).sort();
      expect
        .soft(
          pairsOf(fairRow.assignmentSnapshot ?? []),
          "the Fairness row stores the schedule written",
        )
        .toEqual(pairsOf(g.working));
      const variantLines: string[] = [
        `Fairness Optimized: ${fairEntry.storedCandidate}`,
      ];
      const offeredRows = stored.filter(
        (x) => x.name === "Cost Optimized" && x.offered === true,
      );
      for (const v of stored.filter((x) => x.name === "Cost Optimized"))
        variantLines.push(
          `${v.name} ${v.offered ? "offered" : "same as Fairness (not offered)"}`,
        );
      for (const v of offeredRows) {
        // An offered Cost schedule costs at least $50 less than the Fairness
        // schedule (the sample has a rate for everyone).
        expect
          .soft(
            fairRow.estimatedCost.total - v.estimatedCost.total,
            `${v.name}: at least $50 cheaper than the Fairness schedule`,
          )
          .toBeGreaterThanOrEqual(50);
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
      if (offeredRows.length > 0) sampleRuns.withOfferedVariant++;
    });
  });

  // On this fully staffed sample the Cost card is offered on some runs and
  // not on others (a saving under $50 is not offered), so "bounds 1 to 6
  // hold for the offered Cost schedule" may check nothing on a run. Offered
  // Cost schedules are also checked on the rosters that produce them
  // (short-staffed-sample.test.ts and two-cards-bounds.test.ts apply them
  // through the route and check their hard rules). What must hold here is
  // that every run was checked.
  it("every sample run was checked", () => {
    if (sampleRuns.checked === 0) return; // a -t filter left them out
    expect(sampleRuns.checked).toBe(SAMPLE_RUN_COUNT);
    console.log(
      `[fair-hours] sample runs with a Cost card offered: ${sampleRuns.withOfferedVariant} of ${sampleRuns.checked}`,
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
      //
      // Overtime may rise only by the gaps filled over the baseline (the
      // coordinator's ruling 1, 2026-12-19). With paired weekends (1.26.0)
      // every seed gives 106 places, 17 charge duties, 20 overtime; f2b5966,
      // the commit before, gives 104 / 17 / 18 on the same roster and seeds.
      // All five RNs already work 3 shifts (36 h) in each week at f2b5966, so
      // every further RN shift is overtime: 48 RN shifts and 18 overtime there,
      // 50 and 20 here. The two added are rn3-3's fifth shift in the week of
      // 2 March and rn5-1's fifth in the week of 9 March; they fill RN places
      // open at f2b5966 (day shifts of 8, 10, 11 and 15 March are each one RN
      // short there, 8 and 15 March also without charge, and filled here,
      // while 13 and 14 March days open instead). No overtime here sits off a
      // filled gap: overtime = RN shifts - 30 in both.
      const gapsFilledOverBefore = Math.max(
        0,
        r.placesFilled +
          r.shiftsWithValidCharge -
          (before.placesFilled + before.shiftsWithValidCharge),
      );
      expect
        .soft(
          r.placesFilled + r.shiftsWithValidCharge,
          "places filled + shifts with a valid charge nurse",
        )
        .toBeGreaterThanOrEqual(
          before.placesFilled + before.shiftsWithValidCharge,
        );
      expect
        .soft(r.overtime, "overtime, plus one per gap filled over before")
        .toBeLessThanOrEqual(before.overtime + gapsFilledOverBefore);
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
        // Restated in the form of the two-week bound (the coordinator's
        // ruling 2, 2026-12-19). With paired weekends (1.26.0) every seed
        // gives 312 places, 56 charge duties, 54 overtime (before: 314 / 50 /
        // 56). The pool (total gaps, compareCoverage) chose the Fairness
        // build's own run, 24 places short + 28 charge duties missing = 52
        // gaps, over the baseline, 20 + 33 = 53: 4 fewer places filled and 5
        // more charge duties covered than the baseline. At f2b5966 the
        // baseline was written (22 + 34 = 56; own run 26 + 38 = 64). The sum
        // may not fall, overtime may rise only by the gaps filled over before,
        // and places alone may not fall by more than two.
        const gapsFilledOverBefore = Math.max(
          0,
          r.placesFilled +
            r.shiftsWithValidCharge -
            (before.placesFilled + before.shiftsWithValidCharge),
        );
        expect
          .soft(
            r.placesFilled + r.shiftsWithValidCharge,
            "places filled + shifts with a valid charge nurse",
          )
          .toBeGreaterThanOrEqual(
            before.placesFilled + before.shiftsWithValidCharge,
          );
        expect
          .soft(r.overtime, "overtime, plus one per gap filled over before")
          .toBeLessThanOrEqual(before.overtime + gapsFilledOverBefore);
        expect
          .soft(r.placesFilled, "staff places filled alone")
          .toBeGreaterThanOrEqual(before.placesFilled - 2);
      });
    },
  );
});
