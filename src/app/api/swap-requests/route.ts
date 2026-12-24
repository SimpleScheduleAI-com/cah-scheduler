import { db } from "@/db";
import { realShifts, swapCounts } from "@/lib/schedules/current";
import { loadAllSchedules } from "@/lib/schedules/current-db";
import {
  shiftSwapRequest,
  staff,
  assignment,
  shift,
  shiftDefinition,
  exceptionLog,
  notification,
} from "@/db/schema";
import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { staffWhoCanSignIn } from "@/lib/auth/can-sign-in";
import {
  nurseWithoutStaff,
  nurseWithoutStaffResponse,
} from "@/lib/auth/nurse-scope";
import {
  insertNotification,
  composeSwapProposed,
  composeSwapRequested,
} from "@/lib/notifications/notify";
import { hospitalToday, shiftHasEnded } from "@/lib/date/hospital-time";
import {
  tellAgreementRecorded,
  tellOpenRequestLogged,
} from "@/lib/swap/record-agreement";
import { swapRefusal } from "@/lib/swap/swap-check";
import {
  cannotSwapText,
  readSwapShift,
  swapShiftRule,
} from "@/lib/swap/swap-shift";
import {
  NOBODY_AGREED_NOTE,
  isOpenSwap,
  withAgreement,
} from "@/lib/swap/swap-agreement";

/** Day, evening, night or on call; null when the shift is gone. */
function shiftTypeOf(
  row: { shiftDefinitionId: string } | null | undefined,
): string | null {
  if (!row) return null;
  return (
    db
      .select({ shiftType: shiftDefinition.shiftType })
      .from(shiftDefinition)
      .where(eq(shiftDefinition.id, row.shiftDefinitionId))
      .get()?.shiftType ?? null
  );
}

export async function GET(request: Request) {
  if (nurseWithoutStaff(request)) return nurseWithoutStaffResponse();
  const { searchParams } = new URL(request.url);
  const queryStaffId = searchParams.get("staffId");
  const status = searchParams.get("status");

  // PHASE 2 scoping: a nurse only sees swaps they are a party to (requester or
  // target). Force the staffId filter to their identity regardless of query
  // param. Managers (or AUTH_ENABLED off) keep the query-param behavior.
  const role = request.headers.get("x-user-role");
  const callerStaffId = request.headers.get("x-staff-id");
  const staffId =
    role === "nurse" && callerStaffId ? callerStaffId : queryStaffId;

  // Get all requests
  const allRequests = db.select().from(shiftSwapRequest).all();
  const { waits } = realShifts(loadAllSchedules());
  const definitions = new Map(
    db
      .select()
      .from(shiftDefinition)
      .all()
      .map((d) => [d.id, d]),
  );
  const shiftWaits = (s: typeof shift.$inferSelect) => {
    const def = definitions.get(s.shiftDefinitionId);
    return waits({
      ...s,
      isOver: !!def && shiftHasEnded({ ...def, date: s.date }),
    });
  };

  const signIn = new Set(staffWhoCanSignIn());

  // Enrich with staff and assignment details
  const enriched = allRequests.map((req) => {
    const requestor = db
      .select()
      .from(staff)
      .where(eq(staff.id, req.requestingStaffId))
      .get();
    const target = req.targetStaffId
      ? db.select().from(staff).where(eq(staff.id, req.targetStaffId)).get()
      : null;
    const requestorAssignment = db
      .select()
      .from(assignment)
      .where(eq(assignment.id, req.requestingAssignmentId))
      .get();
    const targetAssignment = req.targetAssignmentId
      ? db
          .select()
          .from(assignment)
          .where(eq(assignment.id, req.targetAssignmentId))
          .get()
      : null;

    // Get shift dates
    const requestorShift = requestorAssignment
      ? db
          .select()
          .from(shift)
          .where(eq(shift.id, requestorAssignment.shiftId))
          .get()
      : null;
    const targetShift = targetAssignment
      ? db
          .select()
          .from(shift)
          .where(eq(shift.id, targetAssignment.shiftId))
          .get()
      : null;

    return {
      ...req,
      /** In the counts here, on the dashboard and in the menu. */
      counted: swapCounts(shiftWaits, [requestorShift, targetShift]),
      /** For the manager: whom the app cannot tell anything. */
      ...(role === "nurse"
        ? {}
        : {
            noSignIn: [req.requestingStaffId, req.targetStaffId].filter(
              (id) => id !== null && !signIn.has(id),
            ),
          }),
      requestor: requestor
        ? { firstName: requestor.firstName, lastName: requestor.lastName }
        : null,
      target: target
        ? { firstName: target.firstName, lastName: target.lastName }
        : null,
      requestorShiftDate: requestorShift?.date || null,
      targetShiftDate: targetShift?.date || null,
      requestorShiftType: shiftTypeOf(requestorShift),
      targetShiftType: shiftTypeOf(targetShift),
    };
  });

  // Apply filters
  let filtered = enriched;
  if (staffId) {
    filtered = filtered.filter(
      (r) => r.requestingStaffId === staffId || r.targetStaffId === staffId,
    );
  }
  if (status) {
    filtered = filtered.filter((r) => r.status === status);
  }

  return NextResponse.json(filtered);
}

export async function POST(request: Request) {
  if (nurseWithoutStaff(request)) return nurseWithoutStaffResponse();
  const body = await request.json();

  // Phase 1 ownership: a nurse may only request a swap AS themselves — force the
  // requestingStaffId to their own identity. Managers (or AUTH_ENABLED off) use
  // the body value.
  // PHASE 2 (done): the swap-accept split (a targeted nurse accepting/declining)
  // lives in the PUT /api/swap-requests/[id] nurse branch.
  const role = request.headers.get("x-user-role");
  const callerStaffId = request.headers.get("x-staff-id");
  const requestingStaffId =
    role === "nurse" && callerStaffId ? callerStaffId : body.requestingStaffId;

  // The shifts named must exist, belong to the people the request says they
  // belong to (a nurse cannot name another nurse's shift), and be able to change
  // hands (`swapShiftRule`, which the lists and the approval ask too).
  if (!body.requestingAssignmentId) {
    return NextResponse.json(
      { error: "Choose the shift to swap." },
      { status: 400 },
    );
  }
  const ownAssignment = readSwapShift(body.requestingAssignmentId);
  if (!ownAssignment) {
    return NextResponse.json(
      { error: "That shift was not found." },
      { status: 404 },
    );
  }
  if (ownAssignment.staffId !== requestingStaffId) {
    return NextResponse.json(
      { error: "You can only ask to swap your own shift." },
      { status: 403 },
    );
  }
  const stopFor = swapShiftRule();
  const ownStop = stopFor(ownAssignment, requestingStaffId);
  if (ownStop) {
    return NextResponse.json(
      { error: cannotSwapText(ownStop) },
      { status: 409 },
    );
  }
  if (body.targetAssignmentId) {
    const otherAssignment = readSwapShift(body.targetAssignmentId);
    if (!otherAssignment) {
      return NextResponse.json(
        { error: "That shift was not found." },
        { status: 404 },
      );
    }
    if (!body.targetStaffId || otherAssignment.staffId !== body.targetStaffId) {
      return NextResponse.json(
        { error: "The other shift does not belong to that colleague." },
        { status: 400 },
      );
    }
    const otherStop = stopFor(otherAssignment, body.targetStaffId);
    if (otherStop) {
      return NextResponse.json(
        { error: cannotSwapText(otherStop) },
        { status: 409 },
      );
    }
    if (body.targetStaffId === requestingStaffId) {
      return NextResponse.json(
        { error: "Choose a colleague other than yourself." },
        { status: 400 },
      );
    }
  }

  // The same request may not wait twice: the same two shifts, or a second open
  // request for one shift. Asking several colleagues about one shift is allowed;
  // approving one of the requests voids the others.
  const newIsOpen = isOpenSwap({
    targetStaffId: body.targetStaffId || null,
    targetAssignmentId: body.targetAssignmentId || null,
  });
  const alreadyWaiting = db
    .select()
    .from(shiftSwapRequest)
    .where(
      and(
        eq(
          shiftSwapRequest.requestingAssignmentId,
          body.requestingAssignmentId,
        ),
        eq(shiftSwapRequest.status, "pending"),
      ),
    )
    .all()
    .some((r) =>
      newIsOpen
        ? isOpenSwap(r)
        : !isOpenSwap(r) && r.targetAssignmentId === body.targetAssignmentId,
    );
  if (alreadyWaiting) {
    return NextResponse.json(
      { error: "This swap request is already waiting for a decision." },
      { status: 409 },
    );
  }

  // A colleague without a shift of hers would be approved as an open swap, with
  // the colleague ignored.
  if (body.targetStaffId && newIsOpen) {
    const colleague = db
      .select({ firstName: staff.firstName, lastName: staff.lastName })
      .from(staff)
      .where(eq(staff.id, body.targetStaffId))
      .get();
    const whose = colleague
      ? `${colleague.firstName} ${colleague.lastName}'s`
      : "the colleague's";
    return NextResponse.json(
      {
        error: `Choose which of ${whose} shifts to swap for, or make it an open request with no colleague.`,
      },
      { status: 400 },
    );
  }

  // Asking for what the approval would refuse only sends two nurses to agree to it.
  const refusal = swapRefusal({
    requestingStaffId,
    requestingAssignmentId: body.requestingAssignmentId,
    targetStaffId: body.targetStaffId || null,
    targetAssignmentId: body.targetAssignmentId || null,
  });
  if (refusal) return NextResponse.json(refusal, { status: 422 });

  const reqStaff = db
    .select({ firstName: staff.firstName, lastName: staff.lastName })
    .from(staff)
    .where(eq(staff.id, requestingStaffId))
    .get();
  const reqAssn = db
    .select({ shiftId: assignment.shiftId })
    .from(assignment)
    .where(eq(assignment.id, body.requestingAssignmentId))
    .get();
  const reqShift = reqAssn
    ? db
        .select({ date: shift.date })
        .from(shift)
        .where(eq(shift.id, reqAssn.shiftId))
        .get()
    : null;
  const tgtStaff = body.targetStaffId
    ? db
        .select({ firstName: staff.firstName, lastName: staff.lastName })
        .from(staff)
        .where(eq(staff.id, body.targetStaffId))
        .get()
    : null;
  const tgtAssn = body.targetAssignmentId
    ? db
        .select({ shiftId: assignment.shiftId })
        .from(assignment)
        .where(eq(assignment.id, body.targetAssignmentId))
        .get()
    : null;
  const tgtShift = tgtAssn
    ? db
        .select({ date: shift.date })
        .from(shift)
        .where(eq(shift.id, tgtAssn.shiftId))
        .get()
    : null;

  const reqName = reqStaff
    ? `${reqStaff.firstName} ${reqStaff.lastName}`
    : requestingStaffId;
  const tgtName = tgtStaff
    ? `${tgtStaff.firstName} ${tgtStaff.lastName}`
    : null;

  // A nurse agrees by asking. A swap the manager enters for two nurses waits for
  // both, unless the manager says that both have agreed.
  const enteredForTwo = role !== "nurse" && !newIsOpen;
  const bothAgreed = enteredForTwo && body.bothAgreed === true;
  const today = hospitalToday();
  const validationNotes = !enteredForTwo
    ? null
    : bothAgreed
      ? withAgreement(
          withAgreement(NOBODY_AGREED_NOTE, "requester", reqName, today),
          "colleague",
          tgtName ?? body.targetStaffId,
          today,
        )
      : NOBODY_AGREED_NOTE;

  const newRequest = db
    .insert(shiftSwapRequest)
    .values({
      requestingAssignmentId: body.requestingAssignmentId,
      requestingStaffId,
      targetAssignmentId: body.targetAssignmentId || null,
      targetStaffId: body.targetStaffId || null,
      status: "pending",
      notes: body.notes || null,
      validationNotes,
    })
    .returning()
    .get();

  // Audit log: swap requested
  db.insert(exceptionLog)
    .values({
      entityType: "swap_request",
      entityId: newRequest.id,
      action: "swap_requested",
      description: tgtName
        ? `Shift swap requested by ${reqName} (${reqShift?.date ?? "?"}) ↔ ${tgtName} (${tgtShift?.date ?? "?"})`
        : `Open shift swap requested by ${reqName} (${reqShift?.date ?? "?"})`,
      newState: {
        requestingAssignmentId: body.requestingAssignmentId,
        targetAssignmentId: body.targetAssignmentId ?? null,
        notes: body.notes ?? null,
      },
      performedBy: role === "nurse" ? reqName : "nurse_manager",
    })
    .run();
  if (bothAgreed) {
    db.insert(exceptionLog)
      .values({
        entityType: "swap_request",
        entityId: newRequest.id,
        action: "updated",
        description: `Nurse manager recorded that both ${reqName} and ${tgtName} agreed to this swap`,
        newState: {
          validationNotes,
          recordedOnBehalfOf: [requestingStaffId, body.targetStaffId],
        },
        performedBy: "nurse_manager",
      })
      .run();
  }

  // Phase 3 notification: a DIRECTED swap (targetStaffId set) asks a specific
  // colleague to accept. Notify the target. Best-effort — never break the POST.
  if (bothAgreed) {
    // Each hears that her agreement was recorded, and can object.
    tellAgreementRecorded(newRequest, "requester");
    tellAgreementRecorded(newRequest, "colleague");
  } else if (role !== "nurse" && newIsOpen) {
    tellOpenRequestLogged(newRequest);
  } else if (newRequest.targetStaffId) {
    try {
      insertNotification(
        db,
        notification,
        composeSwapRequested({
          targetStaffId: newRequest.targetStaffId,
          requesterName: reqName,
          requesterShiftDate: reqShift?.date ?? null,
          targetShiftDate: tgtShift?.date ?? null,
          enteredByManager: enteredForTwo,
        }),
      );
      // Entered by the manager: the other nurse hears of it too.
      if (enteredForTwo) {
        insertNotification(
          db,
          notification,
          composeSwapProposed({
            requestingStaffId,
            colleagueName: tgtName ?? "a colleague",
            requesterShiftDate: reqShift?.date ?? null,
            targetShiftDate: tgtShift?.date ?? null,
          }),
        );
      }
    } catch (err) {
      console.error("[notify] swap_requested failed", err);
    }
  }

  return NextResponse.json(newRequest, { status: 201 });
}
