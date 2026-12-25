/**
 * Schedules one after the other through the real import, schedule, generation,
 * page and export code (1.34.0). Until 1.33.2 a build could see only the 7 days
 * before its first day, so the last two weekends of January and the first of
 * February made three in a row for up to three nurses a time (6 of 6 seeds)
 * while both cards said nobody was over the limit of two.
 *
 * The runs here are counted from the stored assignment rows by this file's own
 * arithmetic; nothing of src/lib/engine or src/lib/history is asked.
 */
import { describe, expect, it, vi } from "vitest";
import * as XLSX from "xlsx";
import { buildSampleWorkbook } from "@/lib/demo/sample-hospital";
import {
  addIsoDays,
  createScheduleForUnit,
  generateForUnit,
  importWorkbook,
  TODAY,
  useScratchDatabase,
} from "./sample-harness";

useScratchDatabase();
vi.setConfig({ testTimeout: 600_000 });

const JANUARY = { start: "2027-01-04", end: "2027-01-31" };
const FEB_MARCH = { start: "2027-02-01", end: "2027-03-28" };
const FEBRUARY = { start: "2027-02-01", end: "2027-02-28" };
const MAX = 2; // the unit's "weekends in a row" setting in the sample workbook

/** The Saturday of a weekend date, or null for a weekday. */
function saturdayOf(date: string): string | null {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  if (day === 6) return date;
  return day === 0 ? addIsoDays(date, -1) : null;
}

const imported = () => importWorkbook(buildSampleWorkbook(TODAY));

async function tables() {
  const { db } = await import("@/db");
  const schema = await import("@/db/schema");
  const { and, eq } = await import("drizzle-orm");
  return { db, schema, and, eq };
}

async function staffRows() {
  const { db, schema } = await tables();
  return db.select().from(schema.staff).all();
}

/**
 * Regular nurses with more than MAX weekends in a row in a run that holds a
 * weekend of the last of `schedules`, all of them counted: staff id to the
 * longest such run. `across`: only runs that also hold a weekend of an earlier one.
 */
async function overIn(schedules: string[], across = false) {
  const { db, schema, eq } = await tables();
  const regular = new Set(
    (await staffRows())
      .filter((s) =>
        ["full_time", "part_time", "float"].includes(s.employmentType),
      )
      .map((s) => s.id),
  );
  const last = schedules[schedules.length - 1];
  const rows = db
    .select({
      staffId: schema.assignment.staffId,
      scheduleId: schema.assignment.scheduleId,
      status: schema.assignment.status,
      date: schema.shift.date,
    })
    .from(schema.assignment)
    .innerJoin(schema.shift, eq(schema.assignment.shiftId, schema.shift.id))
    .all()
    .filter(
      (r) =>
        regular.has(r.staffId) &&
        !["called_out", "cancelled", "swapped"].includes(r.status) &&
        schedules.includes(r.scheduleId),
    );
  const over = new Map<string, number>();
  for (const id of new Set(rows.map((r) => r.staffId))) {
    const of = (mine: boolean) =>
      new Set(
        rows
          .filter((r) => r.staffId === id && (r.scheduleId === last) === mine)
          .flatMap((r) => saturdayOf(r.date) ?? []),
      );
    const [here, before] = [of(true), of(false)];
    const worked = [...new Set([...here, ...before])].sort();
    for (const first of worked) {
      if (worked.includes(addIsoDays(first, -7))) continue;
      const run = [first];
      while (worked.includes(addIsoDays(run[run.length - 1], 7)))
        run.push(addIsoDays(run[run.length - 1], 7));
      if (
        run.length > MAX &&
        run.some((s) => here.has(s)) &&
        (!across || run.some((s) => before.has(s)))
      )
        over.set(id, Math.max(over.get(id) ?? 0, run.length));
    }
  }
  return over;
}
const idsOf = (over: Map<string, number>) => [...over.keys()].sort();

/** The stored option rows of a schedule, by name. */
async function optionsOf(scheduleId: string) {
  const { db, schema, eq } = await tables();
  const rows = db
    .select()
    .from(schema.scenario)
    .where(eq(schema.scenario.scheduleId, scheduleId))
    .all();
  const { SCENARIO_NAMES } = await import("@/lib/scenarios/variants");
  return {
    fairness: rows.find((r) => r.name === SCENARIO_NAMES.fair)!,
    cost: rows.find((r) => r.name === SCENARIO_NAMES.cost)!,
  };
}

/** What each person works, by name: comparable between imports (ids are random). */
async function byName(scheduleId: string): Promise<string[]> {
  const { db, schema, eq } = await tables();
  const name = new Map(
    (await staffRows()).map((s) => [s.id, `${s.firstName} ${s.lastName}`]),
  );
  return db
    .select({
      staffId: schema.assignment.staffId,
      charge: schema.assignment.isChargeNurse,
      date: schema.shift.date,
      type: schema.shiftDefinition.shiftType,
    })
    .from(schema.assignment)
    .innerJoin(schema.shift, eq(schema.assignment.shiftId, schema.shift.id))
    .innerJoin(
      schema.shiftDefinition,
      eq(schema.shift.shiftDefinitionId, schema.shiftDefinition.id),
    )
    .where(eq(schema.assignment.scheduleId, scheduleId))
    .all()
    .map((r) => `${r.date} ${r.type} ${name.get(r.staffId)} ${r.charge}`)
    .sort();
}

const flagged = (
  violations: { ruleId: string; staffId?: string; description: string }[],
) => violations.filter((v) => v.ruleId === "consecutive-weekends");

describe("weekends in a row across two schedules (the stage's gate)", () => {
  // 1.33.2 on these seeds: 1, 1 and 3 nurses over across the join, 0 on the card.
  for (const seed of [1, 2, 3]) {
    it(`Med-Surg January, then February to March, seed ${seed}: nobody over across the join but those the card counts`, async () => {
      const body = await imported();
      const a = await generateForUnit("Med-Surg", seed, JANUARY, body);
      const b = await generateForUnit("Med-Surg", seed, FEB_MARCH, body);
      const both = [a.scheduleId, b.scheduleId];
      const { fairness, cost } = await optionsOf(b.scheduleId);

      // The card, the flag and the rows say the same.
      const over = idsOf(await overIn(both));
      expect(fairness.fairnessFigures!.weekendRuns!.over).toEqual(over);
      expect(
        flagged(b.result.softViolations)
          .map((v) => v.staffId!)
          .sort(),
      ).toEqual(over);
      // And across the join there is nobody on this roster.
      expect(idsOf(await overIn(both, true))).toEqual([]);

      // Nothing was given up for it.
      expect(b.warnings).toEqual([]);
      expect(b.staffingViolations).toEqual([]);
      const { compareFairness } =
        await import("@/lib/scenarios/fairness-order");
      expect(
        compareFairness(fairness.fairnessFigures!, cost.fairnessFigures!),
      ).toBeLessThanOrEqual(0);
      // Both options were built with the same earlier schedules.
      expect(fairness.fairnessFigures!.history!.schedules).toHaveLength(1);
      expect(cost.fairnessFigures!.history).toEqual(
        fairness.fairnessFigures!.history,
      );
      // The audit entry says so too.
      const { db, schema, eq } = await tables();
      const entry = db
        .select()
        .from(schema.exceptionLog)
        .where(eq(schema.exceptionLog.entityId, b.scheduleId))
        .all()
        .find((e) => e.action === "schedule_auto_generated")!;
      expect(entry.newState).toMatchObject({
        candidates: {
          baseline: {
            figures: { history: fairness.fairnessFigures!.history },
          },
        },
      });
    });
  }
});

describe("joins of every shape, ICU: the card counts exactly the runs in the rows", () => {
  const CHAINS: [string, { start: string; end: string }[]][] = [
    [
      "across two starts: a one-week schedule between two others",
      [JANUARY, { start: "2027-02-01", end: "2027-02-07" }].concat({
        start: "2027-02-08",
        end: "2027-03-07",
      }),
    ],
    [
      "across the year end",
      [{ start: "2026-12-07", end: "2027-01-03" }, JANUARY],
    ],
    [
      "a start on a Sunday, the weekend split between the two",
      [
        { start: "2027-01-04", end: "2027-01-30" },
        { start: "2027-01-31", end: "2027-02-27" },
      ],
    ],
    [
      "a week no schedule covers in between: nobody carries a run over it",
      [
        { start: "2027-01-04", end: "2027-01-24" },
        { start: "2027-02-01", end: "2027-02-28" },
      ],
    ],
  ];
  for (const [what, periods] of CHAINS)
    it(what, async () => {
      const body = await imported();
      const ids: string[] = [];
      for (const period of periods) {
        const g = await generateForUnit("ICU", 2, period, body);
        ids.push(g.scheduleId);
        const { fairness } = await optionsOf(g.scheduleId);
        const over = await overIn(ids);
        expect(fairness.fairnessFigures!.weekendRuns!.over).toEqual(
          idsOf(over),
        );
        expect(idsOf(await overIn(ids, true))).toEqual([]);
        expect(g.warnings).toEqual([]);
      }
      const { fairness } = await optionsOf(ids[ids.length - 1]);
      expect(fairness.fairnessFigures!.history!.schedules).toHaveLength(
        periods.length - 1,
      );
    });
});

/** Two weekends in a row at the end of January, by hand, for `staffIds`. */
async function lastTwoWeekendsOfJanuary(
  scheduleId: string,
  staffIds: string[],
) {
  const { db, schema, eq } = await tables();
  const shifts = db
    .select()
    .from(schema.shift)
    .where(eq(schema.shift.scheduleId, scheduleId))
    .all();
  for (const date of ["2027-01-23", "2027-01-30"])
    for (const staffId of staffIds)
      db.insert(schema.assignment)
        .values({
          scheduleId,
          shiftId: shifts.find((s) => s.date === date)!.id,
          staffId,
          status: "assigned",
        })
        .run();
}

describe("when a third weekend in a row cannot be avoided", () => {
  it("the places are filled all the same, and the card, the flag, the schedule page and the export say so", async () => {
    const body = await imported();
    const { db, schema, eq } = await tables();
    // Nobody but the ICU's own regular nurses, and every one of them arrives
    // with two weekends in a row.
    for (const s of await staffRows())
      if (["agency", "per_diem"].includes(s.employmentType))
        db.update(schema.staff)
          .set({ isActive: false })
          .where(eq(schema.staff.id, s.id))
          .run();
    const icu = (await staffRows()).filter(
      (s) =>
        s.isActive &&
        (s.homeUnit === "ICU" ||
          (s.crossTrainedUnits as string[] | null)?.includes("ICU")),
    );
    const january = await createScheduleForUnit("ICU", JANUARY);
    await lastTwoWeekendsOfJanuary(
      january,
      icu.map((s) => s.id),
    );
    const g = await generateForUnit("ICU", 1, FEBRUARY, body);
    expect(g.warnings).toEqual([]);
    expect(g.staffingViolations).toEqual([]);

    const over = await overIn([january, g.scheduleId], true);
    expect(over.size).toBeGreaterThan(0);
    const { fairness } = await optionsOf(g.scheduleId);
    const runs = fairness.fairnessFigures!.weekendRuns!;
    expect(runs.over).toEqual(idsOf(over));
    expect(runs.countsEarlier).toBe(true);
    const flags = flagged(g.result.softViolations);
    expect(flags.map((v) => v.staffId!).sort()).toEqual(idsOf(over));
    for (const v of flags)
      expect(v.description).toContain(
        "counting the weekends before this schedule",
      );

    const params = { params: Promise.resolve({ id: g.scheduleId }) };
    const { GET } = await import("@/app/api/schedules/[id]/route");
    const page = await (await GET(new Request("http://x"), params)).json();
    expect(page.weekendRunsLine).toContain(
      `Weekends in a row: ${over.size} regular nurse`,
    );
    expect(page.weekendRunsLine).toContain(
      ", counting the weekends before this schedule",
    );
    expect(page.historyLine).toBe("Looked back at: Six-week test, ICU (draft)");

    const { GET: getExport } =
      await import("@/app/api/schedules/[id]/export/route");
    const file = await getExport(new Request("http://x"), params);
    const sheet = XLSX.utils.sheet_to_json<Record<string, string>>(
      XLSX.read(Buffer.from(await file.arrayBuffer())).Sheets["Per-Staff List"],
    );
    for (const [id, longest] of over) {
      const s = g.staffById.get(id)!;
      const rows = sheet.filter(
        (r) => r["Staff Name"] === `${s.firstName} ${s.lastName}`,
      );
      expect(rows.length).toBeGreaterThan(0);
      for (const r of rows)
        expect(r["Most Weekends in a Row (Earlier Schedules Counted)"]).toBe(
          String(longest),
        );
    }
  });
});

describe("what the earlier schedule changes, and what it does not", () => {
  it("the first weekend goes to other nurses; hours, rest, cost and every other check read the same with and without it", async () => {
    const body = await imported();
    const plain = await generateForUnit("ICU", 1, FEBRUARY, body);
    const firstWeekend = async (id: string) => {
      const { db, schema, eq } = await tables();
      return db
        .select({ staffId: schema.assignment.staffId, date: schema.shift.date })
        .from(schema.assignment)
        .innerJoin(schema.shift, eq(schema.assignment.shiftId, schema.shift.id))
        .where(eq(schema.assignment.scheduleId, id))
        .all()
        .filter((r) => saturdayOf(r.date) === "2027-02-06")
        .map((r) => r.staffId);
    };
    const tired = [...new Set(await firstWeekend(plain.scheduleId))].filter(
      (id) =>
        ["full_time", "part_time", "float"].includes(
          plain.staffById.get(id)!.employmentType,
        ),
    );
    expect(tired.length).toBeGreaterThan(0);
    const january = await createScheduleForUnit("ICU", JANUARY);
    await lastTwoWeekendsOfJanuary(january, tired);
    const after = await generateForUnit(
      "ICU",
      1,
      FEBRUARY,
      body,
      plain.scheduleId,
    );
    const now = await firstWeekend(after.scheduleId);
    expect(tired.filter((id) => now.includes(id))).toEqual([]);

    // The same rows judged with the record and with none.
    const { buildSchedulerContext } =
      await import("@/lib/engine/scheduler/index");
    const { buildStateFrom, countCoverFlags } =
      await import("@/lib/engine/scheduler/understaffed");
    const { passesHardRules } =
      await import("@/lib/engine/scheduler/eligibility");
    const { hoursAgainstContract } =
      await import("@/lib/staffing/hours-against-contract");
    const real = buildSchedulerContext(after.scheduleId);
    expect(real.fairnessHistory!.earlierWeekends.size).toBe(tired.length);
    const none = { ...real, fairnessHistory: undefined };
    const drafts = after.working.map((a) => {
      const s = real.shiftMap.get(a.shiftId)!;
      return {
        shiftId: a.shiftId,
        staffId: a.staffId,
        date: s.date,
        shiftType: s.shiftType,
        startTime: s.startTime,
        endTime: s.endTime,
        durationHours: s.durationHours,
        unit: s.unit,
        isChargeNurse: a.isChargeNurse,
        isOvertime: a.isOvertime,
        isFloat: a.isFloat,
        floatFromUnit: a.floatFromUnit,
      };
    });
    const read = (context: typeof none | typeof real) => {
      const state = buildStateFrom(drafts, context);
      return {
        cover: countCoverFlags(drafts, context),
        hours: hoursAgainstContract(
          context as typeof real,
          after.working as never,
        ),
        people: context.staffList.map((s) => [
          s.id,
          state.getWeekendCount(s.id),
          state.getAssignmentCount(s.id),
          context.shifts.map((sh) => [
            state.getWeeklyHours(s.id, sh.date),
            state.getPeak7DayHours(s.id, sh.date),
            state.consecutiveRunWith(s.id, sh.date),
            passesHardRules(s, sh, state, context as typeof real),
          ]),
        ]),
      };
    };
    expect(read(real)).toEqual(read(none));

    // Every rule but the weekends in a row (overtime, hours, rest, days in a
    // row among them) finds the same.
    const { buildContext } = await import("@/lib/engine/rule-engine");
    const { getAllEvaluators } = await import("@/lib/engine/rules");
    const judged = buildContext(after.scheduleId);
    for (const evaluator of getAllEvaluators()) {
      const withRecord = evaluator.evaluate(judged);
      const without = evaluator.evaluate({
        ...judged,
        fairnessHistory: undefined,
      });
      if (evaluator.id !== "consecutive-weekends")
        expect(withRecord, evaluator.id).toEqual(without);
    }
  });

  it("the same seed and the same earlier schedule give the same schedule, on another import too", async () => {
    const make = async () => {
      const body = await imported();
      const a = await generateForUnit("ICU", 3, JANUARY, body);
      const b = await generateForUnit("ICU", 3, FEBRUARY, body);
      return { body, a, b, rows: await byName(b.scheduleId) };
    };
    const first = await make();
    const again = await generateForUnit(
      "ICU",
      3,
      FEBRUARY,
      first.body,
      first.b.scheduleId,
    );
    expect(await byName(again.scheduleId)).toEqual(first.rows);
    // January built again now that February exists: it reads no later one, nor itself.
    await generateForUnit("ICU", 3, JANUARY, first.body, first.a.scheduleId);
    const { fairness } = await optionsOf(first.a.scheduleId);
    expect(fairness.fairnessFigures!.history!.schedules).toEqual([]);
    expect((await make()).rows).toEqual(first.rows);
  });
});

describe("which earlier schedules are read, on the screen where a schedule is generated", () => {
  it("posted, withdrawn, archived: the line follows", async () => {
    const body = await imported();
    const { db, schema, eq } = await tables();
    const february = await createScheduleForUnit("ICU", FEBRUARY);
    const line = async () => {
      const { GET } = await import("@/app/api/schedules/[id]/history/route");
      const res = await GET(new Request("http://x"), {
        params: Promise.resolve({ id: february }),
      });
      return (await res.json()).line as string;
    };
    expect(await line()).toBe(
      "No earlier schedule found: everyone starts level.",
    );
    const { scheduleId: january } = await generateForUnit(
      "ICU",
      1,
      JANUARY,
      body,
    );
    const set = async (body: Record<string, unknown>) => {
      const { PUT } = await import("@/app/api/schedules/[id]/route");
      const res = await PUT(
        new Request("http://x", {
          method: "PUT",
          body: JSON.stringify(body),
        }),
        { params: Promise.resolve({ id: january }) },
      );
      expect(res.status).toBe(200);
    };
    await set({ name: "ICU January" });
    expect(await line()).toBe("Looked back at: ICU January (draft)");
    await set({ status: "published", reason: "left open for the test" });
    expect(await line()).toBe("Looked back at: ICU January (published)");
    // Archived after it ran: still what nurses worked.
    await set({ status: "archived" });
    expect(await line()).toBe("Looked back at: ICU January (published)");
    // Withdrawn, then archived: never.
    db.update(schema.schedule)
      .set({ status: "published" })
      .where(eq(schema.schedule.id, january))
      .run();
    await set({ status: "draft", reason: "rework" });
    expect(await line()).toBe("Looked back at: ICU January (draft)");
    await set({ status: "archived" });
    expect(await line()).toBe(
      "No earlier schedule found: everyone starts level.",
    );
  });
});
