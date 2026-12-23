/**
 * countWeekendsInSchedulePeriod against a real (scratch) database: only
 * working assignments count, so a called-out, cancelled or swapped weekend
 * shift is not a weekend worked.
 *
 * Same scratch-DB pattern as src/__tests__/staffing/readers-agree.test.ts.
 */
import { onlySchedule } from "@/__tests__/helpers/place-data";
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
  baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "weekends-db-test-"));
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

type Status = "assigned" | "called_out" | "cancelled" | "swapped";

/** One schedule, one nurse, one assignment per listed (date, status). */
async function seed(rows: { date: string; status: Status }[]) {
  vi.resetModules();
  const dbMod = await import("@/db");
  const schema = await import("@/db/schema");
  openHandles.push(dbMod.sqlite);
  const { db } = dbMod;

  db.insert(schema.shiftDefinition)
    .values({
      id: "ms-day",
      name: "Day",
      shiftType: "day",
      startTime: "07:00",
      endTime: "19:00",
      durationHours: 12,
      unit: "Med-Surg",
      requiredStaffCount: 1,
    })
    .run();
  db.insert(schema.schedule)
    .values({
      id: "sch1",
      name: "Test",
      startDate: "2026-02-01",
      endDate: "2026-03-31",
      unit: "Med-Surg",
      status: "draft",
    })
    .run();
  db.insert(schema.staff)
    .values({
      id: "rn1",
      firstName: "rn1",
      lastName: "Test",
      role: "RN",
      employmentType: "full_time",
      hireDate: "2024-01-01",
      homeUnit: "Med-Surg",
    })
    .run();
  rows.forEach((r, i) => {
    db.insert(schema.shift)
      .values({
        id: `sh${i}`,
        scheduleId: "sch1",
        shiftDefinitionId: "ms-day",
        date: r.date,
      })
      .run();
    db.insert(schema.assignment)
      .values({
        id: `as${i}`,
        scheduleId: "sch1",
        shiftId: `sh${i}`,
        staffId: "rn1",
        status: r.status,
      })
      .run();
  });
  return import("@/lib/coverage/staff-history");
}

describe("countWeekendsInSchedulePeriod (scratch database)", () => {
  it("a Saturday and Sunday of one weekend count as 1; two weekends as 2", async () => {
    const { countWeekendsInSchedulePeriod } = await seed([
      { date: "2026-03-07", status: "assigned" },
      { date: "2026-03-08", status: "assigned" },
      { date: "2026-03-14", status: "assigned" },
    ]);
    expect(
      countWeekendsInSchedulePeriod(
        "rn1",
        "sch1",
        undefined,
        onlySchedule("sch1"),
      ),
    ).toBe(2);
  });

  it("a called-out, cancelled or swapped weekend shift is not counted", async () => {
    const { countWeekendsInSchedulePeriod } = await seed([
      { date: "2026-03-07", status: "called_out" },
      { date: "2026-03-14", status: "cancelled" },
      { date: "2026-03-21", status: "swapped" },
      { date: "2026-03-28", status: "assigned" },
    ]);
    expect(
      countWeekendsInSchedulePeriod(
        "rn1",
        "sch1",
        undefined,
        onlySchedule("sch1"),
      ),
    ).toBe(1);
  });

  it("excludeShiftDate on a Sunday removes that weekend", async () => {
    const { countWeekendsInSchedulePeriod } = await seed([
      { date: "2026-03-07", status: "assigned" },
      { date: "2026-03-14", status: "assigned" },
    ]);
    expect(
      countWeekendsInSchedulePeriod(
        "rn1",
        "sch1",
        "2026-03-08",
        onlySchedule("sch1"),
      ),
    ).toBe(1);
  });
});
