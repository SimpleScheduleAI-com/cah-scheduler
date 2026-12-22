/**
 * Tells nurses how an open shift ended: who was picked, and that everyone else
 * who knew about it need not wait. Called by the open-shift route after its
 * own writes have succeeded; it only adds notifications.
 */
import { db } from "@/db";
import {
  notification,
  openShift,
  openShiftInterest,
  shift,
  shiftDefinition,
  staff,
} from "@/db/schema";
import { and, eq, gte, inArray, or } from "drizzle-orm";
import {
  composeOpenShiftDecided,
  composeOpenShiftPosted,
  insertNotification,
  openShiftPostedHref,
  type OpenShiftOutcome,
} from "@/lib/notifications/notify";

type Posting = typeof openShift.$inferSelect;

/** Both stored formats (ISO, and SQLite's "YYYY-MM-DD HH:MM:SS" in UTC) as ms. */
function toMillis(stamp: string): number {
  return Date.parse(
    stamp.includes("T") ? stamp : `${stamp.replace(" ", "T")}Z`,
  );
}

/**
 * The staff who got an "open shift posted" notification for this posting, read
 * from the notifications themselves: eligibility is not recomputed, because it
 * drifts as the week fills up. Postings made since 1.31.0 are found by the link
 * on the notification; older ones carry the plain "/my" link, so they are
 * matched on the exact text written for this shift.
 */
function staffToldAbout(
  posting: Posting,
  shiftInfo: { date: string; shiftLabel: string; unit: string },
): string[] {
  const postedText = composeOpenShiftPosted({
    staffId: "",
    openShiftId: posting.id,
    ...shiftInfo,
  }).body!;
  return db
    .select({ staffId: notification.staffId })
    .from(notification)
    .where(
      and(
        eq(notification.type, "open_shift_posted"),
        or(
          eq(notification.href, openShiftPostedHref(posting.id)),
          and(
            eq(notification.href, "/my"),
            eq(notification.body, postedText),
            gte(notification.createdAt, posting.createdAt),
          ),
        ),
      ),
    )
    .all()
    .map((r) => r.staffId);
}

/**
 * `posting` is the open-shift row as it was BEFORE this decision. When it had
 * already been decided (agency chosen and a nurse found afterwards, or the same
 * request sent twice), the others were told then: only a newly assigned nurse
 * and anyone who raised a hand since are told now.
 *
 * Best-effort: never throws, so a failed notification cannot fail the fill.
 */
export function notifyOpenShiftDecided(
  posting: Posting,
  outcome: OpenShiftOutcome,
  assignedStaffId: string | null,
): void {
  try {
    const row = db
      .select({
        date: shift.date,
        name: shiftDefinition.name,
        unit: shiftDefinition.unit,
      })
      .from(shift)
      .innerJoin(
        shiftDefinition,
        eq(shift.shiftDefinitionId, shiftDefinition.id),
      )
      .where(eq(shift.id, posting.shiftId))
      .get();
    if (!row) return;
    const shiftInfo = { date: row.date, shiftLabel: row.name, unit: row.unit };

    const decidedBefore =
      posting.status === "approved" ||
      posting.status === "filled" ||
      posting.status === "cancelled";
    const lastDecision = posting.approvedAt ? toMillis(posting.approvedAt) : 0;
    const raisedHandStaffIds = db
      .select({
        staffId: openShiftInterest.staffId,
        createdAt: openShiftInterest.createdAt,
      })
      .from(openShiftInterest)
      .where(eq(openShiftInterest.openShiftId, posting.id))
      .all()
      .filter(
        (r) =>
          !decidedBefore ||
          // Only an agency-approved posting still takes hands.
          (posting.status === "approved" &&
            toMillis(r.createdAt) > lastDecision),
      )
      .map((r) => r.staffId);

    const alreadyPicked =
      posting.status === "filled" &&
      posting.filledByStaffId === assignedStaffId;
    const drafts = composeOpenShiftDecided({
      outcome,
      assignedStaffId: alreadyPicked ? null : assignedStaffId,
      originalStaffId: posting.originalStaffId,
      toldStaffIds: decidedBefore ? [] : staffToldAbout(posting, shiftInfo),
      raisedHandStaffIds,
      ...shiftInfo,
    });
    if (drafts.length === 0) return;

    // Only real, active staff: the agency placeholder has no staff row.
    const active = new Set(
      db
        .select({ id: staff.id })
        .from(staff)
        .where(
          and(
            inArray(
              staff.id,
              drafts.map((d) => d.staffId),
            ),
            eq(staff.isActive, true),
          ),
        )
        .all()
        .map((r) => r.id),
    );
    for (const draft of drafts) {
      if (active.has(draft.staffId)) {
        insertNotification(db, notification, draft);
      }
    }
  } catch (err) {
    console.error("[notify] open_shift_decided failed", err);
  }
}
