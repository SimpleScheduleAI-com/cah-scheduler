import { db } from "@/db";
import {
  staff,
  assignment,
  shift,
  shiftDefinition,
  staffLeave,
  schedule,
} from "@/db/schema";
import { eq, and, gte, lte } from "drizzle-orm";
import { NextResponse } from "next/server";
import { addDays, parseUTC } from "@/lib/date/week";
import { loadRealWork } from "@/lib/history/load-real-work";
import { isReplacedRecord } from "@/lib/schedules/replaced-record";
import { swapShiftRule } from "@/lib/swap/swap-shift";
import { cancelCauses, type CancelCause } from "@/lib/schedules/hand-change";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: staffId } = await params;

  // Phase 1 ownership: a nurse may only read their OWN schedule. Identity comes
  // from the middleware headers; when absent (AUTH_ENABLED off) behavior is
  // unchanged from before.
  const role = request.headers.get("x-user-role");
  const callerStaffId = request.headers.get("x-staff-id");
  if (role === "nurse" && staffId !== callerStaffId) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { searchParams } = new URL(request.url);
  const startDate = searchParams.get("startDate");
  const endDate = searchParams.get("endDate");

  if (!startDate || !endDate) {
    return NextResponse.json(
      { error: "startDate and endDate query parameters are required" },
      { status: 400 },
    );
  }

  const isDate = (v: string) =>
    /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(parseUTC(v).getTime());
  if (!isDate(startDate) || !isDate(endDate)) {
    return NextResponse.json(
      { error: "startDate and endDate must be YYYY-MM-DD dates" },
      { status: 400 },
    );
  }

  // Verify staff exists
  const staffRecord = db
    .select()
    .from(staff)
    .where(eq(staff.id, staffId))
    .get();
  if (!staffRecord) {
    return NextResponse.json({ error: "Staff not found" }, { status: 404 });
  }

  // Only real work is hers (1.34.1): not a shift in an archived draft, or in a
  // draft a newer draft or a posted schedule replaced.
  const real = loadRealWork();

  // PHASE 2: a nurse only sees assignments belonging to PUBLISHED schedules —
  // draft/archived schedules are manager-only. Managers (or AUTH_ENABLED off)
  // keep the current behavior (all statuses).
  const assignmentConditions = [
    eq(assignment.staffId, staffId),
    gte(shift.date, startDate),
    lte(shift.date, endDate),
  ];
  if (role === "nurse") {
    assignmentConditions.push(eq(schedule.status, "published"));
  }

  // Get all assignments for this staff in the date range
  const assignments = db
    .select({
      assignmentId: assignment.id,
      shiftId: shift.id,
      date: shift.date,
      shiftType: shiftDefinition.shiftType,
      shiftName: shiftDefinition.name,
      startTime: shiftDefinition.startTime,
      endTime: shiftDefinition.endTime,
      durationHours: shiftDefinition.durationHours,
      unit: shiftDefinition.unit,
      isChargeNurse: assignment.isChargeNurse,
      isOvertime: assignment.isOvertime,
      isFloat: assignment.isFloat,
      floatFromUnit: assignment.floatFromUnit,
      status: assignment.status,
      notes: assignment.notes,
      scheduleName: schedule.name,
      scheduleId: schedule.id,
    })
    .from(assignment)
    .innerJoin(shift, eq(assignment.shiftId, shift.id))
    .innerJoin(shiftDefinition, eq(shift.shiftDefinitionId, shiftDefinition.id))
    .innerJoin(schedule, eq(assignment.scheduleId, schedule.id))
    .where(and(...assignmentConditions))
    .all()
    // What a schedule held before it was written again was never her shift.
    .flatMap(({ notes, ...a }) =>
      isReplacedRecord({ status: a.status, notes }) || !real.counts(a)
        ? []
        : [a],
    );

  // Get all approved leaves for this staff in the date range
  const leaves = db
    .select()
    .from(staffLeave)
    .where(
      and(
        eq(staffLeave.staffId, staffId),
        eq(staffLeave.status, "approved"),
        lte(staffLeave.startDate, endDate),
        gte(staffLeave.endDate, startDate),
      ),
    )
    .all();

  // A cancelled shift says why: her leave, or her manager took her off it.
  const causes = cancelCauses(
    assignments
      .filter((a) => a.status === "cancelled")
      .map((a) => ({ id: a.assignmentId, staffId, date: a.date })),
  );

  // Build a day-by-day map
  const dayData: Record<
    string,
    {
      date: string;
      shifts: ((typeof assignments)[number] & {
        cancelled: CancelCause | null;
        canSwap: boolean;
      })[];
      leave: (typeof leaves)[0] | null;
    }
  > = {};

  // Initialize all days in range
  for (
    let dateStr = startDate;
    dateStr <= endDate;
    dateStr = addDays(dateStr, 1)
  ) {
    dayData[dateStr] = { date: dateStr, shifts: [], leave: null };
  }

  // Add assignments; `canSwap`: a swap request accepts it.
  const stopFor = swapShiftRule();
  for (const a of assignments) {
    if (dayData[a.date]) {
      dayData[a.date].shifts.push({
        ...a,
        cancelled: causes.get(a.assignmentId) ?? null,
        canSwap: stopFor({ ...a, staffId }, staffId) === null,
      });
    }
  }

  // Add leaves (check date range for multi-day leaves)
  for (const l of leaves) {
    const effectiveStart = l.startDate > startDate ? l.startDate : startDate;
    const effectiveEnd = l.endDate < endDate ? l.endDate : endDate;

    for (
      let dateStr = effectiveStart;
      dateStr <= effectiveEnd;
      dateStr = addDays(dateStr, 1)
    ) {
      if (dayData[dateStr]) {
        dayData[dateStr].leave = l;
      }
    }
  }

  return NextResponse.json({
    staffId,
    staffName: `${staffRecord.firstName} ${staffRecord.lastName}`,
    startDate,
    endDate,
    days: Object.values(dayData).sort((a, b) => a.date.localeCompare(b.date)),
  });
}
