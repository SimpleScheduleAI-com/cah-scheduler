/**
 * Nights that end on the first day of approved leave, through the real import
 * and the real generation job (1.32.0): the flag the manager sees changes no
 * number on the two option cards, not the fairness order's pick, and not
 * whether Cost Optimized is offered.
 *
 * Default sample, ICU, seed 1, six weeks. The leaves are written to the
 * database before the schedule is generated, one of them starting the day
 * after the schedule ends.
 */
import { describe, it, expect } from "vitest";
import { buildSampleWorkbook } from "@/lib/demo/sample-hospital";
import {
  TODAY,
  SCHEDULE_START,
  SCHEDULE_END,
  addIsoDays,
  generateForUnit,
  importWorkbook,
  useScratchDatabase,
} from "./sample-harness";

useScratchDatabase();

const FLAG = "on the first day of approved leave";
const LEAVE: [string, string, string, string][] = [
  ["Owen", "Gallagher", "2026-12-03", "2026-12-09"],
  ["Samuel", "Okafor", "2026-12-15", "2026-12-21"],
  ["Dominic", "Rhodes", addIsoDays(SCHEDULE_END, 1), "2027-01-10"],
];

async function sqliteOf() {
  return (await import("@/db")).sqlite;
}

/** Turns the rule the flag belongs to on or off. */
async function preferenceRule(on: boolean) {
  const changed = (await sqliteOf())
    .prepare("update rule set is_active = ? where name = ?")
    .run(on ? 1 : 0, "Staff Preference Match");
  expect(changed.changes).toBe(1);
}

/** The recorded choice and the two options' stored numbers of the last run. */
async function choiceOf(scheduleId: string) {
  const sqlite = await sqliteOf();
  const audits = (
    sqlite
      .prepare(
        "select new_state from exception_log where entity_id = ? and action = 'schedule_auto_generated' order by rowid desc limit 2",
      )
      .all(scheduleId) as { new_state: string }[]
  ).map((r) => {
    const { variant, offered, storedCandidate, candidates } = JSON.parse(
      r.new_state,
    );
    return { variant, offered, storedCandidate, candidates };
  });
  const cards = sqlite
    .prepare(
      "select name, offered, overall_score, coverage_score, fairness_score, cost_score, preference_score, skill_mix_score, fairness_figures from scenario where schedule_id = ? order by name",
    )
    .all(scheduleId);
  return { audits, cards };
}

describe("a night that ends on the first day of approved leave", () => {
  it("is flagged on its shift, and every number of the option cards and the choice between them is the same with and without the flag", async () => {
    const imported = await importWorkbook(buildSampleWorkbook(TODAY));
    const sqlite = await sqliteOf();
    for (const [first, last, start, end] of LEAVE) {
      const added = sqlite
        .prepare(
          "insert into staff_leave (id, staff_id, leave_type, start_date, end_date, status, submitted_at) select ?, id, 'vacation', ?, ?, 'approved', '2026-11-01' from staff where first_name = ? and last_name = ?",
        )
        .run(`test-${first}`, start, end, first, last);
      expect(added.changes).toBe(1);
    }
    const run = (scheduleId?: string) =>
      generateForUnit(
        "ICU",
        1,
        { start: SCHEDULE_START, end: SCHEDULE_END },
        imported,
        scheduleId,
      );

    const g = await run();
    const flagged = await choiceOf(g.scheduleId);
    const flagsOf = (x: typeof g) =>
      x.result.softViolations.filter((v) => v.description.includes(FLAG));
    const flags = flagsOf(g);
    // The flags are exactly the regular staff's nights before leave.
    const expected = g.working
      .map((a) => {
        const s = g.staffById.get(a.staffId)!;
        const shift = g.ctx.shiftMap.get(a.shiftId)!;
        return { s, shift };
      })
      .filter(
        ({ s, shift }) =>
          shift.shiftType === "night" &&
          ["full_time", "part_time", "float"].includes(s.employmentType) &&
          g.ctx.staffLeaves.some(
            (l) =>
              l.staffId === s.id && l.startDate === addIsoDays(shift.date, 1),
          ),
      )
      .map(({ s, shift }) => `${s.id} ${shift.id}`);
    expect(flags.length).toBeGreaterThan(0);
    expect(flags.map((f) => `${f.staffId} ${f.shiftId}`).sort()).toEqual(
      expected.sort(),
    );
    // The leave that starts the day after the schedule ends is read too.
    expect(
      g.ctx.staffLeaves.some(
        (l) => l.startDate === addIsoDays(SCHEDULE_END, 1),
      ),
    ).toBe(true);

    // The same schedule generated again with the flag's rule off.
    await preferenceRule(false);
    const again = await run(g.scheduleId);
    expect(flagsOf(again)).toEqual([]);
    const plain = await choiceOf(g.scheduleId);
    expect(flagged.audits.map((a) => a.variant).sort()).toEqual([
      "cost",
      "fair",
    ]);
    expect(flagged.cards.length).toBeGreaterThan(0);
    expect(plain).toEqual(flagged);
  }, 120_000);
});
