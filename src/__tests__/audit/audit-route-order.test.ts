/**
 * The audit trail lists newest first by the instant a row was written. The
 * column holds two formats (SQLite's "YYYY-MM-DD HH:MM:SS" default, and ISO
 * strings with a "T"); sorted as text, an ISO value of the same day always
 * came first, so "Published" appeared above a later "Generated".
 *
 * Same scratch-DB pattern as src/__tests__/schedules/hours-against-contract.test.ts.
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
  baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "audit-order-test-"));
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

async function seed(
  rows: { description: string; createdAt: string }[],
): Promise<void> {
  vi.resetModules();
  const dbMod = await import("@/db");
  const schema = await import("@/db/schema");
  openHandles.push(dbMod.sqlite);
  dbMod.db
    .insert(schema.exceptionLog)
    .values(
      rows.map((r) => ({
        entityType: "schedule" as const,
        entityId: "sch1",
        action: "published" as const,
        description: r.description,
        performedBy: "system",
        createdAt: r.createdAt,
      })),
    )
    .run();
}

async function listAudit(query = ""): Promise<{ description: string }[]> {
  const route = await import("@/app/api/audit/route");
  const res = await route.GET(
    new Request(`http://localhost/api/audit${query}`),
  );
  return (await res.json()) as { description: string }[];
}

describe("audit trail order", () => {
  it("sorts by the time written, whichever format the column holds", async () => {
    // Generated at 12:00 UTC (SQLite's format), published earlier the same
    // day at 10:00 UTC (an ISO value). As text the ISO value sorts last-first.
    await seed([
      { description: "Published", createdAt: "2026-11-15T10:00:00.000Z" },
      { description: "Generated", createdAt: "2026-11-15 12:00:00" },
      { description: "Edited", createdAt: "2026-11-15T13:30:00.000Z" },
      { description: "Day before", createdAt: "2026-11-14 23:00:00" },
    ]);
    expect((await listAudit()).map((r) => r.description)).toEqual([
      "Edited",
      "Generated",
      "Published",
      "Day before",
    ]);
  });

  it("applies the limit after sorting", async () => {
    await seed([
      { description: "Published", createdAt: "2026-11-15T10:00:00.000Z" },
      { description: "Generated", createdAt: "2026-11-15 12:00:00" },
    ]);
    expect((await listAudit("?limit=1")).map((r) => r.description)).toEqual([
      "Generated",
    ]);
  });
});
