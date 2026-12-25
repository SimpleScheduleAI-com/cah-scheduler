/**
 * The plain facts of a stored row (overtime, agency and float shifts, weekend
 * spread) and how the Cost row differs from the Fairness row. Pure, no
 * database: the list route reads the shift dates and staff facts and hands them
 * in, and the scenarios page imports the types and `scorePercent`.
 *
 * Counts are of the stored snapshot rows, as generated. A row whose shift no
 * longer exists (the schedule was regenerated since) is left out of every count.
 */
import { wholePercent } from "@/lib/staffing/percent";
import { isWeekend } from "@/lib/date/week";
import { isRegularStaff } from "@/lib/engine/scheduler/contract";
import {
  decidingStep,
  type FairnessFigures,
  type FairnessStep,
} from "./fairness-order";
import { preferenceChecks, type Preferences } from "./preference-misses";

export interface VariantFacts {
  overtimeShifts: number;
  agencyShifts: number;
  /** Null when no snapshot row stores `isFloat` (a snapshot from before it was stored). */
  floatShifts: number | null;
  /** Weekend shifts per regular staff member: the fewest and the most. Null when none is eligible. */
  weekendSpread: { fewest: number; most: number } | null;
  /** Staff id -> weekend shifts, for the same regular, non-exempt staff the spread covers. */
  weekendByStaff: Record<string, number>;
  /**
   * Preferences the schedule does not honour (shift type, preferred days off,
   * avoid weekends), counted over every stored row. Null when the caller passed
   * no preferences.
   */
  preferencesNotMet: number | null;
}

export interface SnapshotRow {
  shiftId: string;
  staffId: string;
  isOvertime: boolean;
  isFloat?: boolean;
}

/**
 * `shiftInfo` maps shift id -> its date (YYYY-MM-DD) and shift type (rows whose
 * shift is unknown are left out). `preferencesNotMet` counts the misses of
 * `preferenceChecks` over the rows; it is null when no entry of `staff` has a
 * `preferences` key at all (the caller passed no preferences), and a number,
 * possibly 0, otherwise (a person with `preferences: null` or no entry adds
 * nothing). A person counts toward the weekend spread when she has at least one row,
 * is regular staff (`isRegularStaff`: full-time, part-time, float; the definition
 * fair hours uses) and is not weekend-exempt; one with no weekend shift counts as
 * 0. Per-diem and agency staff are left out.
 */
export function variantFacts(
  rows: SnapshotRow[],
  shiftInfo: Map<string, { date: string; shiftType: string }>,
  staff: Map<
    string,
    {
      employmentType: string;
      weekendExempt: boolean;
      preferences?: Preferences | null;
    }
  >,
): VariantFacts {
  let overtimeShifts = 0;
  let agencyShifts = 0;
  let floatShifts = 0;
  let floatStored = false;
  let preferencesNotMet = 0;
  const preferencesPassed = [...staff.values()].some((p) => "preferences" in p);
  const weekendsByNurse = new Map<string, number>();

  for (const row of rows) {
    const info = shiftInfo.get(row.shiftId);
    if (info === undefined) continue;
    const { date, shiftType } = info;
    const person = staff.get(row.staffId);

    if (row.isOvertime) overtimeShifts++;
    if (person?.employmentType === "agency") agencyShifts++;
    preferencesNotMet += preferenceChecks(
      person?.preferences,
      date,
      shiftType,
    ).misses;
    if (typeof row.isFloat === "boolean") {
      floatStored = true;
      if (row.isFloat) floatShifts++;
    }

    if (person && isRegularStaff(person) && !person.weekendExempt) {
      weekendsByNurse.set(
        row.staffId,
        (weekendsByNurse.get(row.staffId) ?? 0) + (isWeekend(date) ? 1 : 0),
      );
    }
  }

  const perNurse = [...weekendsByNurse.values()];
  const weekendByStaff: Record<string, number> = {};
  for (const [id, n] of weekendsByNurse) weekendByStaff[id] = n;
  return {
    overtimeShifts,
    agencyShifts,
    floatShifts: floatStored ? floatShifts : null,
    weekendSpread:
      perNurse.length === 0
        ? null
        : { fewest: Math.min(...perNurse), most: Math.max(...perNurse) },
    weekendByStaff,
    preferencesNotMet: preferencesPassed ? preferencesNotMet : null,
  };
}

/**
 * A 0-1 penalty score as the whole percent the score bars show: 1 minus the
 * score, times 100, rounded down (100 only for a score of 0). Null for a missing score. The page's score
 * bars read it.
 */
export function scorePercent(score: number | null): number | null {
  return score === null ? null : wholePercent(1 - score);
}

export interface VariantComparison {
  /** From costDifferenceFromFairness; negative = cheaper. */
  dollars: number | null;
  /** Cost minus Fairness: negative = fewer. */
  agencyShifts: number;
  /** Null when either side is null. */
  floatShifts: number | null;
  /**
   * The first step of the fairness order on which the two rows' stored figures
   * differ, read from the figures the runner stored when it chose, not from
   * the snapshots (a later edit of a nurse must not change what a card says).
   * Null when either row has no stored figures, or the two are equal on all
   * six.
   */
  decidingStep: FairnessStep | null;
  /** The two stored figure sets; null when either is missing. */
  figures: { fairness: FairnessFigures; cost: FairnessFigures } | null;
  /** Nurses with a run over `limit` weekends that goes on into the schedule that follows, as it is today (1.40.2). Absent when the Cost option has none. */
  runsIntoNext?: { cost: number; fairness: number; limit: number };
}

/**
 * How the Cost row differs from the Fairness row. Agency and float shifts come
 * from the snapshots' facts (as the cards show them), the deciding step and the
 * figures from the two stored figure sets.
 */
export function compareWithFairness(
  cost: VariantFacts,
  fairness: VariantFacts,
  dollars: number | null,
  stored: { fairness: FairnessFigures | null; cost: FairnessFigures | null },
): VariantComparison {
  const figures =
    stored.fairness && stored.cost
      ? { fairness: stored.fairness, cost: stored.cost }
      : null;
  return {
    dollars,
    agencyShifts: cost.agencyShifts - fairness.agencyShifts,
    floatShifts:
      cost.floatShifts === null || fairness.floatShifts === null
        ? null
        : cost.floatShifts - fairness.floatShifts,
    decidingStep: figures ? decidingStep(figures.fairness, figures.cost) : null,
    figures,
  };
}
