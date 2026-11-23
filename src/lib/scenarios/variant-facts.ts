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

export interface VariantFacts {
  overtimeShifts: number;
  agencyShifts: number;
  /** Null when no snapshot row stores `isFloat` (a snapshot from before it was stored). */
  floatShifts: number | null;
  /** Weekend shifts per nurse: the fewest and the most. Null when no nurse is eligible. */
  weekendSpread: { fewest: number; most: number } | null;
}

export interface SnapshotRow {
  shiftId: string;
  staffId: string;
  isOvertime: boolean;
  isFloat?: boolean;
}

/**
 * `shiftDate` maps shift id -> YYYY-MM-DD (rows whose shift is unknown are left
 * out). A nurse counts toward the weekend spread when she has at least one row
 * and is not weekend-exempt; one with no weekend shift counts as 0.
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

    if (person && !person.weekendExempt) {
      weekendsByNurse.set(
        row.staffId,
        (weekendsByNurse.get(row.staffId) ?? 0) + (isWeekend(date) ? 1 : 0),
      );
    }
  }

  const perNurse = [...weekendsByNurse.values()];
  return {
    overtimeShifts,
    agencyShifts,
    floatShifts: floatStored ? floatShifts : null,
    weekendSpread:
      perNurse.length === 0
        ? null
        : { fewest: Math.min(...perNurse), most: Math.max(...perNurse) },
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
}

export function compareWithBalanced(
  variant: VariantFacts,
  balanced: VariantFacts,
  dollars: number | null,
): VariantComparison {
  const a = balanced.weekendSpread;
  const b = variant.weekendSpread;
  return {
    dollars,
    overtimeShifts: variant.overtimeShifts - balanced.overtimeShifts,
    agencyShifts: variant.agencyShifts - balanced.agencyShifts,
    floatShifts:
      variant.floatShifts === null || balanced.floatShifts === null
        ? null
        : variant.floatShifts - balanced.floatShifts,
    weekendSpread:
      a && b && (a.fewest !== b.fewest || a.most !== b.most)
        ? { from: a, to: b }
        : null,
  };
}
