/**
 * Tests for POST /api/practice-examples — precondition messages + windows.
 *
 * Live incident 2026-08-31: the demo told a manager who HAD just published a
 * schedule to "publish a schedule first". The route now distinguishes its
 * preconditions (no published schedule at all / published but no shifts in
 * the coming 14 days / missing a specific ingredient) and its candidate
 * windows follow the 7-day callout threshold: Leave A 2-6 days out (inside),
 * Leave B 8-14 days out (beyond).
 *
 * Same scratch-DB pattern as src/__tests__/audit/staffing-context.test.ts —
 * DATABASE_PATH is read at module load in src/db/index.ts, so the schema is
 * pushed to a template file once, byte-copied per test, and the route module
 * is dynamically imported after vi.resetModules().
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
import { addDays, format } from "date-fns";

vi.setConfig({ testTimeout: 30_000 });

const ORIGINAL_ENV = { ...process.env };

let baseDir: string;
let templateDbPath: string;
let scratchDbPath: string;
let testSeq = 0;
let openHandles: import("better-sqlite3").Database[] = [];

beforeAll(() => {
  baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "practice-examples-test-"));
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

/** Local-date string n days from today — matches the route's daysFromToday. */
function dayOut(n: number): string {
  return format(addDays(new Date(), n), "yyyy-MM-dd");
}

/**
 * Seeds a schedule (status per opts) with one 12h day shift per entry in
 * `shifts`, each assigned to the named staff member. Staff are created on
 * first mention.
 */
async function seed(opts: {
  scheduleStatus: "draft" | "published";
  /** Schedule period as day offsets from today; defaults to [0, 27]. */
  scheduleRange?: { start: number; end: number };
  shifts: { staffId: string; role: "RN" | "LPN"; daysOut: number }[];
}) {
  vi.resetModules();
  const dbMod = await import("@/db");
  const schema = await import("@/db/schema");
  openHandles.push(dbMod.sqlite);
  const { db } = dbMod;

  db.insert(schema.unit)
    .values({ id: "u1", name: "ICU", description: "test unit" })
    .run();
  db.insert(schema.shiftDefinition)
    .values({
      id: "sd1",
      name: "Day",
      unit: "ICU",
      shiftType: "day",
      startTime: "07:00",
      endTime: "19:00",
      durationHours: 12,
      requiredStaffCount: 2,
    })
    .run();
  db.insert(schema.schedule)
    .values({
      id: "sch1",
      name: "Test period",
      startDate: dayOut(opts.scheduleRange?.start ?? 0),
      endDate: dayOut(opts.scheduleRange?.end ?? 27),
      status: opts.scheduleStatus,
    })
    .run();

  const seenStaff = new Set<string>();
  for (const [i, entry] of opts.shifts.entries()) {
    if (!seenStaff.has(entry.staffId)) {
      seenStaff.add(entry.staffId);
      db.insert(schema.staff)
        .values({
          id: entry.staffId,
          firstName: entry.staffId,
          lastName: "Test",
          role: entry.role,
          employmentType: "full_time",
          hireDate: "2024-01-01",
          homeUnit: "ICU",
          icuCompetencyLevel: 4,
        })
        .run();
    }
    db.insert(schema.shift)
      .values({
        id: `sh${i}`,
        scheduleId: "sch1",
        shiftDefinitionId: "sd1",
        date: dayOut(entry.daysOut),
      })
      .run();
    db.insert(schema.assignment)
      .values({
        id: `a${i}`,
        scheduleId: "sch1",
        shiftId: `sh${i}`,
        staffId: entry.staffId,
        status: "assigned",
      })
      .run();
  }

  const route = await import("@/app/api/practice-examples/route");
  return route;
}

async function postAndParse(route: { POST: () => Promise<Response> }) {
  const res = await route.POST();
  return { status: res.status, body: await res.json() };
}

describe("POST /api/practice-examples preconditions", () => {
  it("with no published schedule at all: says publish first", async () => {
    const route = await seed({
      scheduleStatus: "draft",
      shifts: [
        { staffId: "nurseA", role: "RN", daysOut: 3 },
        { staffId: "nurseB", role: "RN", daysOut: 9 },
      ],
    });
    const { status, body } = await postAndParse(route);
    expect(status).toBe(422);
    expect(body.error).toMatch(/Publish a schedule first/);
  });

  it("published schedule already over: names the end date, not 'publish first'", async () => {
    // Founder's live case 2026-08-31: period ran Aug 17-30, today is the 31st.
    // Offsets stay ≥2 days in the past so the check is TZ-safe (the window
    // query's today-string is UTC-derived while daysFromToday is local).
    const route = await seed({
      scheduleStatus: "published",
      scheduleRange: { start: -16, end: -2 },
      shifts: [
        { staffId: "nurseA", role: "RN", daysOut: -3 },
        { staffId: "nurseB", role: "RN", daysOut: -2 },
      ],
    });
    const { status, body } = await postAndParse(route);
    expect(status).toBe(422);
    expect(body.error).toMatch(/ended on [A-Z][a-z]{2} \d{1,2}, \d{4}, so/);
    expect(body.error).toMatch(/no schedule covers today/);
    expect(body.error).not.toMatch(/Publish a schedule first/);
  });

  it("published with the first shift 20 days out: starts with a sick call", async () => {
    const route = await seed({
      scheduleStatus: "published",
      shifts: [{ staffId: "nurseA", role: "RN", daysOut: 20 }],
    });
    const { status, body } = await postAndParse(route);
    expect(status).toBe(201);
    expect(body.created).toMatchObject({
      leaveA: null,
      leaveB: null,
      swap: null,
      callout: { staff: "nurseA Test", daysOut: 20 },
    });
  });

  it("published but nobody assigned ahead: names the period, not 'publish first'", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 2, 2, 12, 0, 0));
    const { status, body } = await postAndParse(
      await seed({ scheduleStatus: "published", shifts: [] }),
    );
    expect(status).toBe(422);
    expect(body.error).toBe(
      "Nobody is assigned to a coming shift in your published schedule (Mar 2 – Mar 29, 2026). Put nurses on its shifts, then start practice mode.",
    );
  });

  it("the practice swap leaves out today's shift once it has started", async () => {
    const seeded = {
      scheduleStatus: "published" as const,
      shifts: [
        { staffId: "nurseC", role: "RN" as const, daysOut: 0 },
        { staffId: "nurseA", role: "RN" as const, daysOut: 2 },
        { staffId: "nurseB", role: "RN" as const, daysOut: 8 },
        { staffId: "nurseD", role: "RN" as const, daysOut: 4 },
        { staffId: "nurseE", role: "RN" as const, daysOut: 5 },
      ],
    };
    vi.useFakeTimers({ toFake: ["Date"] });
    // 6:59 and 7:00 at the hospital; the shift starts at 7:00.
    vi.setSystemTime(new Date("2026-03-03T12:59:00Z"));
    const before = await postAndParse(await seed(seeded));
    expect(before.body.created.swap.requesting).toBe("nurseC Test");

    fs.copyFileSync(templateDbPath, `${scratchDbPath}.started`);
    process.env.DATABASE_PATH = `${scratchDbPath}.started`;
    vi.setSystemTime(new Date("2026-03-03T13:00:00Z"));
    const { status, body } = await postAndParse(await seed(seeded));
    expect(status).toBe(201);
    expect(body.created.swap).toMatchObject({
      requesting: "nurseD Test",
      target: "nurseE Test",
    });
  });

  it("no two RNs to trade: starts without the swap and says why", async () => {
    const route = await seed({
      scheduleStatus: "published",
      shifts: [
        { staffId: "lvnA", role: "LPN", daysOut: 2 },
        { staffId: "lvnB", role: "LPN", daysOut: 8 },
      ],
    });
    const { status, body } = await postAndParse(route);
    expect(status).toBe(201);
    expect(body.created.swap).toBeNull();
    expect(body.skipped).toEqual([
      { step: "swaps", why: expect.stringMatching(/two RNs/) },
    ]);
  });

  it("seeds the full chain at the widened window boundaries (2 and 8 days out)", async () => {
    const route = await seed({
      scheduleStatus: "published",
      shifts: [
        { staffId: "nurseA", role: "RN", daysOut: 2 },
        { staffId: "nurseB", role: "RN", daysOut: 8 },
        { staffId: "nurseC", role: "RN", daysOut: 3 },
        { staffId: "nurseD", role: "RN", daysOut: 4 },
      ],
    });
    const { status, body } = await postAndParse(route);
    expect(status).toBe(201);
    expect(body.created.leaveA.daysOut).toBe(2);
    expect(body.created.leaveB.daysOut).toBe(8);
    expect(body.created.swap.requesting).not.toBe(body.created.swap.target);
  });

  it("removing the examples puts the overtime mark back with the shift", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 2, 2, 12, 0, 0));
    const route = await seed({
      scheduleStatus: "published",
      shifts: [
        // From a Monday, 8 to 11 days out is Tuesday to Friday: 48 hours.
        ...[8, 9, 10, 11].map((daysOut) => ({
          staffId: "nurseA",
          role: "RN" as const,
          daysOut,
        })),
        { staffId: "nurseB", role: "RN", daysOut: 2 },
        { staffId: "nurseC", role: "RN", daysOut: 3 },
        { staffId: "nurseD", role: "RN", daysOut: 4 },
      ],
    });
    const { db } = await import("@/db");
    const schema = await import("@/db/schema");
    const { reflagOvertimeForWeeks } =
      await import("@/lib/staffing/overtime-flag");
    const marks = () =>
      db
        .select()
        .from(schema.assignment)
        .all()
        .map((a) => `${a.id} ${a.status} ${a.isOvertime}`);
    reflagOvertimeForWeeks(
      ["nurseA"],
      [8, 9, 10, 11].map((n) => dayOut(n)),
    );
    const before = marks();
    expect(before.some((m) => m.endsWith("true"))).toBe(true);

    const { status, body } = await postAndParse(route);
    expect(status).toBe(201);
    const leaveRoute = await import("@/app/api/staff-leave/[id]/route");
    const approved = await leaveRoute.PUT(
      new Request("http://localhost/api/staff-leave/x", {
        method: "PUT",
        body: JSON.stringify({ status: "approved" }),
      }),
      { params: Promise.resolve({ id: body.created.leaveB.id }) },
    );
    expect(approved.status).toBe(200);
    expect(marks()).not.toEqual(before);

    expect((await route.DELETE()).status).toBe(200);
    expect(marks()).toEqual(before);
  });
});
