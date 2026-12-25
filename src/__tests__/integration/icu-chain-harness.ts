/**
 * The hospital of the outside review of 1.37.0: one ICU (three day and two
 * night nurses, 12 hours, a charge nurse on each), sixteen nurses, and five
 * schedules in a row from July 6, 2026 to January 3, 2027 with leave, per-diem
 * dates and preferences. Generated in any order with real jobs, each published
 * before the next is made. Everything read back here is counted from the stored
 * rows by this file's own arithmetic; nothing of the engine is asked.
 */
import { vi } from "vitest";
import { addIsoDays, trackHandle } from "./sample-harness";

const UNIT = "ICU";
const WEEKS = [6, 6, 6, 6, 2];
export const MAX_IN_A_ROW = 2;

const dayOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();
/** The Saturday of a weekend date, or null for a weekday. */
export function saturdayOf(date: string): string | null {
  const day = dayOf(date);
  return day === 6 ? date : day === 0 ? addIsoDays(date, -1) : null;
}

export interface WorkedRow {
  staffId: string;
  date: string;
  scheduleId: string;
}

/** `seed`: the first period's; each later one's is one more. */
export async function icuChain(seed = 8720) {
  vi.resetModules();
  const { db, sqlite } = await import("@/db");
  trackHandle(sqlite);
  const s = await import("@/db/schema");
  const { eq } = await import("drizzle-orm");
  const { getAllEvaluators } = await import("@/lib/engine/rules");
  const { buildShiftInserts } = await import("@/lib/schedules/build-shifts");

  db.insert(s.unit)
    .values({
      name: UNIT,
      weekendShiftsRequired: 3,
      schedulePeriodWeeks: 6,
      minStaffDay: 3,
      minStaffNight: 2,
      maxConsecutiveWeekends: MAX_IN_A_ROW,
    })
    .run();
  for (const e of getAllEvaluators())
    db.insert(s.rule)
      .values({
        name: e.name,
        ruleType: e.type,
        category: e.category,
        parameters: { evaluator: e.id },
        isActive: true,
      })
      .run();
  const definition = (
    id: string,
    shiftType: "day" | "night",
    startTime: string,
    endTime: string,
    requiredStaffCount: number,
  ) => ({
    id,
    name: id,
    shiftType,
    startTime,
    endTime,
    durationHours: 12,
    unit: UNIT,
    requiredStaffCount,
    requiresChargeNurse: true,
    countsTowardStaffing: true,
  });
  const definitions = [
    definition("day", "day", "07:00", "19:00", 3),
    definition("night", "night", "19:00", "07:00", 2),
  ];
  db.insert(s.shiftDefinition).values(definitions).run();

  const nurse = (i: number) => `qa-${String(i).padStart(2, "0")}`;
  for (let i = 1; i <= 16; i++) {
    const lead = i <= 5 || i === 13 || i === 15;
    db.insert(s.staff)
      .values({
        id: nurse(i),
        firstName: "Synthetic",
        lastName: nurse(i),
        role: "RN",
        employmentType:
          i <= 10
            ? "full_time"
            : i <= 12
              ? "part_time"
              : i <= 14
                ? "per_diem"
                : "agency",
        fte: i <= 10 ? 0.9 : i <= 12 ? 0.6 : 0,
        hourlyRate: i <= 5 ? 42 : i <= 12 ? 38 : i <= 14 ? 50 : 90,
        hireDate: "2024-01-01",
        icuCompetencyLevel: lead ? 5 : i === 10 ? 2 : 3,
        isChargeNurseQualified: lead,
        certifications: [],
        homeUnit: UNIT,
        weekendExempt: i === 10,
        isActive: true,
      })
      .run();
    db.insert(s.staffPreferences)
      .values({
        staffId: nurse(i),
        preferredShift:
          i === 1 || i === 6 ? "day" : i === 2 || i === 7 ? "night" : "any",
        preferredDaysOff: i === 8 ? ["Saturday"] : i === 9 ? ["Wednesday"] : [],
        maxConsecutiveDays: 3,
        maxHoursPerWeek: 40,
      })
      .run();
  }
  for (const [name, date] of [
    ["Labor Day", "2026-09-07"],
    ["Columbus Day", "2026-10-12"],
    ["Veterans Day", "2026-11-11"],
    ["Thanksgiving", "2026-11-26"],
    ["Christmas Eve", "2026-12-24"],
    ["Christmas Day", "2026-12-25"],
    ["New Year", "2027-01-01"],
  ])
    db.insert(s.publicHoliday)
      .values({ name, date, year: Number(date.slice(0, 4)) })
      .run();

  const periods: { id: string; start: string; end: string }[] = [];
  let start = "2026-07-06";
  WEEKS.forEach((weeks, i) => {
    const end = addIsoDays(start, weeks * 7 - 1);
    const { id } = db
      .insert(s.schedule)
      .values({
        name: `Period ${i + 1}`,
        startDate: start,
        endDate: end,
        unit: UNIT,
        status: "draft",
      })
      .returning()
      .get();
    for (const shift of buildShiftInserts(id, start, end, definitions))
      db.insert(s.shift).values(shift).run();
    for (const [staffId, from] of [
      [nurse((i % 5) + 1), 9],
      [nurse((i % 4) + 6), 14],
    ] as const)
      db.insert(s.staffLeave)
        .values({
          staffId,
          startDate: addIsoDays(start, from),
          endDate: addIsoDays(start, from + 3),
          leaveType: "vacation",
          status: "approved",
        })
        .run();
    for (const [staffId, days] of [
      [nurse(13), [0, 6]],
      [nurse(14), [1, 3, 5]],
    ] as const) {
      const availableDates = Array.from({ length: weeks * 7 }, (_, d) =>
        addIsoDays(start, d),
      ).filter((d) => (days as readonly number[]).includes(dayOf(d)));
      db.insert(s.prnAvailability)
        .values({ staffId, scheduleId: id, availableDates })
        .run();
    }
    periods.push({ id, start, end });
    start = addIsoDays(end, 1);
  });

  /** Generates period `i` (0 to 4) with a real job and publishes it. */
  const generate = async (i: number) => {
    const { runGenerationJob } = await import("@/lib/engine/scheduler/runner");
    const { id } = periods[i];
    const job = db
      .insert(s.generationJob)
      .values({ scheduleId: id, status: "pending", progress: 0 })
      .returning()
      .get();
    await runGenerationJob(job.id, id, { seed: seed + i });
    const done = db
      .select()
      .from(s.generationJob)
      .where(eq(s.generationJob.id, job.id))
      .get()!;
    if (done.status !== "completed") throw new Error(`${done.error}`);
    db.update(s.schedule)
      .set({ status: "published", publishedAt: new Date().toISOString() })
      .where(eq(s.schedule.id, id))
      .run();
  };

  const rows = (): WorkedRow[] =>
    db
      .select({
        staffId: s.assignment.staffId,
        date: s.shift.date,
        scheduleId: s.assignment.scheduleId,
      })
      .from(s.assignment)
      .innerJoin(s.shift, eq(s.assignment.shiftId, s.shift.id))
      .all();
  const regular = new Set(Array.from({ length: 12 }, (_, i) => nurse(i + 1)));

  return { db, schema: s, periods, generate, rows, regular };
}

/**
 * Every run of more than the maximum that a regular nurse works across `rows`
 * and that holds a weekend of `scheduleId`: whose, and its Saturdays.
 */
export function longRuns(
  rows: readonly WorkedRow[],
  regular: ReadonlySet<string>,
  scheduleId: string,
): { staffId: string; run: string[] }[] {
  const out: { staffId: string; run: string[] }[] = [];
  for (const staffId of [...regular].sort()) {
    const hers = rows.filter((r) => r.staffId === staffId);
    const all = new Set(hers.flatMap((r) => saturdayOf(r.date) ?? []));
    const here = new Set(
      hers
        .filter((r) => r.scheduleId === scheduleId)
        .flatMap((r) => saturdayOf(r.date) ?? []),
    );
    for (const first of [...all].sort()) {
      if (all.has(addIsoDays(first, -7))) continue;
      const run = [first];
      for (let w = addIsoDays(first, 7); all.has(w); w = addIsoDays(w, 7))
        run.push(w);
      if (run.length > MAX_IN_A_ROW && run.some((w) => here.has(w)))
        out.push({ staffId, run });
    }
  }
  return out;
}
