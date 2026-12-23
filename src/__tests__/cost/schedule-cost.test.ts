/**
 * scheduleCost reads a schedule's assignments (and the outside assignments of
 * other schedules) and applies the one labour cost rule. Scratch database
 * through DATABASE_PATH (pattern: privacy.test.ts); the sample coherence gate
 * uses the generation harness of the integration tests.
 *
 * Coherence gate: for every own assignment, the cost rule gives premium hours
 * exactly when the generator's isOvertime flag is set, on the generated
 * two-unit sample and on a hand-made cross-unit case.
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
import { authorize } from "@/lib/auth/roles";
import { buildSampleWorkbook } from "@/lib/demo/sample-hospital";
import {
  TODAY,
  importAndGenerateUnits,
  trackHandle,
  useScratchDatabase,
} from "../integration/sample-harness";

vi.setConfig({ testTimeout: 180_000 });

// ---------------------------------------------------------------------------
// Hand-made fixtures, on their own scratch databases.
// ---------------------------------------------------------------------------

describe("scheduleCost on a hand-made database", () => {
  const ORIGINAL_ENV = { ...process.env };
  let baseDir: string;
  let templateDbPath: string;
  let seq = 0;
  let handles: import("better-sqlite3").Database[] = [];

  beforeAll(() => {
    baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "schedule-cost-test-"));
    templateDbPath = path.join(baseDir, "template.db");
    const push = spawnSync("npx", ["drizzle-kit", "push", "--force"], {
      cwd: process.cwd(),
      shell: true,
      encoding: "utf8",
      env: { ...process.env, DATABASE_PATH: templateDbPath },
    });
    if (push.status !== 0) {
      throw new Error(
        `drizzle-kit push failed: ${push.stdout}\n${push.stderr}`,
      );
    }
  }, 60_000);

  beforeEach(() => {
    const scratch = path.join(baseDir, `scratch-${seq++}.db`);
    fs.copyFileSync(templateDbPath, scratch);
    process.env.DATABASE_PATH = scratch;
  });

  afterEach(() => {
    for (const h of handles) {
      try {
        h.close();
      } catch {
        // already closed
      }
    }
    handles = [];
    process.env = { ...ORIGINAL_ENV };
  });

  afterAll(() => {
    fs.rmSync(baseDir, { recursive: true, force: true });
  });

  // 2026-11-23 is a Monday.
  const MON = "2026-11-23";
  const TUE = "2026-11-24";
  const WED = "2026-11-25";
  const THU = "2026-11-26";

  async function world() {
    vi.resetModules();
    const dbMod = await import("@/db");
    handles.push(dbMod.sqlite);
    const { db, schema } = dbMod;
    for (const name of ["Med-Surg", "ICU"]) {
      db.insert(schema.unit).values({ name }).run();
    }
    const person = (
      first: string,
      o: Partial<typeof schema.staff.$inferInsert> = {},
    ) =>
      db
        .insert(schema.staff)
        .values({
          firstName: first,
          lastName: "Tester",
          role: "RN",
          employmentType: "full_time",
          fte: 0.9,
          hireDate: "2020-01-01",
          icuCompetencyLevel: 3,
          homeUnit: "Med-Surg",
          hourlyRate: 40,
          ...o,
        })
        .returning()
        .get();
    const def = (
      unit: string,
      shiftType: "day" | "on_call" = "day",
      startTime = "07:00",
      countsTowardStaffing = shiftType !== "on_call",
    ) =>
      db
        .insert(schema.shiftDefinition)
        .values({
          name: shiftType === "day" ? `${unit} day ${startTime}` : "On call",
          shiftType,
          startTime,
          endTime: "19:00",
          durationHours: 12,
          unit,
          countsTowardStaffing,
        })
        .returning()
        .get();
    const sched = (unit: string, status: "draft" | "published" = "draft") =>
      db
        .insert(schema.schedule)
        .values({
          name: `${unit} test`,
          startDate: MON,
          endDate: "2026-12-06",
          unit,
          status,
        })
        .returning()
        .get();
    // One shift per (schedule, definition, date), as the schema requires.
    const shifts = new Map<string, typeof schema.shift.$inferSelect>();
    const mkShift = (scheduleId: string, defId: string, date: string) => {
      const key = `${scheduleId}|${defId}|${date}`;
      let row = shifts.get(key);
      if (!row) {
        row = db
          .insert(schema.shift)
          .values({ scheduleId, shiftDefinitionId: defId, date })
          .returning()
          .get();
        shifts.set(key, row);
      }
      return row;
    };
    const assign = (
      scheduleId: string,
      shiftId: string,
      staffId: string,
      status: "assigned" | "called_out" | "cancelled" | "swapped" = "assigned",
    ) =>
      db
        .insert(schema.assignment)
        .values({ scheduleId, shiftId, staffId, status })
        .returning()
        .get();
    return { ...dbMod, person, def, sched, mkShift, assign };
  }

  it("a schedule with no assignments costs nothing", async () => {
    const w = await world();
    const s = w.sched("Med-Surg");
    const { scheduleCost } = await import("@/lib/cost/schedule-cost");
    const c = scheduleCost(s.id);
    expect(c.total).toBe(0);
    expect(c.uncosted).toEqual({ staffCount: 0, hours: 0 });
  });

  it("costs working assignments; an on-call shift costs nothing; non-working statuses are left out", async () => {
    const w = await world();
    const ana = w.person("Ana");
    const s = w.sched("Med-Surg");
    const day = w.def("Med-Surg");
    const onCall = w.def("Med-Surg", "on_call", "19:00");
    w.assign(s.id, w.mkShift(s.id, day.id, MON).id, ana.id);
    w.assign(s.id, w.mkShift(s.id, day.id, TUE).id, ana.id, "called_out");
    w.assign(s.id, w.mkShift(s.id, day.id, WED).id, ana.id, "cancelled");
    w.assign(s.id, w.mkShift(s.id, onCall.id, THU).id, ana.id);
    const { scheduleCost } = await import("@/lib/cost/schedule-cost");
    const c = scheduleCost(s.id);
    expect(c.total).toBe(480);
    expect(c.costedHours).toBe(12);
  });

  it("a staff member with no rate is counted, inactive staff are still costed", async () => {
    const w = await world();
    const bo = w.person("Bo", { hourlyRate: null });
    const cy = w.person("Cy", { isActive: false, hourlyRate: 50 });
    const s = w.sched("Med-Surg");
    const day = w.def("Med-Surg");
    w.assign(s.id, w.mkShift(s.id, day.id, MON).id, bo.id);
    w.assign(s.id, w.mkShift(s.id, day.id, TUE).id, bo.id);
    w.assign(s.id, w.mkShift(s.id, day.id, MON).id, cy.id);
    const { scheduleCost } = await import("@/lib/cost/schedule-cost");
    const c = scheduleCost(s.id);
    expect(c.total).toBe(600);
    expect(c.uncosted).toEqual({ staffCount: 1, hours: 24 });
  });

  it("with rows, costs those pairs; a pair whose shift is gone is skipped", async () => {
    const w = await world();
    const ana = w.person("Ana");
    const bo = w.person("Bo", { employmentType: "per_diem", hourlyRate: 60 });
    const s = w.sched("Med-Surg");
    const day = w.def("Med-Surg");
    const m = w.mkShift(s.id, day.id, MON);
    const t = w.mkShift(s.id, day.id, TUE);
    w.assign(s.id, m.id, ana.id); // the live assignments differ from the rows
    const { scheduleCost } = await import("@/lib/cost/schedule-cost");
    const c = scheduleCost(s.id, [
      { shiftId: m.id, staffId: bo.id },
      { shiftId: t.id, staffId: bo.id },
      { shiftId: "gone", staffId: bo.id },
    ]);
    expect(c.total).toBe(1440);
    expect(c.byPayType.per_diem).toBe(1440);
    expect(c.costedHours).toBe(24);
  });

  it("36 h in another unit and one 12-hour shift here: 8 premium hours here, none in the other unit's cost", async () => {
    const w = await world();
    const ana = w.person("Ana");
    const msSched = w.sched("Med-Surg");
    const icuSched = w.sched("ICU");
    const msDef = w.def("Med-Surg");
    const icuDef = w.def("ICU");
    for (const d of [MON, TUE, WED]) {
      w.assign(icuSched.id, w.mkShift(icuSched.id, icuDef.id, d).id, ana.id);
    }
    w.assign(msSched.id, w.mkShift(msSched.id, msDef.id, THU).id, ana.id);

    const { scheduleCost } = await import("@/lib/cost/schedule-cost");
    const here = scheduleCost(msSched.id);
    expect(here.overtimeHours).toBe(8);
    expect(here.overtimePremium).toBe(160);
    expect(here.total).toBe(640); // 12 h straight + 8 premium hours; the 36 h are not costed here
    expect(here.overtimeHoursByShift.get(`${ana.id}|${THU}|07:00`)).toBe(8);

    const there = scheduleCost(icuSched.id);
    expect(there.overtimeHours).toBe(0);
    expect(there.overtimePremium).toBe(0);
    expect(there.total).toBe(1440);
    expect(there.overtimeHoursByShift.size).toBe(0);
  });

  it("an own on-call shift walks the week but costs nothing; flag and premium hours agree through recomputeOvertimeFlags", async () => {
    const w = await world();
    const ana = w.person("Ana");
    const s = w.sched("Med-Surg");
    const day = w.def("Med-Surg");
    const onCall = w.def("Med-Surg", "on_call", "07:00");
    w.assign(s.id, w.mkShift(s.id, onCall.id, MON).id, ana.id);
    for (const d of [TUE, WED, THU]) {
      w.assign(s.id, w.mkShift(s.id, day.id, d).id, ana.id);
    }
    const { scheduleCost } = await import("@/lib/cost/schedule-cost");
    const cost = scheduleCost(s.id);
    expect(cost.overtimeHoursByShift.get(`${ana.id}|${THU}|07:00`)).toBe(8);
    expect(cost.overtimePremium).toBe(160);
    expect(cost.total).toBe(1600);
    expect(cost.costedHours).toBe(36);
    expect(cost.uncosted).toEqual({ staffCount: 0, hours: 0 });

    // The snapshot path costs the same pairs the same way.
    const rows = w.db
      .select({
        shiftId: w.schema.assignment.shiftId,
        staffId: w.schema.assignment.staffId,
      })
      .from(w.schema.assignment)
      .all();
    expect(scheduleCost(s.id, rows).total).toBe(1600);

    // Flag <=> premium hours, every own shift (on-call included).
    const { eq } = await import("drizzle-orm");
    const { recomputeOvertimeFlags } =
      await import("@/lib/engine/scheduler/local-search");
    const { db, schema } = w;
    const drafts = db
      .select({
        staffId: schema.assignment.staffId,
        date: schema.shift.date,
        startTime: schema.shiftDefinition.startTime,
        endTime: schema.shiftDefinition.endTime,
        durationHours: schema.shiftDefinition.durationHours,
        shiftType: schema.shiftDefinition.shiftType,
        unit: schema.shiftDefinition.unit,
        shiftId: schema.assignment.shiftId,
      })
      .from(schema.assignment)
      .innerJoin(schema.shift, eq(schema.assignment.shiftId, schema.shift.id))
      .innerJoin(
        schema.shiftDefinition,
        eq(schema.shift.shiftDefinitionId, schema.shiftDefinition.id),
      )
      .all()
      .map((r) => ({
        ...r,
        isChargeNurse: false,
        isOvertime: false,
        isFloat: false,
        floatFromUnit: null,
      }));
    recomputeOvertimeFlags(drafts, []);
    expect(drafts.some((d) => d.isOvertime)).toBe(true);
    for (const d of drafts) {
      const premium =
        cost.overtimeHoursByShift.get(
          `${d.staffId}|${d.date}|${d.startTime}`,
        ) ?? 0;
      expect(premium > 0, `${d.date}`).toBe(d.isOvertime);
    }
  });

  it("a schedule whose only assignments are on-call costs $0 with no costed hours", async () => {
    const w = await world();
    const ana = w.person("Ana");
    const s = w.sched("Med-Surg");
    const onCall = w.def("Med-Surg", "on_call");
    w.assign(s.id, w.mkShift(s.id, onCall.id, MON).id, ana.id);
    const { scheduleCost } = await import("@/lib/cost/schedule-cost");
    const c = scheduleCost(s.id);
    expect(c.total).toBe(0);
    expect(c.costedHours).toBe(0);
    expect(c.uncosted).toEqual({ staffCount: 0, hours: 0 });
  });

  // 24 h of day shifts in the ICU, a 12 h on-call shift there on Wednesday, and
  // one 12 h day shift in Med-Surg on Thursday. An outside on-call row moves the
  // running total only when it counts toward staffing (as the overtime flag has it).
  it.each([
    [false, 0, 480],
    [true, 8, 640],
  ])(
    "an outside on-call row with countsTowardStaffing=%s: %s premium hours here",
    async (counts, premiumHours, total) => {
      const w = await world();
      const ana = w.person("Ana");
      const msSched = w.sched("Med-Surg");
      const icuSched = w.sched("ICU");
      const msDef = w.def("Med-Surg");
      const icuDef = w.def("ICU");
      const icuOnCall = w.def("ICU", "on_call", "07:00", counts);
      for (const d of [MON, TUE]) {
        w.assign(icuSched.id, w.mkShift(icuSched.id, icuDef.id, d).id, ana.id);
      }
      w.assign(
        icuSched.id,
        w.mkShift(icuSched.id, icuOnCall.id, WED).id,
        ana.id,
      );
      w.assign(msSched.id, w.mkShift(msSched.id, msDef.id, THU).id, ana.id);
      const { scheduleCost } = await import("@/lib/cost/schedule-cost");
      const c = scheduleCost(msSched.id);
      expect(c.overtimeHours).toBe(premiumHours);
      expect(c.total).toBe(total);
    },
  );

  it("GET /api/schedules/[id]/cost: the cost as JSON with the premium map as a plain object; 404 for an unknown schedule", async () => {
    const w = await world();
    const ana = w.person("Ana");
    const bo = w.person("Bo", { hourlyRate: null });
    const s = w.sched("Med-Surg");
    const day = w.def("Med-Surg");
    for (const d of [MON, TUE, WED, THU]) {
      w.assign(s.id, w.mkShift(s.id, day.id, d).id, ana.id);
    }
    w.assign(s.id, w.mkShift(s.id, day.id, MON).id, bo.id);
    const route = await import("@/app/api/schedules/[id]/cost/route");
    const call = (id: string) =>
      route.GET(new Request(`http://localhost/api/schedules/${id}/cost`), {
        params: Promise.resolve({ id }),
      });

    const res = await call(s.id);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({
      total: 2080,
      straightTime: 1920,
      overtimePremium: 160,
      overtimeHours: 8,
      costedHours: 48,
      uncosted: { staffCount: 1, hours: 12 },
    });
    expect(body.byPayType).toEqual({ regular: 2080, per_diem: 0, agency: 0 });
    expect(body.byRole).toEqual({ RN: 2080, LPN: 0, CNA: 0 });
    expect(body.byWeek).toHaveLength(1);
    expect(body.overtimeHoursByShift).toEqual({
      [`${ana.id}|${THU}|07:00`]: 8,
    });

    const missing = await call("no-such-schedule");
    expect(missing.status).toBe(404);
  });

  // A Thursday Med-Surg shift held by `Orig`, who calls out; `replacement` has
  // `priorDays` of 12-hour shifts earlier that week. The call-out is filled
  // through the route. The stored flag must agree with the cost: premium hours
  // on the filled shift exactly when the flag is set.
  async function fillCallout(
    w: Awaited<ReturnType<typeof world>>,
    replacementOver: Partial<typeof w.schema.staff.$inferInsert>,
    priorDays: string[],
    replacementSource: string,
  ) {
    const s = w.sched("Med-Surg");
    const day = w.def("Med-Surg");
    const orig = w.person("Orig");
    const replacement = w.person("Rep", replacementOver);
    const thu = w.mkShift(s.id, day.id, THU);
    const origAssignment = w.assign(s.id, thu.id, orig.id);
    for (const d of priorDays) {
      w.assign(s.id, w.mkShift(s.id, day.id, d).id, replacement.id);
    }
    // A per-diem nurse may cover only a date she offered.
    if (replacement.employmentType === "per_diem")
      w.db
        .insert(w.schema.prnAvailability)
        .values({
          staffId: replacement.id,
          scheduleId: s.id,
          availableDates: [THU],
        })
        .run();
    const c = w.db
      .insert(w.schema.callout)
      .values({
        assignmentId: origAssignment.id,
        staffId: orig.id,
        shiftId: thu.id,
        reason: "sick",
      })
      .returning()
      .get();
    const route = await import("@/app/api/callouts/[id]/route");
    const res = await route.PUT(
      new Request(`http://localhost/api/callouts/${c.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          replacementStaffId: replacement.id,
          replacementSource,
        }),
      }),
      { params: Promise.resolve({ id: c.id }) },
    );
    expect(res.status).toBe(200);
    const { and, eq } = await import("drizzle-orm");
    const filled = w.db
      .select()
      .from(w.schema.assignment)
      .where(
        and(
          eq(w.schema.assignment.shiftId, thu.id),
          eq(w.schema.assignment.staffId, replacement.id),
        ),
      )
      .get()!;
    const { scheduleCost } = await import("@/lib/cost/schedule-cost");
    const premium =
      scheduleCost(s.id).overtimeHoursByShift.get(
        `${replacement.id}|${THU}|07:00`,
      ) ?? 0;
    return { filled, premium };
  }

  it.each([
    ["a regular nurse at 24 h", {}, [MON, TUE], "overtime", false],
    ["a regular nurse at 36 h", {}, [MON, TUE, WED], "overtime", true],
    [
      "a regular nurse with 36 h on the days after (the later shift crosses 40)",
      {},
      ["2026-11-27", "2026-11-28", "2026-11-29"],
      "overtime",
      false,
    ],
    [
      "a per-diem nurse at 36 h",
      { employmentType: "per_diem" as const },
      [MON, TUE, WED],
      "per_diem",
      true,
    ],
  ])(
    "a call-out fill by %s sets the overtime flag from hours, and it agrees with the premium hours",
    async (_label, over, prior, source, expected) => {
      const w = await world();
      const { filled, premium } = await fillCallout(w, over, prior, source);
      expect(filled.isOvertime).toBe(expected);
      expect(premium > 0).toBe(filled.isOvertime);
    },
  );

  // ── A hand change re-flags the nurse's whole week from the cost rule ──────
  const FRI = "2026-11-27";
  const NEXT_MON = "2026-11-30";

  const jsonReq = (method: string, url: string, body?: unknown) =>
    new Request(`http://localhost${url}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  async function addByHand(
    w: Awaited<ReturnType<typeof world>>,
    scheduleId: string,
    shiftId: string,
    staffId: string,
  ) {
    const route = await import("@/app/api/schedules/[id]/assignments/route");
    const res = await route.POST(
      jsonReq("POST", `/api/schedules/${scheduleId}/assignments`, {
        shiftId,
        staffId,
      }),
      { params: Promise.resolve({ id: scheduleId }) },
    );
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(201);
    return (await res.json()) as { id: string };
  }

  async function removeByHand(assignmentId: string) {
    const route = await import("@/app/api/schedules/[id]/assignments/route");
    const res = await route.DELETE(
      jsonReq(
        "DELETE",
        `/api/schedules/x/assignments?assignmentId=${assignmentId}`,
      ),
    );
    expect(res.status).toBe(200);
  }

  async function flagOf(
    w: Awaited<ReturnType<typeof world>>,
    assignmentId: string,
  ) {
    const { eq } = await import("drizzle-orm");
    return w.db
      .select()
      .from(w.schema.assignment)
      .where(eq(w.schema.assignment.id, assignmentId))
      .get()!.isOvertime;
  }

  /** The coherence gate: every own working assignment's stored flag is "has premium hours". */
  async function expectCoherent(
    w: Awaited<ReturnType<typeof world>>,
    scheduleId: string,
    label: string,
  ) {
    const { eq } = await import("drizzle-orm");
    const { scheduleCost } = await import("@/lib/cost/schedule-cost");
    const { isWorkingStatus } = await import("@/lib/staffing/load");
    const cost = scheduleCost(scheduleId);
    const rows = w.db
      .select({
        staffId: w.schema.assignment.staffId,
        status: w.schema.assignment.status,
        isOvertime: w.schema.assignment.isOvertime,
        date: w.schema.shift.date,
        startTime: w.schema.shiftDefinition.startTime,
      })
      .from(w.schema.assignment)
      .innerJoin(
        w.schema.shift,
        eq(w.schema.assignment.shiftId, w.schema.shift.id),
      )
      .innerJoin(
        w.schema.shiftDefinition,
        eq(w.schema.shift.shiftDefinitionId, w.schema.shiftDefinition.id),
      )
      .where(eq(w.schema.assignment.scheduleId, scheduleId))
      .all()
      .filter((r) => isWorkingStatus(r.status));
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      const premium =
        cost.overtimeHoursByShift.get(
          `${r.staffId}|${r.date}|${r.startTime}`,
        ) ?? 0;
      expect(premium > 0, `${label}: ${r.date} ${r.startTime}`).toBe(
        r.isOvertime,
      );
    }
  }

  async function overtimeInstances(scheduleId: string) {
    const route = await import("@/app/api/analytics/route");
    const res = await route.GET(
      jsonReq("GET", `/api/analytics?scheduleId=${scheduleId}`),
    );
    const body = (await res.json()) as {
      complianceMetrics: { overtimeInstances: number };
    };
    return body.complianceMetrics.overtimeInstances;
  }

  it("assigning Monday to a nurse with Wed/Thu/Fri (36 h) flags Friday, not Monday; removing Monday clears Friday; analytics counts it", async () => {
    const w = await world();
    const ana = w.person("Ana");
    const s = w.sched("Med-Surg");
    const day = w.def("Med-Surg");
    for (const d of [WED, THU, FRI])
      w.assign(s.id, w.mkShift(s.id, day.id, d).id, ana.id);
    const mon = w.mkShift(s.id, day.id, MON);
    const friAssignment = w.db
      .select()
      .from(w.schema.assignment)
      .all()
      .find((a) => a.shiftId === w.mkShift(s.id, day.id, FRI).id)!;

    const monAssignment = await addByHand(w, s.id, mon.id, ana.id);
    expect(await flagOf(w, monAssignment.id)).toBe(false);
    expect(await flagOf(w, friAssignment.id)).toBe(true);
    await expectCoherent(w, s.id, "after assigning Monday");
    expect(await overtimeInstances(s.id)).toBe(1);

    await removeByHand(monAssignment.id);
    expect(await flagOf(w, friAssignment.id)).toBe(false);
    await expectCoherent(w, s.id, "after removing Monday");
    expect(await overtimeInstances(s.id)).toBe(0);
  });

  it("logging a call-out for her Wednesday clears the flag her Friday carried", async () => {
    const w = await world();
    const ana = w.person("Ana");
    const s = w.sched("Med-Surg");
    const day = w.def("Med-Surg");
    const rows = [MON, WED, THU, FRI].map((d) => {
      const sh = w.mkShift(s.id, day.id, d);
      return { sh, a: w.assign(s.id, sh.id, ana.id) };
    });
    const [, wed, , fri] = rows;
    // Stored as generation would have it: Friday crosses 40 (Mon, Wed, Thu = 36).
    w.db
      .update(w.schema.assignment)
      .set({ isOvertime: true })
      .where((await import("drizzle-orm")).eq(w.schema.assignment.id, fri.a.id))
      .run();
    await expectCoherent(w, s.id, "before the call-out");

    const route = await import("@/app/api/callouts/route");
    const res = await route.POST(
      jsonReq("POST", "/api/callouts", {
        assignmentId: wed.a.id,
        shiftId: wed.sh.id,
        staffId: ana.id,
        reason: "sick",
      }),
    );
    expect(res.status).toBeLessThan(300);
    expect(await flagOf(w, fri.a.id)).toBe(false);
    await expectCoherent(w, s.id, "after the call-out");
  });

  it("a called-out shift does not keep its own overtime flag, after the call-out or after a removal by hand", async () => {
    const w = await world();
    const ana = w.person("Ana");
    const s = w.sched("Med-Surg");
    const day = w.def("Med-Surg");
    const [mon, , , fri] = [MON, WED, THU, FRI].map((d) => {
      const sh = w.mkShift(s.id, day.id, d);
      return { sh, a: w.assign(s.id, sh.id, ana.id) };
    });
    const { eq } = await import("drizzle-orm");
    const flagFriday = () =>
      w.db
        .update(w.schema.assignment)
        .set({ isOvertime: true })
        .where(eq(w.schema.assignment.id, fri.a.id))
        .run();
    flagFriday();
    const route = await import("@/app/api/callouts/route");
    const res = await route.POST(
      jsonReq("POST", "/api/callouts", {
        assignmentId: fri.a.id,
        shiftId: fri.sh.id,
        staffId: ana.id,
        reason: "sick",
      }),
    );
    expect(res.status).toBeLessThan(300);
    expect(await flagOf(w, fri.a.id)).toBe(false);

    // A stale flag stored before 1.32.1 goes at the next change in her week.
    flagFriday();
    await removeByHand(mon.a.id);
    expect(await flagOf(w, fri.a.id)).toBe(false);
    await expectCoherent(w, s.id, "after the removal");
  });

  it("a fill on the same date after an earlier 4 h shift, when she is at 36 h, is flagged", async () => {
    const w = await world();
    const ana = w.person("Ana");
    const s = w.sched("Med-Surg");
    const day = w.def("Med-Surg");
    for (const d of [MON, TUE, WED])
      w.assign(s.id, w.mkShift(s.id, day.id, d).id, ana.id);
    const short = w.db
      .insert(w.schema.shiftDefinition)
      .values({
        name: "Short",
        shiftType: "day",
        startTime: "07:00",
        endTime: "11:00",
        durationHours: 4,
        unit: "Med-Surg",
      })
      .returning()
      .get();
    const evening = w.db
      .insert(w.schema.shiftDefinition)
      .values({
        name: "Evening",
        shiftType: "evening",
        startTime: "21:00",
        endTime: "09:00",
        durationHours: 12,
        unit: "Med-Surg",
      })
      .returning()
      .get();
    const shortAssignment = w.assign(
      s.id,
      w.mkShift(s.id, short.id, THU).id,
      ana.id,
    );
    const fill = await addByHand(
      w,
      s.id,
      w.mkShift(s.id, evening.id, THU).id,
      ana.id,
    );
    // 36 h + the 4 h shift = 40: the 4 h shift is not overtime, the fill is.
    expect(await flagOf(w, shortAssignment.id)).toBe(false);
    expect(await flagOf(w, fill.id)).toBe(true);
    await expectCoherent(w, s.id, "same-date fill");
  });

  it("36 h in the other unit's schedule and a fill here: flagged here, and the other schedule's marks put right too", async () => {
    const w = await world();
    const ana = w.person("Ana");
    const msSched = w.sched("Med-Surg");
    const icuSched = w.sched("ICU");
    const msDef = w.def("Med-Surg");
    const icuDef = w.def("ICU");
    const icuRows = [MON, TUE, WED].map((d) =>
      w.assign(icuSched.id, w.mkShift(icuSched.id, icuDef.id, d).id, ana.id),
    );
    // An old mark in the other schedule: since 1.32.2 a hand change re-marks the
    // nurse's week in every schedule she has, so it goes.
    w.db
      .update(w.schema.assignment)
      .set({ isOvertime: true })
      .where(
        (await import("drizzle-orm")).eq(w.schema.assignment.id, icuRows[0].id),
      )
      .run();
    const fill = await addByHand(
      w,
      msSched.id,
      w.mkShift(msSched.id, msDef.id, THU).id,
      ana.id,
    );
    expect(await flagOf(w, fill.id)).toBe(true);
    expect(await flagOf(w, icuRows[0].id)).toBe(false);
    expect(await flagOf(w, icuRows[1].id)).toBe(false);
    expect(await flagOf(w, icuRows[2].id)).toBe(false);
    await expectCoherent(w, msSched.id, "cross-unit fill");
  });

  it("never changes another nurse's flags or another week's", async () => {
    const w = await world();
    const ana = w.person("Ana");
    const bo = w.person("Bo");
    const s = w.sched("Med-Surg");
    const day = w.def("Med-Surg");
    for (const d of [TUE, WED, THU, FRI])
      w.assign(s.id, w.mkShift(s.id, day.id, d).id, ana.id);
    // Wrong stored flags on purpose: Bo in the same week, Ana the week after.
    const boRow = w.assign(s.id, w.mkShift(s.id, day.id, WED).id, bo.id);
    const nextWeek = w.assign(
      s.id,
      w.mkShift(s.id, day.id, NEXT_MON).id,
      ana.id,
    );
    const { eq } = await import("drizzle-orm");
    for (const a of [boRow, nextWeek])
      w.db
        .update(w.schema.assignment)
        .set({ isOvertime: true })
        .where(eq(w.schema.assignment.id, a.id))
        .run();
    const mon = await addByHand(
      w,
      s.id,
      w.mkShift(s.id, day.id, MON).id,
      ana.id,
    );
    expect(await flagOf(w, mon.id)).toBe(false); // Mon first; Fri is the 5th shift
    expect(await flagOf(w, boRow.id)).toBe(true);
    expect(await flagOf(w, nextWeek.id)).toBe(true);
  });

  it("coherence: the generator's flag and the cost rule agree, on drafts built for this cross-unit case", async () => {
    const w = await world();
    const ana = w.person("Ana"); // 36 h in the ICU, a 4th shift in Med-Surg
    const bo = w.person("Bo"); // four shifts in Med-Surg alone
    const msSched = w.sched("Med-Surg");
    const icuSched = w.sched("ICU");
    const msDef = w.def("Med-Surg");
    const icuDef = w.def("ICU");
    for (const d of [MON, TUE, WED]) {
      w.assign(icuSched.id, w.mkShift(icuSched.id, icuDef.id, d).id, ana.id);
    }
    for (const d of [MON, TUE, WED, THU]) {
      w.assign(msSched.id, w.mkShift(msSched.id, msDef.id, d).id, bo.id);
    }
    w.assign(msSched.id, w.mkShift(msSched.id, msDef.id, THU).id, ana.id);

    const { eq } = await import("drizzle-orm");
    const { loadOutsideAssignments, outsideAssignmentDrafts } =
      await import("@/lib/staffing/outside-assignments");
    const { recomputeOvertimeFlags } =
      await import("@/lib/engine/scheduler/local-search");
    const { scheduleCost } = await import("@/lib/cost/schedule-cost");
    const { db, schema } = w;

    const rows = db
      .select({
        staffId: schema.assignment.staffId,
        date: schema.shift.date,
        startTime: schema.shiftDefinition.startTime,
        endTime: schema.shiftDefinition.endTime,
        durationHours: schema.shiftDefinition.durationHours,
        shiftType: schema.shiftDefinition.shiftType,
        unit: schema.shiftDefinition.unit,
        shiftId: schema.assignment.shiftId,
      })
      .from(schema.assignment)
      .innerJoin(schema.shift, eq(schema.assignment.shiftId, schema.shift.id))
      .innerJoin(
        schema.shiftDefinition,
        eq(schema.shift.shiftDefinitionId, schema.shiftDefinition.id),
      )
      .where(eq(schema.assignment.scheduleId, msSched.id))
      .all();
    const drafts = rows.map((r) => ({
      ...r,
      isChargeNurse: false,
      isOvertime: false,
      isFloat: false,
      floatFromUnit: null,
    }));
    recomputeOvertimeFlags(
      drafts,
      outsideAssignmentDrafts(loadOutsideAssignments(msSched)),
    );
    expect(drafts.some((d) => d.isOvertime)).toBe(true);

    const cost = scheduleCost(msSched.id);
    for (const d of drafts) {
      const premium =
        cost.overtimeHoursByShift.get(
          `${d.staffId}|${d.date}|${d.startTime}`,
        ) ?? 0;
      expect(premium > 0, `${d.staffId} ${d.date}`).toBe(d.isOvertime);
    }
  });
});

// ---------------------------------------------------------------------------
// The generated two-unit sample.
// ---------------------------------------------------------------------------

describe("the cost rule and the generator's overtime flag agree on the sample", () => {
  useScratchDatabase();

  it("for each unit, an own assignment has premium hours exactly when isOvertime is set", async () => {
    const [medSurg, icu] = await importAndGenerateUnits(
      buildSampleWorkbook(TODAY),
      ["Med-Surg", "ICU"],
      1,
    );
    const { scheduleCost } = await import("@/lib/cost/schedule-cost");
    const { db, schema } = await import("@/db");
    const { eq } = await import("drizzle-orm");
    trackHandle((await import("@/db")).sqlite);

    const report: string[] = [];
    for (const g of [medSurg, icu]) {
      const cost = scheduleCost(g.scheduleId);
      const shiftInfo = new Map(
        db
          .select({
            id: schema.shift.id,
            date: schema.shift.date,
            startTime: schema.shiftDefinition.startTime,
          })
          .from(schema.shift)
          .innerJoin(
            schema.shiftDefinition,
            eq(schema.shift.shiftDefinitionId, schema.shiftDefinition.id),
          )
          .where(eq(schema.shift.scheduleId, g.scheduleId))
          .all()
          .map((r) => [r.id, r]),
      );
      let flagged = 0;
      for (const a of g.working) {
        const sh = shiftInfo.get(a.shiftId)!;
        const premium =
          cost.overtimeHoursByShift.get(
            `${a.staffId}|${sh.date}|${sh.startTime}`,
          ) ?? 0;
        expect(premium > 0, `${g.unit} ${a.staffId} ${sh.date}`).toBe(
          a.isOvertime,
        );
        if (a.isOvertime) flagged++;
      }
      expect(cost.total, g.unit).toBeGreaterThan(0);
      for (const n of [cost.total, cost.straightTime, cost.overtimePremium]) {
        expect(Number.isFinite(n)).toBe(true);
      }
      report.push(
        `${g.unit}: ${JSON.stringify({
          total: cost.total,
          straightTime: cost.straightTime,
          overtimePremium: cost.overtimePremium,
          overtimeHours: cost.overtimeHours,
          byPayType: cost.byPayType,
          byRole: cost.byRole,
          costedHours: cost.costedHours,
          uncosted: cost.uncosted,
          flaggedOwnAssignments: flagged,
        })}`,
      );
    }
    console.log(
      `sample cost (seed 1, TODAY ${TODAY.toISOString()}):\n${report.join("\n")}`,
    );
  });
});

describe("who may fetch the cost", () => {
  it("a nurse is refused the cost route; a manager is allowed", () => {
    expect(authorize("/api/schedules/sched-1/cost", "GET", "nurse")).toBe(
      "deny",
    );
    expect(authorize("/api/schedules/sched-1/cost", "GET", "manager")).toBe(
      "allow",
    );
    // The schedule route itself left the nurse allow-list in 1.23.2.
    expect(authorize("/api/schedules/sched-1", "GET", "nurse")).toBe("deny");
  });
});
