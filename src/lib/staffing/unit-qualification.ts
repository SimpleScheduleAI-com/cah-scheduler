/**
 * The one definition of who may work in a unit: a nurse works only in her home
 * unit or a unit she is cross-trained for. Pure: no database access. Both the
 * Unit Qualification rule and the schedule generator's eligibility gate call
 * this, so the checker and the generator cannot drift. Unit names are compared
 * as stored (callers pass names already resolved against the unit table).
 */

/** Home unit equals `unitName`, or `unitName` is in the cross-trained list. A nurse with no
 *  home unit qualifies only through her cross-trained list. */
export function isQualifiedForUnit(
  staff: { homeUnit: string | null; crossTrainedUnits: string[] },
  unitName: string,
): boolean {
  if (staff.homeUnit !== null && staff.homeUnit === unitName) return true;
  return staff.crossTrainedUnits.includes(unitName);
}
