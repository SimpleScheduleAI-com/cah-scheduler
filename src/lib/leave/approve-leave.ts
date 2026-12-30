/**
 * "This leave becomes approved": the one function for it, used when a manager
 * approves a request and when leave is recorded as already approved.
 *
 * Every shift the nurse works in the leave dates is dealt with by the status of
 * its schedule: posted, the shift is cancelled and coverage is opened; draft,
 * the shift is only cancelled (nobody was told of it, and generating again
 * fills the place); archived, she stays (only an overtime mark can change).
 *
 * All or nothing. The candidate searches are awaited first; then one synchronous
 * transaction saves the leave and every change that follows from it, so a leave
 * is never approved with some of its shifts untouched. Messages go out after the
 * commit and never undo it.
 */
import { db } from "@/db";
import {
  assignment,
  callout,
  notification,
  openShift,
  schedule,
  shift,
  shiftDefinition,
  staff,
  type staffLeave,
  unit,
} from "@/db/schema";
import { and, eq, gte, lte } from "drizzle-orm";
import { logAuditEvent } from "@/lib/audit/logger";
import { actionablePlaces } from "@/lib/coverage/actionable-place";
import { findCandidatesForShift } from "@/lib/coverage/find-candidates";
import { syncHolidayRowsForShifts } from "@/lib/holidays/holiday-tracking";
import { LeaveRefused } from "@/lib/leave/leave-decision";
import {
  composeCalloutPosted,
  composeLeaveDecided,
  composeOpenShiftPosted,
  insertNotification,
  type NotificationDraft,
} from "@/lib/notifications/notify";
import {
  isPracticeEntry,
  markedAsPractice,
} from "@/lib/onboarding/practice-marker";
import { placeCheckFor } from "@/lib/coverage/place-check";
import { hospitalToday, shiftHasEnded } from "@/lib/date/hospital-time";
import { parseUTC } from "@/lib/date/week";
import { notCountedReason } from "@/lib/history/record-schedules";
import type { LeaveOutcome } from "@/lib/leave/leave-outcome";
import { realShifts } from "@/lib/schedules/current";
import { loadAllSchedules, type ScheduleRow } from "@/lib/schedules/current-db";
import {
  GENERATION_IN_PROGRESS_MESSAGE,
  generationBlockForLeave,
} from "@/lib/schedules/generation-status";
import { reflagOvertimeForWeeks } from "@/lib/staffing/overtime-flag";
import { isWorkingStatus } from "@/lib/staffing/working-status";
import {
  voidPendingSwaps,
  type VoidedSwap,
} from "@/lib/swap/swap-request-state";
import { tellVoidedSwaps } from "@/lib/swap/voided-swap-notices";

/** Marks a callout that an approved leave opened, not a phone call. */
export const LEAVE_CALLOUT_DETAIL =
  "Leave approved - urgent replacement needed";

type LeaveRow = typeof staffLeave.$inferSelect;

/** Best-effort: a message that cannot be written never breaks the decision. */
export function sendLeaveNotice(draft: NotificationDraft): void {
  try {
    insertNotification(db, notification, draft);
  } catch (err) {
    console.error(`[notify] ${draft.type} failed`, err);
  }
}

export function staffNameFor(staffId: string): string {
  const row = db
    .select({ firstName: staff.firstName, lastName: staff.lastName })
    .from(staff)
    .where(eq(staff.id, staffId))
    .get();
  return row ? `${row.firstName} ${row.lastName}` : staffId;
}

/** Her working shifts in these dates, in posted and draft schedules. */
function affectedShifts(staffId: string, startDate: string, endDate: string) {
  return db
    .select({
      assignmentId: assignment.id,
      status: assignment.status,
      shiftId: shift.id,
      date: shift.date,
      startTime: shiftDefinition.startTime,
      durationHours: shiftDefinition.durationHours,
      scheduleId: schedule.id,
      scheduleStatus: schedule.status,
      scheduleName: schedule.name,
      scheduleUnit: schedule.unit,
    })
    .from(assignment)
    .innerJoin(shift, eq(assignment.shiftId, shift.id))
    .innerJoin(shiftDefinition, eq(shift.shiftDefinitionId, shiftDefinition.id))
    .innerJoin(schedule, eq(assignment.scheduleId, schedule.id))
    .where(
      and(
        eq(assignment.staffId, staffId),
        gte(shift.date, startDate),
        lte(shift.date, endDate),
      ),
    )
    .all()
    .filter(
      (a) => isWorkingStatus(a.status) && a.scheduleStatus !== "archived",
    );
}
type AffectedShift = ReturnType<typeof affectedShifts>[number];

/** Only a posted shift that is still to come, or still running, is covered. */
function needsCoverage(a: AffectedShift, now: Date): boolean {
  return a.scheduleStatus === "published" && !shiftHasEnded(a, now);
}

/** What the awaited part finds out about one shift that needs coverage. */
interface CoveragePlan {
  daysUntilShift: number;
  /** Inside the unit's callout threshold: a callout, else an open shift. */
  isUrgent: boolean;
  /** Null for a shift with less than a full day to go: nobody is searched or told. */
  search: Awaited<ReturnType<typeof findCandidatesForShift>> | null;
  /** False when another schedule replaced this one: nobody is told to come. */
  isReal: boolean;
  /** Named before the insert so the notifications can point at the posting. */
  openShiftId: string;
  shiftLabel: string;
  unitName: string;
}

async function planCoverage(
  a: AffectedShift,
  staffId: string,
  now: Date,
): Promise<CoveragePlan> {
  const daysUntilShift =
    (parseUTC(a.date).getTime() - parseUTC(hospitalToday(now)).getTime()) /
    (1000 * 60 * 60 * 24);
  const threshold =
    db
      .select({ days: unit.calloutThresholdDays })
      .from(unit)
      .where(eq(unit.name, a.scheduleUnit))
      .get()?.days ?? 7;
  const isUrgent = daysUntilShift <= threshold;
  const definition = db
    .select({
      name: shiftDefinition.name,
      shiftType: shiftDefinition.shiftType,
      unit: shiftDefinition.unit,
    })
    .from(shiftDefinition)
    .innerJoin(shift, eq(shift.shiftDefinitionId, shiftDefinition.id))
    .where(eq(shift.id, a.shiftId))
    .get();
  return {
    daysUntilShift,
    isUrgent,
    // An urgent callout is still announced with at least one full day to go: a
    // nurse should hear that a shift in 4-5 days is vacant even while the
    // manager works the escalation chain. Same-day, the manager is on the phone
    // and a board notification is noise.
    // Full list (Infinity): every rule-eligible nurse is told; the manager's
    // stored recommendations stay top-3 via the slice at the insert.
    search:
      !isUrgent || daysUntilShift >= 1
        ? await findCandidatesForShift(a.shiftId, staffId, Infinity)
        : null,
    isReal: actionablePlaces().forNurses(a),
    openShiftId: crypto.randomUUID(),
    shiftLabel: definition?.name ?? definition?.shiftType ?? "Shift",
    unitName: definition?.unit ?? a.scheduleUnit,
  };
}

/** Opens a callout or an open shift for a cancelled posted shift, with its audit row. */
function openCoverage(
  a: AffectedShift,
  plan: CoveragePlan,
  staffId: string,
  staffName: string,
  practice: boolean,
): void {
  const detail = (text: string) => (practice ? markedAsPractice(text) : text);
  if (plan.isUrgent) {
    const created = db
      .insert(callout)
      .values({
        assignmentId: a.assignmentId,
        staffId,
        shiftId: a.shiftId,
        reason: "other",
        reasonDetail: detail(LEAVE_CALLOUT_DETAIL),
        status: "open",
      })
      .returning()
      .get();
    logAuditEvent({
      entityType: "callout",
      entityId: created.id,
      action: "callout_logged",
      description: `Callout created due to approved leave for ${staffName}, shift on ${a.date}`,
      previousState: { assignmentStatus: a.status },
      performedBy: "system",
    });
    return;
  }

  const { candidates, escalationStepsChecked } = plan.search!;
  const ownStaff = candidates.filter((c) => c.source !== "agency").length;
  const status = ownStaff > 0 ? "pending_approval" : "no_candidates";
  db.insert(openShift)
    .values({
      id: plan.openShiftId,
      shiftId: a.shiftId,
      originalStaffId: staffId,
      originalAssignmentId: a.assignmentId,
      reason: "leave_approved",
      // Not who was found: that changes, and the page asks again each time.
      reasonDetail: detail("Leave approved"),
      status,
      priority: plan.daysUntilShift > 14 ? "low" : "normal",
      recommendations: candidates.slice(0, 3),
      escalationStepsChecked,
    })
    .run();
  logAuditEvent({
    entityType: "open_shift",
    entityId: plan.openShiftId,
    action: "open_shift_created",
    description: `Coverage request created for shift on ${a.date}. At that time ${ownStaff === 0 ? "none" : ownStaff} of your staff could take it.`,
    previousState: { assignmentStatus: a.status },
    newState: {
      candidates: candidates.map((c) => ({
        staffId: c.staffId,
        name: c.staffName,
        source: c.source,
      })),
      escalationStepsChecked,
    },
    performedBy: "system",
  });
}

/**
 * The candidates were looked up before the transaction. One whose own leave was
 * approved since, or who took another shift, may no longer take this one: asked
 * again here with the save check, so she is neither recommended nor told.
 */
function dropUnavailable(
  a: AffectedShift,
  plan: CoveragePlan,
  staffId: string,
): void {
  if (!plan.search) return;
  const place = placeCheckFor(a.shiftId, staffId);
  plan.search.candidates = plan.search.candidates.filter(
    (c) => c.staffId === "agency" || place?.check(c.staffId).allowed,
  );
}

/**
 * Cancels one shift and does what follows from it; returns the waiting swaps it
 * denied. Runs inside the transaction.
 */
function cancelForLeave(
  a: AffectedShift,
  plan: CoveragePlan | null,
  staffId: string,
  staffName: string,
  practice: boolean,
): VoidedSwap[] {
  db.update(assignment)
    .set({ status: "cancelled", updatedAt: new Date().toISOString() })
    .where(eq(assignment.id, a.assignmentId))
    .run();

  // A waiting swap for this shift could otherwise be approved later and move a
  // cancelled assignment. Practice leave does not deny a real request: it cannot
  // be approved while the shift is off, and can again once practice is removed.
  const voided = practice
    ? []
    : voidPendingSwaps({
        assignmentIds: [a.assignmentId],
        denialReason: `Assignment cancelled due to approved leave for ${staffName}`,
        auditDescription: `Swap request automatically denied — assignment on ${a.date} was cancelled by approved leave for ${staffName}`,
      });

  if (plan) {
    dropUnavailable(a, plan, staffId);
    openCoverage(a, plan, staffId, staffName, practice);
    return voided;
  }
  logAuditEvent({
    entityType: "assignment",
    entityId: a.assignmentId,
    action: "assignment_cancelled_for_leave",
    description:
      a.scheduleStatus === "draft"
        ? `Shift on ${a.date} in the draft schedule ${a.scheduleName} cancelled due to approved leave for ${staffName}`
        : `Shift on ${a.date} cancelled due to approved leave for ${staffName}. The shift was already over, so no replacement was asked for`,
    previousState: { status: a.status },
    newState: { status: "cancelled" },
    performedBy: "system",
  });
  return voided;
}

/** Tells every nurse who could take the shift that it is open. */
function announce(a: AffectedShift, plan: CoveragePlan, staffId: string): void {
  if (!plan.isReal) return;
  for (const c of plan.search?.candidates ?? []) {
    // Agency staff are booked by the manager, not asked.
    if (c.source === "agency" || c.staffId === staffId) continue;
    const about = {
      staffId: c.staffId,
      date: a.date,
      shiftLabel: plan.shiftLabel,
      unit: plan.unitName,
    };
    sendLeaveNotice(
      plan.isUrgent
        ? composeCalloutPosted({
            ...about,
            daysUntilShift: plan.daysUntilShift,
          })
        : composeOpenShiftPosted({ ...about, openShiftId: plan.openShiftId }),
    );
  }
}

/** The shifts taken out of drafts, per draft; apart where the draft is not the real schedule. */
function draftsOf(
  removed: AffectedShift[],
  /** As they were before the leave took her shifts out. */
  schedules: ScheduleRow[],
  now: Date,
): LeaveOutcome["drafts"] {
  const { waits } = realShifts(schedules);
  const isReal = (a: AffectedShift) =>
    waits({ ...a, isOver: shiftHasEnded(a, now) });
  return [...new Set(removed.map((a) => a.scheduleId))].flatMap((id) => {
    const own = removed.filter((a) => a.scheduleId === id);
    const real = own.filter(isReal);
    const draft = { name: own[0].scheduleName };
    const rest = own.length - real.length;
    const why =
      rest > 0
        ? notCountedReason(
            schedules,
            schedules.find((s) => s.id === id)!,
          )
        : null;
    return [
      ...(real.length > 0 ? [{ ...draft, shifts: real.length }] : []),
      ...(rest > 0
        ? [
            {
              ...draft,
              shifts: rest,
              notCounted: why ?? "another schedule covers it",
            },
          ]
        : []),
    ];
  });
}

/**
 * Approves a leave and settles every shift it touches, or throws and changes
 * nothing (`leaveErrorResponse` turns the error into the answer).
 *
 * `save` runs first inside the transaction and writes the approved row. It must
 * check there, not before, that the leave may still be approved: other requests
 * can run while the candidate searches are awaited.
 */
export async function approveLeave(params: {
  staffId: string;
  startDate: string;
  endDate: string;
  performedBy: string | undefined;
  /** For the audit entry: "pending", or null for leave recorded as approved. */
  previousStatus: "pending" | null;
  save: () => LeaveRow;
}): Promise<LeaveRow & { outcome: LeaveOutcome }> {
  const { staffId } = params;
  const now = new Date();
  const staffName = staffNameFor(staffId);

  const plans = new Map<string, CoveragePlan>();
  for (const a of affectedShifts(staffId, params.startDate, params.endDate)) {
    if (needsCoverage(a, now))
      plans.set(a.assignmentId, await planCoverage(a, staffId, now));
  }

  const { leave, shifts, voided, schedules } = db.transaction(() => {
    const leave = params.save();
    const practice = isPracticeEntry(leave);
    // Refused while a schedule that holds one of her shifts is being generated:
    // the run would rewrite what is cancelled here.
    if (generationBlockForLeave(staffId, leave.startDate, leave.endDate))
      throw new LeaveRefused(GENERATION_IN_PROGRESS_MESSAGE);

    logAuditEvent({
      entityType: "leave",
      entityId: leave.id,
      action: "leave_approved",
      description: `Leave approved for ${staffName} (${leave.leaveType}, ${leave.startDate} to ${leave.endDate})`,
      previousState: params.previousStatus
        ? { status: params.previousStatus }
        : undefined,
      newState: { status: "approved" },
      performedBy: params.performedBy,
    });

    const affected = affectedShifts(staffId, leave.startDate, leave.endDate);
    const shifts = affected.map((a) => ({
      a,
      plan: needsCoverage(a, now) ? plans.get(a.assignmentId) : null,
    }));
    const schedules = affected.some((a) => a.scheduleStatus === "draft")
      ? loadAllSchedules()
      : [];
    const voided: VoidedSwap[] = [];
    for (const { a, plan } of shifts) {
      if (plan === undefined)
        throw new LeaveRefused(
          `${staffName}'s shifts changed while the leave was being saved. Nothing was changed. Please try again.`,
        );
      voided.push(...cancelForLeave(a, plan, staffId, staffName, practice));
    }
    // On leave = not working the holiday = no holiday credit.
    syncHolidayRowsForShifts(shifts.map(({ a }) => a.shiftId));
    // Fewer hours that week: a shift she keeps may no longer be overtime.
    reflagOvertimeForWeeks(
      [staffId],
      shifts.map(({ a }) => a.date),
    );
    return { leave, shifts, voided, schedules };
  });

  const inDrafts = shifts.flatMap(({ a }) =>
    a.scheduleStatus === "draft" ? [a] : [],
  );
  const covered = shifts.filter(({ plan }) => plan).length;
  const outcome: LeaveOutcome = {
    coverRequested: covered,
    drafts: draftsOf(inDrafts, schedules, now),
    alreadyOver: shifts.length - inDrafts.length - covered,
  };

  // Practice mode: no nurse asked for this leave, and nobody is asked to cover it.
  if (isPracticeEntry(leave)) return { ...leave, outcome };
  sendLeaveNotice(
    composeLeaveDecided({
      staffId,
      outcome: "approved",
      startDate: leave.startDate,
      endDate: leave.endDate,
    }),
  );
  for (const { a, plan } of shifts) if (plan) announce(a, plan, staffId);
  tellVoidedSwaps(voided, "one of its shifts was cancelled");
  return { ...leave, outcome };
}
