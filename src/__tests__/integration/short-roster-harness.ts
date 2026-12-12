/**
 * The deliberately short roster of mixed-roster-generation.test.ts ("short of
 * RNs": 2 Level 5 charge RNs + 3 Level 3 RNs, 6 LVNs, 6 CNAs, all full time at
 * FTE 1.0, a two-week schedule of Normal-band day and night shifts that need
 * 2 RN + 1 LVN + 1 CNA each), run through the full generation job (two weeks, or the number of weeks the
 * caller asks for).
 *
 * Copied from that file's seeding code so fair-hours.test.ts (bound 7) and the
 * scratch run on the parent commit of Fair Hours (which has no other helper)
 * measure the same schedule. Uses only the scratch-database hooks of
 * ./sample-harness.ts (`useScratchDatabase`) and APIs that exist on both sides.
 */
import { vi } from "vitest";
import { trackHandle } from "./sample-harness";

/** `weeks` weeks of dates from Monday 2026-03-02 (two weeks by default). */
function datesFor(weeks: number): string[] {
  return Array.from({ length: weeks * 7 }, (_, i) =>
    new Date(Date.UTC(2026, 2, 2 + i)).toISOString().slice(0, 10),
  );
}

type StaffSeed = {
  id: string;
  role: "RN" | "LPN" | "CNA";
  level: number;
  chargeQualified: boolean;
};

function group(
  prefix: string,
  count: number,
  role: StaffSeed["role"],
  level: number,
  chargeQualified: boolean,
): StaffSeed[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `${prefix}-${i + 1}`,
    role,
    level,
    chargeQualified,
  }));
}

export const SHORT_ROSTER: StaffSeed[] = [
  ...group("rn5", 2, "RN", 5, true),
  ...group("rn3", 3, "RN", 3, false),
  ...group("lvn", 6, "LPN", 3, false),
  ...group("cna", 6, "CNA", 2, false),
];

/**
 * Seeds the unit, rules, schedule and the short roster in the scratch
 * database, runs one generation job with `seed`, and counts what the written (Fairness)
 * schedule holds: places filled (staff places of every shift that counts
 * toward staffing, by the shared need and coverage calculation), the places
 * needed, the shifts that require a charge nurse and how many hold a flagged
 * nurse who `canBeCharge`, and the assignments flagged as overtime.
 */
export async function runShortRoster(seed: number, weeks = 2) {
  const DATES = datesFor(weeks);
  vi.resetModules();
  const dbMod = await import("@/db");
  const schema = await import("@/db/schema");
  trackHandle(dbMod.sqlite);
  const { db } = dbMod;
  const { eq } = await import("drizzle-orm");

  db.insert(schema.unit)
    .values({ name: "Med-Surg", minStaffDay: 3, minStaffNight: 3 })
    .run();
  db.insert(schema.censusBand)
    .values({
      id: "green-ms",
      name: "Green",
      unit: "Med-Surg",
      minPatients: 0,
      maxPatients: 10,
      requiredRNs: 2,
      requiredLPNs: 1,
      requiredCNAs: 1,
      color: "green",
    })
    .run();
  db.insert(schema.shiftDefinition)
    .values([
      {
        id: "ms-day",
        name: "Day",
        shiftType: "day",
        startTime: "07:00",
        endTime: "19:00",
        durationHours: 12,
        unit: "Med-Surg",
        requiredStaffCount: 4,
        requiresChargeNurse: true,
      },
      {
        id: "ms-night",
        name: "Night",
        shiftType: "night",
        startTime: "19:00",
        endTime: "07:00",
        durationHours: 12,
        unit: "Med-Surg",
        requiredStaffCount: 4,
        requiresChargeNurse: true,
      },
    ])
    .run();
  db.insert(schema.rule)
    .values([
      {
        name: "Minimum Staff Per Shift",
        ruleType: "hard",
        category: "staffing",
        description: "Each shift must meet the minimum staff count",
        parameters: { evaluator: "min-staff" },
        weight: 1.0,
      },
      {
        name: "Charge Nurse Required",
        ruleType: "hard",
        category: "staffing",
        description: "Shifts requiring a charge nurse must have one assigned",
        parameters: { evaluator: "charge-nurse" },
        weight: 1.0,
      },
      {
        name: "Level 2 Supervision",
        ruleType: "hard",
        category: "skill",
        description: "Level 2 staff in ICU/ER must have Level 4+ supervision",
        parameters: { evaluator: "level2-supervision" },
        weight: 1.0,
      },
    ])
    .run();
  db.insert(schema.schedule)
    .values({
      id: "sch1",
      name: "Test",
      startDate: DATES[0],
      endDate: DATES[DATES.length - 1],
      unit: "Med-Surg",
      status: "draft",
    })
    .run();
  db.insert(schema.shift)
    .values(
      DATES.flatMap((date) =>
        ["day", "night"].map((kind) => ({
          id: `s-${date}-${kind}`,
          scheduleId: "sch1",
          shiftDefinitionId: `ms-${kind}`,
          date,
          censusBandId: "green-ms",
        })),
      ),
    )
    .run();
  for (const p of SHORT_ROSTER) {
    db.insert(schema.staff)
      .values({
        id: p.id,
        firstName: p.id,
        lastName: "Test",
        role: p.role,
        employmentType: "full_time",
        fte: 1.0,
        hireDate: "2024-01-01",
        icuCompetencyLevel: p.level,
        isChargeNurseQualified: p.chargeQualified,
        homeUnit: "Med-Surg",
      })
      .run();
  }

  const job = db
    .insert(schema.generationJob)
    .values({
      scheduleId: "sch1",
      status: "pending",
      progress: 0,
      currentPhase: "Queued",
    })
    .returning()
    .get();
  const { runGenerationJob } = await import("@/lib/engine/scheduler/runner");
  // The sweeps report their pass counts through the [scheduler] log lines;
  // collect them so a test can see whether one ran to its 500-pass cap.
  const overtimeSweepPasses: number[] = [];
  const sweepCapWarnings: string[] = [];
  const logSpy = vi.spyOn(console, "log").mockImplementation((...args) => {
    const m = /overtimeReductionSweep: (\d+) iterations/.exec(String(args[0]));
    if (m) overtimeSweepPasses.push(Number(m[1]));
  });
  const warnSpy = vi.spyOn(console, "warn").mockImplementation((...args) => {
    if (/hit \d+-iteration cap/.test(String(args[0])))
      sweepCapWarnings.push(String(args[0]));
  });
  try {
    await runGenerationJob(job.id, "sch1", { seed });
  } finally {
    logSpy.mockRestore();
    warnSpy.mockRestore();
  }
  const finished = db
    .select()
    .from(schema.generationJob)
    .where(eq(schema.generationJob.id, job.id))
    .get();
  if (finished?.status !== "completed" || finished.error)
    throw new Error(`short roster job failed: ${finished?.error}`);

  const { buildContext } = await import("@/lib/engine/rule-engine");
  const { isWorkingStatus } = await import("@/lib/staffing/load");
  const { shiftNeed } = await import("@/lib/staffing/need");
  const { computeCoverage } = await import("@/lib/staffing/coverage");
  const ctx = buildContext("sch1");
  const staffById = new Map(
    db
      .select()
      .from(schema.staff)
      .all()
      .map((s) => [s.id, s]),
  );
  const working = db
    .select()
    .from(schema.assignment)
    .where(eq(schema.assignment.scheduleId, "sch1"))
    .all()
    .filter((a) => isWorkingStatus(a.status));

  const { canBeCharge } = await import("@/lib/staffing/qualifications");
  let placesNeeded = 0;
  let placesFilled = 0;
  let shiftsWithValidCharge = 0;
  let chargeShifts = 0;
  for (const [shiftId, shift] of ctx.shiftMap) {
    if (shift.requiresChargeNurse) {
      chargeShifts++;
      if (
        working.some(
          (a) =>
            a.shiftId === shiftId &&
            a.isChargeNurse &&
            canBeCharge(staffById.get(a.staffId)),
        )
      )
        shiftsWithValidCharge++;
    }
    if (shift.countsTowardStaffing === false) continue;
    const need = shiftNeed(shift, ctx);
    const roles = working
      .filter((a) => a.shiftId === shiftId)
      .map((a) => staffById.get(a.staffId)?.role ?? "");
    placesNeeded += need.total;
    placesFilled += need.total - computeCoverage(roles, need).shortTotal;
  }
  return {
    seed,
    placesNeeded,
    placesFilled,
    chargeShifts,
    shiftsWithValidCharge,
    overtime: working.filter((a) => a.isOvertime).length,
    assignments: working.length,
    overtimeSweepPasses,
    sweepCapWarnings,
  };
}
