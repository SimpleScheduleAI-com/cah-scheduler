import { db } from "@/db";
import {
  staff,
  staffPreferences,
  exceptionLog,
  unit as unitTable,
} from "@/db/schema";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { roleLabel } from "@/lib/staffing/labels";
import { resolveStaffUnits } from "@/lib/units/names";
import {
  LEVEL_MISSING,
  competencyLevelOf,
} from "@/lib/staffing/competency-level";
import { parseHourlyRate } from "@/lib/cost/rate";
import {
  isUnschedulable,
  UNSCHEDULABLE_MESSAGE,
} from "@/lib/staffing/unit-qualification";

export async function GET() {
  const allStaff = db
    .select()
    .from(staff)
    .orderBy(staff.lastName, staff.firstName)
    .all();

  return NextResponse.json(allStaff);
}

export async function POST(request: Request) {
  const body = await request.json();

  // The hourly rate is optional: blank stores null, a bad value is refused.
  const rate = parseHourlyRate(body.hourlyRate);
  if (!rate.ok) {
    return NextResponse.json({ error: rate.error }, { status: 400 });
  }

  // Units are matched by name; the stored value is the unit's own name.
  const unitNames = db
    .select({ name: unitTable.name })
    .from(unitTable)
    .all()
    .map((u) => u.name);
  const units = resolveStaffUnits(
    {
      homeUnit: body.homeUnit ?? null,
      crossTrainedUnits: body.crossTrainedUnits ?? [],
    },
    unitNames,
  );
  if ("error" in units) {
    return NextResponse.json({ error: units.error }, { status: 400 });
  }

  // Since Unit Qualification, a non-agency nurse with no home unit and no
  // cross-trained unit can work no shift at all: never created silently.
  if (
    isUnschedulable(
      {
        employmentType: body.employmentType,
        homeUnit: units.homeUnit ?? null,
        crossTrainedUnits: units.crossTrainedUnits ?? [],
      },
      unitNames,
    )
  ) {
    return NextResponse.json({ error: UNSCHEDULABLE_MESSAGE }, { status: 400 });
  }

  // No default: a level nobody chose would decide which shifts she can work.
  const icuCompetencyLevel = competencyLevelOf(body.icuCompetencyLevel);
  if (icuCompetencyLevel === null) {
    return NextResponse.json({ error: LEVEL_MISSING }, { status: 400 });
  }

  const newStaff = db
    .insert(staff)
    .values({
      firstName: body.firstName,
      lastName: body.lastName,
      email: body.email || null,
      phone: body.phone || null,
      role: body.role,
      employmentType: body.employmentType,
      fte: body.fte ?? 1.0,
      hourlyRate: rate.rate,
      hireDate: body.hireDate,
      icuCompetencyLevel,
      isChargeNurseQualified: body.isChargeNurseQualified ?? false,
      certifications: body.certifications ?? [],
      reliabilityRating: body.reliabilityRating ?? 3,
      homeUnit: units.homeUnit ?? null,
      crossTrainedUnits: units.crossTrainedUnits ?? [],
      weekendExempt: body.weekendExempt ?? false,
      flexHoursYearToDate: body.flexHoursYearToDate ?? 0,
      voluntaryFlexAvailable: body.voluntaryFlexAvailable ?? false,
      notes: body.notes || null,
    })
    .returning()
    .get();

  // Create default preferences
  db.insert(staffPreferences)
    .values({
      staffId: newStaff.id,
    })
    .run();

  db.insert(exceptionLog)
    .values({
      entityType: "staff",
      entityId: newStaff.id,
      action: "created",
      description: `Staff member created: ${newStaff.firstName} ${newStaff.lastName} (${roleLabel(newStaff.role)}, ${newStaff.employmentType})`,
      newState: {
        role: newStaff.role,
        employmentType: newStaff.employmentType,
        fte: newStaff.fte,
      },
      performedBy: "nurse_manager",
    })
    .run();

  return NextResponse.json(newStaff, { status: 201 });
}
