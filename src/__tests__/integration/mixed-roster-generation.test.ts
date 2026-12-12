/**
 * Generate-then-check on mixed rosters (RN + LVN + CNA), with fixed seeds.
 *
 * The generator fills shifts by role. What must hold, end to end, is that the
 * generator's own "could not fill" list (the job's warnings) and the rule
 * checker's staffing violations agree, and that everything downstream (the
 * coverage calculation, the scenario card text, who is stored as charge) tells
 * the truth about the schedule that was written.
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

const DATES = Array.from({ length: 14 }, (_, i) =>
  new Date(Date.UTC(2026, 2, 2 + i)).toISOString().slice(0, 10),
);

const SEEDS = [1, 2, 3];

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

const ROSTERS: Record<string, StaffSeed[]> = {
  "enough of every role": [
    ...group("rn5", 2, "RN", 5, true),
    ...group("rn4", 4, "RN", 4, true),
    ...group("rn3", 6, "RN", 3, false),
    ...group("lvn", 6, "LPN", 3, false),
    ...group("cna", 6, "CNA", 2, false),
  ],
  "no LVNs, spare RNs": [
    ...group("rn5", 2, "RN", 5, true),
    ...group("rn4", 4, "RN", 4, true),
    ...group("rn3", 11, "RN", 3, false),
    ...group("cna", 6, "CNA", 2, false),
  ],
  "short of RNs": [
    ...group("rn5", 2, "RN", 5, true),
    ...group("rn3", 3, "RN", 3, false),
    ...group("lvn", 6, "LPN", 3, false),
    ...group("cna", 6, "CNA", 2, false),
  ],
};

const STAFFING_RULES = ["min-staff", "charge-nurse", "level2-supervision"];

/**
 * Seeds the unit, rules, schedule and roster, runs one generation job with the
 * given seed, and reads back everything the assertions need.
 */
async function generate(roster: StaffSeed[], seed: number) {
  vi.resetModules();
  const dbMod = await import("@/db");
  const schema = await import("@/db/schema");
  openHandles.push(dbMod.sqlite);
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
  // Same rule rows the import route creates for these three rules.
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
  for (const p of roster) {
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
  await runGenerationJob(job.id, "sch1", { seed });

  const finished = db
    .select()
    .from(schema.generationJob)
    .where(eq(schema.generationJob.id, job.id))
    .get();
  expect(finished?.error).toBeNull();
  expect(finished?.status).toBe("completed");
  const warnings = finished?.warnings ?? [];

  const { evaluateSchedule, buildContext } =
    await import("@/lib/engine/rule-engine");
  const { isWorkingStatus } = await import("@/lib/staffing/load");
  const result = evaluateSchedule("sch1");
  const ctx = buildContext("sch1");

  const staffById = new Map(
    db
      .select()
      .from(schema.staff)
      .all()
      .map((s) => [s.id, s]),
  );
  const assignments = db
    .select()
    .from(schema.assignment)
    .where(eq(schema.assignment.scheduleId, "sch1"))
    .all();
  const working = assignments.filter((a) => isWorkingStatus(a.status));
  const peopleOn = (shiftId: string) =>
    working
      .filter((a) => a.shiftId === shiftId)
      .map((a) => ({
        id: a.staffId,
        role: staffById.get(a.staffId)?.role ?? "",
        isCharge: a.isChargeNurse,
      }));

  // The row of the schedule written: the Fairness pick.
  const fair = db
    .select()
    .from(schema.scenario)
    .where(eq(schema.scenario.scheduleId, "sch1"))
    .all()
    .find((s) => s.name === "Fairness Optimized");

  const staffingViolations = result.hardViolations.filter((v) =>
    STAFFING_RULES.includes(v.ruleId),
  );

  /** Shift, people and violations, for a failure message. */
  const describeShift = (shiftId: string) => {
    const sh = ctx.shiftMap.get(shiftId);
    const people = peopleOn(shiftId)
      .map((p) => `${p.id}(${p.role}${p.isCharge ? ",charge" : ""})`)
      .join(" ");
    const viols = staffingViolations
      .filter((v) => v.shiftId === shiftId)
      .map((v) => `[${v.ruleId}] ${v.description}`)
      .join(" | ");
    const warn = warnings
      .filter((w) => w.shiftId === shiftId)
      .map((w) => `${w.shortByRole ?? "(charge)"}: ${w.reasons.join("; ")}`)
      .join(" | ");
    return `${shiftId} ${sh?.date} ${sh?.shiftType}: people=${people}; violations=${viols || "none"}; warnings=${warn || "none"}`;
  };

  return {
    seed,
    warnings,
    fair,
    result,
    ctx,
    staffById,
    assignments,
    working,
    peopleOn,
    staffingViolations,
    describeShift,
    shiftIds: [...ctx.shiftMap.keys()],
  };
}

type Generated = Awaited<ReturnType<typeof generate>>;

/** Assertions that hold for every roster: the Plan 1 truth-telling checks. */
async function expectTruthfulReaders(g: Generated) {
  const { shiftNeed } = await import("@/lib/staffing/need");
  const { computeCoverage } = await import("@/lib/staffing/coverage");
  const { canBeCharge } = await import("@/lib/staffing/qualifications");

  const minStaff = g.result.hardViolations.filter(
    (v) => v.ruleId === "min-staff",
  );

  // A Minimum Staff violation exists exactly when a role is short.
  expect(g.assignments.length).toBeGreaterThan(0);
  for (const [shiftId, shift] of g.ctx.shiftMap) {
    const need = shiftNeed(shift, g.ctx);
    const roles = g.peopleOn(shiftId).map((p) => p.role);
    const short = computeCoverage(roles, need).shortTotal > 0;
    const flagged = minStaff.some((v) => v.shiftId === shiftId);
    expect(flagged, `shift ${shiftId}`).toBe(short);
  }

  // The Fairness card (the schedule written) says "Full coverage achieved." only when the checker
  // finds no short role place, every shift that requires a charge nurse has
  // one, and every ICU/ER shift with staff has an RN who can supervise;
  // otherwise it counts each part that is not complete.
  const { isICUUnit } = await import("@/lib/engine/unit-utils");
  const { canSupervise } = await import("@/lib/staffing/qualifications");
  const chargeMissing = [...g.ctx.shiftMap.values()].filter(
    (shift) =>
      shift.requiresChargeNurse &&
      !g
        .peopleOn(shift.id)
        .some((p) => p.isCharge && canBeCharge(g.staffById.get(p.id))),
  ).length;
  const supervisorMissing = [...g.ctx.shiftMap.values()].filter(
    (shift) =>
      isICUUnit(shift.unit) &&
      g.peopleOn(shift.id).length > 0 &&
      !g.peopleOn(shift.id).some((p) => canSupervise(g.staffById.get(p.id))),
  ).length;
  expect(g.fair).toBeDefined();
  const description = g.fair!.description ?? "";
  const counted = (pattern: RegExp) => {
    const n = description.match(pattern);
    return n ? Number(n[1]) : 0;
  };
  if (minStaff.length === 0 && chargeMissing === 0 && supervisorMissing === 0) {
    expect(description).toContain("Full coverage achieved.");
    expect(description).not.toContain("short of a required role");
  } else {
    expect(description).not.toContain("Full coverage achieved.");
  }
  expect(counted(/(\d+) shift\(s\) short of a required role/)).toBe(
    minStaff.length,
  );
  expect(counted(/(\d+) shift\(s\) without a charge nurse/)).toBe(
    chargeMissing,
  );
  expect(counted(/(\d+) ICU\/ER shift\(s\) without an RN supervisor/)).toBe(
    supervisorMissing,
  );

  // Nobody who fails canBeCharge is stored as charge.
  for (const a of g.assignments.filter((x) => x.isChargeNurse)) {
    expect(canBeCharge(g.staffById.get(a.staffId)), `charge ${a.staffId}`).toBe(
      true,
    );
  }
}

/** No staffing violation and no warning at all. */
function expectFullyStaffed(g: Generated) {
  expect(
    g.staffingViolations.map((v) => g.describeShift(v.shiftId ?? "")),
    `seed ${g.seed}: staffing violations`,
  ).toEqual([]);
  expect(
    g.warnings.map((w) => g.describeShift(w.shiftId)),
    `seed ${g.seed}: job warnings`,
  ).toEqual([]);
}

/** Every working assignment as (date, shift type, person, charge flag). */
function scheduleTuples(g: Generated): string[] {
  return g.working
    .map((a) => {
      const sh = g.ctx.shiftMap.get(a.shiftId);
      const p = g.staffById.get(a.staffId);
      return `${sh?.date}|${sh?.shiftType}|${p?.firstName} ${p?.lastName}|${a.isChargeNurse ? "charge" : "-"}`;
    })
    .sort();
}

describe("generate then check, fixed seeds", () => {
  it("the same seed gives the same schedule (the Fairness pick, written)", async () => {
    const roster = ROSTERS["enough of every role"];
    const first = await generate(roster, 1);
    // a second, fresh scratch database for the second run
    scratchDbPath = path.join(baseDir, `scratch-${testSeq++}.db`);
    fs.copyFileSync(templateDbPath, scratchDbPath);
    process.env.DATABASE_PATH = scratchDbPath;
    const second = await generate(roster, 1);

    const a = scheduleTuples(first);
    expect(a.length).toBeGreaterThan(0);
    expect(scheduleTuples(second)).toEqual(a);
  });

  describe.each(SEEDS)("seed %i", (seed) => {
    it("enough of every role: full coverage, and the usual 2 RN + 1 LVN + 1 CNA", async () => {
      const g = await generate(ROSTERS["enough of every role"], seed);
      await expectTruthfulReaders(g);
      expectFullyStaffed(g);
      expect(g.fair?.description ?? "").toContain("Full coverage achieved.");

      let usual = 0;
      for (const shiftId of g.shiftIds) {
        const roles = g.peopleOn(shiftId).map((p) => p.role);
        expect(roles.length, g.describeShift(shiftId)).toBe(4);
        const rn = roles.filter((r) => r === "RN").length;
        expect(rn, g.describeShift(shiftId)).toBeGreaterThanOrEqual(2);
        if (
          rn === 2 &&
          roles.filter((r) => r === "LPN").length === 1 &&
          roles.filter((r) => r === "CNA").length === 1
        )
          usual++;
      }
      const pct = (100 * usual) / g.shiftIds.length;
      console.log(
        `[mixed-roster] enough of every role, seed ${seed}: ${usual}/${g.shiftIds.length} shifts (${pct.toFixed(1)}%) hold exactly 2 RN, 1 LPN, 1 CNA`,
      );
      expect(pct).toBeGreaterThanOrEqual(90);
    });

    it("no LVNs, spare RNs: full coverage, and RNs cover the LVN place", async () => {
      const g = await generate(ROSTERS["no LVNs, spare RNs"], seed);
      await expectTruthfulReaders(g);
      expectFullyStaffed(g);
      const withThreeRNs = g.shiftIds.filter(
        (id) => g.peopleOn(id).filter((p) => p.role === "RN").length === 3,
      );
      expect(
        withThreeRNs.length,
        `seed ${seed}: shifts holding 3 RNs`,
      ).toBeGreaterThanOrEqual(1);
    });

    it("short of RNs: the generator's warnings and the checker's violations name the same shifts", async () => {
      const g = await generate(ROSTERS["short of RNs"], seed);
      await expectTruthfulReaders(g);

      const minStaff = g.result.hardViolations.filter(
        (v) => v.ruleId === "min-staff",
      );
      expect(minStaff.length, `seed ${seed}`).toBeGreaterThanOrEqual(1);
      for (const v of minStaff) expect(v.description).toContain("RN");

      const warned = new Set(g.warnings.map((w) => w.shiftId));
      const flagged = new Set(g.staffingViolations.map((v) => v.shiftId ?? ""));
      const onlyOne = [
        ...[...warned].filter((id) => !flagged.has(id)),
        ...[...flagged].filter((id) => !warned.has(id)),
      ];
      expect(
        onlyOne.map((id) => g.describeShift(id)),
        `seed ${seed}: shifts in only one of warnings / violations`,
      ).toEqual([]);
      expect([...warned].sort()).toEqual([...flagged].sort());

      // The stored warnings carry the short places by role.
      expect(
        g.warnings.some((w) => (w.shortByRole ?? "").includes("RN")),
        `seed ${seed}: a warning names a short RN place`,
      ).toBe(true);

      // Nobody without an RN license sits in an RN place: at most 2 people
      // per shift are not RNs.
      for (const shiftId of g.shiftIds) {
        const notRN = g.peopleOn(shiftId).filter((p) => p.role !== "RN");
        expect(notRN.length, g.describeShift(shiftId)).toBeLessThanOrEqual(2);
      }
    });
  });
});
