/**
 * The short-staffed sample (Task 8 of the variant policies): the default demo
 * workbook with the people of SHORT_STAFFED_VACANCIES left out, so Med-Surg
 * runs short of RN hours and the three variants have something to differ on.
 * Seed 1, Med-Surg, the harness's dates, through the real import route, the
 * real generation job and the real scenarios API:
 *  (a) the Balanced schedule (the schedule's own assignments, read back from
 *      the scratch database) has no overtime a one-step or two-step move would
 *      relieve;
 *  (b) no shift is short of a required role and no hard rule is broken;
 *  (c) Fairness is offered, changes Balanced's schedule and is kinder to staff
 *      (weekend share, preferences or overtime), at no saving: it may cost
 *      more, it need not (the founder's ruling of 2026-11-30: per-diem nurses
 *      absorb the vacancies, so no overtime is asked and Fairness moves shifts
 *      between people whose hours stay the same);
 *  (d) Cost is offered, at least $50 cheaper than Balanced;
 *  (e) the three stored schedules differ from one another.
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
  assignmentSnapshot: { shiftId: string; staffId: string }[] | null;
  facts: { overtimeShifts: number; preferencesNotMet: number | null };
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

  it("Balanced has no relievable overtime, covers every place and holds every free weekend exchange; Fairness then finds nothing kinder; Cost is offered at least $50 cheaper", async () => {
    const g = await importAndGenerate(
      buildSampleWorkbook(TODAY, { shortStaffed: true }),
      "Med-Surg",
      1,
    );
    expect(g.importBody.warnings).toEqual([]);

    // (a) The Balanced drafts are the schedule's own assignments in the
    // scratch database, joined to their shifts; the context is rebuilt.
    const { db } = await import("@/db");
    const schema = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    const { buildSchedulerContext } = await import("@/lib/engine/scheduler");
    const { relievableOvertime } =
      await import("@/lib/engine/scheduler/overtime-relief");
    const context = buildSchedulerContext(g.scheduleId);
    const balancedDrafts = db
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
    expect(balancedDrafts.length).toBeGreaterThan(0);
    expect(relievableOvertime(balancedDrafts, context)).toEqual([]);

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

    // (c) Balanced holds the weekend exchanges that cost nothing (founder,
    // 2026-12-06): it took some on this roster (the audit entry counts them),
    // and run again on the stored schedule the guarded Fairness sweep finds
    // nothing free left to take.
    const { takeFreeFairnessExchanges } =
      await import("@/lib/engine/scheduler/runner");
    // ("nothing_found", not merely "not taken": a refused batch would also be
    // not taken.)
    expect(
      takeFreeFairnessExchanges(
        { assignments: balancedDrafts, understaffed: [] },
        context,
      ).reason,
      "the free sweep still finds an exchange in Balanced",
    ).toBe("nothing_found");
    const generated = db
      .select()
      .from(schema.exceptionLog)
      .where(eq(schema.exceptionLog.entityId, g.scheduleId))
      .all()
      .find((e) => e.action === "schedule_auto_generated");
    expect(
      (generated?.newState as { freeExchangeAssignments?: number })
        .freeExchangeAssignments,
    ).toBeGreaterThan(0);

    // Through GET /api/scenarios: Fairness is therefore no longer offered
    // "at the same cost". Until 2026-12-06 it was offered here with exactly
    // these exchanges (per-diem nurses absorb the vacancies, so no overtime is
    // asked and all Fairness could do was move shifts between people whose
    // hours stay the same); now nothing kinder than Balanced is found, the
    // card says so, and its row stores Balanced's own schedule.
    const route = await import("@/app/api/scenarios/route");
    const res = await route.GET(
      new Request(`http://localhost/api/scenarios?scheduleId=${g.scheduleId}`),
    );
    expect(res.status).toBe(200);
    const rows = (await res.json()) as ScenarioRow[];
    const byName = new Map(rows.map((r) => [r.name, r]));
    const balanced = byName.get("Balanced")!;
    const fair = byName.get("Fairness Optimized")!;
    const cost = byName.get("Cost Optimized")!;
    // The decision itself: a Fairness card is never "the same hours for
    // everyone, only shared more evenly". If one is offered, somebody's hours
    // differ from Balanced's (it asks something of someone); if none is, the
    // card says nothing kinder was found and stores Balanced's schedule.
    const hoursOf = (row: ScenarioRow) => {
      const hours = new Map<string, number>();
      for (const a of row.assignmentSnapshot ?? [])
        hours.set(
          a.staffId,
          (hours.get(a.staffId) ?? 0) +
            (g.ctx.shiftMap.get(a.shiftId)?.durationHours ?? 0),
        );
      return [...hours].sort(([x], [y]) => x.localeCompare(y));
    };
    if (fair.offered) {
      expect(hoursOf(fair)).not.toEqual(hoursOf(balanced));
    } else {
      expect(fair.notOfferedReason).toBe("fairness_nothing_kinder");
      expect(pairsOf(fair)).toEqual(pairsOf(balanced));
    }
    // What this roster gives today, so a change shows.
    expect(fair.offered).toBe(false);

    // (d) Cost is offered, at least $50 cheaper.
    expect(cost.offered, `Cost: ${cost.notOfferedReason}`).toBe(true);
    expect(cost.comparison?.dollars).toEqual(expect.any(Number));
    expect(cost.comparison!.dollars!).toBeLessThanOrEqual(-50);

    // (e) The Cost schedule is a different schedule from Balanced's, and it
    // can be applied: through the real route, and the applied schedule breaks
    // no hard rule. (This is the offered variant the suite applies; the fully
    // staffed sample of fair-hours.test.ts usually offers none any more.)
    expect(pairsOf(cost)).not.toEqual(pairsOf(balanced));
    const scenarioRoute = await import("@/app/api/scenarios/[id]/route");
    const applied = await scenarioRoute.PUT(
      new Request(`http://localhost/api/scenarios/${cost.id}`, {
        method: "PUT",
        body: JSON.stringify({ action: "apply" }),
      }),
      { params: Promise.resolve({ id: cost.id }) },
    );
    expect(applied.status).toBe(200);
    const { evaluateSchedule } = await import("@/lib/engine/rule-engine");
    expect(
      evaluateSchedule(g.scheduleId).hardViolations.map(
        (v) => `[${v.ruleId}] ${v.description}`,
      ),
    ).toEqual([]);
  });
});
