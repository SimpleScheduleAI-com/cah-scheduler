/**
 * The weekend trade through the real import, generation, options, schedule and
 * export routes (1.33.0). A full-time, non-exempt nurse whose only wish is
 * Saturdays off (Vincent Alvarez, ICU, 0.9 FTE) with two weeks of approved
 * leave ended a 6-week schedule with 0 weekends while every colleague worked 2
 * or 3 (1.32.1, seeds 2 and 3): the weekend limit is a ceiling only. No nurse
 * who shares in weekends ends one whole weekend or more below her fair number
 * here. The arithmetic is the test's own, not the app's.
 */
import { describe, expect, it, vi } from "vitest";
import fs from "fs";
import path from "path";
import * as XLSX from "xlsx";
import { eq } from "drizzle-orm";
import { isWeekend } from "@/lib/date/week";
import {
  createScheduleForUnit,
  generateForUnit,
  importWorkbook,
  useScratchDatabase,
  type Generated,
} from "./sample-harness";

useScratchDatabase();
vi.setConfig({ testTimeout: 180_000 });

const PERIOD = { start: "2026-06-29", end: "2026-08-09" };
const SATURDAYS = ["07-04", "07-11", "07-18", "07-25", "08-01", "08-08"].map(
  (d) => `2026-${d}`,
);
const nextDay = (d: string) =>
  new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000)
    .toISOString()
    .slice(0, 10);
const LEAVE = [
  ["Vincent Alvarez", "2026-07-13", "2026-07-26"],
  ["Owen Gallagher", "2026-07-06", "2026-07-19"],
] as const;

async function generate(seed: number) {
  vi.setSystemTime(new Date("2026-06-20T14:00:00Z"));
  const body = await importWorkbook(
    fs.readFileSync(
      path.join(process.cwd(), "public/sample-hospital-data.xlsx"),
    ),
  );
  const { db } = await import("@/db");
  const schema = await import("@/db/schema");
  const people = db.select().from(schema.staff).all();
  const nameOf = new Map(
    people.map((p) => [p.id, `${p.firstName} ${p.lastName}`]),
  );
  for (const [who, startDate, endDate] of LEAVE)
    db.insert(schema.staffLeave)
      .values({
        staffId: people.find((p) => nameOf.get(p.id) === who)!.id,
        leaveType: "vacation",
        startDate,
        endDate,
        status: "approved",
      })
      .run();
  const id = await createScheduleForUnit("ICU", PERIOD);
  const run = await generateForUnit("ICU", seed, PERIOD, body, id);

  /** Weekends and fair number of the ICU's regular, non-exempt nurses, by name. */
  const sharesOf = (g: Generated) => {
    const dateOf = new Map(
      db
        .select()
        .from(schema.shift)
        .all()
        .map((s) => [s.id, s.date]),
    );
    const rows = people
      .filter(
        (p) =>
          p.homeUnit === "ICU" &&
          ["full_time", "part_time", "float"].includes(p.employmentType) &&
          !p.weekendExempt,
      )
      .map((p) => {
        const dates = new Set(
          g.working
            .filter((a) => a.staffId === p.id)
            .map((a) => dateOf.get(a.shiftId)!),
        );
        const away = LEAVE.find(([who]) => who === nameOf.get(p.id));
        const free = SATURDAYS.filter(
          (s) => !away || nextDay(s) < away[1] || s > away[2],
        ).length;
        return {
          name: nameOf.get(p.id)!,
          weekends: SATURDAYS.filter(
            (s) => dates.has(s) || dates.has(nextDay(s)),
          ).length,
          weight: p.fte * free,
        };
      });
    const worked = rows.reduce((n, r) => n + r.weekends, 0);
    const weight = rows.reduce((n, r) => n + r.weight, 0);
    return rows.map((r) => ({ ...r, fair: (worked * r.weight) / weight }));
  };
  const rowsOf = (g: Generated) =>
    g.working
      .map(
        (a) =>
          `${a.shiftId} ${a.staffId} ${a.isChargeNurse} ${a.isOvertime} ${a.isFloat}`,
      )
      .sort();
  return { run, body, sharesOf, rowsOf, nameOf };
}

describe("a Saturday day off does not zero out a nurse's weekends", () => {
  it("ICU sample, 6 weeks, seed 3", async () => {
    const { run, sharesOf } = await generate(3);
    expect(
      sharesOf(run)
        .filter((r) => r.weekends + 1 <= r.fair)
        .map((r) => `${r.name}: ${r.weekends}, fair ${r.fair.toFixed(1)}`),
    ).toEqual([]);
  });

  it("ICU sample, 6 weeks, seed 2; the options, the schedule page and the export say the same; the same seed gives it again", async () => {
    const { run, body, sharesOf, rowsOf, nameOf } = await generate(2);
    const shares = sharesOf(run);
    expect(
      shares
        .filter((r) => r.weekends + 1 <= r.fair)
        .map((r) => `${r.name}: ${r.weekends}, fair ${r.fair.toFixed(1)}`),
    ).toEqual([]);
    const id = run.scheduleId;
    const withId = { params: Promise.resolve({ id }) };

    // The schedule route, live, and the options as stored.
    const { GET: getSchedule } = await import("@/app/api/schedules/[id]/route");
    const readPage = async () =>
      (
        await getSchedule(new Request(`http://localhost/api/schedules/${id}`), {
          ...withId,
        })
      ).json();
    const page = await readPage();
    const { GET: getScenarios } = await import("@/app/api/scenarios/route");
    const options = await (
      await getScenarios(
        new Request(`http://localhost/api/scenarios?scheduleId=${id}`),
      )
    ).json();
    const most = Math.max(...shares.map((r) => r.weekends));
    expect(page.weekendShare.weekends).toBe(6);
    expect(page.weekendShare.most).toBe(most);
    const chosen = options.find(
      (o: { status: string }) => o.status === "selected",
    );
    expect(chosen.fairnessFigures.weekendShare).toMatchObject(
      page.weekendShare,
    );
    for (const o of options)
      for (const n of o.fairnessFigures.weekendShare.low)
        expect(o.figureNames[n.staffId]).toBe(nameOf.get(n.staffId));

    // The export's staff sheet.
    const { GET: getExport } =
      await import("@/app/api/schedules/[id]/export/route");
    const readSheet = async () => {
      const file = await getExport(
        new Request(`http://localhost/api/schedules/${id}/export`),
        withId,
      );
      return XLSX.utils.sheet_to_json<Record<string, string>>(
        XLSX.read(Buffer.from(await file.arrayBuffer())).Sheets[
          "Per-Staff List"
        ],
      );
    };
    const sheet = await readSheet();
    for (const r of shares)
      expect(
        new Set(
          sheet
            .filter((row) => row["Staff Name"] === r.name)
            .map((row) => row["Weekends Worked (All Units)"]),
        ),
        r.name,
      ).toEqual(new Set([String(r.weekends)]));

    // A record kept as history (1.32.10) is no weekend worked: all weekend
    // shifts of one nurse turned into such records leave her with none.
    const { db } = await import("@/db");
    const { assignment, shift } = await import("@/db/schema");
    const { retireRecord } = await import("@/lib/schedules/replaced-record");
    const one = shares.find((r) => r.weekends > 0)!;
    const kept = db
      .select({ id: assignment.id, date: shift.date, who: assignment.staffId })
      .from(assignment)
      .innerJoin(shift, eq(assignment.shiftId, shift.id))
      .where(eq(assignment.scheduleId, id))
      .all()
      .filter((a) => nameOf.get(a.who) === one.name && isWeekend(a.date));
    for (const a of kept) retireRecord(a.id);
    expect(page.weekendShare.fewest).toBeGreaterThan(0);
    expect((await readPage()).weekendShare.fewest).toBe(0);
    expect(
      new Set(
        (await readSheet())
          .filter((row) => row["Staff Name"] === one.name)
          .map((row) => row["Weekends Worked (All Units)"]),
      ),
    ).toEqual(new Set(["0"]));

    // A weekend worked in another unit counts here too, as on the card and
    // the schedule page (1.33.2).
    const other = await createScheduleForUnit("Med-Surg", PERIOD);
    const saturday = db
      .select({ id: shift.id, date: shift.date })
      .from(shift)
      .where(eq(shift.scheduleId, other))
      .all()
      .find((s) => s.date === SATURDAYS[0])!;
    const floated = db
      .insert(assignment)
      .values({
        shiftId: saturday.id,
        staffId: [...nameOf].find(([, name]) => name === one.name)![0],
        scheduleId: other,
        status: "assigned",
        isFloat: true,
      })
      .returning()
      .get();
    const inBoth = (await readPage()).weekendShare;
    expect(inBoth.fewest).toBe(1);
    expect(
      inBoth.low.find(
        (n: { staffId: string }) => n.staffId === floated.staffId,
      ),
    ).toMatchObject({ worked: 1 });
    expect(
      new Set(
        (await readSheet())
          .filter((row) => row["Staff Name"] === one.name)
          .map((row) => row["Weekends Worked (All Units)"]),
      ),
    ).toEqual(new Set(["1"]));
    db.delete(assignment).where(eq(assignment.id, floated.id)).run();

    // Generated again with the same seed: the same schedule.
    const before = rowsOf(run);
    const again = await generateForUnit("ICU", 2, PERIOD, body, id);
    expect(rowsOf(again)).toEqual(before);
  });
});
