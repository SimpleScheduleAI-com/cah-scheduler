import { db } from "@/db";
import { shiftDefinition } from "@/db/schema";
import { NextResponse } from "next/server";
import { shiftHours, validateShiftTimes } from "@/lib/units/shift-hours";
import {
  ONE_SHIFT_PER_TYPE_NOTE,
  addableShiftTypes,
} from "@/lib/units/shift-rules";
import { eq } from "drizzle-orm";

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

  const unit = typeof body.unit === "string" ? body.unit.trim() : "";
  if (unit === "") {
    return NextResponse.json(
      { error: "Choose a unit for this shift." },
      { status: 400 },
    );
  }

  // The schedule grid shows one day shift and one night shift per date, so
  // evening and on-call rows are not created here unless the caller (a seed
  // script or test) says it knows.
  const shiftTypes = body.allowOtherTypes
    ? ["day", "night", "evening", "on_call"]
    : ["day", "night"];
  if (!shiftTypes.includes(body.shiftType)) {
    return NextResponse.json(
      { error: "Choose Day or Night for this shift." },
      { status: 400 },
    );
  }

  // Hours always come from the two times; a typed value is ignored.
  const timeError = validateShiftTimes(body.startTime, body.endTime);
  if (timeError) {
    return NextResponse.json({ error: timeError }, { status: 400 });
  }

  // A second ACTIVE day or night shift would not show in the schedule grid.
  if (body.shiftType === "day" || body.shiftType === "night") {
    const unitShifts = db
      .select()
      .from(shiftDefinition)
      .where(eq(shiftDefinition.unit, unit))
      .all();
    if (!addableShiftTypes(unitShifts).includes(body.shiftType)) {
      return NextResponse.json(
        { error: ONE_SHIFT_PER_TYPE_NOTE },
        { status: 409 },
      );
    }
  }

  const newDefinition = db
    .insert(shiftDefinition)
    .values({
      name: body.name,
      shiftType: body.shiftType,
      startTime: body.startTime,
      endTime: body.endTime,
      durationHours: shiftHours(body.startTime, body.endTime),
      unit,
      requiredStaffCount: body.requiredStaffCount ?? 2,
      requiresChargeNurse: body.requiresChargeNurse ?? false,
      countsTowardStaffing: body.countsTowardStaffing ?? true,
    })
    .returning()
    .get();

  return NextResponse.json(newDefinition, { status: 201 });
}
