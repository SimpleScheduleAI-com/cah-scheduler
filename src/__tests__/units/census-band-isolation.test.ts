/**
 * Editing one unit's staffing grid never changes another unit's: a band update
 * is scoped to the band's id. Scratch database through DATABASE_PATH, same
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

function bandFor(unit: string, name: string, min: number, max: number) {
  return {
    name,
    unit,
    color: "green",
    minPatients: min,
    maxPatients: max,
    requiredRNs: 2,
    requiredLPNs: 1,
    requiredCNAs: 1,
  };
}

describe("census band edits stay inside one unit", () => {
  it("updating a band of unit A leaves every band of unit B byte-for-byte unchanged", async () => {
    const r = await route();
    const a1 = await (
      await r.POST(json("POST", bandFor("A", "Low", 1, 4)))
    ).json();
    await r.POST(json("POST", bandFor("A", "High", 5, 9)));
    await r.POST(json("POST", bandFor("B", "Low", 1, 4)));
    await r.POST(json("POST", bandFor("B", "High", 5, 9)));

    const forUnit = async (unit: string) =>
      (await (await r.GET()).json()).filter(
        (b: { unit: string }) => b.unit === unit,
      );
    const bBefore = JSON.stringify(await forUnit("B"));
    const aBefore = JSON.stringify(await forUnit("A"));

    const res = await r.PUT(
      json("PUT", {
        id: a1.id,
        name: "Low (edited)",
        minPatients: 2,
        maxPatients: 5,
        requiredRNs: 9,
        requiredLPNs: 3,
        requiredCNAs: 3,
        requiredRNsNight: 1,
        requiredLPNsNight: 0,
        requiredCNAsNight: 0,
        isActive: false,
      }),
    );
    expect(res.status).toBe(200);

    expect(JSON.stringify(await forUnit("B"))).toBe(bBefore);
    expect(JSON.stringify(await forUnit("A"))).not.toBe(aBefore);
    const edited = (await forUnit("A")).find(
      (b: { id: string }) => b.id === a1.id,
    );
    expect(edited.requiredRNs).toBe(9);
    expect(edited.unit).toBe("A");
  });

  it("an update that sends a unit does not move the band to another unit", async () => {
    const r = await route();
    const a1 = await (
      await r.POST(json("POST", bandFor("A", "Low", 1, 4)))
    ).json();
    const res = await (
      await r.PUT(json("PUT", { id: a1.id, unit: "B", requiredRNs: 3 }))
    ).json();
    expect(res.unit).toBe("A");
    expect(res.requiredRNs).toBe(3);
  });
});
