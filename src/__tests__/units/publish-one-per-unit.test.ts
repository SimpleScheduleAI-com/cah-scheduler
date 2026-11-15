/**
 * One published schedule per unit for any date: publishing is refused (409)
 * while another PUBLISHED schedule of the same unit covers some of the same
 * dates, naming it. Another unit, a draft, an archived schedule and a schedule
 * of the same unit on other dates never block.
 *
 * Scratch database, same pattern as src/__tests__/units/daily-operations.test.ts.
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

vi.setConfig({ testTimeout: 60_000 });

const ORIGINAL_ENV = { ...process.env };

let baseDir: string;
let templateDbPath: string;
let testSeq = 0;
let openHandles: import("better-sqlite3").Database[] = [];

beforeAll(() => {
  baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "publish-unit-test-"));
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
  const scratch = path.join(baseDir, `scratch-${testSeq++}.db`);
  fs.copyFileSync(templateDbPath, scratch);
  process.env.DATABASE_PATH = scratch;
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

type Status = "draft" | "published" | "archived";

async function world() {
  vi.resetModules();
  const dbMod = await import("@/db");
  const schema = await import("@/db/schema");
  openHandles.push(dbMod.sqlite);
  const { db } = dbMod;
  db.insert(schema.unit)
    .values([{ name: "Med-Surg" }, { name: "ICU" }])
    .run();
  db.insert(schema.shiftDefinition)
    .values({
      id: "ms-day",
      name: "Day Shift",
      shiftType: "day",
      startTime: "07:00",
      endTime: "19:00",
      durationHours: 12,
      unit: "Med-Surg",
      requiredStaffCount: 1,
    })
    .run();
  db.insert(schema.staff)
    .values({
      id: "nurse",
      firstName: "Nurse",
      lastName: "Test",
      role: "RN",
      employmentType: "full_time",
      hireDate: "2024-01-01",
      homeUnit: "Med-Surg",
    })
    .run();

  let seq = 0;
  /** A schedule with one assignment (publishing an empty one is refused). */
  const sched = (
    id: string,
    unit: string,
    status: Status,
    startDate: string,
    endDate: string,
  ) => {
    db.insert(schema.schedule)
      .values({ id, name: `${id} name`, startDate, endDate, unit, status })
      .run();
    const shiftId = `sh${seq++}`;
    db.insert(schema.shift)
      .values({
        id: shiftId,
        scheduleId: id,
        shiftDefinitionId: "ms-day",
        date: startDate,
      })
      .run();
    db.insert(schema.assignment)
      .values({ scheduleId: id, shiftId, staffId: "nurse" })
      .run();
  };
  return { db, schema, sched };
}

async function publish(id: string) {
  const route = await import("@/app/api/schedules/[id]/route");
  const res = await route.PUT(
    new Request(`http://localhost/api/schedules/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "published" }),
    }),
    { params: Promise.resolve({ id }) },
  );
  return { status: res.status, body: (await res.json()) as { error?: string } };
}

describe("publishing: one published schedule per unit and date", () => {
  it("is refused with 409 and the other schedule's name and dates when a published schedule of the same unit overlaps", async () => {
    const w = await world();
    w.sched("old", "Med-Surg", "published", "2026-03-02", "2026-04-12");
    w.sched("new", "Med-Surg", "draft", "2026-04-06", "2026-05-17");
    const { status, body } = await publish("new");
    expect(status).toBe(409);
    expect(body.error).toBe(
      'Another published schedule for Med-Surg covers some of these dates: "old name" (2026-03-02 to 2026-04-12). Unpublish it first.',
    );
    const { eq } = await import("drizzle-orm");
    expect(
      w.db
        .select()
        .from(w.schema.schedule)
        .where(eq(w.schema.schedule.id, "new"))
        .get()?.status,
    ).toBe("draft");
  });

  it("is allowed when the published schedule is another unit's, ends the day before, is a draft, or is archived", async () => {
    const w = await world();
    w.sched("icu", "ICU", "published", "2026-03-02", "2026-04-12");
    w.sched("before", "Med-Surg", "published", "2026-01-19", "2026-03-01");
    w.sched("draft", "Med-Surg", "draft", "2026-03-02", "2026-04-12");
    w.sched("arch", "Med-Surg", "archived", "2026-03-02", "2026-04-12");
    w.sched("new", "Med-Surg", "draft", "2026-03-02", "2026-04-12");
    expect((await publish("new")).status).toBe(200);
  });

  it("a schedule already published can be saved again; the check is on the transition", async () => {
    const w = await world();
    w.sched("a", "Med-Surg", "published", "2026-03-02", "2026-04-12");
    expect((await publish("a")).status).toBe(200);
  });
});
