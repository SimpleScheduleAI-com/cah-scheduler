/**
 * Every server-side reader of "how many staff does this shift need" goes
 * through the shared calculation: schedule page, dashboard, analytics, the
 * Minimum Staff rule, the audit snapshot and the coverage score all agree.
 *
 * One day, one unit (Med-Surg, floors 3/3), one green band (2 RN + 1 LVN +
 * 1 CNA). The Day shift has 1 RN and 2 CNAs: 4 places, 3 people, short 1 RN
 * and 1 LVN, one CNA surplus.
 *
 * Same scratch-DB pattern as src/__tests__/staffing/build-context-need.test.ts.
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
  baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "readers-agree-test-"));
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

const DATE = "2026-03-02";

async function seed(opts: { withNonCounting?: boolean } = {}) {
  vi.resetModules();
  const dbMod = await import("@/db");
  const schema = await import("@/db/schema");
  openHandles.push(dbMod.sqlite);
  const { db } = dbMod;

  db.insert(schema.unit)
    .values({ name: "Med-Surg", minStaffDay: 3, minStaffNight: 3 })
    .run();
  db.insert(schema.censusBand)
    .values({
      id: "green-ms",
      name: "Green",
      unit: "Med-Surg",
      minPatients: 0,
      maxPatients: 10,
      requiredRNs: 2,
      requiredLPNs: 1,
      requiredCNAs: 1,
      color: "green",
    })
    .run();
  db.insert(schema.shiftDefinition)
    .values([
      {
        id: "ms-day",
        name: "Day",
        shiftType: "day",
        startTime: "07:00",
        endTime: "19:00",
        durationHours: 12,
        unit: "Med-Surg",
        requiredStaffCount: 9,
      },
      {
        id: "ms-extra",
        name: "Extra",
        shiftType: "night",
        startTime: "19:00",
        endTime: "07:00",
        durationHours: 12,
        unit: "Med-Surg",
        requiredStaffCount: 5,
        countsTowardStaffing: false,
      },
    ])
    .run();
  db.insert(schema.rule)
    .values({
      name: "Minimum Staff Per Shift",
      ruleType: "hard",
      category: "staffing",
      description: "Each shift must meet the minimum staff count",
      parameters: { evaluator: "min-staff" },
      weight: 1.0,
    })
    .run();
  db.insert(schema.schedule)
    .values({
      id: "sch1",
      name: "Test",
      startDate: DATE,
      endDate: DATE,
      unit: "Med-Surg",
      status: "draft",
    })
    .run();
  db.insert(schema.shift)
    .values({
      id: "s-day",
      scheduleId: "sch1",
      shiftDefinitionId: "ms-day",
      date: DATE,
      censusBandId: "green-ms",
    })
    .run();
  if (opts.withNonCounting) {
    db.insert(schema.shift)
      .values({
        id: "s-extra",
        scheduleId: "sch1",
        shiftDefinitionId: "ms-extra",
        date: DATE,
      })
      .run();
  }

  const people: { id: string; role: "RN" | "CNA" | "LPN" }[] = [
    { id: "rn1", role: "RN" },
    { id: "cna1", role: "CNA" },
    { id: "cna2", role: "CNA" },
    { id: "cna3", role: "CNA" },
  ];
  for (const p of people) {
    db.insert(schema.staff)
      .values({
        id: p.id,
        firstName: p.id,
        lastName: "Test",
        role: p.role,
        employmentType: "full_time",
        hireDate: "2024-01-01",
        homeUnit: "Med-Surg",
      })
      .run();
  }
  db.insert(schema.assignment)
    .values([
      {
        id: "a1",
        scheduleId: "sch1",
        shiftId: "s-day",
        staffId: "rn1",
        status: "assigned",
        isChargeNurse: true,
      },
      {
        id: "a2",
        scheduleId: "sch1",
        shiftId: "s-day",
        staffId: "cna1",
        status: "assigned",
      },
      {
        id: "a3",
        scheduleId: "sch1",
        shiftId: "s-day",
        staffId: "cna2",
        status: "assigned",
      },
      // a cancelled third CNA must not count as a person on the shift
      {
        id: "a4",
        scheduleId: "sch1",
        shiftId: "s-day",
        staffId: "cna3",
        status: "cancelled",
      },
    ])
    .run();
}

describe("every reader agrees on need and coverage", () => {
  it("schedule page payload carries need, coverage and the coverage line", async () => {
    await seed();
    const route = await import("@/app/api/schedules/[id]/route");
    const res = await route.GET(new Request("http://x/api/schedules/sch1"), {
      params: Promise.resolve({ id: "sch1" }),
    });
    const body = await res.json();
    const dayShift = body.shifts.find((s: { id: string }) => s.id === "s-day");

    expect(dayShift.need).toMatchObject({ rn: 2, lvn: 1, cna: 1, total: 4 });
    expect(dayShift.requiredStaffCount).toBe(4);
    expect(dayShift.coverage.shortTotal).toBe(2);
    expect(dayShift.coverageLine).toBe("RN 1/2 · LVN 0/1 · CNA 1/1");
    // 1 RN + 2 CNAs working: the second CNA has no place; the cancelled third
    // CNA is not counted
    expect(dayShift.coverage.surplus).toBe(1);
    // the grid still gets every assignment, the cancelled one included
    expect(dayShift.assignments).toHaveLength(4);
  });

  it("dashboard counts the shift as understaffed, not overstaffed", async () => {
    await seed();
    const route = await import("@/app/api/dashboard/route");
    const dashboard = await (await route.GET()).json();
    expect(dashboard.understaffedShifts).toBeGreaterThanOrEqual(1);
    expect(dashboard.overstaffedShifts).toBe(0);
    expect(dashboard.totalSlots).toBe(4);
    // (4 places - 2 short) / 4 places
    expect(dashboard.fillRate).toBe(50);
  });

  it("analytics counts the shift as unfilled", async () => {
    await seed();
    const route = await import("@/app/api/analytics/route");
    const analytics = await (
      await route.GET(new Request("http://x/api/analytics?scheduleId=sch1"))
    ).json();
    expect(analytics.complianceMetrics.unfilledShifts).toBeGreaterThanOrEqual(
      1,
    );
    expect(analytics.fillRateTrend[0].value).toBe(50);
  });

  it("analytics issue counts are the rule engine's, the same as the schedule page", async () => {
    await seed();
    const { evaluateSchedule } = await import("@/lib/engine/rule-engine");
    const evaluation = evaluateSchedule("sch1");
    const route = await import("@/app/api/analytics/route");
    const analytics = await (
      await route.GET(new Request("http://x/api/analytics?scheduleId=sch1"))
    ).json();
    // the shift is short 1 RN and 1 LVN: the Minimum Staff rule is broken
    expect(analytics.complianceMetrics.hardViolations).toBeGreaterThanOrEqual(
      1,
    );
    expect(analytics.complianceMetrics.hardViolations).toBe(
      evaluation.hardViolations.length,
    );
    expect(analytics.complianceMetrics.softViolations).toBe(
      evaluation.softViolations.length,
    );
  });

  it("dashboard and analytics leave out shifts that do not count toward staffing", async () => {
    await seed({ withNonCounting: true });
    const dashRoute = await import("@/app/api/dashboard/route");
    const dashboard = await (await dashRoute.GET()).json();
    expect(dashboard.understaffedShifts).toBe(1);
    expect(dashboard.totalSlots).toBe(4);

    const anaRoute = await import("@/app/api/analytics/route");
    const analytics = await (
      await anaRoute.GET(new Request("http://x/api/analytics?scheduleId=sch1"))
    ).json();
    expect(analytics.complianceMetrics.unfilledShifts).toBe(1);
  });

  it("the export grid carries the same coverage line", async () => {
    await seed();
    const route = await import("@/app/api/schedules/[id]/export/route");
    const res = await route.GET(
      new Request("http://x/api/schedules/sch1/export"),
      { params: Promise.resolve({ id: "sch1" }) },
    );
    const XLSX = await import("xlsx");
    const wb = XLSX.read(new Uint8Array(await res.arrayBuffer()), {
      type: "array",
    });
    const rows = XLSX.utils.sheet_to_json<string[]>(
      wb.Sheets["Schedule Grid"],
      { header: 1 },
    );
    expect(rows[1].join(" | ")).toContain("RN 1/2 · LVN 0/1 · CNA 1/1");
  });

  it("the export's columns are wide enough for their longest cell", async () => {
    await seed();
    const route = await import("@/app/api/schedules/[id]/export/route");
    const res = await route.GET(
      new Request("http://x/api/schedules/sch1/export"),
      { params: Promise.resolve({ id: "sch1" }) },
    );
    const XLSX = await import("xlsx");
    // cellStyles: the column widths are read back only with it.
    const wb = XLSX.read(new Uint8Array(await res.arrayBuffer()), {
      type: "array",
      cellStyles: true,
    });
    for (const name of wb.SheetNames) {
      const rows = XLSX.utils.sheet_to_json<string[]>(wb.Sheets[name], {
        header: 1,
        defval: "",
      });
      const cols = wb.Sheets[name]["!cols"] ?? [];
      rows[0].forEach((_, i) => {
        const longest = Math.max(...rows.map((r) => String(r[i] ?? "").length));
        expect(cols[i]?.wch, `${name} column ${i}`).toBeGreaterThanOrEqual(
          Math.min(longest, 120),
        );
        expect(cols[i]?.wch).toBeLessThanOrEqual(120);
      });
    }
  });

  it("the Minimum Staff rule reports the same shortfall", async () => {
    await seed();
    const { evaluateSchedule } = await import("@/lib/engine/rule-engine");
    const result = evaluateSchedule("sch1");
    expect(
      result.hardViolations.some(
        (v) =>
          v.ruleId === "min-staff" &&
          v.description.includes("short 1 RN, 1 LVN"),
      ),
    ).toBe(true);
  });

  it("the audit snapshot reports places, working people and what is short", async () => {
    await seed();
    const { getStaffingSnapshot } =
      await import("@/lib/audit/staffing-context");
    expect(getStaffingSnapshot("s-day")).toMatchObject({
      required: 4,
      assigned: 3,
      delta: -1,
      shortByRole: "1 RN, 1 LVN",
    });
  });

  it("the coverage score leaves out shifts that do not count toward staffing", async () => {
    await seed({ withNonCounting: true });
    const { scoreSchedule } = await import("@/lib/scoring/scorer");
    // the empty non-counting shift (5 places) adds nothing to staff fill, but
    // it still wants a charge nurse and has none: charge fill 1/2.
    // staff fill 2/4 * 0.7 + charge fill 1/2 * 0.3 = 0.5; coverage = 1 - 0.5
    expect(scoreSchedule("sch1").coverage).toBeCloseTo(0.5, 5);
  });

  it("the coverage score counts 2 of 4 places as filled", async () => {
    await seed();
    const { scoreSchedule } = await import("@/lib/scoring/scorer");
    // staff fill 2/4 * 0.7 + charge fill 1/1 * 0.3 = 0.65; coverage = 1 - 0.65
    expect(scoreSchedule("sch1").coverage).toBeCloseTo(0.35, 5);
  });
});
