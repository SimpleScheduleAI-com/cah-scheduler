/**
 * Every unit gets its two default shifts and a default grid (import, "Add
 * Unit", start-up), and a schedule is never created for a unit with no active
 * shifts. Scratch database through DATABASE_PATH, same pattern as
 * src/__tests__/import/census-bands-api.test.ts.
 * Also here: staff and unit routes that resolve and protect unit names, the
 * start-up tidy-up of staff unit names, and `register()` itself.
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
import * as XLSX from "xlsx";
import { eq } from "drizzle-orm";

vi.setConfig({ testTimeout: 30_000 });

const ORIGINAL_ENV = { ...process.env };

let baseDir: string;
let templateDbPath: string;
let scratchDbPath: string;
let testSeq = 0;
let openHandles: import("better-sqlite3").Database[] = [];

beforeAll(() => {
  baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "unit-setup-test-"));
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

async function load() {
  vi.resetModules();
  const dbMod = await import("@/db");
  openHandles.push(dbMod.sqlite);
  const setup = await import("@/lib/units/setup");
  return { ...dbMod, ...setup };
}

const shiftsOf = (
  m: Awaited<ReturnType<typeof load>>,
  unit: string,
  onlyActive = false,
) =>
  m.db
    .select()
    .from(m.schema.shiftDefinition)
    .all()
    .filter((s) => s.unit === unit && (!onlyActive || s.isActive));
const bandsOf = (m: Awaited<ReturnType<typeof load>>, unit: string) =>
  m.db
    .select()
    .from(m.schema.censusBand)
    .all()
    .filter((b) => b.unit === unit);

describe("ensureUnitDefaults", () => {
  it("creates the two default shifts and the default grid for a bare unit", async () => {
    const m = await load();
    const made = m.ensureUnitDefaults("ICU");
    expect(made).toEqual({ shiftsCreated: 2, bandsCreated: 4 });

    const shifts = shiftsOf(m, "ICU");
    expect(shifts.map((s) => s.name).sort()).toEqual([
      "Day Shift",
      "Night Shift",
    ]);
    const day = shifts.find((s) => s.name === "Day Shift")!;
    const night = shifts.find((s) => s.name === "Night Shift")!;
    expect([day.startTime, day.endTime]).toEqual(["07:00", "19:00"]);
    expect([night.startTime, night.endTime]).toEqual(["19:00", "07:00"]);
    expect(shifts.every((s) => s.durationHours === 12)).toBe(true);
    expect(shifts.every((s) => s.requiresChargeNurse)).toBe(true);
    expect(shifts.every((s) => s.countsTowardStaffing && s.isActive)).toBe(
      true,
    );

    const bands = bandsOf(m, "ICU");
    expect(bands.map((b) => b.color).sort()).toEqual([
      "blue",
      "green",
      "red",
      "yellow",
    ]);
    expect(bands.every((b) => b.requiredRNsNight === null)).toBe(true);
  });

  it("creates nothing the second time", async () => {
    const m = await load();
    m.ensureUnitDefaults("ICU");
    expect(m.ensureUnitDefaults("ICU")).toEqual({
      shiftsCreated: 0,
      bandsCreated: 0,
    });
    expect(shiftsOf(m, "ICU")).toHaveLength(2);
    expect(bandsOf(m, "ICU")).toHaveLength(4);
  });

  it("fills only what is missing and leaves other units alone", async () => {
    const m = await load();
    m.db
      .insert(m.schema.shiftDefinition)
      .values({
        name: "Early",
        shiftType: "day",
        startTime: "06:00",
        endTime: "14:00",
        durationHours: 8,
        unit: "ICU",
        requiredStaffCount: 2,
      })
      .run();
    m.ensureUnitDefaults("Med-Surg");
    const medSurgShifts = shiftsOf(m, "Med-Surg").map((s) => s.id);
    const medSurgBands = bandsOf(m, "Med-Surg").map((b) => b.id);

    const made = m.ensureUnitDefaults("ICU");
    expect(made).toEqual({ shiftsCreated: 0, bandsCreated: 4 });
    expect(shiftsOf(m, "ICU").map((s) => s.name)).toEqual(["Early"]);
    expect(shiftsOf(m, "Med-Surg").map((s) => s.id)).toEqual(medSurgShifts);
    expect(bandsOf(m, "Med-Surg").map((b) => b.id)).toEqual(medSurgBands);
  });

  it("gives a unit with only INACTIVE shift definitions no shifts (they are the manager's choice)", async () => {
    const m = await load();
    m.ensureUnitDefaults("ICU");
    m.db.update(m.schema.shiftDefinition).set({ isActive: false }).run();
    m.db.delete(m.schema.censusBand).run();

    const made = m.ensureUnitDefaults("ICU");
    expect(made.shiftsCreated).toBe(0);
    expect(shiftsOf(m, "ICU")).toHaveLength(2);
    expect(shiftsOf(m, "ICU", true)).toHaveLength(0);
  });

  it("works inside the caller's transaction and rolls back with it", async () => {
    const m = await load();
    expect(() =>
      m.db.transaction(() => {
        m.ensureUnitDefaults("ICU");
        throw new Error("boom");
      }),
    ).toThrow("boom");
    expect(shiftsOf(m, "ICU")).toHaveLength(0);
    expect(bandsOf(m, "ICU")).toHaveLength(0);
  });
});

describe("ensureAllUnitDefaults", () => {
  it("sets up every unit that lacks defaults, and is safe to call twice", async () => {
    const m = await load();
    m.db.insert(m.schema.unit).values({ name: "Med-Surg" }).run();
    m.db.insert(m.schema.unit).values({ name: "ICU" }).run();
    m.ensureUnitDefaults("Med-Surg");
    const before = shiftsOf(m, "Med-Surg").map((s) => s.id);

    expect(m.ensureAllUnitDefaults()).toEqual({
      units: 2,
      shiftsCreated: 2,
      bandsCreated: 4,
    });
    expect(shiftsOf(m, "ICU")).toHaveLength(2);
    expect(bandsOf(m, "ICU")).toHaveLength(4);
    expect(shiftsOf(m, "Med-Surg").map((s) => s.id)).toEqual(before);

    expect(m.ensureAllUnitDefaults()).toEqual({
      units: 2,
      shiftsCreated: 0,
      bandsCreated: 0,
    });
  });
});

function workbook(sheets: Record<string, unknown[][]>): File {
  const wb = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name);
  }
  const buf = XLSX.write(wb, { type: "array", bookType: "xlsx" });
  return new File([new Uint8Array(buf)], "data.xlsx");
}

async function importWorkbook(file: File) {
  const route = await import("@/app/api/import/route");
  const form = new FormData();
  form.append("file", file);
  return route.POST(
    new Request("http://localhost/api/import", { method: "POST", body: form }),
  );
}

describe("import", () => {
  it("sets up every unit; a unit with band rows keeps exactly those", async () => {
    const m = await load();
    const res = await importWorkbook(
      workbook({
        Units: [
          ["Name", "Min Staff Day", "Min Staff Night"],
          ["Med-Surg", 3, 2],
          ["ICU", 3, 2],
        ],
        Staff: [
          ["First Name", "Last Name", "Role", "Employment Type", "Home Unit"],
          ["Ana", "Reyes", "RN", "full_time", " icu "],
          ["Bo", "Chen", "RN", "full_time", "Surgery"],
        ],
        "Census Bands": [
          ["Name", "Unit", "Min Patients", "Max Patients"],
          ["Only band", "ICU", 1, 6],
        ],
      }),
    );
    const body = await res.json();
    expect(res.status).toBe(200);

    for (const unit of ["Med-Surg", "ICU"]) {
      expect(
        shiftsOf(m, unit)
          .map((s) => s.name)
          .sort(),
      ).toEqual(["Day Shift", "Night Shift"]);
    }
    // Med-Surg had no band rows: default grid. ICU had one: exactly that one.
    expect(bandsOf(m, "Med-Surg")).toHaveLength(4);
    expect(bandsOf(m, "ICU").map((b) => b.name)).toEqual(["Only band"]);

    // " icu " is stored as the unit's own name with no warning; "Surgery" is
    // stored as typed with a warning naming the row.
    const staff = m.db.select().from(m.schema.staff).all();
    expect(staff.find((s) => s.firstName === "Ana")?.homeUnit).toBe("ICU");
    expect(staff.find((s) => s.firstName === "Bo")?.homeUnit).toBe("Surgery");
    const messages = (body.warnings as { message: string }[]).map(
      (w) => w.message,
    );
    expect(messages).toContain(
      'Staff row 3 (Bo Chen): unit "Surgery" is not on the Units sheet',
    );
    expect(messages.some((t) => t.includes("Ana Reyes"))).toBe(false);
  });

  it("writes the Unit Qualification rule row with the other defaults (23 rows, 14 hard + 9 soft)", async () => {
    const m = await load();
    const res = await importWorkbook(
      workbook({
        Units: [
          ["Name", "Min Staff Day", "Min Staff Night"],
          ["Med-Surg", 3, 2],
        ],
        Staff: [
          ["First Name", "Last Name", "Role", "Employment Type", "Home Unit"],
          ["Ana", "Reyes", "RN", "full_time", "Med-Surg"],
        ],
      }),
    );
    expect(res.status).toBe(200);
    const rules = m.db.select().from(m.schema.rule).all();
    expect(rules).toHaveLength(23);
    expect(rules.filter((r) => r.ruleType === "hard")).toHaveLength(14);
    expect(rules.filter((r) => r.ruleType === "soft")).toHaveLength(9);
    const row = rules.filter(
      (r) =>
        (r.parameters as { evaluator?: string }).evaluator ===
        "unit-qualification",
    );
    expect(row).toHaveLength(1);
    expect(row[0]).toMatchObject({
      name: "Unit Qualification",
      ruleType: "hard",
      category: "staffing",
      isActive: true,
    });
  });
});

async function schedulesRoute() {
  return import("@/app/api/schedules/route");
}
const post = (url: string, body: unknown) =>
  new Request(`http://localhost${url}`, {
    method: "POST",
    body: JSON.stringify(body),
  });
const PERIOD = {
  name: "Test period",
  startDate: "2026-12-07",
  endDate: "2026-12-13",
};

describe("units and schedules routes", () => {
  it("a unit added by hand can be scheduled straight away", async () => {
    const m = await load();
    const units = await import("@/app/api/units/route");
    const created = await units.POST(post("/api/units", { name: "Surgery" }));
    expect(created.status).toBe(201);
    expect(shiftsOf(m, "Surgery")).toHaveLength(2);
    expect(bandsOf(m, "Surgery")).toHaveLength(4);

    const s = await schedulesRoute();
    const res = await s.POST(
      post("/api/schedules", { ...PERIOD, unit: "surgery" }),
    );
    expect(res.status).toBe(201);
    const schedule = await res.json();
    expect(schedule.unit).toBe("Surgery");
    const shifts = m.db
      .select()
      .from(m.schema.shift)
      .all()
      .filter((x) => x.scheduleId === schedule.id);
    expect(shifts).toHaveLength(7 * 2);
  });

  it("refuses a schedule for a unit with no active shifts and creates nothing", async () => {
    const m = await load();
    m.db.insert(m.schema.unit).values({ name: "ICU" }).run();
    m.ensureUnitDefaults("ICU");
    m.db.update(m.schema.shiftDefinition).set({ isActive: false }).run();

    const s = await schedulesRoute();
    const res = await s.POST(
      post("/api/schedules", { ...PERIOD, unit: "ICU" }),
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error:
        "This unit has no shifts set up yet. Add its shifts under Units, then create the schedule.",
    });
    expect(m.db.select().from(m.schema.schedule).all()).toHaveLength(0);
    expect(m.db.select().from(m.schema.shift).all()).toHaveLength(0);
  });

  it("a schedule for a unit that matches no unit is a 400 naming it, and creates nothing", async () => {
    const m = await load();
    m.db.insert(m.schema.unit).values({ name: "ICU" }).run();
    m.ensureUnitDefaults("ICU");
    const s = await schedulesRoute();
    const res = await s.POST(
      post("/api/schedules", { ...PERIOD, unit: "Surgery" }),
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'No unit named "Surgery".' });
    expect(m.db.select().from(m.schema.schedule).all()).toHaveLength(0);
  });

  it("refuses an end date on or before the start date and creates nothing", async () => {
    const m = await load();
    m.db.insert(m.schema.unit).values({ name: "ICU" }).run();
    m.ensureUnitDefaults("ICU");
    const s = await schedulesRoute();
    const message = { error: "The end date must be after the start date." };

    for (const endDate of ["2026-12-07", "2026-12-01"]) {
      const same = await s.POST(
        post("/api/schedules", {
          ...PERIOD,
          unit: "ICU",
          startDate: "2026-12-07",
          endDate,
        }),
      );
      expect(same.status).toBe(400);
      expect(await same.json()).toEqual(message);
    }
    const all = await s.POST(
      post("/api/schedules", {
        ...PERIOD,
        allUnits: true,
        startDate: "2026-12-07",
        endDate: "2026-12-06",
      }),
    );
    expect(all.status).toBe(400);
    expect(await all.json()).toEqual(message);
    expect(m.db.select().from(m.schema.schedule).all()).toHaveLength(0);
  });

  it("a request with no unit uses the only unit, or is refused when there are several", async () => {
    const m = await load();
    m.db.insert(m.schema.unit).values({ name: "Med-Surg" }).run();
    m.ensureUnitDefaults("Med-Surg");
    const s = await schedulesRoute();

    const one = await s.POST(post("/api/schedules", PERIOD));
    expect(one.status).toBe(201);
    expect((await one.json()).unit).toBe("Med-Surg");

    m.db.insert(m.schema.unit).values({ name: "ICU" }).run();
    const many = await s.POST(post("/api/schedules", PERIOD));
    expect(many.status).toBe(400);
    expect(await many.json()).toEqual({
      error: "Choose a unit for this schedule.",
    });
    expect(m.db.select().from(m.schema.schedule).all()).toHaveLength(1);
  });
});

describe("creating schedules for all units at once", () => {
  async function twoSetUpUnits() {
    const m = await load();
    m.db.insert(m.schema.unit).values({ name: "Med-Surg" }).run();
    m.db.insert(m.schema.unit).values({ name: "ICU" }).run();
    m.ensureAllUnitDefaults();
    return m;
  }
  const schedulesIn = (m: Awaited<ReturnType<typeof load>>) =>
    m.db.select().from(m.schema.schedule).all();
  const shiftsIn = (m: Awaited<ReturnType<typeof load>>, scheduleId: string) =>
    m.db
      .select()
      .from(m.schema.shift)
      .all()
      .filter((x) => x.scheduleId === scheduleId);

  it("two units give two schedules with the same dates and each unit's own shifts", async () => {
    const m = await twoSetUpUnits();
    const s = await schedulesRoute();
    const res = await s.POST(
      post("/api/schedules", { ...PERIOD, allUnits: true }),
    );
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.schedules).toHaveLength(2);
    expect(body.skipped).toEqual([]);
    expect(body.warnings).toEqual([]);

    const rows = schedulesIn(m).sort((a, b) => a.unit.localeCompare(b.unit));
    expect(rows.map((r) => r.unit)).toEqual(["ICU", "Med-Surg"]);
    expect(rows.map((r) => r.name)).toEqual([
      "ICU Test period",
      "Med-Surg Test period",
    ]);
    for (const r of rows) {
      expect(r.startDate).toBe(PERIOD.startDate);
      expect(r.endDate).toBe(PERIOD.endDate);
      expect(r.status).toBe("draft");
      const shifts = shiftsIn(m, r.id);
      expect(shifts).toHaveLength(7 * 2);
      const own = new Set(shiftsOf(m, r.unit, true).map((d) => d.id));
      expect(shifts.every((x) => own.has(x.shiftDefinitionId))).toBe(true);
    }
    expect(body.schedules.map((x: { id: string }) => x.id).sort()).toEqual(
      rows.map((r) => r.id).sort(),
    );
  });

  it("does not repeat a unit's name that the request's name already contains", async () => {
    const m = await twoSetUpUnits();
    const s = await schedulesRoute();
    const res = await s.POST(
      post("/api/schedules", {
        ...PERIOD,
        name: "icu winter",
        allUnits: true,
      }),
    );
    expect(res.status).toBe(201);
    const names = schedulesIn(m)
      .map((r) => r.name)
      .sort();
    expect(names).toEqual(["Med-Surg icu winter", "icu winter"]);
  });

  it("a unit with no active shift stops everything: 400 naming the units, nothing created", async () => {
    const m = await twoSetUpUnits();
    m.db.insert(m.schema.unit).values({ name: "ER" }).run();
    m.ensureUnitDefaults("ER");
    for (const unit of ["ICU", "ER"]) {
      m.db
        .update(m.schema.shiftDefinition)
        .set({ isActive: false })
        .where(eq(m.schema.shiftDefinition.unit, unit))
        .run();
    }

    const s = await schedulesRoute();
    const res = await s.POST(
      post("/api/schedules", { ...PERIOD, allUnits: true }),
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error:
        "These units have no shifts set up yet: ER, ICU. Add their shifts under Units, then try again.",
    });
    expect(schedulesIn(m)).toHaveLength(0);
    expect(m.db.select().from(m.schema.shift).all()).toHaveLength(0);
  });

  it("a hospital with one unit and allUnits creates its one schedule", async () => {
    const m = await load();
    m.db.insert(m.schema.unit).values({ name: "Med-Surg" }).run();
    m.ensureUnitDefaults("Med-Surg");
    const s = await schedulesRoute();
    const res = await s.POST(
      post("/api/schedules", { ...PERIOD, allUnits: true }),
    );
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.schedules).toHaveLength(1);
    expect(schedulesIn(m)).toHaveLength(1);
    expect(schedulesIn(m)[0].unit).toBe("Med-Surg");
  });

  it("skips a unit that already has a non-archived schedule with exactly these dates, and names it", async () => {
    const m = await twoSetUpUnits();
    const s = await schedulesRoute();
    const first = await s.POST(
      post("/api/schedules", { ...PERIOD, name: "Hand made", unit: "ICU" }),
    );
    const existing = await first.json();

    const res = await s.POST(
      post("/api/schedules", { ...PERIOD, allUnits: true }),
    );
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.schedules).toHaveLength(1);
    expect(body.schedules[0].unit).toBe("Med-Surg");
    expect(body.skipped).toEqual([
      {
        unit: "ICU",
        existingScheduleId: existing.id,
        existingName: "Hand made",
      },
    ]);
    expect(schedulesIn(m).filter((r) => r.unit === "ICU")).toHaveLength(1);
  });

  it("an archived schedule, or one with different dates, does not count as a duplicate", async () => {
    const m = await twoSetUpUnits();
    m.db
      .insert(m.schema.schedule)
      .values({
        name: "PRN Import Template",
        startDate: PERIOD.startDate,
        endDate: PERIOD.endDate,
        unit: "ICU",
        status: "archived",
      })
      .run();
    m.db
      .insert(m.schema.schedule)
      .values({
        name: "Longer draft",
        startDate: PERIOD.startDate,
        endDate: "2026-12-20",
        unit: "Med-Surg",
        status: "draft",
      })
      .run();
    const s = await schedulesRoute();
    const res = await s.POST(
      post("/api/schedules", { ...PERIOD, allUnits: true }),
    );
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.schedules).toHaveLength(2);
    expect(body.skipped).toEqual([]);
    // Med-Surg's longer draft overlaps: one warning, for that unit only.
    expect(body.warnings).toHaveLength(1);
    expect(body.warnings[0]).toContain("Another schedule for Med-Surg");
  });

  it("when every unit already has a schedule for these dates: 409 and nothing created", async () => {
    const m = await twoSetUpUnits();
    const s = await schedulesRoute();
    await s.POST(post("/api/schedules", { ...PERIOD, unit: "ICU" }));
    await s.POST(post("/api/schedules", { ...PERIOD, unit: "Med-Surg" }));
    const before = schedulesIn(m).length;
    const shiftsBefore = m.db.select().from(m.schema.shift).all().length;

    const res = await s.POST(
      post("/api/schedules", { ...PERIOD, allUnits: true }),
    );
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: "Every unit already has a schedule for these dates.",
    });
    expect(schedulesIn(m)).toHaveLength(before);
    expect(m.db.select().from(m.schema.shift).all()).toHaveLength(shiftsBefore);
  });

  it("a unit skipped for already having a schedule is not checked for shifts", async () => {
    const m = await twoSetUpUnits();
    const s = await schedulesRoute();
    await s.POST(post("/api/schedules", { ...PERIOD, unit: "ICU" }));
    m.db
      .update(m.schema.shiftDefinition)
      .set({ isActive: false })
      .where(eq(m.schema.shiftDefinition.unit, "ICU"))
      .run();

    const res = await s.POST(
      post("/api/schedules", { ...PERIOD, allUnits: true }),
    );
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.schedules.map((x: { unit: string }) => x.unit)).toEqual([
      "Med-Surg",
    ]);
    expect(body.skipped.map((x: { unit: string }) => x.unit)).toEqual(["ICU"]);
  });

  it("a hospital with no units and allUnits is a 400 saying so", async () => {
    const m = await load();
    const s = await schedulesRoute();
    const res = await s.POST(
      post("/api/schedules", { ...PERIOD, allUnits: true }),
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: "There are no units yet. Add one under Units.",
    });
    expect(schedulesIn(m)).toHaveLength(0);
  });

  it("a missing or blank name is a 400 on both paths and creates nothing", async () => {
    const m = await twoSetUpUnits();
    const s = await schedulesRoute();
    const { name: _name, ...noName } = PERIOD;
    void _name;
    for (const body of [
      { ...noName, allUnits: true },
      { ...PERIOD, name: "   ", allUnits: true },
      { ...noName, unit: "ICU" },
      { ...PERIOD, name: "", unit: "ICU" },
    ]) {
      const res = await s.POST(post("/api/schedules", body));
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "Give the schedule a name." });
    }
    expect(schedulesIn(m)).toHaveLength(0);
  });

  it("a unit name inside another word does not count as mentioned; the schedule still gets its prefix", async () => {
    const m = await load();
    m.db.insert(m.schema.unit).values({ name: "ER" }).run();
    m.db.insert(m.schema.unit).values({ name: "ICU" }).run();
    m.ensureAllUnitDefaults();
    const s = await schedulesRoute();
    const res = await s.POST(
      post("/api/schedules", {
        ...PERIOD,
        name: "Summer 2026",
        allUnits: true,
      }),
    );
    expect(res.status).toBe(201);
    expect(
      schedulesIn(m)
        .map((r) => r.name)
        .sort(),
    ).toEqual(["ER Summer 2026", "ICU Summer 2026"]);
  });

  it("a single-unit create for the same unit and exact dates is still allowed, with the overlap warning", async () => {
    const m = await twoSetUpUnits();
    const s = await schedulesRoute();
    await s.POST(post("/api/schedules", { ...PERIOD, unit: "ICU" }));
    const again = await s.POST(
      post("/api/schedules", { ...PERIOD, unit: "ICU" }),
    );
    expect(again.status).toBe(201);
    const body = await again.json();
    expect(body.unit).toBe("ICU");
    expect(typeof body.warning).toBe("string");
    expect(schedulesIn(m).filter((r) => r.unit === "ICU")).toHaveLength(2);
  });
});

describe("nameMentionsUnit", () => {
  it("matches whole words only, ignoring case", async () => {
    await load();
    const { nameMentionsUnit } =
      await import("@/lib/schedules/create-for-unit");
    expect(nameMentionsUnit("Summer 2026", "ER")).toBe(false);
    expect(nameMentionsUnit("ER Summer", "ER")).toBe(true);
    expect(nameMentionsUnit("Winter - er", "ER")).toBe(true);
    expect(nameMentionsUnit("Med-Surg Nov", "Med-Surg")).toBe(true);
    expect(nameMentionsUnit("Medsurg Nov", "Med-Surg")).toBe(false);
    expect(nameMentionsUnit("L&D Dec", "L&D")).toBe(true);
  });
});

const STAFF = {
  firstName: "Ana",
  lastName: "Reyes",
  role: "RN",
  employmentType: "full_time",
  hireDate: "2024-01-15",
  icuCompetencyLevel: 3,
};
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

async function twoUnits() {
  const m = await load();
  m.db.insert(m.schema.unit).values({ name: "Med-Surg" }).run();
  m.db.insert(m.schema.unit).values({ name: "ICU" }).run();
  return m;
}

describe("staff routes resolve unit names", () => {
  it("POST stores a matching name as the unit's own, for home and cross-trained units", async () => {
    const m = await twoUnits();
    const staff = await import("@/app/api/staff/route");
    const res = await staff.POST(
      post("/api/staff", {
        ...STAFF,
        homeUnit: " icu ",
        crossTrainedUnits: ["med-surg"],
      }),
    );
    expect(res.status).toBe(201);
    const row = await res.json();
    expect(row.homeUnit).toBe("ICU");
    expect(row.crossTrainedUnits).toEqual(["Med-Surg"]);
    expect(m.db.select().from(m.schema.staff).all()[0].homeUnit).toBe("ICU");
  });

  it("POST refuses an unknown unit with the exact text and stores nothing", async () => {
    const m = await twoUnits();
    const staff = await import("@/app/api/staff/route");
    const home = await staff.POST(
      post("/api/staff", { ...STAFF, homeUnit: "Surgery" }),
    );
    expect(home.status).toBe(400);
    expect(await home.json()).toEqual({
      error: 'No unit named "Surgery". Add it under Units first.',
    });
    const cross = await staff.POST(
      post("/api/staff", {
        ...STAFF,
        homeUnit: "ICU",
        crossTrainedUnits: ["PACU"],
      }),
    );
    expect(cross.status).toBe(400);
    expect((await cross.json()).error).toBe(
      'No unit named "PACU". Add it under Units first.',
    );
    expect(m.db.select().from(m.schema.staff).all()).toHaveLength(0);
  });

  it("POST allows no home unit (float pool, trained for a unit) and stores null", async () => {
    const m = await twoUnits();
    const staff = await import("@/app/api/staff/route");
    for (const homeUnit of [undefined, null, ""]) {
      const res = await staff.POST(
        post("/api/staff", {
          ...STAFF,
          homeUnit,
          crossTrainedUnits: ["ICU"],
        }),
      );
      expect(res.status).toBe(201);
      expect((await res.json()).homeUnit).toBeNull();
    }
    expect(m.db.select().from(m.schema.staff).all()).toHaveLength(3);
  });

  it("PUT resolves the same way, refuses an unknown unit, leaves unsent fields alone, and clears with an empty home unit", async () => {
    const m = await twoUnits();
    const staff = await import("@/app/api/staff/route");
    const one = await import("@/app/api/staff/[id]/route");
    const created = await (
      await staff.POST(
        post("/api/staff", {
          ...STAFF,
          homeUnit: "ICU",
          crossTrainedUnits: ["Med-Surg"],
        }),
      )
    ).json();
    const put = (body: unknown) =>
      one.PUT(
        new Request("http://localhost/api/staff/x", {
          method: "PUT",
          body: JSON.stringify(body),
        }),
        ctx(created.id),
      );

    const moved = await put({
      homeUnit: "MED-SURG",
      crossTrainedUnits: [" icu"],
    });
    expect(moved.status).toBe(200);
    expect(await moved.json()).toMatchObject({
      homeUnit: "Med-Surg",
      crossTrainedUnits: ["ICU"],
    });

    const bad = await put({ homeUnit: "Surgery" });
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toBe(
      'No unit named "Surgery". Add it under Units first.',
    );

    const renamed = await put({ firstName: "Anna" });
    expect(await renamed.json()).toMatchObject({
      firstName: "Anna",
      homeUnit: "Med-Surg",
      crossTrainedUnits: ["ICU"],
    });

    const cleared = await put({ homeUnit: "" });
    expect((await cleared.json()).homeUnit).toBeNull();
    expect(m.db.select().from(m.schema.staff).all()[0].homeUnit).toBeNull();
  });
});

describe("normaliseStaffUnits", () => {
  const person = (first: string, homeUnit: string | null, cross: string[]) => ({
    firstName: first,
    lastName: "Test",
    role: "RN" as const,
    employmentType: "full_time" as const,
    hireDate: "2024-01-15",
    homeUnit,
    crossTrainedUnits: cross,
  });

  it("rewrites names that match a unit ignoring case and spaces, leaves the rest, and a second run changes nothing", async () => {
    const m = await twoUnits();
    m.db
      .insert(m.schema.staff)
      .values([
        person("A", " icu ", ["med-surg", "Surgery"]),
        person("B", "med-surg", []),
        person("C", "Surgery", ["ICU"]),
        person("D", null, []),
        person("E", "ICU", ["Med-Surg", "med-surg "]),
      ])
      .run();

    expect(m.normaliseStaffUnits()).toBe(3);
    const byName = Object.fromEntries(
      m.db
        .select()
        .from(m.schema.staff)
        .all()
        .map((s) => [s.firstName, s]),
    );
    expect(byName.A.homeUnit).toBe("ICU");
    expect(byName.A.crossTrainedUnits).toEqual(["Med-Surg", "Surgery"]);
    expect(byName.B.homeUnit).toBe("Med-Surg");
    expect(byName.C.homeUnit).toBe("Surgery");
    expect(byName.C.crossTrainedUnits).toEqual(["ICU"]);
    expect(byName.D.homeUnit).toBeNull();
    expect(byName.E.crossTrainedUnits).toEqual(["Med-Surg"]);

    expect(m.normaliseStaffUnits()).toBe(0);
  });
});

describe("start-up (register)", () => {
  async function loadWithBareUnit() {
    const m = await load();
    m.db.insert(m.schema.unit).values({ name: "ICU" }).run();
    m.db
      .insert(m.schema.staff)
      .values({
        firstName: "A",
        lastName: "Test",
        role: "RN",
        employmentType: "full_time",
        hireDate: "2024-01-15",
        homeUnit: " icu ",
      })
      .run();
    const { register } = await import("@/instrumentation");
    return { m, register };
  }

  it("with NEXT_RUNTIME=nodejs gives a unit with no shifts its two shifts and its grid, tidies staff, and logs one line", async () => {
    const { m, register } = await loadWithBareUnit();
    process.env.NEXT_RUNTIME = "nodejs";
    delete process.env.NEXT_PHASE;
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      await register();
      expect(shiftsOf(m, "ICU")).toHaveLength(2);
      expect(bandsOf(m, "ICU")).toHaveLength(4);
      expect(m.db.select().from(m.schema.staff).all()[0].homeUnit).toBe("ICU");
      expect(log).toHaveBeenCalledWith(
        "[startup] units checked: 1 units, 2 shifts and 4 census bands created, 1 staff unit names tidied, 1 rule rows added, 0 unfinished generation jobs closed",
      );
    } finally {
      log.mockRestore();
    }
  });

  it("logs a line on every start, also when nothing needed doing", async () => {
    const { register } = await loadWithBareUnit();
    process.env.NEXT_RUNTIME = "nodejs";
    delete process.env.NEXT_PHASE;
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      await register();
      log.mockClear();
      await register();
      expect(log).toHaveBeenCalledWith(
        "[startup] units checked: 1 units, 0 shifts and 0 census bands created, 0 staff unit names tidied, 0 rule rows added, 0 unfinished generation jobs closed",
      );
    } finally {
      log.mockRestore();
    }
  });

  it("closes every pending and running generation job at start-up, leaves completed and failed ones alone, and counts them in the line", async () => {
    const { m, register } = await loadWithBareUnit();
    const sched = m.db
      .insert(m.schema.schedule)
      .values({
        name: "Draft",
        startDate: "2026-12-01",
        endDate: "2026-12-14",
        unit: "ICU",
      })
      .returning()
      .get();
    const job = (status: "pending" | "running" | "completed" | "failed") =>
      m.db
        .insert(m.schema.generationJob)
        .values({
          scheduleId: sched.id,
          status,
          progress: status === "completed" ? 100 : 40,
          currentPhase: status === "failed" ? "Original failure" : "Working",
          error: status === "failed" ? "Original failure" : null,
        })
        .returning()
        .get().id;
    const ids = {
      pending: job("pending"),
      running: job("running"),
      completed: job("completed"),
      failed: job("failed"),
    };
    process.env.NEXT_RUNTIME = "nodejs";
    delete process.env.NEXT_PHASE;
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      await register();
      const row = (id: string) =>
        m.db
          .select()
          .from(m.schema.generationJob)
          .where(eq(m.schema.generationJob.id, id))
          .get()!;
      const RESTART =
        "Not finished: the server restarted during generation. Generate again.";
      for (const id of [ids.pending, ids.running]) {
        expect(row(id).status).toBe("failed");
        expect(row(id).error).toBe(RESTART);
        expect(row(id).currentPhase).toBe(RESTART);
        expect(row(id).completedAt).not.toBeNull();
      }
      expect(row(ids.completed).status).toBe("completed");
      expect(row(ids.completed).error).toBeNull();
      expect(row(ids.failed).status).toBe("failed");
      expect(row(ids.failed).error).toBe("Original failure");
      expect(log).toHaveBeenCalledWith(
        expect.stringContaining("2 unfinished generation jobs closed"),
      );
    } finally {
      log.mockRestore();
    }
  });

  it("with NEXT_RUNTIME=edge, or during the build, does nothing", async () => {
    const { m, register } = await loadWithBareUnit();
    process.env.NEXT_RUNTIME = "edge";
    await register();
    expect(shiftsOf(m, "ICU")).toHaveLength(0);

    process.env.NEXT_RUNTIME = "nodejs";
    process.env.NEXT_PHASE = "phase-production-build";
    await register();
    expect(shiftsOf(m, "ICU")).toHaveLength(0);
    expect(m.db.select().from(m.schema.staff).all()[0].homeUnit).toBe(" icu ");
  });
});

describe("units routes", () => {
  async function unitsRoutes() {
    const list = await import("@/app/api/units/route");
    const one = await import("@/app/api/units/[id]/route");
    return { list, one };
  }
  const put = (body: unknown) =>
    new Request("http://localhost/api/units/x", {
      method: "PUT",
      body: JSON.stringify(body),
    });
  const del = () =>
    new Request("http://localhost/api/units/x", { method: "DELETE" });

  it("POST trims the name and refuses one that matches an existing unit ignoring case and spaces", async () => {
    const m = await load();
    const { list } = await unitsRoutes();
    const first = await list.POST(post("/api/units", { name: "  ICU " }));
    expect(first.status).toBe(201);
    expect((await first.json()).name).toBe("ICU");

    for (const typed of ["icu", " Icu  ", "ICU"]) {
      const dup = await list.POST(post("/api/units", { name: typed }));
      expect(dup.status).toBe(409);
      expect(await dup.json()).toEqual({
        error: `A unit named "${typed.trim()}" already exists.`,
      });
    }
    expect(m.db.select().from(m.schema.unit).all()).toHaveLength(1);
    expect(shiftsOf(m, "ICU")).toHaveLength(2);
  });

  it("POST with a blank name is a 400", async () => {
    await load();
    const { list } = await unitsRoutes();
    const res = await list.POST(post("/api/units", { name: "   " }));
    expect(res.status).toBe(400);
  });

  it("PUT refuses a new name that matches another unit, but allows keeping or recasing its own", async () => {
    const m = await load();
    const { list, one } = await unitsRoutes();
    await list.POST(post("/api/units", { name: "ICU" }));
    const medSurg = await (
      await list.POST(post("/api/units", { name: "Med-Surg" }))
    ).json();

    const clash = await one.PUT(put({ name: " icu" }), ctx(medSurg.id));
    expect(clash.status).toBe(409);
    expect((await clash.json()).error).toBe(
      'A unit named "icu" already exists.',
    );

    const same = await one.PUT(
      put({ name: "Med-Surg", description: "Beds" }),
      ctx(medSurg.id),
    );
    expect(same.status).toBe(200);
    expect(
      m.db
        .select()
        .from(m.schema.unit)
        .all()
        .find((u) => u.id === medSurg.id)?.description,
    ).toBe("Beds");
  });

  it("DELETE is refused while staff have the unit as home unit, or a schedule that is not archived uses it", async () => {
    const m = await load();
    const { list, one } = await unitsRoutes();
    const icu = await (
      await list.POST(post("/api/units", { name: "ICU" }))
    ).json();
    m.db
      .insert(m.schema.staff)
      .values([
        {
          firstName: "A",
          lastName: "T",
          role: "RN",
          employmentType: "full_time",
          hireDate: "2024-01-15",
          homeUnit: "ICU",
        },
        {
          firstName: "B",
          lastName: "T",
          role: "RN",
          employmentType: "full_time",
          hireDate: "2024-01-15",
          homeUnit: "ICU",
          isActive: false,
        },
      ])
      .run();
    const s = await schedulesRoute();
    await s.POST(post("/api/schedules", { ...PERIOD, unit: "ICU" }));

    const res = await one.DELETE(del(), ctx(icu.id));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error:
        "This unit still has 2 staff and 1 schedule(s). Move or remove them first.",
    });
    expect(m.db.select().from(m.schema.unit).all()).toHaveLength(1);
    expect(shiftsOf(m, "ICU")).toHaveLength(2);
    expect(bandsOf(m, "ICU")).toHaveLength(4);
  });

  it("DELETE of a unit nobody uses removes its shifts and census bands with it, and nobody else's", async () => {
    const m = await load();
    const { list, one } = await unitsRoutes();
    const icu = await (
      await list.POST(post("/api/units", { name: "ICU" }))
    ).json();
    await list.POST(post("/api/units", { name: "Med-Surg" }));

    const res = await one.DELETE(del(), ctx(icu.id));
    expect(res.status).toBe(200);
    expect(
      m.db
        .select()
        .from(m.schema.unit)
        .all()
        .map((u) => u.name),
    ).toEqual(["Med-Surg"]);
    expect(shiftsOf(m, "ICU")).toHaveLength(0);
    expect(bandsOf(m, "ICU")).toHaveLength(0);
    expect(shiftsOf(m, "Med-Surg")).toHaveLength(2);
    expect(bandsOf(m, "Med-Surg")).toHaveLength(4);
  });

  it("DELETE of a unit with an archived schedule is refused, since that schedule's shift rows still use the unit's shifts", async () => {
    const m = await load();
    const { list, one } = await unitsRoutes();
    const icu = await (
      await list.POST(post("/api/units", { name: "ICU" }))
    ).json();
    const s = await schedulesRoute();
    const sched = await (
      await s.POST(post("/api/schedules", { ...PERIOD, unit: "ICU" }))
    ).json();
    m.db
      .update(m.schema.schedule)
      .set({ status: "archived" })
      .where(eq(m.schema.schedule.id, sched.id))
      .run();

    const res = await one.DELETE(del(), ctx(icu.id));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe(
      "This unit has 1 archived schedule(s) that still use its shifts, so it cannot be deleted.",
    );
    expect(m.db.select().from(m.schema.unit).all()).toHaveLength(1);
    expect(shiftsOf(m, "ICU")).toHaveLength(2);
  });
});

describe("Unit Qualification rule row at start-up", () => {
  const evaluatorOf = (r: { parameters: unknown }) =>
    (r.parameters as { evaluator?: string }).evaluator;

  it("a database with 22 rule rows gains exactly one more, and running again adds none", async () => {
    const m = await load();
    const names = [
      "min-staff",
      "charge-nurse",
      "patient-ratio",
      "rest-hours",
      "max-consecutive",
      "icu-competency",
      "level1-preceptor",
      "level2-supervision",
      "no-overlapping-shifts",
      "prn-availability",
      "staff-on-leave",
      "on-call-limits",
      "max-hours-60",
      "overtime-v2",
      "preference-match",
      "weekend-count",
      "consecutive-weekends",
      "holiday-fairness",
      "skill-mix",
      "float-penalty",
      "weekend-exempt",
      "charge-clustering",
    ];
    expect(names).toHaveLength(22);
    for (const evaluator of names) {
      m.db
        .insert(m.schema.rule)
        .values({
          name: evaluator,
          ruleType: "hard",
          category: "staffing",
          parameters: { evaluator },
        })
        .run();
    }

    expect(m.ensureUnitQualificationRule()).toBe(1);
    const rules = m.db.select().from(m.schema.rule).all();
    expect(rules).toHaveLength(23);
    expect(
      rules.filter((r) => evaluatorOf(r) === "unit-qualification"),
    ).toHaveLength(1);

    expect(m.ensureUnitQualificationRule()).toBe(0);
    expect(m.db.select().from(m.schema.rule).all()).toHaveLength(23);
  });

  it("register() adds the row once and reports it in the per-start line", async () => {
    const m = await load();
    const { register } = await import("@/instrumentation");
    process.env.NEXT_RUNTIME = "nodejs";
    delete process.env.NEXT_PHASE;
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      await register();
      expect(log).toHaveBeenCalledWith(
        "[startup] units checked: 0 units, 0 shifts and 0 census bands created, 0 staff unit names tidied, 1 rule rows added, 0 unfinished generation jobs closed",
      );
      log.mockClear();
      await register();
      expect(log).toHaveBeenCalledWith(
        "[startup] units checked: 0 units, 0 shifts and 0 census bands created, 0 staff unit names tidied, 0 rule rows added, 0 unfinished generation jobs closed",
      );
      expect(
        m.db
          .select()
          .from(m.schema.rule)
          .all()
          .filter((r) => evaluatorOf(r) === "unit-qualification"),
      ).toHaveLength(1);
    } finally {
      log.mockRestore();
    }
  });
});

describe("rules route: always-active rules cannot be turned off", () => {
  async function ruleRow(
    m: Awaited<ReturnType<typeof load>>,
    evaluator: string,
  ) {
    return m.db
      .insert(m.schema.rule)
      .values({
        name: evaluator,
        ruleType: "hard",
        category: "staffing",
        parameters: { evaluator },
      })
      .returning()
      .get();
  }
  const put = (body: unknown) =>
    new Request("http://localhost/api/rules/x", {
      method: "PUT",
      body: JSON.stringify(body),
    });

  it.each(["unit-qualification", "no-overlapping-shifts"])(
    "PUT isActive:false on %s is a 400 and changes nothing",
    async (evaluator) => {
      const m = await load();
      const row = await ruleRow(m, evaluator);
      const route = await import("@/app/api/rules/[id]/route");
      const res = await route.PUT(put({ isActive: false }), ctx(row.id));
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({
        error: "This rule is always active and cannot be turned off.",
      });
      expect(m.db.select().from(m.schema.rule).all()[0].isActive).toBe(true);
    },
  );

  it("still lets other rules be turned off and an always-active rule be saved while active", async () => {
    const m = await load();
    const other = await ruleRow(m, "min-staff");
    const locked = await ruleRow(m, "unit-qualification");
    const route = await import("@/app/api/rules/[id]/route");
    const off = await route.PUT(put({ isActive: false }), ctx(other.id));
    expect(off.status).toBe(200);
    const on = await route.PUT(put({ isActive: true }), ctx(locked.id));
    expect(on.status).toBe(200);
  });
});

describe("rules route: always-active rules cannot be removed or rewired", () => {
  async function ruleRow(
    m: Awaited<ReturnType<typeof load>>,
    evaluator: string,
  ) {
    return m.db
      .insert(m.schema.rule)
      .values({
        name: evaluator,
        ruleType: "hard",
        category: "staffing",
        parameters: { evaluator, minRestHours: 10 },
      })
      .returning()
      .get();
  }
  const put = (body: unknown) =>
    new Request("http://localhost/api/rules/x", {
      method: "PUT",
      body: JSON.stringify(body),
    });

  it.each(["unit-qualification", "no-overlapping-shifts"])(
    "DELETE of %s is a 400 and the rule stays",
    async (evaluator) => {
      const m = await load();
      const row = await ruleRow(m, evaluator);
      const route = await import("@/app/api/rules/[id]/route");
      const res = await route.DELETE(
        new Request("http://localhost/api/rules/x", { method: "DELETE" }),
        ctx(row.id),
      );
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({
        error: "This rule is always active and cannot be removed.",
      });
      expect(m.db.select().from(m.schema.rule).all()).toHaveLength(1);
    },
  );

  it("DELETE of an ordinary rule still works", async () => {
    const m = await load();
    const row = await ruleRow(m, "min-staff");
    const route = await import("@/app/api/rules/[id]/route");
    const res = await route.DELETE(
      new Request("http://localhost/api/rules/x", { method: "DELETE" }),
      ctx(row.id),
    );
    expect(res.status).toBe(200);
    expect(m.db.select().from(m.schema.rule).all()).toHaveLength(0);
  });

  it.each(["unit-qualification", "no-overlapping-shifts"])(
    "PUT that drops or changes the evaluator of %s is a 400 and changes nothing",
    async (evaluator) => {
      const m = await load();
      const row = await ruleRow(m, evaluator);
      const route = await import("@/app/api/rules/[id]/route");
      for (const parameters of [
        {},
        { minRestHours: 8 },
        { evaluator: "min-staff" },
        null,
      ]) {
        const res = await route.PUT(put({ parameters }), ctx(row.id));
        expect(res.status).toBe(400);
        expect(await res.json()).toEqual({
          error: "This rule's settings cannot be changed.",
        });
      }
      expect(m.db.select().from(m.schema.rule).all()[0].parameters).toEqual({
        evaluator,
        minRestHours: 10,
      });
    },
  );

  it("PUT that keeps the evaluator, or leaves parameters out, is accepted", async () => {
    const m = await load();
    const row = await ruleRow(m, "unit-qualification");
    const route = await import("@/app/api/rules/[id]/route");
    const keep = await route.PUT(
      put({ parameters: { evaluator: "unit-qualification", note: "x" } }),
      ctx(row.id),
    );
    expect(keep.status).toBe(200);
    const weight = await route.PUT(put({ weight: 2 }), ctx(row.id));
    expect(weight.status).toBe(200);
  });
});

describe("unit name matching prefers an exact stored name", () => {
  it("normaliseStaffUnits leaves 'icu' alone when units 'ICU' and 'icu' both exist", async () => {
    const m = await load();
    m.db
      .insert(m.schema.unit)
      .values([{ name: "ICU" }, { name: "icu" }])
      .run();
    m.db
      .insert(m.schema.staff)
      .values({
        firstName: "Lo",
        lastName: "Case",
        role: "RN",
        employmentType: "full_time",
        hireDate: "2024-01-15",
        homeUnit: "icu",
        crossTrainedUnits: ["ICU", "icu"],
      })
      .run();
    expect(m.normaliseStaffUnits()).toBe(0);
    const row = m.db.select().from(m.schema.staff).all()[0];
    expect(row.homeUnit).toBe("icu");
    expect(row.crossTrainedUnits).toEqual(["ICU", "icu"]);
  });

  it("a staff PUT keeps 'icu' as 'icu' when units 'ICU' and 'icu' both exist", async () => {
    const m = await load();
    m.db
      .insert(m.schema.unit)
      .values([{ name: "ICU" }, { name: "icu" }])
      .run();
    const created = m.db
      .insert(m.schema.staff)
      .values({
        firstName: "Lo",
        lastName: "Case",
        role: "RN",
        employmentType: "full_time",
        hireDate: "2024-01-15",
        homeUnit: "icu",
      })
      .returning()
      .get();
    const one = await import("@/app/api/staff/[id]/route");
    const res = await one.PUT(
      new Request("http://localhost/api/staff/x", {
        method: "PUT",
        body: JSON.stringify({ homeUnit: "icu", phone: "555-0100" }),
      }),
      ctx(created.id),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      homeUnit: "icu",
      phone: "555-0100",
    });
  });
});

describe("staff PUT and a stale stored unit", () => {
  async function staleNurse() {
    const m = await twoUnits();
    const row = m.db
      .insert(m.schema.staff)
      .values({
        firstName: "Old",
        lastName: "Unit",
        role: "RN",
        employmentType: "full_time",
        hireDate: "2024-01-15",
        homeUnit: "Surgery",
        crossTrainedUnits: ["PACU", "ICU"],
      })
      .returning()
      .get();
    const one = await import("@/app/api/staff/[id]/route");
    const put = (body: unknown) =>
      one.PUT(
        new Request("http://localhost/api/staff/x", {
          method: "PUT",
          body: JSON.stringify(body),
        }),
        ctx(row.id),
      );
    return { m, row, put };
  }

  it("accepts the stale home unit and cross-trained entry as already stored (a phone-number edit)", async () => {
    const { m, put } = await staleNurse();
    const res = await put({
      phone: "555-0100",
      homeUnit: "Surgery",
      crossTrainedUnits: ["PACU", "icu"],
    });
    expect(res.status).toBe(200);
    const saved = m.db.select().from(m.schema.staff).all()[0];
    expect(saved.phone).toBe("555-0100");
    expect(saved.homeUnit).toBe("Surgery");
    expect(saved.crossTrainedUnits).toEqual(["PACU", "ICU"]);
  });

  it("still refuses a NEW value that names no unit, with the existing message", async () => {
    const { m, put } = await staleNurse();
    const home = await put({ homeUnit: "Oncology" });
    expect(home.status).toBe(400);
    expect((await home.json()).error).toBe(
      'No unit named "Oncology". Add it under Units first.',
    );
    const cross = await put({ crossTrainedUnits: ["PACU", "Oncology"] });
    expect(cross.status).toBe(400);
    expect((await cross.json()).error).toBe(
      'No unit named "Oncology". Add it under Units first.',
    );
    expect(m.db.select().from(m.schema.staff).all()[0].homeUnit).toBe(
      "Surgery",
    );
  });
});
