import { db } from "@/db";
import { schedule, unit as unitTable } from "@/db/schema";
import { ne } from "drizzle-orm";
import { NextResponse } from "next/server";
import { matchUnitName } from "@/lib/units/names";
import {
  activeDefinitionsFor,
  createScheduleForUnit,
} from "@/lib/schedules/create-for-unit";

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

  if (body.allUnits === true) {
    return createForAllUnits(
      body,
      storedUnits.map((u) => u.name).sort((a, b) => a.localeCompare(b)),
    );
  }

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
  const definitions = activeDefinitionsFor(unit);
  if (definitions.length === 0) {
    return NextResponse.json(
      {
        error:
          "This unit has no shifts set up yet. Add its shifts under Units, then create the schedule.",
      },
      { status: 400 },
    );
  }

  const { schedule: newSchedule, warning } = createScheduleForUnit(
    unit,
    body,
    definitions,
  );

  return NextResponse.json(
    {
      ...newSchedule,
      shiftsCreated: definitions.length > 0,
      ...(warning ? { warning } : {}),
    },
    { status: 201 },
  );
}

/**
 * One schedule per unit with the same dates, in ONE transaction. Refuses
 * (creating nothing) when any unit has no active shift. A unit that already
 * has a non-archived schedule with exactly these dates is skipped, since a
 * second draft would make the other units count both as commitments.
 */
function createForAllUnits(
  body: { name: string; startDate: string; endDate: string; notes?: string },
  unitNames: string[],
) {
  const withDefinitions = unitNames.map((unit) => ({
    unit,
    definitions: activeDefinitionsFor(unit),
  }));
  const without = withDefinitions
    .filter((u) => u.definitions.length === 0)
    .map((u) => u.unit);
  if (without.length > 0) {
    return NextResponse.json(
      {
        error: `These units have no shifts set up yet: ${without.join(", ")}. Add their shifts under Units, then try again.`,
      },
      { status: 400 },
    );
  }

  const existingSchedules = db
    .select()
    .from(schedule)
    .where(ne(schedule.status, "archived"))
    .orderBy(schedule.startDate)
    .all();
  const skipped: {
    unit: string;
    existingScheduleId: string;
    existingName: string;
  }[] = [];
  const toCreate: typeof withDefinitions = [];
  for (const entry of withDefinitions) {
    const existing = existingSchedules.find(
      (s) =>
        s.unit === entry.unit &&
        s.startDate === body.startDate &&
        s.endDate === body.endDate,
    );
    if (existing) {
      skipped.push({
        unit: entry.unit,
        existingScheduleId: existing.id,
        existingName: existing.name,
      });
    } else {
      toCreate.push(entry);
    }
  }
  if (toCreate.length === 0) {
    return NextResponse.json(
      { error: "Every unit already has a schedule for these dates." },
      { status: 409 },
    );
  }

  const created = db.transaction(() =>
    toCreate.map(({ unit, definitions }) => {
      const name = String(body.name ?? "")
        .toLowerCase()
        .includes(unit.toLowerCase())
        ? body.name
        : `${unit} ${body.name}`;
      return createScheduleForUnit(unit, { ...body, name }, definitions);
    }),
  );

  return NextResponse.json(
    {
      schedules: created.map((c) => c.schedule),
      skipped,
      warnings: created.flatMap((c) => (c.warning ? [c.warning] : [])),
    },
    { status: 201 },
  );
}
