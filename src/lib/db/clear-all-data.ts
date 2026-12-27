import { db } from "@/db";
import * as schema from "@/db/schema";

/**
 * Deletes every row of the hospital's data, in an order the foreign keys allow.
 * The one list behind the import's full replace and the demo reset. Tables not
 * named here empty through their cascade; the manager's login stays.
 * Each caller keeps its own guard and its own transaction. A new table is
 * watched by src/__tests__/demo/reset-demo.test.ts.
 */
export function clearAllData(): void {
  // Level 1: Tables with most FK dependencies
  db.delete(schema.exceptionLog).run();
  db.delete(schema.scenario).run();
  db.delete(schema.callout).run();
  db.delete(schema.shiftSwapRequest).run();
  db.delete(schema.openShift).run();

  // Level 2: Assignment and related
  db.delete(schema.assignment).run();
  db.delete(schema.staffHolidayAssignment).run();
  db.delete(schema.prnAvailability).run();
  db.delete(schema.staffLeave).run();

  // Level 3: Shift and schedule
  db.delete(schema.shift).run();
  db.delete(schema.shiftDefinition).run();
  db.delete(schema.schedule).run();

  // Level 4: Staff related
  db.delete(schema.staffPreferences).run();
  db.delete(schema.staff).run();

  // Level 5: Configuration tables
  db.delete(schema.censusBand).run();
  db.delete(schema.rule).run();
  db.delete(schema.publicHoliday).run();
  db.delete(schema.unit).run();
}
