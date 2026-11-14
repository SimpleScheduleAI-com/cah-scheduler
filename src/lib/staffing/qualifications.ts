/**
 * The one definition of who may be designated charge nurse and who counts as
 * the ICU/ER Level 4+ supervisor. Pure: no database access, safe to import
 * from client components.
 *
 * Both roles are RN-only: an LVN (stored as "LPN") or CNA never qualifies,
 * whatever their competency level or charge-qualified flag says. Every place
 * that accepts a person as charge or supervisor (the rule checker, the
 * schedule generator and its repair/local-search passes, swaps, coverage and
 * callout candidates) calls these so the checker and generator cannot drift.
 */

export interface QualifiedStaff {
  role: string;
  icuCompetencyLevel: number;
  isChargeNurseQualified: boolean;
}

/** Charge and supervisor both need at least this competency level by default. */
const DEFAULT_MIN_LEVEL = 4;

/** RN, charge-qualified, Level 4 or above. */
export function canBeCharge(staff: QualifiedStaff | null | undefined): boolean {
  if (!staff) return false;
  return (
    staff.role === "RN" &&
    staff.isChargeNurseQualified === true &&
    staff.icuCompetencyLevel >= DEFAULT_MIN_LEVEL
  );
}

/** RN at or above `minLevel` (default 4): may supervise Level 2 staff on ICU/ER. */
export function canSupervise(
  staff: Pick<QualifiedStaff, "role" | "icuCompetencyLevel"> | null | undefined,
  minLevel: number = DEFAULT_MIN_LEVEL,
): boolean {
  if (!staff) return false;
  return staff.role === "RN" && staff.icuCompetencyLevel >= minLevel;
}
