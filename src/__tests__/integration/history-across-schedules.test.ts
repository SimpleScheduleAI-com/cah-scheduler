/**
 * Two schedules one after the other through the real import, schedule and
 * generation code (1.34.0). Until 1.33.2 a build could see only the 7 days
 * before its first day, so the last two weekends of January and the first of
 * February made three in a row for up to three nurses a time (6 of 6 seeds)
 * while both cards said nobody was over the limit of two.
 *
 * The runs here are counted from the stored assignment rows by this file's own
 * arithmetic; nothing of src/lib/engine or src/lib/history is asked.
 */
import { describe, expect, it, vi } from "vitest";
import { buildSampleWorkbook } from "@/lib/demo/sample-hospital";
import {
  addIsoDays,
  generateForUnit,
  importWorkbook,
  TODAY,
  useScratchDatabase,
} from "./sample-harness";

useScratchDatabase();
vi.setConfig({ testTimeout: 600_000 });

const JANUARY = { start: "2027-01-04", end: "2027-01-31" };
const FEB_MARCH = { start: "2027-02-01", end: "2027-03-28" };
const MAX = 2; // the unit's "weekends in a row" setting in the sample workbook

/** The Saturday of a weekend date, or null for a weekday. */
function saturdayOf(date: string): string | null {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  if (day === 6) return date;
  return day === 0 ? addIsoDays(date, -1) : null;
}

/**
 * Regular nurses with more than MAX weekends in a row where the run holds a
 * weekend of schedule B and one of schedule A. Sorted staff ids.
 */
async function overAcrossJoin(a: string, b: string): Promise<string[]> {
  const { db } = await import("@/db");
  const schema = await import("@/db/schema");
  const { eq } = await import("drizzle-orm");
  const regular = new Set(
    db
      .select()
      .from(schema.staff)
      .all()
      .filter((s) =>
        ["full_time", "part_time", "float"].includes(s.employmentType),
      )
      .map((s) => s.id),
  );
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
        (r.scheduleId === a || r.scheduleId === b),
    );
  const over = new Set<string>();
  for (const id of new Set(rows.map((r) => r.staffId))) {
    const of = (scheduleId: string) =>
      new Set(
        rows
          .filter((r) => r.staffId === id && r.scheduleId === scheduleId)
          .flatMap((r) => saturdayOf(r.date) ?? []),
      );
    const [inA, inB] = [of(a), of(b)];
    const worked = [...new Set([...inA, ...inB])].sort();
    for (const first of worked) {
      const run = [first];
      while (worked.includes(addIsoDays(run[run.length - 1], 7)))
        run.push(addIsoDays(run[run.length - 1], 7));
      if (
        run.length > MAX &&
        run.some((s) => inA.has(s)) &&
        run.some((s) => inB.has(s))
      )
        over.add(id);
    }
  }
  return [...over].sort();
}

/** The figures stored with the option a schedule holds (Fairness Optimized). */
async function fairnessFiguresOf(scheduleId: string) {
  const { db } = await import("@/db");
  const schema = await import("@/db/schema");
  const { and, eq } = await import("drizzle-orm");
  const row = db
    .select()
    .from(schema.scenario)
    .where(
      and(
        eq(schema.scenario.scheduleId, scheduleId),
        eq(schema.scenario.status, "selected"),
      ),
    )
    .get();
  return row!.fairnessFigures!;
}

describe("weekends in a row across two schedules", () => {
  for (const seed of [1, 2, 3]) {
    it.fails(
      `seed ${seed}: every regular nurse over the limit across the join is one the card counts`,
      async () => {
        const body = await importWorkbook(buildSampleWorkbook(TODAY));
        const a = await generateForUnit("Med-Surg", seed, JANUARY, body);
        const b = await generateForUnit("Med-Surg", seed, FEB_MARCH, body);
        const figures = await fairnessFiguresOf(b.scheduleId);
        const over = await overAcrossJoin(a.scheduleId, b.scheduleId);
        console.log(
          `seed ${seed}: ${over.length} over across the join, card says ${figures.weekendRuns!.over.length}`,
        );
        expect(figures.weekendRuns!.over).toEqual(expect.arrayContaining(over));
      },
    );
  }
});
