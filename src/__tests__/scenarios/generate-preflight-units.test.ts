/**
 * POST /api/scenarios/generate, preflight: the staff of a unit are matched to
 * the schedule's unit by unit name (case and surrounding spaces ignored), as
 * the generator's context does, so a nurse stored with home unit "med-surg" is
 * counted for a "Med-Surg" schedule.
 *
 * Same scratch-DB pattern as src/__tests__/audit/audit-route-order.test.ts.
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

// The job runner is not started: only the preflight is under test.
vi.mock("@/lib/engine/scheduler/runner", () => ({
  runGenerationJob: vi.fn(async () => undefined),
}));

vi.setConfig({ testTimeout: 30_000 });

const ORIGINAL_ENV = { ...process.env };

let baseDir: string;
let templateDbPath: string;
let scratchDbPath: string;
let testSeq = 0;
let openHandles: import("better-sqlite3").Database[] = [];

beforeAll(() => {
  baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "generate-preflight-test-"));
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

async function seed(homeUnit: string | null, isActive = true) {
  vi.resetModules();
  const dbMod = await import("@/db");
  const schema = await import("@/db/schema");
  openHandles.push(dbMod.sqlite);
  const { db } = dbMod;
  db.insert(schema.unit)
    .values({ name: "Med-Surg", minStaffDay: 3, minStaffNight: 3 })
    .run();
  db.insert(schema.shiftDefinition)
    .values({
      id: "ms-day",
      name: "Day",
      shiftType: "day",
      startTime: "07:00",
      endTime: "19:00",
      durationHours: 12,
      unit: "Med-Surg",
      requiredStaffCount: 3,
    })
    .run();
  db.insert(schema.schedule)
    .values({
      id: "sch1",
      name: "Test",
      startDate: "2026-03-02",
      endDate: "2026-03-08",
      unit: "Med-Surg",
      status: "draft",
    })
    .run();
  db.insert(schema.shift)
    .values({
      id: "s1",
      scheduleId: "sch1",
      shiftDefinitionId: "ms-day",
      date: "2026-03-02",
    })
    .run();
  db.insert(schema.staff)
    .values({
      id: "ann",
      firstName: "Ann",
      lastName: "Test",
      role: "RN",
      employmentType: "full_time",
      hireDate: "2024-01-01",
      homeUnit,
      isActive,
    })
    .run();
}

async function generate() {
  const route = await import("@/app/api/scenarios/generate/route");
  const res = await route.POST(
    new Request("http://localhost/api/scenarios/generate", {
      method: "POST",
      body: JSON.stringify({ scheduleId: "sch1" }),
    }),
  );
  return {
    status: res.status,
    body: (await res.json()) as Record<string, string>,
  };
}

describe("generate preflight: unit names are matched, not compared exactly", () => {
  it('counts a nurse stored with home unit "med-surg" for a Med-Surg schedule', async () => {
    await seed("med-surg");
    const { status, body } = await generate();
    expect(body.error).toBeUndefined();
    expect(status).toBe(200);
    expect(body.jobId).toEqual(expect.any(String));
  });

  it("ignores surrounding spaces and case in the stored home unit", async () => {
    await seed("  MED-SURG ");
    expect((await generate()).status).toBe(200);
  });

  it("still says nobody is assigned when no active nurse names the unit", async () => {
    await seed("Float Pool");
    const { status, body } = await generate();
    expect(status).toBe(422);
    expect(body.error).toContain("No active staff are assigned to Med-Surg");
  });

  it("does not count an inactive nurse", async () => {
    await seed("med-surg", false);
    expect((await generate()).status).toBe(422);
  });
});
