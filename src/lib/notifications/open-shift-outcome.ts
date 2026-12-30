/**
 * What nurses see once an open shift is decided. The nurse assigned to it and
 * those who raised a hand get a message (`notifyOpenShiftDecided`, called by the
 * open-shift route after its own writes have succeeded; it only adds
 * notifications). For everyone, the earlier "Open shift you could pick up"
 * notice stops showing (`withoutClosedOpenShifts`, applied when a nurse's
 * notifications are read).
 */
import { datesInWords } from "@/lib/date/display";
import { db } from "@/db";
import {
  notification,
  openShift,
  openShiftInterest,
  shift,
  shiftDefinition,
  staff,
} from "@/db/schema";
import { and, eq, inArray } from "drizzle-orm";
import { actionablePlaces } from "@/lib/coverage/actionable-place";
import {
  STILL_OPEN_STATUSES,
  stillNeedsNurse,
} from "@/lib/coverage/open-shift-status";
import {
  composeOpenShiftDecided,
  composeOpenShiftPosted,
  insertNotification,
  type OpenShiftOutcome,
} from "@/lib/notifications/notify";
import { isPracticeEntry } from "@/lib/onboarding/practice-marker";

type Posting = typeof openShift.$inferSelect;

/** Both stored formats (ISO, and SQLite's "YYYY-MM-DD HH:MM:SS" in UTC) as ms. */
function toMillis(stamp: string): number {
  return Date.parse(
    stamp.includes("T") ? stamp : `${stamp.replace(" ", "T")}Z`,
  );
}

/**
 * `rows` without the "open shift posted" notices whose posting is filled,
 * cancelled or deleted, or whose shift has started or is in a schedule that was archived
 * or replaced (as on the board, `forNurses`). Worked out from the posting each time instead
 * of marking or deleting the notices, so there is no second record that can
 * disagree with the posting.
 *
 * Notices written since 1.31.0 name their posting in the link. Older ones carry
 * the plain "/my" link: they are matched on the exact text written for the
 * shift, and only to a posting that already existed when they were written, so
 * an old notice does not come back when the same shift is posted again.
 */
export function withoutClosedOpenShifts<
  T extends Pick<
    typeof notification.$inferSelect,
    "type" | "href" | "body" | "createdAt"
  >,
>(rows: T[]): T[] {
  if (!rows.some((r) => r.type === "open_shift_posted")) return rows;
  const { forNurses } = actionablePlaces();
  const open = db
    .select({
      id: openShift.id,
      createdAt: openShift.createdAt,
      date: shift.date,
      scheduleId: shift.scheduleId,
      startTime: shiftDefinition.startTime,
      durationHours: shiftDefinition.durationHours,
      shiftLabel: shiftDefinition.name,
      unit: shiftDefinition.unit,
    })
    .from(openShift)
    .innerJoin(shift, eq(openShift.shiftId, shift.id))
    .innerJoin(shiftDefinition, eq(shift.shiftDefinitionId, shiftDefinition.id))
    .where(inArray(openShift.status, [...STILL_OPEN_STATUSES]))
    .all()
    .filter(forNurses)
    .map((p) => ({
      createdAt: toMillis(p.createdAt),
      notice: composeOpenShiftPosted({ staffId: "", openShiftId: p.id, ...p }),
    }));
  return rows.filter(
    (r) =>
      r.type !== "open_shift_posted" ||
      open.some(
        (p) =>
          r.href === p.notice.href ||
          (r.href === "/my" &&
            datesInWords(r.body ?? "") === p.notice.body &&
            toMillis(r.createdAt) >= p.createdAt),
      ),
  );
}

/**
 * `posting` is the open-shift row as it was BEFORE this decision. When it had
 * already been filled or cancelled (the same request sent twice), the volunteers
 * were told then. An agency request tells nobody, so they are told when the shift
 * is filled or cancelled after it.
 *
 * Nobody is told of a practice posting.
 *
 * Best-effort: never throws, so a failed notification cannot fail the fill.
 */
export function notifyOpenShiftDecided(
  posting: Posting,
  outcome: OpenShiftOutcome,
  assignedStaffId: string | null,
): void {
  if (isPracticeEntry(posting)) return;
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

    const raisedHandStaffIds = stillNeedsNurse(posting.status)
      ? db
          .select({ staffId: openShiftInterest.staffId })
          .from(openShiftInterest)
          .where(eq(openShiftInterest.openShiftId, posting.id))
          .all()
          .map((r) => r.staffId)
      : [];

    const alreadyPicked =
      posting.status === "filled" &&
      posting.filledByStaffId === assignedStaffId;
    const drafts = composeOpenShiftDecided({
      outcome,
      assignedStaffId: alreadyPicked ? null : assignedStaffId,
      originalStaffId: posting.originalStaffId,
      raisedHandStaffIds,
      date: row.date,
      shiftLabel: row.name,
      unit: row.unit,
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
