/**
 * Saving and deleting the dates a per-diem (PRN) nurse offers: the one path for
 * the nurse's page, the manager's dialog and the by-id route. Everything is
 * checked and written in one transaction, so a refused request changes nothing.
 */
import { eq, inArray } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import {
  assignment,
  prnAvailability,
  schedule,
  shift,
  staff,
} from "@/db/schema";
import { logAuditEvent } from "@/lib/audit/logger";
import {
  availableDatesProblem,
  serializeAvailableDates,
} from "@/lib/prn-availability";
import { formatDateAs } from "@/lib/date/display";
import { ensurePrnTemplateSchedule } from "./prn-template";
import { isWorkingStatus } from "./working-status";

type Row = typeof prnAvailability.$inferSelect;
type Person = typeof staff.$inferSelect;

/** A request that is answered with a message; nothing was saved. */
class AvailabilityRefused extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly scheduledDates?: string[],
  ) {
    super(message);
  }
}

/** The answer for a refusal; anything else is thrown on. */
export function availabilityErrorResponse(err: unknown) {
  if (!(err instanceof AvailabilityRefused)) throw err;
  return NextResponse.json(
    {
      error: err.message,
      ...(err.scheduledDates ? { scheduledDates: err.scheduledDates } : {}),
    },
    { status: err.status },
  );
}

/** The signed-in nurse's staff id; null for a manager or with sign-in off. */
export function nurseCaller(request: Request): string | null {
  return request.headers.get("x-user-role") === "nurse"
    ? request.headers.get("x-staff-id")
    : null;
}

/** The row with this id, if this caller may see and change it. */
export function availabilityRowFor(id: string, callerStaffId: string | null) {
  const row = db
    .select()
    .from(prnAvailability)
    .where(eq(prnAvailability.id, id))
    .get();
  if (!row) throw new AvailabilityRefused("Availability not found.", 404);
  if (callerStaffId && row.staffId !== callerStaffId) {
    throw new AvailabilityRefused(
      "You can only see and change your own availability.",
      403,
    );
  }
  return row;
}

const offeredDates = (rows: Row[]) =>
  new Set(rows.flatMap((r) => r.availableDates ?? []));

const fullName = (p: Person) => `${p.firstName} ${p.lastName}`;

/** Dates with a shift she works, in any schedule that is not archived. */
function scheduledDates(staffId: string): Set<string> {
  return new Set(
    db
      .select({
        date: shift.date,
        status: assignment.status,
        scheduleStatus: schedule.status,
      })
      .from(assignment)
      .innerJoin(shift, eq(assignment.shiftId, shift.id))
      .innerJoin(schedule, eq(assignment.scheduleId, schedule.id))
      .where(eq(assignment.staffId, staffId))
      .all()
      .filter(
        (a) => isWorkingStatus(a.status) && a.scheduleStatus !== "archived",
      )
      .map((a) => a.date),
  );
}

/** Refuses when a date that would no longer be offered has a shift of hers. */
function refuseIfScheduled(
  person: Person,
  before: Set<string>,
  after: Set<string>,
  callerStaffId: string | null,
) {
  const working = scheduledDates(person.id);
  const blocked = [...before]
    .filter((d) => !after.has(d) && working.has(d))
    .sort();
  if (blocked.length === 0) return;

  const days = blocked.map((d) => formatDateAs(d, "EEE MMM d"));
  const list =
    days.length === 1
      ? days[0]
      : `${days.slice(0, -1).join(", ")} and ${days[days.length - 1]}`;
  const shifts = days.length === 1 ? "that shift" : "those shifts";
  throw new AvailabilityRefused(
    callerStaffId
      ? `You are scheduled to work on ${list}. Ask your manager to take you off ${shifts} first.`
      : `${fullName(person)} is scheduled to work on ${list}. Take ${person.firstName} off ${shifts} first.`,
    409,
    blocked,
  );
}

const performer = (person: Person, callerStaffId: string | null) =>
  callerStaffId ? fullName(person) : "nurse_manager";

/**
 * Replaces the dates a nurse offers with `body.availableDates`. She ends with
 * one row, tied to the template record: the readers merge all her rows, so an
 * older row (databases seeded before had them on a real schedule) would bring
 * back a date she removed.
 */
export function saveAvailability(params: {
  staffId: unknown;
  body: { availableDates?: unknown; notes?: unknown } | null;
  callerStaffId: string | null;
  /** The row a by-id request named; it is the one kept. */
  rowId?: string;
}): { row: Row; created: boolean } {
  const { staffId, body, callerStaffId, rowId } = params;
  if (typeof staffId !== "string" || staffId === "") {
    throw new AvailabilityRefused("Choose a staff member.", 400);
  }
  const problem = availableDatesProblem(body?.availableDates);
  if (problem) throw new AvailabilityRefused(problem, 400);
  const availableDates = serializeAvailableDates(
    body?.availableDates as string[],
  );
  // The note is the manager's: a nurse's save keeps it, and so does a request
  // that does not mention it. An empty one from a manager clears it.
  const keepNotes = callerStaffId !== null || body?.notes === undefined;
  const sentNotes =
    typeof body?.notes === "string" && body.notes.trim()
      ? body.notes.trim()
      : null;

  return db.transaction(() => {
    const person = db.select().from(staff).where(eq(staff.id, staffId)).get();
    if (!person) throw new AvailabilityRefused("Staff member not found.", 404);
    if (person.employmentType !== "per_diem") {
      throw new AvailabilityRefused(
        `${fullName(person)} is not per diem (PRN). Only per diem staff submit the days they can work.`,
        400,
      );
    }
    if (!person.isActive) {
      throw new AvailabilityRefused(
        `${fullName(person)} is not an active staff member.`,
        400,
      );
    }

    const rows = db
      .select()
      .from(prnAvailability)
      .where(eq(prnAvailability.staffId, staffId))
      .all();
    const before = offeredDates(rows);
    refuseIfScheduled(person, before, new Set(availableDates), callerStaffId);

    const scheduleId = ensurePrnTemplateSchedule(db);
    const kept =
      rows.find((r) => r.id === rowId) ??
      rows.find((r) => r.scheduleId === scheduleId) ??
      rows[0];
    const others = rows.filter((r) => r !== kept).map((r) => r.id);
    if (others.length > 0) {
      db.delete(prnAvailability)
        .where(inArray(prnAvailability.id, others))
        .run();
    }
    const storedNotes =
      kept?.notes ?? rows.find((r) => r.notes !== null)?.notes ?? null;
    const notes = keepNotes ? storedNotes : sentNotes;
    const values = { scheduleId, availableDates, notes };
    const row = kept
      ? db
          .update(prnAvailability)
          .set({ ...values, submittedAt: new Date().toISOString() })
          .where(eq(prnAvailability.id, kept.id))
          .returning()
          .get()
      : db
          .insert(prnAvailability)
          .values({ staffId, ...values })
          .returning()
          .get();

    const count = (n: number) => `${n} date${n === 1 ? "" : "s"}`;
    logAuditEvent({
      entityType: "prn_availability",
      entityId: row.id,
      action: kept ? "updated" : "created",
      description: kept
        ? `PRN availability changed for ${fullName(person)}: ${count(availableDates.length)} (was ${before.size})`
        : `PRN availability recorded for ${fullName(person)}: ${count(availableDates.length)}`,
      previousState: kept
        ? { availableDates: [...before].sort(), notes: storedNotes }
        : undefined,
      newState: row as unknown as Record<string, unknown>,
      performedBy: performer(person, callerStaffId),
    });
    return { row, created: !kept };
  });
}

/** Deletes one row, unless that takes away a date she is scheduled to work. */
export function deleteAvailability(id: string, callerStaffId: string | null) {
  db.transaction(() => {
    const row = availabilityRowFor(id, callerStaffId);
    // The row cannot outlive the person (cascade), so she is always found.
    const person = db
      .select()
      .from(staff)
      .where(eq(staff.id, row.staffId))
      .get()!;
    const others = db
      .select()
      .from(prnAvailability)
      .where(eq(prnAvailability.staffId, row.staffId))
      .all()
      .filter((r) => r.id !== id);
    refuseIfScheduled(
      person,
      offeredDates([row]),
      offeredDates(others),
      callerStaffId,
    );

    db.delete(prnAvailability).where(eq(prnAvailability.id, id)).run();
    logAuditEvent({
      entityType: "prn_availability",
      entityId: id,
      action: "deleted",
      description: `PRN availability deleted for ${fullName(person)} (${row.availableDates?.length ?? 0} dates)`,
      previousState: row as unknown as Record<string, unknown>,
      performedBy: performer(person, callerStaffId),
    });
  });
}
