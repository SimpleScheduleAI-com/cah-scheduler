import { db } from "@/db";
import { staff, staffPreferences } from "@/db/schema";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { logAuditEvent } from "@/lib/audit/logger";
import { figurePreferencesOf } from "@/lib/staff/figure-fields";

type PreferencesRow = typeof staffPreferences.$inferSelect;

function logPreferences(
  staffId: string,
  before: PreferencesRow | undefined,
  after: PreferencesRow,
): void {
  const person = db.select().from(staff).where(eq(staff.id, staffId)).get();
  logAuditEvent({
    entityType: "staff",
    entityId: staffId,
    action: "updated",
    description: `Preferences updated: ${person ? `${person.firstName} ${person.lastName}` : staffId}`,
    previousState: { preferences: figurePreferencesOf(before) },
    newState: { preferences: figurePreferencesOf(after) },
  });
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ staffId: string }> },
) {
  const { staffId } = await params;
  const prefs = db
    .select()
    .from(staffPreferences)
    .where(eq(staffPreferences.staffId, staffId))
    .get();

  if (!prefs) {
    return NextResponse.json(
      { error: "Preferences not found" },
      { status: 404 },
    );
  }

  return NextResponse.json(prefs);
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ staffId: string }> },
) {
  const { staffId } = await params;
  const body = await request.json();

  const existing = db
    .select()
    .from(staffPreferences)
    .where(eq(staffPreferences.staffId, staffId))
    .get();

  if (existing) {
    const updated = db
      .update(staffPreferences)
      .set({
        preferredShift: body.preferredShift,
        maxHoursPerWeek: body.maxHoursPerWeek,
        maxConsecutiveDays: body.maxConsecutiveDays,
        preferredDaysOff: body.preferredDaysOff,
        preferredPattern: body.preferredPattern,
        avoidWeekends: body.avoidWeekends,
        notes: body.notes,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(staffPreferences.staffId, staffId))
      .returning()
      .get();

    logPreferences(staffId, existing, updated);
    return NextResponse.json(updated);
  }

  const created = db
    .insert(staffPreferences)
    .values({
      staffId,
      preferredShift: body.preferredShift,
      maxHoursPerWeek: body.maxHoursPerWeek,
      maxConsecutiveDays: body.maxConsecutiveDays,
      preferredDaysOff: body.preferredDaysOff,
      preferredPattern: body.preferredPattern,
      avoidWeekends: body.avoidWeekends,
      notes: body.notes,
    })
    .returning()
    .get();

  logPreferences(staffId, undefined, created);
  return NextResponse.json(created, { status: 201 });
}
