/**
 * Everything the place check reads from the database for one vacated place.
 *
 * Coverage reads a nurse's shifts from EVERY schedule, archived ones and
 * alternative drafts included. That is stricter than the generator and the
 * assignment dialog (outside-assignments.ts) on purpose: RULES_SPECIFICATION.md
 * §7.1. Do not reuse the generator's loader here.
 */
import { db } from "@/db";
import {
  assignment,
  shift,
  shiftDefinition,
  staff,
  staffLeave,
  unit,
} from "@/db/schema";
import { and, eq, gte, lte } from "drizzle-orm";
import { addDays, parseUTC } from "@/lib/date/week";
import { hospitalMaxConsecutiveDays } from "@/lib/engine/rule-engine";
import type { HardRuleContext } from "@/lib/engine/scheduler/eligibility";
import { isReplacedRecord } from "@/lib/schedules/replaced-record";
import { loadPrnDatesByStaff } from "@/lib/staffing/prn-dates";

export interface ShiftDetails {
  id: string;
  date: string;
  startTime: string;
  endTime: string;
  durationHours: number;
  unit: string;
  shiftType: string;
  scheduleId: string;
}

/** One assignment row near the shift, whatever its status. */
export interface PlaceRow {
  staffId: string;
  shiftId: string;
  status: string;
  isChargeNurse: boolean;
  assignmentSource: string;
  date: string;
  startTime: string;
  endTime: string;
  durationHours: number;
  shiftType: string;
  unit: string;
}

export interface PlaceData {
  shift: ShiftDetails;
  /** Every person on file, inactive ones included. */
  staff: (typeof staff.$inferSelect)[];
  /** Assignments of everyone around the shift, from every schedule. */
  rows: PlaceRow[];
  /** Approved leave covering the shift's date. */
  leaves: HardRuleContext["staffLeaves"];
  prnDatesByStaff: Map<string, Set<string>>;
  /** Unit names as stored. */
  unitNames: string[];
  unitConfig: HardRuleContext["unitConfig"];
  hospitalMaxConsecutiveDays: number | undefined;
}

/** Days either side of the shift that a 7-day window or a run of days can reach. */
const REACH_DAYS = 14;

export function loadPlaceData(shiftId: string): PlaceData | null {
  const details = db
    .select({
      id: shift.id,
      date: shift.date,
      startTime: shiftDefinition.startTime,
      endTime: shiftDefinition.endTime,
      durationHours: shiftDefinition.durationHours,
      unit: shiftDefinition.unit,
      shiftType: shiftDefinition.shiftType,
      scheduleId: shift.scheduleId,
    })
    .from(shift)
    .innerJoin(shiftDefinition, eq(shift.shiftDefinitionId, shiftDefinition.id))
    .where(eq(shift.id, shiftId))
    .get();
  if (!details) return null;

  // The on-call weekend limit is per calendar month, so the whole month is read.
  const d = parseUTC(details.date);
  const month = (offset: number, dayOfMonth: number) =>
    new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + offset, dayOfMonth))
      .toISOString()
      .slice(0, 10);
  const near = [
    addDays(details.date, -REACH_DAYS),
    addDays(details.date, REACH_DAYS),
  ];
  const from = month(0, 1) < near[0] ? month(0, 1) : near[0];
  const to = month(1, 0) > near[1] ? month(1, 0) : near[1];

  const rows = db
    .select({
      staffId: assignment.staffId,
      shiftId: assignment.shiftId,
      status: assignment.status,
      notes: assignment.notes,
      isChargeNurse: assignment.isChargeNurse,
      assignmentSource: assignment.assignmentSource,
      date: shift.date,
      startTime: shiftDefinition.startTime,
      endTime: shiftDefinition.endTime,
      durationHours: shiftDefinition.durationHours,
      shiftType: shiftDefinition.shiftType,
      unit: shiftDefinition.unit,
    })
    .from(assignment)
    .innerJoin(shift, eq(assignment.shiftId, shift.id))
    .innerJoin(shiftDefinition, eq(shift.shiftDefinitionId, shiftDefinition.id))
    .where(and(gte(shift.date, from), lte(shift.date, to)))
    .all()
    // What a replaced schedule left is history and stands in nobody's way.
    .filter((r) => !isReplacedRecord(r));

  const leaves = db
    .select({
      staffId: staffLeave.staffId,
      startDate: staffLeave.startDate,
      endDate: staffLeave.endDate,
      status: staffLeave.status,
    })
    .from(staffLeave)
    .where(
      and(
        eq(staffLeave.status, "approved"),
        lte(staffLeave.startDate, details.date),
        gte(staffLeave.endDate, details.date),
      ),
    )
    .all();

  const units = db.select().from(unit).all();
  return {
    shift: details,
    staff: db.select().from(staff).all(),
    rows,
    leaves,
    prnDatesByStaff: loadPrnDatesByStaff(),
    unitNames: units.map((u) => u.name),
    unitConfig:
      units.find((u) => u.name === details.unit && u.isActive) ?? null,
    hospitalMaxConsecutiveDays: hospitalMaxConsecutiveDays(),
  };
}
