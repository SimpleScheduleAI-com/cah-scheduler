import { db } from "@/db";
import { openShift, openShiftInterest, staff } from "@/db/schema";
import { eq, and } from "drizzle-orm";
import { NextResponse } from "next/server";
import { findCandidatesForShift } from "@/lib/coverage/find-candidates";
import { handsClosed } from "@/lib/coverage/actionable-place";
import { decidePlace } from "@/lib/coverage/place-check";
import { isPracticeEntry } from "@/lib/onboarding/practice-marker";
import { logAuditEvent } from "@/lib/audit/logger";

/**
 * POST   /api/my/open-shifts/[id]/interest — raise a hand for an open shift.
 * DELETE /api/my/open-shifts/[id]/interest — withdraw a raised hand.
 *
 * Interest is NOT assignment: the manager sees raised hands on /open-shifts
 * and confirms the fill through the existing approve/fill flow — nurses never
 * self-assign (production spec P7). The server re-validates eligibility at
 * raise time so a stale board can't record a hand the engine would reject.
 */

/**
 * Why the posting takes no hands any more, or null: it still waits and its shift
 * can still be worked. Asked at once, and again with the insert, because the
 * search for candidates is awaited.
 */
function whyClosed(id: string): string | null {
  const now = db.select().from(openShift).where(eq(openShift.id, id)).get();
  if (!now) return "the request was closed";
  switch (now.status) {
    case "pending_approval":
    case "approved":
      return handsClosed(now.shiftId);
    case "filled":
      return "somebody else covers it";
    case "no_candidates":
      return "your manager is looking for cover in another way";
    default:
      return "the request was closed";
  }
}

const closedToHands = (why: string) =>
  NextResponse.json(
    { error: `This shift is not open any more: ${why}.` },
    { status: 409 },
  );

function callerIdentity(request: Request) {
  return {
    role: request.headers.get("x-user-role"),
    staffId: request.headers.get("x-staff-id"),
  };
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const { staffId } = callerIdentity(request);
  if (!staffId) {
    return NextResponse.json(
      { error: "Sign in as a nurse to raise a hand." },
      { status: 403 },
    );
  }

  const existing = db
    .select()
    .from(openShift)
    .where(eq(openShift.id, id))
    .get();
  if (!existing || isPracticeEntry(existing)) {
    return NextResponse.json(
      { error: "Open shift not found" },
      { status: 404 },
    );
  }
  const body = await request.json().catch(() => ({}));
  const closed = whyClosed(id);
  if (closed) return closedToHands(closed);
  if (existing.originalStaffId === staffId) {
    return NextResponse.json(
      { error: "This vacancy came from your own schedule." },
      { status: 409 },
    );
  }

  // Rule-eligibility gate — same engine the manager's recommendations use.
  const { candidates } = await findCandidatesForShift(
    existing.shiftId,
    existing.originalStaffId,
    Infinity,
  );
  // Agency staff may pass the rules but are booked by the manager.
  if (!candidates.some((c) => c.staffId === staffId && c.source !== "agency")) {
    // The same check, for its reasons.
    const { refusal } = decidePlace(
      existing.shiftId,
      existing.originalStaffId,
      staffId,
      { readBy: "her" },
    );
    return NextResponse.json(
      {
        error: refusal
          ? `You can't take this shift. ${refusal.reasons.join(" ")}`
          : "Agency staff are booked by the manager. Please ask your manager about this shift.",
      },
      { status: 422 },
    );
  }

  const already = db
    .select()
    .from(openShiftInterest)
    .where(
      and(
        eq(openShiftInterest.openShiftId, id),
        eq(openShiftInterest.staffId, staffId),
      ),
    )
    .get();
  if (already) {
    return NextResponse.json({ success: true, alreadyInterested: true });
  }

  const saved = db.transaction(() => {
    const why = whyClosed(id);
    if (why) return { why };
    const inserted = db
      .insert(openShiftInterest)
      .values({
        openShiftId: id,
        staffId,
        note:
          typeof body.note === "string" && body.note.trim()
            ? body.note.trim()
            : null,
      })
      .returning()
      .get();
    return { inserted };
  });
  if (!saved.inserted) return closedToHands(saved.why);
  const { inserted } = saved;

  const staffRecord = db
    .select({ firstName: staff.firstName, lastName: staff.lastName })
    .from(staff)
    .where(eq(staff.id, staffId))
    .get();
  const staffName = staffRecord
    ? `${staffRecord.firstName} ${staffRecord.lastName}`
    : staffId;

  logAuditEvent({
    entityType: "open_shift",
    entityId: id,
    action: "open_shift_interest",
    description: `${staffName} raised a hand for this open shift`,
    newState: { interestId: inserted.id, staffId },
    performedBy: staffName,
  });

  return NextResponse.json({ success: true }, { status: 201 });
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const { staffId } = callerIdentity(request);
  if (!staffId) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const existing = db
    .select()
    .from(openShiftInterest)
    .where(
      and(
        eq(openShiftInterest.openShiftId, id),
        eq(openShiftInterest.staffId, staffId),
      ),
    )
    .get();
  if (!existing) {
    return NextResponse.json({ success: true });
  }

  db.delete(openShiftInterest)
    .where(eq(openShiftInterest.id, existing.id))
    .run();

  const staffRecord = db
    .select({ firstName: staff.firstName, lastName: staff.lastName })
    .from(staff)
    .where(eq(staff.id, staffId))
    .get();
  const staffName = staffRecord
    ? `${staffRecord.firstName} ${staffRecord.lastName}`
    : staffId;

  logAuditEvent({
    entityType: "open_shift",
    entityId: id,
    action: "open_shift_interest_withdrawn",
    description: `${staffName} withdrew their hand for this open shift`,
    previousState: { interestId: existing.id, staffId },
    performedBy: staffName,
  });

  return NextResponse.json({ success: true });
}
