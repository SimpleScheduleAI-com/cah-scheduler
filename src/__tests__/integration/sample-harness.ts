/**
 * Shared harness for the integration tests that import the demo workbook into a
 * scratch database and run the real generation job on it: the scratch-database
 * hooks, the (today, schedule start) alignments and seeds, and
 * `importAndGenerate` (one unit) and `importAndGenerateUnits` (several units
 * of one import, generated one after the other). Used by sample-workbook.test.ts,
 * fair-hours.test.ts and variants.test.ts.
 *
 * Same scratch-DB pattern as mixed-roster-generation.test.ts. The route's own
 * `new Date()` (it expands per-diem availability from "now") is pinned to the
 * test's `today` so the result does not depend on the day the test runs. Only
 * `Date` is faked, so `performance.now()` still measures real time.
 */
import { beforeAll, beforeEach, afterEach, afterAll, expect, vi } from "vitest";
import { spawnSync } from "child_process";
import fs from "fs";
import path from "path";
import os from "os";

export const TODAY = new Date("2026-11-16T12:00:00Z");
export const SCHEDULE_START = "2026-11-23";
export const SCHEDULE_END = "2027-01-03"; // 6 weeks, 84 shifts
export const SECOND_WEEK = "2026-11-30";
export const SEEDS = [1, 2, 3];

/** `iso` (YYYY-MM-DD) plus `days`, as YYYY-MM-DD. */
export function addIsoDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// (today, schedule start) alignments the generated demo schedule is checked
// under. The first is the original one, run for three seeds; the other two run
// one seed each to keep the run time down: a Wednesday today with the schedule
// starting three days later (a Saturday), and a mid-December today so the six
// weeks cross Christmas and New Year.
export const ALIGNMENTS = [
  {
    label: "Monday today, schedule a week later",
    today: TODAY,
    start: SCHEDULE_START,
    end: SCHEDULE_END,
    seeds: SEEDS,
  },
  {
    label: "Wednesday today, schedule three days later",
    today: new Date("2026-11-18T12:00:00Z"),
    start: "2026-11-21",
    end: "2027-01-01",
    seeds: [1],
  },
  {
    label: "mid-December today, schedule crosses Christmas and New Year",
    today: new Date("2026-12-14T12:00:00Z"),
    start: "2026-12-21",
    end: "2027-01-31",
    seeds: [1],
  },
];
export const STAFFING_RULES = [
  "min-staff",
  "charge-nurse",
  "level2-supervision",
];

const ORIGINAL_ENV = { ...process.env };

let baseDir: string;
let templateDbPath: string;
let scratchDbPath: string;
let testSeq = 0;
let openHandles: import("better-sqlite3").Database[] = [];

/** Keeps a database handle so `useScratchDatabase` closes it after the test. */
export function trackHandle(handle: import("better-sqlite3").Database): void {
  openHandles.push(handle);
}

/**
 * Registers the hooks of a test file that needs a fresh scratch database per
 * test (cloned from one drizzle-pushed template) and the clock pinned to TODAY
 * (`Date` only). Call once at the top level of the file.
 */
export function useScratchDatabase(): void {
  beforeAll(() => {
    baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "sample-workbook-test-"));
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
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(TODAY);
  });

  afterEach(() => {
    vi.useRealTimers();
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
}

export type ImportBody = { success: boolean; warnings: unknown[] };

/** Creates a 6-week schedule for `unit` through the real schedules route; returns its id. */
export async function createScheduleForUnit(
  unit: string,
  period: { start: string; end: string },
): Promise<string> {
  const schedulesRoute = await import("@/app/api/schedules/route");
  const createRes = await schedulesRoute.POST(
    new Request("http://localhost/api/schedules", {
      method: "POST",
      body: JSON.stringify({
        name: `Six-week test, ${unit}`,
        startDate: period.start,
        endDate: period.end,
        unit,
      }),
    }),
  );
  expect(createRes.status).toBe(201);
  const created = await createRes.json();
  return created.id as string;
}

/**
 * Runs one generation job on a schedule of `unit` (created here through the
 * real schedules route for `period`, or the existing one `existingScheduleId`,
 * which the job regenerates), and reads back what the assertions need. Runs in
 * the database `importAndGenerateUnits` set up (the module registry is not
 * reset here, so a second call shares the first call's database).
 */
export async function generateForUnit(
  unit: string,
  /** Undefined: the seed the app gives itself (`baseSeedFor`). */
  seed: number | undefined,
  period: { start: string; end: string },
  importBody: ImportBody,
  existingScheduleId?: string,
) {
  const dbMod = await import("@/db");
  const schema = await import("@/db/schema");
  const { db } = dbMod;
  const { eq } = await import("drizzle-orm");

  const scheduleId =
    existingScheduleId ?? (await createScheduleForUnit(unit, period));

  const job = db
    .insert(schema.generationJob)
    .values({
      scheduleId,
      status: "pending",
      progress: 0,
      currentPhase: "Queued",
    })
    .returning()
    .get();
  const { runGenerationJob } = await import("@/lib/engine/scheduler/runner");
  await runGenerationJob(job.id, scheduleId, { seed });

  return readGenerated(unit, seed, scheduleId, importBody, job.id);
}

/**
 * Reads back what the assertions need from a schedule whose generation job
 * (`jobId`) has finished: the job must have completed without error. Split
 * from `generateForUnit` so a test that ran the jobs another way (a group run)
 * can read each schedule back the same way.
 */
export async function readGenerated(
  unit: string,
  seed: number | undefined,
  scheduleId: string,
  importBody: ImportBody,
  jobId: string,
) {
  const dbMod = await import("@/db");
  const schema = await import("@/db/schema");
  const { db } = dbMod;
  const { eq } = await import("drizzle-orm");

  const finished = db
    .select()
    .from(schema.generationJob)
    .where(eq(schema.generationJob.id, jobId))
    .get();
  expect(finished?.error).toBeNull();
  expect(finished?.status).toBe("completed");
  const warnings = finished?.warnings ?? [];

  const { evaluateSchedule, buildContext } =
    await import("@/lib/engine/rule-engine");
  const { isWorkingStatus } = await import("@/lib/staffing/load");
  const result = evaluateSchedule(scheduleId);
  const ctx = buildContext(scheduleId);

  const staffById = new Map(
    db
      .select()
      .from(schema.staff)
      .all()
      .map((s) => [s.id, s]),
  );
  const working = db
    .select()
    .from(schema.assignment)
    .where(eq(schema.assignment.scheduleId, scheduleId))
    .all()
    .filter((a) => isWorkingStatus(a.status));
  const rolesOn = (shiftId: string) =>
    working
      .filter((a) => a.shiftId === shiftId)
      .map((a) => staffById.get(a.staffId)?.role ?? "");

  const staffingViolations = result.hardViolations.filter((v) =>
    STAFFING_RULES.includes(v.ruleId),
  );

  const describeShift = (shiftId: string) => {
    const sh = ctx.shiftMap.get(shiftId);
    const people = working
      .filter((a) => a.shiftId === shiftId)
      .map((a) => {
        const s = staffById.get(a.staffId);
        return `${s?.firstName} ${s?.lastName}(${s?.role}${a.isChargeNurse ? ",charge" : ""})`;
      })
      .join(" ");
    const viols = staffingViolations
      .filter((v) => v.shiftId === shiftId)
      .map((v) => `[${v.ruleId}] ${v.description}`)
      .join(" | ");
    const warn = warnings
      .filter((w) => w.shiftId === shiftId)
      .map((w) => `${w.shortByRole ?? "(charge)"}: ${w.reasons.join("; ")}`)
      .join(" | ");
    return `${shiftId} ${sh?.date} ${sh?.shiftType}: people=${people}; violations=${viols || "none"}; warnings=${warn || "none"}`;
  };

  return {
    seed,
    unit,
    scheduleId,
    importBody,
    warnings,
    result,
    ctx,
    staffById,
    working,
    rolesOn,
    staffingViolations,
    describeShift,
    shiftIds: [...ctx.shiftMap.keys()],
  };
}

/** What one generated schedule gives the assertions. */
export type Generated = Awaited<ReturnType<typeof generateForUnit>>;

/**
 * Imports `workbook` through the real import route into the scratch database
 * once, then, for each of `units` in order, creates a 6-week schedule for the
 * same dates through the real schedules route and runs one generation job on
 * it (the next unit is generated after the previous one finished, in the same
 * database). Returns one `Generated` per unit, in the order given.
 */
export async function importAndGenerateUnits(
  workbook: Buffer,
  units: string[],
  seed: number,
  period: { start: string; end: string } = {
    start: SCHEDULE_START,
    end: SCHEDULE_END,
  },
): Promise<Generated[]> {
  const importBody = await importWorkbook(workbook);
  const runs: Generated[] = [];
  for (const unit of units) {
    runs.push(await generateForUnit(unit, seed, period, importBody));
  }
  return runs;
}

/**
 * Resets the module registry and imports `workbook` through the real import
 * route into the scratch database (later calls to the app's modules share it).
 */
export async function importWorkbook(workbook: Buffer): Promise<ImportBody> {
  vi.resetModules();
  const dbMod = await import("@/db");
  trackHandle(dbMod.sqlite);

  const importRoute = await import("@/app/api/import/route");
  const form = new FormData();
  form.append("file", new File([new Uint8Array(workbook)], "sample.xlsx"));
  const importRes = await importRoute.POST(
    new Request("http://localhost/api/import", { method: "POST", body: form }),
  );
  const importBody = await importRes.json();
  expect(importRes.status, JSON.stringify(importBody)).toBe(200);
  expect(importBody.success).toBe(true);
  return importBody;
}

/**
 * Imports `workbook`, creates a 6-week schedule for `unit`, runs one
 * generation job, and reads back what the assertions need (one unit: see
 * `importAndGenerateUnits` for several).
 */
export async function importAndGenerate(
  workbook: Buffer,
  unit: string,
  seed: number,
  period: { start: string; end: string } = {
    start: SCHEDULE_START,
    end: SCHEDULE_END,
  },
): Promise<Generated> {
  const [run] = await importAndGenerateUnits(workbook, [unit], seed, period);
  return run;
}
