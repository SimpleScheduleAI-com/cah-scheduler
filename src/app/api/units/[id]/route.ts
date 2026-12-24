import { db } from "@/db";
import {
  unit,
  staff,
  schedule,
  shift,
  shiftDefinition,
  censusBand,
} from "@/db/schema";
import { eq, inArray } from "drizzle-orm";
import { NextResponse } from "next/server";
import { matchUnitName } from "@/lib/units/names";
import { logAuditEvent } from "@/lib/audit/logger";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const unitConfig = db.select().from(unit).where(eq(unit.id, id)).get();

  if (!unitConfig) {
    return NextResponse.json({ error: "Unit not found" }, { status: 404 });
  }

  return NextResponse.json(unitConfig);
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const body = await request.json();

  // A changed name may not match another unit ignoring case and spaces.
  let name: string | undefined;
  if (body.name !== undefined) {
    const typed: string = typeof body.name === "string" ? body.name.trim() : "";
    name = typed;
    if (typed === "") {
      return NextResponse.json(
        { error: "Enter a unit name." },
        { status: 400 },
      );
    }
    const others = db
      .select({ id: unit.id, name: unit.name })
      .from(unit)
      .all()
      .filter((u) => u.id !== id)
      .map((u) => u.name);
    if (matchUnitName(typed, others) !== null) {
      return NextResponse.json(
        { error: `A unit named "${typed}" already exists.` },
        { status: 409 },
      );
    }
  }

  const before = db.select().from(unit).where(eq(unit.id, id)).get();
  const updated = db
    .update(unit)
    .set({
      name,
      description: body.description,
      weekendRuleType: body.weekendRuleType,
      weekendShiftsRequired: body.weekendShiftsRequired,
      schedulePeriodWeeks: body.schedulePeriodWeeks,
      holidayShiftsRequired: body.holidayShiftsRequired,
      escalationSequence: body.escalationSequence,
      acuityYellowExtraStaff: body.acuityYellowExtraStaff,
      acuityRedExtraStaff: body.acuityRedExtraStaff,
      lowCensusOrder: body.lowCensusOrder,
      otApprovalThreshold: body.otApprovalThreshold,
      maxOnCallPerWeek: body.maxOnCallPerWeek,
      maxOnCallWeekendsPerMonth: body.maxOnCallWeekendsPerMonth,
      maxConsecutiveWeekends: body.maxConsecutiveWeekends,
      minStaffDay: body.minStaffDay,
      minStaffNight: body.minStaffNight,
      updatedAt: new Date().toISOString(),
    })
    .where(eq(unit.id, id))
    .returning()
    .get();

  if (!updated) {
    return NextResponse.json({ error: "Unit not found" }, { status: 404 });
  }

  // The weekend settings are in it: the options' figures are counted with them.
  logAuditEvent({
    entityType: "unit",
    entityId: id,
    action: "updated",
    description: `Unit settings updated: ${updated.name}`,
    previousState: before,
    newState: updated,
  });

  return NextResponse.json(updated);
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const existing = db.select().from(unit).where(eq(unit.id, id)).get();
  if (!existing) {
    return NextResponse.json({ success: true });
  }

  // A unit still in use is not deleted: its staff and schedules would be left
  // pointing at a name that no longer exists.
  const staffCount = db
    .select({ homeUnit: staff.homeUnit })
    .from(staff)
    .all()
    .filter(
      (s) => s.homeUnit && matchUnitName(s.homeUnit, [existing.name]),
    ).length;
  const unitSchedules = db
    .select({ id: schedule.id, status: schedule.status, unit: schedule.unit })
    .from(schedule)
    .all()
    .filter((s) => matchUnitName(s.unit, [existing.name]) !== null);
  const liveSchedules = unitSchedules.filter(
    (s) => s.status !== "archived",
  ).length;
  if (staffCount > 0 || liveSchedules > 0) {
    return NextResponse.json(
      {
        error: `This unit still has ${staffCount} staff and ${liveSchedules} schedule(s). Move or remove them first.`,
      },
      { status: 409 },
    );
  }

  const definitionIds = db
    .select({ id: shiftDefinition.id })
    .from(shiftDefinition)
    .where(eq(shiftDefinition.unit, existing.name))
    .all()
    .map((d) => d.id);
  const bandIds = db
    .select({ id: censusBand.id })
    .from(censusBand)
    .where(eq(censusBand.unit, existing.name))
    .all()
    .map((b) => b.id);

  // Archived schedules keep their shift rows, which point at the unit's shift
  // definitions and census bands, so those cannot be deleted from under them.
  const archivedUsing = new Set<string>();
  for (const row of [
    ...(definitionIds.length > 0
      ? db
          .select({ scheduleId: shift.scheduleId })
          .from(shift)
          .where(inArray(shift.shiftDefinitionId, definitionIds))
          .all()
      : []),
    ...(bandIds.length > 0
      ? db
          .select({ scheduleId: shift.scheduleId })
          .from(shift)
          .where(inArray(shift.censusBandId, bandIds))
          .all()
      : []),
  ]) {
    archivedUsing.add(row.scheduleId);
  }
  if (archivedUsing.size > 0) {
    return NextResponse.json(
      {
        error: `This unit has ${archivedUsing.size} archived schedule(s) that still use its shifts, so it cannot be deleted.`,
      },
      { status: 409 },
    );
  }

  db.transaction(() => {
    db.delete(shiftDefinition)
      .where(eq(shiftDefinition.unit, existing.name))
      .run();
    db.delete(censusBand).where(eq(censusBand.unit, existing.name)).run();
    db.delete(unit).where(eq(unit.id, id)).run();
  });
  return NextResponse.json({ success: true });
}
