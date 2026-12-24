import { db } from "@/db";
import { assignment, shift, shiftDefinition, schedule } from "@/db/schema";
import { eq, and, gte } from "drizzle-orm";
import { NextResponse } from "next/server";
import { swapShiftRule } from "@/lib/swap/swap-shift";
import { hospitalToday } from "@/lib/date/hospital-time";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const staffId = searchParams.get("staffId");

  if (!staffId) {
    return NextResponse.json({ error: "staffId is required" }, { status: 400 });
  }

  const today = hospitalToday();

  // For the manager's swap window: only shifts a swap request accepts.
  const stopFor = swapShiftRule();
  const rows = db
    .select({
      id: assignment.id,
      staffId: assignment.staffId,
      shiftId: assignment.shiftId,
      scheduleId: assignment.scheduleId,
      isChargeNurse: assignment.isChargeNurse,
      status: assignment.status,
      date: shift.date,
      shiftName: shiftDefinition.name,
      shiftType: shiftDefinition.shiftType,
      startTime: shiftDefinition.startTime,
      endTime: shiftDefinition.endTime,
      durationHours: shiftDefinition.durationHours,
      scheduleName: schedule.name,
      scheduleStatus: schedule.status,
    })
    .from(assignment)
    .innerJoin(shift, eq(assignment.shiftId, shift.id))
    .innerJoin(shiftDefinition, eq(shift.shiftDefinitionId, shiftDefinition.id))
    .innerJoin(schedule, eq(assignment.scheduleId, schedule.id))
    .where(and(eq(assignment.staffId, staffId), gte(shift.date, today)))
    .orderBy(shift.date, shiftDefinition.startTime)
    .all()
    .filter((a) => stopFor(a, staffId) === null);

  return NextResponse.json(rows);
}
