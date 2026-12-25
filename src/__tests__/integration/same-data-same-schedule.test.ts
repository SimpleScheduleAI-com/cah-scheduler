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
import {
  addIsoDays,
  createScheduleForUnit,
  generateForUnit,
  importWorkbook,
  TODAY,
  useScratchDatabase,
} from "./sample-harness";
import { icuNursesOnLeave, seenSchedule as seen } from "./seen-schedule";

useScratchDatabase();
vi.setConfig({ testTimeout: 300_000 });

const UNITS = ["Med-Surg", "ICU"];
const period = (k: number) => ({
  start: addIsoDays("2026-11-23", 28 * k),
  end: addIsoDays("2026-11-23", 28 * k + 27),
});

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

  it("pressed again on one database, weeks later", async () => {
    const { out, ids, body } = await importAndPress(true, 1);
    for (const [i, unit] of UNITS.entries()) {
      // 23 and 46 days on: inside the schedule, then after its last day.
      const days = (i + 1) * 23;
      vi.setSystemTime(new Date(TODAY.getTime() + days * 86_400_000));
      await generateForUnit(unit, undefined, period(0), body, ids[i]);
      expect(await seen(ids[i])).toEqual(out[i]);
    }
    // And a second draft for the same unit and dates.
    const copy = await createScheduleForUnit("ICU", period(0));
    await generateForUnit("ICU", undefined, period(0), body, copy);
    expect((await seen(copy)).cards).toEqual(out[1].cards);
  });

  it("all units pressed again: each unit is built as on the first press", async () => {
    // The ICU borrows Med-Surg nurses, so its draft would change the Med-Surg
    // schedule of the second press if that were built around it.
    await importWorkbook(buildSampleWorkbook(TODAY));
    await icuNursesOnLeave(period(0));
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
    expect(await press()).toEqual(first);
  });
});
