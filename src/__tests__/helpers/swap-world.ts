/**
 * A small hospital on a scratch database for the swap tests, driven through the
 * real route handlers. Scratch-database pattern:
 * src/__tests__/units/daily-operations.test.ts. Never touches cah-scheduler.db.
 */
import { afterAll, afterEach, beforeAll, beforeEach, vi } from "vitest";
import { spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";

const ORIGINAL_ENV = { ...process.env };

let baseDir: string;
let templateDbPath: string;
let testSeq = 0;
let openHandles: import("better-sqlite3").Database[] = [];

/** Call once at the top of a test file: a fresh scratch database per test. */
export function useSwapDatabase(): void {
  beforeAll(() => {
    baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "swap-test-"));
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
}

export const NURSE = (staffId?: string): Record<string, string> => ({
  "x-user-role": "nurse",
  ...(staffId ? { "x-staff-id": staffId } : {}),
});

export function request(
  method: string,
  url: string,
  body?: unknown,
  headers: Record<string, string> = {},
) {
  return new Request(`http://localhost${url}`, {
    method,
    headers: { "Content-Type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

/**
 * Med-Surg with 12-hour day shifts. `give(nurse, date)` puts a nurse on that
 * date's day shift; its assignment id is `<nurse>-<date>`.
 */
export async function swapWorld() {
  vi.resetModules();
  const { db, sqlite } = await import("@/db");
  const schema = await import("@/db/schema");
  const { eq } = await import("drizzle-orm");
  openHandles.push(sqlite);

  db.insert(schema.unit)
    .values([
      { name: "Med-Surg", minStaffDay: 1, minStaffNight: 1 },
      { name: "ICU", minStaffDay: 1, minStaffNight: 1 },
    ])
    .run();
  for (const [id, unit] of [
    ["ms", "Med-Surg"],
    ["icu", "ICU"],
  ]) {
    db.insert(schema.shiftDefinition)
      .values({
        id: `${id}-day`,
        name: "Day Shift",
        shiftType: "day",
        startTime: "07:00",
        endTime: "19:00",
        durationHours: 12,
        unit,
        requiredStaffCount: 1,
      })
      .run();
    db.insert(schema.schedule)
      .values({
        id,
        name: id,
        startDate: "2026-03-02",
        endDate: "2026-03-29",
        unit,
        status: "published",
      })
      .run();
  }

  const person = (
    id: string,
    over: Partial<typeof schema.staff.$inferInsert> = {},
  ) =>
    db
      .insert(schema.staff)
      .values({
        id,
        firstName: id,
        lastName: "Test",
        role: "RN",
        employmentType: "full_time",
        hireDate: "2024-01-01",
        homeUnit: "Med-Surg",
        icuCompetencyLevel: 3,
        ...over,
      })
      .run();

  const give = (
    staffId: string,
    date: string,
    over: Partial<typeof schema.assignment.$inferInsert> = {},
  ) => {
    const scheduleId = over.scheduleId ?? "ms";
    const shiftId = `${scheduleId}-${date}`;
    db.insert(schema.shift)
      .values({
        id: shiftId,
        scheduleId,
        shiftDefinitionId: `${scheduleId}-day`,
        date,
      })
      .onConflictDoNothing()
      .run();
    const id = `${staffId}-${date}`;
    db.insert(schema.assignment)
      .values({ id, scheduleId, shiftId, staffId, ...over })
      .run();
    return id;
  };

  /**
   * A waiting request written straight to the table. A colleague it names has
   * already agreed; `unanswered` writes one she has not answered.
   */
  const ask = (
    id: string,
    [requestingAssignmentId, requestingStaffId]: [string, string],
    target?: [string, string],
    status: "pending" | "approved" | "denied" | "cancelled" = "pending",
    validationNotes: string | null = target
      ? `Accepted by target nurse ${target[1]} Test on 2026-03-01`
      : null,
  ) => {
    db.insert(schema.shiftSwapRequest)
      .values({
        id,
        requestingAssignmentId,
        requestingStaffId,
        targetAssignmentId: target?.[0] ?? null,
        targetStaffId: target?.[1] ?? null,
        status,
        validationNotes,
      })
      .run();
    return id;
  };
  const unanswered = (
    id: string,
    own: [string, string],
    target: [string, string],
  ) => ask(id, own, target, "pending", null);

  const decide = async (
    id: string,
    body: Record<string, unknown>,
    headers: Record<string, string> = {},
  ) => {
    const route = await import("@/app/api/swap-requests/[id]/route");
    const res = await route.PUT(
      request("PUT", `/api/swap-requests/${id}`, body, headers),
      ctx(id),
    );
    return { status: res.status, body: await res.json() };
  };
  const create = async (
    body: Record<string, unknown>,
    headers: Record<string, string> = {},
  ) => {
    const route = await import("@/app/api/swap-requests/route");
    const res = await route.POST(
      request("POST", "/api/swap-requests", body, headers),
    );
    return { status: res.status, body: await res.json() };
  };
  const validate = async (id: string) => {
    const route = await import("@/app/api/swap-requests/[id]/validate/route");
    const res = await route.GET(
      request("GET", `/api/swap-requests/${id}/validate`),
      ctx(id),
    );
    return { status: res.status, body: await res.json() };
  };

  const assignmentRow = (id: string) =>
    db
      .select()
      .from(schema.assignment)
      .where(eq(schema.assignment.id, id))
      .get()!;
  const swapRow = (id: string) =>
    db
      .select()
      .from(schema.shiftSwapRequest)
      .where(eq(schema.shiftSwapRequest.id, id))
      .get()!;
  const auditOf = (swapId: string) =>
    db
      .select()
      .from(schema.exceptionLog)
      .where(eq(schema.exceptionLog.entityId, swapId))
      .all();
  /** Everything a refused call must leave exactly as it was. */
  const everything = () => ({
    assignments: db.select().from(schema.assignment).all(),
    requests: db.select().from(schema.shiftSwapRequest).all(),
    notifications: db.select().from(schema.notification).all(),
    holidays: db.select().from(schema.staffHolidayAssignment).all(),
    openShifts: db.select().from(schema.openShift).all(),
    audit: db.select().from(schema.exceptionLog).all(),
  });

  return {
    db,
    schema,
    eq,
    person,
    give,
    ask,
    unanswered,
    /** A nurse answers on her own page. */
    answer: (id: string, staffId: string, action: "accept" | "decline") =>
      decide(id, { action }, NURSE(staffId)),
    approve: (id: string) => decide(id, { status: "approved" }),
    deny: (id: string) => decide(id, { status: "denied" }),
    decide,
    create,
    validate,
    assignmentRow,
    swapRow,
    auditOf,
    everything,
  };
}
