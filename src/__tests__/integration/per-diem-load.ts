/**
 * Whom the step of 1.41 that gives shifts past contract to per-diem nurses made
 * worse off (1.41.1), against the build as picked: counted from dated rows with
 * this file's own arithmetic, nothing of the engine is asked. The fairness
 * order counts regular nurses only, so it cannot say what the takers carry.
 */
import { addIsoDays } from "./sample-harness";
import { saturdayOf } from "./icu-chain-harness";

export interface DatedRow {
  staffId: string;
  date: string;
  durationHours: number;
}
export interface LoadPerson {
  firstName: string;
  lastName: string;
  employmentType: string;
  fte: number;
  preferences?: { maxHoursPerWeek?: number | null } | null;
}

const mondayOf = (date: string) =>
  addIsoDays(date, -((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7));

/** The runs of weekends in a row that hold a weekend of this schedule, as Saturdays. */
export function weekendRunsOf(
  staffId: string,
  own: readonly DatedRow[],
  others: readonly DatedRow[],
): string[][] {
  const saturdays = (rows: readonly DatedRow[]) =>
    rows
      .filter((r) => r.staffId === staffId)
      .flatMap((r) => saturdayOf(r.date) ?? []);
  const here = new Set(saturdays(own));
  const all = new Set([...here, ...saturdays(others)]);
  const runs: string[][] = [];
  for (const first of [...all].sort()) {
    if (all.has(addIsoDays(first, -7))) continue;
    const run = [first];
    for (let w = addIsoDays(first, 7); all.has(w); w = addIsoDays(w, 7))
      run.push(w);
    if (run.some((w) => here.has(w))) runs.push(run);
  }
  return runs;
}

/** One line for each nurse and thing that is worse in `after` than in `before`; empty when nothing is. */
export function loadMadeWorse(given: {
  before: readonly DatedRow[];
  after: readonly DatedRow[];
  /** The rows of every other schedule. */
  others: readonly DatedRow[];
  staff: ReadonlyMap<string, LoadPerson>;
  period: { start: string; end: string };
  /** The unit's most weekends in a row, and its weekend limit for the period. */
  maxInARow: number;
  weekendLimit: number;
}): string[] {
  const { before, after, others, staff, period, maxInARow } = given;
  const worse: string[] = [];
  const inPeriod = (r: DatedRow) =>
    r.date >= period.start && r.date <= period.end;
  for (const id of new Set(after.concat(before).map((r) => r.staffId))) {
    const p = staff.get(id)!;
    const say = (what: string, was: number, is: number) =>
      worse.push(`${p.firstName} ${p.lastName}: ${what} ${was} -> ${is}`);

    const runs = (own: readonly DatedRow[]) =>
      weekendRunsOf(id, own, others).map((r) => r.length);
    const [runsWere, runsAre] = [runs(before), runs(after)];
    // A regular nurse only gives, so no run at all may grow; a per-diem nurse
    // may take a weekend, up to the unit's maximum in a row.
    const free = p.employmentType === "per_diem" ? maxInARow : 0;
    const longest = (list: number[]) => Math.max(free, ...list);
    if (longest(runsAre) > longest(runsWere))
      say("weekends in a row", Math.max(0, ...runsWere), longest(runsAre));
    const overInAll = (list: number[]) =>
      list.reduce((sum, n) => sum + Math.max(0, n - maxInARow), 0);
    if (overInAll(runsAre) > overInAll(runsWere))
      say("weekends in a row over", overInAll(runsWere), overInAll(runsAre));

    const weekends = (own: readonly DatedRow[]) =>
      new Set(
        [...own, ...others.filter(inPeriod)]
          .filter((r) => r.staffId === id)
          .flatMap((r) => saturdayOf(r.date) ?? []),
      ).size;
    const [were, are] = [weekends(before), weekends(after)];
    if (are > given.weekendLimit && are > were)
      say(`weekends (limit ${given.weekendLimit})`, were, are);

    if (!["full_time", "part_time", "float"].includes(p.employmentType))
      continue;
    const contract = (p.preferences?.maxHoursPerWeek ?? 40) * p.fte;
    const week = (own: readonly DatedRow[], monday: string) =>
      [...own, ...others]
        .filter((r) => r.staffId === id && mondayOf(r.date) === monday)
        .reduce((sum, r) => sum + r.durationHours, 0);
    for (const monday of new Set(before.map((r) => mondayOf(r.date)))) {
      const [had, has] = [week(before, monday), week(after, monday)];
      if (has < had && has < contract - 1e-9)
        say(`hours in the week of ${monday} (contract ${contract})`, had, has);
    }
  }
  return worse.sort();
}

/** What `settlePastContract` got and gave back, for one schedule. */
export interface StepCall {
  rows: DatedRow[];
  context: {
    scheduleId: string;
    scheduleUnit: string;
    shifts: readonly { date: string }[];
    staffMap: ReadonlyMap<string, LoadPerson>;
    unitConfig: {
      maxConsecutiveWeekends?: number | null;
      weekendShiftsRequired?: number | null;
    } | null;
  };
  result: { assignments: DatedRow[]; moves: unknown[] };
}

/** `loadMadeWorse` of one call; `all` every stored row, with its schedule. */
export function stepMadeWorse(
  call: StepCall,
  all: readonly (DatedRow & { scheduleId: string })[],
): string[] {
  const dates = call.context.shifts.map((s) => s.date).sort();
  return loadMadeWorse({
    before: call.rows,
    after: call.result.assignments,
    others: all.filter((r) => r.scheduleId !== call.context.scheduleId),
    staff: call.context.staffMap,
    period: { start: dates[0], end: dates[dates.length - 1] },
    maxInARow: call.context.unitConfig!.maxConsecutiveWeekends!,
    // Scaled to the schedule's length by the context.
    weekendLimit: call.context.unitConfig!.weekendShiftsRequired!,
  });
}

/** Every worked row in the database, dated, with its schedule. */
export async function workedRows() {
  const { db } = await import("@/db");
  const s = await import("@/db/schema");
  const { eq, notInArray } = await import("drizzle-orm");
  return db
    .select({
      staffId: s.assignment.staffId,
      date: s.shift.date,
      scheduleId: s.assignment.scheduleId,
      durationHours: s.shiftDefinition.durationHours,
    })
    .from(s.assignment)
    .innerJoin(s.shift, eq(s.assignment.shiftId, s.shift.id))
    .innerJoin(
      s.shiftDefinition,
      eq(s.shift.shiftDefinitionId, s.shiftDefinition.id),
    )
    .where(
      notInArray(s.assignment.status, ["cancelled", "called_out", "swapped"]),
    )
    .all();
}
