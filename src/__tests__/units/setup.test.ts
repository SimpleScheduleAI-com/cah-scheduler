/**
 * Every unit gets its two default shifts and a default grid (import, "Add
 * Unit", start-up), and a schedule is never created for a unit with no active
 * shifts. Scratch database through DATABASE_PATH, same pattern as
 * src/__tests__/import/census-bands-api.test.ts. The start-up hook
 * (src/instrumentation.ts) only calls ensureAllUnitDefaults; it is not
 * unit-tested itself.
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
