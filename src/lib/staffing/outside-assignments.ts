/**
 * Outside assignments (design 7.5): the working assignments of OTHER
 * schedules that a schedule (or a shift in it) has to respect. This is the one
 * query that loads them; the rule context (`buildContext`), the generator and
 * the assignment dialog all read it.
 *
 * For a schedule S: every working assignment (not cancelled, called out or
 * swapped) that is (a) in a draft or published schedule of a different unit,
 * dated within S's dates, or (b) in any schedule at all, dated in the 7 days
 * before S starts or the 7 days after S ends. Another schedule of the same
 * unit overlapping S is an alternative draft and is ignored inside S's dates;
 * archived schedules are not counted inside S's dates. S's own rows are never
 * outside.
 */
import { db } from "@/db";
import { assignment, shift, shiftDefinition, schedule } from "@/db/schema";
import { and, eq, gte, lte, ne, inArray } from "drizzle-orm";
import {
  addDays,
  toDateTime,
  shiftEndDateTime,
} from "@/lib/engine/scheduler/state";
import type { PriorAssignmentInfo } from "@/lib/engine/rules/types";
import type { AssignmentDraft } from "@/lib/engine/scheduler/types";

export interface OutsideWindowSchedule {
  id: string;
  unit: string;
  startDate: string;
  endDate: string;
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
      otherScheduleUnit: schedule.unit,
      otherScheduleStatus: schedule.status,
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
    .all();

  const result: PriorAssignmentInfo[] = [];
  for (const r of outsideRows) {
    if (r.otherScheduleId === sched.id) continue;
    const window: "before" | "inside" | "after" =
      r.date < scheduleStartDate
        ? "before"
        : scheduleEndDate && r.date > scheduleEndDate
          ? "after"
          : "inside";
    if (
      window === "inside" &&
      (r.otherScheduleUnit === sched.unit ||
        r.otherScheduleStatus === "archived")
    ) {
      continue;
    }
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
      window,
      countsTowardStaffing: r.countsTowardStaffing,
    });
  }
  return result;
}

/** Outside rows in the generator's draft shape, with synthetic shift ids, for
 *  seeding a SchedulerState (the same mapping `buildSchedulerContext` uses). */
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
  }));
}

interface ShiftTimes {
  date: string;
  startTime: string;
  durationHours: number;
}

interface RowTimes {
  date: string;
  startTime: string;
  durationHours: number;
}

export type ConflictKind = "overlap" | "restBefore" | "restAfter";

/**
 * How one other shift relates to the shift being considered: it overlaps it,
 * ends less than 10 hours before it starts, or starts less than 10 hours after
 * it ends. Null when it does neither. Same arithmetic as the generator's gate.
 */
export function conflictBetween(
  target: ShiftTimes,
  other: RowTimes,
): { kind: ConflictKind; gapHours: number } | null {
  const newStart = toDateTime(target.date, target.startTime);
  const newEnd = shiftEndDateTime(
    target.date,
    target.startTime,
    target.durationHours,
  );
  const otherStart = toDateTime(other.date, other.startTime);
  const otherEnd = shiftEndDateTime(
    other.date,
    other.startTime,
    other.durationHours,
  );
  if (otherStart < newEnd && newStart < otherEnd)
    return { kind: "overlap", gapHours: 0 };
  const hour = 1000 * 60 * 60;
  if (otherEnd <= newStart) {
    const gap = (newStart.getTime() - otherEnd.getTime()) / hour;
    if (gap < 10) return { kind: "restBefore", gapHours: gap };
  }
  if (otherStart >= newEnd) {
    const gap = (otherStart.getTime() - newEnd.getTime()) / hour;
    if (gap < 10) return { kind: "restAfter", gapHours: gap };
  }
  return null;
}

/** The kinds of conflict a list of other shifts has with the target shift. */
export function conflictKinds(
  target: ShiftTimes,
  others: readonly RowTimes[],
): Set<ConflictKind> {
  const kinds = new Set<ConflictKind>();
  for (const o of others) {
    const c = conflictBetween(target, o);
    if (c) kinds.add(c.kind);
  }
  return kinds;
}

/**
 * The reasons an outside row makes someone unavailable for the target shift,
 * naming the other unit: `working <Unit> <Shift name>` for an overlap, and the
 * generator's rest wording followed by the other unit's shift for rest.
 */
export function outsideConflictReasons(
  target: ShiftTimes,
  rows: readonly PriorAssignmentInfo[],
): { overlap: string[]; restBefore: string[]; restAfter: string[] } {
  const out = {
    overlap: [] as string[],
    restBefore: [] as string[],
    restAfter: [] as string[],
  };
  for (const r of rows) {
    const c = conflictBetween(target, r);
    if (!c) continue;
    const label = `${r.unit} ${r.shiftName ?? r.shiftType}`;
    const list = out[c.kind];
    let text: string;
    if (c.kind === "overlap") text = `working ${label}`;
    else if (c.kind === "restBefore")
      text = `insufficient rest (${c.gapHours.toFixed(1)}h, need 10h) after working ${label} on ${r.date}`;
    else
      text = `next shift starts too soon after this one (${c.gapHours.toFixed(1)}h gap, need 10h): working ${label} on ${r.date}`;
    if (!list.includes(text)) list.push(text);
  }
  return out;
}
