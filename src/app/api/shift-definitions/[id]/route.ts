import { db } from "@/db";
import { shiftDefinition } from "@/db/schema";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { shiftHours, validateShiftTimes } from "@/lib/units/shift-hours";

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

  // When either time changes, hours are recomputed from the two times (the
  // stored one fills in a time the request leaves out); a typed value is
  // ignored. A request that sends no time leaves the hours alone.
  let durationHours: number | undefined;
  if (body.startTime !== undefined || body.endTime !== undefined) {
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
    const startTime = body.startTime ?? stored.startTime;
    const endTime = body.endTime ?? stored.endTime;
    const timeError = validateShiftTimes(startTime, endTime);
    if (timeError) {
      return NextResponse.json({ error: timeError }, { status: 400 });
    }
    durationHours = shiftHours(startTime, endTime);
  }

  const updated = db
    .update(shiftDefinition)
    .set({
      name: body.name,
      shiftType: body.shiftType,
      startTime: body.startTime,
      endTime: body.endTime,
      durationHours,
      unit: body.unit,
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
  db.delete(shiftDefinition).where(eq(shiftDefinition.id, id)).run();
  return NextResponse.json({ success: true });
}
