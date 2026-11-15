/**
 * Why a schedule cannot be generated yet (nobody to schedule, no shifts).
 * Generation needs staff and shifts to work with: the routes say so in plain
 * language up front instead of queueing a job that dies opaquely. Used by the
 * generate route and by the group status, which reports the same reasons.
 */
import { db } from "@/db";
import { schedule, shift, staff } from "@/db/schema";
import { and, eq } from "drizzle-orm";
import { matchUnitName } from "@/lib/units/names";

type ScheduleRow = typeof schedule.$inferSelect;

export interface GenerationProblem {
  kind: "no-staff" | "no-shifts";
  /** The message for a single schedule. */
  error: string;
  status: number;
}

export function preflightProblem(
  scheduleRecord: ScheduleRow,
): GenerationProblem | null {
  // Staff-per-unit mirrors /api/units: active staff whose homeUnit matches.
  let activeUnitStaff = db
    .select({ id: staff.id })
    .from(staff)
    .where(
      and(eq(staff.isActive, true), eq(staff.homeUnit, scheduleRecord.unit)),
    )
    .all();
  if (activeUnitStaff.length === 0) {
    // The staff API stores a home unit as typed ("med-surg"); the generator
    // resolves it against the stored unit name (matchUnitName), so the
    // preflight does too before it says there is nobody.
    activeUnitStaff = db
      .select({ id: staff.id, homeUnit: staff.homeUnit })
      .from(staff)
      .where(eq(staff.isActive, true))
      .all()
      .filter(
        (s) =>
          !!s.homeUnit &&
          matchUnitName(s.homeUnit, [scheduleRecord.unit]) !== null,
      );
  }
  if (activeUnitStaff.length === 0) {
    return {
      kind: "no-staff",
      error: `No active staff are assigned to ${scheduleRecord.unit}. Import your roster or add staff before generating.`,
      status: 422,
    };
  }

  const scheduleShifts = db
    .select({ id: shift.id })
    .from(shift)
    .where(eq(shift.scheduleId, scheduleRecord.id))
    .all();
  if (scheduleShifts.length === 0) {
    return {
      kind: "no-shifts",
      error:
        "This schedule period has no shifts yet. Check the schedule's date range and shift definitions.",
      status: 422,
    };
  }
  return null;
}

/**
 * What a run for all units says about a member it does not generate: shown
 * under that unit's name.
 */
export function skippedText(unitName: string, problem: GenerationProblem) {
  return problem.kind === "no-staff"
    ? `${unitName} has no staff who can work there.`
    : problem.error;
}
