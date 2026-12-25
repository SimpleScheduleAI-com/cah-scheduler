/**
 * Applying a Cost option that cuts nurses below contract needs a recorded
 * reason (1.28.0, the founder's option B): the apply route refuses it without
 * one (400, nothing changed), and with one applies it as before and writes
 * the reason and the nurses to the change log. An option without cuts, and a
 * Cost option stored before 1.28.0 (no field), apply without a reason.
 *
 * Same scratch-DB pattern as apply-recheck-error.test.ts.
 */
import {
  describe,
  it,
  expect,
  beforeAll,
  afterEach,
  afterAll,
  vi,
} from "vitest";
import { spawnSync } from "child_process";
import fs from "fs";
import path from "path";
import os from "os";
import type { FairnessFigures } from "@/lib/scenarios/fairness-order";

vi.setConfig({ testTimeout: 30_000 });

const ORIGINAL_ENV = { ...process.env };

let baseDir: string;
let templateDbPath: string;
let testSeq = 0;
let openHandles: import("better-sqlite3").Database[] = [];

beforeAll(() => {
  baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "apply-cuts-test-"));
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

const figures = (over: Partial<FairnessFigures> = {}): FairnessFigures => ({
  staffOvertime: 0,
  mostOvertime: { count: 0, staffIds: [] },
  mostUnmetPreferences: { count: 0, staffIds: [] },
  unmetPreferences: 0,
  mostWeekendShifts: { count: 0, staffIds: [] },
  regularWeekendShifts: 0,
  ...over,
});

const CUT = {
  staffId: "yolanda",
  targetHours: 288,
  fairnessHours: 252,
  costHours: 240,
};

/**
 * One schedule with one shift: Fairness Optimized (rn1, applied: its row is
 * the schedule's assignment) and Cost Optimized (rn2), the Cost row with
 * `costFigures`, in a fresh copy of the scratch database. Returns the
 * helpers the tests read and act with.
 */
async function setUp(costFigures: FairnessFigures) {
  const scratch = path.join(baseDir, `scratch-${testSeq++}.db`);
  fs.copyFileSync(templateDbPath, scratch);
  process.env.DATABASE_PATH = scratch;
  vi.resetModules();
  const dbMod = await import("@/db");
  const schema = await import("@/db/schema");
  openHandles.push(dbMod.sqlite);
  const { db } = dbMod;

  db.insert(schema.unit)
    .values({ name: "Med-Surg", minStaffDay: 1, minStaffNight: 1 })
    .run();
  db.insert(schema.shiftDefinition)
    .values({
      id: "ms-day",
      name: "Day",
      shiftType: "day",
      startTime: "07:00",
      endTime: "19:00",
      durationHours: 12,
      unit: "Med-Surg",
      requiredStaffCount: 1,
    })
    .run();
  db.insert(schema.schedule)
    .values({
      id: "sch1",
      name: "Test",
      startDate: "2026-03-02",
      endDate: "2026-03-02",
      unit: "Med-Surg",
      status: "draft",
    })
    .run();
  db.insert(schema.shift)
    .values({
      id: "s-day",
      scheduleId: "sch1",
      shiftDefinitionId: "ms-day",
      date: "2026-03-02",
    })
    .run();
  for (const [id, first, last] of [
    ["rn1", "Rn", "One"],
    ["rn2", "Rn", "Two"],
    ["yolanda", "Yolanda", "Long"],
  ])
    db.insert(schema.staff)
      .values({
        id,
        firstName: first,
        lastName: last,
        role: "RN",
        employmentType: "full_time",
        hireDate: "2024-01-01",
        icuCompetencyLevel: 3,
        homeUnit: "Med-Surg",
      })
      .run();
  db.insert(schema.assignment)
    .values({
      shiftId: "s-day",
      staffId: "rn1",
      scheduleId: "sch1",
      status: "assigned",
    })
    .run();
  const pair = (staffId: string) => [
    { shiftId: "s-day", staffId, isChargeNurse: false, isOvertime: false },
  ];
  db.insert(schema.scenario)
    .values({
      id: "fair",
      scheduleId: "sch1",
      name: "Fairness Optimized",
      assignmentSnapshot: pair("rn1"),
      fairnessFigures: figures(),
      status: "selected",
    })
    .run();
  db.insert(schema.scenario)
    .values({
      id: "cost",
      scheduleId: "sch1",
      name: "Cost Optimized",
      assignmentSnapshot: pair("rn2"),
      fairnessFigures: costFigures,
      offered: true,
      status: "draft",
    })
    .run();
  const route = await import("@/app/api/scenarios/[id]/route");
  const apply = (id: string, extra: Record<string, unknown> = {}) =>
    route.PUT(
      new Request(`http://x/api/scenarios/${id}`, {
        method: "PUT",
        body: JSON.stringify({ action: "apply", ...extra }),
      }),
      { params: Promise.resolve({ id }) },
    );
  const { eq } = await import("drizzle-orm");
  const assigned = () =>
    db
      .select()
      .from(schema.assignment)
      .where(eq(schema.assignment.scheduleId, "sch1"))
      .all()
      .map((a) => a.staffId);
  const statuses = () =>
    Object.fromEntries(
      db
        .select()
        .from(schema.scenario)
        .all()
        .map((r) => [r.id, r.status]),
    );
  const applied = () =>
    db
      .select()
      .from(schema.exceptionLog)
      .all()
      .filter((e) => e.action === "scenario_applied");
  const { optionAppliedLine } = await import("@/lib/scenarios/option-applied");
  const line = () => optionAppliedLine("sch1");
  /** Puts somebody else on the shift, as a change by hand does. */
  const changeByHand = (staffId: string) =>
    db.update(schema.assignment).set({ staffId }).run();
  const removeAll = () => db.delete(schema.assignment).run();
  return {
    apply,
    assigned,
    statuses,
    applied,
    line,
    changeByHand,
    removeAll,
  };
}

describe("applying a Cost option with contract cuts (1.28.0)", () => {
  it("without a reason, or with one under 5 characters: 400 with a plain message, and nothing changes", async () => {
    const t = await setUp(figures({ contractCuts: [CUT] }));
    for (const extra of [
      {},
      { reason: "" },
      { reason: "  ab  " },
      { reason: 7 },
    ]) {
      const res = await t.apply("cost", extra);
      expect(res.status, JSON.stringify(extra)).toBe(400);
      const body = await res.json();
      expect(body.error).toBe(
        "This schedule gives fewer hours to 1 nurse who is already under their contract hours. Give a reason of at least 5 characters to apply it; the reason is recorded in the change log.",
      );
    }
    expect(t.assigned()).toEqual(["rn1"]);
    expect(t.statuses()).toEqual({ fair: "selected", cost: "draft" });
    expect(t.applied()).toEqual([]);
  });

  it("with a reason: applied as before, and the change log holds the reason and the nurses", async () => {
    const t = await setUp(figures({ contractCuts: [CUT] }));
    const res = await t.apply("cost", {
      reason: "  Agency contract ends this month  ",
    });
    expect(res.status).toBe(200);
    expect((await res.json()).success).toBe(true);
    expect(t.assigned()).toEqual(["rn2"]);
    expect(t.statuses()).toEqual({ fair: "rejected", cost: "selected" });
    const [entry] = t.applied();
    expect(entry.justification).toBe("Agency contract ends this month");
    expect(entry.description).toBe(
      'Option "Cost Optimized" applied to the schedule: 1 of 1 assignments changed. ' +
        "This schedule gives fewer hours to 1 nurse who is already under their contract hours. " +
        "Yolanda Long: 240 hours here, 252 in Fairness Optimized (contract 288). " +
        "Reason: Agency contract ends this month",
    );
    expect(entry.newState).toEqual({
      assignmentCount: 1,
      scenarioName: "Cost Optimized",
      contractCuts: [{ ...CUT, name: "Yolanda Long" }],
      reason: "Agency contract ends this month",
    });
  });

  it("an option without cuts, and a Cost option stored before 1.28.0, apply without a reason, as before", async () => {
    const t = await setUp(figures());
    const res = await t.apply("cost");
    expect(res.status).toBe(200);
    expect(t.assigned()).toEqual(["rn2"]);
    const [entry] = t.applied();
    expect(entry.justification).toBeNull();
    expect(entry.newState).toEqual({
      assignmentCount: 1,
      scenarioName: "Cost Optimized",
    });
    // An empty list is no cuts.
    const t2 = await setUp(figures({ contractCuts: [] }));
    expect((await t2.apply("cost")).status).toBe(200);
  });

  it("a Cost option that gives a nurse more hours past contract applies without a reason, and the change log names the nurse and the hours (1.41.0)", async () => {
    const nurse = {
      staffId: "yolanda",
      contractHours: 96,
      costHours: 144,
      fairnessHours: 96,
      elsewhereHours: 0,
    };
    const extraHours = { nurses: [nurse], perDiemInFairness: true };
    const line =
      "Gives 1 nurse hours past contract that per-diem nurses cover in Fairness Optimized. " +
      "Yolanda Long: 144 hours here, 96 in Fairness Optimized (contract 96)";
    const t = await setUp(figures({ extraHours }));
    expect((await t.apply("cost")).status).toBe(200);
    const [entry] = t.applied();
    expect(entry.justification).toBeNull();
    expect(entry.description).toBe(
      `Option "Cost Optimized" applied to the schedule: 1 of 1 assignments changed. ${line}`,
    );
    expect(entry.newState).toMatchObject({
      extraHours: [{ ...nurse, name: "Yolanda Long" }],
    });
    // With a nurse below contract too, the reason is asked for that alone.
    const both = await setUp(figures({ extraHours, contractCuts: [CUT] }));
    expect((await both.apply("cost")).status).toBe(400);
    expect((await both.apply("cost", { reason: "Budget" })).status).toBe(200);
    expect(both.applied()[0].description).toContain(line);
  });

  it("the schedule says which option it holds, and when it was changed since (1.38.1)", async () => {
    const t = await setUp(figures());
    expect(t.line()).toBe("Option applied: Fairness Optimized");
    expect((await t.apply("cost")).status).toBe(200);
    expect(t.line()).toBe("Option applied: Cost Optimized");
    t.changeByHand("rn1");
    expect(t.line()).toBe("Option applied: Cost Optimized, changed since");
    t.changeByHand("rn2");
    expect(t.line()).toBe("Option applied: Cost Optimized");
    t.removeAll();
    expect(t.line()).toBeNull();
  });

  it("applying Fairness Optimized back needs no reason", async () => {
    const t = await setUp(figures({ contractCuts: [CUT] }));
    expect((await t.apply("cost", { reason: "Budget review" })).status).toBe(
      200,
    );
    const res = await t.apply("fair");
    expect(res.status).toBe(200);
    expect(t.assigned()).toEqual(["rn1"]);
    expect(t.statuses()).toEqual({ fair: "selected", cost: "rejected" });
  });
});
