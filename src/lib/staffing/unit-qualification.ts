/**
 * The one definition of who may work in a unit: a nurse works only in her home
 * unit or a unit she is cross-trained for. Pure: no database access. Both the
 * Unit Qualification rule and the schedule generator's eligibility gate call
 * this, so the checker and the generator cannot drift. Unit names are compared
 * as stored (callers pass names already resolved against the unit table).
 */

import { matchUnitName } from "@/lib/units/names";

/** Home unit equals `unitName`, or `unitName` is in the cross-trained list. A nurse with no
 *  home unit qualifies only through her cross-trained list. */
export function isQualifiedForUnit(
  staff: { homeUnit: string | null; crossTrainedUnits: string[] },
  unitName: string,
): boolean {
  if (staff.homeUnit !== null && staff.homeUnit === unitName) return true;
  return staff.crossTrainedUnits.includes(unitName);
}

/**
 * Whether a person may work a shift of `unitName`: agency staff are exempt
 * (they are brought in for a unit and usually carry no home unit); everyone
 * else must be qualified for the unit. The generator's gate, the assignment
 * dialog, replacement candidates, swaps and manual assignment all use this.
 */
export function canWorkInUnit(
  staff: {
    employmentType: string;
    homeUnit: string | null;
    crossTrainedUnits: string[];
  },
  unitName: string,
): boolean {
  return (
    staff.employmentType === "agency" || isQualifiedForUnit(staff, unitName)
  );
}

/** The reason shown when someone is not qualified for a unit. */
export function notTrainedReason(unitName: string): string {
  return `not trained for ${unitName}`;
}

export const UNSCHEDULABLE_MESSAGE =
  "A float-pool nurse needs at least one unit they are trained for. Tick their units under Cross-Trained Units.";
export const UNSCHEDULABLE_TOOLTIP =
  "Cannot be scheduled: no home unit and no cross-trained unit.";

/**
 * True for a non-agency person with no home unit and no cross-trained unit:
 * since Unit Qualification she can work no shift at all. Used by the staff
 * form, the staff API, the staff list and the dashboard.
 *
 * Given the stored unit names (`unitNames`, from the unit table) it reads her
 * units the way the rule context does: a home unit that names no current unit
 * counts as no home unit, and cross-trained entries that name no current unit
 * are ignored (a unit that was renamed or deleted leaves such values behind).
 * Without the names, or with an empty list (no units known), values are taken
 * as stored.
 */
export function isUnschedulable(
  staff: {
    employmentType?: string | null;
    homeUnit?: string | null;
    crossTrainedUnits?: readonly string[] | null;
  },
  unitNames?: readonly string[],
): boolean {
  if (staff.employmentType === "agency") return false;
  let homeUnit = staff.homeUnit ?? null;
  let crossTrainedUnits: readonly string[] = staff.crossTrainedUnits ?? [];
  if (unitNames && unitNames.length > 0) {
    const resolved = resolveQualificationUnits(
      { homeUnit: homeUnit?.trim() ? homeUnit : null, crossTrainedUnits },
      unitNames,
    );
    homeUnit = resolved.homeUnit;
    crossTrainedUnits = resolved.crossTrainedUnits;
  }
  const home = (homeUnit ?? "").trim();
  const cross = crossTrainedUnits.filter((u) => String(u).trim() !== "");
  return home === "" && cross.length === 0;
}

/**
 * A stored staff row's home and cross-trained units resolved against the
 * stored unit names, the way the rule context resolves them: a match becomes
 * the unit's own name; a home unit that names no stored unit becomes null; an
 * unmatched cross-trained entry is dropped.
 */
export function resolveQualificationUnits(
  row: { homeUnit: string | null; crossTrainedUnits: unknown },
  unitNames: readonly string[],
): { homeUnit: string | null; crossTrainedUnits: string[] } {
  const cross = Array.isArray(row.crossTrainedUnits)
    ? (row.crossTrainedUnits as unknown[])
    : [];
  return {
    homeUnit: row.homeUnit ? matchUnitName(row.homeUnit, unitNames) : null,
    crossTrainedUnits: cross.flatMap((name) => {
      const stored =
        typeof name === "string" ? matchUnitName(name, unitNames) : null;
      return stored === null ? [] : [stored];
    }),
  };
}

/**
 * The mark of a shift worked outside the nurse's home unit, as an assignment
 * stores it; the flag "Shifts outside the home unit" reads it. The one definition
 * (1.41.4): the generator asks it for its drafts, and every write of who holds a
 * shift asks it through `homeMark` (1.41.5). A nurse with no home unit (float pool,
 * agency) is never away from it. Names are compared as stored: pass a home unit
 * already resolved (`resolveQualificationUnits`).
 */
export function floatMark(
  homeUnit: string | null | undefined,
  shiftUnit: string,
): { isFloat: boolean; floatFromUnit: string | null } {
  return homeUnit && homeUnit !== shiftUnit
    ? { isFloat: true, floatFromUnit: homeUnit }
    : { isFloat: false, floatFromUnit: null };
}
