/**
 * PUT /api/schedules/[id], draft to published: the server enforces the publish
 * gate (founder, 2026-12-02). Open staffing gaps publish only with a recorded
 * reason; a hard rule that protects a person blocks whatever the reason.
 *
 * Scratch database, same pattern as src/__tests__/units/publish-one-per-unit.test.ts.
 * The rule rows are inserted here because evaluateSchedule runs the stored rows.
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
  baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "publish-gate-test-"));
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

const DAY = "2026-03-02";

/** Med-Surg, a day shift that needs one nurse and a charge nurse, two RNs. */
async function world() {
  vi.resetModules();
  const dbMod = await import("@/db");
  const schema = await import("@/db/schema");
  openHandles.push(dbMod.sqlite);
  const { db } = dbMod;
  db.insert(schema.unit)
    .values({ name: "Med-Surg", minStaffDay: 1, minStaffNight: 1 })
    .run();
  const ruleRow = (name: string, evaluator: string) =>
    db
      .insert(schema.rule)
      .values({
        name,
        ruleType: "hard",
        category: "staffing",
        parameters: { evaluator },
      })
      .run();
  ruleRow("Minimum Staff Per Shift", "min-staff");
  ruleRow("Charge Nurse Required", "charge-nurse");
  ruleRow("Staff On Leave", "staff-on-leave");
  ruleRow("No Overlapping Shifts", "no-overlapping-shifts");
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
      requiresChargeNurse: true,
    })
    .run();
  // A second, overlapping shift definition (no charge nurse needed).
  db.insert(schema.shiftDefinition)
    .values({
      id: "ms-mid",
      name: "Mid Shift",
      shiftType: "day",
      startTime: "09:00",
      endTime: "21:00",
      durationHours: 12,
      unit: "Med-Surg",
      requiredStaffCount: 1,
      requiresChargeNurse: false,
    })
    .run();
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
  person("plain");
  person("charge", { icuCompetencyLevel: 5, isChargeNurseQualified: true });

  /** A draft schedule with one day shift and the given people on it. */
  const draft = (
    id: string,
    people: { staffId: string; isChargeNurse?: boolean }[],
    shiftId = `${id}-sh`,
  ) => {
    db.insert(schema.schedule)
      .values({
        id,
        name: `${id} name`,
        startDate: DAY,
        endDate: DAY,
        unit: "Med-Surg",
        status: "draft",
      })
      .run();
    db.insert(schema.shift)
      .values({
        id: shiftId,
        scheduleId: id,
        shiftDefinitionId: "ms-day",
        date: DAY,
      })
      .run();
    for (const p of people) {
      db.insert(schema.assignment)
        .values({
          scheduleId: id,
          shiftId,
          staffId: p.staffId,
          isChargeNurse: p.isChargeNurse ?? false,
        })
        .run();
    }
  };
  const approvedLeave = (staffId: string) =>
    db
      .insert(schema.staffLeave)
      .values({
        staffId,
        leaveType: "vacation",
        startDate: DAY,
        endDate: DAY,
        status: "approved",
      })
      .run();
  return { db, schema, draft, approvedLeave };
}

async function put(id: string, body: Record<string, unknown>) {
  const route = await import("@/app/api/schedules/[id]/route");
  const res = await route.PUT(
    new Request(`http://localhost/api/schedules/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  );
  return { status: res.status, body: (await res.json()) as { error?: string } };
}

async function hardRuleIds(id: string) {
  const { evaluateSchedule } = await import("@/lib/engine/rule-engine");
  return evaluateSchedule(id).hardViolations.map((v) => v.ruleId);
}

async function statusOf(w: Awaited<ReturnType<typeof world>>, id: string) {
  const { eq } = await import("drizzle-orm");
  return w.db
    .select()
    .from(w.schema.schedule)
    .where(eq(w.schema.schedule.id, id))
    .get()?.status;
}

async function publishedRows(w: Awaited<ReturnType<typeof world>>, id: string) {
  const { and, eq } = await import("drizzle-orm");
  return w.db
    .select()
    .from(w.schema.exceptionLog)
    .where(
      and(
        eq(w.schema.exceptionLog.entityId, id),
        eq(w.schema.exceptionLog.action, "published"),
      ),
    )
    .all();
}

describe("PUT /api/schedules/[id]: publishing with open gaps", () => {
  it("(a) only gaps, no reason: 400 and the schedule stays a draft", async () => {
    const w = await world();
    // A nurse who cannot be charge covers the shift: the charge place is a gap.
    w.draft("gap", [{ staffId: "plain", isChargeNurse: true }]);
    expect(await hardRuleIds("gap")).toEqual(["charge-nurse"]);

    for (const reason of [undefined, "", "   "]) {
      const { status, body } = await put("gap", {
        status: "published",
        reason,
      });
      expect(status).toBe(400);
      expect(body.error).toBe(
        "This schedule has 1 open staffing gap. Give a reason to publish it as it is; the reason is recorded in the audit trail.",
      );
    }
    expect(await statusOf(w, "gap")).toBe("draft");
    expect(await publishedRows(w, "gap")).toHaveLength(0);
  });

  it("(b) only gaps, with a reason: 200, published, and the audit row holds the reason and the gap summary", async () => {
    const w = await world();
    w.draft("gap", [{ staffId: "plain", isChargeNurse: true }]);
    const { status } = await put("gap", {
      status: "published",
      reason:
        "  Three charge nurses on approved leave; no agency charge nurse  ",
    });
    expect(status).toBe(200);
    expect(await statusOf(w, "gap")).toBe("published");
    const rows = await publishedRows(w, "gap");
    expect(rows).toHaveLength(1);
    expect(rows[0].justification).toBe(
      "Three charge nurses on approved leave; no agency charge nurse",
    );
    expect(rows[0].description).toContain("1 open gap");
    expect(rows[0].description).toContain("Three charge nurses");
    const next = rows[0].newState as Record<string, unknown>;
    expect(next.status).toBe("published");
    expect(next.openGapCount).toBe(1);
    expect(next.openGaps).toEqual([
      { ruleId: "charge-nurse", ruleName: "Charge Nurse Required", count: 1 },
    ]);
  });

  it("(c) a rule that protects a nurse blocks with 422 even with a reason, and the schedule stays a draft", async () => {
    const w = await world();
    // The charge nurse is on approved leave that day (and nobody else is charge: a gap too).
    w.draft("leave", [{ staffId: "plain", isChargeNurse: false }]);
    w.approvedLeave("plain");
    const ids = await hardRuleIds("leave");
    expect(ids).toContain("staff-on-leave");

    const { status, body } = await put("leave", {
      status: "published",
      reason: "A manager has to post something",
    });
    expect(status).toBe(422);
    expect(body.error).toBe(
      "This schedule breaks 1 rule that must be fixed before publishing: Staff On Leave.",
    );
    expect(await statusOf(w, "leave")).toBe("draft");
    expect(await publishedRows(w, "leave")).toHaveLength(0);
  });

  it("(c) two overlapping shifts block with 422, naming the rule once", async () => {
    const w = await world();
    w.draft("one", [{ staffId: "charge", isChargeNurse: true }]);
    // The same nurse on a second shift at the same time, in the same schedule.
    const { schema, db } = w;
    db.insert(schema.shift)
      .values({
        id: "one-sh2",
        scheduleId: "one",
        shiftDefinitionId: "ms-mid",
        date: DAY,
      })
      .run();
    db.insert(schema.assignment)
      .values({ scheduleId: "one", shiftId: "one-sh2", staffId: "charge" })
      .run();
    const ids = await hardRuleIds("one");
    expect(ids).toContain("no-overlapping-shifts");
    const n = ids.filter((i) => !["min-staff", "charge-nurse"].includes(i));

    const { status, body } = await put("one", {
      status: "published",
      reason: "x",
    });
    expect(status).toBe(422);
    expect(body.error).toBe(
      `This schedule breaks ${n.length} ${n.length === 1 ? "rule" : "rules"} that must be fixed before publishing: No Overlapping Shifts.`,
    );
    expect(await statusOf(w, "one")).toBe("draft");
  });

  it("(c) several blocking violations: counts them all, names each rule once, gaps do not count", async () => {
    const w = await world();
    w.draft("many", [
      { staffId: "plain", isChargeNurse: true },
      { staffId: "charge", isChargeNurse: false },
    ]);
    w.approvedLeave("plain");
    w.approvedLeave("charge");
    const { status, body } = await put("many", {
      status: "published",
      reason: "x",
    });
    expect(status).toBe(422);
    expect(body.error).toBe(
      "This schedule breaks 2 rules that must be fixed before publishing: Staff On Leave.",
    );
  });

  it("(d) no violation: 200 without a reason; a reason sent is ignored", async () => {
    const w = await world();
    w.draft("ok", [{ staffId: "charge", isChargeNurse: true }]);
    expect(await hardRuleIds("ok")).toEqual([]);
    expect((await put("ok", { status: "published" })).status).toBe(200);
    expect(await statusOf(w, "ok")).toBe("published");
    const rows = await publishedRows(w, "ok");
    expect(rows[0].justification).toBeNull();
    expect(
      (rows[0].newState as Record<string, unknown>).openGaps,
    ).toBeUndefined();
  });

  it("(d) no violation: a reason sent with the request is ignored, as before", async () => {
    const w = await world();
    w.draft("ok", [{ staffId: "charge", isChargeNurse: true }]);
    expect(
      (await put("ok", { status: "published", reason: "not needed" })).status,
    ).toBe(200);
    const rows = await publishedRows(w, "ok");
    expect(rows[0].justification).toBeNull();
  });

  it("unpublish and rename do not run the gate", async () => {
    const w = await world();
    w.draft("gap", [{ staffId: "plain", isChargeNurse: true }]);
    expect(
      (await put("gap", { status: "draft", name: "Renamed" })).status,
    ).toBe(200);
    expect(await statusOf(w, "gap")).toBe("draft");
  });

  /** The stored posting date: it decides whether an archived schedule was posted (1.34.0). */
  async function postedAt(w: Awaited<ReturnType<typeof world>>, id: string) {
    const { eq } = await import("drizzle-orm");
    return w.db
      .select()
      .from(w.schema.schedule)
      .where(eq(w.schema.schedule.id, id))
      .get()?.publishedAt;
  }

  it("withdrawing a posted schedule clears its posting date; archiving it afterwards does not bring it back", async () => {
    const w = await world();
    w.draft("ok", [{ staffId: "charge", isChargeNurse: true }]);
    await put("ok", { status: "published" });
    expect(await postedAt(w, "ok")).toEqual(expect.any(String));
    expect(
      (await put("ok", { status: "draft", reason: "rework" })).status,
    ).toBe(200);
    expect(await postedAt(w, "ok")).toBeNull();
    await put("ok", { status: "archived" });
    expect(await postedAt(w, "ok")).toBeNull();
  });

  it("archiving a posted schedule, or renaming it, keeps its posting date", async () => {
    const w = await world();
    w.draft("ok", [{ staffId: "charge", isChargeNurse: true }]);
    await put("ok", { status: "published" });
    const at = await postedAt(w, "ok");
    await put("ok", { name: "Renamed" });
    expect(await postedAt(w, "ok")).toBe(at);
    await put("ok", { status: "archived" });
    expect(await postedAt(w, "ok")).toBe(at);
  });

  it("a draft withdrawn before 1.34.0 still holds its old posting date: archiving it clears it", async () => {
    const w = await world();
    w.draft("ok", [{ staffId: "charge", isChargeNurse: true }]);
    w.db
      .update(w.schema.schedule)
      .set({ publishedAt: "2026-12-01T08:00:00.000Z" })
      .run();
    await put("ok", { status: "archived" });
    expect(await postedAt(w, "ok")).toBeNull();
  });
});
