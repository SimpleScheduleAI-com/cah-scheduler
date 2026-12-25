import { db } from "@/db";
import { assignment, scenario, schedule, unit as unitTable } from "@/db/schema";
import { ne, notInArray } from "drizzle-orm";
import { NextResponse } from "next/server";
import { WORKING_STATUS_EXCLUDED } from "@/lib/staffing/working-status";
import { matchUnitName } from "@/lib/units/names";
import { loadHistorySchedules } from "@/lib/history/load-real-work";
import { notCountedLine } from "@/lib/history/record-schedules";
import { periodEndError } from "@/lib/date/period";
import {
  activeDefinitionsFor,
  createScheduleForUnit,
  nameMentionsUnit,
} from "@/lib/schedules/create-for-unit";

export async function GET() {
  const schedules = db
    .select()
    .from(schedule)
    .where(ne(schedule.status, "archived"))
    .orderBy(schedule.startDate)
    .all();
  const all = loadHistorySchedules();
  const byId = new Map(all.map((s) => [s.id, s]));
  const withOptions = new Set(
    db
      .selectDistinct({ id: scenario.scheduleId })
      .from(scenario)
      .all()
      .map((r) => r.id),
  );
  const withStaff = new Set(
    db
      .selectDistinct({ id: assignment.scheduleId })
      .from(assignment)
      .where(notInArray(assignment.status, [...WORKING_STATUS_EXCLUDED]))
      .all()
      .map((r) => r.id),
  );
  return NextResponse.json(
    schedules.map((s) => ({
      ...s,
      notCounted: notCountedLine(all, byId.get(s.id)!),
      hasOptions: withOptions.has(s.id),
      hasAssignments: withStaff.has(s.id),
    })),
  );
}

export async function POST(request: Request) {
  const body = await request.json();
  if (typeof body.name !== "string" || body.name.trim() === "") {
    return NextResponse.json(
      { error: "Give the schedule a name." },
      { status: 400 },
    );
  }
  const dateError =
    typeof body.startDate === "string" && typeof body.endDate === "string"
      ? periodEndError(body.startDate, body.endDate)
      : null;
  if (dateError) {
    return NextResponse.json({ error: dateError }, { status: 400 });
  }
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
 * (creating nothing) when a unit that would get a schedule has no active
 * shift. A unit that already
 * has a non-archived schedule with exactly these dates is skipped, since a
 * second draft would make the other units count both as commitments.
 */
function createForAllUnits(
  body: { name: string; startDate: string; endDate: string; notes?: string },
  unitNames: string[],
) {
  if (unitNames.length === 0) {
    return NextResponse.json(
      { error: "There are no units yet. Add one under Units." },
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
  const candidates: string[] = [];
  for (const unit of unitNames) {
    const existing = existingSchedules.find(
      (s) =>
        s.unit === unit &&
        s.startDate === body.startDate &&
        s.endDate === body.endDate,
    );
    if (existing) {
      skipped.push({
        unit,
        existingScheduleId: existing.id,
        existingName: existing.name,
      });
    } else {
      candidates.push(unit);
    }
  }
  if (candidates.length === 0) {
    return NextResponse.json(
      { error: "Every unit already has a schedule for these dates." },
      { status: 409 },
    );
  }

  // Only units that would get a schedule need shifts; a skipped unit is not
  // checked.
  const toCreate = candidates.map((unit) => ({
    unit,
    definitions: activeDefinitionsFor(unit),
  }));
  const without = toCreate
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

  const created = db.transaction(() =>
    toCreate.map(({ unit, definitions }) => {
      const name = nameMentionsUnit(body.name, unit)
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
