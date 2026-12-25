/**
 * The same data gives the same schedule and the same cards on every press of
 * Generate, also after the same workbook is imported into a fresh database
 * (1.40.0; founder, 2026-12-25: a cheaper schedule offered on one press may not
 * be missing on the next). No seed is passed, as in the app; ids are random per
 * import and the clock is moved, so neither may decide anything. Compared by
 * name, date and shift, and by the words of the cards.
 */
import { describe, expect, it, vi } from "vitest";
import { buildSampleWorkbook } from "@/lib/demo/sample-hospital";
import * as wording from "@/lib/scenarios/variant-wording";
import {
  addIsoDays,
  createScheduleForUnit,
  generateForUnit,
  importWorkbook,
  TODAY,
  useScratchDatabase,
} from "./sample-harness";

useScratchDatabase();
vi.setConfig({ testTimeout: 300_000 });

const UNITS = ["Med-Surg", "ICU"];
const period = (k: number) => ({
  start: addIsoDays("2026-11-23", 28 * k),
  end: addIsoDays("2026-11-23", 28 * k + 27),
});

/** What the manager sees of a schedule: who works what, and the cards' words. */
async function seen(scheduleId: string) {
  const { db } = await import("@/db");
  const s = await import("@/db/schema");
  const { eq } = await import("drizzle-orm");
  const names = new Map(
    db
      .select()
      .from(s.staff)
      .all()
      .map((p) => [p.id, `${p.firstName} ${p.lastName}`]),
  );
  const shifts = new Map(
    db
      .select({
        id: s.shift.id,
        date: s.shift.date,
        name: s.shiftDefinition.name,
      })
      .from(s.shift)
      .innerJoin(
        s.shiftDefinition,
        eq(s.shift.shiftDefinitionId, s.shiftDefinition.id),
      )
      .all()
      .map((x) => [x.id, `${x.date} ${x.name}`]),
  );
  type Pair = { shiftId: string; staffId: string; isChargeNurse: boolean };
  const pairs = (list: Pair[]) =>
    list
      .map(
        (a) =>
          `${shifts.get(a.shiftId)} ${names.get(a.staffId)}${a.isChargeNurse ? " (charge)" : ""}`,
      )
      .sort();
  const stored = db
    .select()
    .from(s.assignment)
    .where(eq(s.assignment.scheduleId, scheduleId))
    .all() as Pair[];
  const { GET } = await import("@/app/api/scenarios/route");
  const rows = await (
    await GET(
      new Request(`http://localhost/api/scenarios?scheduleId=${scheduleId}`),
    )
  ).json();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const cards = rows.map((row: any) => {
    const f = row.fairnessFigures;
    const n = row.figureNames;
    return {
      name: row.name,
      offered: row.offered,
      cost: row.estimatedCost,
      saving: row.costDifferenceFromFairness,
      pairs: pairs(row.assignmentSnapshot),
      words: [
        row.description,
        wording.overtimeLine(f, n),
        wording.preferencesLine(f, n),
        wording.weekendRunsLine(f, n),
        wording.weekendLimitLine(f, n),
        wording.weekendShareWords(f["weekendShare"], n, "generated"),
        wording.holidayShareWords(f["holidayShare"], n, "generated"),
        wording.costCheckLine(row),
      ],
    };
  });
  return { schedule: pairs(stored), cards };
}

/** Imports the sample and generates `schedules` periods of both units, each posted before the next, as the app does it. */
async function importAndPress(shortStaffed: boolean, schedules: number) {
  const body = await importWorkbook(
    buildSampleWorkbook(TODAY, { shortStaffed }),
  );
  const out = [];
  const ids: string[] = [];
  for (let k = 0; k < schedules; k++)
    for (const unit of UNITS) {
      const run = await generateForUnit(unit, undefined, period(k), body);
      ids.push(run.scheduleId);
      out.push(await seen(run.scheduleId));
      const { db } = await import("@/db");
      const { schedule } = await import("@/db/schema");
      const { eq } = await import("drizzle-orm");
      if (k < schedules - 1)
        db.update(schedule)
          .set({ status: "published", publishedAt: new Date().toISOString() })
          .where(eq(schedule.id, run.scheduleId))
          .run();
    }
  return { out, ids, body };
}

describe("the same data gives the same schedule and cards", () => {
  it.each([
    ["full sample", false],
    ["short-staffed sample", true],
  ])("%s: imported into two fresh databases", async (_, shortStaffed) => {
    const one = await importAndPress(shortStaffed, 2);
    // Another database, another set of random ids, another time of the day.
    const fs = await import("fs");
    const other = `${process.env.DATABASE_PATH}.other`;
    const { sqlite } = await import("@/db");
    const empty = `${process.env.DATABASE_PATH}`.replace(
      /scratch-\d+\.db$/,
      "template.db",
    );
    sqlite.pragma("wal_checkpoint(TRUNCATE)");
    fs.copyFileSync(empty, other);
    process.env.DATABASE_PATH = other;
    vi.setSystemTime(new Date(TODAY.getTime() + 98_765_432 / 10));
    const two = await importAndPress(shortStaffed, 2);
    expect(two.ids).not.toEqual(one.ids);
    expect(two.out).toEqual(one.out);
  });

  it("pressed again on one database, at another moment", async () => {
    const { out, ids, body } = await importAndPress(true, 1);
    for (const [i, unit] of UNITS.entries()) {
      vi.setSystemTime(new Date(TODAY.getTime() + (i + 1) * 1_234_567));
      await generateForUnit(unit, undefined, period(0), body, ids[i]);
      expect(await seen(ids[i])).toEqual(out[i]);
    }
    // And a second draft for the same unit and dates.
    const copy = await createScheduleForUnit("ICU", period(0));
    await generateForUnit("ICU", undefined, period(0), body, copy);
    expect((await seen(copy)).cards).toEqual(out[1].cards);
  });

  it("all units pressed again: each unit is built as on the first press", async () => {
    await importWorkbook(buildSampleWorkbook(TODAY));
    const ids: string[] = [];
    for (const unit of UNITS)
      ids.push(await createScheduleForUnit(unit, period(0)));
    const { createGroupJobs, runGenerationGroup } =
      await import("@/lib/engine/scheduler/group");
    const press = async () => {
      await runGenerationGroup(createGroupJobs(ids));
      return Promise.all(ids.map(seen));
    };
    const first = await press();
    expect(first[0].schedule.length).toBeGreaterThan(0);
    // The second press replaces both drafts. Until 1.40.0 the unit built first
    // still worked around the other's old draft, which was about to go.
    const { loadOutsideAssignments } =
      await import("@/lib/staffing/outside-assignments");
    const [startDate, endDate] = [period(0).start, period(0).end];
    const of = (replacing?: string[]) =>
      loadOutsideAssignments({
        id: ids[0],
        unit: UNITS[0],
        startDate,
        endDate,
        replacing,
      });
    expect(of().length).toBeGreaterThan(0);
    expect(of([ids[1]])).toEqual([]);
    expect(await press()).toEqual(first);
  });
});
