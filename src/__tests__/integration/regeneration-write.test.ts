/**
 * A regeneration that fails leaves the manager's previous draft in place
 * (final review F1, 2026-12-13). The job deletes the schedule's old
 * assignments, its two stored options and its holiday-ledger rows, and writes
 * the new ones, in ONE transaction after the five builds and the picks. Before
 * this fix the delete ran at about 8% progress, so a throw anywhere later left
 * an empty schedule with no options.
 *
 * Two failures are injected: one inside the write (the holiday-ledger rebuild
 * throws after the new assignments are inserted) and one in the last build.
 * Either way the schedule's assignments, option rows, holiday ledger, schedule
 * row and audit entries are exactly what the previous run left, the job is
 * failed, and foreign-key enforcement is back on.
 *
 * Same stubbed-engine pattern as holiday-ledger.test.ts (every build returns
 * the stub's drafts). Never touches cah-scheduler.db.
 */
import { GENERATION_FAILED } from "@/lib/plain-error";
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
import type { AssignmentDraft } from "@/lib/engine/scheduler/types";

vi.setConfig({ testTimeout: 60_000 });

const INJECTED = "injected failure";

const stub = {
  drafts: [] as AssignmentDraft[],
  /** Set: the holiday-ledger rebuild throws once the last build has run. */
  failInWrite: false,
  /** Set: the last build (Cost derived, the second levelAndRelieve call) throws. */
  failLastBuild: false,
  levelCalls: 0,
  armed: false,
  /** Called as the last build runs: what a manager does meanwhile. */
  meanwhile: null as (() => void) | null,
};

function installEngineStubs() {
  vi.doMock("@/lib/engine/scheduler/index", async (importOriginal) => {
    const actual =
      await importOriginal<typeof import("@/lib/engine/scheduler/index")>();
    return {
      ...actual,
      generateSchedule: () => ({
        assignments: stub.drafts.map((d) => ({ ...d })),
        understaffed: [],
      }),
    };
  });
  vi.doMock("@/lib/engine/scheduler/local-search", async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("@/lib/engine/scheduler/local-search")
      >();
    return {
      ...actual,
      overtimeReductionSweep: (a: AssignmentDraft[]) => a,
      weekendRedistributionSweep: (a: AssignmentDraft[]) => a,
      recomputeOvertimeFlags: () => {},
    };
  });
  vi.doMock(
    "@/lib/engine/scheduler/overtime-relief",
    async (importOriginal) => ({
      ...(await importOriginal<
        typeof import("@/lib/engine/scheduler/overtime-relief")
      >()),
      relieveOvertime: (a: AssignmentDraft[]) => a.map((d) => ({ ...d })),
    }),
  );
  // The final fill (1.27.0) would fill the stub's open places.
  vi.doMock("@/lib/engine/scheduler/repair", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/lib/engine/scheduler/repair")>()),
    fillOpenGaps: (a: AssignmentDraft[]) => a,
  }));
  vi.doMock("@/lib/engine/scheduler/agency", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/lib/engine/scheduler/agency")>()),
    replaceAgencyShifts: (a: AssignmentDraft[]) => a.map((d) => ({ ...d })),
    replaceStaffOvertimeWithAgency: (a: AssignmentDraft[]) =>
      a.map((d) => ({ ...d })),
  }));
  // levelAndRelieve ends the Fairness derived build and, last, the Cost
  // derived build: its second call in a run is the last build.
  vi.doMock(
    "@/lib/engine/scheduler/level-and-relieve",
    async (importOriginal) => ({
      ...(await importOriginal<
        typeof import("@/lib/engine/scheduler/level-and-relieve")
      >()),
      levelAndRelieve: (a: AssignmentDraft[]) => {
        stub.levelCalls++;
        if (stub.levelCalls === 2) {
          if (stub.failLastBuild) throw new Error(INJECTED);
          if (stub.failInWrite) stub.armed = true;
          stub.meanwhile?.();
        }
        return a.map((d) => ({ ...d }));
      },
    }),
  );
  vi.doMock("@/lib/holidays/holiday-tracking", async (importOriginal) => {
    const actual =
      await importOriginal<typeof import("@/lib/holidays/holiday-tracking")>();
    return {
      ...actual,
      syncScheduleHolidayRows: (scheduleId: string) => {
        if (stub.armed) throw new Error(INJECTED);
        return actual.syncScheduleHolidayRows(scheduleId);
      },
    };
  });
}

const ORIGINAL_ENV = { ...process.env };
const PRESIDENTS_DAY = "2026-02-16"; // inside the seeded Feb 2 – Mar 15 schedule

let baseDir: string;
let templateDbPath: string;
let testSeq = 0;
let openHandles: import("better-sqlite3").Database[] = [];

beforeAll(() => {
  baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "regeneration-write-"));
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
}, 120_000);

beforeEach(() => {
  const scratch = path.join(baseDir, `scratch-${testSeq++}.db`);
  fs.copyFileSync(templateDbPath, scratch);
  process.env.DATABASE_PATH = scratch;
  Object.assign(stub, {
    drafts: [],
    failInWrite: false,
    failLastBuild: false,
    levelCalls: 0,
    armed: false,
    meanwhile: null,
  });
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

type Sqlite = import("better-sqlite3").Database;

async function seededDb() {
  vi.resetModules();
  installEngineStubs();
  const dbMod = await import("@/db");
  openHandles.push(dbMod.sqlite);
  const { seedDatabase } = await import("@/db/seed-core");
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  await seedDatabase(dbMod.sqlite, dbMod.db);
  log.mockRestore();
  const scheduleId = (
    dbMod.sqlite
      .prepare(
        "SELECT id FROM schedule WHERE status <> 'archived' AND start_date <= ? AND end_date >= ?",
      )
      .get(PRESIDENTS_DAY, PRESIDENTS_DAY) as { id: string }
  ).id;
  return { ...dbMod, scheduleId };
}

/** Runs the real runGenerationJob with the stub returning `drafts`; returns the job row. */
async function generate(
  dbMod: Awaited<ReturnType<typeof seededDb>>,
  drafts: AssignmentDraft[],
): Promise<{ status: string; error: string | null }> {
  stub.drafts = drafts;
  stub.levelCalls = 0;
  const { runGenerationJob } = await import("@/lib/engine/scheduler/runner");
  const jobId = crypto.randomUUID();
  dbMod.sqlite
    .prepare(
      "INSERT INTO generation_job (id, schedule_id, status) VALUES (?, ?, 'pending')",
    )
    .run(jobId, dbMod.scheduleId);
  await runGenerationJob(jobId, dbMod.scheduleId);
  return dbMod.sqlite
    .prepare("SELECT status, error FROM generation_job WHERE id = ?")
    .get(jobId) as { status: string; error: string | null };
}

function draft(
  sqlite: Sqlite,
  shiftId: string,
  staffId: string,
): AssignmentDraft {
  const { date } = sqlite
    .prepare("SELECT date FROM shift WHERE id = ?")
    .get(shiftId) as { date: string };
  return {
    shiftId,
    staffId,
    date,
    shiftType: "day",
    startTime: "07:00",
    endTime: "19:00",
    durationHours: 12,
    unit: "ICU",
    isChargeNurse: false,
    isOvertime: false,
    isFloat: false,
    floatFromUnit: null,
  };
}

function fixture(sqlite: Sqlite, scheduleId: string) {
  const nurses = (
    sqlite
      .prepare(
        "SELECT id FROM staff WHERE is_active = 1 AND home_unit = 'ICU' ORDER BY id LIMIT 3",
      )
      .all() as { id: string }[]
  ).map((r) => r.id);
  expect(nurses).toHaveLength(3);
  const holidayShift = (
    sqlite
      .prepare("SELECT id FROM shift WHERE schedule_id = ? AND date = ?")
      .get(scheduleId, PRESIDENTS_DAY) as { id: string }
  ).id;
  const otherShift = (
    sqlite
      .prepare(
        "SELECT id FROM shift WHERE schedule_id = ? AND date <> ? LIMIT 1",
      )
      .get(scheduleId, PRESIDENTS_DAY) as { id: string }
  ).id;
  return { nurses, holidayShift, otherShift };
}

/** Everything a regeneration writes for `scheduleId`, row for row. */
function snapshot(sqlite: Sqlite, scheduleId: string) {
  return {
    assignments: sqlite
      .prepare("SELECT * FROM assignment WHERE schedule_id = ? ORDER BY id")
      .all(scheduleId),
    options: sqlite
      .prepare("SELECT * FROM scenario WHERE schedule_id = ? ORDER BY id")
      .all(scheduleId),
    ledger: sqlite
      .prepare("SELECT * FROM staff_holiday_assignment ORDER BY id")
      .all(),
    schedule: sqlite
      .prepare("SELECT * FROM schedule WHERE id = ?")
      .get(scheduleId),
    audit: sqlite
      .prepare("SELECT * FROM exception_log WHERE entity_id = ? ORDER BY id")
      .all(scheduleId),
  };
}

/** One good run (Alice on Presidents' Day), then a run that fails as set. */
async function previousThenFailed(fail: "inWrite" | "lastBuild") {
  const dbMod = await seededDb();
  const { sqlite, scheduleId } = dbMod;
  const { nurses, holidayShift, otherShift } = fixture(sqlite, scheduleId);
  const [alice, bob, cara] = nurses;

  const first = await generate(dbMod, [
    draft(sqlite, holidayShift, alice),
    draft(sqlite, otherShift, cara),
  ]);
  expect(first).toEqual({ status: "completed", error: null });
  const before = snapshot(sqlite, scheduleId);
  // Next to them: the records that the seed's own requests name, kept as history.
  expect(
    (before.assignments as { status: string }[]).filter(
      (a) => a.status === "assigned",
    ),
  ).toHaveLength(2);
  expect(before.options).toHaveLength(2);
  expect(before.ledger).toHaveLength(1);

  if (fail === "inWrite") stub.failInWrite = true;
  else stub.failLastBuild = true;
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  // A different schedule, so a write that went through would show.
  const second = await generate(dbMod, [
    draft(sqlite, holidayShift, bob),
    draft(sqlite, otherShift, cara),
  ]);
  // The error itself is for the server log only.
  expect(log.mock.calls.flat().map(String).join()).toContain(INJECTED);
  log.mockRestore();
  return { sqlite, scheduleId, before, second };
}

describe("a regeneration that fails keeps the previous draft", () => {
  it("a failure inside the write rolls the whole write back", async () => {
    const { sqlite, scheduleId, before, second } =
      await previousThenFailed("inWrite");
    expect(stub.armed).toBe(true);
    expect(second.status).toBe("failed");
    expect(second.error).toBe(GENERATION_FAILED);
    expect(snapshot(sqlite, scheduleId)).toEqual(before);
    expect(sqlite.pragma("foreign_keys", { simple: true })).toBe(1);
  });

  it("a failure in the last build changes nothing", async () => {
    const { sqlite, scheduleId, before, second } =
      await previousThenFailed("lastBuild");
    expect(second.status).toBe("failed");
    expect(second.error).toBe(GENERATION_FAILED);
    expect(snapshot(sqlite, scheduleId)).toEqual(before);
    expect(sqlite.pragma("foreign_keys", { simple: true })).toBe(1);
  });

  // 1.36.0: the leave was read when the job started, so her shifts were
  // written on days off approved since, and the approval had found none to free.
  it("leave approved while it runs: nothing is written, and the manager reads for whom and what to do", async () => {
    const dbMod = await seededDb();
    const { sqlite, scheduleId } = dbMod;
    const { nurses, holidayShift, otherShift } = fixture(sqlite, scheduleId);
    const [alice, bob, cara] = nurses;
    await generate(dbMod, [draft(sqlite, holidayShift, alice)]);
    const before = snapshot(sqlite, scheduleId);
    const approve = (status: string) => () =>
      sqlite
        .prepare(
          "INSERT INTO staff_leave (id, staff_id, leave_type, start_date, end_date, status) VALUES (?, ?, 'sick', ?, ?, ?)",
        )
        .run(crypto.randomUUID(), bob, PRESIDENTS_DAY, PRESIDENTS_DAY, status);
    const next = [
      draft(sqlite, holidayShift, bob),
      draft(sqlite, otherShift, cara),
    ];

    stub.meanwhile = approve("approved");
    const refused = await generate(dbMod, next);
    const { name } = sqlite
      .prepare(
        "SELECT first_name || ' ' || last_name AS name FROM staff WHERE id = ?",
      )
      .get(bob) as { name: string };
    expect(refused.status).toBe("failed");
    expect(refused.error).toBe(
      `Not generated: leave was approved for ${name} while the schedule was being made. Nothing was changed. Generate again.`,
    );
    expect(snapshot(sqlite, scheduleId)).toEqual(before);

    // A request nobody has answered yet stops nothing.
    sqlite.prepare("DELETE FROM staff_leave WHERE staff_id = ?").run(bob);
    stub.meanwhile = approve("pending");
    expect((await generate(dbMod, next)).status).toBe("completed");
  });

  // Final review F5: the manager reads the reason's sentence, not its code;
  // the code stays in the entry's details.
  it("the audit entry of a Cost option not offered gives the reason's sentence", async () => {
    const dbMod = await seededDb();
    const { sqlite, scheduleId } = dbMod;
    const { nurses, holidayShift, otherShift } = fixture(sqlite, scheduleId);
    const job = await generate(dbMod, [
      draft(sqlite, holidayShift, nurses[0]),
      draft(sqlite, otherShift, nurses[2]),
    ]);
    expect(job.status).toBe("completed");
    const { notOfferedSentence } = await import("@/lib/scenarios/variants");
    const cost = (
      sqlite
        .prepare(
          "SELECT description, new_state FROM exception_log WHERE entity_id = ? AND action = 'schedule_auto_generated'",
        )
        .all(scheduleId) as { description: string; new_state: string }[]
    ).find((e) => e.description.startsWith("Cost Optimized"))!;
    const state = JSON.parse(cost.new_state) as {
      offered: boolean;
      notOfferedReason: Parameters<typeof notOfferedSentence>[0];
    };
    // Every build is the stub's schedule, so Cost is never offered.
    expect(state.offered).toBe(false);
    expect(state.notOfferedReason).toMatch(/^cost_/);
    expect(cost.description).toBe(
      `Cost Optimized not offered: ${notOfferedSentence(state.notOfferedReason)}`,
    );
    expect(cost.description).not.toMatch(/cost_/);
  });

  // Foreign keys are checked at the commit; this check comes first, in words.
  it("a new assignment naming a nurse who does not exist rolls the write back", async () => {
    const dbMod = await seededDb();
    const { sqlite, scheduleId } = dbMod;
    const { nurses, holidayShift, otherShift } = fixture(sqlite, scheduleId);
    const [alice, , cara] = nurses;
    const first = await generate(dbMod, [
      draft(sqlite, holidayShift, alice),
      draft(sqlite, otherShift, cara),
    ]);
    expect(first).toEqual({ status: "completed", error: null });
    const before = snapshot(sqlite, scheduleId);

    const second = await generate(dbMod, [
      draft(sqlite, holidayShift, "no-such-nurse"),
      draft(sqlite, otherShift, cara),
    ]);
    expect(second.status).toBe("failed");
    expect(second.error).toContain("no longer exists");
    expect(snapshot(sqlite, scheduleId)).toEqual(before);
    expect(sqlite.pragma("foreign_keys", { simple: true })).toBe(1);
  });

  // Browser test 2026-12-22 (tracker 125a): the run left callouts, open shifts and
  // swaps naming rows it had deleted. The option path:
  // scenarios/replace-keeps-history.test.ts.
  it("keeps what requests name, closes the waiting ones, and leaves nothing dangling", async () => {
    const dbMod = await seededDb();
    const { sqlite, scheduleId } = dbMod;
    const { nurses, holidayShift, otherShift } = fixture(sqlite, scheduleId);
    const [alice, bob, cara] = nurses;
    // Requests of the seed itself are not this test's.
    for (const t of ["callout", "open_shift", "shift_swap_request"])
      sqlite.prepare(`DELETE FROM ${t}`).run();
    const drafts = [
      draft(sqlite, holidayShift, alice),
      draft(sqlite, otherShift, cara),
    ];
    expect((await generate(dbMod, drafts)).status).toBe("completed");
    const rowOf = (who: string) =>
      (
        sqlite
          .prepare(
            "SELECT id FROM assignment WHERE schedule_id = ? AND staff_id = ? AND status = 'assigned'",
          )
          .get(scheduleId, who) as { id: string }
      ).id;
    const [a, c] = [rowOf(alice), rowOf(cara)];
    const callout = sqlite.prepare(
      "INSERT INTO callout (id, assignment_id, staff_id, shift_id, reason, status, called_out_at) VALUES (?, ?, ?, ?, 'sick', ?, '2026-02-01')",
    );
    callout.run("open", a, alice, holidayShift, "open");
    callout.run("filled", c, cara, otherShift, "filled");
    sqlite
      .prepare(
        "INSERT INTO shift_swap_request (id, requesting_assignment_id, requesting_staff_id, target_assignment_id, target_staff_id, status) VALUES ('swap', ?, ?, ?, ?, 'pending')",
      )
      .run(a, alice, c, cara);
    sqlite
      .prepare(
        "INSERT INTO open_shift (id, shift_id, original_staff_id, original_assignment_id, filled_by_assignment_id, reason, status) VALUES ('os', ?, ?, ?, ?, 'other', 'filled')",
      )
      .run(otherShift, alice, a, c);

    // Cara keeps her shift, Bob takes Alice's.
    expect(
      await generate(dbMod, [
        draft(sqlite, holidayShift, bob),
        draft(sqlite, otherShift, cara),
      ]),
    ).toEqual({ status: "completed", error: null });
    expect(sqlite.pragma("foreign_key_check")).toEqual([]);
    expect(
      sqlite
        .prepare(
          "SELECT staff_id s, status FROM assignment WHERE schedule_id = ? ORDER BY status, s",
        )
        .all(scheduleId),
    ).toEqual([
      ...[bob, cara].sort().map((s) => ({ s, status: "assigned" })),
      { s: alice, status: "cancelled" },
    ]);
    expect(
      sqlite.prepare("SELECT id, status FROM callout ORDER BY id").all(),
    ).toEqual([
      { id: "filled", status: "filled" },
      { id: "open", status: "unfilled_approved" },
    ]);
    expect(
      sqlite
        .prepare("SELECT status, denial_reason r FROM shift_swap_request")
        .get(),
    ).toEqual({ status: "denied", r: "The schedule was generated again." });
    expect(
      sqlite
        .prepare(
          "SELECT staff_id s FROM notification WHERE type LIKE 'swap%' ORDER BY s",
        )
        .all(),
    ).toEqual([alice, cara].sort().map((s) => ({ s })));

    // And again, over the kept records.
    expect((await generate(dbMod, drafts)).status).toBe("completed");
    expect(sqlite.pragma("foreign_key_check")).toEqual([]);
    expect([rowOf(alice), rowOf(cara)]).toEqual([a, c]);
  });

  it("a database error is told in plain words", async () => {
    const dbMod = await seededDb();
    const { sqlite, scheduleId } = dbMod;
    const { nurses, otherShift } = fixture(sqlite, scheduleId);
    sqlite.exec(
      "CREATE TRIGGER no_insert BEFORE INSERT ON assignment BEGIN SELECT RAISE(ABORT, 'refused'); END",
    );
    expect(
      await generate(dbMod, [draft(sqlite, otherShift, nurses[0])]),
    ).toEqual({
      status: "failed",
      error:
        "The schedule could not be saved. Nothing was changed. Generate again.",
    });
  });
});
