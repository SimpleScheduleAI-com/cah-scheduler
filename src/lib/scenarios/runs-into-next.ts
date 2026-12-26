/**
 * Runs of weekends that go on from a schedule into the one after it (1.37.0).
 * A schedule's own figure looks back only (`runOutsideRows`), so where the next
 * schedule exists already, a run over the limit across the two would show only
 * there. This names those runs for the earlier one. The schedule page and the
 * option cards both ask it, of today's next schedule; nothing is stored.
 */
import { and, eq, gt, notInArray } from "drizzle-orm";
import { db } from "@/db";
import { assignment, schedule, shift } from "@/db/schema";
import { getWeekendId, isWeekend } from "@/lib/date/week";
import { buildSchedulerContext } from "@/lib/engine/scheduler";
import { isRegularStaff } from "@/lib/engine/scheduler/contract";
import type { SchedulerContext } from "@/lib/engine/scheduler/types";
import {
  runsAcross,
  type RunRow,
} from "@/lib/engine/scheduler/weekend-run-facts";
import { shownFigureOptions } from "@/lib/engine/scheduler/weekends-worked";
import { loadRealWork } from "@/lib/history/load-real-work";
import type { WorkingOn } from "@/lib/history/record-schedules";
import { WORKING_STATUS_EXCLUDED } from "@/lib/staffing/working-status";
import { perDiemWeekends, type PerDiemWeekends } from "./per-diem-weekends";

export interface RunsIntoNext {
  /** The unit's most weekends in a row. */
  limit: number;
  /** The later schedules these runs go on into, the first one first. */
  schedules: string[];
  /** The nurses, by name. */
  nurses: string[];
}

type LaterShift = RunRow & { schedule: string };

/** The weekend shifts worked after the schedule ends, in the real schedules of every unit. */
function laterWeekendShifts(sched: WorkingOn): LaterShift[] {
  const rows = db
    .select({
      staffId: assignment.staffId,
      date: shift.date,
      scheduleId: assignment.scheduleId,
      schedule: schedule.name,
    })
    .from(assignment)
    .innerJoin(shift, eq(assignment.shiftId, shift.id))
    .innerJoin(schedule, eq(assignment.scheduleId, schedule.id))
    .where(
      and(
        gt(shift.date, sched.endDate),
        notInArray(assignment.status, [...WORKING_STATUS_EXCLUDED]),
      ),
    )
    .orderBy(shift.date)
    .all()
    .filter((r) => r.scheduleId !== sched.id && isWeekend(r.date));
  if (rows.length === 0) return [];
  const real = loadRealWork(sched);
  return rows.filter((r) => real.counts(r));
}

/**
 * Asks it of one schedule, for any rows of it: the schedule as it stands, or an
 * option's. Null when no such run exists. `context` when the caller holds it.
 */
export function runsIntoNextOf(
  scheduleId: string,
  context?: SchedulerContext,
): (rows: readonly RunRow[]) => RunsIntoNext | null {
  const sched = db
    .select()
    .from(schedule)
    .where(eq(schedule.id, scheduleId))
    .get();
  const later = sched ? laterWeekendShifts(sched) : [];
  if (later.length === 0) return () => null;
  const ctx = context ?? buildSchedulerContext(scheduleId);
  const { staffMap } = ctx;
  const { outside, maxConsecutiveWeekends: limit } = shownFigureOptions(ctx);
  return (rows) => {
    const across = runsAcross(
      rows,
      outside,
      later,
      (id) => {
        const s = staffMap.get(id);
        return !!s && isRegularStaff(s);
      },
      limit,
    );
    if (across.size === 0) return null;
    return {
      limit,
      schedules: [
        ...new Set(
          later
            .filter((r) =>
              across.get(r.staffId)?.includes(getWeekendId(r.date)),
            )
            .map((r) => r.schedule),
        ),
      ],
      nurses: [...across.keys()]
        .map((id) => staffMap.get(id)!)
        .map((s) => `${s.firstName} ${s.lastName}`)
        .sort((a, b) => a.localeCompare(b)),
    };
  };
}

/**
 * `perDiemWeekends` of one schedule's option, the schedules that follow counted
 * too, as `runsIntoNextOf` does for regular nurses: with the schedules beside it
 * as they are today. `context` when the caller holds it.
 */
export function perDiemWeekendsOf(
  scheduleId: string,
  context: SchedulerContext = buildSchedulerContext(scheduleId),
): (rows: readonly RunRow[]) => PerDiemWeekends[] {
  const sched = db
    .select()
    .from(schedule)
    .where(eq(schedule.id, scheduleId))
    .get();
  if (!sched) return () => [];
  const later = laterWeekendShifts(sched);
  return (rows) => perDiemWeekends(rows, context, later);
}
