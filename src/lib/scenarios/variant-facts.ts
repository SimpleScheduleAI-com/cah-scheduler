/**
 * The plain facts of a stored variant (overtime, agency and float shifts,
 * weekend spread) and how they differ from Balanced. Pure, no database: the
 * list route reads the shift dates and staff facts and hands them in, and the
 * scenarios page imports the types and `scorePercent`.
 *
 * Counts are of the stored snapshot rows, as generated. A row whose shift no
 * longer exists (the schedule was regenerated since) is left out of every count.
 */
import { isWeekend } from "@/lib/date/week";
import { isRegularStaff } from "@/lib/engine/scheduler/contract";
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
 * score, times 100, rounded. Null for a missing score. The page's bars and
 * the comparison sentence both read it.
 */
export function scorePercent(score: number | null): number | null {
  return score === null ? null : Math.round((1 - score) * 100);
}

export interface VariantComparison {
  /** From costDifferenceFromBalanced; negative = cheaper. */
  dollars: number | null;
  /** Variant minus Balanced: negative = fewer. */
  overtimeShifts: number;
  agencyShifts: number;
  /** Null when either side is null. */
  floatShifts: number | null;
  /** Balanced's spread and the variant's; null when unchanged or unknown. */
  weekendSpread: {
    from: { fewest: number; most: number };
    to: { fewest: number; most: number };
  } | null;
  /**
   * Balanced's and the variant's weekend fairness in whole percent, the number
   * the "Weekend fairness" bar shows (`scorePercent` of the stored score). Null
   * when either stored score is null.
   */
  weekendFairness: { from: number; to: number } | null;
  /**
   * Regular staff whose weekend count differs from Balanced's (a person missing
   * on one side counts as 0 there). Can be above 0 while `weekendSpread` is null:
   * weekend shifts moved between people without changing the ends.
   */
  weekendStaffChanged: number;
  /** The spread both sides share when `weekendSpread` is null because the ends are unchanged; else null. */
  weekendSpreadStill: { fewest: number; most: number } | null;
  /** Variant minus Balanced: negative = fewer not met. Null when either side is null. */
  preferencesNotMet: number | null;
}

export function compareWithBalanced(
  variant: VariantFacts,
  balanced: VariantFacts,
  dollars: number | null,
  /** The two stored weekend-fairness scores (`fairnessScore` of the rows). */
  fairness: { balanced: number | null; variant: number | null },
): VariantComparison {
  const from = scorePercent(fairness.balanced);
  const to = scorePercent(fairness.variant);
  const a = balanced.weekendSpread;
  const b = variant.weekendSpread;
  const ids = new Set([
    ...Object.keys(balanced.weekendByStaff),
    ...Object.keys(variant.weekendByStaff),
  ]);
  let weekendStaffChanged = 0;
  for (const id of ids)
    if (
      (balanced.weekendByStaff[id] ?? 0) !== (variant.weekendByStaff[id] ?? 0)
    )
      weekendStaffChanged++;
  const endsUnchanged =
    !!a && !!b && a.fewest === b.fewest && a.most === b.most;
  return {
    dollars,
    overtimeShifts: variant.overtimeShifts - balanced.overtimeShifts,
    agencyShifts: variant.agencyShifts - balanced.agencyShifts,
    floatShifts:
      variant.floatShifts === null || balanced.floatShifts === null
        ? null
        : variant.floatShifts - balanced.floatShifts,
    weekendSpread: a && b && !endsUnchanged ? { from: a, to: b } : null,
    weekendFairness: from === null || to === null ? null : { from, to },
    weekendStaffChanged,
    weekendSpreadStill: endsUnchanged ? b : null,
    preferencesNotMet:
      variant.preferencesNotMet === null || balanced.preferencesNotMet === null
        ? null
        : variant.preferencesNotMet - balanced.preferencesNotMet,
  };
}
