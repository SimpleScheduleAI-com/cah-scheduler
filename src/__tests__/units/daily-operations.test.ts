/**
 * The unit gate and outside assignments in daily operations: the assignment
 * dialog's list, manual assignment, callout and open-shift candidates, swap
 * approval, schedule creation, and the staff / dashboard guard for a nurse who
 * can be scheduled nowhere.
 *
 * Scratch database, two units (Med-Surg and ICU), hand-built schedules. Same
 * scratch-DB pattern as src/__tests__/engine/outside-assignments.test.ts.
 *
 * Week used: Monday 2026-03-02 to Sunday 2026-03-08.
 */
import { formatDateAs } from "@/lib/date/display";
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
import { useSwapClock } from "../helpers/swap-flow";

vi.setConfig({ testTimeout: 60_000 });

const ORIGINAL_ENV = { ...process.env };

let baseDir: string;
let templateDbPath: string;
let scratchDbPath: string;
let testSeq = 0;
let openHandles: import("better-sqlite3").Database[] = [];

beforeAll(() => {
  baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "daily-ops-test-"));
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

const MON = "2026-03-02";
const TUE = "2026-03-03";
const WED = "2026-03-04";
const THU = "2026-03-05";
const FRI = "2026-03-06";
const SUN = "2026-03-08";

type Status = "draft" | "published" | "archived";
type AStatus = "assigned" | "cancelled" | "called_out" | "swapped";

/** Two units, their day and night definitions, and the helpers to build up. */
async function world() {
  vi.resetModules();
  const dbMod = await import("@/db");
  const schema = await import("@/db/schema");
  openHandles.push(dbMod.sqlite);
  const { db } = dbMod;

  db.insert(schema.unit)
    .values([
      { name: "Med-Surg", minStaffDay: 1, minStaffNight: 1 },
      { name: "ICU", minStaffDay: 1, minStaffNight: 1 },
    ])
    .run();

  const def = (id: string, name: string, unit: string, night = false) =>
    db
      .insert(schema.shiftDefinition)
      .values({
        id,
        name,
        shiftType: night ? "night" : "day",
        startTime: night ? "19:00" : "07:00",
        endTime: night ? "07:00" : "19:00",
        durationHours: 12,
        unit,
        requiredStaffCount: 1,
      })
      .run();
  def("ms-day", "Day Shift", "Med-Surg");
  def("ms-night", "Night Shift", "Med-Surg", true);
  def("icu-day", "Day Shift", "ICU");
  def("icu-night", "Night Shift", "ICU", true);

  const sched = (
    id: string,
    unit: string,
    status: Status = "draft",
    startDate = MON,
    endDate = SUN,
  ) =>
    db
      .insert(schema.schedule)
      .values({ id, name: id, startDate, endDate, unit, status })
      .run();

  let shiftSeq = 0;
  const addShift = (scheduleId: string, defId: string, date: string) => {
    const id = `sh${shiftSeq++}`;
    db.insert(schema.shift)
      .values({ id, scheduleId, shiftDefinitionId: defId, date })
      .run();
    return id;
  };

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
        icuCompetencyLevel: 3,
        ...over,
      })
      .run();

  const give = (
    staffId: string,
    shiftId: string,
    scheduleId: string,
    status: AStatus = "assigned",
  ) => {
    const id = `as-${staffId}-${shiftId}`;
    db.insert(schema.assignment)
      .values({ id, scheduleId, shiftId, staffId, status })
      .run();
    return id;
  };

  return { db, schema, sched, addShift, person, give };
}

const json = (method: string, url: string, body?: unknown) =>
  new Request(`http://localhost${url}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

async function eligibleList(shiftId: string, scheduleId: string) {
  const route = await import("@/app/api/shifts/[id]/eligible-staff/route");
  const res = await route.GET(
    json(
      "GET",
      `/api/shifts/${shiftId}/eligible-staff?scheduleId=${scheduleId}`,
    ),
    { params: Promise.resolve({ id: shiftId }) },
  );
  expect(res.status).toBe(200);
  return (await res.json()) as Array<{
    id: string;
    eligible: boolean;
    ineligibleReasons: string[];
    weeklyHours: number;
    wouldCauseOT: boolean;
  }>;
}

// ─── 1. The assignment dialog ──────────────────────────────────────────────

describe("assignment dialog list (eligible-staff)", () => {
  it("lists a nurse who is not trained for the shift's unit as unavailable with `not trained for <Unit>`", async () => {
    const w = await world();
    w.sched("ms", "Med-Surg");
    const shiftId = w.addShift("ms", "ms-day", WED);
    w.person("home");
    w.person("icuOnly", { homeUnit: "ICU" });
    w.person("crossed", { homeUnit: "ICU", crossTrainedUnits: ["Med-Surg"] });
    w.person("agency", { employmentType: "agency", homeUnit: null });

    const list = await eligibleList(shiftId, "ms");
    const by = (id: string) => list.find((r) => r.id === id)!;
    expect(by("home").eligible).toBe(true);
    expect(by("crossed").eligible).toBe(true);
    expect(by("agency").eligible).toBe(true);
    expect(by("icuOnly").eligible).toBe(false);
    expect(by("icuOnly").ineligibleReasons).toEqual([
      "not trained for Med-Surg",
    ]);
  });

  it("lists a nurse working another unit's overlapping shift with that shift and its schedule named (and not as the generic overlap)", async () => {
    const w = await world();
    w.sched("ms", "Med-Surg");
    w.sched("icu", "ICU");
    const msDay = w.addShift("ms", "ms-day", WED);
    const icuDay = w.addShift("icu", "icu-day", WED);
    w.person("float", { homeUnit: "ICU", crossTrainedUnits: ["Med-Surg"] });
    w.give("float", icuDay, "icu");

    const row = (await eligibleList(msDay, "ms")).find(
      (r) => r.id === "float",
    )!;
    expect(row.eligible).toBe(false);
    expect(row.ineligibleReasons).toEqual([
      `already working ICU Day Shift on ${formatDateAs(WED, "EEE, MMM d")}, in "icu"`,
    ]);
  });

  it("names the other unit in the rest wording when its shift breaks the 10 hours", async () => {
    const w = await world();
    w.sched("ms", "Med-Surg");
    w.sched("icu", "ICU");
    const msDay = w.addShift("ms", "ms-day", WED);
    const icuNight = w.addShift("icu", "icu-night", TUE);
    w.person("float", { homeUnit: "ICU", crossTrainedUnits: ["Med-Surg"] });
    w.give("float", icuNight, "icu");

    const row = (await eligibleList(msDay, "ms")).find(
      (r) => r.id === "float",
    )!;
    expect(row.eligible).toBe(false);
    expect(row.ineligibleReasons).toEqual([
      `not enough rest: 0 h after working ICU Night Shift on ${formatDateAs(TUE, "EEE, MMM d")}, in "icu", 10 h needed`,
    ]);
  });

  it("counts hours held in the other unit's schedule toward this week and overtime", async () => {
    const w = await world();
    w.sched("ms", "Med-Surg");
    w.sched("icu", "ICU");
    const msFri = w.addShift("ms", "ms-day", FRI);
    w.person("float", { homeUnit: "Med-Surg", crossTrainedUnits: ["ICU"] });
    for (const d of [MON, TUE, WED, THU]) {
      w.give("float", w.addShift("icu", "icu-day", d), "icu");
    }

    const row = (await eligibleList(msFri, "ms")).find(
      (r) => r.id === "float",
    )!;
    expect(row.weeklyHours).toBe(48);
    expect(row.wouldCauseOT).toBe(true);
  });

  it("a cancelled or called-out shift in the other unit blocks nothing", async () => {
    const w = await world();
    w.sched("ms", "Med-Surg");
    w.sched("icu", "ICU");
    const msDay = w.addShift("ms", "ms-day", WED);
    w.person("float", { homeUnit: "ICU", crossTrainedUnits: ["Med-Surg"] });
    w.give("float", w.addShift("icu", "icu-day", WED), "icu", "called_out");

    const row = (await eligibleList(msDay, "ms")).find(
      (r) => r.id === "float",
    )!;
    expect(row.eligible).toBe(true);
  });
});

describe("assigning by hand (POST /api/schedules/[id]/assignments)", () => {
  async function post(scheduleId: string, shiftId: string, staffId: string) {
    const route = await import("@/app/api/schedules/[id]/assignments/route");
    return route.POST(
      json("POST", `/api/schedules/${scheduleId}/assignments`, {
        shiftId,
        staffId,
      }),
      { params: Promise.resolve({ id: scheduleId }) },
    );
  }

  it("refuses a nurse who is not trained for the shift's unit with 400 `not trained for <Unit>` and writes nothing", async () => {
    const w = await world();
    w.sched("icu", "ICU");
    const shiftId = w.addShift("icu", "icu-day", WED);
    w.person("home"); // Med-Surg, not cross-trained

    const res = await post("icu", shiftId, "home");
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "not trained for ICU" });
    expect(w.db.select().from(w.schema.assignment).all()).toHaveLength(0);
  });

  it("allows a cross-trained nurse, and agency staff with no home unit", async () => {
    const w = await world();
    w.sched("icu", "ICU");
    const shiftId = w.addShift("icu", "icu-day", WED);
    w.person("crossed", { crossTrainedUnits: ["ICU"] });
    w.person("agency", { employmentType: "agency", homeUnit: null });

    expect((await post("icu", shiftId, "crossed")).status).toBe(201);
    expect((await post("icu", shiftId, "agency")).status).toBe(201);
  });

  it("resolves a home unit stored in another case against the unit table", async () => {
    const w = await world();
    w.sched("icu", "ICU");
    const shiftId = w.addShift("icu", "icu-day", WED);
    w.person("lower", { homeUnit: "icu" });
    expect((await post("icu", shiftId, "lower")).status).toBe(201);
  });
});

// ─── 2. Callout and open-shift candidates ──────────────────────────────────

describe("callout candidates (getEscalationOptions)", () => {
  async function options(shiftId: string, calledOut: string) {
    const { getEscalationOptions } = await import("@/lib/callout/escalation");
    return getEscalationOptions(shiftId, calledOut);
  }

  it("an unqualified nurse does not appear at all; a cross-trained nurse and agency staff do", async () => {
    const w = await world();
    w.sched("ms", "Med-Surg");
    const shiftId = w.addShift("ms", "ms-day", WED);
    w.person("out");
    w.give("out", shiftId, "ms");
    w.person("icuOnly", { homeUnit: "ICU" });
    w.person("crossed", { homeUnit: "ICU", crossTrainedUnits: ["Med-Surg"] });
    w.person("agency", { employmentType: "agency", homeUnit: null });

    const ids = (await options(shiftId, "out")).map((c) => c.staffId);
    expect(ids).toContain("crossed");
    expect(ids).toContain("agency");
    expect(ids).not.toContain("icuOnly");
  });

  it("another unit's shift on the same day makes her unavailable, and its hours count this week", async () => {
    const w = await world();
    w.sched("ms", "Med-Surg");
    w.sched("icu", "ICU");
    const shiftId = w.addShift("ms", "ms-day", WED);
    w.person("out");
    w.give("out", shiftId, "ms");
    w.person("float", { homeUnit: "Med-Surg", crossTrainedUnits: ["ICU"] });
    w.give("float", w.addShift("icu", "icu-day", WED), "icu");

    const c = (await options(shiftId, "out")).find(
      (x) => x.staffId === "float",
    )!;
    expect(c.isAvailable).toBe(false);
    expect(c.hoursThisWeek).toBe(12);
  });

  it("another unit's night shift the evening before breaks the rest and makes her ineligible", async () => {
    const w = await world();
    w.sched("ms", "Med-Surg");
    w.sched("icu", "ICU");
    const shiftId = w.addShift("ms", "ms-day", WED);
    w.person("out");
    w.give("out", shiftId, "ms");
    w.person("float", { homeUnit: "Med-Surg", crossTrainedUnits: ["ICU"] });
    w.give("float", w.addShift("icu", "icu-night", TUE), "icu");

    const c = (await options(shiftId, "out")).find(
      (x) => x.staffId === "float",
    )!;
    expect(c.isEligible).toBe(false);
    expect(c.ineligibilityReasons).toEqual([
      'Works the night before; only 0h rest before this shift, after ICU Night Shift on Tue, Mar 3, in "icu"',
    ]);
  });

  it("hours held in the other unit make the shift overtime", async () => {
    const w = await world();
    w.sched("ms", "Med-Surg");
    w.sched("icu", "ICU");
    const shiftId = w.addShift("ms", "ms-day", FRI);
    w.person("out");
    w.give("out", shiftId, "ms");
    w.person("float", { homeUnit: "Med-Surg", crossTrainedUnits: ["ICU"] });
    for (const d of [MON, TUE, WED, THU]) {
      w.give("float", w.addShift("icu", "icu-day", d), "icu");
    }

    const c = (await options(shiftId, "out")).find(
      (x) => x.staffId === "float",
    )!;
    expect(c.hoursThisWeek).toBe(48);
    expect(c.wouldBeOvertime).toBe(true);
  });
});

describe("open-shift candidates (findCandidatesForShift)", () => {
  async function candidates(shiftId: string, excluded?: string) {
    const { findCandidatesForShift } =
      await import("@/lib/coverage/find-candidates");
    return (await findCandidatesForShift(shiftId, excluded, Infinity))
      .candidates;
  }

  it("only staff qualified for the unit appear, in every source tier", async () => {
    const w = await world();
    w.sched("ms", "Med-Surg");
    const shiftId = w.addShift("ms", "ms-day", WED);
    w.person("floatYes", {
      employmentType: "float",
      homeUnit: null,
      crossTrainedUnits: ["Med-Surg"],
    });
    w.person("floatNo", { employmentType: "float", homeUnit: "ICU" });
    w.person("fullNo", { homeUnit: "ICU" });
    w.person("fullYes", { homeUnit: "ICU", crossTrainedUnits: ["Med-Surg"] });
    w.person("prnNo", { employmentType: "per_diem", homeUnit: "ICU" });
    w.person("prnYes", { employmentType: "per_diem" });
    w.db
      .insert(w.schema.prnAvailability)
      .values([
        { staffId: "prnNo", scheduleId: "ms", availableDates: [WED] },
        { staffId: "prnYes", scheduleId: "ms", availableDates: [WED] },
      ])
      .run();

    const ids = (await candidates(shiftId)).map((c) => c.staffId);
    for (const yes of ["floatYes", "fullYes", "prnYes"])
      expect(ids).toContain(yes);
    for (const no of ["floatNo", "fullNo", "prnNo"])
      expect(ids).not.toContain(no);
  });

  it("compares the home unit as the context does: a home unit stored as `icu` is at home in ICU", async () => {
    const w = await world();
    w.sched("icu", "ICU");
    const shiftId = w.addShift("icu", "icu-day", WED);
    w.person("lower", { employmentType: "float", homeUnit: "icu" });

    const c = (await candidates(shiftId)).find((x) => x.staffId === "lower")!;
    expect(c).toBeDefined();
    expect(c.reasons).toContain("Home unit is ICU");
  });

  it("another unit's shift on the same day, or the night before, takes her out; its hours count and make overtime", async () => {
    const w = await world();
    w.sched("ms", "Med-Surg");
    w.sched("icu", "ICU");
    const shiftId = w.addShift("ms", "ms-day", FRI);
    w.person("busy", { homeUnit: "Med-Surg", crossTrainedUnits: ["ICU"] });
    w.give("busy", w.addShift("icu", "icu-day", FRI), "icu");
    w.person("tired", { homeUnit: "Med-Surg", crossTrainedUnits: ["ICU"] });
    w.give("tired", w.addShift("icu", "icu-night", THU), "icu");
    w.person("loaded", { homeUnit: "Med-Surg", crossTrainedUnits: ["ICU"] });
    for (const d of [MON, TUE, WED, THU]) {
      w.give("loaded", w.addShift("icu", "icu-day", d), "icu");
    }

    const list = await candidates(shiftId);
    expect(list.map((c) => c.staffId)).not.toContain("busy");
    expect(list.map((c) => c.staffId)).not.toContain("tired");
    const loaded = list.find((c) => c.staffId === "loaded")!;
    expect(loaded.hoursThisWeek).toBe(48);
    expect(loaded.isOvertime).toBe(true);
  });
});

// ─── 3. Swaps ──────────────────────────────────────────────────────────────

describe("callout fill and open-shift fills check unit training", () => {
  // A Med-Surg shift Wednesday held by `out`, who has called out.
  async function fixture() {
    const w = await world();
    w.sched("ms", "Med-Surg");
    const shiftId = w.addShift("ms", "ms-day", WED);
    w.person("out");
    const assignmentId = w.give("out", shiftId, "ms");
    w.person("icuOnly", { homeUnit: "ICU" });
    w.person("crossed", { homeUnit: "ICU", crossTrainedUnits: ["Med-Surg"] });
    w.person("agency", { employmentType: "agency", homeUnit: null });
    return { w, shiftId, assignmentId };
  }
  const idCtx = (id: string) => ({ params: Promise.resolve({ id }) });

  it("the place check: a nurse not trained for the unit is refused for that; cross-trained and agency are not", async () => {
    const { shiftId } = await fixture();
    const { placeCheckFor } = await import("@/lib/coverage/place-check");
    const place = placeCheckFor(shiftId, "out")!;
    expect(place.check("icuOnly").blocks).toEqual([{ rule: "unit" }]);
    expect(place.check("crossed").allowed).toBe(true);
    expect(place.check("agency").allowed).toBe(true);
  });

  async function calloutFill(staffId: string) {
    const { w, shiftId, assignmentId } = await fixture();
    const c = w.db
      .insert(w.schema.callout)
      .values({ assignmentId, staffId: "out", shiftId, reason: "sick" })
      .returning()
      .get();
    const route = await import("@/app/api/callouts/[id]/route");
    const res = await route.PUT(
      json("PUT", `/api/callouts/${c.id}`, {
        replacementStaffId: staffId,
        replacementSource: "float",
      }),
      idCtx(c.id),
    );
    return { w, shiftId, res };
  }

  it("the callout fill refuses a nurse not trained for the unit with 422 and writes nothing", async () => {
    const { w, shiftId, res } = await calloutFill("icuOnly");
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: string }).error).toContain(
      "not trained for Med-Surg",
    );
    const rows = w.db.select().from(w.schema.assignment).all();
    expect(rows.filter((r) => r.shiftId === shiftId)).toHaveLength(1);
    expect(rows.find((r) => r.staffId === "icuOnly")).toBeUndefined();
  });

  it("the callout fill accepts a cross-trained nurse", async () => {
    const { res } = await calloutFill("crossed");
    expect(res.status).toBe(200);
  });

  async function openShiftAction(action: "approve" | "fill", staffId: string) {
    const { w, shiftId, assignmentId } = await fixture();
    const o = w.db
      .insert(w.schema.openShift)
      .values({
        shiftId,
        originalStaffId: "out",
        originalAssignmentId: assignmentId,
        reason: "callout",
        status: "pending_approval",
        recommendations: [],
      })
      .returning()
      .get();
    const route = await import("@/app/api/open-shifts/[id]/route");
    const res = await route.PUT(
      json(
        "PUT",
        `/api/open-shifts/${o.id}`,
        action === "approve"
          ? { action, selectedStaffId: staffId, source: "overtime" }
          : { action, filledByStaffId: staffId },
      ),
      idCtx(o.id),
    );
    return { w, res };
  }

  it.each(["approve", "fill"] as const)(
    "open-shift %s refuses a nurse not trained for the unit with 422 and writes nothing",
    async (action) => {
      const { w, res } = await openShiftAction(action, "icuOnly");
      expect(res.status).toBe(422);
      expect(((await res.json()) as { error: string }).error).toContain(
        "not trained for Med-Surg",
      );
      expect(
        w.db
          .select()
          .from(w.schema.assignment)
          .all()
          .find((r) => r.staffId === "icuOnly"),
      ).toBeUndefined();
    },
  );

  it.each(["approve", "fill"] as const)(
    "open-shift %s accepts a cross-trained nurse",
    async (action) => {
      const { res } = await openShiftAction(action, "crossed");
      expect(res.status).toBe(200);
    },
  );
});

describe("swap approval", () => {
  // The shifts are in March 2026: a swap of one that is over is refused (1.37.3).
  useSwapClock();
  /** A on a Med-Surg Wednesday day shift, B on an ICU Wednesday day shift. */
  // A swap reaches the rules once the colleague has agreed (v1.32.11).
  const COLLEAGUE_AGREED = "Accepted by target nurse on 2027-01-01";

  async function crossUnitSwap(opts: {
    aUnits?: Partial<typeof import("@/db/schema").staff.$inferInsert>;
    bUnits?: Partial<typeof import("@/db/schema").staff.$inferInsert>;
  }) {
    const w = await world();
    w.sched("ms", "Med-Surg");
    w.sched("icu", "ICU");
    const msDay = w.addShift("ms", "ms-day", WED);
    const icuDay = w.addShift("icu", "icu-day", WED);
    w.person("A", { homeUnit: "Med-Surg", ...opts.aUnits });
    w.person("B", { homeUnit: "ICU", ...opts.bUnits });
    const aAssign = w.give("A", msDay, "ms");
    const bAssign = w.give("B", icuDay, "icu");
    const swap = w.db
      .insert(w.schema.shiftSwapRequest)
      .values({
        requestingAssignmentId: aAssign,
        requestingStaffId: "A",
        targetAssignmentId: bAssign,
        targetStaffId: "B",
        validationNotes: COLLEAGUE_AGREED,
      })
      .returning()
      .get();
    return { w, swap, aAssign, bAssign };
  }

  async function approve(swapId: string) {
    const route = await import("@/app/api/swap-requests/[id]/route");
    return route.PUT(
      json("PUT", `/api/swap-requests/${swapId}`, { status: "approved" }),
      {
        params: Promise.resolve({ id: swapId }),
      },
    );
  }

  it("is refused, with the reason, when either nurse is not trained for the unit she would move into", async () => {
    const { swap, w, aAssign } = await crossUnitSwap({});
    const res = await approve(swap.id);
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.error).toBe("Swap violates hard scheduling rules");
    const rules = body.violations.map(
      (v: { ruleId: string; staffName: string; description: string }) =>
        v.ruleId,
    );
    expect(
      rules.filter((r: string) => r === "unit-qualification"),
    ).toHaveLength(2);
    expect(body.violations[0].description).toContain("is not trained for ICU");
    // nothing moved
    const row = w.db
      .select()
      .from(w.schema.assignment)
      .all()
      .find((a) => a.id === aAssign)!;
    expect(row.staffId).toBe("A");
  });

  it("the pre-approval check (GET validate) reports the same violations", async () => {
    const { swap } = await crossUnitSwap({});
    const route = await import("@/app/api/swap-requests/[id]/validate/route");
    const res = await route.GET(
      json("GET", `/api/swap-requests/${swap.id}/validate`),
      {
        params: Promise.resolve({ id: swap.id }),
      },
    );
    const body = await res.json();
    expect(body.valid).toBe(false);
    expect(
      body.violations.filter(
        (v: { ruleId: string }) => v.ruleId === "unit-qualification",
      ),
    ).toHaveLength(2);
  });

  it("goes through when both are trained for the unit they move into", async () => {
    const { swap, w, aAssign, bAssign } = await crossUnitSwap({
      aUnits: { crossTrainedUnits: ["ICU"] },
      bUnits: { crossTrainedUnits: ["Med-Surg"] },
    });
    const res = await approve(swap.id);
    expect(res.status).toBe(200);
    const rows = w.db.select().from(w.schema.assignment).all();
    expect(rows.find((a) => a.id === aAssign)!.staffId).toBe("B");
    expect(rows.find((a) => a.id === bAssign)!.staffId).toBe("A");
  });

  it("the same-role rule stays", async () => {
    const { swap } = await crossUnitSwap({
      aUnits: { crossTrainedUnits: ["ICU"] },
      bUnits: { crossTrainedUnits: ["Med-Surg"], role: "CNA" },
    });
    const res = await approve(swap.id);
    expect(res.status).toBe(422);
    expect((await res.json()).violations[0].ruleId).toBe("role-compatibility");
  });

  /** A and B trade two Med-Surg days; A also holds ICU shifts in another schedule. */
  async function sameUnitSwapWithOutside(icuDefId: string, icuDate: string) {
    const w = await world();
    w.sched("ms", "Med-Surg");
    w.sched("icu", "ICU");
    const aDay = w.addShift("ms", "ms-day", WED);
    const bDay = w.addShift("ms", "ms-day", THU);
    w.person("A", { crossTrainedUnits: ["ICU"] });
    w.person("B");
    const aAssign = w.give("A", aDay, "ms");
    const bAssign = w.give("B", bDay, "ms");
    w.give("A", w.addShift("icu", icuDefId, icuDate), "icu");
    const swap = w.db
      .insert(w.schema.shiftSwapRequest)
      .values({
        requestingAssignmentId: aAssign,
        requestingStaffId: "A",
        targetAssignmentId: bAssign,
        targetStaffId: "B",
        validationNotes: COLLEAGUE_AGREED,
      })
      .returning()
      .get();
    return { w, swap };
  }

  it("is refused when the swap overlaps a shift she holds in another unit's schedule", async () => {
    const { swap } = await sameUnitSwapWithOutside("icu-day", THU);
    const res = await approve(swap.id);
    expect(res.status).toBe(422);
    expect(
      (await res.json()).violations.map((v: { ruleId: string }) => v.ruleId),
    ).toContain("no-overlapping-shifts");
  });

  it("is refused when the swap breaks her rest against a shift in another unit's schedule", async () => {
    // ICU night Wednesday ends Thursday 07:00; Thursday day starts 07:00.
    const { swap } = await sameUnitSwapWithOutside("icu-night", WED);
    const res = await approve(swap.id);
    expect(res.status).toBe(422);
    expect(
      (await res.json()).violations.map((v: { ruleId: string }) => v.ruleId),
    ).toContain("rest-hours");
  });

  it("is refused with 422 when it hands a flagged charge assignment to a nurse who cannot be charge, and nothing moves (1.25.1)", async () => {
    // Since 1.25.1 every build flags a charge-capable nurse on a charge
    // shift; a swap moves the flag with the assignment, so the nurse taking
    // it must be able to be charge.
    const w = await world();
    w.sched("ms", "Med-Surg");
    const wedDay = w.addShift("ms", "ms-day", WED);
    const friDay = w.addShift("ms", "ms-day", FRI);
    w.person("charge", { icuCompetencyLevel: 4, isChargeNurseQualified: true });
    w.person("level3", {
      icuCompetencyLevel: 3,
      isChargeNurseQualified: false,
    });
    const chargeAssign = w.give("charge", wedDay, "ms");
    const otherAssign = w.give("level3", friDay, "ms");
    w.db
      .update(w.schema.assignment)
      .set({ isChargeNurse: true })
      .where(
        (await import("drizzle-orm")).eq(w.schema.assignment.id, chargeAssign),
      )
      .run();
    const swap = w.db
      .insert(w.schema.shiftSwapRequest)
      .values({
        requestingAssignmentId: chargeAssign,
        requestingStaffId: "charge",
        targetAssignmentId: otherAssign,
        targetStaffId: "level3",
        validationNotes: COLLEAGUE_AGREED,
      })
      .returning()
      .get();
    const res = await approve(swap.id);
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.error).toBe("Swap violates hard scheduling rules");
    expect(
      body.violations.map((v: { ruleId: string; staffId: string }) => [
        v.ruleId,
        v.staffId,
      ]),
    ).toContainEqual(["charge-nurse", "level3"]);
    const rows = w.db.select().from(w.schema.assignment).all();
    const held = rows.find((a) => a.id === chargeAssign)!;
    expect(held.staffId).toBe("charge");
    expect(held.isChargeNurse).toBe(true);
    expect(rows.find((a) => a.id === otherAssign)!.staffId).toBe("level3");
  });
});

// ─── 4. Creating a schedule ────────────────────────────────────────────────

describe("POST /api/schedules: overlap with another schedule of the same unit", () => {
  async function create(body: Record<string, unknown>) {
    const route = await import("@/app/api/schedules/route");
    return route.POST(json("POST", "/api/schedules", body));
  }

  it("succeeds and returns the warning with the exact text", async () => {
    const w = await world();
    w.sched("Existing", "Med-Surg", "draft", MON, SUN);
    const res = await create({
      name: "New",
      startDate: "2026-03-05",
      endDate: "2026-03-18",
      unit: "Med-Surg",
    });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.warning).toBe(
      'Another schedule for Med-Surg covers some of these dates: "Existing" (Mar 2 – Mar 8, 2026). They are treated as alternative drafts.',
    );
    expect(w.db.select().from(w.schema.schedule).all()).toHaveLength(2);
  });

  it("has no warning for an archived schedule, another unit, or dates that do not touch", async () => {
    const w = await world();
    w.sched("Old", "Med-Surg", "archived", MON, SUN);
    w.sched("Other", "ICU", "draft", MON, SUN);
    w.sched("Before", "Med-Surg", "draft", "2026-02-01", "2026-03-01");
    const res = await create({
      name: "New",
      startDate: MON,
      endDate: SUN,
      unit: "Med-Surg",
    });
    expect(res.status).toBe(201);
    expect((await res.json()).warning).toBeUndefined();
  });
});

// ─── 5. A nurse who can be scheduled nowhere ───────────────────────────────

const NEW_STAFF = {
  firstName: "Pat",
  lastName: "Float",
  role: "RN",
  employmentType: "float",
  hireDate: "2024-01-15",
  icuCompetencyLevel: 3,
};
const NO_UNIT_MESSAGE =
  "A float-pool nurse needs at least one unit they are trained for. Tick their units under Cross-Trained Units.";

describe("staff API: no home unit and no cross-trained unit", () => {
  it("POST refuses a non-agency nurse with that sentence and stores nothing", async () => {
    const w = await world();
    const staff = await import("@/app/api/staff/route");
    const res = await staff.POST(
      json("POST", "/api/staff", { ...NEW_STAFF, homeUnit: "" }),
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: NO_UNIT_MESSAGE });
    expect(w.db.select().from(w.schema.staff).all()).toHaveLength(0);
  });

  it("POST allows her with a cross-trained unit, and allows agency staff with no unit", async () => {
    await world();
    const staff = await import("@/app/api/staff/route");
    expect(
      (
        await staff.POST(
          json("POST", "/api/staff", {
            ...NEW_STAFF,
            homeUnit: "",
            crossTrainedUnits: ["ICU"],
          }),
        )
      ).status,
    ).toBe(201);
    expect(
      (
        await staff.POST(
          json("POST", "/api/staff", {
            ...NEW_STAFF,
            employmentType: "agency",
            homeUnit: "",
          }),
        )
      ).status,
    ).toBe(201);
  });

  it("PUT refuses the edit that leaves a non-agency nurse with no unit, and an unrelated edit of a nurse already in that state", async () => {
    const w = await world();
    w.person("ok", { homeUnit: "ICU" });
    w.person("stuck", { employmentType: "float", homeUnit: null });
    const one = await import("@/app/api/staff/[id]/route");
    const put = (id: string, body: unknown) =>
      one.PUT(json("PUT", `/api/staff/${id}`, body), {
        params: Promise.resolve({ id }),
      });

    const clear = await put("ok", { homeUnit: "" });
    expect(clear.status).toBe(400);
    expect(await clear.json()).toEqual({ error: NO_UNIT_MESSAGE });

    const unrelated = await put("stuck", { phone: "555-0100" });
    expect(unrelated.status).toBe(400);
    expect(await unrelated.json()).toEqual({ error: NO_UNIT_MESSAGE });
  });

  it("PUT accepts the edit that gives her a unit, and agency staff with none", async () => {
    const w = await world();
    w.person("stuck", { employmentType: "float", homeUnit: null });
    w.person("agency", { employmentType: "agency", homeUnit: null });
    const one = await import("@/app/api/staff/[id]/route");
    const put = (id: string, body: unknown) =>
      one.PUT(json("PUT", `/api/staff/${id}`, body), {
        params: Promise.resolve({ id }),
      });
    expect((await put("agency", { phone: "555-0100" })).status).toBe(200);
    expect((await put("stuck", { crossTrainedUnits: ["ICU"] })).status).toBe(
      200,
    );
  });

  it("PUT lets an unschedulable nurse be deactivated, and still refuses an edit that leaves her active", async () => {
    const w = await world();
    w.person("stuck", { employmentType: "float", homeUnit: null });
    const one = await import("@/app/api/staff/[id]/route");
    const put = (id: string, body: unknown) =>
      one.PUT(json("PUT", `/api/staff/${id}`, body), {
        params: Promise.resolve({ id }),
      });
    expect((await put("stuck", { isActive: true })).status).toBe(400);
    const off = await put("stuck", { isActive: false });
    expect(off.status).toBe(200);
    const { eq } = await import("drizzle-orm");
    expect(
      w.db
        .select()
        .from(w.schema.staff)
        .where(eq(w.schema.staff.id, "stuck"))
        .get()?.isActive,
    ).toBe(false);
  });

  it("a nurse whose home unit names no current unit is unschedulable: the dashboard counts her and her edit is refused", async () => {
    const w = await world();
    w.person("stale", { homeUnit: "Old Unit" });
    w.person("staleButTrained", {
      homeUnit: "Old Unit",
      crossTrainedUnits: ["ICU", "Gone"],
    });
    const route = await import("@/app/api/dashboard/route");
    expect((await (await route.GET()).json()).unschedulableStaffCount).toBe(1);
    const one = await import("@/app/api/staff/[id]/route");
    const res = await one.PUT(
      json("PUT", "/api/staff/stale", { phone: "555-0100" }),
      { params: Promise.resolve({ id: "stale" }) },
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: NO_UNIT_MESSAGE });
  });

  it("the dashboard counts active staff who cannot be scheduled", async () => {
    const w = await world();
    w.person("stuck1", { employmentType: "float", homeUnit: null });
    w.person("stuck2", { homeUnit: null });
    w.person("gone", { homeUnit: null, isActive: false });
    w.person("agency", { employmentType: "agency", homeUnit: null });
    w.person("fine");
    const route = await import("@/app/api/dashboard/route");
    const body = await (await route.GET()).json();
    expect(body.unschedulableStaffCount).toBe(2);
  });
});

// ─── The one loader ────────────────────────────────────────────────────────

describe("loadOutsideAssignments", () => {
  it("is the query buildContext uses, and can be limited to some staff", async () => {
    const w = await world();
    w.sched("ms", "Med-Surg");
    w.sched("icu", "ICU");
    w.addShift("ms", "ms-day", WED);
    w.person("one", { crossTrainedUnits: ["ICU"] });
    w.person("two", { crossTrainedUnits: ["ICU"] });
    w.give("one", w.addShift("icu", "icu-day", WED), "icu");
    w.give("two", w.addShift("icu", "icu-night", THU), "icu");

    const { buildContext } = await import("@/lib/engine/rule-engine");
    const { loadOutsideAssignments } =
      await import("@/lib/staffing/outside-assignments");
    const sched = { id: "ms", unit: "Med-Surg", startDate: MON, endDate: SUN };
    const all = loadOutsideAssignments(sched);
    expect(all).toEqual(buildContext("ms").priorAssignments);
    expect(all).toHaveLength(2);

    const onlyTwo = loadOutsideAssignments(sched, ["two"]);
    expect(onlyTwo.map((r) => r.staffId)).toEqual(["two"]);
    expect(onlyTwo[0]).toMatchObject({
      unit: "ICU",
      shiftName: "Night Shift",
      window: "inside",
      outside: true,
    });
    expect(loadOutsideAssignments(sched, [])).toEqual([]);
  });
});
