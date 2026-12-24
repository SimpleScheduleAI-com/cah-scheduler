/**
 * The part of a schedule that counts: its shifts, who works them, the agency and
 * overtime work and what it costs. The dashboard and the leader summary read
 * their numbers here, so both leave out the same shifts: `realShifts`
 * (src/lib/schedules/current.ts) says which. Definitions are the ones of the
 * schedule page and the option cards: an overtime shift is a row marked
 * overtime, an agency shift a row of agency staff, dollars are `scheduleCost`.
 *
 * Reads only.
 */
import { db } from "@/db";
import { assignment, shift, shiftDefinition, staff } from "@/db/schema";
import { eq } from "drizzle-orm";
import { payTypeOf, type LaborCost } from "@/lib/cost/labor-cost";
import { scheduleCost } from "@/lib/cost/schedule-cost";
import { realShifts, type CurrentCandidate } from "@/lib/schedules/current";
import {
  shiftCounts,
  splitByNow,
  totalsOf,
  type CountTotals,
  type ShiftCount,
} from "@/lib/staffing/shift-counts";
import { isWorkingStatus } from "@/lib/staffing/working-status";

/** One person on one shift. */
export interface WorkRow {
  shiftId: string;
  staffId: string;
  isOvertime: boolean;
  employmentType: string;
  hourlyRate: number | null;
  date: string;
  shiftType: string;
  durationHours: number;
}

export interface ScheduleWork {
  /** The shifts that count, on-call ones included (they are in no total). */
  shiftIds: Set<string>;
  period: CountTotals;
  soFar: CountTotals;
  toCome: CountTotals;
  rows: WorkRow[];
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** The shifts of these schedules that count, by date and start time. `schedules` is every schedule. */
export function countedShifts(
  scheduleIds: readonly string[],
  schedules: readonly CurrentCandidate[],
  now: Date = new Date(),
): ShiftCount[] {
  const { counts } = realShifts(schedules);
  const all = shiftCounts(scheduleIds);
  const over = new Set(splitByNow(all, now).over.map((s) => s.id));
  return all.filter((s) => counts({ ...s, isOver: over.has(s.id) }));
}

/** `schedules` is every schedule, the archived ones too; an unknown one counts for nothing. */
export function scheduleWork(
  scheduleId: string,
  schedules: readonly CurrentCandidate[],
  now: Date = new Date(),
): ScheduleWork {
  const shifts = countedShifts([scheduleId], schedules, now);
  const { over, toCome } = splitByNow(shifts, now);
  const shiftIds = new Set(shifts.map((s) => s.id));
  const rows = db
    .select({
      shiftId: assignment.shiftId,
      staffId: assignment.staffId,
      status: assignment.status,
      isOvertime: assignment.isOvertime,
      employmentType: staff.employmentType,
      hourlyRate: staff.hourlyRate,
      date: shift.date,
      shiftType: shiftDefinition.shiftType,
      durationHours: shiftDefinition.durationHours,
    })
    .from(assignment)
    .innerJoin(staff, eq(assignment.staffId, staff.id))
    .innerJoin(shift, eq(assignment.shiftId, shift.id))
    .innerJoin(shiftDefinition, eq(shift.shiftDefinitionId, shiftDefinition.id))
    .where(eq(assignment.scheduleId, scheduleId))
    .all()
    .filter((r) => isWorkingStatus(r.status) && shiftIds.has(r.shiftId));
  return {
    shiftIds,
    period: totalsOf(shifts),
    soFar: totalsOf(over),
    toCome: totalsOf(toCome),
    rows,
  };
}

const isAgency = (r: Pick<WorkRow, "employmentType">) =>
  payTypeOf(r.employmentType) === "agency";

export interface WorkCounts {
  agency: { shifts: number; hours: number };
  /** Rows marked overtime: the hospital's own staff, and agency staff apart. */
  overtimeShifts: { staff: number; agency: number };
}

export function workCounts(
  rows: readonly Pick<
    WorkRow,
    "employmentType" | "isOvertime" | "durationHours"
  >[],
): WorkCounts {
  const agency = rows.filter(isAgency);
  const marked = rows.filter((r) => r.isOvertime);
  const markedAgency = marked.filter(isAgency).length;
  return {
    agency: {
      shifts: agency.length,
      hours: round2(agency.reduce((h, r) => h + r.durationHours, 0)),
    },
    overtimeShifts: {
      staff: marked.length - markedAgency,
      agency: markedAgency,
    },
  };
}

export interface WorkCost {
  /** Everybody: the dashboard's and the cost page's figure. */
  all: LaborCost;
  /** The hospital's own staff, agency left out. */
  staff: LaborCost;
  /** The staff's hours beyond 40 in a week, with or without a rate. */
  staffOvertimeHours: number;
  /** Hours worked by people without a pay rate: in no dollar figure. */
  noRate: {
    staffHours: number;
    staffOvertimeHours: number;
    agencyHours: number;
  };
}

export function workCost(
  scheduleId: string,
  rows: readonly WorkRow[],
): WorkCost {
  const own = rows.filter((r) => !isAgency(r));
  const all = scheduleCost(scheduleId, [...rows]);
  // Each person's week stands alone, so the staff's cost is the rule on their rows.
  const staffCost = scheduleCost(scheduleId, own);
  const noRate = new Set(
    own.filter((r) => r.hourlyRate === null).map((r) => r.staffId),
  );
  const overtime = [...staffCost.overtimeHoursByShift];
  const sum = (entries: [string, number][]) =>
    round2(entries.reduce((h, [, n]) => h + n, 0));
  return {
    all,
    staff: staffCost,
    staffOvertimeHours: sum(overtime),
    noRate: {
      staffHours: staffCost.uncosted.hours,
      staffOvertimeHours: sum(
        overtime.filter(([key]) => noRate.has(key.split("|")[0])),
      ),
      agencyHours: round2(all.uncosted.hours - staffCost.uncosted.hours),
    },
  };
}
