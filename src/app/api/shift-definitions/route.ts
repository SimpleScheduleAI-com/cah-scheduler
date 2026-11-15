import { db } from "@/db";
import { shiftDefinition } from "@/db/schema";
import { NextResponse } from "next/server";
import { shiftHours, validateShiftTimes } from "@/lib/units/shift-hours";

export async function GET() {
  const definitions = db
    .select()
    .from(shiftDefinition)
    .orderBy(shiftDefinition.name)
    .all();
  return NextResponse.json(definitions);
}

export async function POST(request: Request) {
  const body = await request.json();

  // Hours always come from the two times; a typed value is ignored.
  const timeError = validateShiftTimes(body.startTime, body.endTime);
  if (timeError) {
    return NextResponse.json({ error: timeError }, { status: 400 });
  }

  const newDefinition = db
    .insert(shiftDefinition)
    .values({
      name: body.name,
      shiftType: body.shiftType,
      startTime: body.startTime,
      endTime: body.endTime,
      durationHours: shiftHours(body.startTime, body.endTime),
      unit: body.unit ?? "ICU",
      requiredStaffCount: body.requiredStaffCount ?? 2,
      requiresChargeNurse: body.requiresChargeNurse ?? false,
      countsTowardStaffing: body.countsTowardStaffing ?? true,
    })
    .returning()
    .get();

  return NextResponse.json(newDefinition, { status: 201 });
}
