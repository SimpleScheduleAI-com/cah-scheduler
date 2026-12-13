/**
 * The charge flag invariant through the real generation job (1.25.1): no
 * shift that requires a charge nurse is reported without one while a nurse
 * on it may be charge. Stress test B3 (ICU nights of 2027-01-08 and
 * 2027-01-15): repair filled a short RN place on a night with no charge nurse
 * by releasing a Level 4 charge-qualified RN from that day's shift, without
 * the flag, and no later step flagged her; the card, the audit entry and the
 * rule checker all reported the night without a charge nurse.
 *
 * The constructed case: a two-week ICU schedule (day and night, 2 RNs and a
 * charge nurse each) with three charge-capable staff RNs (one Level 5, two
 * Level 4) and two Level 3 agency RNs: too few for every shift, so some
 * shifts stay without a charge nurse (a truthful gap), and at the version
 * before the fix (da58960) the nights of 2026-03-05 and 2026-03-12 were
 * reported without one while a Level 4 charge-qualified RN worked them, on
 * every seed tried (1 to 4).
 */
import { describe, it, expect, vi } from "vitest";
import { trackHandle, useScratchDatabase } from "./sample-harness";

vi.setConfig({ testTimeout: 120_000 });

useScratchDatabase();

const DATES = Array.from({ length: 14 }, (_, i) =>
  new Date(Date.UTC(2026, 2, 2 + i)).toISOString().slice(0, 10),
);

const ROSTER = [
  { id: "rn5-a", level: 5, charge: true, agency: false },
  { id: "rn4-a", level: 4, charge: true, agency: false },
  { id: "rn4-b", level: 4, charge: true, agency: false },
  { id: "ag3-a", level: 3, charge: false, agency: true },
  { id: "ag3-b", level: 3, charge: false, agency: true },
];

/** Seeds the ICU case, runs one generation job with `seed` and reads what it stored. */
async function generate(seed: number) {
  vi.resetModules();
  const dbMod = await import("@/db");
  const schema = await import("@/db/schema");
  trackHandle(dbMod.sqlite);
  const { db } = dbMod;
  const { eq } = await import("drizzle-orm");

  db.insert(schema.unit)
    .values({ name: "ICU", minStaffDay: 2, minStaffNight: 2 })
    .run();
  db.insert(schema.censusBand)
    .values({
      id: "icu-band",
      name: "Normal",
      unit: "ICU",
      minPatients: 0,
      maxPatients: 4,
      requiredRNs: 2,
      requiredLPNs: 0,
      requiredCNAs: 0,
      color: "green",
    })
    .run();
  db.insert(schema.shiftDefinition)
    .values(
      (["day", "night"] as const).map((kind) => ({
        id: `icu-${kind}`,
        name: kind,
        shiftType: kind,
        startTime: kind === "day" ? "07:00" : "19:00",
        endTime: kind === "day" ? "19:00" : "07:00",
        durationHours: 12,
        unit: "ICU",
        requiredStaffCount: 2,
        requiresChargeNurse: true,
      })),
    )
    .run();
  db.insert(schema.rule)
    .values({
      name: "Charge Nurse Required",
      ruleType: "hard",
      category: "staffing",
      description: "Shifts requiring a charge nurse must have one assigned",
      parameters: { evaluator: "charge-nurse" },
      weight: 1.0,
    })
    .run();
  db.insert(schema.schedule)
    .values({
      id: "icu1",
      name: "ICU two weeks",
      startDate: DATES[0],
      endDate: DATES[DATES.length - 1],
      unit: "ICU",
      status: "draft",
    })
    .run();
  db.insert(schema.shift)
    .values(
      DATES.flatMap((date) =>
        ["day", "night"].map((kind) => ({
          id: `s-${date}-${kind}`,
          scheduleId: "icu1",
          shiftDefinitionId: `icu-${kind}`,
          date,
          censusBandId: "icu-band",
        })),
      ),
    )
    .run();
  for (const p of ROSTER)
    db.insert(schema.staff)
      .values({
        id: p.id,
        firstName: p.id,
        lastName: "Test",
        role: "RN",
        employmentType: p.agency ? "agency" : "full_time",
        fte: p.agency ? 0 : 1.0,
        hireDate: "2024-01-01",
        icuCompetencyLevel: p.level,
        isChargeNurseQualified: p.charge,
        homeUnit: "ICU",
        hourlyRate: p.agency ? 85 : 50,
      })
      .run();

  const job = db
    .insert(schema.generationJob)
    .values({ scheduleId: "icu1", status: "pending", progress: 0 })
    .returning()
    .get();
  const { runGenerationJob } = await import("@/lib/engine/scheduler/runner");
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  try {
    await runGenerationJob(job.id, "icu1", { seed });
  } finally {
    log.mockRestore();
  }
  const finished = db
    .select()
    .from(schema.generationJob)
    .where(eq(schema.generationJob.id, job.id))
    .get();
  expect(finished?.status, finished?.error ?? "").toBe("completed");

  const { canBeCharge } = await import("@/lib/staffing/qualifications");
  const { evaluateSchedule } = await import("@/lib/engine/rule-engine");
  const { isWorkingStatus } = await import("@/lib/staffing/load");
  const staff = new Map(
    db
      .select()
      .from(schema.staff)
      .all()
      .map((s) => [s.id, s]),
  );
  const working = db
    .select()
    .from(schema.assignment)
    .where(eq(schema.assignment.scheduleId, "icu1"))
    .all()
    .filter((a) => isWorkingStatus(a.status));
  const rows = db
    .select()
    .from(schema.scenario)
    .where(eq(schema.scenario.scheduleId, "icu1"))
    .all();
  const fairAudit = db
    .select()
    .from(schema.exceptionLog)
    .where(eq(schema.exceptionLog.entityId, "icu1"))
    .all()
    .map((e) => e.newState as Record<string, unknown>)
    .find((s) => s?.variant === "fair")!;

  type Pair = { shiftId: string; staffId: string; isChargeNurse: boolean };
  /** Shifts without a valid charge nurse, and those of them that hold a nurse who may be charge. */
  const gaps = (list: Pair[]) => {
    const shiftIds = DATES.flatMap((d) => [`s-${d}-day`, `s-${d}-night`]);
    let missing = 0;
    let missingStaffed = 0;
    const flaggable: string[] = [];
    for (const id of shiftIds) {
      const on = list.filter((a) => a.shiftId === id);
      if (on.some((a) => a.isChargeNurse && canBeCharge(staff.get(a.staffId))))
        continue;
      missing++;
      if (on.length > 0) missingStaffed++;
      if (on.some((a) => canBeCharge(staff.get(a.staffId)))) flaggable.push(id);
    }
    return { missing, missingStaffed, flaggable };
  };
  return {
    written: gaps(working),
    rows: rows.map((r) => ({
      name: r.name,
      ...gaps((r.assignmentSnapshot ?? []) as Pair[]),
    })),
    auditChargeMissing: fairAudit.chargeMissing as number,
    ruleBreaches: evaluateSchedule("icu1").hardViolations.filter(
      (v) => v.ruleId === "charge-nurse",
    ).length,
  };
}

describe("the charge flag invariant on a generated ICU schedule", () => {
  for (const seed of [1, 2])
    it(`seed ${seed}: no shift is reported without a charge nurse while a nurse on it may be charge`, async () => {
      const g = await generate(seed);
      // The case does leave shifts without a charge nurse: the gaps are real.
      expect(g.written.missing).toBeGreaterThan(0);
      expect(g.written.flaggable).toEqual([]);
      for (const r of g.rows) expect(r.flaggable, r.name).toEqual([]);
      // The audit text (the card's count) and the rule checker agree with the
      // schedule (the checker does not judge a shift nobody works).
      expect(g.auditChargeMissing).toBe(g.written.missing);
      expect(g.ruleBreaches).toBe(g.written.missingStaffed);
    });
});
