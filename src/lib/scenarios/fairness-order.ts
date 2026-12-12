/**
 * The one fairness order: which of two schedules is fairer. Six figures per
 * schedule, read from its rows, and one comparison that walks them in order.
 * Pure, no database: the generation run, the API and the card wording all call
 * it, so "fairer" means the same thing everywhere.
 *
 * The order (first difference decides; lower is fairer on every step):
 *  1. overtime shifts worked by staff (everyone but agency),
 *  2. the most overtime shifts on one staff nurse,
 *  3. the most unmet preferences on one nurse,
 *  4. unmet preferences in all,
 *  5. the most weekend shifts on one regular, non-exempt nurse,
 *  6. weekend shifts in all for those nurses.
 *
 * Populations: steps 1-2 count overtime rows of anyone whose employment type is
 * not "agency" (per-diem included; a row whose nurse is unknown counts as
 * staff). Steps 3-4 count `preferenceChecks` misses over every row and every
 * employment type, the same count `variantFacts` reports as preferencesNotMet.
 * Steps 5-6 count weekend rows of regular (`isRegularStaff`), non-exempt nurses
 * with at least one row, the same people `variantFacts` spreads weekends over;
 * a row whose nurse is unknown takes no part there and adds no preferences.
 */
import { isWeekend } from "@/lib/date/week";
import { isRegularStaff } from "@/lib/engine/scheduler/contract";
import { preferenceChecks, type Preferences } from "./preference-misses";

export interface WorstOff {
  /** The highest count on one nurse; 0 when nobody has any. */
  count: number;
  /** Everyone tied at that count, sorted; empty when count is 0. */
  staffIds: string[];
}

export interface FairnessFigures {
  staffOvertime: number;
  mostOvertime: WorstOff;
  mostUnmetPreferences: WorstOff;
  unmetPreferences: number;
  mostWeekendShifts: WorstOff;
  regularWeekendShifts: number;
}

export const FAIRNESS_STEPS = [
  "staffOvertime",
  "mostOvertime",
  "mostUnmetPreferences",
  "unmetPreferences",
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

export function fairnessFigures(
  rows: FigureRow[],
  staff: Map<string, FigureStaff>,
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
    mostWeekendShifts: worstOff(weekends),
    regularWeekendShifts,
  };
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
    case "mostWeekendShifts":
      return f.mostWeekendShifts.count;
    case "regularWeekendShifts":
      return f.regularWeekendShifts;
  }
}

/** Negative when `a` is fairer, positive when `b` is, 0 when equal on all six. */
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

/** The first step on which the two differ; null when equal on all six. */
export function decidingStep(
  a: FairnessFigures,
  b: FairnessFigures,
): FairnessStep | null {
  for (const step of FAIRNESS_STEPS)
    if (stepValue(a, step) !== stepValue(b, step)) return step;
  return null;
}
