/**
 * Privacy: no route a signed-in nurse may call (NURSE_RULES in
 * src/lib/auth/roles.ts) returns an hourly rate. Every handler on that list is
 * called directly against a scratch database in which the staff have rates,
 * with a nurse's identity headers, and the response body must contain neither
 * `hourlyRate` nor `hourly_rate` (nor the distinctive rate values themselves),
 * and no key that means a dollar figure (total, straightTime, overtimePremium,
 * estimatedCost, laborCost, cost, overtimeHours: `costKeysIn`).
 * A control call to the manager's GET /api/staff proves the rate is in the data.
 * Scratch database through DATABASE_PATH (pattern: readers-agree.test.ts).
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
let openHandles: import("better-sqlite3").Database[] = [];
let testSeq = 0;

beforeAll(() => {
  baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "cost-privacy-test-"));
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

/** YYYY-MM-DD of today (UTC) moved by `days`. */
function day(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// Three digits before the point and two non-zero decimals, so a rate can never
// be part of an ISO timestamp (`...T01:01:51.853Z` once contained a two-digit
// rate and failed a run) and is printed with cents however it is formatted.
const RATES = { ana: 137.25, bo: 263.75, cy: 418.25 };

/**
 * Whether `text` (a serialized response) carries `rate` as a whole number: not
 * inside a longer number, a decimal, a time or a date. Trailing zeros are part
 * of the value (`$263.75` and `263.750` are both caught).
 */
function carriesRate(text: string, rate: number): boolean {
  const escaped = String(rate).replace(/\./g, "\\.");
  // Not after a digit, a point, T or a dash (a date or time), nor after a
  // digit and a colon (a time: 01:51.85); a JSON key's colon is fine.
  return new RegExp(`(?<![\\d.T-])(?<!\\d:)${escaped}0*(?![\\d])`).test(text);
}

async function seed() {
  vi.resetModules();
  const dbMod = await import("@/db");
  openHandles.push(dbMod.sqlite);
  const { db, schema } = dbMod;

  db.insert(schema.unit).values({ name: "Med-Surg" }).run();
  const person = (
    first: string,
    rate: number,
    employmentType: "full_time" | "per_diem",
  ) =>
    db
      .insert(schema.staff)
      .values({
        firstName: first,
        lastName: "Tester",
        role: "RN",
        employmentType,
        fte: 0.9,
        hireDate: "2020-01-01",
        icuCompetencyLevel: 3,
        homeUnit: "Med-Surg",
        hourlyRate: rate,
      })
      .returning()
      .get();
  const ana = person("Ana", RATES.ana, "full_time");
  const bo = person("Bo", RATES.bo, "full_time");
  const cy = person("Cy", RATES.cy, "per_diem");

  const def = db
    .insert(schema.shiftDefinition)
    .values({
      name: "Day Shift",
      shiftType: "day",
      startTime: "07:00",
      endTime: "19:00",
      durationHours: 12,
      unit: "Med-Surg",
    })
    .returning()
    .get();
  const sched = db
    .insert(schema.schedule)
    .values({
      name: "Med-Surg test",
      startDate: day(-1),
      endDate: day(30),
      unit: "Med-Surg",
      status: "published",
    })
    .returning()
    .get();
  const mkShift = (offset: number) =>
    db
      .insert(schema.shift)
      .values({
        scheduleId: sched.id,
        shiftDefinitionId: def.id,
        date: day(offset),
      })
      .returning()
      .get();
  const mkAssignment = (shiftId: string, staffId: string) =>
    db
      .insert(schema.assignment)
      .values({ shiftId, staffId, scheduleId: sched.id })
      .returning()
      .get();
  const s2 = mkShift(2);
  const s3 = mkShift(3);
  const s4 = mkShift(4);
  const anaShift = mkAssignment(s2.id, ana.id);
  const boShift = mkAssignment(s3.id, bo.id);
  const boOpen = mkAssignment(s4.id, bo.id);

  db.insert(schema.staffLeave)
    .values({
      staffId: ana.id,
      leaveType: "vacation",
      startDate: day(10),
      endDate: day(12),
    })
    .run();
  const swap = db
    .insert(schema.shiftSwapRequest)
    .values({
      requestingAssignmentId: anaShift.id,
      requestingStaffId: ana.id,
      targetAssignmentId: boShift.id,
      targetStaffId: bo.id,
    })
    .returning()
    .get();
  const open = db
    .insert(schema.openShift)
    .values({
      shiftId: s4.id,
      originalStaffId: bo.id,
      originalAssignmentId: boOpen.id,
      reason: "callout",
      status: "approved",
      // Stored recommendations carry what the shift would cost with each
      // candidate (manager screens only): no nurse route may pass them on.
      recommendations: [
        {
          staffId: ana.id,
          staffName: "Ana Tester",
          source: "overtime",
          reasons: [],
          score: 90,
          isOvertime: false,
          hoursThisWeek: 12,
          estimatedCost: 568.2,
          overtimeHours: 0,
        },
      ],
    })
    .returning()
    .get();
  db.insert(schema.prnAvailability)
    .values({ staffId: cy.id, scheduleId: sched.id, availableDates: [day(5)] })
    .run();

  return { ...dbMod, ana, bo, cy, sched, anaShift, swap, open };
}

/**
 * Key names that mean a dollar figure (or overtime hours, which only the cost
 * serves), found at any depth. `total` is one of them, except inside a staffing
 * `need` object, where it is a head count.
 */
const COST_KEYS = [
  "cost",
  "overtimeHours",
  "straightTime",
  "overtimePremium",
  "estimatedCost",
  "laborCost",
];
function costKeysIn(value: unknown, parentKey = ""): string[] {
  if (Array.isArray(value)) {
    return value.flatMap((v) => costKeysIn(v, parentKey));
  }
  if (value && typeof value === "object") {
    return Object.entries(value as Record<string, unknown>).flatMap(
      ([k, v]) => [
        ...(COST_KEYS.includes(k) || (k === "total" && parentKey !== "need")
          ? [k]
          : []),
        ...costKeysIn(v, k),
      ],
    );
  }
  return [];
}

const nurse = (staffId: string) => ({
  "x-user-role": "nurse",
  "x-staff-id": staffId,
  "content-type": "application/json",
});
const req = (
  url: string,
  headers: Record<string, string>,
  method = "GET",
  body?: unknown,
) =>
  new Request(`http://localhost${url}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

/** `/api/my/...` path of every route.ts under `dir` (src/app/api/my), `[id]` kept as written. */
function routePathsUnder(dir: string): string[] {
  const root = path.join(process.cwd(), "src/app");
  const out: string[] = [];
  const walk = (d: string) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name === "route.ts")
        out.push("/" + path.relative(root, d).split(path.sep).join("/"));
    }
  };
  walk(dir);
  return out.sort();
}

describe("the rate-value scan", () => {
  it("finds a rate as a whole JSON number, and not inside a timestamp or a longer number", () => {
    expect(carriesRate('{"rate":51.85}', 51.85)).toBe(true);
    expect(carriesRate("[137.25,2]", 137.25)).toBe(true);
    expect(carriesRate('{"at":"2026-11-16T01:01:51.853Z"}', 51.85)).toBe(false);
    expect(carriesRate('{"at":"2026-11-16T01:01:51.85Z"}', 51.85)).toBe(false);
    expect(carriesRate('{"x":1137.25}', 137.25)).toBe(false);
    expect(carriesRate('{"x":137.255}', 137.25)).toBe(false);
    expect(carriesRate('{"x":263.75}', 263.75)).toBe(true);
    expect(carriesRate('"rate":263.75', 263.75)).toBe(true);
    expect(carriesRate("Rate $263.75 an hour", 263.75)).toBe(true);
    expect(carriesRate("[263.750]", 263.75)).toBe(true);
    expect(carriesRate("$263.7500", 263.75)).toBe(true);
    expect(carriesRate('{"x":263.751}', 263.75)).toBe(false);
  });
});

describe("no nurse-reachable route returns an hourly rate", () => {
  it("every handler on the nurse allow-list, called as a nurse, with rates in the data", async () => {
    const s = await seed();
    const asAna = nurse(s.ana.id);
    const asBo = nurse(s.bo.id);
    const asCy = nurse(s.cy.id);

    // Control: the manager's staff list does carry the rate, so the scan below
    // would notice one.
    const staffList = await import("@/app/api/staff/route");
    const staffText = JSON.stringify(await (await staffList.GET()).json());
    expect(staffText).toContain("hourlyRate");
    for (const rate of Object.values(RATES))
      expect(carriesRate(staffText, rate)).toBe(true);

    // Control: the manager's cost route does carry cost keys, so `costKeysIn`
    // would notice them.
    const costRoute = await import("@/app/api/schedules/[id]/cost/route");
    const costRes = await costRoute.GET(
      req(`/api/schedules/${s.sched.id}/cost`, {}),
      ctx(s.sched.id),
    );
    expect(costKeysIn(await costRes.json())).toEqual(
      expect.arrayContaining(["total", "straightTime", "overtimePremium"]),
    );

    // Control: the manager's open-shift list does carry candidate costs
    // (stored recommendations and the live refresh), so the scan would notice.
    const openList = await import("@/app/api/open-shifts/route");
    expect(costKeysIn(await (await openList.GET()).json())).toEqual(
      expect.arrayContaining(["estimatedCost", "overtimeHours"]),
    );

    const my = {
      notifications: await import("@/app/api/my/notifications/route"),
      openShifts: await import("@/app/api/my/open-shifts/route"),
      interest: await import("@/app/api/my/open-shifts/[id]/interest/route"),
      swapOptions: await import("@/app/api/my/swap-options/route"),
    };
    const leave = await import("@/app/api/staff-leave/route");
    const swaps = await import("@/app/api/swap-requests/route");
    const swapOne = await import("@/app/api/swap-requests/[id]/route");
    const prn = await import("@/app/api/prn-availability/route");
    const callouts = await import("@/app/api/callouts/route");
    const schedules = await import("@/app/api/schedules/route");
    const scheduleOne = await import("@/app/api/schedules/[id]/route");
    const staffSchedule = await import("@/app/api/staff/[id]/schedule/route");

    const calls: [string, () => Promise<Response>][] = [
      [
        "GET /api/my/notifications",
        async () => my.notifications.GET(req("/api/my/notifications", asAna)),
      ],
      [
        "PUT /api/my/notifications",
        async () =>
          my.notifications.PUT(
            req("/api/my/notifications", asAna, "PUT", {
              action: "mark-all-read",
            }),
          ),
      ],
      [
        "GET /api/my/open-shifts",
        async () => my.openShifts.GET(req("/api/my/open-shifts", asAna)),
      ],
      [
        "POST /api/my/open-shifts/[id]/interest",
        async () =>
          my.interest.POST(
            req(`/api/my/open-shifts/${s.open.id}/interest`, asAna, "POST", {}),
            ctx(s.open.id),
          ),
      ],
      [
        "DELETE /api/my/open-shifts/[id]/interest",
        async () =>
          my.interest.DELETE(
            req(`/api/my/open-shifts/${s.open.id}/interest`, asAna, "DELETE"),
            ctx(s.open.id),
          ),
      ],
      [
        "GET /api/my/swap-options",
        async () =>
          my.swapOptions.GET(
            req(`/api/my/swap-options?assignmentId=${s.anaShift.id}`, asAna),
          ),
      ],
      [
        "GET /api/staff-leave",
        async () => leave.GET(req("/api/staff-leave", asAna)),
      ],
      [
        "POST /api/staff-leave",
        async () =>
          leave.POST(
            req("/api/staff-leave", asAna, "POST", {
              leaveType: "personal",
              startDate: day(20),
              endDate: day(20),
            }),
          ),
      ],
      [
        "GET /api/swap-requests",
        async () => swaps.GET(req("/api/swap-requests", asAna)),
      ],
      [
        "POST /api/swap-requests",
        async () =>
          swaps.POST(
            req("/api/swap-requests", asAna, "POST", {
              requestingAssignmentId: s.anaShift.id,
              notes: "open swap",
            }),
          ),
      ],
      [
        "PUT /api/swap-requests/[id]",
        async () =>
          swapOne.PUT(
            req(`/api/swap-requests/${s.swap.id}`, asBo, "PUT", {
              action: "decline",
            }),
            ctx(s.swap.id),
          ),
      ],
      [
        "GET /api/prn-availability",
        async () => prn.GET(req("/api/prn-availability", asCy)),
      ],
      [
        "POST /api/prn-availability",
        async () =>
          prn.POST(
            req("/api/prn-availability", asCy, "POST", {
              scheduleId: s.sched.id,
              availableDates: [day(6), day(7)],
            }),
          ),
      ],
      [
        "POST /api/callouts (a nurse is refused)",
        async () =>
          callouts.POST(
            req("/api/callouts", asAna, "POST", {
              assignmentId: s.anaShift.id,
              shiftId: s.anaShift.shiftId,
              staffId: s.ana.id,
              reason: "sick",
            }),
          ),
      ],
      ["GET /api/schedules", async () => schedules.GET()],
      [
        "GET /api/schedules/[id]",
        async () =>
          scheduleOne.GET(
            req(`/api/schedules/${s.sched.id}`, asAna),
            ctx(s.sched.id),
          ),
      ],
      [
        "GET /api/staff/[id]/schedule",
        async () =>
          staffSchedule.GET(
            req(
              `/api/staff/${s.ana.id}/schedule?startDate=${day(-1)}&endDate=${day(30)}`,
              asAna,
            ),
            ctx(s.ana.id),
          ),
      ],
    ];

    // Every route file under src/app/api/my is in the walk above: a new nurse
    // route cannot be added without being scanned.
    const walked = new Set(calls.map(([name]) => name.split(" ")[1]));
    const myRoutes = routePathsUnder(
      path.join(process.cwd(), "src/app/api/my"),
    );
    expect(myRoutes.length).toBeGreaterThanOrEqual(4);
    for (const route of myRoutes) {
      expect(walked.has(route), `${route} is not in the privacy walk`).toBe(
        true,
      );
    }

    const covered: string[] = [];
    for (const [name, call] of calls) {
      const res = await call();
      const text = JSON.stringify(await res.json());
      expect(res.status, `${name}: ${text.slice(0, 200)}`).toBeLessThan(500);
      expect(text, name).not.toMatch(/hourlyRate|hourly_rate/i);
      // No cost figure either: the cost is served only by its own route.
      expect(
        costKeysIn(JSON.parse(text)),
        `${name} carries a cost key`,
      ).toEqual([]);
      for (const rate of Object.values(RATES)) {
        expect(carriesRate(text, rate), `${name} carries a rate value`).toBe(
          false,
        );
      }
      covered.push(`${name} -> ${res.status}`);
    }
    // Printed so the covered list is on record with the run.
    console.log(`privacy walk covered:\n${covered.join("\n")}`);
  });
});
