import { db } from "@/db";
import { staffLeave, staff } from "@/db/schema";
import { eq, and, gte, lte, or } from "drizzle-orm";
import { isPracticeEntry } from "@/lib/onboarding/practice-marker";
import { NextResponse } from "next/server";
import { logAuditEvent } from "@/lib/audit/logger";
import {
  nurseWithoutStaff,
  nurseWithoutStaffResponse,
} from "@/lib/auth/nurse-scope";
import { addDays } from "@/lib/date/week";
import { hospitalToday } from "@/lib/date/hospital-time";
import { formatDayRange } from "@/lib/date/display";
import { approveLeave, staffNameFor } from "@/lib/leave/approve-leave";
import {
  LeaveRefused,
  leaveDatesProblem,
  leaveErrorResponse,
} from "@/lib/leave/leave-decision";

export async function GET(request: Request) {
  if (nurseWithoutStaff(request)) return nurseWithoutStaffResponse();
  const { searchParams } = new URL(request.url);
  const staffId = searchParams.get("staffId");
  const status = searchParams.get("status");
  const startDate = searchParams.get("startDate");
  const endDate = searchParams.get("endDate");

  // PHASE 2 scoping: a nurse only ever sees THEIR OWN leave. Force the staffId
  // filter to their identity regardless of any query param. Managers (or
  // AUTH_ENABLED off) keep the query-param behavior below.
  const role = request.headers.get("x-user-role");
  const callerStaffId = request.headers.get("x-staff-id");
  const effectiveStaffId =
    role === "nurse" && callerStaffId ? callerStaffId : staffId;

  const conditions = [];

  if (effectiveStaffId) {
    conditions.push(eq(staffLeave.staffId, effectiveStaffId));
  }
  if (status) {
    conditions.push(
      eq(staffLeave.status, status as "pending" | "approved" | "denied"),
    );
  }
  if (startDate && endDate) {
    // Find leaves that overlap with the given date range
    conditions.push(
      or(
        and(
          gte(staffLeave.startDate, startDate),
          lte(staffLeave.startDate, endDate),
        ),
        and(
          gte(staffLeave.endDate, startDate),
          lte(staffLeave.endDate, endDate),
        ),
        and(
          lte(staffLeave.startDate, startDate),
          gte(staffLeave.endDate, endDate),
        ),
      ),
    );
  }

  const query = db
    .select({
      id: staffLeave.id,
      staffId: staffLeave.staffId,
      staffFirstName: staff.firstName,
      staffLastName: staff.lastName,
      leaveType: staffLeave.leaveType,
      startDate: staffLeave.startDate,
      endDate: staffLeave.endDate,
      status: staffLeave.status,
      notes: staffLeave.notes,
      reason: staffLeave.reason,
      submittedAt: staffLeave.submittedAt,
      approvedAt: staffLeave.approvedAt,
      approvedBy: staffLeave.approvedBy,
      denialReason: staffLeave.denialReason,
      createdAt: staffLeave.createdAt,
    })
    .from(staffLeave)
    .leftJoin(staff, eq(staffLeave.staffId, staff.id))
    .orderBy(staffLeave.startDate);

  // A practice request is the manager's lesson: the nurse never sees it.
  const shown = <T extends { notes: string | null; reason: string | null }>(
    rows: T[],
  ) => (role === "nurse" ? rows.filter((r) => !isPracticeEntry(r)) : rows);

  if (conditions.length > 0) {
    const results = query.where(and(...conditions)).all();
    return NextResponse.json(shown(results));
  }

  return NextResponse.json(shown(query.all()));
}

export async function POST(request: Request) {
  if (nurseWithoutStaff(request)) return nurseWithoutStaffResponse();
  const body = await request.json();

  // Phase 1 ownership: a nurse may only file leave for themselves — force the
  // staffId to their own identity. Managers (or AUTH_ENABLED off) use the body.
  const role = request.headers.get("x-user-role");
  const callerStaffId = request.headers.get("x-staff-id");
  const staffId =
    role === "nurse" && callerStaffId ? callerStaffId : body.staffId;
  // PHASE 2 (done): nurse-facing list filtering — the GET handler above scopes a
  // nurse to their own leave rows via the x-staff-id header.

  // A nurse's own request always starts pending: approval is the manager's.
  // Managers (or AUTH_ENABLED off) may record leave with a status.
  const status = role === "nurse" ? "pending" : (body.status ?? "pending");

  // A new request waits, or is recorded as already approved. Nobody records one
  // that was denied: a denial needs a request and a reason.
  if (status !== "pending" && status !== "approved") {
    return NextResponse.json(
      { error: "New leave can only be waiting or approved." },
      { status: 400 },
    );
  }

  const datesProblem = leaveDatesProblem(body.startDate, body.endDate);
  if (datesProblem) {
    return NextResponse.json({ error: datesProblem }, { status: 400 });
  }

  // A nurse cannot ask for time off that has already passed. The one-day
  // allowance is deliberate: last night's shift may still be running after
  // midnight. Managers may still record past leave.
  if (role === "nurse" && body.startDate < addDays(hospitalToday(), -1)) {
    return NextResponse.json(
      {
        error:
          "Time off cannot be requested for a date that has already passed.",
      },
      { status: 400 },
    );
  }

  /** Checks for an overlap and inserts, inside one transaction. */
  const save = () => {
    // The same nurse may not have two live requests over the same dates. A
    // denied request does not block a new one.
    const overlapping = db
      .select()
      .from(staffLeave)
      .where(eq(staffLeave.staffId, staffId))
      .all()
      .find(
        (l) =>
          (l.status === "pending" || l.status === "approved") &&
          l.startDate <= body.endDate &&
          l.endDate >= body.startDate,
      );
    if (overlapping) {
      throw new LeaveRefused(
        `There is already a time-off request for these dates (${formatDayRange(overlapping.startDate, overlapping.endDate)}, ${overlapping.status}).`,
      );
    }

    const newLeave = db
      .insert(staffLeave)
      .values({
        staffId,
        leaveType: body.leaveType,
        startDate: body.startDate,
        endDate: body.endDate,
        status,
        notes: body.notes || null,
        reason: body.reason || null,
        ...(status === "approved"
          ? {
              approvedAt: new Date().toISOString(),
              approvedBy: body.approvedBy ?? null,
            }
          : {}),
      })
      .returning()
      .get();

    const reasonSuffix = body.reason ? `. Reason: ${body.reason}` : "";
    logAuditEvent({
      entityType: "leave",
      entityId: newLeave.id,
      action: "leave_requested",
      description: `Leave requested for ${staffNameFor(staffId)}: ${body.leaveType} from ${body.startDate} to ${body.endDate}${reasonSuffix}`,
      newState: newLeave as unknown as Record<string, unknown>,
      justification: body.notes || undefined,
      // Who sent it (1.40.2): the nurse from the phone page, else the manager.
      performedBy: role === "nurse" ? staffNameFor(staffId) : undefined,
    });
    return newLeave;
  };

  try {
    // Leave recorded as approved takes her off her shifts like any approval.
    const newLeave =
      status === "approved"
        ? await approveLeave({
            staffId,
            startDate: body.startDate,
            endDate: body.endDate,
            previousStatus: null,
            performedBy: body.approvedBy || undefined,
            save,
          })
        : db.transaction(save);
    return NextResponse.json(newLeave, { status: 201 });
  } catch (err) {
    return leaveErrorResponse(err);
  }
}
