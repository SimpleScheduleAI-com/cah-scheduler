/**
 * The plain facts of a stored variant (overtime, agency and float shifts,
 * weekend spread) and how they differ from Balanced. Pure, no database: the
 * list route reads the shift dates and staff facts and hands them in, and the
 * scenarios page imports the types.
 *
 * Counts are of the stored snapshot rows, as generated. A row whose shift no
 * longer exists (the schedule was regenerated since) is left out of every count.
 */
import { isWeekend } from "@/lib/date/week";
import { isRegularStaff } from "@/lib/engine/scheduler/contract";

export interface VariantFacts {
  overtimeShifts: number;
  agencyShifts: number;
  /** Null when no snapshot row stores `isFloat` (a snapshot from before it was stored). */
  floatShifts: number | null;
  /** Weekend shifts per regular staff member: the fewest and the most. Null when none is eligible. */
  weekendSpread: { fewest: number; most: number } | null;
  /** Staff id -> weekend shifts, for the same regular, non-exempt staff the spread covers. */
  weekendByStaff: Record<string, number>;
}

export interface SnapshotRow {
  shiftId: string;
  staffId: string;
  isOvertime: boolean;
  isFloat?: boolean;
}

/**
 * `shiftDate` maps shift id -> YYYY-MM-DD (rows whose shift is unknown are left
 * out). A person counts toward the weekend spread when she has at least one row,
 * is regular staff (`isRegularStaff`: full-time, part-time, float; the definition
 * fair hours uses) and is not weekend-exempt; one with no weekend shift counts as
 * 0. Per-diem and agency staff are left out.
 */
export function variantFacts(
  rows: SnapshotRow[],
  shiftDate: Map<string, string>,
  staff: Map<string, { employmentType: string; weekendExempt: boolean }>,
): VariantFacts {
  let overtimeShifts = 0;
  let agencyShifts = 0;
  let floatShifts = 0;
  let floatStored = false;
  const weekendsByNurse = new Map<string, number>();

  for (const row of rows) {
    const date = shiftDate.get(row.shiftId);
    if (date === undefined) continue;
    const person = staff.get(row.staffId);

    if (row.isOvertime) overtimeShifts++;
    if (person?.employmentType === "agency") agencyShifts++;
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
  };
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
   * Regular staff whose weekend count differs from Balanced's (a person missing
   * on one side counts as 0 there). Can be above 0 while `weekendSpread` is null:
   * weekend shifts moved between people without changing the ends.
   */
  weekendStaffChanged: number;
  /** The spread both sides share when `weekendSpread` is null because the ends are unchanged; else null. */
  weekendSpreadStill: { fewest: number; most: number } | null;
}

export function compareWithBalanced(
  variant: VariantFacts,
  balanced: VariantFacts,
  dollars: number | null,
): VariantComparison {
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
    weekendStaffChanged,
    weekendSpreadStill: endsUnchanged ? b : null,
  };
}
