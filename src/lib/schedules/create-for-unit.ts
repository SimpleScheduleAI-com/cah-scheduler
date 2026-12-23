import { formatDateRange } from "@/lib/date/display";
import { db } from "@/db";
import {
  schedule,
  shiftDefinition,
  shift,
  censusBand,
  exceptionLog,
} from "@/db/schema";
import { eq, and, ne } from "drizzle-orm";
import { buildShiftInserts } from "@/lib/schedules/build-shifts";

export interface NewScheduleRequest {
  name: string;
  startDate: string;
  endDate: string;
  notes?: string | null;
}

/**
 * True when `name` already names `unit` as a whole word, ignoring case: the
 * unit's name must be bounded by the start or end of the name or by a
 * character that is not a letter or digit ("ER" is in "ER Summer" and
 * "Winter - er", not in "Summer 2026").
 */
export function nameMentionsUnit(name: string, unit: string): boolean {
  const escaped = unit.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (escaped === "") return false;
  return new RegExp(
    `(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`,
    "iu",
  ).test(name);
}

/** The unit's active shift definitions (a schedule needs at least one). */
export function activeDefinitionsFor(unit: string) {
  return db
    .select()
    .from(shiftDefinition)
    .where(
      and(eq(shiftDefinition.unit, unit), eq(shiftDefinition.isActive, true)),
    )
    .all();
}

/**
 * Another non-archived schedule of the same unit that covers some of the
 * same dates is allowed (a manager may build alternative drafts), but the
 * manager is told, in a warning, that they are treated as alternatives.
 */
function overlapWarning(
  unit: string,
  startDate: string,
  endDate: string,
): string | undefined {
  const overlapping = db
    .select()
    .from(schedule)
    .where(and(eq(schedule.unit, unit), ne(schedule.status, "archived")))
    .orderBy(schedule.startDate)
    .all()
    .filter(
      (other) => other.startDate <= endDate && other.endDate >= startDate,
    );
  return overlapping.length > 0
    ? `Another schedule for ${unit} covers some of these dates: ${overlapping
        .map((o) => `"${o.name}" (${formatDateRange(o.startDate, o.endDate)})`)
        .join(", ")}. They are treated as alternative drafts.`
    : undefined;
}

/**
 * Creates one unit's schedule: the schedule row, one shift row per active
 * shift definition per day (seeded with the unit's green census band) and the
 * audit entry. The caller has checked that `definitions` is not empty. Used by
 * the single-unit path and the all-units path so both create identical rows.
 * Synchronous and uses the shared `db` handle, so it runs inside the caller's
 * transaction when given one.
 */
export function createScheduleForUnit(
  unit: string,
  request: NewScheduleRequest,
  definitions: ReturnType<typeof activeDefinitionsFor>,
) {
  const warning = overlapWarning(unit, request.startDate, request.endDate);

  const newSchedule = db
    .insert(schedule)
    .values({
      name: request.name,
      startDate: request.startDate,
      endDate: request.endDate,
      unit,
      status: "draft",
      notes: request.notes || null,
    })
    .returning()
    .get();

  // Auto-generate shift instances for every day in the date range
  // using the active shift definitions for this unit.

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

  return { schedule: newSchedule, warning };
}
