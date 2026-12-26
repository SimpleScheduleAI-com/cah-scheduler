/**
 * Applying a variant is committed before the schedule is re-checked: if the
 * checker throws, the answer is still a success, with `complianceIssues: null`
 * ("could not be re-checked"), and the assignments are the variant's.
 *
 * Same scratch-DB pattern as src/__tests__/staffing/charge-writes.test.ts; the
 * checker is mocked to throw.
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

vi.mock("@/lib/engine/rule-engine", () => ({
  evaluateSchedule: () => {
    throw new Error("checker exploded");
  },
}));

vi.setConfig({ testTimeout: 30_000 });

const ORIGINAL_ENV = { ...process.env };

let baseDir: string;
let templateDbPath: string;
let scratchDbPath: string;
let testSeq = 0;
let openHandles: import("better-sqlite3").Database[] = [];

beforeAll(() => {
  baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "apply-recheck-test-"));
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

describe("applying a variant when the checker throws", () => {
  it("answers success with complianceIssues null, and the variant is applied", async () => {
    vi.resetModules();
    const dbMod = await import("@/db");
    const schema = await import("@/db/schema");
    openHandles.push(dbMod.sqlite);
    const { db } = dbMod;
    const { eq } = await import("drizzle-orm");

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
        requiredStaffCount: 4,
      })
      .run();
    db.insert(schema.schedule)
      .values({
        id: "sch1",
        name: "Test",
        startDate: "2026-03-02",
        endDate: "2026-03-02",
        unit: "Med-Surg",
        status: "draft",
      })
      .run();
    db.insert(schema.shift)
      .values({
        id: "s-day",
        scheduleId: "sch1",
        shiftDefinitionId: "ms-day",
        date: "2026-03-02",
      })
      .run();
    db.insert(schema.staff)
      .values({
        id: "rn1",
        firstName: "Rn",
        lastName: "One",
        role: "RN",
        employmentType: "full_time",
        hireDate: "2024-01-01",
        icuCompetencyLevel: 3,
        homeUnit: "Med-Surg",
      })
      .run();
    db.insert(schema.scenario)
      .values({
        id: "sc1",
        scheduleId: "sch1",
        name: "Balanced",
        assignmentSnapshot: [
          {
            shiftId: "s-day",
            staffId: "rn1",
            isChargeNurse: false,
            isOvertime: false,
          },
        ],
      })
      .run();

    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const route = await import("@/app/api/scenarios/[id]/route");
      const res = await route.PUT(
        new Request("http://x/api/scenarios/sc1", {
          method: "PUT",
          body: JSON.stringify({ action: "apply" }),
        }),
        { params: Promise.resolve({ id: "sc1" }) },
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        success: true,
        assignmentsApplied: 1,
        complianceIssues: null,
        openGaps: null,
        leftOpenForLeave: 0,
        leftOpenReason: null,
      });
    } finally {
      error.mockRestore();
    }
    const rows = db
      .select()
      .from(schema.assignment)
      .where(eq(schema.assignment.scheduleId, "sch1"))
      .all();
    expect(rows.map((r) => r.staffId)).toEqual(["rn1"]);
    expect(
      db
        .select()
        .from(schema.scenario)
        .where(eq(schema.scenario.id, "sc1"))
        .get()?.status,
    ).toBe("selected");
  });
});
