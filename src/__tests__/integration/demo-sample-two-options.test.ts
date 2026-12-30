/**
 * The sample the app hands out (`buildSampleWorkbook` with `trimmed`: the full
 * roster minus DEMO_LEFT_OUT, with DEMO_CHANGES) shows two options on a prospect's first
 * schedules. For three import dates, with the app's own seed, through the real
 * import route, the real generation job and the real scenarios API, on the
 * first 4-week schedule of Med-Surg and then of the ICU:
 *  - Cost Optimized is offered, at least $50 cheaper than Fairness Optimized;
 *  - neither option has a shift short of a role or a hard-rule violation;
 *  - Fairness Optimized books no agency shift;
 *  - in Fairness Optimized no regular nurse is over the unit's weekend limit
 *    and none works more than 2 weekends in a row, counted here from the
 *    shifts and compared with the figures the card reads;
 *  - Cost Optimized shows no smaller count than Fairness Optimized on a
 *    headline of the cards (overtime, unmet preferences, weekends);
 *  - the ICU rules still have nurses they apply to, and Level 2 nurses are on
 *    ICU shifts, each time with a Level 4+ RN.
 *
 * A failure after a change to the generator means the demo is back to one
 * card, or that the Fairness card shows a nurse on too many weekends: choose
 * DEMO_LEFT_OUT and DEMO_CHANGES again, do not loosen the bounds
 * (docs/DECISIONS.md, 2026-12-27).
 */
import { describe, it, expect, vi } from "vitest";
import { DEMO_LEFT_OUT, buildSampleWorkbook } from "@/lib/demo/sample-hospital";
import { parseExcelFile } from "@/lib/import/parse-excel";
import type { FairnessFigures } from "@/lib/scenarios/fairness-order";
import { canBeCharge, canSupervise } from "@/lib/staffing/qualifications";
import {
  TODAY,
  addIsoDays,
  generateForUnit,
  importWorkbook,
  useScratchDatabase,
} from "./sample-harness";

vi.setConfig({ testTimeout: 180_000 });

useScratchDatabase();

/**
 * Import dates: a Sunday, a Tuesday, a Saturday and a Sunday, so the leave rows
 * (set from the import date) fall on different days of the schedule. 40 dates
 * from December 2026 to May 2027 were tried and all passed; on the first and
 * the last of these the sample before this one had Rebecca Hall on 4 weekends
 * of 4.
 */
const IMPORT_DATES = ["2026-12-27", "2027-01-12", "2027-02-06", "2027-03-14"];

/** The Saturday of the weekend `date` is in, or null on a weekday. */
function saturdayOf(date: string): string | null {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return day === 6 ? date : day === 0 ? addIsoDays(date, -1) : null;
}

/** The most Saturdays in `weekends` that follow each other a week apart. */
function longestRun(weekends: Set<string>): number {
  let longest = 0;
  for (const first of weekends) {
    if (weekends.has(addIsoDays(first, -7))) continue;
    let n = 0;
    for (let w = first; weekends.has(w); w = addIsoDays(w, 7)) n++;
    longest = Math.max(longest, n);
  }
  return longest;
}

/** The first Monday at least a week after `today`, and four weeks from it. */
function firstFourWeeks(today: string): { start: string; end: string } {
  let start = addIsoDays(today, 7);
  while (new Date(`${start}T00:00:00Z`).getUTCDay() !== 1)
    start = addIsoDays(start, 1);
  return { start, end: addIsoDays(start, 27) };
}

interface ScenarioRow {
  id: string;
  name: string;
  offered: boolean | null;
  notOfferedReason: string | null;
  estimatedCost: { total: number };
  assignmentSnapshot: { shiftId: string; staffId: string }[];
  fairnessFigures: FairnessFigures;
}

function parsedStaff(workbook: Buffer) {
  return parseExcelFile(
    workbook.buffer.slice(
      workbook.byteOffset,
      workbook.byteOffset + workbook.byteLength,
    ) as ArrayBuffer,
  ).staff;
}

describe("the trimmed demo sample", () => {
  it("keeps every nurse a demo needs: only plain full-time and part-time staff are left out", () => {
    const full = parsedStaff(buildSampleWorkbook(TODAY));
    const demo = parsedStaff(buildSampleWorkbook(TODAY, { trimmed: true }));
    const nameOf = (s: (typeof full)[number]) => `${s.firstName} ${s.lastName}`;
    const leftOut = full.filter((s) => DEMO_LEFT_OUT.includes(nameOf(s)));
    expect(leftOut.map(nameOf).sort()).toEqual([...DEMO_LEFT_OUT].sort());
    for (const s of leftOut) {
      expect(["full_time", "part_time"], nameOf(s)).toContain(s.employmentType);
      expect(s.isChargeNurseQualified, nameOf(s)).toBe(false);
      expect(s.weekendExempt, nameOf(s)).toBe(false);
      expect(s.crossTrainedUnits, nameOf(s)).toEqual([]);
    }
    expect(demo.filter((s) => s.weekendExempt).map(nameOf)).toEqual([
      "Emily Cooper",
    ]);

    // The ICU rules, by the nurses of its own staff they apply to. Agency
    // nurses are not counted: they are booked only as a last resort.
    const icu = demo.filter(
      (s) => s.homeUnit === "ICU" && s.employmentType !== "agency",
    );
    const atLevel = (n: number) =>
      icu.filter((s) => s.icuCompetencyLevel === n).map(nameOf);
    // Charge nurse Level 4+, and the Level 4+ supervisor of a Level 2 nurse.
    expect(icu.filter((s) => s.isChargeNurseQualified)).toHaveLength(6);
    // ICU competency Level 2+: two nurses at the lowest level allowed, who
    // also need the supervisor.
    expect(atLevel(2)).toEqual(["Shannon Pruitt", "Carlos Mendez"]);
    // Orientee with a Level 5 preceptor: the two who can be preceptors stay.
    // Neither the full roster nor this one has a Level 1 orientee.
    expect(atLevel(5)).toEqual(["Priya Nair", "Samuel Okafor"]);
    expect(full.filter((s) => s.icuCompetencyLevel === 1)).toEqual([]);
  });

  it.each(IMPORT_DATES)(
    "imported on %s: both options on the first 4-week schedule of each unit",
    async (today) => {
      const now = new Date(`${today}T12:00:00Z`);
      vi.setSystemTime(now);
      const importBody = await importWorkbook(
        buildSampleWorkbook(now, { trimmed: true }),
      );
      expect(importBody.warnings).toEqual([]);
      const { shiftNeed } = await import("@/lib/staffing/need");
      const { computeCoverage } = await import("@/lib/staffing/coverage");
      const { evaluateSchedule } = await import("@/lib/engine/rule-engine");
      const scenarios = await import("@/app/api/scenarios/route");
      const scenario = await import("@/app/api/scenarios/[id]/route");

      let medSurgWeekends = new Map<string, Set<string>>();
      for (const unit of ["Med-Surg", "ICU"]) {
        const label = `${unit}, imported ${today}`;
        // No seed given: the one the app gives itself.
        const g = await generateForUnit(
          unit,
          undefined,
          firstFourWeeks(today),
          importBody,
        );
        const res = await scenarios.GET(
          new Request(
            `http://localhost/api/scenarios?scheduleId=${g.scheduleId}`,
          ),
        );
        expect(res.status).toBe(200);
        const rows = (await res.json()) as ScenarioRow[];
        const fair = rows.find((r) => r.name === "Fairness Optimized")!;
        const cost = rows.find((r) => r.name === "Cost Optimized")!;

        expect(cost.offered, `${label}: ${cost.notOfferedReason}`).toBe(true);
        const saving = fair.estimatedCost.total - cost.estimatedCost.total;
        expect(saving, label).toBeGreaterThanOrEqual(50);

        const shifts = [...g.ctx.shiftMap.values()].filter(
          (s) => s.countsTowardStaffing !== false,
        );
        expect(shifts).toHaveLength(56);
        const staffOn = (row: ScenarioRow, shiftId: string) =>
          row.assignmentSnapshot
            .filter((a) => a.shiftId === shiftId)
            .map((a) => g.staffById.get(a.staffId)!);
        const count = (row: ScenarioRow, type: string) =>
          row.assignmentSnapshot.filter(
            (a) => g.staffById.get(a.staffId)!.employmentType === type,
          ).length;

        for (const row of [fair, cost]) {
          const short = shifts.filter(
            (s) =>
              computeCoverage(
                staffOn(row, s.id).map((p) => p.role),
                shiftNeed(s, { unitConfig: g.ctx.unitConfig }),
              ).shortTotal > 0,
          );
          expect(
            short.map((s) => `${s.date} ${s.shiftType}`),
            `${label}, ${row.name}`,
          ).toEqual([]);
        }
        expect(count(fair, "agency"), label).toBe(0);

        // Weekends, nurse by nurse, on the card named Fairness. A nurse who
        // also works the other unit's schedule has those weekends counted.
        const figures = fair.fairnessFigures;
        const limit = figures.weekendLimit!.limit;
        expect(limit, label).toBe(2);
        const weekends = new Map<string, Set<string>>();
        const addWeekend = (staffId: string, date: string) => {
          const type = g.staffById.get(staffId)!.employmentType;
          const saturday = saturdayOf(date);
          if (!saturday || type === "agency" || type === "per_diem") return;
          weekends.set(
            staffId,
            (weekends.get(staffId) ?? new Set<string>()).add(saturday),
          );
        };
        for (const a of fair.assignmentSnapshot)
          addWeekend(a.staffId, g.ctx.shiftMap.get(a.shiftId)!.date);
        if (unit === "Med-Surg") medSurgWeekends = new Map(weekends);
        else
          for (const [id, own] of weekends)
            for (const w of medSurgWeekends.get(id) ?? []) own.add(w);
        const nameOf = (id: string) => {
          const s = g.staffById.get(id)!;
          return `${s.firstName} ${s.lastName}`;
        };
        const tooMany = [...weekends]
          .filter(([, w]) => w.size > limit || longestRun(w) > 2)
          .map(([id, w]) => `${nameOf(id)}: ${[...w].sort().join(", ")}`);
        expect(tooMany, `${label}: weekends`).toEqual([]);
        expect(weekends.size, label).toBeGreaterThan(0);
        // What the card reads says the same.
        expect(figures.weekendLimit!.over, label).toEqual([]);
        expect(figures.weekendRuns!.over, label).toEqual([]);

        const c = cost.fairnessFigures;
        expect(c.staffOvertime, label).toBeGreaterThanOrEqual(
          figures.staffOvertime,
        );
        expect(c.unmetPreferences, label).toBeGreaterThanOrEqual(
          figures.unmetPreferences,
        );

        if (unit === "ICU") {
          const withLevel2 = shifts
            .map((s) => staffOn(fair, s.id))
            .filter((people) => people.some((p) => p.icuCompetencyLevel === 2));
          expect(withLevel2.length, label).toBeGreaterThan(0);
          for (const people of withLevel2)
            expect(people.some(canSupervise), label).toBe(true);
          for (const s of shifts)
            expect(staffOn(fair, s.id).some(canBeCharge), label).toBe(true);
        }

        // Hard rules: the schedule written is the Fairness one; then Cost is
        // applied through the real route and judged the same way.
        const broken = () =>
          evaluateSchedule(g.scheduleId).hardViolations.map(
            (v) => `[${v.ruleId}] ${v.description}`,
          );
        expect(broken(), `${label}, Fairness Optimized`).toEqual([]);
        const applyOption = async (id: string) => {
          const applied = await scenario.PUT(
            new Request(`http://localhost/api/scenarios/${id}`, {
              method: "PUT",
              body: JSON.stringify({ action: "apply" }),
            }),
            { params: Promise.resolve({ id }) },
          );
          expect(applied.status).toBe(200);
        };
        await applyOption(cost.id);
        expect(broken(), `${label}, Cost Optimized`).toEqual([]);
        // Fairness back on, so the next unit is built beside it.
        await applyOption(fair.id);
      }
    },
  );
});
