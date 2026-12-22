import { db } from "@/db";
import { generationBlockForSwap } from "@/lib/schedules/generation-status";
import { roleLabel } from "@/lib/staffing/labels";
import {
  shiftSwapRequest,
  assignment,
  shift,
  shiftDefinition,
  staff,
  staffLeave,
  openShift,
  exceptionLog,
  notification,
} from "@/db/schema";
import { eq, and, ne, lte, gte } from "drizzle-orm";
import { weekBounds } from "@/lib/date/week";
import { NextResponse } from "next/server";
import { syncHolidayRowsForShifts } from "@/lib/holidays/holiday-tracking";
import {
  validateSwap,
  type SwapSideParams,
  type SwapViolation,
} from "@/lib/swap/validate-swap";
import {
  insertNotification,
  composeSwapResponse,
  composeSwapDecided,
  composeOpenShiftPosted,
} from "@/lib/notifications/notify";
import { findCandidatesForShift } from "@/lib/coverage/find-candidates";
import { swapQualification } from "@/lib/swap/swap-qualification";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const request = db
    .select()
    .from(shiftSwapRequest)
    .where(eq(shiftSwapRequest.id, id))
    .get();

  if (!request) {
    return NextResponse.json(
      { error: "Swap request not found" },
      { status: 404 },
    );
  }

  return NextResponse.json(request);
}

// ---------------------------------------------------------------------------
// Helper: compute total scheduled hours for a staff member in the Mon-Sun
// week containing shiftDate. Matches the week window used by the assignment
// dialog display so isOvertime flags stay consistent.
// ---------------------------------------------------------------------------
function computeWeeklyHours(staffId: string, shiftDate: string): number {
  const { weekStart, weekEnd } = weekBounds(shiftDate);
  const rows = db
    .select({ durationHours: shiftDefinition.durationHours })
    .from(assignment)
    .innerJoin(shift, eq(assignment.shiftId, shift.id))
    .innerJoin(shiftDefinition, eq(shift.shiftDefinitionId, shiftDefinition.id))
    .where(
      and(
        eq(assignment.staffId, staffId),
        gte(shift.date, weekStart),
        lte(shift.date, weekEnd),
        ne(assignment.status, "called_out"),
        ne(assignment.status, "cancelled"),
      ),
    )
    .all();
  return rows.reduce((sum, r) => sum + r.durationHours, 0);
}

// ---------------------------------------------------------------------------
// Helper: fetch shift details (date + shift def) for an assignment
// ---------------------------------------------------------------------------
function getShiftDetails(assignmentRow: { shiftId: string }) {
  return db
    .select({
      date: shift.date,
      startTime: shiftDefinition.startTime,
      endTime: shiftDefinition.endTime,
      unit: shiftDefinition.unit,
    })
    .from(shift)
    .innerJoin(shiftDefinition, eq(shift.shiftDefinitionId, shiftDefinition.id))
    .where(eq(shift.id, assignmentRow.shiftId))
    .get();
}

// ---------------------------------------------------------------------------
// Helper: fetch coworkers on a given shiftId (excluding one staffId)
// ---------------------------------------------------------------------------
function getCoworkers(shiftId: string, excludeStaffId: string) {
  return db
    .select({
      role: staff.role,
      icuCompetencyLevel: staff.icuCompetencyLevel,
    })
    .from(assignment)
    .innerJoin(staff, eq(assignment.staffId, staff.id))
    .where(
      and(
        eq(assignment.shiftId, shiftId),
        ne(assignment.staffId, excludeStaffId),
        ne(assignment.status, "called_out"),
        ne(assignment.status, "cancelled"),
      ),
    )
    .all();
}

// ---------------------------------------------------------------------------
// Helper: fetch other assignments for a staff member on a given date
// (excluding a known assignment ID so we don't count their current slot)
// ---------------------------------------------------------------------------
function getOtherAssignmentsOnDate(
  staffId: string,
  date: string,
  excludeAssignmentId: string,
) {
  return db
    .select({
      startTime: shiftDefinition.startTime,
      endTime: shiftDefinition.endTime,
    })
    .from(assignment)
    .innerJoin(shift, eq(assignment.shiftId, shift.id))
    .innerJoin(shiftDefinition, eq(shift.shiftDefinitionId, shiftDefinition.id))
    .where(
      and(
        eq(assignment.staffId, staffId),
        eq(shift.date, date),
        ne(assignment.id, excludeAssignmentId),
        ne(assignment.status, "called_out"),
        ne(assignment.status, "cancelled"),
      ),
    )
    .all();
}

// ---------------------------------------------------------------------------
// Helper: fetch assignments on D-1 and D+1 for rest-hours check
// (excluding a known assignment ID that is being swapped out)
// ---------------------------------------------------------------------------
function addDays(date: string, days: number): string {
  const d = new Date(date + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Helper: fetch a staff member's active assignments within ±6 days of `date`
 * (excluding the assignment being swapped away). Feeds the 60h rolling-window
 * and max-consecutive-days hard checks in validateSwapSide.
 */
function getWindowAssignments(
  staffId: string,
  date: string,
  excludeAssignmentId: string,
) {
  return db
    .select({
      date: shift.date,
      durationHours: shiftDefinition.durationHours,
    })
    .from(assignment)
    .innerJoin(shift, eq(assignment.shiftId, shift.id))
    .innerJoin(shiftDefinition, eq(shift.shiftDefinitionId, shiftDefinition.id))
    .where(
      and(
        eq(assignment.staffId, staffId),
        gte(shift.date, addDays(date, -6)),
        lte(shift.date, addDays(date, 6)),
        ne(assignment.id, excludeAssignmentId),
        ne(assignment.status, "called_out"),
        ne(assignment.status, "cancelled"),
        ne(assignment.status, "swapped"),
      ),
    )
    .all();
}

function getAdjacentAssignments(
  staffId: string,
  date: string,
  excludeAssignmentId: string,
) {
  const prevDate = addDays(date, -1);
  const nextDate = addDays(date, 1);
  return db
    .select({
      date: shift.date,
      startTime: shiftDefinition.startTime,
      endTime: shiftDefinition.endTime,
    })
    .from(assignment)
    .innerJoin(shift, eq(assignment.shiftId, shift.id))
    .innerJoin(shiftDefinition, eq(shift.shiftDefinitionId, shiftDefinition.id))
    .where(
      and(
        eq(assignment.staffId, staffId),
        ne(assignment.id, excludeAssignmentId),
        ne(assignment.status, "called_out"),
        ne(assignment.status, "cancelled"),
      ),
    )
    .all()
    .filter((row) => row.date === prevDate || row.date === nextDate);
}

// ---------------------------------------------------------------------------
// Helper: does staff have approved leave covering a date?
// ---------------------------------------------------------------------------
function hasApprovedLeave(staffId: string, date: string): boolean {
  const leave = db
    .select({ id: staffLeave.id })
    .from(staffLeave)
    .where(
      and(
        eq(staffLeave.staffId, staffId),
        eq(staffLeave.status, "approved"),
        lte(staffLeave.startDate, date),
        gte(staffLeave.endDate, date),
      ),
    )
    .get();
  return !!leave;
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const body = await request.json();

  const existing = db
    .select()
    .from(shiftSwapRequest)
    .where(eq(shiftSwapRequest.id, id))
    .get();

  if (!existing) {
    return NextResponse.json(
      { error: "Swap request not found" },
      { status: 404 },
    );
  }

  // -------------------------------------------------------------------------
  // PHASE 2: NURSE branch — a targeted nurse accepts or declines a swap aimed
  // at them. This is the ONLY PUT a nurse may make (roles.ts allows the route;
  // this handler enforces the rest). Compliance validation stays manager-side:
  // an "accept" keeps the swap PENDING and records the acceptance in
  // validationNotes so the manager still gives final approval; a "decline"
  // denies it outright. No schema changes.
  // -------------------------------------------------------------------------
  const role = request.headers.get("x-user-role");
  if (role === "nurse") {
    const callerStaffId = request.headers.get("x-staff-id");
    const action = body.action;

    // Guard the whole nurse contract: must be the swap's target, the swap must
    // still be pending, and the action must be accept|decline. Anything else
    // (wrong nurse, already-resolved swap, or a manager-style status body) → 403.
    if (
      !callerStaffId ||
      existing.targetStaffId !== callerStaffId ||
      existing.status !== "pending" ||
      (action !== "accept" && action !== "decline")
    ) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const targetStaffRow = db
      .select({ firstName: staff.firstName, lastName: staff.lastName })
      .from(staff)
      .where(eq(staff.id, callerStaffId))
      .get();
    const targetName = targetStaffRow
      ? `${targetStaffRow.firstName} ${targetStaffRow.lastName}`
      : callerStaffId;
    const nowIso = new Date().toISOString();
    const today = nowIso.slice(0, 10);

    if (action === "decline") {
      const declined = db
        .update(shiftSwapRequest)
        .set({
          status: "denied",
          denialReason: `Declined by ${targetName}`,
          reviewedAt: nowIso,
        })
        .where(eq(shiftSwapRequest.id, id))
        .returning()
        .get();

      db.insert(exceptionLog)
        .values({
          entityType: "swap_request",
          entityId: id,
          action: "swap_denied",
          description: `Swap declined by target nurse ${targetName}`,
          previousState: { status: existing.status },
          newState: {
            status: "denied",
            denialReason: `Declined by ${targetName}`,
          },
          performedBy: targetName,
        })
        .run();

      // Notify the requester that their target declined. Best-effort.
      try {
        insertNotification(
          db,
          notification,
          composeSwapResponse({
            requestingStaffId: existing.requestingStaffId,
            targetName,
            action: "decline",
          }),
        );
      } catch (err) {
        console.error("[notify] swap_response (decline) failed", err);
      }

      return NextResponse.json(declined);
    }

    // action === "accept": keep the swap PENDING for manager final approval,
    // but stamp the acceptance so the manager sees the target agreed.
    const acceptanceNote = `Accepted by target nurse ${targetName} on ${today}`;
    const accepted = db
      .update(shiftSwapRequest)
      .set({ validationNotes: acceptanceNote })
      .where(eq(shiftSwapRequest.id, id))
      .returning()
      .get();

    db.insert(exceptionLog)
      .values({
        entityType: "swap_request",
        entityId: id,
        action: "updated",
        description: `Swap accepted by target nurse ${targetName} — awaiting manager final approval`,
        previousState: {
          status: existing.status,
          validationNotes: existing.validationNotes,
        },
        newState: { status: "pending", validationNotes: acceptanceNote },
        performedBy: targetName,
      })
      .run();

    // Notify the requester that their target accepted (awaiting manager). Best-effort.
    try {
      insertNotification(
        db,
        notification,
        composeSwapResponse({
          requestingStaffId: existing.requestingStaffId,
          targetName,
          action: "accept",
        }),
      );
    } catch (err) {
      console.error("[notify] swap_response (accept) failed", err);
    }

    return NextResponse.json(accepted);
  }

  // -------------------------------------------------------------------------
  // APPROVE path (manager)
  // -------------------------------------------------------------------------
  if (body.status === "approved" && existing.status !== "approved") {
    const requestingAssignment = db
      .select()
      .from(assignment)
      .where(eq(assignment.id, existing.requestingAssignmentId))
      .get();

    // Approving changes the schedule(s) of the assignment(s) involved; not while
    // one of them is being generated.
    const swapBlocked = generationBlockForSwap([
      existing.requestingAssignmentId,
      existing.targetAssignmentId,
    ]);
    if (swapBlocked) return swapBlocked;

    // -----------------------------------------------------------------------
    // OPEN SWAP: no target staff/assignment — create a coverage request
    // -----------------------------------------------------------------------
    if (!existing.targetStaffId || !existing.targetAssignmentId) {
      // Same staleness guard as directed swaps: the underlying assignment may
      // have been cancelled/called out since the request was submitted.
      if (requestingAssignment && requestingAssignment.status !== "assigned") {
        return NextResponse.json(
          {
            error:
              "The assignment behind this swap request is no longer active — the swap cannot be approved. Deny the request instead.",
          },
          { status: 422 },
        );
      }
      if (requestingAssignment) {
        // Candidate search is async — run BEFORE the synchronous transaction.
        // Full list (Infinity) so every rule-eligible nurse can be notified of
        // the posting; stored recommendations stay top-3 via the slice below.
        const openSwapCandidates = await findCandidatesForShift(
          requestingAssignment.shiftId,
          existing.requestingStaffId,
          Infinity,
        );

        // Named here so the notifications below can point at this posting.
        const openShiftId = crypto.randomUUID();

        db.transaction(() => {
          // Mark the requesting assignment as swapped so it's hidden from the grid
          db.update(assignment)
            .set({ status: "swapped", updatedAt: new Date().toISOString() })
            .where(eq(assignment.id, requestingAssignment.id))
            .run();
          // The requester gives the shift up — and any holiday credit on it.
          syncHolidayRowsForShifts([requestingAssignment.shiftId]);

          // Create an open_shift coverage request so the manager can find a replacement
          db.insert(openShift)
            .values({
              id: openShiftId,
              shiftId: requestingAssignment.shiftId,
              originalStaffId: existing.requestingStaffId,
              originalAssignmentId: requestingAssignment.id,
              reason: "schedule_change",
              reasonDetail: `Open swap request approved — original notes: ${existing.notes ?? "none"}`,
              status: "pending_approval",
              priority: "normal",
              recommendations: openSwapCandidates.candidates.slice(0, 3),
              escalationStepsChecked: openSwapCandidates.escalationStepsChecked,
            })
            .run();

          db.insert(exceptionLog)
            .values({
              entityType: "swap_request",
              entityId: id,
              action: "open_swap_approved",
              description: `Open swap approved for staff ${existing.requestingStaffId} — coverage request created for shift ${requestingAssignment.shiftId}`,
              newState: { status: "approved", coveredBy: "open_shift_created" },
              performedBy: body.reviewedBy || "nurse_manager",
            })
            .run();
        });

        // Notify every rule-eligible nurse about the new posting. Best-effort:
        // a notify failure never breaks the approval.
        try {
          const swapShiftInfo = db
            .select({
              date: shift.date,
              name: shiftDefinition.name,
              shiftType: shiftDefinition.shiftType,
              unit: shiftDefinition.unit,
            })
            .from(shift)
            .innerJoin(
              shiftDefinition,
              eq(shift.shiftDefinitionId, shiftDefinition.id),
            )
            .where(eq(shift.id, requestingAssignment.shiftId))
            .get();
          for (const c of openSwapCandidates.candidates) {
            if (
              c.source === "agency" ||
              c.staffId === existing.requestingStaffId
            )
              continue;
            insertNotification(
              db,
              notification,
              composeOpenShiftPosted({
                staffId: c.staffId,
                openShiftId,
                date: swapShiftInfo?.date ?? "",
                shiftLabel:
                  swapShiftInfo?.name ?? swapShiftInfo?.shiftType ?? "Shift",
                unit: swapShiftInfo?.unit ?? "",
              }),
            );
          }
        } catch (err) {
          console.error("[notify] open_shift_posted (open swap) failed", err);
        }
      }
    } else {
      // -----------------------------------------------------------------------
      // DIRECTED SWAP: validate before performing
      // -----------------------------------------------------------------------
      const targetAssignment = db
        .select()
        .from(assignment)
        .where(eq(assignment.id, existing.targetAssignmentId))
        .get();

      if (requestingAssignment && targetAssignment) {
        // Guard: either assignment may have been cancelled or called out since
        // the swap was requested (e.g. leave approval cancels assignments).
        // Mutating a dead assignment makes both nurses vanish from the grid.
        if (
          requestingAssignment.status !== "assigned" ||
          targetAssignment.status !== "assigned"
        ) {
          return NextResponse.json(
            {
              error:
                "One or both assignments are no longer active — the swap cannot be approved. Deny the request instead.",
            },
            { status: 422 },
          );
        }

        // Fetch staff records
        const reqStaffRow = db
          .select({
            id: staff.id,
            firstName: staff.firstName,
            lastName: staff.lastName,
            role: staff.role,
            icuCompetencyLevel: staff.icuCompetencyLevel,
            isChargeNurseQualified: staff.isChargeNurseQualified,
            employmentType: staff.employmentType,
            homeUnit: staff.homeUnit,
            crossTrainedUnits: staff.crossTrainedUnits,
          })
          .from(staff)
          .where(eq(staff.id, existing.requestingStaffId))
          .get();

        const tgtStaffRow = db
          .select({
            id: staff.id,
            firstName: staff.firstName,
            lastName: staff.lastName,
            role: staff.role,
            icuCompetencyLevel: staff.icuCompetencyLevel,
            isChargeNurseQualified: staff.isChargeNurseQualified,
            employmentType: staff.employmentType,
            homeUnit: staff.homeUnit,
            crossTrainedUnits: staff.crossTrainedUnits,
          })
          .from(staff)
          .where(eq(staff.id, existing.targetStaffId))
          .get();

        const reqShiftDetails = getShiftDetails(requestingAssignment);
        const tgtShiftDetails = getShiftDetails(targetAssignment);

        if (
          !reqStaffRow ||
          !tgtStaffRow ||
          !reqShiftDetails ||
          !tgtShiftDetails
        ) {
          return NextResponse.json(
            {
              error:
                "Cannot validate swap: assignment or staff record not found",
            },
            { status: 400 },
          );
        }

        {
          const reqName = `${reqStaffRow.firstName} ${reqStaffRow.lastName}`;
          const tgtName = `${tgtStaffRow.firstName} ${tgtStaffRow.lastName}`;

          // Coworkers remaining on each shift after the swap
          // (requesting staff leaves their shift; target staff leaves their shift)
          const coworkersOnReqShift = getCoworkers(
            requestingAssignment.shiftId,
            existing.requestingStaffId,
          );
          const coworkersOnTgtShift = getCoworkers(
            targetAssignment.shiftId,
            existing.targetStaffId,
          );

          // Other assignments each staff member has on the date they'd move to
          const reqOtherOnTgtDate = getOtherAssignmentsOnDate(
            existing.requestingStaffId,
            tgtShiftDetails.date,
            requestingAssignment.id,
          );
          const tgtOtherOnReqDate = getOtherAssignmentsOnDate(
            existing.targetStaffId,
            reqShiftDetails.date,
            targetAssignment.id,
          );

          // Leave checks
          const reqHasLeave = hasApprovedLeave(
            existing.requestingStaffId,
            tgtShiftDetails.date,
          );
          const tgtHasLeave = hasApprovedLeave(
            existing.targetStaffId,
            reqShiftDetails.date,
          );

          // Adjacent (D-1/D+1) assignments for rest-hours check
          // Each staff member moves to a new date, so we check adjacency around their NEW date.
          const reqAdjacentToTgtDate = getAdjacentAssignments(
            existing.requestingStaffId,
            tgtShiftDetails.date,
            requestingAssignment.id,
          );
          const tgtAdjacentToReqDate = getAdjacentAssignments(
            existing.targetStaffId,
            reqShiftDetails.date,
            targetAssignment.id,
          );

          // Shift durations — needed for the 60h rolling-window check and the
          // post-validation isOvertime computation.
          const reqNewDuration =
            db
              .select({ durationHours: shiftDefinition.durationHours })
              .from(shift)
              .innerJoin(
                shiftDefinition,
                eq(shift.shiftDefinitionId, shiftDefinition.id),
              )
              .where(eq(shift.id, targetAssignment.shiftId)) // requesting staff takes target's shift
              .get()?.durationHours ?? 0;
          const tgtNewDuration =
            db
              .select({ durationHours: shiftDefinition.durationHours })
              .from(shift)
              .innerJoin(
                shiftDefinition,
                eq(shift.shiftDefinitionId, shiftDefinition.id),
              )
              .where(eq(shift.id, requestingAssignment.shiftId)) // target staff takes requesting's shift
              .get()?.durationHours ?? 0;

          // Requesting staff takes the TARGET shift
          const requestingSide: SwapSideParams = {
            staff: {
              id: reqStaffRow.id,
              name: reqName,
              role: reqStaffRow.role,
              icuCompetencyLevel: reqStaffRow.icuCompetencyLevel,
              isChargeNurseQualified: reqStaffRow.isChargeNurseQualified,
              unitQualification: swapQualification(reqStaffRow),
            },
            takesShift: {
              date: tgtShiftDetails.date,
              startTime: tgtShiftDetails.startTime,
              endTime: tgtShiftDetails.endTime,
              isChargeNurse: targetAssignment.isChargeNurse,
              unit: tgtShiftDetails.unit,
            },
            coworkersOnTakesShift: coworkersOnTgtShift,
            otherAssignmentsOnDate: reqOtherOnTgtDate,
            adjacentAssignments: reqAdjacentToTgtDate,
            hasApprovedLeave: reqHasLeave,
            windowAssignments: getWindowAssignments(
              existing.requestingStaffId,
              tgtShiftDetails.date,
              requestingAssignment.id,
            ),
            takesShiftDurationHours: reqNewDuration,
          };

          // Target staff takes the REQUESTING shift
          const targetSide: SwapSideParams = {
            staff: {
              id: tgtStaffRow.id,
              name: tgtName,
              role: tgtStaffRow.role,
              icuCompetencyLevel: tgtStaffRow.icuCompetencyLevel,
              isChargeNurseQualified: tgtStaffRow.isChargeNurseQualified,
              unitQualification: swapQualification(tgtStaffRow),
            },
            takesShift: {
              date: reqShiftDetails.date,
              startTime: reqShiftDetails.startTime,
              endTime: reqShiftDetails.endTime,
              isChargeNurse: requestingAssignment.isChargeNurse,
              unit: reqShiftDetails.unit,
            },
            coworkersOnTakesShift: coworkersOnReqShift,
            otherAssignmentsOnDate: tgtOtherOnReqDate,
            adjacentAssignments: tgtAdjacentToReqDate,
            hasApprovedLeave: tgtHasLeave,
            windowAssignments: getWindowAssignments(
              existing.targetStaffId,
              reqShiftDetails.date,
              targetAssignment.id,
            ),
            takesShiftDurationHours: tgtNewDuration,
          };

          // Role compatibility: RN can only swap with RN, CNA with CNA, etc.
          // Check this first — role mismatch is a hard block; no need to run further checks.
          if (reqStaffRow.role !== tgtStaffRow.role) {
            return NextResponse.json(
              {
                error: "Swap violates hard scheduling rules",
                violations: [
                  {
                    staffId: reqStaffRow.id,
                    staffName: reqName,
                    ruleId: "role-compatibility",
                    severity: "hard",
                    description: `${reqName} (${roleLabel(reqStaffRow.role)}) and ${tgtName} (${roleLabel(tgtStaffRow.role)}) have different roles — ${roleLabel(tgtStaffRow.role)} staff cannot cover ${roleLabel(reqStaffRow.role)} shifts.`,
                  } satisfies SwapViolation,
                ],
              },
              { status: 422 },
            );
          }

          const violations = validateSwap(requestingSide, targetSide);
          if (violations.length > 0) {
            return NextResponse.json(
              {
                error: "Swap violates hard scheduling rules",
                violations,
              },
              { status: 422 },
            );
          }

          // All checks passed — compute isOvertime for each staff member's new shift
          // before performing the swap, so the DB flag stays in sync with the display.
          const reqIsOvertime =
            computeWeeklyHours(
              existing.requestingStaffId,
              tgtShiftDetails.date,
            ) +
              reqNewDuration >
            40;
          const tgtIsOvertime =
            computeWeeklyHours(existing.targetStaffId, reqShiftDetails.date) +
              tgtNewDuration >
            40;

          // Perform the swap atomically — a crash between the two updates
          // would otherwise leave both shifts assigned to the same nurse.
          db.transaction(() => {
            db.update(assignment)
              .set({
                // Non-null: this is the directed-swap branch (guarded above by
                // `if (!existing.targetStaffId || !existing.targetAssignmentId)`).
                staffId: existing.targetStaffId!,
                assignmentSource: "swap",
                isOvertime: reqIsOvertime,
                updatedAt: new Date().toISOString(),
              })
              .where(eq(assignment.id, requestingAssignment.id))
              .run();

            db.update(assignment)
              .set({
                staffId: existing.requestingStaffId,
                assignmentSource: "swap",
                isOvertime: tgtIsOvertime,
                updatedAt: new Date().toISOString(),
              })
              .where(eq(assignment.id, targetAssignment.id))
              .run();

            // Holiday credit follows the shift to whoever now works it.
            syncHolidayRowsForShifts([
              requestingAssignment.shiftId,
              targetAssignment.shiftId,
            ]);

            db.insert(exceptionLog)
              .values({
                entityType: "swap_request",
                entityId: id,
                action: "swap_approved",
                description: `Swap approved between ${reqName} and ${tgtName}`,
                previousState: {
                  requestingAssignmentId: existing.requestingAssignmentId,
                  targetAssignmentId: existing.targetAssignmentId,
                },
                newState: { status: "approved" },
                performedBy: body.reviewedBy || "nurse_manager",
              })
              .run();
          });
        }
      }
    }
  }

  if (body.status === "denied") {
    // Fetch staff names and shift dates for a readable denial description
    const reqStaff = existing.requestingStaffId
      ? db
          .select({ firstName: staff.firstName, lastName: staff.lastName })
          .from(staff)
          .where(eq(staff.id, existing.requestingStaffId))
          .get()
      : null;
    const tgtStaff = existing.targetStaffId
      ? db
          .select({ firstName: staff.firstName, lastName: staff.lastName })
          .from(staff)
          .where(eq(staff.id, existing.targetStaffId))
          .get()
      : null;

    const reqAssignment = existing.requestingAssignmentId
      ? db
          .select()
          .from(assignment)
          .where(eq(assignment.id, existing.requestingAssignmentId))
          .get()
      : null;
    const tgtAssignment = existing.targetAssignmentId
      ? db
          .select()
          .from(assignment)
          .where(eq(assignment.id, existing.targetAssignmentId))
          .get()
      : null;

    const reqShift = reqAssignment ? getShiftDetails(reqAssignment) : null;
    const tgtShift = tgtAssignment ? getShiftDetails(tgtAssignment) : null;

    const reqLabel = reqStaff
      ? `${reqStaff.firstName} ${reqStaff.lastName}`
      : existing.requestingStaffId;
    const tgtLabel = tgtStaff
      ? `${tgtStaff.firstName} ${tgtStaff.lastName}`
      : (existing.targetStaffId ?? "open swap");
    const reqDate = reqShift?.date ?? "unknown date";
    const tgtDate = tgtShift?.date ?? "";

    const swapDesc = tgtDate
      ? `${reqLabel} (${reqDate}) ↔ ${tgtLabel} (${tgtDate})`
      : `${reqLabel} (${reqDate}) — open swap`;

    const reasonSuffix = body.denialReason
      ? ` — Reason: ${body.denialReason}`
      : "";
    const violationSuffix = body.validationNotes
      ? ` — Violations: ${body.validationNotes}`
      : "";

    db.insert(exceptionLog)
      .values({
        entityType: "swap_request",
        entityId: id,
        action: "swap_denied",
        description: `Swap denied: ${swapDesc}${reasonSuffix}${violationSuffix}`,
        previousState: { status: existing.status },
        newState: {
          status: "denied",
          denialReason: body.denialReason ?? null,
          validationNotes: body.validationNotes ?? null,
        },
        justification: body.denialReason || undefined,
        performedBy: body.reviewedBy ?? "nurse_manager",
      })
      .run();
  }

  const updated = db
    .update(shiftSwapRequest)
    .set({
      targetAssignmentId:
        body.targetAssignmentId ?? existing.targetAssignmentId,
      targetStaffId: body.targetStaffId ?? existing.targetStaffId,
      status: body.status,
      notes: body.notes ?? existing.notes,
      validationNotes: body.validationNotes,
      denialReason: body.denialReason,
      reviewedAt:
        body.status !== "pending"
          ? new Date().toISOString()
          : existing.reviewedAt,
      reviewedBy: body.reviewedBy ?? existing.reviewedBy,
    })
    .where(eq(shiftSwapRequest.id, id))
    .returning()
    .get();

  // Phase 3 notification: a manager approved or denied the swap. Notify the
  // requester, and the target too when the swap is directed. Only fire on a
  // real transition into approved/denied so a repeated PUT doesn't re-notify.
  // Best-effort — never break the manager decision.
  if (
    (body.status === "approved" || body.status === "denied") &&
    existing.status !== body.status
  ) {
    try {
      const recipients = new Set<string>([existing.requestingStaffId]);
      if (existing.targetStaffId) recipients.add(existing.targetStaffId);
      for (const sid of recipients) {
        insertNotification(
          db,
          notification,
          composeSwapDecided({ staffId: sid, outcome: body.status }),
        );
      }
    } catch (err) {
      console.error("[notify] swap_decided failed", err);
    }
  }

  return NextResponse.json(updated);
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  const existing = db
    .select()
    .from(shiftSwapRequest)
    .where(eq(shiftSwapRequest.id, id))
    .get();

  if (!existing) {
    return NextResponse.json(
      { error: "Swap request not found" },
      { status: 404 },
    );
  }

  if (existing.status !== "pending") {
    return NextResponse.json(
      { error: "Can only delete pending swap requests" },
      { status: 400 },
    );
  }

  // Fetch names and shift dates for a readable deletion log entry
  const delReqStaff = existing.requestingStaffId
    ? db
        .select({ firstName: staff.firstName, lastName: staff.lastName })
        .from(staff)
        .where(eq(staff.id, existing.requestingStaffId))
        .get()
    : null;
  const delTgtStaff = existing.targetStaffId
    ? db
        .select({ firstName: staff.firstName, lastName: staff.lastName })
        .from(staff)
        .where(eq(staff.id, existing.targetStaffId))
        .get()
    : null;

  const delReqAssignment = existing.requestingAssignmentId
    ? db
        .select()
        .from(assignment)
        .where(eq(assignment.id, existing.requestingAssignmentId))
        .get()
    : null;
  const delTgtAssignment = existing.targetAssignmentId
    ? db
        .select()
        .from(assignment)
        .where(eq(assignment.id, existing.targetAssignmentId))
        .get()
    : null;

  const delReqShift = delReqAssignment
    ? getShiftDetails(delReqAssignment)
    : null;
  const delTgtShift = delTgtAssignment
    ? getShiftDetails(delTgtAssignment)
    : null;

  const delReqLabel = delReqStaff
    ? `${delReqStaff.firstName} ${delReqStaff.lastName}`
    : existing.requestingStaffId;
  const delTgtLabel = delTgtStaff
    ? `${delTgtStaff.firstName} ${delTgtStaff.lastName}`
    : (existing.targetStaffId ?? "open swap");
  const delReqDate = delReqShift?.date ?? "unknown date";
  const delTgtDate = delTgtShift?.date ?? "";

  const delSwapDesc = delTgtDate
    ? `${delReqLabel} (${delReqDate}) ↔ ${delTgtLabel} (${delTgtDate})`
    : `${delReqLabel} (${delReqDate}) — open swap`;

  db.insert(exceptionLog)
    .values({
      entityType: "swap_request",
      entityId: id,
      action: "deleted",
      description: `Swap request deleted: ${delSwapDesc}`,
      previousState: existing as unknown as Record<string, unknown>,
      performedBy: "nurse_manager",
      createdAt: new Date().toISOString(),
    })
    .run();

  db.delete(shiftSwapRequest).where(eq(shiftSwapRequest.id, id)).run();
  return NextResponse.json({ success: true });
}
