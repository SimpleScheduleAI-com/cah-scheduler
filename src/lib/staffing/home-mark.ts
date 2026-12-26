/**
 * The mark "outside the home unit" of a nurse on a shift, from the stored records:
 * `floatMark` with the home unit resolved against the unit table, as the generator's
 * context resolves it (`buildContext`). Whatever writes who holds a shift ends its
 * row with this (`replaced-record.ts`); `outside-home-unit-guard.test.ts` fails when
 * a new write does not. Synchronous: call it inside the transaction of the write.
 */
import { db } from "@/db";
import { shift, shiftDefinition, staff, unit } from "@/db/schema";
import { eq } from "drizzle-orm";
import {
  floatMark,
  resolveQualificationUnits,
} from "@/lib/staffing/unit-qualification";

export function homeMark(staffId: string, shiftId: string) {
  const nurse = db
    .select({
      homeUnit: staff.homeUnit,
      crossTrainedUnits: staff.crossTrainedUnits,
    })
    .from(staff)
    .where(eq(staff.id, staffId))
    .get();
  const at = db
    .select({ unit: shiftDefinition.unit })
    .from(shift)
    .innerJoin(shiftDefinition, eq(shift.shiftDefinitionId, shiftDefinition.id))
    .where(eq(shift.id, shiftId))
    .get();
  // No such nurse or shift: the write itself is refused (foreign keys).
  if (!nurse || !at) return floatMark(null, "");
  const unitNames = db
    .select({ name: unit.name })
    .from(unit)
    .all()
    .map((u) => u.name);
  return floatMark(
    resolveQualificationUnits(nurse, unitNames).homeUnit,
    at.unit,
  );
}
