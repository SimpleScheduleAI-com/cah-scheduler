/**
 * The charge flag is only stored for someone who can be charge (RN,
 * charge-qualified, Level 4+), on every server write path that can set it:
 * manual assign and open-shift fill are driven here.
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

vi.setConfig({ testTimeout: 30_000 });

const ORIGINAL_ENV = { ...process.env };

let baseDir: string;
let templateDbPath: string;
let scratchDbPath: string;
let testSeq = 0;
let openHandles: import("better-sqlite3").Database[] = [];

beforeAll(() => {
  baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "charge-writes-test-"));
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

const DATE = "2026-03-02";

/**
 * One Day shift on Med-Surg. Staff: an RN Level 5 charge (already working the
 * shift as charge), an LVN Level 5 charge-qualified, an RN Level 4
 * charge-qualified. The two candidates are not on the shift yet.
 */
async function seed() {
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
      requiredStaffCount: 4,
    })
    .run();
  db.insert(schema.schedule)
    .values({
      id: "sch1",
      name: "Test",
      startDate: DATE,
      endDate: DATE,
      unit: "Med-Surg",
      status: "draft",
    })
    .run();
  db.insert(schema.shift)
    .values({
      id: "s-day",
      scheduleId: "sch1",
      shiftDefinitionId: "ms-day",
      date: DATE,
    })
    .run();

  const people = [
    { id: "rn5", role: "RN" as const, level: 5 },
    { id: "lvn5", role: "LPN" as const, level: 5 },
    { id: "rn4", role: "RN" as const, level: 4 },
  ];
  for (const p of people) {
    db.insert(schema.staff)
      .values({
        id: p.id,
        firstName: p.id,
        lastName: "Test",
        role: p.role,
        employmentType: "full_time",
        hireDate: "2024-01-01",
        icuCompetencyLevel: p.level,
        isChargeNurseQualified: true,
        homeUnit: "Med-Surg",
      })
      .run();
  }
  db.insert(schema.assignment)
    .values({
      id: "a-rn5",
      scheduleId: "sch1",
      shiftId: "s-day",
      staffId: "rn5",
      status: "assigned",
      isChargeNurse: true,
    })
    .run();
  return { db, schema };
}

async function chargeFlag(
  db: Awaited<ReturnType<typeof seed>>["db"],
  schema: Awaited<ReturnType<typeof seed>>["schema"],
  staffId: string,
) {
  const { eq, and } = await import("drizzle-orm");
  return db
    .select()
    .from(schema.assignment)
    .where(
      and(
        eq(schema.assignment.shiftId, "s-day"),
        eq(schema.assignment.staffId, staffId),
      ),
    )
    .get()?.isChargeNurse;
}

async function manualAssign(staffId: string) {
  const route = await import("@/app/api/schedules/[id]/assignments/route");
  const res = await route.POST(
    new Request("http://x/api/schedules/sch1/assignments", {
      method: "POST",
      body: JSON.stringify({
        shiftId: "s-day",
        staffId,
        isChargeNurse: true,
      }),
    }),
    { params: Promise.resolve({ id: "sch1" }) },
  );
  expect(res.status).toBe(201);
}

describe("the charge flag is stored only for someone who can be charge", () => {
  it("manual assign of an LVN Level 5 with the flag stores false and keeps the RN charge", async () => {
    const { db, schema } = await seed();
    await manualAssign("lvn5");
    expect(await chargeFlag(db, schema, "lvn5")).toBe(false);
    expect(await chargeFlag(db, schema, "rn5")).toBe(true);
  });

  it("manual assign of an RN Level 4 with the flag stores true and demotes the previous charge", async () => {
    const { db, schema } = await seed();
    await manualAssign("rn4");
    expect(await chargeFlag(db, schema, "rn4")).toBe(true);
    expect(await chargeFlag(db, schema, "rn5")).toBe(false);
  });

  async function fillOpenShift(filledByStaffId: string, status = 200) {
    const { db, schema } = await seed();
    db.insert(schema.openShift)
      .values({
        id: "os1",
        shiftId: "s-day",
        originalStaffId: "rn5",
        originalAssignmentId: "a-rn5",
        reason: "callout",
      })
      .run();
    const route = await import("@/app/api/open-shifts/[id]/route");
    const res = await route.PUT(
      new Request("http://x/api/open-shifts/os1", {
        method: "PUT",
        body: JSON.stringify({ action: "fill", filledByStaffId }),
      }),
      { params: Promise.resolve({ id: "os1" }) },
    );
    expect(res.status).toBe(status);
    return { db, schema };
  }

  it("an open-shift fill of the charge nurse's place by an LVN is refused", async () => {
    const { db, schema } = await fillOpenShift("lvn5", 422);
    expect(await chargeFlag(db, schema, "lvn5")).toBeUndefined();
  });

  it("an open-shift fill by a qualified RN inherits the charge flag", async () => {
    const { db, schema } = await fillOpenShift("rn4");
    expect(await chargeFlag(db, schema, "rn4")).toBe(true);
  });
});

describe("applying a saved scenario re-checks the charge flag", () => {
  async function applyScenarioFlaggingRn4(stillQualified: boolean) {
    const { db, schema } = await seed();
    const { eq } = await import("drizzle-orm");
    db.insert(schema.scenario)
      .values({
        id: "sc1",
        scheduleId: "sch1",
        name: "Saved draft",
        assignmentSnapshot: [
          {
            shiftId: "s-day",
            staffId: "rn4",
            isChargeNurse: true,
            isOvertime: false,
          },
        ],
      })
      .run();
    // the qualification changes after the scenario was saved
    db.update(schema.staff)
      .set({ isChargeNurseQualified: stillQualified })
      .where(eq(schema.staff.id, "rn4"))
      .run();
    const route = await import("@/app/api/scenarios/[id]/route");
    const res = await route.PUT(
      new Request("http://x/api/scenarios/sc1", {
        method: "PUT",
        body: JSON.stringify({ action: "apply" }),
      }),
      { params: Promise.resolve({ id: "sc1" }) },
    );
    expect(res.status).toBe(200);
    return { db, schema };
  }

  it("a person who is no longer charge-qualified is stored with the flag false", async () => {
    const { db, schema } = await applyScenarioFlaggingRn4(false);
    expect(await chargeFlag(db, schema, "rn4")).toBe(false);
  });

  it("a person who is still qualified keeps the flag", async () => {
    const { db, schema } = await applyScenarioFlaggingRn4(true);
    expect(await chargeFlag(db, schema, "rn4")).toBe(true);
  });
});
