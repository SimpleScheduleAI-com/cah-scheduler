import { db } from "@/db";
import { unit as unitTable } from "@/db/schema";
import { resolveQualificationUnits } from "@/lib/staffing/unit-qualification";

/**
 * The unit-qualification input of one side of a swap, from a stored staff row:
 * her employment type and her home and cross-trained units resolved against
 * the stored unit names (the way the rule context resolves them).
 */
export function swapQualification(row: {
  employmentType: string;
  homeUnit: string | null;
  crossTrainedUnits: unknown;
}) {
  const unitNames = db
    .select({ name: unitTable.name })
    .from(unitTable)
    .all()
    .map((u) => u.name);
  return {
    employmentType: row.employmentType,
    ...resolveQualificationUnits(row, unitNames),
  };
}
