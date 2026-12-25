/**
 * Labour cost on the dashboard (per unit card, per unit view, summed for "All
 * units") and in analytics (`costAnalysis`), both from `scheduleCost`. Scratch
 * database through DATABASE_PATH (pattern: dashboard-units.test.ts).
 */
import { weekendBarsLegend } from "@/lib/scenarios/weekend-bars";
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
import { addDays, format, startOfWeek } from "date-fns";

vi.setConfig({ testTimeout: 60_000 });

const ORIGINAL_ENV = { ...process.env };

let baseDir: string;
let templateDbPath: string;
let testSeq = 0;
let openHandles: import("better-sqlite3").Database[] = [];

beforeAll(() => {
  baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "dash-analytics-cost-"));
  templateDbPath = path.join(baseDir, "template.db");
  const push = spawnSync("npx", ["drizzle-kit", "push", "--force"], {
    cwd: process.cwd(),
    shell: true,
    encoding: "utf8",
    env: { ...process.env, DATABASE_PATH: templateDbPath },
  });
  if (push.status !== 0) {
    throw new Error(`drizzle-kit push failed: ${push.stdout}\n${push.stderr}`);
  }
}, 60_000);

beforeEach(() => {
  const scratch = path.join(baseDir, `scratch-${testSeq++}.db`);
  fs.copyFileSync(templateDbPath, scratch);
  process.env.DATABASE_PATH = scratch;
});

afterEach(() => {
  for (const h of openHandles) {
    try {
      h.close();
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

const ymd = (d: Date) => format(d, "yyyy-MM-dd");
/** This week's Monday, so that shifts on Monday..Thursday share one cost week. */
const MONDAY = startOfWeek(new Date(), { weekStartsOn: 1 });
const day = (n: number) => ymd(addDays(MONDAY, n));

interface World {
  db: typeof import("@/db").db;
  schema: typeof import("@/db/schema");
}

/**
 * Two units. Each has one RN (rate given per unit; null = no rate), a
 * 12-hour day shift definition, and optionally a published schedule that
 * covers today. `shifts` are day offsets from this Monday.
 */
async function seed(opts: {
  rates: { "Med-Surg": number | null; ICU: number | null };
  schedules: { "Med-Surg"?: number[]; ICU?: number[] };
}): Promise<World> {
  vi.resetModules();
  const dbMod = await import("@/db");
  const schema = await import("@/db/schema");
  openHandles.push(dbMod.sqlite);
  const { db } = dbMod;
  for (const name of ["Med-Surg", "ICU"] as const) {
    db.insert(schema.unit)
      .values({ name, minStaffDay: 1, minStaffNight: 1 })
      .run();
    db.insert(schema.censusBand)
      .values({
        id: `green-${name}`,
        name: "Green",
        unit: name,
        minPatients: 0,
        maxPatients: 10,
        requiredRNs: 1,
        requiredLPNs: 0,
        requiredCNAs: 0,
        color: "green",
      })
      .run();
    db.insert(schema.shiftDefinition)
      .values({
        id: `def-${name}`,
        name: "Day",
        shiftType: "day",
        startTime: "07:00",
        endTime: "19:00",
        durationHours: 12,
        unit: name,
        requiredStaffCount: 1,
      })
      .run();
    db.insert(schema.staff)
      .values({
        id: `rn-${name}`,
        firstName: name,
        lastName: "Nurse",
        role: "RN",
        employmentType: "full_time",
        hireDate: "2024-01-01",
        homeUnit: name,
        fte: 1,
        hourlyRate: opts.rates[name],
      })
      .run();
    const offsets = opts.schedules[name];
    if (!offsets) continue;
    const id = `sched-${name}`;
    db.insert(schema.schedule)
      .values({
        id,
        name: `${name} period`,
        startDate: day(-7),
        endDate: day(28),
        unit: name,
        status: "published",
      })
      .run();
    for (const off of offsets) {
      db.insert(schema.shift)
        .values({
          id: `shift-${name}-${off}`,
          scheduleId: id,
          shiftDefinitionId: `def-${name}`,
          date: day(off),
          censusBandId: `green-${name}`,
        })
        .run();
      db.insert(schema.assignment)
        .values({
          id: `a-${name}-${off}`,
          scheduleId: id,
          shiftId: `shift-${name}-${off}`,
          staffId: `rn-${name}`,
          status: "assigned",
        })
        .run();
    }
  }
  return { db, schema };
}

async function dashboard(query = "") {
  const route = await import("@/app/api/dashboard/route");
  const res = await route.GET(
    new Request(`http://localhost/api/dashboard${query}`),
  );
  return res.json();
}

async function analytics(query = "") {
  const route = await import("@/app/api/analytics/route");
  const res = await route.GET(
    new Request(`http://localhost/api/analytics${query}`),
  );
  return res.json();
}

describe("GET /api/dashboard labour cost", () => {
  it("all units: each card carries its cost, the top level is their sum", async () => {
    // Med-Surg 1 shift x 12 h x $40 = $480; ICU 2 shifts x 12 h x $50 = $1,200.
    await seed({
      rates: { "Med-Surg": 40, ICU: 50 },
      schedules: { "Med-Surg": [0], ICU: [0, 1] },
    });
    const body = await dashboard();
    const [ms, icu] = body.unitCards;
    expect(ms.laborCost).toEqual({
      total: 480,
      overtimePremium: 0,
      uncosted: { staffCount: 0, hours: 0 },
    });
    expect(icu.laborCost).toEqual({
      total: 1200,
      overtimePremium: 0,
      uncosted: { staffCount: 0, hours: 0 },
    });
    expect(body.laborCost).toEqual({
      total: 1680,
      overtimePremium: 0,
      uncosted: { staffCount: 0, hours: 0 },
    });
  });

  it("a unit with no current schedule has a null cost; the sum is of the others", async () => {
    await seed({
      rates: { "Med-Surg": 40, ICU: 50 },
      schedules: { "Med-Surg": [0] },
    });
    const body = await dashboard();
    expect(body.unitCards[0].laborCost.total).toBe(480);
    expect(body.unitCards[1].laborCost).toBeNull();
    expect(body.laborCost.total).toBe(480);
  });

  it("no unit has a schedule: null at the top level too", async () => {
    await seed({ rates: { "Med-Surg": 40, ICU: 50 }, schedules: {} });
    const body = await dashboard();
    expect(body.laborCost).toBeNull();
    expect(body.unitCards.every((c: any) => c.laborCost === null)).toBe(true);
  });

  it("a unit's own view carries that unit's cost at the top level", async () => {
    await seed({
      rates: { "Med-Surg": 40, ICU: 50 },
      schedules: { "Med-Surg": [0], ICU: [0, 1] },
    });
    expect((await dashboard("?unit=ICU")).laborCost.total).toBe(1200);
    expect((await dashboard("?unit=Med-Surg")).laborCost.total).toBe(480);
  });

  it("a one-unit hospital: the old shape with a top-level laborCost, no unit keys", async () => {
    const { db, schema } = await seed({
      rates: { "Med-Surg": 40, ICU: 50 },
      schedules: { "Med-Surg": [0] },
    });
    const { eq } = await import("drizzle-orm");
    db.update(schema.unit)
      .set({ isActive: false })
      .where(eq(schema.unit.name, "ICU"))
      .run();
    const body = await dashboard();
    expect(body.laborCost).toEqual({
      total: 480,
      overtimePremium: 0,
      uncosted: { staffCount: 0, hours: 0 },
    });
    expect(body).not.toHaveProperty("unitCards");
    expect(body).not.toHaveProperty("unitNames");
    expect(body).not.toHaveProperty("selectedUnit");
  });

  it("carries the overtime premium: 48 h in a week is 8 premium hours at half rate", async () => {
    // 4 x 12 h = 48 h; premium = 8 x 0.5 x $40 = $160; straight 48 x 40 = $1,920.
    await seed({
      rates: { "Med-Surg": 40, ICU: 50 },
      schedules: { "Med-Surg": [0, 1, 2, 3] },
    });
    const ms = (await dashboard("?unit=Med-Surg")).laborCost;
    expect(ms.total).toBe(2080);
    expect(ms.overtimePremium).toBe(160);
  });

  it("staff with no rate: total 0 and the hours counted, never a guess", async () => {
    await seed({
      rates: { "Med-Surg": null, ICU: 50 },
      schedules: { "Med-Surg": [0, 1], ICU: [0] },
    });
    const body = await dashboard();
    expect(body.unitCards[0].laborCost).toEqual({
      total: 0,
      overtimePremium: 0,
      uncosted: { staffCount: 1, hours: 24 },
    });
    expect(body.laborCost).toEqual({
      total: 600,
      overtimePremium: 0,
      uncosted: { staffCount: 1, hours: 24 },
    });
  });
});

describe("GET /api/analytics costAnalysis", () => {
  it("equals scheduleCost, and the weeks sum to the total", async () => {
    // Week 1: 4 x 12 h; week 2: 1 x 12 h.
    await seed({
      rates: { "Med-Surg": 40, ICU: 50 },
      schedules: { "Med-Surg": [0, 1, 2, 3, 7] },
    });
    const body = await analytics("?scheduleId=sched-Med-Surg");
    const { scheduleCost } = await import("@/lib/cost/schedule-cost");
    const expected = scheduleCost("sched-Med-Surg");
    const c = body.costAnalysis;
    expect(c.total).toBe(expected.total);
    expect(c.total).toBe(2560);
    expect(c.straightTime).toBe(expected.straightTime);
    expect(c.overtimePremium).toBe(160);
    expect(c.overtimeHours).toBe(8);
    expect(c.perDiem).toBe(0);
    expect(c.agency).toBe(0);
    expect(c.byRole.RN).toBe(2560);
    expect(c.byWeek).toHaveLength(2);
    expect(c.byWeek.map((w: any) => w.weekStart)).toEqual([day(0), day(7)]);
    const sum = c.byWeek.reduce((s: number, w: any) => s + w.total, 0);
    expect(Math.round(sum * 100) / 100).toBe(c.total);
    expect(c.uncosted).toEqual({ staffCount: 0, hours: 0 });
    // the old placeholder keys are gone
    expect(c).not.toHaveProperty("regular");
    expect(c).not.toHaveProperty("overtime");
  });

  it("no rates on the schedule: total 0 with uncosted hours above 0", async () => {
    await seed({
      rates: { "Med-Surg": null, ICU: 50 },
      schedules: { "Med-Surg": [0, 1] },
    });
    const c = (await analytics("?scheduleId=sched-Med-Surg")).costAnalysis;
    expect(c.total).toBe(0);
    expect(c.byWeek).toEqual([]);
    expect(c.uncosted.staffCount).toBe(1);
    expect(c.uncosted.hours).toBe(24);
  });

  it("no schedule at all: the same shape, with zeros and no weeks", async () => {
    await seed({ rates: { "Med-Surg": 40, ICU: 50 }, schedules: {} });
    const body = await analytics();
    expect(body.scheduleId).toBeNull();
    expect(body.costAnalysis).toEqual({
      total: 0,
      straightTime: 0,
      overtimePremium: 0,
      perDiem: 0,
      agency: 0,
      overtimeHours: 0,
      byRole: { RN: 0, LPN: 0, CNA: 0 },
      byWeek: [],
      uncosted: { staffCount: 0, hours: 0 },
    });
  });
});

describe("GET /api/analytics overtime agrees with itself and the leader summary (1.38.0)", () => {
  it("one 48-hour week in a five-week schedule is 8 h, not none", async () => {
    const { db, schema } = await seed({
      rates: { "Med-Surg": 40, ICU: 50 },
      schedules: { "Med-Surg": [0, 1, 2, 3, 7] },
    });
    const { eq } = await import("drizzle-orm");
    db.update(schema.assignment)
      .set({ isOvertime: true })
      .where(eq(schema.assignment.id, "a-Med-Surg-3"))
      .run();
    const body = await analytics("?scheduleId=sched-Med-Surg");
    expect(body.costAnalysis.overtimePremium).toBe(160);
    expect(body.overtimeByStaff).toEqual([
      expect.objectContaining({ label: "M. Nurse", value: 8 }),
    ]);
    expect(body.overtimeLine).toBe("Staff: 1 shift, 8 h");

    const { loadLeaderSummary } = await import("@/lib/leader/leader-summary");
    const med = loadLeaderSummary().units.find((u) => u.unit === "Med-Surg")!;
    expect(med.figures!.overtime).toEqual({ shifts: 1, hours: 8 });
  });

  it("counts the hours of a nurse without a pay rate too", async () => {
    await seed({
      rates: { "Med-Surg": null, ICU: 50 },
      schedules: { "Med-Surg": [0, 1, 2, 3] },
    });
    const body = await analytics("?scheduleId=sched-Med-Surg");
    expect(body.overtimeByStaff[0].value).toBe(8);
  });

  it("nobody over 40 hours: no bars and no line", async () => {
    await seed({
      rates: { "Med-Surg": 40, ICU: 50 },
      schedules: { "Med-Surg": [0, 1, 2] },
    });
    const body = await analytics("?scheduleId=sched-Med-Surg");
    expect(body.overtimeByStaff).toEqual([]);
    expect(body.overtimeLine).toBeNull();
    expect(body.staffWorkload).toHaveLength(1);
  });
});

describe("GET /api/analytics weekendDistribution (1.27.0)", () => {
  // The schedule runs from day(-7) to day(28): 36 days, so the unit's 3
  // weekends per 6 weeks scales to round(3 × 36/7 / 6) = 3. Offsets 5 and 6
  // are this week's Saturday and Sunday.
  const bar = async (offsets: number[]) => {
    await seed({
      rates: { "Med-Surg": 40, ICU: 50 },
      schedules: { "Med-Surg": offsets },
    });
    return (await analytics("?scheduleId=sched-Med-Surg"))
      .weekendDistribution as { value: number; color: string }[];
  };

  it("counts weekends, Saturday and Sunday as one: 4 weekend shifts are 2 weekends, under the limit", async () => {
    expect(await bar([5, 6, 12, 13])).toEqual([
      expect.objectContaining({ value: 2, color: "#3B82F6" }),
    ]);
  });

  it("at the scaled limit (3) amber, over it red", async () => {
    expect(await bar([5, 6, 12, 19, 20])).toEqual([
      expect.objectContaining({ value: 3, color: "#f59e0b" }),
    ]);
  });

  it("over the scaled limit red", async () => {
    expect(await bar([5, 12, 19, 26])).toEqual([
      expect.objectContaining({ value: 4, color: "#ef4444" }),
    ]);
  });

  it.each([[[5, 12, 19]], [[5, 12, 19, 26]]])(
    "gray for a per-diem nurse, whom the limit is not for: weekends at offsets %j (1.41.2)",
    async (offsets) => {
      await seed({
        rates: { "Med-Surg": 40, ICU: 50 },
        schedules: { "Med-Surg": offsets },
      });
      const { db } = await import("@/db");
      const { staff } = await import("@/db/schema");
      db.update(staff).set({ employmentType: "per_diem" }).run();
      const body = await analytics("?scheduleId=sched-Med-Surg");
      expect(body.weekendLimit).toBe(3);
      expect(body.weekendDistribution).toEqual([
        expect.objectContaining({ value: offsets.length, color: "#94a3b8" }),
      ]);
    },
  );

  it("the legend says what each colour means (1.41.2)", () => {
    expect(weekendBarsLegend(3)).toBe(
      "Regular nurses: red over the weekend limit (3), amber at it, blue under it. Gray: the limit is not for them. Per-diem nurses work the days they offered; agency and weekend-exempt nurses are gray too.",
    );
  });
});
