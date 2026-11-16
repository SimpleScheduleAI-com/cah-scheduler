/**
 * Reads a schedule's assignments and applies the one labour cost rule
 * (labor-cost.ts). The hours a person holds in other schedules come from the
 * shared outside-assignments loader, the same one the scheduler context uses,
 * so the 40-hour weeks here are the weeks the overtime flag was set against.
 */
import { db } from "@/db";
import {
  assignment,
  schedule,
  shift,
  shiftDefinition,
  staff,
} from "@/db/schema";
import { eq, inArray } from "drizzle-orm";
import { isWorkingStatus } from "@/lib/staffing/load";
import { loadOutsideAssignments } from "@/lib/staffing/outside-assignments";
import {
  laborCost,
  type CostShift,
  type CostStaff,
  type LaborCost,
} from "@/lib/cost/labor-cost";

/**
 * The pay facts the cost rule needs for these people (rate, role, employment
 * type), read from the staff table. The one loader: `scheduleCost` and the
 * generator's variant choice both use it, so a rate is read in one place.
 */
export function loadCostStaff(
  staffIds: readonly string[],
): Map<string, CostStaff> {
  if (staffIds.length === 0) return new Map();
  return new Map<string, CostStaff>(
    db
      .select({
        id: staff.id,
        hourlyRate: staff.hourlyRate,
        role: staff.role,
        employmentType: staff.employmentType,
      })
      .from(staff)
      .where(inArray(staff.id, [...staffIds]))
      .all()
      .map((s) => [
        s.id,
        {
          hourlyRate: s.hourlyRate,
          role: s.role,
          employmentType: s.employmentType,
        },
      ]),
  );
}

/**
 * Cost of a schedule's current working assignments (or of `rows` when given, e.g. a variant
 * snapshot), with the outside assignments of other schedules counted toward the 40 hours.
 * An own on-call shift is passed into the walk like any other (its hours count toward the
 * 40, as they do for the overtime flag) but with `costed: false`, so it costs nothing.
 */
export function scheduleCost(
  scheduleId: string,
  rows?: { shiftId: string; staffId: string }[],
): LaborCost {
  const sched = db
    .select()
    .from(schedule)
    .where(eq(schedule.id, scheduleId))
    .get();
  if (!sched) return laborCost([], new Map());

  const own: CostShift[] = [];
  if (rows) {
    const shiftsById = new Map(
      db
        .select({
          id: shift.id,
          date: shift.date,
          startTime: shiftDefinition.startTime,
          durationHours: shiftDefinition.durationHours,
          shiftType: shiftDefinition.shiftType,
        })
        .from(shift)
        .innerJoin(
          shiftDefinition,
          eq(shift.shiftDefinitionId, shiftDefinition.id),
        )
        .where(eq(shift.scheduleId, scheduleId))
        .all()
        .map((r) => [r.id, r]),
    );
    for (const row of rows) {
      const sh = shiftsById.get(row.shiftId);
      if (!sh) continue;
      own.push({
        staffId: row.staffId,
        date: sh.date,
        startTime: sh.startTime,
        durationHours: sh.durationHours,
        own: true,
        costed: sh.shiftType !== "on_call",
      });
    }
  } else {
    const found = db
      .select({
        staffId: assignment.staffId,
        status: assignment.status,
        date: shift.date,
        startTime: shiftDefinition.startTime,
        durationHours: shiftDefinition.durationHours,
        shiftType: shiftDefinition.shiftType,
      })
      .from(assignment)
      .innerJoin(shift, eq(assignment.shiftId, shift.id))
      .innerJoin(
        shiftDefinition,
        eq(shift.shiftDefinitionId, shiftDefinition.id),
      )
      .where(eq(assignment.scheduleId, scheduleId))
      .all();
    for (const r of found) {
      if (!isWorkingStatus(r.status)) continue;
      own.push({
        staffId: r.staffId,
        date: r.date,
        startTime: r.startTime,
        durationHours: r.durationHours,
        own: true,
        costed: r.shiftType !== "on_call",
      });
    }
  }

  const staffIds = [...new Set(own.map((s) => s.staffId))];
  if (staffIds.length === 0) return laborCost([], new Map());

  // Hours in other schedules, for these people only: counted toward the 40,
  // never costed. Filtered exactly as recomputeOvertimeFlags filters them:
  // rows that do not count toward staffing are left out, nothing more.
  const outside: CostShift[] = loadOutsideAssignments(
    {
      id: sched.id,
      unit: sched.unit,
      startDate: sched.startDate,
      endDate: sched.endDate,
    },
    staffIds,
  )
    .filter((p) => p.countsTowardStaffing !== false)
    .map((p) => ({
      staffId: p.staffId,
      date: p.date,
      startTime: p.startTime,
      durationHours: p.durationHours,
      own: false,
    }));

  const staffMap = loadCostStaff(staffIds);

  return laborCost([...own, ...outside], staffMap);
}
