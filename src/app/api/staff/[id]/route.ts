import { db } from "@/db";
import {
  staff,
  staffPreferences,
  exceptionLog,
  unit as unitTable,
} from "@/db/schema";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { deleteRefusal, staffRecords } from "@/lib/staff/staff-records";
import { roleLabel } from "@/lib/staffing/labels";
import { resolveStaffUnits } from "@/lib/units/names";
import { parseHourlyRate } from "@/lib/cost/rate";
import { figureFieldsOf } from "@/lib/staff/figure-fields";
import {
  isUnschedulable,
  UNSCHEDULABLE_MESSAGE,
} from "@/lib/staffing/unit-qualification";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const member = db.select().from(staff).where(eq(staff.id, id)).get();

  if (!member) {
    return NextResponse.json({ error: "Staff not found" }, { status: 404 });
  }

  const prefs = db
    .select()
    .from(staffPreferences)
    .where(eq(staffPreferences.staffId, id))
    .get();

  return NextResponse.json({ ...member, preferences: prefs || null });
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const body = await request.json();

  // The hourly rate is left alone when the request does not send it; blank or
  // null clears it; a bad value is refused.
  const rate =
    body.hourlyRate === undefined
      ? ({ ok: true, rate: undefined } as const)
      : parseHourlyRate(body.hourlyRate);
  if (!rate.ok) {
    return NextResponse.json({ error: rate.error }, { status: 400 });
  }

  // Units are matched by name; the stored value is the unit's own name. A
  // field the request leaves out is left alone, and a value the nurse already
  // has stored is accepted as it is, so a stale unit does not block an edit of
  // something else.
  const current = db.select().from(staff).where(eq(staff.id, id)).get();
  const unitNames = db
    .select({ name: unitTable.name })
    .from(unitTable)
    .all()
    .map((u) => u.name);
  const units = resolveStaffUnits(
    { homeUnit: body.homeUnit, crossTrainedUnits: body.crossTrainedUnits },
    unitNames,
    {
      homeUnit: current?.homeUnit,
      crossTrainedUnits: current?.crossTrainedUnits ?? [],
    },
  );
  if ("error" in units) {
    return NextResponse.json({ error: units.error }, { status: 400 });
  }

  // The nurse as she would be after this edit. One who would have no home unit
  // and no cross-trained unit (and is not agency) can work no shift, so the
  // edit is refused, even an unrelated one on a nurse already in that state:
  // the state itself is the problem. The exception is an edit that leaves her
  // inactive: deactivating such a nurse is how a manager resolves it. Units
  // that name no current unit do not count (stored unit names are passed).
  const endsActive = body.isActive ?? current?.isActive ?? true;
  if (
    current &&
    endsActive &&
    isUnschedulable(
      {
        employmentType: body.employmentType ?? current.employmentType,
        homeUnit:
          units.homeUnit !== undefined ? units.homeUnit : current.homeUnit,
        crossTrainedUnits:
          units.crossTrainedUnits !== undefined
            ? units.crossTrainedUnits
            : (current.crossTrainedUnits ?? []),
      },
      unitNames,
    )
  ) {
    return NextResponse.json({ error: UNSCHEDULABLE_MESSAGE }, { status: 400 });
  }

  const updated = db
    .update(staff)
    .set({
      firstName: body.firstName,
      lastName: body.lastName,
      email: body.email,
      phone: body.phone,
      role: body.role,
      employmentType: body.employmentType,
      fte: body.fte,
      hourlyRate: rate.rate,
      hireDate: body.hireDate,
      icuCompetencyLevel: body.icuCompetencyLevel,
      isChargeNurseQualified: body.isChargeNurseQualified,
      certifications: body.certifications,
      reliabilityRating: body.reliabilityRating,
      homeUnit: units.homeUnit,
      crossTrainedUnits: units.crossTrainedUnits,
      weekendExempt: body.weekendExempt,
      flexHoursYearToDate: body.flexHoursYearToDate,
      voluntaryFlexAvailable: body.voluntaryFlexAvailable,
      isActive: body.isActive,
      notes: body.notes,
      updatedAt: new Date().toISOString(),
    })
    .where(eq(staff.id, id))
    .returning()
    .get();

  if (!updated) {
    return NextResponse.json({ error: "Staff not found" }, { status: 404 });
  }

  db.insert(exceptionLog)
    .values({
      entityType: "staff",
      entityId: id,
      action: "updated",
      description: `Staff record updated: ${updated.firstName} ${updated.lastName}`,
      // Audit entries are shown on a page other roles may read: record that
      // the rate changed, never its value.
      previousState: current ? figureFieldsOf(current) : undefined,
      newState: {
        ...figureFieldsOf(updated),
        hourlyRateChanged:
          rate.rate !== undefined &&
          (current?.hourlyRate ?? null) !== (updated.hourlyRate ?? null),
      },
      performedBy: "nurse_manager",
    })
    .run();

  return NextResponse.json(updated);
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  const existing = db.select().from(staff).where(eq(staff.id, id)).get();
  if (existing) {
    const records = staffRecords(id);
    if (records.length > 0) {
      return NextResponse.json(
        {
          error: deleteRefusal(
            `${existing.firstName} ${existing.lastName}`,
            records,
          ),
        },
        { status: 409 },
      );
    }
    db.insert(exceptionLog)
      .values({
        entityType: "staff",
        entityId: id,
        action: "deleted",
        description: `Staff member removed: ${existing.firstName} ${existing.lastName} (${roleLabel(existing.role)})`,
        previousState: figureFieldsOf(existing),
        performedBy: "nurse_manager",
      })
      .run();
  }

  db.delete(staff).where(eq(staff.id, id)).run();
  return NextResponse.json({ success: true });
}
