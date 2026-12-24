/**
 * The shifts a nurse's shift can be swapped for, by colleague: the one list
 * behind "Swap with" on the nurse's phone and in the manager's window (founder,
 * 2026-12-23). Both shifts can change hands (swap-shift.ts), hers from today on.
 * A colleague is active and of the same role, and the approval's own check
 * (swap-check.ts) finds nothing in the way for either nurse. So nothing is offered that the approval
 * would refuse as things stand (1.37.0).
 */
import { db } from "@/db";
import {
  assignment,
  schedule,
  shift,
  shiftDefinition,
  staff,
  unit,
} from "@/db/schema";
import { and, eq, gte, lte, ne } from "drizzle-orm";
import { hospitalToday } from "@/lib/date/hospital-time";
import { roleLabel } from "@/lib/staffing/labels";
import {
  canWorkInUnit,
  resolveQualificationUnits,
} from "@/lib/staffing/unit-qualification";
import {
  placeDataOnce,
  swapSides,
  swapViolations,
} from "@/lib/swap/swap-check";
import { eligibleSwapColleagues } from "@/lib/swap/swap-options";
import { cannotSwapText, swapShiftRule } from "@/lib/swap/swap-shift";

export interface SwapColleagues {
  /** By name, each with the shifts that could be given in return. */
  colleagues: { staffId: string; assignmentIds: string[] }[];
  /** Why the list is empty; null when it is not. */
  nobody: string | null;
}

/**
 * Null when the shift to swap away does not exist. `publishedUntil`: only
 * shifts of published schedules up to that date, for the nurse's own list.
 */
export function swapColleagues(
  assignmentId: string,
  publishedUntil?: string,
): SwapColleagues | null {
  const own = db
    .select({
      staffId: assignment.staffId,
      status: assignment.status,
      shiftId: assignment.shiftId,
      scheduleId: assignment.scheduleId,
      date: shift.date,
      startTime: shiftDefinition.startTime,
      durationHours: shiftDefinition.durationHours,
      unit: shiftDefinition.unit,
    })
    .from(assignment)
    .innerJoin(shift, eq(assignment.shiftId, shift.id))
    .innerJoin(shiftDefinition, eq(shift.shiftDefinitionId, shiftDefinition.id))
    .where(eq(assignment.id, assignmentId))
    .get();
  if (!own) return null;
  const stopFor = swapShiftRule();
  const stop = stopFor(own, own.staffId);
  if (stop) return { colleagues: [], nobody: cannotSwapText(stop) };

  const unitNames = db
    .select({ name: unit.name })
    .from(unit)
    .all()
    .map((u) => u.name);
  const everybody = db
    .select()
    .from(staff)
    .orderBy(staff.lastName, staff.firstName)
    .all();
  const person = everybody.find((s) => s.id === own.staffId)!;
  // Asked first because it is quick, and the sentence for an empty list needs it.
  const trained = eligibleSwapColleagues(person, everybody).filter((s) =>
    canWorkInUnit(
      { ...s, ...resolveQualificationUnits(s, unitNames) },
      own.unit,
    ),
  );
  const placeData = placeDataOnce();
  const possible = (a: { id: string; staffId: string }) => {
    const sides = swapSides({
      requestingStaffId: own.staffId,
      requestingAssignmentId: assignmentId,
      targetStaffId: a.staffId,
      targetAssignmentId: a.id,
    });
    return sides !== null && swapViolations(sides, placeData).length === 0;
  };
  const coming = db
    .select({
      id: assignment.id,
      staffId: assignment.staffId,
      status: assignment.status,
      scheduleId: assignment.scheduleId,
      date: shift.date,
      startTime: shiftDefinition.startTime,
      durationHours: shiftDefinition.durationHours,
    })
    .from(assignment)
    .innerJoin(shift, eq(assignment.shiftId, shift.id))
    .innerJoin(shiftDefinition, eq(shift.shiftDefinitionId, shiftDefinition.id))
    .innerJoin(schedule, eq(assignment.scheduleId, schedule.id))
    .where(
      and(
        ne(assignment.shiftId, own.shiftId),
        gte(shift.date, hospitalToday()),
        ...(publishedUntil
          ? [eq(schedule.status, "published"), lte(shift.date, publishedUntil)]
          : []),
      ),
    )
    .orderBy(shift.date, shiftDefinition.startTime)
    .all()
    .filter((a) => stopFor(a, a.staffId) === null);

  const colleagues = trained
    .map((s) => ({
      staffId: s.id,
      assignmentIds: coming
        .filter((a) => a.staffId === s.id && possible(a))
        .map((a) => a.id),
    }))
    .filter((c) => c.assignmentIds.length > 0);
  if (colleagues.length > 0) return { colleagues, nobody: null };

  const role = roleLabel(person.role);
  return {
    colleagues,
    nobody:
      trained.length === 0
        ? `No other ${role} is trained for ${own.unit}.`
        : `No ${role} trained for ${own.unit} has a coming shift that could be swapped for this one without breaking a rule.`,
  };
}
