/**
 * Fairness Optimized holds nobody past contract whom a per-diem nurse could
 * relieve (1.41.0; founder, 2026-12-25), through the real import and generation
 * job, with the seed the app gives itself. The case that raised it: the
 * short-staffed sample downloaded on 25 December 2026, where Tiffany Ross worked
 * 144 hours on a contract of 96 while per-diem nurses had offered those days.
 * "As picked" is the build the choice fell on, from the audit entry: the
 * schedule shown before 1.41.0.
 */
import { describe, expect, it, vi } from "vitest";
import { buildSampleWorkbook } from "@/lib/demo/sample-hospital";
import {
  FAIRNESS_STEPS,
  compareFairness,
  stepValue,
  type FairnessFigures,
} from "@/lib/scenarios/fairness-order";
import {
  extraHoursNote,
  noteText,
  pastContractNote,
} from "@/lib/scenarios/variant-wording";
import { vacancyRosterWorkbook } from "../helpers/vacancy-roster";
import { rosterD, rosterK } from "./fillable-rosters";
import {
  stepMadeWorse,
  weekendRunsOf,
  workedRows,
  type StepCall,
} from "./per-diem-load";
import {
  TODAY,
  addIsoDays,
  generateForUnit,
  importWorkbook,
  useScratchDatabase,
} from "./sample-harness";

useScratchDatabase();
vi.setConfig({ testTimeout: 300_000 });
vi.spyOn(console, "log").mockImplementation(() => {});

// What the step got and gave back, noted; nothing is changed.
const step = vi.hoisted(() => ({ calls: [] as unknown[] }));
vi.mock("@/lib/engine/scheduler/past-contract", async (original) => {
  const real =
    await original<typeof import("@/lib/engine/scheduler/past-contract")>();
  const settlePastContract: typeof real.settlePastContract = (
    rows,
    context,
  ) => {
    const result = real.settlePastContract(rows, context);
    step.calls.push({ rows, context, result });
    return result;
  };
  return { ...real, settlePastContract };
});

interface Summary {
  figures: FairnessFigures;
  dollars: number | null;
  agency: number;
  staffOvertime: number;
  placesShort: number;
  chargeMissing: number;
  supervisorMissing: number;
}

/** What one generated schedule's two rows and audit entries hold. */
async function look(scheduleId: string) {
  const { db } = await import("@/db");
  const s = await import("@/db/schema");
  const { eq } = await import("drizzle-orm");
  const { buildSchedulerContext } = await import("@/lib/engine/scheduler");
  const { contractHours } = await import("@/lib/engine/scheduler/contract");
  const { buildStateFrom } =
    await import("@/lib/engine/scheduler/understaffed");
  const ctx = buildSchedulerContext(scheduleId);
  const rows = db
    .select()
    .from(s.scenario)
    .where(eq(s.scenario.scheduleId, scheduleId))
    .all();
  const entries = db
    .select()
    .from(s.exceptionLog)
    .where(eq(s.exceptionLog.entityId, scheduleId))
    .all()
    .filter((e) => e.action === "schedule_auto_generated");
  const entry = (variant: string) =>
    entries.find(
      (e) => (e.newState as { variant: string }).variant === variant,
    )!;
  const audit = entry("fair").newState as {
    storedCandidate: string;
    candidates: Record<string, Summary>;
    asShown: Summary | null;
    perDiemMoves: { from: string; to: string }[];
  };
  const nameOf = (id: string) => {
    const p = ctx.staffMap.get(id)!;
    return `${p.firstName} ${p.lastName}`;
  };
  const read = (name: string) => {
    const row = rows.find((r) => r.name === name)!;
    const drafts = row.assignmentSnapshot!.map((a) => {
      const sh = ctx.shiftMap.get(a.shiftId)!;
      return { ...sh, ...a, isFloat: false, floatFromUnit: null };
    });
    const held = contractHours(buildStateFrom(drafts, ctx), ctx);
    const kind = (type: string) =>
      drafts.filter((d) => ctx.staffMap.get(d.staffId)?.employmentType === type)
        .length;
    return {
      row,
      figures: row.fairnessFigures as FairnessFigures,
      past: Object.entries(held)
        .filter(([, h]) => h.hours > h.target)
        .map(([id, h]) => `${nameOf(id)} ${h.hours} on ${h.target}`),
      hoursOf: (name: string) =>
        Object.entries(held).find(([id]) => nameOf(id) === name)?.[1],
      perDiem: kind("per_diem"),
      agency: kind("agency"),
    };
  };
  return {
    fair: read("Fairness Optimized"),
    cost: read("Cost Optimized"),
    picked: audit.candidates[audit.storedCandidate],
    audit,
    /** Nurses whose home is another unit. */
    visitors: ctx.staffList
      .filter((p) => p.homeUnit && p.homeUnit !== ctx.scheduleUnit)
      .map((p) => nameOf(p.id)),
    names: Object.fromEntries(ctx.staffList.map((p) => [p.id, nameOf(p.id)])),
    said: { fair: entry("fair").description, cost: entry("cost").description },
  };
}

/** Both units for `periods` runs of four weeks, each posted before the next. */
async function generate(
  workbook: Buffer,
  start: string,
  periods = 2,
  seed?: number,
  weeks = 4,
) {
  const body = await importWorkbook(workbook);
  const out: (Awaited<ReturnType<typeof look>> & {
    label: string;
    madeWorse: string[];
    runsOf: (name: string) => { before: string[][]; after: string[][] };
  })[] = [];
  for (let k = 0; k < periods; k++)
    for (const unit of ["Med-Surg", "ICU"]) {
      const period = {
        start: addIsoDays(start, 7 * weeks * k),
        end: addIsoDays(start, 7 * weeks * (k + 1) - 1),
      };
      step.calls = [];
      const run = await generateForUnit(unit, seed, period, body);
      const [call] = step.calls as StepCall[];
      const rows = await workedRows();
      expect(run.result.hardViolations, `${unit} ${period.start}`).toEqual([]);
      out.push({
        ...(await look(run.scheduleId)),
        label: `${unit} ${period.start}`,
        /** Whom the step itself left worse off, weekends and hours of the week. */
        madeWorse: stepMadeWorse(call, rows),
        /** The weekends in a row of a nurse, this schedule's and those beside it. */
        runsOf: (name: string) => {
          const [id] = [...call.context.staffMap].find(
            ([, p]) => `${p.firstName} ${p.lastName}` === name,
          )!;
          const others = rows.filter((r) => r.scheduleId !== run.scheduleId);
          return {
            before: weekendRunsOf(id, call.rows, others),
            after: weekendRunsOf(id, call.result.assignments, others),
          };
        },
      });
      const { db } = await import("@/db");
      const { schedule } = await import("@/db/schema");
      const { eq } = await import("drizzle-orm");
      db.update(schedule)
        .set({ status: "published", publishedAt: new Date().toISOString() })
        .where(eq(schedule.id, run.scheduleId))
        .run();
    }
  return out;
}

type Seen = Awaited<ReturnType<typeof generate>>[number];

/** Nothing in the order, the cover, overtime or agency is worse than as picked, and Cost never ranks above. */
function noWorse({ label, fair, cost, picked, audit, madeWorse }: Seen) {
  expect(madeWorse, `${label}: worse off by the step`).toEqual([]);
  for (const step of FAIRNESS_STEPS)
    expect(
      stepValue(fair.figures, step),
      `${label}: ${step}`,
    ).toBeLessThanOrEqual(stepValue(picked.figures, step));
  const shown = audit.asShown ?? picked;
  for (const key of [
    "staffOvertime",
    "agency",
    "placesShort",
    "chargeMissing",
    "supervisorMissing",
  ] as const)
    expect(shown[key], `${label}: ${key}`).toBeLessThanOrEqual(picked[key]);
  expect(fair.agency, label).toBe(shown.agency);
  expect(
    compareFairness(fair.figures, cost.figures),
    `${label}: Cost ranks above Fairness`,
  ).toBeLessThanOrEqual(0);
}

const nextMonday = (iso: string) => {
  let d = addIsoDays(iso, 1);
  while (new Date(`${d}T00:00:00Z`).getUTCDay() !== 1) d = addIsoDays(d, 1);
  return d;
};

describe("a per-diem nurse before a regular nurse past contract", () => {
  it.each(["2026-12-25", "2027-01-09", "2027-01-26", "2027-02-11"])(
    "short-staffed sample downloaded on %s: nobody is past contract in Fairness Optimized, nothing is worse, and Cost Optimized names whom it is",
    async (day) => {
      const today = new Date(`${day}T12:00:00Z`);
      vi.setSystemTime(today);
      const seen = await generate(
        buildSampleWorkbook(today, { shortStaffed: true }),
        nextMonday(day),
      );
      for (const o of seen) {
        expect(o.fair.past, `${o.label}: past contract`).toEqual([]);
        expect(pastContractNote(o.fair.figures, o.names)).toBeNull();
        noWorse(o);
        if (!o.cost.row.offered) continue;
        // The card, and the change log, name exactly those Cost puts past contract.
        const note = extraHoursNote(o.cost.figures, o.names);
        expect(
          (note?.lines ?? []).map((l) => l.split(":")[0]).sort(),
          o.label,
        ).toEqual(o.cost.past.map((p) => p.replace(/ \d+ on \d+$/, "")).sort());
        if (note) expect(o.said.cost).toContain(noteText(note));
      }
      if (day !== "2026-12-25") return;
      // The case that raised it: the per-diem nurses hold the four shifts.
      const [first] = seen;
      expect(first.fair.hoursOf("Tiffany Ross")).toEqual({
        hours: 96,
        target: 96,
      });
      expect(first.audit.perDiemMoves).toHaveLength(4);
      expect(first.fair.perDiem).toBe(7 + 4);
      expect(first.said.cost).toContain(
        "Tiffany Ross: 144 hours here, 96 in Fairness Optimized (contract 96)",
      );
    },
  );

  // Found by the review of 1.41.0: the step counted no per-diem weekends.
  it.each([
    ["2026-12-25", ["2027-01-10", "2027-01-24"]],
    ["2027-01-09", ["2027-01-24"]],
  ])(
    "downloaded on %s: Natalie Price, with the Sundays %j, is not given a third weekend in a row",
    async (day, sundays) => {
      const today = new Date(`${day}T12:00:00Z`);
      vi.setSystemTime(today);
      const [first] = await generate(
        buildSampleWorkbook(today, { shortStaffed: true }),
        nextMonday(day),
        1,
      );
      const { before, after } = first.runsOf("Natalie Price");
      expect(before.flat().map((sat) => addIsoDays(sat, 1))).toEqual(sundays);
      expect(Math.max(...after.map((r) => r.length))).toBeLessThan(3);
    },
  );

  it.each(["2027-09-14", "2027-11-10", "2027-12-22"])(
    "short-staffed sample downloaded on %s: nobody is worse off, and who is still past contract is named",
    async (day) => {
      const today = new Date(`${day}T12:00:00Z`);
      vi.setSystemTime(today);
      for (const o of await generate(
        buildSampleWorkbook(today, { shortStaffed: true }),
        nextMonday(day),
      )) {
        noWorse(o);
        expect(
          (pastContractNote(o.fair.figures, o.names)?.lines ?? [])
            .map((l) => l.split(":")[0])
            .sort(),
          o.label,
        ).toEqual(o.fair.past.map((p) => p.replace(/ \d+ on \d+$/, "")).sort());
      }
    },
  );

  // Uma Iyer's run went from 5 weekends to 12 on roster K, seed 1; on seed 3 a
  // week went from 36 hours to 12 on a contract of 24.
  it.each([
    ["K", 1, 6, rosterK],
    ["K", 3, 6, rosterK],
    ["D", 3, 4, rosterD],
    ["A", 4, 6, () => vacancyRosterWorkbook(TODAY)],
  ] as const)(
    "roster %s, seed %i, two periods: nobody is worse off",
    async (_, seed, weeks, workbook) => {
      vi.setSystemTime(TODAY);
      const seen = await generate(workbook(), "2026-11-23", 2, seed, weeks);
      expect(
        seen.flatMap((o) => o.madeWorse.map((line) => `${o.label}, ${line}`)),
      ).toEqual([]);
      for (const o of seen) noWorse(o);
      expect(seen.some((o) => o.audit.perDiemMoves.length > 0)).toBe(true);
    },
  );

  it("the full sample: the rule never fires, and the schedule shown is the build picked", async () => {
    const day = "2026-12-25";
    const today = new Date(`${day}T12:00:00Z`);
    vi.setSystemTime(today);
    for (const o of await generate(
      buildSampleWorkbook(today),
      nextMonday(day),
    )) {
      expect(o.audit.perDiemMoves, o.label).toEqual([]);
      expect(o.audit.asShown, o.label).toBeNull();
      expect(o.fair.figures, o.label).toEqual(o.picked.figures);
      expect(extraHoursNote(o.cost.figures, o.names), o.label).toBeNull();
      noWorse(o);
    }
  });

  it.each([
    ["D", rosterD],
    ["K", rosterK],
  ])(
    "vacancy roster %s: nothing is worse, and Fairness Optimized names who is still past contract",
    async (_, workbook) => {
      vi.setSystemTime(TODAY);
      const seen = await generate(workbook(), "2026-11-23", 1, 2);
      for (const o of seen) {
        noWorse(o);
        const note = pastContractNote(o.fair.figures, o.names);
        // Everyone of the unit; a nurse of another unit only when the hours
        // there are part of it.
        const said = (note?.lines ?? []).map((l) => l.split(":")[0]);
        const own = o.fair.past.map((p) => p.replace(/ \d+ on \d+$/, ""));
        expect(
          said.filter((n) => !o.visitors.includes(n)).sort(),
          o.label,
        ).toEqual(own.sort());
        for (const line of note?.lines ?? [])
          if (o.visitors.includes(line.split(":")[0]))
            expect(line, o.label).toContain("in other units");
        if (note) expect(o.said.fair).toContain(noteText(note));
      }
      expect(seen.some((o) => o.audit.perDiemMoves.length > 0)).toBe(true);
    },
  );
});
