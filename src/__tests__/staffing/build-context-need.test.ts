/**
 * buildContext attaches a role-typed need to every shift and sets the
 * scheduler-facing headcount (requiredStaffCount, acuityExtraStaff) from it.
 *
 * Same scratch-DB pattern as src/__tests__/schedules/dashboard-schedule-coverage.test.ts.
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
  baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "build-context-need-test-"));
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

async function openDb() {
  vi.resetModules();
  const dbMod = await import("@/db");
  const schema = await import("@/db/schema");
  openHandles.push(dbMod.sqlite);
  const { buildContext } = await import("@/lib/engine/rule-engine");
  return { db: dbMod.db, schema, buildContext };
}

type Db = Awaited<ReturnType<typeof openDb>>["db"];
type Schema = Awaited<ReturnType<typeof openDb>>["schema"];

function seedUnit(db: Db, schema: Schema, name: string) {
  db.insert(schema.unit)
    .values({ name, minStaffDay: 3, minStaffNight: 3 })
    .run();
  db.insert(schema.shiftDefinition)
    .values([
      {
        id: `${name}-day`,
        name: "Day",
        shiftType: "day",
        startTime: "07:00",
        endTime: "19:00",
        durationHours: 12,
        unit: name,
        requiredStaffCount: 9,
      },
      {
        id: `${name}-night`,
        name: "Night",
        shiftType: "night",
        startTime: "19:00",
        endTime: "07:00",
        durationHours: 12,
        unit: name,
        requiredStaffCount: 9,
      },
      {
        id: `${name}-oncall`,
        name: "On-Call",
        shiftType: "on_call",
        startTime: "07:00",
        endTime: "19:00",
        durationHours: 12,
        unit: name,
        requiredStaffCount: 1,
      },
    ])
    .run();
}

describe("buildContext need", () => {
  it("attaches role-typed need to every shift and overwrites the headcount fields", async () => {
    const { db, schema, buildContext } = await openDb();
    seedUnit(db, schema, "Med-Surg");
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
        requiredRNsNight: 1,
        color: "green",
      })
      .run();
    db.insert(schema.schedule)
      .values({
        id: "sch1",
        name: "Test",
        startDate: DATE,
        endDate: DATE,
        unit: "Med-Surg",
      })
      .run();
    db.insert(schema.shift)
      .values(
        ["day", "night", "oncall"].map((k) => ({
          id: `s-${k}`,
          scheduleId: "sch1",
          shiftDefinitionId: `Med-Surg-${k}`,
          date: DATE,
          censusBandId: "green-ms",
        })),
      )
      .run();

    const ctx = buildContext("sch1");
    const day = ctx.shiftMap.get("s-day")!;
    const night = ctx.shiftMap.get("s-night")!;
    const onCall = ctx.shiftMap.get("s-oncall")!;

    expect(day.need).toMatchObject({
      rn: 2,
      lvn: 1,
      cna: 1,
      anyRole: 0,
      total: 4,
      typed: true,
    });
    expect(day.requiredStaffCount).toBe(4);
    expect(night.need).toMatchObject({ rn: 1, lvn: 1, cna: 1, total: 3 });
    expect(onCall.need).toMatchObject({
      rn: 0,
      anyRole: 1,
      total: 1,
      typed: false,
    });
    expect(onCall.requiredStaffCount).toBe(1); // was 3 (band RN + CNA) before this change
    expect(day.acuityExtraStaff).toBe(0);
    expect(ctx.censusBands[0].unit).toBe("Med-Surg");
    expect(ctx.censusBands[0].requiredRNsNight).toBe(1);
  });

  it("never takes another unit's band for an unbanded shift with a tier colour", async () => {
    const { db, schema, buildContext } = await openDb();
    seedUnit(db, schema, "Med-Surg");
    db.insert(schema.unit)
      .values({ name: "ER", minStaffDay: 0, minStaffNight: 0 })
      .run();
    db.insert(schema.censusBand)
      .values([
        {
          id: "green-ms",
          name: "Green",
          unit: "Med-Surg",
          minPatients: 0,
          maxPatients: 10,
          requiredRNs: 2,
          requiredLPNs: 1,
          requiredCNAs: 1,
          color: "green",
        },
        {
          id: "green-er",
          name: "Green",
          unit: "ER",
          minPatients: 0,
          maxPatients: 10,
          requiredRNs: 1,
          color: "green",
        },
      ])
      .run();
    db.insert(schema.schedule)
      .values({
        id: "sch1",
        name: "Test",
        startDate: DATE,
        endDate: DATE,
        unit: "Med-Surg",
      })
      .run();
    db.insert(schema.shift)
      .values({
        id: "s-day",
        scheduleId: "sch1",
        shiftDefinitionId: "Med-Surg-day",
        date: DATE,
        censusBandId: null,
        acuityLevel: "green",
      })
      .run();

    const day = buildContext("sch1").shiftMap.get("s-day")!;
    expect(day.need).toMatchObject({ rn: 2, lvn: 1, cna: 1, total: 4 });
  });
});
