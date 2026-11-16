/**
 * What a replacement would cost, served on the manager's routes only:
 * GET /api/callouts/[id] (escalation options) and GET /api/open-shifts (live
 * recommendations). POST /api/callouts never carries a candidate's cost. A
 * recommendation stored before this change has no cost field and the route
 * passes it on as it is (the page then shows nothing for it).
 * Scratch database through DATABASE_PATH (pattern: privacy.test.ts).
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
import { eq } from "drizzle-orm";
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
  baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "candidate-cost-"));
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

// Week Mon 2027-03-01 .. Sun 2027-03-07. The vacancy is Wednesday the 3rd.
const VACANCY_DATE = "2027-03-03";

async function seed() {
  vi.resetModules();
  const dbMod = await import("@/db");
  openHandles.push(dbMod.sqlite);
  const { db, schema } = dbMod;

  db.insert(schema.unit).values({ name: "Med-Surg" }).run();
  const person = (
    first: string,
    employmentType: "full_time" | "float" | "agency",
    hourlyRate: number | null,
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
        hourlyRate,
      })
      .returning()
      .get();
  const ana = person("Ana", "full_time", 50); // the nurse who calls out
  const bo = person("Bo", "full_time", 45); // 36 h already this week
  const flo = person("Flo", "float", 40); // no hours this week
  const nora = person("Nora", "float", null); // no rate on file
  const agnes = person("Agnes", "agency", 80); // agency nurse, no hours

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
      startDate: "2027-03-01",
      endDate: "2027-03-28",
      unit: "Med-Surg",
      status: "published",
    })
    .returning()
    .get();
  const mkShift = (date: string) =>
    db
      .insert(schema.shift)
      .values({
        scheduleId: sched.id,
        shiftDefinitionId: def.id,
        date,
      })
      .returning()
      .get();
  const mkAssignment = (shiftId: string, staffId: string) =>
    db
      .insert(schema.assignment)
      .values({ shiftId, staffId, scheduleId: sched.id })
      .returning()
      .get();

  const vacancy = mkShift(VACANCY_DATE);
  const anaAssignment = mkAssignment(vacancy.id, ana.id);
  // Bo: Monday, Tuesday and Thursday = 36 h before this shift is counted.
  for (const d of ["2027-03-01", "2027-03-02", "2027-03-04"]) {
    mkAssignment(mkShift(d).id, bo.id);
  }
  return { ...dbMod, ana, bo, flo, nora, agnes, vacancy, anaAssignment, sched };
}

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

describe("replacement candidates show what the shift would cost", () => {
  it("GET /api/callouts/[id]: every candidate row carries estimatedCost and overtimeHours", async () => {
    const s = await seed();
    // The list is the top 3 eligible: leave the unrated float out of this one
    // (the open-shift test below covers her) so the overtime nurse is in it.
    s.db
      .update(s.schema.staff)
      .set({ isActive: false })
      .where(eq(s.schema.staff.id, s.nora.id))
      .run();
    const callout = s.db
      .insert(s.schema.callout)
      .values({
        assignmentId: s.anaAssignment.id,
        staffId: s.ana.id,
        shiftId: s.vacancy.id,
        reason: "sick",
        status: "open",
      })
      .returning()
      .get();

    const route = await import("@/app/api/callouts/[id]/route");
    const res = await route.GET(
      new Request(`http://localhost/api/callouts/${callout.id}`),
      ctx(callout.id),
    );
    const body = await res.json();
    const by = (id: string) =>
      body.escalationOptions.find((c: { staffId: string }) => c.staffId === id);

    expect(by(s.flo.id)).toMatchObject({
      estimatedCost: 480,
      overtimeHours: 0,
    });
    // 36 h already + 12 h: 8 hours at overtime = 45 x 12 + 0.5 x 45 x 8
    expect(by(s.bo.id)).toMatchObject({ estimatedCost: 720, overtimeHours: 8 });
    // The agency nurse costs twice what the straight-time float does.
    expect(by(s.agnes.id)).toMatchObject({
      estimatedCost: 960,
      overtimeHours: 0,
    });
  });

  it("POST /api/callouts (manager): the response carries no candidate cost", async () => {
    const s = await seed();
    const route = await import("@/app/api/callouts/route");
    const res = await route.POST(
      new Request("http://localhost/api/callouts", {
        method: "POST",
        headers: {
          "x-user-role": "manager",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          assignmentId: s.anaAssignment.id,
          shiftId: s.vacancy.id,
          staffId: s.ana.id,
          reason: "sick",
        }),
      }),
    );
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.escalationOptions.length).toBeGreaterThan(0);
    const text = JSON.stringify(body);
    expect(text).not.toContain("estimatedCost");
    expect(text).not.toContain("overtimeHours");
    // The candidates themselves are still the same ones, in the same order.
    const detail = await (
      await (
        await import("@/app/api/callouts/[id]/route")
      ).GET(
        new Request(`http://localhost/api/callouts/${body.callout.id}`),
        ctx(body.callout.id),
      )
    ).json();
    expect(
      body.escalationOptions.map((c: { staffId: string }) => c.staffId),
    ).toEqual(
      detail.escalationOptions.map((c: { staffId: string }) => c.staffId),
    );
  });

  it("GET /api/open-shifts: live recommendations carry the figure; a stored old row stays as stored", async () => {
    const s = await seed();
    const mk = (status: "approved" | "filled", recommendations: unknown[]) =>
      s.db
        .insert(s.schema.openShift)
        .values({
          shiftId: s.vacancy.id,
          originalStaffId: s.ana.id,
          originalAssignmentId: s.anaAssignment.id,
          reason: "callout",
          status,
          recommendations: recommendations as never,
        })
        .returning()
        .get();
    const live = mk("approved", []);
    // A recommendation stored before this change: no cost fields at all.
    const old = mk("filled", [
      {
        staffId: s.flo.id,
        staffName: "Flo Tester",
        source: "float",
        reasons: [],
        score: 90,
        isOvertime: false,
        hoursThisWeek: 0,
      },
    ]);

    const route = await import("@/app/api/open-shifts/route");
    const rows = await (await route.GET()).json();
    const liveRow = rows.find((r: { id: string }) => r.id === live.id);
    const oldRow = rows.find((r: { id: string }) => r.id === old.id);

    const bo = liveRow.recommendations.find(
      (c: { staffId: string }) => c.staffId === s.bo.id,
    );
    expect(bo).toMatchObject({ estimatedCost: 720, overtimeHours: 8 });
    const flo = liveRow.recommendations.find(
      (c: { staffId: string }) => c.staffId === s.flo.id,
    );
    expect(flo).toMatchObject({ estimatedCost: 480, overtimeHours: 0 });
    // No rate on file: unknown, never $0.
    const nora = liveRow.recommendations.find(
      (c: { staffId: string }) => c.staffId === s.nora.id,
    );
    expect(nora).toMatchObject({ estimatedCost: null, overtimeHours: 0 });

    expect(oldRow.recommendations[0]).not.toHaveProperty("estimatedCost");
    expect(oldRow.recommendations[0]).not.toHaveProperty("overtimeHours");
  });
});
