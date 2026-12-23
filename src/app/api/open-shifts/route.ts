import { db } from "@/db";
import {
  openShift,
  openShiftInterest,
  shift,
  shiftDefinition,
  staff,
  assignment,
  exceptionLog,
} from "@/db/schema";
import { eq, and, aliasedTable, inArray } from "drizzle-orm";
import { NextResponse } from "next/server";
import { isWorkingStatus } from "@/lib/staffing/load";
import { findCandidatesForShift } from "@/lib/coverage/find-candidates";

export async function GET() {
  const originalAssignment = aliasedTable(assignment, "original_assignment");

  const coverageRequests = db
    .select({
      id: openShift.id,
      shiftId: openShift.shiftId,
      originalStaffId: openShift.originalStaffId,
      originalAssignmentId: openShift.originalAssignmentId,
      reason: openShift.reason,
      reasonDetail: openShift.reasonDetail,
      status: openShift.status,
      priority: openShift.priority,
      recommendations: openShift.recommendations,
      escalationStepsChecked: openShift.escalationStepsChecked,
      selectedStaffId: openShift.selectedStaffId,
      selectedSource: openShift.selectedSource,
      createdAt: openShift.createdAt,
      approvedAt: openShift.approvedAt,
      approvedBy: openShift.approvedBy,
      filledAt: openShift.filledAt,
      filledByStaffId: openShift.filledByStaffId,
      notes: openShift.notes,
      // Shift details
      shiftDate: shift.date,
      shiftType: shiftDefinition.shiftType,
      shiftName: shiftDefinition.name,
      startTime: shiftDefinition.startTime,
      endTime: shiftDefinition.endTime,
      durationHours: shiftDefinition.durationHours,
      unit: shiftDefinition.unit,
      requiredStaffCount: shift.requiredStaffCount,
      // Original staff name
      originalStaffFirstName: staff.firstName,
      originalStaffLastName: staff.lastName,
      // Whether original nurse held the charge role
      originalWasChargeNurse: originalAssignment.isChargeNurse,
    })
    .from(openShift)
    .innerJoin(shift, eq(openShift.shiftId, shift.id))
    .innerJoin(shiftDefinition, eq(shift.shiftDefinitionId, shiftDefinition.id))
    .innerJoin(staff, eq(openShift.originalStaffId, staff.id))
    .leftJoin(
      originalAssignment,
      eq(openShift.originalAssignmentId, originalAssignment.id),
    )
    .orderBy(shift.date)
    .all();

  // Refresh recommendations live for pending/approved records so hoursThisWeek and
  // isOvertime always reflect current week totals, not the stale snapshot from when
  // the open shift was originally created.
  const ACTIVE_STATUSES = new Set(["pending_approval", "approved"]);
  const enriched = await Promise.all(
    coverageRequests.map(async (r) => {
      if (!ACTIVE_STATUSES.has(r.status)) return r;
      try {
        const { candidates, escalationStepsChecked } =
          await findCandidatesForShift(
            r.shiftId,
            r.originalStaffId ?? undefined,
          );
        return { ...r, recommendations: candidates, escalationStepsChecked };
      } catch {
        // If refresh fails, fall back to stored snapshot
        return r;
      }
    }),
  );

  // Raised hands: nurses who expressed interest from their portal. Interest is
  // a SIGNAL for the manager, never an assignment — the fill flow stays the
  // only path onto the schedule.
  const interestStaff = aliasedTable(staff, "interest_staff");
  const allInterests =
    enriched.length > 0
      ? db
          .select({
            openShiftId: openShiftInterest.openShiftId,
            staffId: openShiftInterest.staffId,
            note: openShiftInterest.note,
            createdAt: openShiftInterest.createdAt,
            firstName: interestStaff.firstName,
            lastName: interestStaff.lastName,
          })
          .from(openShiftInterest)
          .innerJoin(
            interestStaff,
            eq(openShiftInterest.staffId, interestStaff.id),
          )
          .where(
            inArray(
              openShiftInterest.openShiftId,
              enriched.map((r) => r.id),
            ),
          )
          .all()
      : [];

  const withInterests = enriched.map((r) => ({
    ...r,
    interests: allInterests
      .filter((i) => i.openShiftId === r.id)
      .map((i) => ({
        staffId: i.staffId,
        staffName: `${i.firstName} ${i.lastName}`,
        note: i.note,
        createdAt: i.createdAt,
      })),
  }));

  return NextResponse.json(withInterests);
}

export async function POST(request: Request) {
  const body = await request.json();

  // Leave approval and open swaps write their open shifts themselves, after
  // releasing the nurse. A request here must describe a place that is really
  // empty and not already posted; otherwise the nurse would stay on the shift
  // beside her replacement, or the place would be filled twice.
  const result = db.transaction(() => {
    const held = db
      .select({ status: assignment.status })
      .from(assignment)
      .where(
        and(
          eq(assignment.shiftId, body.shiftId ?? ""),
          eq(assignment.staffId, body.originalStaffId ?? ""),
        ),
      )
      .get();
    if (held && isWorkingStatus(held.status))
      return {
        refused:
          "This nurse is still working the shift. Log a callout or approve leave first.",
      };
    const posted = db
      .select({ id: openShift.id })
      .from(openShift)
      .where(
        and(
          eq(openShift.shiftId, body.shiftId ?? ""),
          eq(openShift.originalStaffId, body.originalStaffId ?? ""),
          inArray(openShift.status, [
            "pending_approval",
            "approved",
            "no_candidates",
          ]),
        ),
      )
      .get();
    if (posted) return { refused: "This place is already an open shift." };
    return { created: createOpenShift(body) };
  });
  if (result.refused !== undefined)
    return NextResponse.json({ error: result.refused }, { status: 409 });
  return NextResponse.json(result.created, { status: 201 });
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function createOpenShift(body: any) {
  const newOpenShift = db
    .insert(openShift)
    .values({
      shiftId: body.shiftId,
      originalStaffId: body.originalStaffId,
      originalAssignmentId: body.originalAssignmentId || null,
      reason: body.reason,
      reasonDetail: body.reasonDetail || null,
      status: "pending_approval",
      priority: body.priority || "normal",
      notes: body.notes || null,
    })
    .returning()
    .get();

  const parts: string[] = [`Open shift created`];
  if (body.priority && body.priority !== "normal")
    parts.push(`priority: ${body.priority}`);
  if (body.reason) parts.push(`reason: ${body.reason}`);
  if (body.reasonDetail) parts.push(body.reasonDetail);
  const openShiftDesc = parts.join(" — ");

  db.insert(exceptionLog)
    .values({
      entityType: "open_shift",
      entityId: newOpenShift.id,
      action: "open_shift_created",
      description: openShiftDesc,
      newState: newOpenShift as unknown as Record<string, unknown>,
      performedBy: body.performedBy || "nurse_manager",
    })
    .run();

  return newOpenShift;
}
