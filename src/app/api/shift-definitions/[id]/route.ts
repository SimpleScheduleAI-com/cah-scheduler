import { db } from "@/db";
import { shiftDefinition, unit as unitTable } from "@/db/schema";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { shiftHours, validateShiftTimes } from "@/lib/units/shift-hours";
import {
  ONE_SHIFT_PER_TYPE_NOTE,
  addableShiftTypes,
} from "@/lib/units/shift-rules";
import { schedulesUsingShift } from "@/lib/units/shift-usage";
import { matchUnitName } from "@/lib/units/names";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const definition = db
    .select()
    .from(shiftDefinition)
    .where(eq(shiftDefinition.id, id))
    .get();

  if (!definition) {
    return NextResponse.json(
      { error: "Shift definition not found" },
      { status: 404 },
    );
  }

  return NextResponse.json(definition);
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const body = await request.json();

  const stored = db
    .select()
    .from(shiftDefinition)
    .where(eq(shiftDefinition.id, id))
    .get();
  if (!stored) {
    return NextResponse.json(
      { error: "Shift definition not found" },
      { status: 404 },
    );
  }

  // A unit named in the request is stored under the unit's own name; one that
  // names no unit is a 400. Sending the unit the shift already has is not a
  // change, so a stale stored name does not block an unrelated edit.
  let resolvedUnit: string | undefined;
  if (body.unit !== undefined) {
    const typedUnit = typeof body.unit === "string" ? body.unit.trim() : "";
    if (typedUnit === stored.unit) {
      resolvedUnit = stored.unit;
    } else {
      const matched =
        typedUnit === ""
          ? null
          : matchUnitName(
              typedUnit,
              db
                .select({ name: unitTable.name })
                .from(unitTable)
                .all()
                .map((u) => u.name),
            );
      if (matched === null) {
        return NextResponse.json(
          {
            error:
              typedUnit === ""
                ? "Choose a unit for this shift."
                : `No unit named "${typedUnit}".`,
          },
          { status: 400 },
        );
      }
      resolvedUnit = matched;
    }
  }

  // When either time is sent, both are checked and the hours are recomputed
  // from the two times (the stored one fills in a time the request leaves out;
  // a null or malformed one is a 400); a typed value is ignored. A request
  // that sends no time leaves the hours alone.
  let durationHours: number | undefined;
  if (body.startTime !== undefined || body.endTime !== undefined) {
    const startTime =
      body.startTime !== undefined ? body.startTime : stored.startTime;
    const endTime = body.endTime !== undefined ? body.endTime : stored.endTime;
    const timeError = validateShiftTimes(startTime, endTime);
    if (timeError) {
      return NextResponse.json({ error: timeError }, { status: 400 });
    }
    durationHours = shiftHours(startTime, endTime);
  }

  // A shift that schedules use cannot have its times or type changed under
  // them. Sending the stored value is not a change.
  const changesTimesOrType =
    (body.startTime !== undefined && body.startTime !== stored.startTime) ||
    (body.endTime !== undefined && body.endTime !== stored.endTime) ||
    (body.shiftType !== undefined && body.shiftType !== stored.shiftType);
  if (changesTimesOrType) {
    const used = schedulesUsingShift(id);
    if (used > 0) {
      return NextResponse.json(
        {
          error: `This shift is used by ${used} schedule(s), so its times and type cannot be changed. Turn it off and add a new shift with the new times.`,
        },
        { status: 409 },
      );
    }
  }

  // Evening and on-call types are not set through this route unless the caller
  // says it knows (seed scripts, tests).
  if (
    body.shiftType !== undefined &&
    body.shiftType !== stored.shiftType &&
    body.shiftType !== "day" &&
    body.shiftType !== "night" &&
    !body.allowOtherTypes
  ) {
    return NextResponse.json(
      { error: "Choose Day or Night for this shift." },
      { status: 400 },
    );
  }

  // The schedule grid shows one day and one night shift per date: refuse to
  // turn on, or change to, a type the unit already has an active shift of.
  const finalType = body.shiftType ?? stored.shiftType;
  const finalUnit = resolvedUnit ?? stored.unit;
  const finalActive = body.isActive ?? stored.isActive;
  const changesSlot =
    finalType !== stored.shiftType ||
    finalUnit !== stored.unit ||
    (finalActive && !stored.isActive);
  if (
    changesSlot &&
    finalActive &&
    (finalType === "day" || finalType === "night")
  ) {
    const unitShifts = db
      .select()
      .from(shiftDefinition)
      .where(eq(shiftDefinition.unit, finalUnit))
      .all();
    if (!addableShiftTypes(unitShifts, id).includes(finalType)) {
      return NextResponse.json(
        { error: ONE_SHIFT_PER_TYPE_NOTE },
        { status: 409 },
      );
    }
  }

  const updated = db
    .update(shiftDefinition)
    .set({
      name: body.name,
      shiftType: body.shiftType,
      startTime: body.startTime,
      endTime: body.endTime,
      durationHours,
      unit: resolvedUnit,
      requiredStaffCount: body.requiredStaffCount,
      requiresChargeNurse: body.requiresChargeNurse,
      countsTowardStaffing: body.countsTowardStaffing,
      isActive: body.isActive,
    })
    .where(eq(shiftDefinition.id, id))
    .returning()
    .get();

  if (!updated) {
    return NextResponse.json(
      { error: "Shift definition not found" },
      { status: 404 },
    );
  }

  return NextResponse.json(updated);
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const used = schedulesUsingShift(id);
  if (used > 0) {
    return NextResponse.json(
      {
        error: `This shift is used by ${used} schedule(s) and cannot be deleted. Turn it off instead.`,
      },
      { status: 409 },
    );
  }
  db.delete(shiftDefinition).where(eq(shiftDefinition.id, id)).run();
  return NextResponse.json({ success: true });
}
