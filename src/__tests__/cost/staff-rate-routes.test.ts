/**
 * POST /api/staff and PUT /api/staff/[id] take an optional hourlyRate: a valid
 * number (0 to 500, kept to the cent) is stored, blank or null stores null, a
 * bad value is HTTP 400 with the plain message and nothing is stored. The audit
 * entry for a change records that the rate changed, never its value.
 * Scratch database through DATABASE_PATH (pattern: readers-agree.test.ts).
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
  baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "staff-rate-test-"));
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

const STAFF = {
  firstName: "Ana",
  lastName: "Reyes",
  role: "RN",
  employmentType: "agency",
  hireDate: "2024-01-15",
  icuCompetencyLevel: 3,
};
const ERROR = "Hourly rate must be a number between 0 and 500.";

const json = (method: string, body: unknown) =>
  new Request("http://localhost/api/staff", {
    method,
    body: JSON.stringify(body),
  });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

async function load() {
  vi.resetModules();
  const dbMod = await import("@/db");
  openHandles.push(dbMod.sqlite);
  const list = await import("@/app/api/staff/route");
  const one = await import("@/app/api/staff/[id]/route");
  return { ...dbMod, list, one };
}

describe("POST /api/staff takes an hourly rate", () => {
  it("stores a valid rate to the cent, and null for blank, null or missing", async () => {
    const m = await load();
    const stored = async (extra: Record<string, unknown>) => {
      const res = await m.list.POST(json("POST", { ...STAFF, ...extra }));
      expect(res.status).toBe(201);
      return (await res.json()).hourlyRate;
    };
    expect(await stored({ hourlyRate: 85 })).toBe(85);
    expect(await stored({ hourlyRate: "42.555" })).toBe(42.56);
    expect(await stored({ hourlyRate: "" })).toBeNull();
    expect(await stored({ hourlyRate: null })).toBeNull();
    expect(await stored({})).toBeNull();
  });

  it("refuses text, a negative and a rate above 500 with 400 and stores nothing", async () => {
    const m = await load();
    for (const bad of ["abc", -1, 501]) {
      const res = await m.list.POST(
        json("POST", { ...STAFF, hourlyRate: bad }),
      );
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: ERROR });
    }
    expect(m.db.select().from(m.schema.staff).all()).toHaveLength(0);
  });
});

describe("PUT /api/staff/[id] takes an hourly rate", () => {
  async function created(hourlyRate?: unknown) {
    const m = await load();
    const res = await m.list.POST(json("POST", { ...STAFF, hourlyRate }));
    const row = await res.json();
    return { m, id: row.id as string };
  }

  it("stores, clears with blank or null, and leaves the rate alone when not sent", async () => {
    const { m, id } = await created(50);
    const put = (body: unknown) => m.one.PUT(json("PUT", body), ctx(id));

    const set = await put({ hourlyRate: "62.5" });
    expect(set.status).toBe(200);
    expect((await set.json()).hourlyRate).toBe(62.5);

    const other = await put({ notes: "x" });
    expect((await other.json()).hourlyRate).toBe(62.5);

    const cleared = await put({ hourlyRate: "" });
    expect((await cleared.json()).hourlyRate).toBeNull();

    await put({ hourlyRate: 40 });
    const nulled = await put({ hourlyRate: null });
    expect((await nulled.json()).hourlyRate).toBeNull();
  });

  it("refuses a bad rate with 400 and the message, and keeps the stored one", async () => {
    const { m, id } = await created(50);
    for (const bad of ["abc", -1, 501]) {
      const res = await m.one.PUT(json("PUT", { hourlyRate: bad }), ctx(id));
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: ERROR });
    }
    const row = m.db.select().from(m.schema.staff).all()[0];
    expect(row.hourlyRate).toBe(50);
  });

  it("audits that the rate changed, never its value", async () => {
    const { m, id } = await created(50);
    await m.one.PUT(json("PUT", { hourlyRate: 77.77 }), ctx(id));
    await m.one.PUT(json("PUT", { notes: "no rate change" }), ctx(id));
    await m.one.PUT(json("PUT", { hourlyRate: 77.77 }), ctx(id));

    const log = m.db
      .select()
      .from(m.schema.exceptionLog)
      .all()
      .filter((e) => e.entityType === "staff" && e.action === "updated");
    expect(log).toHaveLength(3);
    expect(
      log.map((e) => (e.newState as Record<string, unknown>).hourlyRateChanged),
    ).toEqual([true, false, false]);

    const everything = JSON.stringify(
      m.db.select().from(m.schema.exceptionLog).all(),
    );
    expect(everything).not.toContain("77.77");
    expect(everything).not.toContain('"hourlyRate"');
  });
});
