/**
 * /api/shift-definitions: hours always come from the two times (a typed value
 * is ignored), equal start and end is a 400, and a change of times on an
 * update recomputes the hours. Scratch database through DATABASE_PATH, same
 * pattern as src/__tests__/import/census-bands-api.test.ts.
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
  baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "units-api-test-"));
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

async function routes() {
  vi.resetModules();
  const dbMod = await import("@/db");
  openHandles.push(dbMod.sqlite);
  const list = await import("@/app/api/shift-definitions/route");
  const one = await import("@/app/api/shift-definitions/[id]/route");
  return { list, one };
}

const json = (method: string, body: unknown) =>
  new Request("http://localhost/api/shift-definitions", {
    method,
    body: JSON.stringify(body),
  });

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

const SHIFT = {
  name: "Day Shift",
  shiftType: "day",
  startTime: "07:00",
  endTime: "19:00",
  unit: "ICU",
};

describe("/api/shift-definitions hours", () => {
  it("POST computes durationHours from the times and ignores a typed value", async () => {
    const { list } = await routes();
    const res = await list.POST(json("POST", { ...SHIFT, durationHours: 99 }));
    expect(res.status).toBe(201);
    expect((await res.json()).durationHours).toBe(12);

    const half = await list.POST(
      json("POST", { ...SHIFT, endTime: "15:30", durationHours: 1 }),
    );
    expect((await half.json()).durationHours).toBe(8.5);

    const night = await list.POST(
      json("POST", { ...SHIFT, startTime: "19:00", endTime: "07:00" }),
    );
    expect((await night.json()).durationHours).toBe(12);
  });

  it("POST with equal start and end is a 400 and stores nothing", async () => {
    const { list } = await routes();
    const res = await list.POST(json("POST", { ...SHIFT, endTime: "07:00" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(
      "Start and end time cannot be the same.",
    );
    expect((await (await list.GET()).json()).length).toBe(0);
  });

  it("POST with a malformed time is a 400", async () => {
    const { list } = await routes();
    const res = await list.POST(json("POST", { ...SHIFT, startTime: "7am" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("Enter times as HH:MM.");
  });

  it("PUT with new times recomputes durationHours, even when only one time is sent", async () => {
    const { list, one } = await routes();
    const created = await (await list.POST(json("POST", SHIFT))).json();

    const changed = await one.PUT(
      json("PUT", { endTime: "15:30", durationHours: 3 }) as never,
      ctx(created.id),
    );
    const row = await changed.json();
    expect(row.startTime).toBe("07:00");
    expect(row.endTime).toBe("15:30");
    expect(row.durationHours).toBe(8.5);
  });

  it("PUT that does not touch the times leaves the hours alone, and ignores a typed value", async () => {
    const { list, one } = await routes();
    const created = await (await list.POST(json("POST", SHIFT))).json();

    const renamed = await (
      await one.PUT(
        json("PUT", { name: "Early", durationHours: 3 }) as never,
        ctx(created.id),
      )
    ).json();
    expect(renamed.name).toBe("Early");
    expect(renamed.durationHours).toBe(12);
  });

  it("PUT that makes start equal end is a 400 and changes nothing", async () => {
    const { list, one } = await routes();
    const created = await (await list.POST(json("POST", SHIFT))).json();

    const res = await one.PUT(
      json("PUT", { endTime: "07:00" }) as never,
      ctx(created.id),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(
      "Start and end time cannot be the same.",
    );
    const after = await (
      await one.GET(
        new Request("http://localhost/api/shift-definitions/x"),
        ctx(created.id),
      )
    ).json();
    expect(after.endTime).toBe("19:00");
    expect(after.durationHours).toBe(12);
  });
});
