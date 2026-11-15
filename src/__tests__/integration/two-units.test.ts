/**
 * The two units of the demo hospital, checked TOGETHER. The sample has three
 * cross-trained nurses (two Med-Surg RNs trained for the ICU, one ICU RN
 * trained for Med-Surg), so the rules that cross units are real here: a nurse
 * works only in a unit she is qualified for, and what she works in the other
 * unit's schedule (same dates) counts for overlap, rest, the 60-hour limit,
 * overtime and her contract target.
 *
 * Seeds 1 to 3 on the first date alignment, Med-Surg generated first and then
 * the ICU (seed 1 also regenerates Med-Surg afterwards), and seed 1 once in the
 * other order. Plus one focused case: two cross-trained Med-Surg RNs are put on
 * ICU shifts by hand (the assignment route) before Med-Surg is generated, so
 * the cross-unit machinery is exercised whatever the generator would do on its
 * own. (On a roster sized at 110% of need, a cross-trained nurse may get no
 * shift in the other unit at all; the main runs do not require that she floats.)
 *
 * The scratch-DB hooks and the import / generate helpers live in
 * ./sample-harness.ts; fair-hours bounds 1 to 6 in ./fair-bounds.ts.
 */
import { describe, it, expect, vi } from "vitest";
import { buildSampleWorkbook } from "@/lib/demo/sample-hospital";
import { isQualifiedForUnit } from "@/lib/staffing/unit-qualification";
import {
  SCHEDULE_END,
  SCHEDULE_START,
  TODAY,
  createScheduleForUnit,
  generateForUnit,
  importWorkbook,
  useScratchDatabase,
} from "./sample-harness";
import type { Generated, ImportBody } from "./sample-harness";
import { ICU_MIX, MED_SURG_MIX, unitBounds } from "./fair-bounds";

vi.setConfig({ testTimeout: 180_000 });

useScratchDatabase();

const PERIOD = { start: SCHEDULE_START, end: SCHEDULE_END };
const MIXES = { "Med-Surg": MED_SURG_MIX, ICU: ICU_MIX } as const;
type UnitName = keyof typeof MIXES;

/** The three cross-trained nurses of the sample, by "First Last". */
const CROSS_TRAINED = {
  "Tiffany Ross": "ICU",
  "Kevin Turner": "ICU",
  "Naomi Whitaker": "Med-Surg",
} as const;

/** A working assignment with real times, whatever schedule it is in. */
type Worked = {
  staffId: string;
  scheduleId: string;
  unit: string;
  date: string;
  start: Date;
  end: Date;
  hours: number;
};

/** Every working assignment in the database, with its shift's real start and end. */
async function loadWorked(): Promise<Worked[]> {
  const { db } = await import("@/db");
  const s = await import("@/db/schema");
  const { eq } = await import("drizzle-orm");
  const { isWorkingStatus } = await import("@/lib/staffing/load");
  const { toDateTime, shiftEndDateTime } =
    await import("@/lib/engine/scheduler/state");
  return db
    .select({
      status: s.assignment.status,
      staffId: s.assignment.staffId,
      scheduleId: s.assignment.scheduleId,
      unit: s.schedule.unit,
      date: s.shift.date,
      startTime: s.shiftDefinition.startTime,
      hours: s.shiftDefinition.durationHours,
    })
    .from(s.assignment)
    .innerJoin(s.shift, eq(s.assignment.shiftId, s.shift.id))
    .innerJoin(
      s.shiftDefinition,
      eq(s.shift.shiftDefinitionId, s.shiftDefinition.id),
    )
    .innerJoin(s.schedule, eq(s.assignment.scheduleId, s.schedule.id))
    .all()
    .filter((r) => isWorkingStatus(r.status))
    .map((r) => ({
      staffId: r.staffId,
      scheduleId: r.scheduleId,
      unit: r.unit,
      date: r.date,
      start: toDateTime(r.date, r.startTime),
      end: shiftEndDateTime(r.date, r.startTime, r.hours),
      hours: r.hours,
    }));
}

/**
 * Overlap, rest below 10 hours, more than 60 hours in 7 days and more than 40
 * in a calendar week (Monday to Sunday), per nurse across every schedule.
 */
async function crossUnitProblems(
  worked: Worked[],
  nameOf: (staffId: string) => string,
) {
  const { addDays, getWeekStart } =
    await import("@/lib/engine/scheduler/state");
  const byStaff = new Map<string, Worked[]>();
  for (const w of worked) {
    byStaff.set(w.staffId, [...(byStaff.get(w.staffId) ?? []), w]);
  }
  const overlap: string[] = [];
  const rest: string[] = [];
  const sixty: string[] = [];
  const week: string[] = [];
  const label = (w: Worked) => `${w.date} ${w.start.getHours()}:00 ${w.unit}`;
  for (const [staffId, list] of byStaff) {
    list.sort((a, b) => a.start.getTime() - b.start.getTime());
    let latest: Worked | undefined;
    for (const w of list) {
      if (latest) {
        const gapHours = (w.start.getTime() - latest.end.getTime()) / 3_600_000;
        if (gapHours < 0)
          overlap.push(`${nameOf(staffId)}: ${label(latest)} / ${label(w)}`);
        else if (gapHours < 10)
          rest.push(
            `${nameOf(staffId)}: ${gapHours} h between ${label(latest)} and ${label(w)}`,
          );
      }
      if (!latest || w.end > latest.end) latest = w;
    }
    for (const w of list) {
      const last = addDays(w.date, 6);
      const hours = list
        .filter((x) => x.date >= w.date && x.date <= last)
        .reduce((n, x) => n + x.hours, 0);
      if (hours > 60)
        sixty.push(`${nameOf(staffId)}: ${hours} h from ${w.date}`);
    }
    const perWeek = new Map<string, number>();
    for (const w of list) {
      const key = getWeekStart(w.date);
      perWeek.set(key, (perWeek.get(key) ?? 0) + w.hours);
    }
    for (const [key, hours] of perWeek)
      if (hours > 40)
        week.push(`${nameOf(staffId)}: ${hours} h in week ${key}`);
  }
  return { overlap, rest, sixty, week };
}

/** Whether a unit's job warnings and the checker's staffing violations agree, and the rest of "checked together". */
async function checkTogether(runs: Record<UnitName, Generated>, label: string) {
  const { evaluateSchedule } = await import("@/lib/engine/rule-engine");
  const units = Object.keys(runs) as UnitName[];
  const staffById = runs[units[0]].staffById;
  const nameOf = (staffId: string) => {
    const p = staffById.get(staffId);
    return `${p?.firstName} ${p?.lastName}`;
  };

  // No overlap, 10 hours' rest, 60 hours in 7 days, 40 in a week, across units.
  const worked = await loadWorked();
  const problems = await crossUnitProblems(worked, nameOf);
  expect.soft(problems.overlap, `${label}: overlapping shifts`).toEqual([]);
  expect.soft(problems.rest, `${label}: under 10 hours' rest`).toEqual([]);
  expect.soft(problems.sixty, `${label}: over 60 hours in 7 days`).toEqual([]);
  expect.soft(problems.week, `${label}: over 40 hours in a week`).toEqual([]);

  const lines: string[] = [];
  for (const unit of units) {
    const run = runs[unit];

    // Every assignment's nurse is qualified for its unit.
    const unqualified = run.working
      .filter((a) => {
        const p = run.staffById.get(a.staffId);
        return (
          !p ||
          !isQualifiedForUnit(
            {
              homeUnit: p.homeUnit,
              crossTrainedUnits: p.crossTrainedUnits ?? [],
            },
            unit,
          )
        );
      })
      .map((a) => nameOf(a.staffId));
    expect
      .soft(unqualified, `${label}: ${unit} assignments by unqualified nurses`)
      .toEqual([]);

    // The checker, with both schedules in the database: nothing compliance
    // related, and the generator's unfilled list is empty exactly when the
    // checker reports no staffing problem.
    const result = evaluateSchedule(run.scheduleId);
    expect
      .soft(
        result.hardViolations.map(
          (v) => `${v.ruleId} ${v.description} ${v.shiftId ?? ""}`,
        ),
        `${label}: ${unit} compliance issues`,
      )
      .toEqual([]);
    const staffing = result.hardViolations.filter((v) =>
      [
        "min-staff",
        "charge-nurse",
        "level2-supervision",
        "unit-qualification",
      ].includes(v.ruleId),
    );
    expect
      .soft(
        run.warnings.length === 0,
        `${label}: ${unit}: unfilled list empty (${run.warnings.length} warnings) iff no staffing problem (${staffing.length})`,
      )
      .toBe(staffing.length === 0);

    // Fair hours bounds 1 to 6 (bound 1 holds the unit's exact mix), with
    // targets reduced by what each nurse holds in the other unit.
    const bounds = await unitBounds(run, MIXES[unit]);
    const checked = bounds.checkBounds(`${label} ${unit}`, run.working);

    const cross = run.working
      .filter((a) => run.staffById.get(a.staffId)?.homeUnit !== unit)
      .map(
        (a) => `${nameOf(a.staffId)} ${run.ctx.shiftMap.get(a.shiftId)?.date}`,
      );
    lines.push(
      `${unit}: ${run.shiftIds.length} shifts, hard violations ${result.hardViolations.length}, staffing problems ${staffing.length}, warnings ${run.warnings.length}, hours ${checked.hoursLine.join("; ")}, hours/target ${checked.ratioLine.join("; ")}, overtime ${checked.overtime.length} agency ${checked.agency.length}, cross-unit assignments ${cross.length}${cross.length ? ` (${cross.join(", ")})` : ""}`,
    );
  }
  console.log(`[two-units] ${label}: ${lines.join(" || ")}`);
}

/** Imports the sample and generates `order`'s units one after the other. */
async function generateInOrder(order: UnitName[], seed: number) {
  const importBody = await importWorkbook(buildSampleWorkbook(TODAY));
  expect(importBody.warnings).toEqual([]);
  const runs = {} as Record<UnitName, Generated>;
  for (const unit of order)
    runs[unit] = await generateForUnit(unit, seed, PERIOD, importBody);
  return { runs, importBody };
}

describe("the two units of the demo hospital, checked together", () => {
  it("the sample has exactly the three named nurses cross-trained", async () => {
    const importBody = await importWorkbook(buildSampleWorkbook(TODAY));
    expect(importBody.warnings).toEqual([]);
    const { db } = await import("@/db");
    const { staff } = await import("@/db/schema");
    const trained = db
      .select()
      .from(staff)
      .all()
      .filter((p) => (p.crossTrainedUnits ?? []).length > 0)
      .map((p) => `${p.firstName} ${p.lastName}: ${p.crossTrainedUnits}`)
      .sort();
    expect(trained).toEqual(
      Object.entries(CROSS_TRAINED)
        .map(([name, unit]) => `${name}: ${unit}`)
        .sort(),
    );
  });

  describe.each([
    { order: ["Med-Surg", "ICU"] as UnitName[], seed: 1, regenerate: true },
    { order: ["Med-Surg", "ICU"] as UnitName[], seed: 2, regenerate: false },
    { order: ["Med-Surg", "ICU"] as UnitName[], seed: 3, regenerate: false },
    { order: ["ICU", "Med-Surg"] as UnitName[], seed: 1, regenerate: false },
  ])("generated $order, seed $seed", ({ order, seed, regenerate }) => {
    it("no overlap, rest or 60-hour breach across units; everyone qualified; staffing agrees with the unfilled list; fair-hours bounds hold", async () => {
      const { runs, importBody } = await generateInOrder(order, seed);
      const label = `${order.join(" then ")}, seed ${seed}`;
      await checkTogether(runs, label);

      if (!regenerate) return;

      // Regenerating Med-Surg after both exist leaves the ICU alone and
      // still meets everything above.
      const { db } = await import("@/db");
      const { assignment } = await import("@/db/schema");
      const { eq } = await import("drizzle-orm");
      const icuRows = () =>
        db
          .select()
          .from(assignment)
          .where(eq(assignment.scheduleId, runs.ICU.scheduleId))
          .all()
          .sort((a, b) => a.id.localeCompare(b.id));
      const before = icuRows();
      expect(before.length).toBeGreaterThan(0);
      const again = await generateForUnit(
        "Med-Surg",
        seed,
        PERIOD,
        importBody as ImportBody,
        runs["Med-Surg"].scheduleId,
      );
      expect(icuRows(), "ICU assignments after regenerating Med-Surg").toEqual(
        before,
      );
      await checkTogether(
        { "Med-Surg": again, ICU: runs.ICU },
        `${label}, Med-Surg regenerated`,
      );
    });
  });

  it("Med-Surg works around ICU shifts put on two cross-trained nurses by hand", async () => {
    const importBody = await importWorkbook(buildSampleWorkbook(TODAY));
    const { db } = await import("@/db");
    const s = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    const sched = await import("@/lib/engine/scheduler");
    const { buildTargets } = await import("@/lib/engine/scheduler/contract");

    // Both schedules exist before anything is assigned; Med-Surg is not generated yet.
    const icuId = await createScheduleForUnit("ICU", PERIOD);
    const medSurgId = await createScheduleForUnit("Med-Surg", PERIOD);
    const staffByName = new Map(
      db
        .select()
        .from(s.staff)
        .all()
        .map((p) => [`${p.firstName} ${p.lastName}`, p]),
    );
    const kevin = staffByName.get("Kevin Turner")!;
    const tiffany = staffByName.get("Tiffany Ross")!;
    const targetsBefore = buildTargets(sched.buildSchedulerContext(medSurgId));

    // ICU shifts by hand through the route the assignment dialog uses: Kevin
    // (prefers nights) three nights in a row, Tiffany (prefers days) three
    // days in a row.
    const icuShifts = db
      .select({
        id: s.shift.id,
        date: s.shift.date,
        shiftType: s.shiftDefinition.shiftType,
      })
      .from(s.shift)
      .innerJoin(
        s.shiftDefinition,
        eq(s.shift.shiftDefinitionId, s.shiftDefinition.id),
      )
      .where(eq(s.shift.scheduleId, icuId))
      .all();
    const pick = (type: string, dates: string[]) =>
      dates.map(
        (d) => icuShifts.find((x) => x.date === d && x.shiftType === type)!.id,
      );
    const plan: [typeof kevin, string[]][] = [
      [kevin, pick("night", ["2026-11-30", "2026-12-01", "2026-12-02"])],
      [tiffany, pick("day", ["2026-12-07", "2026-12-08", "2026-12-09"])],
    ];
    const assignmentsRoute =
      await import("@/app/api/schedules/[id]/assignments/route");
    for (const [person, shiftIds] of plan)
      for (const shiftId of shiftIds) {
        const res = await assignmentsRoute.POST(
          new Request(`http://localhost/api/schedules/${icuId}/assignments`, {
            method: "POST",
            body: JSON.stringify({ shiftId, staffId: person.id }),
          }),
          { params: Promise.resolve({ id: icuId }) },
        );
        expect(res.status, `${person.lastName} on ICU shift ${shiftId}`).toBe(
          201,
        );
      }
    const icuBefore = db
      .select()
      .from(s.assignment)
      .where(eq(s.assignment.scheduleId, icuId))
      .all()
      .sort((a, b) => a.id.localeCompare(b.id));
    expect(icuBefore).toHaveLength(6);

    // Her Med-Surg target is reduced by the ICU hours she already holds.
    const ctxAfter = sched.buildSchedulerContext(medSurgId);
    const targetsAfter = buildTargets(ctxAfter);
    for (const person of [kevin, tiffany]) {
      const was = targetsBefore.get(person.id)!;
      expect(was, `${person.lastName}'s target before`).toBeGreaterThan(36);
      expect(
        targetsAfter.get(person.id),
        `${person.lastName}'s Med-Surg target, 3 ICU shifts of 12 h held`,
      ).toBe(was - 36);
    }

    // Generate Med-Surg around them.
    const run = await generateForUnit(
      "Med-Surg",
      1,
      PERIOD,
      importBody,
      medSurgId,
    );
    const icuAfter = db
      .select()
      .from(s.assignment)
      .where(eq(s.assignment.scheduleId, icuId))
      .all()
      .sort((a, b) => a.id.localeCompare(b.id));
    expect(icuAfter, "the ICU rows are untouched").toEqual(icuBefore);

    const nameOf = (staffId: string) => {
      const p = run.staffById.get(staffId);
      return `${p?.firstName} ${p?.lastName}`;
    };
    const problems = await crossUnitProblems(await loadWorked(), nameOf);
    expect(problems.overlap, "overlapping shifts").toEqual([]);
    expect(problems.rest, "under 10 hours' rest").toEqual([]);
    expect(problems.sixty, "over 60 hours in 7 days").toEqual([]);
    expect(problems.week, "over 40 hours in a week").toEqual([]);

    // Their own Med-Surg hours stay within the reduced target.
    const medSurgHours = (staffId: string) =>
      run.working
        .filter((a) => a.staffId === staffId)
        .reduce(
          (n, a) =>
            n +
            (db
              .select({ h: s.shiftDefinition.durationHours })
              .from(s.shift)
              .innerJoin(
                s.shiftDefinition,
                eq(s.shift.shiftDefinitionId, s.shiftDefinition.id),
              )
              .where(eq(s.shift.id, a.shiftId))
              .get()?.h ?? 0),
          0,
        );
    const lines: string[] = [];
    for (const person of [kevin, tiffany]) {
      const hours = medSurgHours(person.id);
      lines.push(
        `${person.firstName} ${person.lastName}: target ${targetsBefore.get(person.id)} -> ${targetsAfter.get(person.id)}, Med-Surg hours ${hours}, ICU hours 36`,
      );
      expect
        .soft(
          hours,
          `${person.lastName}'s Med-Surg hours within the reduced target`,
        )
        .toBeLessThanOrEqual(targetsAfter.get(person.id)!);
    }

    // Med-Surg itself is fully staffed with no compliance issue.
    expect(
      run.result.hardViolations.map(
        (v) => `${v.ruleId} ${v.description} ${v.shiftId ?? ""}`,
      ),
      "Med-Surg compliance issues",
    ).toEqual([]);
    expect(run.warnings, "Med-Surg unfilled list").toEqual([]);
    console.log(`[two-units] focused case: ${lines.join(" | ")}`);
  });
});
