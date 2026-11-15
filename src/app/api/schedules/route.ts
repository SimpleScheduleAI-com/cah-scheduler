import { db } from "@/db";
import {
  schedule,
  shiftDefinition,
  shift,
  censusBand,
  exceptionLog,
  unit as unitTable,
} from "@/db/schema";
import { eq, and, ne } from "drizzle-orm";
import { NextResponse } from "next/server";
import { buildShiftInserts } from "@/lib/schedules/build-shifts";
import { matchUnitName } from "@/lib/units/names";

export async function GET() {
  const schedules = db
    .select()
    .from(schedule)
    .where(ne(schedule.status, "archived"))
    .orderBy(schedule.startDate)
    .all();
  return NextResponse.json(schedules);
}

export async function POST(request: Request) {
  const body = await request.json();
  const storedUnits = db.select().from(unitTable).all();
  const typedUnit = typeof body.unit === "string" ? body.unit.trim() : "";
  let unit: string;
  if (typedUnit !== "") {
    const matched = matchUnitName(
      typedUnit,
      storedUnits.map((u) => u.name),
    );
    if (matched === null) {
      return NextResponse.json(
        { error: `No unit named "${typedUnit}".` },
        { status: 400 },
      );
    }
    unit = matched;
  } else if (storedUnits.length === 1) {
    unit = storedUnits[0].name;
  } else {
    return NextResponse.json(
      { error: "Choose a unit for this schedule." },
      { status: 400 },
    );
  }

  // A schedule built from no shifts would come out empty with no message, so
  // refuse before anything is created.
  const definitions = db
    .select()
    .from(shiftDefinition)
    .where(
      and(eq(shiftDefinition.unit, unit), eq(shiftDefinition.isActive, true)),
    )
    .all();
  if (definitions.length === 0) {
    return NextResponse.json(
      {
        error:
          "This unit has no shifts set up yet. Add its shifts under Units, then create the schedule.",
      },
      { status: 400 },
    );
  }

  // Another non-archived schedule of the same unit that covers some of the
  // same dates is allowed (a manager may build alternative drafts), but the
  // manager is told, in a `warning`, that they are treated as alternatives.
  const overlapping = db
    .select()
    .from(schedule)
    .where(and(eq(schedule.unit, unit), ne(schedule.status, "archived")))
    .orderBy(schedule.startDate)
    .all()
    .filter(
      (other) =>
        other.startDate <= body.endDate && other.endDate >= body.startDate,
    );
  const warning =
    overlapping.length > 0
      ? `Another schedule for ${unit} covers some of these dates: ${overlapping
          .map((o) => `"${o.name}" (${o.startDate} to ${o.endDate})`)
          .join(", ")}. They are treated as alternative drafts.`
      : undefined;

  const newSchedule = db
    .insert(schedule)
    .values({
      name: body.name,
      startDate: body.startDate,
      endDate: body.endDate,
      unit,
      status: "draft",
      notes: body.notes || null,
    })
    .returning()
    .get();

  // Auto-generate shift instances for every day in the date range
  // using the active shift definitions found above for this unit.

  // Seed each new shift with Green tier so the census system works immediately.
  // The manager can change tiers per-shift on the Daily Census page.
  const greenBand = db
    .select()
    .from(censusBand)
    .where(
      and(
        eq(censusBand.unit, unit),
        eq(censusBand.color, "green"),
        eq(censusBand.isActive, true),
      ),
    )
    .get();

  const inserts = buildShiftInserts(
    newSchedule.id,
    newSchedule.startDate,
    newSchedule.endDate,
    definitions,
    "green",
    greenBand?.id ?? null,
  );
  for (const values of inserts) {
    db.insert(shift).values(values).run();
  }

  db.insert(exceptionLog)
    .values({
      entityType: "schedule",
      entityId: newSchedule.id,
      action: "created",
      description: `Schedule created: ${newSchedule.name} (${newSchedule.startDate} to ${newSchedule.endDate})`,
      newState: {
        name: newSchedule.name,
        startDate: newSchedule.startDate,
        endDate: newSchedule.endDate,
        unit: newSchedule.unit,
      },
      performedBy: "nurse_manager",
    })
    .run();

  return NextResponse.json(
    {
      ...newSchedule,
      shiftsCreated: definitions.length > 0,
      ...(warning ? { warning } : {}),
    },
    { status: 201 },
  );
}
