import { db } from "@/db";
import * as schema from "@/db/schema";
import { eq } from "drizzle-orm";

/** How many distinct schedules have at least one shift row from this definition. */
export function schedulesUsingShift(definitionId: string): number {
  return db
    .selectDistinct({ scheduleId: schema.shift.scheduleId })
    .from(schema.shift)
    .where(eq(schema.shift.shiftDefinitionId, definitionId))
    .all().length;
}
