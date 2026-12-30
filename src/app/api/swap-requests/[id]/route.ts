import { db } from "@/db";
import { generationBlockForSwap } from "@/lib/schedules/generation-status";
import {
  shiftSwapRequest,
  assignment,
  shift,
  shiftDefinition,
  staff,
  openShift,
  exceptionLog,
  notification,
} from "@/db/schema";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { syncHolidayRowsForShifts } from "@/lib/holidays/holiday-tracking";
import {
  insertNotification,
  composeSwapResponse,
  composeSwapDecided,
  composeOpenShiftPosted,
} from "@/lib/notifications/notify";
import { findCandidatesForShift } from "@/lib/coverage/find-candidates";
import { swapRefusal, swapSides, swapViolations } from "@/lib/swap/swap-check";
import {
  askedToAgree,
  declinedReason,
  isOpenSwap,
} from "@/lib/swap/swap-agreement";
import { withdrawRequest } from "@/lib/swap/withdraw-request";
import {
  nurseName,
  recordAgreement,
  tellCannotGoAhead,
} from "@/lib/swap/record-agreement";
import {
  alreadyDecidedMessage,
  dateOfAssignment,
  swapNotAgreed,
  swapRequestProblem,
  voidPendingSwaps,
  type VoidedSwap,
} from "@/lib/swap/swap-request-state";
import { isPracticeEntry } from "@/lib/onboarding/practice-marker";
import { handOver } from "@/lib/schedules/replaced-record";
import { tellVoidedSwaps } from "@/lib/swap/voided-swap-notices";
import { reflagOvertimeForWeeks } from "@/lib/staffing/overtime-flag";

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
// Helper: the date of an assignment's shift
// ---------------------------------------------------------------------------
function getShiftDetails(assignmentRow: { shiftId: string }) {
  return db
    .select({ date: shift.date })
    .from(shift)
    .where(eq(shift.id, assignmentRow.shiftId))
    .get();
}

/** The decision cannot be made any more; nothing was changed. */
function refused(error: string) {
  return NextResponse.json({ error }, { status: 409 });
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const body = await request.json();
  // A denial's reason is optional; spaces are no reason.
  body.denialReason =
    typeof body.denialReason === "string"
      ? body.denialReason.trim() || undefined
      : undefined;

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
  // NURSE branch: a nurse who is asked for her agreement accepts or declines.
  // This is the ONLY PUT a nurse may make (roles.ts allows the route; this
  // handler enforces the rest). An "accept" keeps the swap PENDING and records
  // the agreement (lib/swap/swap-agreement.ts); the manager decides. A "decline"
  // closes it. The nurse who asked may "withdraw" her request until it is decided.
  // -------------------------------------------------------------------------
  const role = request.headers.get("x-user-role");
  const practice = isPracticeEntry(existing);
  if (role === "nurse" && practice) {
    // Not shown to her (GET /api/swap-requests), so there is nothing to answer.
    return NextResponse.json(
      { error: "Swap request not found" },
      { status: 404 },
    );
  }
  if (role === "nurse") {
    const callerStaffId = request.headers.get("x-staff-id");
    const action = body.action;
    const asked = callerStaffId ? askedToAgree(existing, callerStaffId) : null;

    if (
      action === "withdraw" &&
      callerStaffId &&
      callerStaffId === existing.requestingStaffId
    ) {
      return existing.status === "pending"
        ? NextResponse.json(withdrawRequest(existing))
        : refused(alreadyDecidedMessage(existing.status));
    }

    // Guard the whole nurse contract: she must be asked for her agreement, the
    // swap must still be pending, and the action must be accept|decline.
    // Anything else (wrong nurse, already-resolved swap, a manager-style status
    // body, or recording an agreement for somebody) → 403.
    if (
      !callerStaffId ||
      !asked ||
      existing.status !== "pending" ||
      (action !== "accept" && action !== "decline")
    ) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    if (action === "accept") {
      // The shifts, leave or the roster may have changed since the request.
      const problem = swapRequestProblem(id);
      const refusal = problem
        ? { error: problem.message.replace(" Deny this request.", "") }
        : swapRefusal(existing);
      if (refusal) {
        tellCannotGoAhead(existing, refusal.error);
        return NextResponse.json(refusal, { status: problem ? 409 : 422 });
      }
      return NextResponse.json(recordAgreement(existing, asked.side, "nurse"));
    }

    const name = nurseName(callerStaffId);
    const denialReason = declinedReason(name);
    const declined = db.transaction(() => {
      db.insert(exceptionLog)
        .values({
          entityType: "swap_request",
          entityId: id,
          action: "swap_denied",
          description: `Swap declined by ${asked.side === "colleague" ? "target" : "requesting"} nurse ${name}`,
          previousState: { status: existing.status },
          newState: { status: "denied", denialReason },
          performedBy: name,
        })
        .run();
      return db
        .update(shiftSwapRequest)
        .set({
          status: "denied",
          denialReason,
          reviewedAt: new Date().toISOString(),
        })
        .where(eq(shiftSwapRequest.id, id))
        .returning()
        .get();
    });

    // Tell the other nurse. Best-effort.
    if (asked.side === "requester") {
      tellVoidedSwaps(
        [
          {
            // Only the colleague: the nurse who declined knows.
            requestingStaffId: existing.targetStaffId!,
            targetStaffId: null,
            requesterShiftDate: dateOfAssignment(
              existing.requestingAssignmentId,
            ),
            targetShiftDate: dateOfAssignment(existing.targetAssignmentId),
          },
        ],
        denialReason,
      );
    } else {
      try {
        insertNotification(
          db,
          notification,
          composeSwapResponse({
            requestingStaffId: existing.requestingStaffId,
            targetName: name,
            action: "decline",
          }),
        );
      } catch (err) {
        console.error("[notify] swap_response (decline) failed", err);
      }
    }

    return NextResponse.json(declined);
  }

  // A decided request is final: it cannot be approved, denied or reopened.
  if (existing.status !== "pending") {
    return refused(alreadyDecidedMessage(existing.status));
  }

  // The manager records that a nurse agreed, told in person. Not a decision.
  if (body.action === "record-agreement") {
    const side = isOpenSwap(existing)
      ? null
      : body.staffId === existing.targetStaffId
        ? ("colleague" as const)
        : body.staffId === existing.requestingStaffId
          ? ("requester" as const)
          : null;
    if (!side) {
      return NextResponse.json(
        { error: "This request does not wait for that nurse's agreement." },
        { status: 400 },
      );
    }
    const problem = swapRequestProblem(id);
    if (problem) return refused(problem.message);
    const refusal = swapRefusal(existing);
    if (refusal) return NextResponse.json(refusal, { status: 422 });
    return NextResponse.json(recordAgreement(existing, side, "manager"));
  }

  // The nurses agree to these shifts, so a request never moves to others.
  if (
    (body.targetStaffId && body.targetStaffId !== existing.targetStaffId) ||
    (body.targetAssignmentId &&
      body.targetAssignmentId !== existing.targetAssignmentId)
  ) {
    return refused(
      "The shifts of a swap request cannot be changed. Deny it and make a new one.",
    );
  }

  /** Writes the decision on the request itself. */
  const saveRequest = () =>
    db
      .update(shiftSwapRequest)
      .set({
        status: body.status,
        notes: body.notes ?? existing.notes,
        // Holds who agreed (swap-agreement.ts): only a denial may replace it,
        // with the rules the swap would break.
        validationNotes:
          body.status === "denied" ? body.validationNotes : undefined,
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

  /**
   * Another request for a shift that has just changed hands is void. Not after a
   * practice swap: the shifts go back when practice is removed.
   */
  const voidCompetingRequests = (assignmentIds: string[]) =>
    practice
      ? []
      : voidPendingSwaps({
          assignmentIds,
          exceptRequestId: id,
          denialReason: "Another swap for this shift was approved.",
          auditDescription:
            "Swap request automatically denied — another swap for this shift was approved",
        });

  let updated: ReturnType<typeof saveRequest> | undefined;
  let voided: VoidedSwap[] = [];

  // -------------------------------------------------------------------------
  // APPROVE path (manager)
  // -------------------------------------------------------------------------
  if (body.status === "approved") {
    // Both shifts must still belong to the people the request names. Asked here
    // so nothing below is judged on the wrong people, and asked again inside the
    // transaction that writes, which is the check that counts.
    const problem = swapRequestProblem(id);
    if (problem) return refused(problem.message);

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
    if (isOpenSwap(existing)) {
      const requestingAssignment = db
        .select()
        .from(assignment)
        .where(eq(assignment.id, existing.requestingAssignmentId))
        .get();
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

        // A generation may have started during the search above.
        const nowBlocked = generationBlockForSwap([requestingAssignment.id]);
        if (nowBlocked) return nowBlocked;

        const result = db.transaction(() => {
          const stale = swapRequestProblem(id);
          if (stale) return { stale };

          // Mark the requesting assignment as swapped so it's hidden from the grid
          db.update(assignment)
            .set({ status: "swapped", updatedAt: new Date().toISOString() })
            .where(eq(assignment.id, requestingAssignment.id))
            .run();
          // The requester gives the shift up — and any holiday credit on it.
          syncHolidayRowsForShifts([requestingAssignment.shiftId]);
          // Her week is one shift shorter.
          const givenUp = getShiftDetails(requestingAssignment);
          if (givenUp) {
            reflagOvertimeForWeeks(
              [existing.requestingStaffId],
              [givenUp.date],
            );
          }

          // Create an open_shift coverage request so the manager can find a replacement
          db.insert(openShift)
            .values({
              id: openShiftId,
              shiftId: requestingAssignment.shiftId,
              originalStaffId: existing.requestingStaffId,
              originalAssignmentId: requestingAssignment.id,
              reason: "schedule_change",
              reasonDetail: `Open swap request approved${existing.notes ? `. Note: ${existing.notes}` : ""}`,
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

          const voided = voidCompetingRequests([requestingAssignment.id]);
          return { saved: saveRequest(), voided };
        });
        if (result.stale) return refused(result.stale.message);
        updated = result.saved;
        voided = result.voided;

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
      // DIRECTED SWAP: checked and performed in one transaction. The checks are
      // the ones the approval window shows (validate/route.ts): both nurses have
      // agreed, then the rules.
      // -----------------------------------------------------------------------
      const result = db.transaction(() => {
        const stale = swapRequestProblem(id) ?? swapNotAgreed(id);
        if (stale) return { stale };
        const sides = swapSides(existing);
        if (!sides) return { missing: true as const };
        const violations = swapViolations(sides);
        if (violations.length > 0) return { violations };

        const { requester, colleague } = sides;
        handOver(requester.shift.assignmentId, colleague.staffId);
        handOver(colleague.shift.assignmentId, requester.staffId);

        // Holiday credit follows the shift to whoever now works it.
        syncHolidayRowsForShifts([
          requester.shift.shiftId,
          colleague.shift.shiftId,
        ]);

        // Hours moved between the two nurses: mark overtime from the weeks
        // as they are now, never from the hours before the move.
        reflagOvertimeForWeeks(
          [requester.staffId, colleague.staffId],
          [requester.shift.date, colleague.shift.date],
        );

        db.insert(exceptionLog)
          .values({
            entityType: "swap_request",
            entityId: id,
            action: "swap_approved",
            description: `Swap approved between ${requester.name} and ${colleague.name}`,
            previousState: {
              requestingAssignmentId: existing.requestingAssignmentId,
              targetAssignmentId: existing.targetAssignmentId,
            },
            newState: { status: "approved" },
            performedBy: body.reviewedBy || "nurse_manager",
          })
          .run();

        const voided = voidCompetingRequests([
          requester.shift.assignmentId,
          colleague.shift.assignmentId,
        ]);
        return { saved: saveRequest(), voided };
      });
      if (result.stale) return refused(result.stale.message);
      if (result.missing) {
        return NextResponse.json(
          {
            error: "Cannot validate swap: assignment or staff record not found",
          },
          { status: 400 },
        );
      }
      if (result.violations) {
        return NextResponse.json(
          {
            error: "Swap violates hard scheduling rules",
            violations: result.violations,
          },
          { status: 422 },
        );
      }
      updated = result.saved;
      voided = result.voided;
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

    updated = db.transaction(() => {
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
      return saveRequest();
    });
  } else if (body.status !== "approved") {
    // Not a decision: an edit of a request that is still waiting.
    updated = saveRequest();
  }

  // Unreachable while the foreign keys hold (the checks above need the rows).
  if (!updated) return refused("This swap request could not be approved.");

  tellVoidedSwaps(voided, "another swap for one of its shifts was approved");

  // Phase 3 notification: a manager approved or denied the swap. Notify the
  // requester, and the target too when the swap is directed. A refused or
  // repeated decision returned above, so this fires once. Best-effort — never
  // break the manager decision.
  if (!practice && (body.status === "approved" || body.status === "denied")) {
    try {
      const recipients = new Set<string>([existing.requestingStaffId]);
      if (existing.targetStaffId) recipients.add(existing.targetStaffId);
      for (const sid of recipients) {
        insertNotification(
          db,
          notification,
          composeSwapDecided({
            staffId: sid,
            outcome: body.status,
            reason: body.denialReason,
          }),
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
