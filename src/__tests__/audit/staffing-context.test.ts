/**
 * describeStaffing() is what makes a census-change or assignment-removal audit
 * entry legible months later: it names the resulting staffing position and,
 * crucially, calls excess staff out explicitly so a later send-home has a
 * visible cause in the trail.
 *
 * Same scratch-DB pattern as src/__tests__/demo/reset-demo.test.ts —
 * DATABASE_PATH is read at module load in src/db/index.ts, so the schema is
 * built with `drizzle-kit push --force` against a temp file BEFORE @/db is
 * dynamically imported. The founder's live cah-scheduler.db is never touched.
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

// Scratch-DB tests do real drizzle inserts + first-load of the full module
// graph; under full-suite load the 5s default test timeout flakes.
vi.setConfig({ testTimeout: 30_000 });

const ORIGINAL_ENV = { ...process.env };

let baseDir: string;
let templateDbPath: string;
let scratchDbPath: string;
let testSeq = 0;
let openHandles: import("better-sqlite3").Database[] = [];

// Push once per file, byte-copy per test — a per-test push made several
// scratch-DB files spawn concurrent npx processes under full-suite load;
// pushes crawled past the hook timeout, and the timed-out hook left
// DATABASE_PATH on the previous test's seeded DB → UNIQUE violations
// (2026-08-15). Same pattern as availability-fluidity.test.ts.
beforeAll(() => {
  baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "staffing-ctx-test-"));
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

/**
 * Seeds one shift requiring `required` staff with `assignedCount` active
 * assignments (plus optionally one cancelled assignment, which must NOT count).
 */
async function seedShift(opts: {
  required: number;
  assignedCount: number;
  withCancelled?: boolean;
}) {
  vi.resetModules();
  const dbMod = await import("@/db");
  const schema = await import("@/db/schema");
  openHandles.push(dbMod.sqlite);
  const { db } = dbMod;

  const unitName = "ICU";
  db.insert(schema.unit)
    .values({ id: "u1", name: unitName, description: "test unit" })
    .run();

  db.insert(schema.shiftDefinition)
    .values({
      id: "sd1",
      name: "Day",
      unit: unitName,
      shiftType: "day",
      startTime: "07:00",
      endTime: "19:00",
      durationHours: 12,
      requiredStaffCount: opts.required,
    })
    .run();

  db.insert(schema.schedule)
    .values({
      id: "sch1",
      name: "Test period",
      startDate: "2026-08-01",
      endDate: "2026-09-11",
      status: "draft",
    })
    .run();

  db.insert(schema.shift)
    .values({
      id: "sh1",
      scheduleId: "sch1",
      shiftDefinitionId: "sd1",
      date: "2026-08-05",
      requiredStaffCount: opts.required,
    })
    .run();

  for (let i = 0; i < opts.assignedCount; i++) {
    db.insert(schema.staff)
      .values({
        id: `st${i}`,
        firstName: "Nurse",
        lastName: `N${i}`,
        role: "RN",
        employmentType: "full_time",
        hireDate: "2024-01-01",
      })
      .run();
    db.insert(schema.assignment)
      .values({
        id: `a${i}`,
        scheduleId: "sch1",
        shiftId: "sh1",
        staffId: `st${i}`,
        status: "assigned",
      })
      .run();
  }

  if (opts.withCancelled) {
    db.insert(schema.staff)
      .values({
        id: "stC",
        firstName: "Cancelled",
        lastName: "Person",
        role: "RN",
        employmentType: "full_time",
        hireDate: "2024-01-01",
      })
      .run();
    db.insert(schema.assignment)
      .values({
        id: "aC",
        scheduleId: "sch1",
        shiftId: "sh1",
        staffId: "stC",
        status: "cancelled",
      })
      .run();
  }

  const mod = await import("@/lib/audit/staffing-context");
  return mod;
}

/**
 * One shift under a green band of 2 RN + 1 LVN + 1 CNA, staffed with the given
 * roles (LVN is stored as "LPN").
 */
async function seedRoleShift(roles: ("RN" | "LPN" | "CNA")[]) {
  vi.resetModules();
  const dbMod = await import("@/db");
  const schema = await import("@/db/schema");
  openHandles.push(dbMod.sqlite);
  const { db } = dbMod;

  db.insert(schema.unit)
    .values({ id: "u1", name: "Med-Surg", minStaffDay: 3, minStaffNight: 3 })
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
    .values({
      id: "sd1",
      name: "Day",
      unit: "Med-Surg",
      shiftType: "day",
      startTime: "07:00",
      endTime: "19:00",
      durationHours: 12,
      requiredStaffCount: 9,
    })
    .run();
  db.insert(schema.schedule)
    .values({
      id: "sch1",
      name: "Test period",
      unit: "Med-Surg",
      startDate: "2026-08-01",
      endDate: "2026-09-11",
      status: "draft",
    })
    .run();
  db.insert(schema.shift)
    .values({
      id: "sh1",
      scheduleId: "sch1",
      shiftDefinitionId: "sd1",
      date: "2026-08-05",
      censusBandId: "green-ms",
    })
    .run();
  roles.forEach((role, i) => {
    db.insert(schema.staff)
      .values({
        id: `st${i}`,
        firstName: "Nurse",
        lastName: `N${i}`,
        role,
        employmentType: "full_time",
        hireDate: "2024-01-01",
      })
      .run();
    db.insert(schema.assignment)
      .values({
        id: `a${i}`,
        scheduleId: "sch1",
        shiftId: "sh1",
        staffId: `st${i}`,
        status: "assigned",
      })
      .run();
  });

  return await import("@/lib/audit/staffing-context");
}

describe("describeStaffing", () => {
  it("names excess staff explicitly when a shift is over requirement", async () => {
    const { describeStaffing, getStaffingSnapshot } = await seedShift({
      required: 3,
      assignedCount: 5,
    });

    const snap = getStaffingSnapshot("sh1");
    expect(snap).toEqual({
      assigned: 5,
      required: 3,
      delta: 2,
      shortByRole: null,
    });

    const note = describeStaffing("sh1");
    expect(note).toContain("5 assigned / 3 required");
    expect(note).toContain("2 over requirement");
    // The phrase an audit reader scans for:
    expect(note).toContain("excess staff");
  });

  it("reports a shortfall when a shift is under requirement", async () => {
    const { describeStaffing } = await seedShift({
      required: 4,
      assignedCount: 2,
    });
    const note = describeStaffing("sh1");
    expect(note).toContain("2 assigned / 4 required");
    // shortByRole is set whenever a place is unfilled, so the note names it
    expect(note).toContain("(short 2 any role)");
    expect(note).not.toContain("excess staff");
  });

  it("says short, never matching or excess, when a role is short", async () => {
    const { describeStaffing } = await seedRoleShift(["RN", "CNA", "CNA"]);
    const note = describeStaffing("sh1");
    expect(note).toContain("3 assigned / 4 required (short 1 RN, 1 LVN)");
    expect(note).not.toContain("matches requirement");
    expect(note).not.toContain("excess");
  });

  it("says short, not matching, when headcount equals required but a role is short", async () => {
    const { describeStaffing } = await seedRoleShift([
      "RN",
      "CNA",
      "CNA",
      "CNA",
    ]);
    const note = describeStaffing("sh1");
    expect(note).toContain("4 assigned / 4 required (short 1 RN, 1 LVN)");
    expect(note).not.toContain("matches requirement");
  });

  it("reports a match when assigned equals required", async () => {
    const { describeStaffing } = await seedShift({
      required: 3,
      assignedCount: 3,
    });
    expect(describeStaffing("sh1")).toContain("staffing matches requirement");
  });

  it("excludes cancelled assignments, matching the dashboard's counters", async () => {
    const { getStaffingSnapshot } = await seedShift({
      required: 3,
      assignedCount: 3,
      withCancelled: true,
    });
    // 4 assignment rows exist, but the cancelled one must not count.
    expect(getStaffingSnapshot("sh1")).toEqual({
      assigned: 3,
      required: 3,
      delta: 0,
      shortByRole: null,
    });
  });

  it("returns an empty string for an unknown shift so callers can append safely", async () => {
    const { describeStaffing } = await seedShift({
      required: 3,
      assignedCount: 3,
    });
    expect(describeStaffing("does-not-exist")).toBe("");
  });
});
