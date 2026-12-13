/**
 * The one fairness order: which of two schedules is fairer. Eight figures per
 * schedule, read from its rows, and one comparison that walks them in order.
 * Pure, no database: the generation run, the API and the card wording all call
 * it, so "fairer" means the same thing everywhere.
 *
 * The order (first difference decides; lower is fairer on every step):
 *  1. overtime shifts worked by staff (everyone but agency),
 *  2. the most overtime shifts on one staff nurse,
 *  3. the most unmet preferences on one nurse,
 *  4. unmet preferences in all,
 *  5. the longest run of weekends in a row over the unit's maximum (how far
 *     over: a run within the maximum counts 0),
 *  6. how many nurses have a run over the maximum,
 *  7. the most weekend shifts on one regular, non-exempt nurse,
 *  8. weekend shifts in all for those nurses.
 * Steps 5-8 are the weekends criterion; it stays after overtime and
 * preferences.
 *
 * Populations: steps 1-2 count overtime rows of anyone whose employment type is
 * not "agency" (per-diem included; a row whose nurse is unknown counts as
 * staff). Steps 3-4 count `preferenceChecks` misses over every row and every
 * employment type, the same count `variantFacts` reports as preferencesNotMet.
 * Steps 5-6 count weekend rows of regular (`isRegularStaff`), non-exempt nurses
 * with at least one row, the same people `variantFacts` spreads weekends over;
 * a row whose nurse is unknown takes no part there and adds no preferences.
 * Steps 5-6 count runs of regular (`isRegularStaff`) nurses, exempt or not,
 * measured by `weekend-run-facts.ts` (the measure of the step that breaks
 * runs, `breakWeekendRuns`): weekends worked outside the schedule lengthen a
 * run that holds one of its own. Figures stored before 1.24.0 have no run
 * figures and read as nobody over on steps 5-6.
 */
import { isWeekend } from "@/lib/date/week";
import { isRegularStaff } from "@/lib/engine/scheduler/contract";
import {
  runsByStaff,
  type RunRow,
} from "@/lib/engine/scheduler/weekend-run-facts";
import { preferenceChecks, type Preferences } from "./preference-misses";

export interface WorstOff {
  /** The highest count on one nurse; 0 when nobody has any. */
  count: number;
  /** Everyone tied at that count, sorted; empty when count is 0. */
  staffIds: string[];
}

/** Weekends in a row, for regular staff. */
export interface WeekendRunFigures {
  /** The unit's maximum the runs were measured against. */
  max: number;
  /** The longest run, and everyone who has it (zero and nobody when no one works a weekend). */
  longest: WorstOff;
  /** Everyone with a run over the maximum, sorted. */
  over: string[];
}

export interface FairnessFigures {
  staffOvertime: number;
  mostOvertime: WorstOff;
  mostUnmetPreferences: WorstOff;
  unmetPreferences: number;
  /** Absent on figures stored before 1.24.0. */
  weekendRuns?: WeekendRunFigures;
  mostWeekendShifts: WorstOff;
  regularWeekendShifts: number;
}

export const FAIRNESS_STEPS = [
  "staffOvertime",
  "mostOvertime",
  "mostUnmetPreferences",
  "unmetPreferences",
  "longestWeekendRunOver",
  "staffOverWeekendRuns",
  "mostWeekendShifts",
  "regularWeekendShifts",
] as const;

export type FairnessStep = (typeof FAIRNESS_STEPS)[number];

export interface FigureRow {
  staffId: string;
  date: string; // YYYY-MM-DD
  shiftType: string;
  isOvertime: boolean;
}

export interface FigureStaff {
  employmentType: string;
  weekendExempt: boolean;
  preferences?: Preferences | null;
}

function add(counts: Map<string, number>, id: string, n: number): void {
  counts.set(id, (counts.get(id) ?? 0) + n);
}

/** The highest count and everyone tied at it (sorted); zero and nobody when all are 0. */
function worstOff(counts: Map<string, number>): WorstOff {
  let count = 0;
  for (const n of counts.values()) if (n > count) count = n;
  if (count === 0) return { count: 0, staffIds: [] };
  const staffIds = [...counts]
    .filter(([, n]) => n === count)
    .map(([id]) => id)
    .sort();
  return { count, staffIds };
}

/**
 * The figures of a schedule. With `runs` (the unit's maximum, and the rows of
 * other schedules and just outside the period) the run figures are measured
 * too; without, they are left out, as on figures stored before 1.24.0.
 */
export function fairnessFigures(
  rows: FigureRow[],
  staff: Map<string, FigureStaff>,
  runs?: { maxConsecutiveWeekends: number; outside?: readonly RunRow[] },
): FairnessFigures {
  const overtime = new Map<string, number>();
  const unmet = new Map<string, number>();
  const weekends = new Map<string, number>();
  let staffOvertime = 0;
  let unmetPreferences = 0;
  let regularWeekendShifts = 0;

  for (const row of rows) {
    const person = staff.get(row.staffId);

    if (row.isOvertime && person?.employmentType !== "agency") {
      staffOvertime++;
      add(overtime, row.staffId, 1);
    }

    const misses = preferenceChecks(
      person?.preferences,
      row.date,
      row.shiftType,
    ).misses;
    unmetPreferences += misses;
    add(unmet, row.staffId, misses);

    if (person && isRegularStaff(person) && !person.weekendExempt) {
      const weekend = isWeekend(row.date) ? 1 : 0;
      regularWeekendShifts += weekend;
      add(weekends, row.staffId, weekend);
    }
  }

  return {
    staffOvertime,
    mostOvertime: worstOff(overtime),
    mostUnmetPreferences: worstOff(unmet),
    unmetPreferences,
    ...(runs ? { weekendRuns: weekendRunFigures(rows, staff, runs) } : {}),
    mostWeekendShifts: worstOff(weekends),
    regularWeekendShifts,
  };
}

function weekendRunFigures(
  rows: FigureRow[],
  staff: Map<string, FigureStaff>,
  runs: { maxConsecutiveWeekends: number; outside?: readonly RunRow[] },
): WeekendRunFigures {
  const max = runs.maxConsecutiveWeekends;
  const byStaff = runsByStaff(
    rows,
    runs.outside ?? [],
    (id) => {
      const person = staff.get(id);
      return !!person && isRegularStaff(person);
    },
    max,
  );
  const longest = new Map<string, number>();
  const over: string[] = [];
  for (const [id, r] of byStaff) {
    longest.set(id, r.longest);
    if (r.totalOver > 0) over.push(id);
  }
  return { max, longest: worstOff(longest), over: over.sort() };
}

/** The number a step compares: a count, or the highest count of a worst-off. */
export function stepValue(f: FairnessFigures, step: FairnessStep): number {
  switch (step) {
    case "staffOvertime":
      return f.staffOvertime;
    case "mostOvertime":
      return f.mostOvertime.count;
    case "mostUnmetPreferences":
      return f.mostUnmetPreferences.count;
    case "unmetPreferences":
      return f.unmetPreferences;
    case "longestWeekendRunOver":
      return f.weekendRuns
        ? Math.max(0, f.weekendRuns.longest.count - f.weekendRuns.max)
        : 0;
    case "staffOverWeekendRuns":
      return f.weekendRuns?.over.length ?? 0;
    case "mostWeekendShifts":
      return f.mostWeekendShifts.count;
    case "regularWeekendShifts":
      return f.regularWeekendShifts;
  }
}

/** Negative when `a` is fairer, positive when `b` is, 0 when equal on every step. */
export function compareFairness(
  a: FairnessFigures,
  b: FairnessFigures,
): number {
  for (const step of FAIRNESS_STEPS) {
    const diff = stepValue(a, step) - stepValue(b, step);
    if (diff !== 0) return diff;
  }
  return 0;
}

/** The first step on which the two differ; null when equal on every step. */
export function decidingStep(
  a: FairnessFigures,
  b: FairnessFigures,
): FairnessStep | null {
  for (const step of FAIRNESS_STEPS)
    if (stepValue(a, step) !== stepValue(b, step)) return step;
  return null;
}
