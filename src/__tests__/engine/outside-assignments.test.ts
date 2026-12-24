/**
 * Outside assignments (design 7.5): what a nurse is already scheduled for in
 * OTHER schedules reaches the context, the generator and the checker.
 *
 * Scratch database, two units (Med-Surg and ICU), hand-built schedules. The
 * nurses who can work both units are given a cross-trained unit here (the demo
 * sample has none). Same scratch-DB pattern as
 * src/__tests__/schedules/hours-against-contract.test.ts.
 *
 * Week used: Monday 2026-03-02 to Sunday 2026-03-08.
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
let scratchDbPath: string;
let testSeq = 0;
let openHandles: import("better-sqlite3").Database[] = [];

beforeAll(() => {
  baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "outside-assign-test-"));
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
const NEXT_MON = "2026-03-09";
const PREV_SUN = "2026-03-01";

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
  // The rules the checker tests read (evaluateSchedule runs the stored rows).
  const ruleRow = (
    name: string,
    ruleType: "hard" | "soft",
    category: "rest" | "cost",
    evaluator: string,
  ) =>
    db
      .insert(schema.rule)
      .values({ name, ruleType, category, parameters: { evaluator } })
      .run();
  ruleRow("No Overlapping Shifts", "hard", "rest", "no-overlapping-shifts");
  ruleRow("Rest Hours", "hard", "rest", "rest-hours");
  ruleRow("Max 60 Hours", "hard", "rest", "max-hours-60");
  ruleRow("Overtime", "soft", "cost", "overtime-v2");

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
    publishedAt: string | null = null,
  ) =>
    db
      .insert(schema.schedule)
      .values({ id, name: id, startDate, endDate, unit, status, publishedAt })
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
  ) =>
    db
      .insert(schema.assignment)
      .values({ scheduleId, shiftId, staffId, status })
      .run();

  return { db, schema, sched, addShift, person, give };
}

async function outsideOf(scheduleId: string) {
  const { buildContext } = await import("@/lib/engine/rule-engine");
  return buildContext(scheduleId).priorAssignments ?? [];
}

describe("buildContext: which assignments are outside", () => {
  it("another unit's draft or published shift inside the dates is outside, with its unit and shift name", async () => {
    const w = await world();
    w.person("cross", { crossTrainedUnits: ["ICU"] });
    w.sched("ms", "Med-Surg");
    w.sched("icu", "ICU", "draft", MON, TUE);
    w.sched("icu-pub", "ICU", "published", WED, SUN);
    const d = w.addShift("icu", "icu-day", TUE);
    const p = w.addShift("icu-pub", "icu-night", WED);
    w.give("cross", d, "icu");
    w.give("cross", p, "icu-pub");

    const rows = await outsideOf("ms");
    expect(rows).toHaveLength(2);
    expect(rows).toContainEqual(
      expect.objectContaining({
        staffId: "cross",
        date: TUE,
        unit: "ICU",
        shiftName: "Day Shift",
        outside: true,
        window: "inside",
        startTime: "07:00",
        durationHours: 12,
      }),
    );
    expect(rows).toContainEqual(
      expect.objectContaining({
        date: WED,
        shiftName: "Night Shift",
        window: "inside",
      }),
    );
  });

  it("an archived other-unit schedule, a same-unit overlapping draft, and a cancelled shift are not outside", async () => {
    const w = await world();
    w.person("cross", { crossTrainedUnits: ["ICU"] });
    w.sched("ms", "Med-Surg");
    w.sched("icu-arch", "ICU", "archived");
    w.sched("ms-alt", "Med-Surg"); // an alternative draft of the same unit
    w.sched("icu", "ICU");
    w.give("cross", w.addShift("icu-arch", "icu-day", TUE), "icu-arch");
    w.give("cross", w.addShift("ms-alt", "ms-day", WED), "ms-alt");
    w.give("cross", w.addShift("icu", "icu-day", THU), "icu", "cancelled");
    w.give("cross", w.addShift("icu", "icu-night", THU), "icu", "called_out");

    expect(await outsideOf("ms")).toEqual([]);
  });

  it("an ICU shift the day after the schedule ends, and one the day before it starts, are outside, from an archived schedule only when it was posted", async () => {
    const w = await world();
    w.person("cross", { crossTrainedUnits: ["ICU"] });
    w.sched("ms", "Med-Surg");
    w.sched("icu-next", "ICU", "draft", NEXT_MON, "2026-03-15");
    w.sched("icu-old", "ICU", "archived", "2026-02-23", PREV_SUN, "2026-02-20");
    w.sched("ms-never", "Med-Surg", "archived", "2026-02-16", "2026-02-28");
    w.give("cross", w.addShift("ms-never", "ms-day", "2026-02-28"), "ms-never");
    w.sched("ms-prev", "Med-Surg", "published", "2026-02-23", PREV_SUN);
    w.give("cross", w.addShift("icu-next", "icu-day", NEXT_MON), "icu-next");
    w.give("cross", w.addShift("icu-old", "icu-night", PREV_SUN), "icu-old");
    w.give("cross", w.addShift("ms-prev", "ms-day", PREV_SUN), "ms-prev");
    // Eight days after the end is beyond the window.
    w.give(
      "cross",
      w.addShift("icu-next", "icu-day", "2026-03-16"),
      "icu-next",
    );

    const rows = await outsideOf("ms");
    expect(rows.map((r) => [r.date, r.unit, r.window]).sort()).toEqual([
      [PREV_SUN, "ICU", "before"],
      [PREV_SUN, "Med-Surg", "before"],
      [NEXT_MON, "ICU", "after"],
    ]);
  });

  it("the schedule's own assignments are never outside", async () => {
    const w = await world();
    w.person("cross", { crossTrainedUnits: ["ICU"] });
    w.sched("ms", "Med-Surg");
    w.give("cross", w.addShift("ms", "ms-day", TUE), "ms");
    expect(await outsideOf("ms")).toEqual([]);
  });
});

describe("the generator works around outside assignments", () => {
  async function generate(scheduleId: string, seed = 1) {
    const { generateSchedule, BALANCED } =
      await import("@/lib/engine/scheduler");
    return generateSchedule(scheduleId, BALANCED, 200, undefined, seed);
  }

  it("never places her on Tuesday's day shift (overlap) or night shift (rest) in Med-Surg, and never returns the ICU row", async () => {
    const w = await world();
    w.person("cross", { crossTrainedUnits: ["ICU"] });
    w.person("other");
    w.sched("ms", "Med-Surg");
    w.sched("icu", "ICU");
    const icuShift = w.addShift("icu", "icu-day", TUE);
    w.give("cross", icuShift, "icu");
    // Two places a shift, two nurses: she would be needed if she could work.
    const tueDay = w.addShift("ms", "ms-day", TUE);
    const tueNight = w.addShift("ms", "ms-night", TUE);
    const wedDay = w.addShift("ms", "ms-day", WED);
    w.db.update(w.schema.shift).set({ requiredStaffCount: 2 }).run();

    const result = await generate("ms");
    const onShift = (id: string) =>
      result.assignments.filter((a) => a.shiftId === id).map((a) => a.staffId);
    expect(onShift(tueDay)).not.toContain("cross");
    expect(onShift(tueNight)).not.toContain("cross");
    // Wednesday's day shift starts 12 hours after the ICU shift ends: allowed.
    expect(onShift(wedDay)).toContain("cross");
    // Med-Surg's result holds only Med-Surg shifts.
    expect(result.assignments.some((a) => a.shiftId === icuShift)).toBe(false);
    expect(result.assignments.every((a) => a.unit === "Med-Surg")).toBe(true);
    expect(result.assignments.some((a) => a.outside)).toBe(false);
  });

  it("four outside 12-hour shifts in the week leave room for exactly one more (60 hours)", async () => {
    const w = await world();
    w.person("solo", { crossTrainedUnits: ["ICU"] });
    w.sched("ms", "Med-Surg");
    w.sched("icu", "ICU");
    for (const date of [MON, TUE, THU, FRI]) {
      w.give("solo", w.addShift("icu", "icu-day", date), "icu");
    }
    // Wednesday and Sunday both fit the 5-day and rest rules; both together
    // would make 72 hours in the Monday-to-Sunday window.
    const wed = w.addShift("ms", "ms-day", WED);
    const sun = w.addShift("ms", "ms-day", SUN);

    const result = await generate("ms");
    const placed = result.assignments.filter((a) => a.staffId === "solo");
    expect(placed).toHaveLength(1);
    expect([wed, sun]).toContain(placed[0].shiftId);
    const unplaced = placed[0].shiftId === wed ? sun : wed;
    expect(result.understaffed.map((u) => u.shiftId)).toContain(unplaced);
  });

  it("a nurse with no home unit, in two units generated for the same dates, is not double-booked", async () => {
    const w = await world();
    // Float pool: no home unit, qualified for both units by her cross-training.
    w.person("pool", {
      homeUnit: null,
      employmentType: "float",
      crossTrainedUnits: ["Med-Surg", "ICU"],
    });
    w.sched("ms", "Med-Surg");
    w.sched("icu", "ICU");
    const msShifts = [MON, TUE, WED].map((d) => w.addShift("ms", "ms-day", d));
    const icuShifts = [MON, TUE, WED].map((d) =>
      w.addShift("icu", "icu-day", d),
    );

    const { buildSchedulerContext } = await import("@/lib/engine/scheduler");
    const { buildTargets, outsidePeriodHours, periodInfo } =
      await import("@/lib/engine/scheduler/contract");
    const icuTarget = () => {
      const ctx = buildSchedulerContext("icu");
      return {
        target: buildTargets(ctx).get("pool"),
        outside: outsidePeriodHours("pool", ctx, periodInfo(ctx)),
      };
    };
    // Three days of a 36-hour week: her ICU target is one shift, nothing held elsewhere yet.
    expect(icuTarget()).toEqual({ target: 12, outside: 0 });

    const first = await generate("ms");
    // Persist the first schedule so the second sees it as a draft.
    for (const a of first.assignments) w.give(a.staffId, a.shiftId, "ms");
    // Her 36 hours in Med-Surg now count: the ICU target is reduced (not below 0).
    expect(icuTarget()).toEqual({ target: 0, outside: 36 });
    const second = await generate("icu");

    const days = (list: { staffId: string; date: string }[]) =>
      list.filter((a) => a.staffId === "pool").map((a) => a.date);
    const both = [...days(first.assignments), ...days(second.assignments)];
    expect(new Set(both).size).toBe(both.length); // no date twice
    expect(first.assignments).toHaveLength(3);
    // The ICU result holds only what is left to her; none of Med-Surg's days.
    expect(second.assignments.some((a) => msShifts.includes(a.shiftId))).toBe(
      false,
    );
    expect(second.assignments).toHaveLength(0);
    expect(second.understaffed.map((u) => u.shiftId).sort()).toEqual(
      [...icuShifts].sort(),
    );
  });

  it.each([
    ["ms", "icu"],
    ["icu", "ms"],
  ])(
    "generating %s then %s, then regenerating %s (the real job) leaves %s's assignments exactly as they were, and no nurse is double-booked",
    async (first, second) => {
      const w = await world();
      w.person("cross", { crossTrainedUnits: ["ICU"] });
      w.person("ms-a");
      w.person("icu-a", { homeUnit: "ICU" });
      w.sched("ms", "Med-Surg");
      w.sched("icu", "ICU");
      for (const d of [MON, TUE, WED, THU, FRI]) {
        w.addShift("ms", "ms-day", d);
        w.addShift("icu", "icu-day", d);
      }
      const { eq } = await import("drizzle-orm");
      const { runGenerationJob } =
        await import("@/lib/engine/scheduler/runner");
      const runJob = async (scheduleId: string, seed: number) => {
        const job = w.db
          .insert(w.schema.generationJob)
          .values({
            scheduleId,
            status: "pending",
            progress: 0,
            currentPhase: "Queued",
          })
          .returning()
          .get();
        await runGenerationJob(job.id, scheduleId, { seed });
        const done = w.db
          .select()
          .from(w.schema.generationJob)
          .where(eq(w.schema.generationJob.id, job.id))
          .get();
        expect(done?.error).toBeNull();
      };
      const rowsOf = (scheduleId: string) =>
        w.db
          .select()
          .from(w.schema.assignment)
          .where(eq(w.schema.assignment.scheduleId, scheduleId))
          .all()
          .sort((x, y) => x.id.localeCompare(y.id));

      await runJob(first, 1);
      await runJob(second, 1);
      const before = JSON.stringify(rowsOf(second));
      expect(rowsOf(second).length).toBeGreaterThan(0);
      await runJob(first, 7); // regenerate the first unit
      expect(JSON.stringify(rowsOf(second))).toBe(before);

      // The regenerated unit works around the other: nobody is on two shifts
      // of the same day across the two.
      const byStaffDate = new Map<string, number>();
      for (const a of [...rowsOf("icu"), ...rowsOf("ms")]) {
        const shift = w.db
          .select()
          .from(w.schema.shift)
          .where(eq(w.schema.shift.id, a.shiftId))
          .get()!;
        const key = `${a.staffId}|${shift.date}`;
        byStaffDate.set(key, (byStaffDate.get(key) ?? 0) + 1);
      }
      expect([...byStaffDate.values()].every((n) => n === 1)).toBe(true);
    },
  );
});

describe("the checker counts outside assignments, against the checked schedule only", () => {
  async function check(scheduleId: string) {
    const { evaluateSchedule } = await import("@/lib/engine/rule-engine");
    return evaluateSchedule(scheduleId);
  }

  it("flags an overlap across units on the checked schedule's assignment, with the other unit and shift in the message", async () => {
    const w = await world();
    w.person("cross", { crossTrainedUnits: ["ICU"] });
    w.sched("ms", "Med-Surg");
    w.sched("icu", "ICU");
    const icuShift = w.addShift("icu", "icu-day", TUE);
    const msShift = w.addShift("ms", "ms-day", TUE);
    w.give("cross", icuShift, "icu");
    w.give("cross", msShift, "ms");

    const ms = (await check("ms")).hardViolations.filter(
      (v) => v.ruleId === "no-overlapping-shifts",
    );
    expect(ms).toHaveLength(1);
    expect(ms[0].shiftId).toBe(msShift);
    expect(ms[0].description).toContain(
      'also working ICU Day Shift on Tue, Mar 3 (07:00-19:00), in "icu"',
    );

    // Checked from the other side the same: the violation is on ICU's own row.
    const icu = (await check("icu")).hardViolations.filter(
      (v) => v.ruleId === "no-overlapping-shifts",
    );
    expect(icu).toHaveLength(1);
    expect(icu[0].shiftId).toBe(icuShift);
    expect(icu[0].description).toContain(
      'also working Med-Surg Day Shift on Tue, Mar 3 (07:00-19:00), in "ms"',
    );
  });

  it("flags too little rest between a shift in one unit and the next in the other, inside the dates and across the boundary both ways", async () => {
    const w = await world();
    w.person("cross", { crossTrainedUnits: ["ICU"] });
    w.sched("ms", "Med-Surg");
    w.sched("icu", "ICU");
    w.sched("icu-next", "ICU", "draft", NEXT_MON, "2026-03-15");
    w.sched("icu-prev", "ICU", "draft", "2026-02-23", PREV_SUN);
    // Inside: Med-Surg Tue night (19:00-07:00) then ICU Wed day at 07:00: 0 h.
    const tueNight = w.addShift("ms", "ms-night", TUE);
    w.give("cross", tueNight, "ms");
    w.give("cross", w.addShift("icu", "icu-day", WED), "icu");
    // Across the end: Med-Surg Sunday night, then ICU Monday day: 0 h.
    const sunNight = w.addShift("ms", "ms-night", SUN);
    w.give("cross", sunNight, "ms");
    w.give("cross", w.addShift("icu-next", "icu-day", NEXT_MON), "icu-next");
    // Across the start: ICU Sunday night before, then Med-Surg Monday day.
    const monDay = w.addShift("ms", "ms-day", MON);
    w.give("cross", monDay, "ms");
    w.give("cross", w.addShift("icu-prev", "icu-night", PREV_SUN), "icu-prev");

    const result = await check("ms");
    const rest = result.hardViolations.filter((v) => v.ruleId === "rest-hours");
    expect(rest.map((v) => v.shiftId).sort()).toEqual(
      [tueNight, sunNight, monDay].sort(),
    );
    // Nothing is ever reported against a shift that is not Med-Surg's.
    const msShiftIds = new Set([tueNight, sunNight, monDay]);
    expect(
      result.hardViolations
        .filter((v) => v.shiftId !== "")
        .every((v) => msShiftIds.has(v.shiftId)),
    ).toBe(true);
  });

  it("flags more than 60 hours in 7 days across both units", async () => {
    const w = await world();
    w.person("cross", { crossTrainedUnits: ["ICU"] });
    w.sched("ms", "Med-Surg");
    w.sched("icu", "ICU");
    for (const d of [MON, TUE, THU, FRI]) {
      w.give("cross", w.addShift("icu", "icu-day", d), "icu");
    }
    const wed = w.addShift("ms", "ms-day", WED);
    w.give("cross", wed, "ms");
    w.give("cross", w.addShift("ms", "ms-day", SUN), "ms");

    const hours = (await check("ms")).hardViolations.filter(
      (v) => v.ruleId === "max-hours-60",
    );
    expect(hours).toHaveLength(1);
    expect(hours[0].description).toContain("72 hours");
    expect(hours[0].description).toContain('48 of them in "icu"');
  });

  it("counts a week's outside hours toward overtime and flags only this schedule's shift", async () => {
    const w = await world();
    w.person("cross", { crossTrainedUnits: ["ICU"] });
    w.sched("ms", "Med-Surg");
    w.sched("icu", "ICU");
    for (const d of [MON, TUE, WED]) {
      w.give("cross", w.addShift("icu", "icu-day", d), "icu");
    }
    const fri = w.addShift("ms", "ms-day", FRI);
    w.give("cross", fri, "ms");

    const ot = (await check("ms")).softViolations.filter(
      (v) => v.ruleId === "overtime-v2",
    );
    expect(ot).toHaveLength(1);
    expect(ot[0].shiftId).toBe(fri);
    expect(ot[0].description).toContain("48.0h");
  });

  it("flags nothing against an outside assignment when the schedule holds nothing of hers", async () => {
    const w = await world();
    w.person("cross", { crossTrainedUnits: ["ICU"] });
    w.sched("ms", "Med-Surg");
    w.sched("icu", "ICU");
    for (const d of [MON, TUE, WED, THU, FRI, SUN]) {
      w.give("cross", w.addShift("icu", "icu-day", d), "icu");
    }
    const result = await check("ms");
    const personal = [...result.hardViolations, ...result.softViolations];
    expect(personal.filter((v) => v.staffId === "cross")).toEqual([]);
  });
});

describe("overtime flags count the hours held in other units", () => {
  // Cross: three 12-hour ICU shifts Monday to Wednesday, one Med-Surg shift
  // on Friday: 48 hours in the Monday-to-Sunday week, the Friday shift crosses 40.
  async function crossWorld(withOutside = true) {
    const w = await world();
    w.person("cross", { crossTrainedUnits: ["ICU"] });
    w.sched("ms", "Med-Surg");
    w.sched("icu", "ICU");
    if (withOutside) {
      for (const d of [MON, TUE, WED]) {
        w.give("cross", w.addShift("icu", "icu-day", d), "icu");
      }
    }
    const fri = w.addShift("ms", "ms-day", FRI);
    return { w, fri };
  }
  const friDraft = (shiftId: string) => ({
    shiftId,
    staffId: "cross",
    date: FRI,
    shiftType: "day",
    startTime: "07:00",
    endTime: "19:00",
    durationHours: 12,
    unit: "Med-Surg",
    isChargeNurse: false,
    isOvertime: false,
    isFloat: false,
    floatFromUnit: null,
  });

  it("the Friday shift is flagged with three outside shifts that week, and is not without them", async () => {
    const a = await crossWorld(true);
    const { recomputeOvertimeFlags } =
      await import("@/lib/engine/scheduler/local-search");
    const { buildSchedulerContext } = await import("@/lib/engine/scheduler");
    const ctxWith = buildSchedulerContext("ms");
    const flagged = [friDraft(a.fri)];
    recomputeOvertimeFlags(flagged, ctxWith.priorAssignments ?? []);
    expect(flagged[0].isOvertime).toBe(true);

    // The checker agrees: it reports overtime on the same shift.
    const { evaluateSchedule } = await import("@/lib/engine/rule-engine");
    a.w.give("cross", a.fri, "ms");
    const ot = evaluateSchedule("ms").softViolations.filter(
      (v) => v.ruleId === "overtime-v2",
    );
    expect(ot.map((v) => v.shiftId)).toEqual([a.fri]);
    expect(ot[0].description).toContain('(36 h of the week in "icu")');
  });

  it("without outside rows the same shift is not flagged", async () => {
    const { fri } = await crossWorld(false);
    const { recomputeOvertimeFlags } =
      await import("@/lib/engine/scheduler/local-search");
    const { buildSchedulerContext } = await import("@/lib/engine/scheduler");
    const ctx = buildSchedulerContext("ms");
    expect(ctx.priorAssignments ?? []).toEqual([]);
    const own = [friDraft(fri)];
    recomputeOvertimeFlags(own, ctx.priorAssignments ?? []);
    expect(own[0].isOvertime).toBe(false);
  });

  it("only this schedule's drafts are flagged, and a shift in another week does not count", async () => {
    const { recomputeOvertimeFlags } =
      await import("@/lib/engine/scheduler/local-search");
    const { outsideAssignmentDrafts } =
      await import("@/lib/staffing/outside-assignments");
    const outsideRows = outsideAssignmentDrafts(
      [MON, TUE, WED, NEXT_MON].map((date) => ({
        staffId: "cross",
        date,
        startTime: "07:00",
        endTime: "19:00",
        durationHours: 12,
        shiftType: "day",
        unit: "ICU",
        outside: true as const,
        shiftName: "Day Shift",
        window: "inside" as const,
      })),
    );
    // Next Monday starts a new week: 36 + own 12 = 48 only in this week.
    const own = [friDraft("f1"), { ...friDraft("f2"), date: "2026-03-10" }];
    recomputeOvertimeFlags(own, outsideRows);
    expect(own.map((d) => d.isOvertime)).toEqual([true, false]);
    expect(outsideRows.every((d) => d.isOvertime === false)).toBe(true);
  });

  it("the overtime sweep hands that Friday shift to a free nurse under 40 hours", async () => {
    const { fri, w } = await crossWorld(true);
    const { overtimeReductionSweep } =
      await import("@/lib/engine/scheduler/local-search");
    const { buildSchedulerContext, BALANCED } =
      await import("@/lib/engine/scheduler");
    w.person("free");
    const ctx = buildSchedulerContext("ms");
    const out = overtimeReductionSweep([friDraft(fri)], ctx, BALANCED);
    expect(out.map((d) => [d.shiftId, d.staffId])).toEqual([[fri, "free"]]);
  });

  it("the generator stores the flag when she is the only one who can take the shift", async () => {
    const { fri } = await crossWorld(true);
    const { generateSchedule, BALANCED } =
      await import("@/lib/engine/scheduler");
    const result = generateSchedule("ms", BALANCED, 50, undefined, 1);
    const placed = result.assignments.filter((a) => a.shiftId === fri);
    expect(placed.map((a) => a.staffId)).toEqual(["cross"]);
    expect(placed[0].isOvertime).toBe(true);
  });

  it("applying a stored variant after the other unit gained those shifts stores isOvertime true", async () => {
    const { fri, w } = await crossWorld(false);
    // The snapshot was taken when she held nothing elsewhere: flag false.
    w.db
      .insert(w.schema.scenario)
      .values({
        id: "sc1",
        scheduleId: "ms",
        name: "Saved",
        assignmentSnapshot: [
          {
            shiftId: fri,
            staffId: "cross",
            isChargeNurse: false,
            isOvertime: false,
          },
        ],
      })
      .run();
    // Then ICU's schedule gained three shifts that week.
    for (const d of [MON, TUE, WED]) {
      w.give("cross", w.addShift("icu", "icu-day", d), "icu");
    }
    const route = await import("@/app/api/scenarios/[id]/route");
    const res = await route.PUT(
      new Request("http://x/api/scenarios/sc1", {
        method: "PUT",
        body: JSON.stringify({ action: "apply" }),
      }),
      { params: Promise.resolve({ id: "sc1" }) },
    );
    expect(res.status).toBe(200);
    const { eq } = await import("drizzle-orm");
    const row = w.db
      .select()
      .from(w.schema.assignment)
      .where(eq(w.schema.assignment.scheduleId, "ms"))
      .all();
    expect(row).toHaveLength(1);
    expect(row[0].isOvertime).toBe(true);
  });
});

describe("one mapper for outside rows", () => {
  it("the generator's context holds exactly what outsideAssignmentDrafts makes of the rule context's rows", async () => {
    const w = await world();
    w.person("cross", { crossTrainedUnits: ["ICU"] });
    w.sched("ms", "Med-Surg");
    w.sched("icu", "ICU", "draft", PREV_SUN);
    w.give("cross", w.addShift("icu", "icu-day", TUE), "icu");
    w.give("cross", w.addShift("icu", "icu-night", PREV_SUN), "icu");
    const { buildSchedulerContext } = await import("@/lib/engine/scheduler");
    const { outsideAssignmentDrafts } =
      await import("@/lib/staffing/outside-assignments");
    const { buildContext } = await import("@/lib/engine/rule-engine");
    const ctx = buildSchedulerContext("ms");
    expect(ctx.priorAssignments).toEqual(
      outsideAssignmentDrafts(buildContext("ms").priorAssignments ?? []),
    );
    // the ICU Tuesday shift (inside) and Sunday night (the day before)
    expect(ctx.priorAssignments).toHaveLength(2);
  });
});

describe("a nurse with no home unit belongs only to units she is trained for", () => {
  it("trained for ICU only: target 0 in Med-Surg's schedule and the Med-Surg nurses' targets do not change with her", async () => {
    const w = await world();
    w.person("ms-a");
    w.person("pool", {
      homeUnit: null,
      employmentType: "float",
      crossTrainedUnits: ["ICU"],
    });
    w.sched("ms", "Med-Surg");
    w.sched("icu", "ICU");
    for (const d of [MON, TUE, WED]) {
      w.addShift("ms", "ms-day", d);
      w.addShift("icu", "icu-day", d);
    }
    const { buildSchedulerContext } = await import("@/lib/engine/scheduler");
    const { buildTargets, isHomeStaff } =
      await import("@/lib/engine/scheduler/contract");
    const ms = buildSchedulerContext("ms");
    const icu = buildSchedulerContext("icu");
    expect(isHomeStaff(ms.staffMap.get("pool")!, ms)).toBe(false);
    expect(buildTargets(ms).get("pool")).toBe(0);
    expect(isHomeStaff(icu.staffMap.get("pool")!, icu)).toBe(true);
    expect(buildTargets(icu).get("pool")).toBeGreaterThan(0);
  });
});

describe("applying a variant says what it runs into (R4)", () => {
  async function apply(w: Awaited<ReturnType<typeof world>>, shiftId: string) {
    w.db
      .insert(w.schema.scenario)
      .values({
        id: "sc1",
        scheduleId: "ms",
        name: "Saved",
        assignmentSnapshot: [
          {
            shiftId,
            staffId: "cross",
            isChargeNurse: false,
            isOvertime: false,
          },
        ],
      })
      .run();
    const route = await import("@/app/api/scenarios/[id]/route");
    const res = await route.PUT(
      new Request("http://x/api/scenarios/sc1", {
        method: "PUT",
        body: JSON.stringify({ action: "apply" }),
      }),
      { params: Promise.resolve({ id: "sc1" }) },
    );
    expect(res.status).toBe(200);
    return (await res.json()) as {
      success: boolean;
      complianceIssues: number;
    };
  }

  it("a snapshot that clashes with the other unit's current shifts applies and reports at least one compliance issue", async () => {
    const w = await world();
    w.person("cross", { crossTrainedUnits: ["ICU"] });
    w.sched("ms", "Med-Surg");
    w.sched("icu", "ICU");
    // The variant was generated before ICU gave her Tuesday's day shift.
    const msTue = w.addShift("ms", "ms-day", TUE);
    w.give("cross", w.addShift("icu", "icu-day", TUE), "icu");
    const body = await apply(w, msTue);
    expect(body.success).toBe(true);
    expect(body.complianceIssues).toBeGreaterThanOrEqual(1);
  });

  it("a snapshot that does not clash reports 0", async () => {
    const w = await world();
    w.person("cross", { crossTrainedUnits: ["ICU"] });
    w.sched("ms", "Med-Surg");
    w.sched("icu", "ICU");
    const msTue = w.addShift("ms", "ms-day", TUE);
    w.give("cross", w.addShift("icu", "icu-day", THU), "icu");
    const body = await apply(w, msTue);
    expect(body.complianceIssues).toBe(0);
  });
});
