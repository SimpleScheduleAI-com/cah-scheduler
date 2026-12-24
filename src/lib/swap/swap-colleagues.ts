/**
 * Who the manager can choose under "Swap with" (founder, 2026-12-23): active
 * staff of the same role who are trained for the unit of the shift, and of them
 * only those with a coming shift, in the real schedule, that could be given in
 * return. The approval still checks every rule.
 */
import { db } from "@/db";
import { assignment, shift, shiftDefinition, staff, unit } from "@/db/schema";
import { and, eq, gte, ne } from "drizzle-orm";
import { hospitalToday } from "@/lib/date/hospital-time";
import { comingRealWork } from "@/lib/schedules/current-db";
import { roleLabel } from "@/lib/staffing/labels";
import {
  canWorkInUnit,
  resolveQualificationUnits,
} from "@/lib/staffing/unit-qualification";
import { eligibleSwapColleagues } from "@/lib/swap/swap-options";

export interface SwapColleagues {
  /** By name, each with the shifts that could be given in return. */
  colleagues: { staffId: string; assignmentIds: string[] }[];
  /** Why the list is empty; null when it is not. */
  nobody: string | null;
}

/** Null when the shift to swap away does not exist. */
export function swapColleagues(assignmentId: string): SwapColleagues | null {
  const own = db
    .select({
      staffId: assignment.staffId,
      shiftId: assignment.shiftId,
      unit: shiftDefinition.unit,
    })
    .from(assignment)
    .innerJoin(shift, eq(assignment.shiftId, shift.id))
    .innerJoin(shiftDefinition, eq(shift.shiftDefinitionId, shiftDefinition.id))
    .where(eq(assignment.id, assignmentId))
    .get();
  if (!own) return null;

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
  const mayWork = (s: typeof person, unitName: string) =>
    canWorkInUnit(
      { ...s, ...resolveQualificationUnits(s, unitNames) },
      unitName,
    );

  const trained = eligibleSwapColleagues(person, everybody).filter((s) =>
    mayWork(s, own.unit),
  );
  const isReal = comingRealWork();
  const coming = db
    .select({
      id: assignment.id,
      staffId: assignment.staffId,
      scheduleId: assignment.scheduleId,
      date: shift.date,
      unit: shiftDefinition.unit,
    })
    .from(assignment)
    .innerJoin(shift, eq(assignment.shiftId, shift.id))
    .innerJoin(shiftDefinition, eq(shift.shiftDefinitionId, shiftDefinition.id))
    .where(
      and(
        // The only status a swap request accepts.
        eq(assignment.status, "assigned"),
        ne(assignment.shiftId, own.shiftId),
        gte(shift.date, hospitalToday()),
      ),
    )
    .orderBy(shift.date, shiftDefinition.startTime)
    .all()
    .filter((a) => mayWork(person, a.unit) && isReal(a));

  const colleagues = trained
    .map((s) => ({
      staffId: s.id,
      assignmentIds: coming.filter((a) => a.staffId === s.id).map((a) => a.id),
    }))
    .filter((c) => c.assignmentIds.length > 0);
  if (colleagues.length > 0) return { colleagues, nobody: null };

  const role = roleLabel(person.role);
  return {
    colleagues,
    nobody:
      trained.length === 0
        ? `No other ${role} is trained for ${own.unit}.`
        : `No ${role} trained for ${own.unit} has a coming shift that ${person.firstName} ${person.lastName} could take in return.`,
  };
}
