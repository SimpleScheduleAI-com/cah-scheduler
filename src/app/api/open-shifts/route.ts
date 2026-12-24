import { db } from "@/db";
import {
  callout,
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
import {
  STILL_OPEN_STATUSES,
  stillNeedsNurse,
} from "@/lib/coverage/open-shift-status";
import {
  actionablePlaces,
  placeRefusal,
} from "@/lib/coverage/actionable-place";
import { isReplacedRecord } from "@/lib/schedules/replaced-record";
import { openShiftCover } from "@/lib/schedules/place-now";
import { nurseName } from "@/lib/swap/record-agreement";
import { reopenIfCoverable } from "@/lib/coverage/reopen-open-shift";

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
      scheduleId: shift.scheduleId,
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
      originalStaffRole: staff.role,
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

  const { counts, canRecord } = actionablePlaces();

  // Refresh recommendations live for pending/approved records so hoursThisWeek and
  // isOvertime always reflect current week totals, not the stale snapshot from when
  // the open shift was originally created. One that nobody could take is looked at
  // again too, and goes back to pending when somebody now can.
  const enriched = await Promise.all(
    coverageRequests.map(async (row) => {
      const place = { ...row, date: row.shiftDate };
      const r = {
        ...row,
        /** In the counts here, on the dashboard and in the menu. */
        counted: counts(place),
        /** Not counted, but who covered it can be recorded. */
        canRecord: canRecord(place),
      };
      // Closed: what was recommended then says nothing now.
      if (!stillNeedsNurse(r.status)) {
        const cover = r.status === "filled" ? openShiftCover(r) : null;
        return {
          ...r,
          recommendations: [],
          filledByName: cover?.name ?? null,
          replacementLeft:
            r.status === "filled" && !cover && r.filledByStaffId
              ? nurseName(r.filledByStaffId)
              : null,
          everyone: null,
        };
      }
      // Its schedule was archived or replaced: nobody is looked for, and one that
      // nobody could take stays closed.
      if (!r.counted && !r.canRecord)
        return { ...r, recommendations: [], everyone: [] };
      try {
        const found = await findCandidatesForShift(
          r.shiftId,
          r.originalStaffId ?? undefined,
          Infinity,
        );
        return {
          ...r,
          status:
            r.counted && reopenIfCoverable(r, r.shiftDate, found)
              ? ("pending_approval" as const)
              : r.status,
          recommendations: found.candidates,
          escalationStepsChecked: found.escalationStepsChecked,
          nobodyReason: found.nobodyReason,
          chargePlace: found.chargePlace,
          everyone: found.candidates,
        };
      } catch {
        // The saved list may name a nurse who cannot take it any more.
        return {
          ...r,
          recommendations: [],
          notChecked: true,
          everyone: null,
        };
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

  const withInterests = enriched.map(({ everyone, ...r }) => ({
    ...r,
    interests: allInterests
      .filter((i) => i.openShiftId === r.id)
      .map((i) => ({
        staffId: i.staffId,
        staffName: `${i.firstName} ${i.lastName}`,
        note: i.note,
        createdAt: i.createdAt,
        cautions:
          everyone?.find((c) => c.staffId === i.staffId)?.cautions ?? [],
        // She may have raised her hand before her week changed.
        canTake: everyone?.some((c) => c.staffId === i.staffId) ?? true,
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
      .select({
        id: assignment.id,
        status: assignment.status,
        notes: assignment.notes,
      })
      .from(assignment)
      .where(
        and(
          eq(assignment.shiftId, body.shiftId ?? ""),
          eq(assignment.staffId, body.originalStaffId ?? ""),
        ),
      )
      .get();
    if (!held || isReplacedRecord(held))
      return {
        status: 400,
        refused:
          "This nurse was never on this shift, so she left no place to cover.",
      };
    if (isWorkingStatus(held.status))
      return {
        status: 409,
        refused:
          "This nurse is still working the shift. Log a callout or approve leave first.",
      };
    const calledOut = db
      .select({ id: callout.id })
      .from(callout)
      .where(
        and(
          eq(callout.assignmentId, held.id),
          inArray(callout.status, ["open", "filled"]),
        ),
      )
      .get();
    if (calledOut)
      return {
        status: 409,
        refused:
          "This place already has a callout. Find the replacement on the Callouts page.",
      };
    const posted = db
      .select({ id: openShift.id })
      .from(openShift)
      .where(
        and(
          eq(openShift.shiftId, body.shiftId ?? ""),
          eq(openShift.originalStaffId, body.originalStaffId ?? ""),
          inArray(openShift.status, [...STILL_OPEN_STATUSES, "filled"]),
        ),
      )
      .get();
    if (posted)
      return {
        status: 409,
        refused: "This place already has an open shift, waiting or filled.",
      };
    const notReal = placeRefusal(body.shiftId);
    if (notReal) return { status: 409, refused: notReal };
    return { created: createOpenShift(body) };
  });
  if (result.refused !== undefined)
    return NextResponse.json(
      { error: result.refused },
      { status: result.status },
    );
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
