/**
 * Applying an option gives the schedule its card shows, and applying Fairness
 * Optimized again gives back the schedule as generated: the stored rows, the flags,
 * the dollars, the hours, the "By nurse" grid, Analytics, the Leader page, the Excel
 * file (1.41.4; what is compared: `whole-state.ts`). Until then Apply lost the mark of a nurse outside the home unit, and
 * the "Shifts outside the home unit" flags went with it (demo walk, 26 December 2026:
 * 15 flags, then 13).
 */
import { expect, it, vi } from "vitest";
import { buildSampleWorkbook } from "@/lib/demo/sample-hospital";
import { rosterK } from "./fillable-rosters";
import {
  TODAY,
  addIsoDays,
  createScheduleForUnit,
  generateForUnit,
  importWorkbook,
  useScratchDatabase,
} from "./sample-harness";
import { icuNursesOnLeave } from "./seen-schedule";
import { applyOption, differences, wholeState } from "./whole-state";

useScratchDatabase();
vi.setConfig({ testTimeout: 300_000 });
vi.spyOn(console, "log").mockImplementation(() => {});

type Row = { shiftId: string; staffId: string; isFloat: boolean };
interface Card {
  id: string;
  name: string;
  offered: boolean | null;
  estimatedCost: { total: number };
  facts: { overtimeShifts: number; agencyShifts: number };
  assignmentSnapshot: {
    shiftId: string;
    staffId: string;
    isChargeNurse: boolean;
    isOvertime: boolean;
  }[];
  perDiemWeekendsLine: string | null;
  runsIntoNextLine: string | null;
}

/** The nurses working away from their home unit, worked out from the staff list and the shifts. */
async function awayFromHome(rows: Row[]): Promise<string[]> {
  const { db } = await import("@/db");
  const s = await import("@/db/schema");
  const { eq } = await import("drizzle-orm");
  const homeOf = new Map(
    db
      .select()
      .from(s.staff)
      .all()
      .map((p) => [p.id, p.homeUnit]),
  );
  const unitOf = new Map(
    db
      .select({ id: s.shift.id, unit: s.shiftDefinition.unit })
      .from(s.shift)
      .innerJoin(
        s.shiftDefinition,
        eq(s.shift.shiftDefinitionId, s.shiftDefinition.id),
      )
      .all()
      .map((x) => [x.id, x.unit]),
  );
  return rows
    .filter((r) => {
      const home = homeOf.get(r.staffId);
      return home && home !== unitOf.get(r.shiftId);
    })
    .map((r) => `${r.shiftId} ${r.staffId}`)
    .sort();
}

/**
 * The fields of the stored rows that `wholeState` or the comparison with a card leaves
 * out: who wrote the row, that it has its times, and that what neither Generate nor
 * Apply gives is empty.
 */
async function writtenBy(
  scheduleId: string,
  source: "auto_generated" | "scenario_applied",
  label: string,
) {
  const { db } = await import("@/db");
  const s = await import("@/db/schema");
  const { eq } = await import("drizzle-orm");
  const homeOf = new Map(
    db
      .select()
      .from(s.staff)
      .all()
      .map((p) => [p.id, p.homeUnit]),
  );
  const rows = db
    .select()
    .from(s.assignment)
    .where(eq(s.assignment.scheduleId, scheduleId))
    .all();
  expect(rows.length).toBeGreaterThan(0);
  for (const row of rows) {
    const { id, shiftId, staffId, isChargeNurse, isOvertime, ...rest } = row;
    const { createdAt, updatedAt, isFloat, floatFromUnit, ...fixed } = rest;
    const which = `${label}, ${source}: ${id} ${shiftId} ${isChargeNurse} ${isOvertime}`;
    expect(fixed, which).toEqual({
      scheduleId,
      status: "assigned",
      assignmentSource: source,
      agencyReason: null,
      safeHarborInvoked: false,
      safeHarborFormId: null,
      notes: null,
    });
    expect(Date.parse(createdAt) && Date.parse(updatedAt), which).toBeTruthy();
    expect(floatFromUnit, which).toBe(isFloat ? homeOf.get(staffId) : null);
  }
}

/** Cost Optimized, then Fairness Optimized again; answers what the case held. */
async function applyBoth(scheduleId: string, label: string) {
  const marks = async (rows: Row[]) =>
    expect(
      rows
        .filter((r) => r.isFloat)
        .map((r) => `${r.shiftId} ${r.staffId}`)
        .sort(),
      `${label}: marked as outside the home unit`,
    ).toEqual(await awayFromHome(rows));

  const generated = await wholeState(scheduleId);
  await marks(generated.rows);
  await writtenBy(scheduleId, "auto_generated", label);
  const cards = generated.cards as unknown as Card[];
  const cost = cards.find((c) => c.name === "Cost Optimized")!;
  const fair = cards.find((c) => c.name === "Fairness Optimized")!;

  // What the Cost card says is what is stored once it is applied.
  await applyOption(cost, "A test of Apply");
  const applied = await wholeState(scheduleId);
  await marks(applied.rows);
  await writtenBy(scheduleId, "scenario_applied", label);
  const pick = (list: Card["assignmentSnapshot"]) =>
    list
      .map(
        (a) =>
          `${a.shiftId} ${a.staffId} ${a.isChargeNurse ? "charge" : ""} ${a.isOvertime ? "overtime" : ""}`,
      )
      .sort();
  expect(pick(applied.rows), `${label}: Cost rows`).toEqual(
    pick(cost.assignmentSnapshot),
  );
  expect(applied.dollars.total, `${label}: Cost dollars`).toBe(
    cost.estimatedCost.total,
  );
  expect(
    applied.rows.filter((r) => r.isOvertime).length,
    `${label}: Cost overtime`,
  ).toBe(cost.facts.overtimeShifts);
  expect(
    [applied.page.perDiemWeekendsLine, applied.page.runsIntoNextLine],
    `${label}: Cost lines`,
  ).toEqual([cost.perDiemWeekendsLine, cost.runsIntoNextLine]);
  // Not one figure of either card moves because an option was applied.
  const figures = (list: unknown) =>
    (list as Record<string, unknown>[]).map(
      ({ status: _, scheduleCostNow: __, ...rest }) => rest,
    );
  expect(
    differences(figures(generated.cards), figures(applied.cards)),
    `${label}: cards`,
  ).toEqual([]);

  await applyOption(fair);
  await writtenBy(scheduleId, "scenario_applied", label);
  expect(
    differences(generated, await wholeState(scheduleId)),
    `${label}: generated, then applied again`,
  ).toEqual([]);
  return {
    away: generated.rows.filter((r) => r.isFloat).length,
    awayInCost: applied.rows.filter((r) => r.isFloat).length,
    flags: [
      generated.flags.softViolations.length,
      applied.flags.softViolations.length,
    ],
    offered: cost.offered,
  };
}

/** The steps the audit entry of the schedule says were taken. */
async function stepsOf(scheduleId: string) {
  const { db } = await import("@/db");
  const s = await import("@/db/schema");
  const { eq } = await import("drizzle-orm");
  const entry = db
    .select()
    .from(s.exceptionLog)
    .where(eq(s.exceptionLog.entityId, scheduleId))
    .all()
    .map((e) => e.newState as Record<string, never> | null)
    .find((n) => n?.variant === "fair") as unknown as {
    perDiemMoves: unknown[];
    storedCandidate: string;
    candidates: Record<
      string,
      { weekendTrade: { kept: boolean; holidays?: { kept: boolean } } | null }
    >;
  };
  const trade = entry.candidates[entry.storedCandidate].weekendTrade;
  return {
    perDiemMoves: entry.perDiemMoves.length,
    weekendsTraded: !!trade?.kept,
    holidaysExchanged: !!trade?.holidays?.kept,
  };
}

/** Both units for `periods` runs of `weeks` weeks, each posted before the next. */
async function run(
  workbook: Buffer,
  start: string,
  periods: number,
  weeks = 4,
  seed?: number,
) {
  const body = await importWorkbook(workbook);
  const out = [];
  for (let k = 0; k < periods; k++)
    for (const unit of ["Med-Surg", "ICU"]) {
      const g = await generateForUnit(
        unit,
        seed,
        {
          start: addIsoDays(start, 7 * weeks * k),
          end: addIsoDays(start, 7 * weeks * (k + 1) - 1),
        },
        body,
      );
      out.push({
        ...(await applyBoth(g.scheduleId, `${unit} ${k}`)),
        ...(await stepsOf(g.scheduleId)),
      });
    }
  return out;
}

it("the demo path, short-staffed: the flags of nurses outside the home unit stay", async () => {
  const today = new Date("2026-12-26T12:00:00Z");
  vi.setSystemTime(today);
  const seen = await run(
    buildSampleWorkbook(today, { shortStaffed: true }),
    "2026-12-28",
    2,
  );
  expect(seen.map((s) => s.away)).toEqual([2, 0, 4, 0]);
  expect(seen.map((s) => s.flags[0])).toEqual([15, 15, 15, 9]);
  // The steps after the build are in these four: shifts past contract given to
  // per-diem nurses (1.41.0), the weekend trade and the holiday exchange.
  expect(seen[0].perDiemMoves).toBeGreaterThan(0);
  expect(seen[2]).toMatchObject({
    weekendsTraded: true,
    holidaysExchanged: true,
  });
});

it("the normal sample, over Thanksgiving and Christmas", async () => {
  const seen = await run(buildSampleWorkbook(TODAY), "2026-11-23", 2);
  expect(seen.some((s) => s.weekendsTraded)).toBe(true);
  expect(seen.some((s) => s.holidaysExchanged)).toBe(true);
});

it("a roster with vacancies", async () => {
  const seen = await run(rosterK(), "2026-11-23", 1, 6, 1);
  for (const s of seen) {
    expect(s.away).toBeGreaterThan(0);
    expect(s.perDiemMoves).toBeGreaterThan(0);
    expect(s.offered).toBe(true);
  }
});

it("Generate all units, the ICU borrowing Med-Surg nurses", async () => {
  await importWorkbook(buildSampleWorkbook(TODAY));
  const period = { start: "2026-11-23", end: "2026-12-20" };
  await icuNursesOnLeave(period);
  const ids: string[] = [];
  for (const unit of ["Med-Surg", "ICU"])
    ids.push(await createScheduleForUnit(unit, period));
  const { createGroupJobs, runGenerationGroup } =
    await import("@/lib/engine/scheduler/group");
  await runGenerationGroup(createGroupJobs(ids));
  const seen = [];
  for (const id of ids) seen.push(await applyBoth(id, id));
  expect(seen[1].away).toBeGreaterThan(0);
});
