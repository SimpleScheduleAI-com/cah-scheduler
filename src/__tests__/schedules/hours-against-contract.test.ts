/**
 * Hours against contract: the schedule payload lists regular home staff with
 * their period target (buildTargets) and the hours of their working
 * assignments; per-diem, agency and other-unit nurses are not listed.
 *
 * Six weeks (2026-03-02 .. 2026-04-12), 12-hour day shifts, one unit
 * (Med-Surg). Same scratch-DB pattern as
 * src/__tests__/staffing/build-context-need.test.ts.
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
  baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "hours-contract-test-"));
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

// Shifts across the period, including its first and last day.
const SHIFT_DATES = [
  "2026-03-02",
  "2026-03-03",
  "2026-03-04",
  "2026-03-05",
  "2026-03-09",
  "2026-04-12",
  "2026-03-10",
];

async function seed() {
  vi.resetModules();
  const dbMod = await import("@/db");
  const schema = await import("@/db/schema");
  openHandles.push(dbMod.sqlite);
  const { db } = dbMod;

  db.insert(schema.unit)
    .values([
      { name: "Med-Surg", minStaffDay: 3, minStaffNight: 3 },
      { name: "ICU", minStaffDay: 2, minStaffNight: 2 },
    ])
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
      requiredStaffCount: 4,
    })
    .run();
  db.insert(schema.schedule)
    .values({
      id: "sch1",
      name: "Test",
      startDate: "2026-03-02",
      endDate: "2026-04-12",
      unit: "Med-Surg",
      status: "draft",
    })
    .run();
  db.insert(schema.shift)
    .values(
      SHIFT_DATES.map((date, i) => ({
        id: `s${i}`,
        scheduleId: "sch1",
        shiftDefinitionId: "ms-day",
        date,
      })),
    )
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
        ...over,
      })
      .run();
  person("ann", { fte: 0.9 }); // 36 h a week x 6 weeks = 216
  person("lena", { role: "LPN", employmentType: "part_time", fte: 0.6 }); // 144
  person("prn", { employmentType: "per_diem" });
  person("agy", { employmentType: "agency" });
  person("icu", { homeUnit: "ICU" });
  person("zero", { fte: 0 });

  const give = (
    staffId: string,
    shiftIdx: number,
    status: "assigned" | "cancelled" | "called_out" | "swapped" = "assigned",
  ) =>
    db
      .insert(schema.assignment)
      .values({
        scheduleId: "sch1",
        shiftId: `s${shiftIdx}`,
        staffId,
        status,
      })
      .run();
  // Ann: four working shifts (48 h); a cancelled, a called-out and a swapped one do not count.
  [0, 1, 2, 3].forEach((i) => give("ann", i));
  give("ann", 4, "cancelled");
  give("ann", 5, "called_out");
  give("ann", 6, "swapped");
  // Not listed however many hours they hold.
  give("prn", 0);
  give("agy", 1);
  give("icu", 2);

  return { db, schema };
}

describe("assignment rows in the schedule payload", () => {
  it("each row carries the employment type, so the grid can colour agency nurses", async () => {
    await seed();
    const route = await import("@/app/api/schedules/[id]/route");
    const res = await route.GET(
      new Request("http://localhost/api/schedules/sch1"),
      { params: Promise.resolve({ id: "sch1" }) },
    );
    const body = await res.json();
    const rows: { staffId: string; staffEmploymentType?: string }[] =
      body.shifts.flatMap((s: { assignments: never[] }) => s.assignments);
    const typeOf = (id: string) =>
      rows.find((r) => r.staffId === id)?.staffEmploymentType;
    expect(typeOf("agy")).toBe("agency");
    expect(typeOf("ann")).toBe("full_time");
    expect(typeOf("prn")).toBe("per_diem");
    expect(rows.every((r) => typeof r.staffEmploymentType === "string")).toBe(
      true,
    );
  });
});

describe("hours against contract", () => {
  it("the schedule payload lists a 0.9 FTE nurse against 216 contract hours", async () => {
    await seed();
    const route = await import("@/app/api/schedules/[id]/route");
    const res = await route.GET(
      new Request("http://localhost/api/schedules/sch1"),
      {
        params: Promise.resolve({ id: "sch1" }),
      },
    );
    const body = await res.json();

    const ann = body.hoursAgainstContract.find(
      (r: { staffId: string }) => r.staffId === "ann",
    );
    expect(ann).toEqual({
      staffId: "ann",
      name: "ann Test",
      role: "RN",
      employmentType: "full_time",
      contractHours: 216,
      scheduledHours: 48,
      difference: -168,
    });
  });

  it("a nurse with hours in another unit's schedule has a reduced contract and a note of those hours", async () => {
    const { db, schema } = await seed();
    db.insert(schema.shiftDefinition)
      .values({
        id: "icu-day",
        name: "Day Shift",
        shiftType: "day",
        startTime: "07:00",
        endTime: "19:00",
        durationHours: 12,
        unit: "ICU",
        requiredStaffCount: 2,
      })
      .run();
    db.insert(schema.schedule)
      .values({
        id: "sch-icu",
        name: "ICU",
        startDate: "2026-03-02",
        endDate: "2026-04-12",
        unit: "ICU",
        status: "draft",
      })
      .run();
    // Ann works three ICU shifts in the same dates: 36 h in another unit.
    ["2026-03-16", "2026-03-17", "2026-03-18"].forEach((date, i) => {
      db.insert(schema.shift)
        .values({
          id: `icu-s${i}`,
          scheduleId: "sch-icu",
          shiftDefinitionId: "icu-day",
          date,
        })
        .run();
      db.insert(schema.assignment)
        .values({
          scheduleId: "sch-icu",
          shiftId: `icu-s${i}`,
          staffId: "ann",
          status: "assigned",
        })
        .run();
    });

    const route = await import("@/app/api/schedules/[id]/route");
    const res = await route.GET(
      new Request("http://localhost/api/schedules/sch1"),
      { params: Promise.resolve({ id: "sch1" }) },
    );
    const body = await res.json();
    const ann = body.hoursAgainstContract.find(
      (r: { staffId: string }) => r.staffId === "ann",
    );
    // 216 less 36; her 48 scheduled hours here are the schedule's own only.
    expect(ann).toMatchObject({
      contractHours: 180,
      scheduledHours: 48,
      difference: -132,
      hoursInOtherUnits: 36,
    });
    // Lena has nothing elsewhere: no note, contract unchanged.
    const lena = body.hoursAgainstContract.find(
      (r: { staffId: string }) => r.staffId === "lena",
    );
    expect(lena.contractHours).toBe(144);
    expect(lena.hoursInOtherUnits).toBeUndefined();
  });

  it("a nurse with hours in another unit and none in this schedule is listed, with her reduced contract and the note", async () => {
    const { db, schema } = await seed();
    db.insert(schema.shiftDefinition)
      .values({
        id: "icu-day",
        name: "Day Shift",
        shiftType: "day",
        startTime: "07:00",
        endTime: "19:00",
        durationHours: 12,
        unit: "ICU",
        requiredStaffCount: 2,
      })
      .run();
    db.insert(schema.schedule)
      .values({
        id: "sch-icu",
        name: "ICU",
        startDate: "2026-03-02",
        endDate: "2026-04-12",
        unit: "ICU",
        status: "published",
      })
      .run();
    // Lena (0.6 FTE, 144 h) works two ICU shifts and nothing in Med-Surg.
    ["2026-03-16", "2026-03-17"].forEach((date, i) => {
      db.insert(schema.shift)
        .values({
          id: `icu-s${i}`,
          scheduleId: "sch-icu",
          shiftDefinitionId: "icu-day",
          date,
        })
        .run();
      db.insert(schema.assignment)
        .values({
          scheduleId: "sch-icu",
          shiftId: `icu-s${i}`,
          staffId: "lena",
          status: "assigned",
        })
        .run();
    });

    const route = await import("@/app/api/schedules/[id]/route");
    const res = await route.GET(
      new Request("http://localhost/api/schedules/sch1"),
      { params: Promise.resolve({ id: "sch1" }) },
    );
    const body = await res.json();
    const lena = body.hoursAgainstContract.find(
      (r: { staffId: string }) => r.staffId === "lena",
    );
    expect(lena).toMatchObject({
      contractHours: 120,
      scheduledHours: 0,
      difference: -120,
      hoursInOtherUnits: 24,
    });
  });

  it("lists regular home staff only, largest absolute difference first", async () => {
    await seed();
    const route = await import("@/app/api/schedules/[id]/route");
    const res = await route.GET(
      new Request("http://localhost/api/schedules/sch1"),
      {
        params: Promise.resolve({ id: "sch1" }),
      },
    );
    const body = await res.json();

    // prn (per diem), agy (agency), icu (other unit) and zero (no target, no hours) are absent.
    expect(
      body.hoursAgainstContract.map(
        (r: { staffId: string; contractHours: number; difference: number }) => [
          r.staffId,
          r.contractHours,
          r.difference,
        ],
      ),
    ).toEqual([
      ["ann", 216, -168],
      ["lena", 144, -144],
    ]);
  });

  it("counts a regular nurse who holds hours without a target, and takes approved leave off the target", async () => {
    const { db, schema } = await seed();
    // Zero-FTE nurse works one shift: listed with target 0 and +12.
    db.insert(schema.assignment)
      .values({
        scheduleId: "sch1",
        shiftId: "s0",
        staffId: "zero",
        status: "assigned",
      })
      .run();
    // Lena is on approved leave for 21 of the 42 days: half the target, 72.
    db.insert(schema.staffLeave)
      .values({
        staffId: "lena",
        leaveType: "vacation",
        startDate: "2026-03-02",
        endDate: "2026-03-22",
        status: "approved",
      })
      .run();

    const { buildSchedulerContext } = await import("@/lib/engine/scheduler");
    const { hoursAgainstContract } =
      await import("@/lib/staffing/hours-against-contract");
    const rows = hoursAgainstContract(
      buildSchedulerContext("sch1"),
      db.select().from(schema.assignment).all(),
    );
    const byId = Object.fromEntries(rows.map((r) => [r.staffId, r]));
    expect(byId.zero).toMatchObject({
      contractHours: 0,
      scheduledHours: 12,
      difference: 12,
    });
    expect(byId.lena.contractHours).toBe(72);
    expect(byId.prn).toBeUndefined();
    expect(byId.agy).toBeUndefined();
    expect(byId.icu).toBeUndefined();
  });

  it("a home unit typed in another case is the same unit; one that names no stored unit is no home unit", async () => {
    const { db, schema } = await seed();
    const person = (
      id: string,
      over: Partial<typeof schema.staff.$inferInsert>,
    ) =>
      db
        .insert(schema.staff)
        .values({
          id,
          firstName: id,
          lastName: "Test",
          role: "RN",
          employmentType: "full_time",
          fte: 1.0,
          hireDate: "2024-01-01",
          ...over,
        })
        .run();
    // The staff API does not normalise the home unit.
    person("typed", {
      homeUnit: "med-surg",
      crossTrainedUnits: [" icu ", "Nowhere"],
    });
    // Her home unit names no stored unit; she is trained for this unit.
    person("pool", {
      homeUnit: "Float Pool",
      employmentType: "float",
      crossTrainedUnits: ["Med-Surg"],
    });
    db.insert(schema.assignment)
      .values({
        scheduleId: "sch1",
        shiftId: "s0",
        staffId: "typed",
        status: "assigned",
      })
      .run();

    const { buildSchedulerContext } = await import("@/lib/engine/scheduler");
    const { isHomeStaff } = await import("@/lib/engine/scheduler/contract");
    const { hoursAgainstContract } =
      await import("@/lib/staffing/hours-against-contract");
    const ctx = buildSchedulerContext("sch1");

    // Stored name; the cross-trained entry matched, the unknown one is dropped.
    expect(ctx.staffMap.get("typed")?.homeUnit).toBe("Med-Surg");
    expect(ctx.staffMap.get("typed")?.crossTrainedUnits).toEqual(["ICU"]);
    // No stored unit of that name: she has no home unit.
    expect(ctx.staffMap.get("pool")?.homeUnit).toBeNull();
    // A nurse of a real other unit keeps it and is not home staff.
    expect(ctx.staffMap.get("icu")?.homeUnit).toBe("ICU");

    const byStaff = Object.fromEntries(
      ctx.staffList.map((st) => [st.id, isHomeStaff(st, ctx)]),
    );
    expect(byStaff.typed).toBe(true);
    expect(byStaff.pool).toBe(true);
    expect(byStaff.icu).toBe(false);

    const rows = hoursAgainstContract(
      ctx,
      db.select().from(schema.assignment).all(),
    );
    const byId = Object.fromEntries(rows.map((r) => [r.staffId, r]));
    // A full-time nurse's target (three 12-hour shifts a week for six weeks)
    // and her 12 hours.
    expect(byId.typed).toMatchObject({
      contractHours: 216,
      scheduledHours: 12,
      difference: -204,
    });
    expect(byId.pool?.contractHours).toBe(216);
    expect(byId.icu).toBeUndefined();
  });

  it("a nurse with no home unit trained for ICU only is no part of Med-Surg's hours list; trained for both she is", async () => {
    const { db, schema } = await seed();
    const person = (
      id: string,
      over: Partial<typeof schema.staff.$inferInsert>,
    ) =>
      db
        .insert(schema.staff)
        .values({
          id,
          firstName: id,
          lastName: "Test",
          role: "RN",
          employmentType: "float",
          fte: 1.0,
          hireDate: "2024-01-01",
          homeUnit: null,
          ...over,
        })
        .run();
    person("icuOnly", { crossTrainedUnits: ["ICU"] });
    person("both", { crossTrainedUnits: ["ICU", "Med-Surg"] });

    const { buildSchedulerContext } = await import("@/lib/engine/scheduler");
    const { buildTargets } = await import("@/lib/engine/scheduler/contract");
    const { hoursAgainstContract } =
      await import("@/lib/staffing/hours-against-contract");
    const ctx = buildSchedulerContext("sch1");
    const targets = buildTargets(ctx);
    expect(targets.get("icuOnly")).toBe(0);
    expect(targets.get("both")).toBe(216);

    const ids = hoursAgainstContract(
      ctx,
      db.select().from(schema.assignment).all(),
    ).map((r) => r.staffId);
    expect(ids).not.toContain("icuOnly");
    expect(ids).toContain("both");
  });
});
