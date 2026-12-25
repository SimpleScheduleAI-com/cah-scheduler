/**
 * Outside assignments (design 7.5): the working assignments of OTHER
 * schedules that a schedule (or a shift in it) has to respect. This is the one
 * query that loads them; the rule context (`buildContext`), the generator and
 * the assignment dialog all read it.
 *
 * For a schedule S: every working assignment (not cancelled, called out or
 * swapped) dated within S's dates or in the 7 days before S starts or after S
 * ends, that is real work seen from S (`realWorkSeenFrom`,
 * src/lib/history/record-schedules.ts): in the schedule that is the record for
 * its unit and date. An archived draft, or a draft that a newer draft or a
 * posted schedule replaced, is nobody's work (1.34.1). S's own rows are never
 * outside.
 */
import { db } from "@/db";
import { assignment, shift, shiftDefinition, schedule } from "@/db/schema";
import { and, eq, gte, lte, ne, inArray, sql } from "drizzle-orm";
import { addDays } from "@/lib/engine/scheduler/state";
import { loadRealWork } from "@/lib/history/load-real-work";
import type { PriorAssignmentInfo } from "@/lib/engine/rules/types";
import type { AssignmentDraft } from "@/lib/engine/scheduler/types";

export interface OutsideWindowSchedule {
  id: string;
  unit: string;
  startDate: string;
  endDate: string;
  /**
   * Drafts about to be generated again after this one, by the same press of
   * "Generate all units" (1.40.0): their old rows are going and hold nobody.
   */
  replacing?: readonly string[];
}

/**
 * Loads the outside assignments of `sched` in one query, for everyone or only
 * for `staffIds`. Each row carries its real unit and shift name, and whether it
 * falls before, inside or after the schedule's dates.
 */
export function loadOutsideAssignments(
  sched: OutsideWindowSchedule,
  staffIds?: readonly string[],
): PriorAssignmentInfo[] {
  if (staffIds && staffIds.length === 0) return [];
  const scheduleStartDate = sched.startDate;
  const scheduleEndDate = sched.endDate;
  const priorWindowStart = addDays(scheduleStartDate, -7);
  const afterWindowEnd = addDays(scheduleEndDate || scheduleStartDate, 7);

  const real = loadRealWork(sched);

  const outsideRows = db
    .select({
      staffId: assignment.staffId,
      date: shift.date,
      startTime: shiftDefinition.startTime,
      endTime: shiftDefinition.endTime,
      durationHours: shiftDefinition.durationHours,
      shiftType: shiftDefinition.shiftType,
      unit: shiftDefinition.unit,
      shiftName: shiftDefinition.name,
      countsTowardStaffing: shiftDefinition.countsTowardStaffing,
      otherScheduleId: assignment.scheduleId,
      otherScheduleName: schedule.name,
    })
    .from(assignment)
    .innerJoin(shift, eq(assignment.shiftId, shift.id))
    .innerJoin(shiftDefinition, eq(shift.shiftDefinitionId, shiftDefinition.id))
    .innerJoin(schedule, eq(assignment.scheduleId, schedule.id))
    .where(
      and(
        gte(shift.date, priorWindowStart),
        lte(shift.date, afterWindowEnd),
        ne(assignment.status, "called_out"),
        ne(assignment.status, "cancelled"),
        ne(assignment.status, "swapped"),
        staffIds ? inArray(assignment.staffId, [...staffIds]) : undefined,
      ),
    )
    // Never in the order of the random ids an index holds (1.40.0).
    .orderBy(
      shift.date,
      shiftDefinition.startTime,
      schedule.unit,
      sql`${assignment}.rowid`,
    )
    .all();

  const result: PriorAssignmentInfo[] = [];
  for (const r of outsideRows) {
    if (r.otherScheduleId === sched.id) continue;
    if (sched.replacing?.includes(r.otherScheduleId)) continue;
    const window: "before" | "inside" | "after" =
      r.date < scheduleStartDate
        ? "before"
        : scheduleEndDate && r.date > scheduleEndDate
          ? "after"
          : "inside";
    if (!real.counts({ scheduleId: r.otherScheduleId, date: r.date })) continue;
    result.push({
      staffId: r.staffId,
      date: r.date,
      startTime: r.startTime,
      endTime: r.endTime,
      durationHours: r.durationHours,
      shiftType: r.shiftType,
      unit: r.unit,
      outside: true,
      shiftName: r.shiftName,
      scheduleName: r.otherScheduleName,
      window,
      countsTowardStaffing: r.countsTowardStaffing,
    });
  }
  return result;
}

/** Outside rows in the generator's draft shape, with synthetic shift ids, for
 *  seeding a SchedulerState (`buildSchedulerContext` and the assignment dialog both use it). */
export function outsideAssignmentDrafts(
  rows: readonly PriorAssignmentInfo[],
): AssignmentDraft[] {
  return rows.map((p, i) => ({
    shiftId: `${p.window === "before" || !p.window ? "prior" : "outside"}:${p.staffId}:${p.date}:${i}`,
    staffId: p.staffId,
    date: p.date,
    shiftType: p.shiftType,
    startTime: p.startTime,
    endTime: p.endTime,
    durationHours: p.durationHours,
    unit: p.unit,
    isChargeNurse: false,
    isOvertime: false,
    isFloat: false,
    floatFromUnit: null,
    outside: true as const,
    outsideWindow: p.window ?? "before",
    shiftName: p.shiftName,
    scheduleName: p.scheduleName,
    countsTowardStaffing: p.countsTowardStaffing,
  }));
}
