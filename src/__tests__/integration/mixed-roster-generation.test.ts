/**
 * Generate-then-check on a mixed roster (RN + LVN + CNA).
 *
 * The generator is headcount-based in this release, so the schedule it writes
 * may be short of a role on some shifts. What must hold is that everything
 * downstream tells the truth about it: the rule checker, the coverage
 * calculation, the scenario card text, and who is stored as charge.
 *
 * Same scratch-DB pattern as src/__tests__/staffing/readers-agree.test.ts.
 */
import {
  describe,
  it,
  expect,
  beforeAll,
  beforeEach,
  afterEach,
  afterAll,
  vi,
} from "vitest";
import { spawnSync } from "child_process";
import fs from "fs";
import path from "path";
import os from "os";

vi.setConfig({ testTimeout: 120_000 });

const ORIGINAL_ENV = { ...process.env };

let baseDir: string;
let templateDbPath: string;
let scratchDbPath: string;
let testSeq = 0;
let openHandles: import("better-sqlite3").Database[] = [];

beforeAll(() => {
  baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "mixed-roster-test-"));
  templateDbPath = path.join(baseDir, "template.db");
  const push = spawnSync("npx", ["drizzle-kit", "push", "--force"], {
    cwd: process.cwd(),
    shell: true,
    encoding: "utf8",
    env: { ...process.env, DATABASE_PATH: templateDbPath },
  });
  if (push.status !== 0) {
    throw new Error(
      `drizzle-kit push failed for template DB: ${push.stdout}\n${push.stderr}`,
    );
  }
}, 60_000);

beforeEach(() => {
  scratchDbPath = path.join(baseDir, `scratch-${testSeq++}.db`);
  fs.copyFileSync(templateDbPath, scratchDbPath);
  process.env.DATABASE_PATH = scratchDbPath;
});

afterEach(() => {
  for (const handle of openHandles) {
    try {
      handle.close();
    } catch {
      // already closed
    }
  }
  openHandles = [];
  process.env = { ...ORIGINAL_ENV };
});

afterAll(() => {
  fs.rmSync(baseDir, { recursive: true, force: true });
});

const DATES = [
  "2026-03-02",
  "2026-03-03",
  "2026-03-04",
  "2026-03-05",
  "2026-03-06",
  "2026-03-07",
  "2026-03-08",
];

type StaffSeed = {
  id: string;
  role: "RN" | "LPN" | "CNA";
  level: number;
  chargeQualified: boolean;
};

function rosterSeed(): StaffSeed[] {
  const roster: StaffSeed[] = [];
  for (let i = 1; i <= 2; i++)
    roster.push({
      id: `rn5-${i}`,
      role: "RN",
      level: 5,
      chargeQualified: true,
    });
  for (let i = 1; i <= 2; i++)
    roster.push({
      id: `rn4-${i}`,
      role: "RN",
      level: 4,
      chargeQualified: true,
    });
  for (let i = 1; i <= 4; i++)
    roster.push({
      id: `rn3-${i}`,
      role: "RN",
      level: 3,
      chargeQualified: false,
    });
  for (let i = 1; i <= 4; i++)
    roster.push({
      id: `lvn-${i}`,
      role: "LPN",
      level: 3,
      chargeQualified: false,
    });
  for (let i = 1; i <= 4; i++)
    roster.push({
      id: `cna-${i}`,
      role: "CNA",
      level: 2,
      chargeQualified: false,
    });
  return roster;
}

/** Seeds the unit, rules, schedule and roster, then runs one generation job. */
async function seedAndGenerate() {
  vi.resetModules();
  const dbMod = await import("@/db");
  const schema = await import("@/db/schema");
  openHandles.push(dbMod.sqlite);
  const { db } = dbMod;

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
  // Same rule rows the import route creates for these two rules.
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
  for (const p of rosterSeed()) {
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

  // The job row is created the way /api/scenarios/generate creates it.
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
  await runGenerationJob(job.id, "sch1");

  return { db, schema, jobId: job.id };
}

describe("generate then check, mixed roster", () => {
  it("the checker, coverage, scenario card and charge flag all tell the truth", async () => {
    const { db, schema, jobId } = await seedAndGenerate();
    const { eq } = await import("drizzle-orm");

    const job = db
      .select()
      .from(schema.generationJob)
      .where(eq(schema.generationJob.id, jobId))
      .get();
    expect(job?.error).toBeNull();
    expect(job?.status).toBe("completed");

    const { evaluateSchedule, buildContext } =
      await import("@/lib/engine/rule-engine");
    const { shiftNeed } = await import("@/lib/staffing/need");
    const { computeCoverage } = await import("@/lib/staffing/coverage");
    const { isWorkingStatus } = await import("@/lib/staffing/load");
    const { canBeCharge } = await import("@/lib/staffing/qualifications");

    const result = evaluateSchedule("sch1");
    const minStaffViolations = result.hardViolations.filter(
      (v) => v.ruleId === "min-staff",
    );

    // 1. No shift is left without a valid charge nurse.
    expect(
      result.hardViolations.filter((v) => v.ruleId === "charge-nurse"),
    ).toEqual([]);

    // 2. A Minimum Staff violation exists exactly when a role is short.
    const ctx = buildContext("sch1");
    const staffRows = db.select().from(schema.staff).all();
    const staffById = new Map(staffRows.map((s) => [s.id, s]));
    const assignments = db
      .select()
      .from(schema.assignment)
      .where(eq(schema.assignment.scheduleId, "sch1"))
      .all();
    expect(assignments.length).toBeGreaterThan(0);
    for (const [shiftId, shift] of ctx.shiftMap) {
      const need = shiftNeed(shift, ctx);
      const roles = assignments
        .filter((a) => a.shiftId === shiftId && isWorkingStatus(a.status))
        .map((a) => staffById.get(a.staffId)?.role ?? "");
      const short = computeCoverage(roles, need).shortTotal > 0;
      const flagged = minStaffViolations.some((v) => v.shiftId === shiftId);
      expect(flagged, `shift ${shiftId}`).toBe(short);
    }

    // 3. The Balanced card says "Full coverage achieved." only when the
    //    checker agrees; otherwise it counts the short shifts.
    const balanced = db
      .select()
      .from(schema.scenario)
      .where(eq(schema.scenario.scheduleId, "sch1"))
      .all()
      .find((s) => s.name === "Balanced");
    expect(balanced).toBeDefined();
    const description = balanced!.description ?? "";
    if (minStaffViolations.length === 0) {
      expect(description).toContain("Full coverage achieved.");
      expect(description).not.toContain("short of a required role");
    } else {
      expect(description).not.toContain("Full coverage achieved.");
      expect(description).toContain("short of a required role");
      const n = description.match(/(\d+) shift\(s\) short of a required role/);
      expect(n).not.toBeNull();
      expect(Number(n![1])).toBe(minStaffViolations.length);
    }

    // 4. Nobody who fails canBeCharge is stored as charge.
    for (const a of assignments.filter((x) => x.isChargeNurse)) {
      expect(canBeCharge(staffById.get(a.staffId)), `charge ${a.staffId}`).toBe(
        true,
      );
    }
  });
});
