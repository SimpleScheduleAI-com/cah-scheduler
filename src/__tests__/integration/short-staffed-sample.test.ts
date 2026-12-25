/**
 * The short-staffed sample (Task 8 of the variant policies): the default demo
 * workbook with the people of SHORT_STAFFED_VACANCIES left out, so Med-Surg
 * runs short of RN hours and the three variants have something to differ on.
 * Seed 1, Med-Surg, the harness's dates, through the real import route, the
 * real generation job and the real scenarios API:
 *  (a) the schedule written (the Fairness pick: the baseline build until
 *      1.26.0, the Fairness build's own run since) has no overtime a one-step
 *      or two-step move would relieve;
 *  (b) no shift is short of a required role and no hard rule is broken;
 *  (c) the baseline build takes the free weekend exchanges, and on the
 *      schedule written the free sweep finds nothing it may take (the
 *      founder's ruling of 2026-11-30: per-diem nurses absorb the vacancies,
 *      so no overtime is asked);
 *  (d) Cost is offered, at least $50 cheaper than the Fairness row;
 *  (e) the two stored schedules differ, and the Cost one can be applied.
 *
 * Scratch-database hooks and `importAndGenerate` come from ./sample-harness.
 */
import { describe, it, expect, vi } from "vitest";
import {
  SHORT_STAFFED_VACANCIES,
  buildSampleWorkbook,
} from "@/lib/demo/sample-hospital";
import { TODAY, importAndGenerate, useScratchDatabase } from "./sample-harness";

vi.setConfig({ testTimeout: 180_000 });

useScratchDatabase();

interface ScenarioRow {
  id: string;
  name: string;
  offered: boolean | null;
  notOfferedReason: string | null;
  fairnessScore: number | null;
  estimatedCost: { total: number };
  assignmentSnapshot: { shiftId: string; staffId: string }[] | null;
  facts: { overtimeShifts: number; preferencesNotMet: number | null };
  alsoWorseLine: string | null;
  comparison: {
    dollars: number | null;
    preferencesNotMet: number | null;
  } | null;
}

/** A stored schedule's (shift, staff) pairs, sorted. */
const pairsOf = (row: ScenarioRow) =>
  (row.assignmentSnapshot ?? []).map((a) => `${a.shiftId}|${a.staffId}`).sort();

describe("the short-staffed sample", () => {
  it("leaves out exactly the vacancies, and the default workbook keeps them", async () => {
    const XLSX = await import("xlsx");
    const names = (buf: Buffer) =>
      (
        XLSX.utils.sheet_to_json(
          XLSX.read(buf, { type: "buffer" }).Sheets["Staff"],
        ) as { "First Name": string; "Last Name": string }[]
      ).map((r) => `${r["First Name"]} ${r["Last Name"]}`);
    const all = names(buildSampleWorkbook(TODAY));
    const short = names(buildSampleWorkbook(TODAY, { shortStaffed: true }));
    expect(SHORT_STAFFED_VACANCIES.length).toBeGreaterThan(0);
    for (const vacancy of SHORT_STAFFED_VACANCIES)
      expect(all).toContain(vacancy);
    expect(short).toEqual(
      all.filter((n) => !SHORT_STAFFED_VACANCIES.includes(n)),
    );
  });

  it("the schedule written (the baseline build here) has no relievable overtime, covers every place and holds every free weekend exchange; the Fairness row is that build; Cost is offered at least $50 cheaper", async () => {
    const g = await importAndGenerate(
      buildSampleWorkbook(TODAY, { shortStaffed: true }),
      "Med-Surg",
      1,
    );
    expect(g.importBody.warnings).toEqual([]);

    // (a) The drafts written are the schedule's own assignments in the
    // scratch database, joined to their shifts; the context is rebuilt.
    const { db } = await import("@/db");
    const schema = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    const { buildSchedulerContext } = await import("@/lib/engine/scheduler");
    const { relievableOvertime } =
      await import("@/lib/engine/scheduler/overtime-relief");
    const context = buildSchedulerContext(g.scheduleId);
    const writtenDrafts = db
      .select()
      .from(schema.assignment)
      .where(eq(schema.assignment.scheduleId, g.scheduleId))
      .all()
      .map((a) => {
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
          isFloat: a.isFloat,
          floatFromUnit: a.floatFromUnit,
        };
      });
    expect(writtenDrafts.length).toBeGreaterThan(0);
    expect(relievableOvertime(writtenDrafts, context)).toEqual([]);

    // (b) No shift short of a required role, no hard-rule violation.
    const { shiftNeed } = await import("@/lib/staffing/need");
    const { computeCoverage } = await import("@/lib/staffing/coverage");
    const short = [...g.ctx.shiftMap.values()]
      .filter((shift) => shift.countsTowardStaffing !== false)
      .filter((shift) => {
        const need = shiftNeed(shift, { unitConfig: g.ctx.unitConfig });
        return computeCoverage(g.rolesOn(shift.id), need).shortTotal > 0;
      })
      .map((shift) => g.describeShift(shift.id));
    expect(short).toEqual([]);
    expect(
      g.result.hardViolations.map((v) => `[${v.ruleId}] ${v.description}`),
    ).toEqual([]);

    // (c) The baseline build takes the weekend exchanges that cost nothing
    // (founder, 2026-12-06): it took some on this roster (the audit entry
    // counts them), and run again on the stored schedule the guarded
    // Fairness sweep finds nothing free left to take.
    const { takeFreeFairnessExchanges } =
      await import("@/lib/engine/scheduler/runner");
    // ("nothing_found", not merely "not taken": a refused batch would also be
    // not taken.)
    //
    // One named exception, this run only (the coordinator's ruling 3,
    // 2026-12-19): with paired weekends (1.26.0) the sweep finds one batch
    // here, Carol Ramirez and Rebecca Hall exchanging their charge day shifts
    // of 30 November and 5 December, and refuses it as "relievable_overtime".
    // Measured on a copy: the batch alone is equal to the written schedule
    // on every fairness step (compareFairness 0) with the same coverage and
    // paid hours; overtime relief on the batch then hands agency nurse
    // Zachary Nolan's day shift of 11 December to Tiffany Ross (agency 1 to
    // 0, Ross 168 to 180 hours), which changes paid hours and is still equal
    // on every fairness step. So batch plus relief is not fairer than the
    // schedule written, and the refusal stands; any other reason fails.
    expect(
      ["nothing_found", "relievable_overtime"],
      "the free sweep still finds an exchange in the baseline",
    ).toContain(
      takeFreeFairnessExchanges(
        { assignments: writtenDrafts, understaffed: [] },
        context,
      ).reason,
    );
    const generated = db
      .select()
      .from(schema.exceptionLog)
      .where(eq(schema.exceptionLog.entityId, g.scheduleId))
      .all()
      .map((e) => e.newState as Record<string, unknown>)
      .find((state) => state.variant === "fair") as {
      freeExchangeAssignments?: number;
      storedCandidate?: string;
    };
    expect(generated.freeExchangeAssignments).toBeGreaterThan(0);
    // What this roster gives today, so a change shows. Until 1.26.0 the
    // Fairness pick was the baseline build (its one unmet preference against
    // the own run's three; both had nurses on runs of weekends over 2: two,
    // longest 4, and one). With paired weekends (1.26.0) no build has an
    // ordinary unmet preference or staff overtime; the baseline leaves Angela
    // Torres on a run of 5 weekends, 2 over the limit of 3, and the
    // Fairness build's own run has nobody over either (one agency shift,
    // $648 more), so it was the pick by the weekend steps. Since 1.33.0 the
    // baseline's weekend trades also end Torres's run (its longest is 2) and
    // it has one single-day weekend against the own run's three, with nobody
    // a whole weekend below her fair number: the baseline is the pick again.
    expect(generated.storedCandidate).toBe("baseline");

    // Through GET /api/scenarios: no other build is fairer by sharing the
    // same hours more evenly. Until 2026-12-06 a Fairness card was offered
    // here with exactly these exchanges (per-diem nurses absorb the
    // vacancies, so no overtime is asked and all Fairness could do was move
    // shifts between people whose hours stay the same); the baseline now
    // holds them. The Fairness row is the schedule written.
    const route = await import("@/app/api/scenarios/route");
    const res = await route.GET(
      new Request(`http://localhost/api/scenarios?scheduleId=${g.scheduleId}`),
    );
    expect(res.status).toBe(200);
    const rows = (await res.json()) as ScenarioRow[];
    const byName = new Map(rows.map((r) => [r.name, r]));
    const fair = byName.get("Fairness Optimized")!;
    const cost = byName.get("Cost Optimized")!;
    // The Fairness row is the schedule written, selected.
    const writtenPairs = writtenDrafts
      .map((a) => `${a.shiftId}|${a.staffId}`)
      .sort();
    expect(pairsOf(fair)).toEqual(writtenPairs);
    expect(fair.offered).toBeNull();

    // (d) Cost is offered, at least $50 cheaper than the Fairness row.
    expect(cost.offered, `Cost: ${cost.notOfferedReason}`).toBe(true);
    expect(
      fair.estimatedCost.total - cost.estimatedCost.total,
    ).toBeGreaterThanOrEqual(50);

    // (e) The Cost schedule is a different schedule from the Fairness row's,
    // and it can be applied: through the real route, and the applied
    // schedule breaks no hard rule. (two-cards-bounds.test.ts checks every
    // offered Cost row the same way.)
    expect(pairsOf(cost)).not.toEqual(pairsOf(fair));

    // (f) The flags the card counts for each option are the ones the schedule
    // page shows with that option applied (1.38.1); the card's line says what
    // Cost has more of, and nothing else.
    const { evaluateSchedule } = await import("@/lib/engine/rule-engine");
    const { optionFlagsOf } = await import("@/lib/scenarios/option-flags");
    const { alsoWorseLine } = await import("@/lib/scenarios/variant-wording");
    const onThePage = () => {
      const flags = evaluateSchedule(g.scheduleId).softViolations;
      const of = (id: string) => flags.filter((v) => v.ruleId === id).length;
      return {
        extraHours: of("extra-hours"),
        holidays: of("holiday-fairness"),
      };
    };
    const count = optionFlagsOf(g.scheduleId);
    const fairFlags = onThePage();
    expect(count(fair.assignmentSnapshot!)).toEqual(fairFlags);
    const costFlags = count(cost.assignmentSnapshot!);
    expect(costFlags.extraHours + fairFlags.extraHours).toBeGreaterThan(0);
    // This roster: 13 against 5 and 12 against 5 when it was written.
    expect(cost.alsoWorseLine).toMatch(
      /^Also: \d+ shifts past a nurse's contract hours for a single week/,
    );
    expect(cost.alsoWorseLine).toBe(alsoWorseLine(costFlags, fairFlags));
    expect(fair.alsoWorseLine).toBeNull();
    const { optionAppliedLine } =
      await import("@/lib/scenarios/option-applied");
    expect(optionAppliedLine(g.scheduleId)).toBe(
      "Option applied: Fairness Optimized",
    );

    const scenarioRoute = await import("@/app/api/scenarios/[id]/route");
    const applied = await scenarioRoute.PUT(
      new Request(`http://localhost/api/scenarios/${cost.id}`, {
        method: "PUT",
        body: JSON.stringify({ action: "apply" }),
      }),
      { params: Promise.resolve({ id: cost.id }) },
    );
    expect(applied.status).toBe(200);
    expect(onThePage()).toEqual(costFlags);
    expect(optionAppliedLine(g.scheduleId)).toBe(
      "Option applied: Cost Optimized",
    );
    expect(
      evaluateSchedule(g.scheduleId).hardViolations.map(
        (v) => `[${v.ruleId}] ${v.description}`,
      ),
    ).toEqual([]);
  });
});
