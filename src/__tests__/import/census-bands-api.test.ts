/**
 * /api/census-bands stores night numbers. Blank or null = same as day (null);
 * a missing key on an update leaves the stored value alone; a negative or
 * fractional number is a 400.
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
  baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "census-bands-api-test-"));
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

async function route() {
  vi.resetModules();
  const dbMod = await import("@/db");
  openHandles.push(dbMod.sqlite);
  return import("@/app/api/census-bands/route");
}

const json = (method: string, body: unknown) =>
  new Request("http://localhost/api/census-bands", {
    method,
    body: JSON.stringify(body),
  });

const BAND = {
  name: "Normal Census",
  unit: "Med-Surg",
  color: "green",
  minPatients: 6,
  maxPatients: 12,
  requiredRNs: 2,
  requiredLPNs: 1,
  requiredCNAs: 2,
};

describe("/api/census-bands night numbers", () => {
  it("POST without night numbers stores null for all three", async () => {
    const r = await route();
    const res = await r.POST(json("POST", BAND));
    expect(res.status).toBe(201);
    const band = await res.json();
    expect(band.requiredRNsNight).toBeNull();
    expect(band.requiredLPNsNight).toBeNull();
    expect(band.requiredCNAsNight).toBeNull();
  });

  it("POST with night numbers stores them, including 0", async () => {
    const r = await route();
    const res = await r.POST(
      json("POST", {
        ...BAND,
        requiredRNsNight: 2,
        requiredLPNsNight: 1,
        requiredCNAsNight: 0,
      }),
    );
    expect(res.status).toBe(201);
    const band = await res.json();
    expect(band.requiredRNsNight).toBe(2);
    expect(band.requiredLPNsNight).toBe(1);
    expect(band.requiredCNAsNight).toBe(0);
  });

  it("PUT updates night numbers, blank clears to null, a missing key keeps the value", async () => {
    const r = await route();
    const created = await (await r.POST(json("POST", BAND))).json();

    const set = await (
      await r.PUT(
        json("PUT", {
          id: created.id,
          requiredRNsNight: 3,
          requiredLPNsNight: 1,
          requiredCNAsNight: 1,
        }),
      )
    ).json();
    expect(set.requiredRNsNight).toBe(3);
    expect(set.requiredCNAsNight).toBe(1);

    const partial = await (
      await r.PUT(
        json("PUT", { id: created.id, requiredCNAsNight: "", name: "Renamed" }),
      )
    ).json();
    expect(partial.name).toBe("Renamed");
    expect(partial.requiredCNAsNight).toBeNull();
    expect(partial.requiredRNsNight).toBe(3); // key missing: kept
    expect(partial.requiredLPNsNight).toBe(1);

    const listed = await (await r.GET()).json();
    expect(listed[0].requiredRNsNight).toBe(3);
    expect(listed[0].requiredCNAsNight).toBeNull();
  });

  it("a negative or fractional night number is a 400 and stores nothing", async () => {
    const r = await route();
    const bad = await r.POST(json("POST", { ...BAND, requiredRNsNight: -1 }));
    expect(bad.status).toBe(400);
    expect((await (await r.GET()).json()).length).toBe(0);

    const created = await (await r.POST(json("POST", BAND))).json();
    const frac = await r.PUT(
      json("PUT", { id: created.id, requiredCNAsNight: 1.5 }),
    );
    expect(frac.status).toBe(400);
    const after = (await (await r.GET()).json())[0];
    expect(after.requiredCNAsNight).toBeNull();
  });
});
