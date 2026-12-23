/**
 * "This leave becomes approved": the one function for it, used when a manager
 * approves a request and when leave is recorded as already approved.
 *
 * Every shift the nurse works in the leave dates is dealt with by the status of
 * its schedule: posted, the shift is cancelled and coverage is opened; draft,
 * the shift is only cancelled (nobody was told of it, and generating again
 * fills the place); archived, nothing.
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
import { localToday } from "@/lib/schedules/current";
import {
  GENERATION_IN_PROGRESS_MESSAGE,
  generationBlockForLeave,
} from "@/lib/schedules/generation-status";
import { reflagOvertimeForWeeks } from "@/lib/staffing/overtime-flag";
import { isWorkingStatus } from "@/lib/staffing/working-status";
import { voidPendingSwaps } from "@/lib/swap/swap-request-state";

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

/**
 * Whether a shift's date is over at the hospital. The server may run on UTC,
 * where an evening in Texas is already tomorrow: a nurse calling in at 7 pm for
 * tonight still needs cover. So the date must be over on the server's clock and
 * in Texas (US Central) both.
 */
export function shiftDateHasPassed(date: string, now: Date): boolean {
  const texasToday = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Chicago",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  return date < localToday(now) && date < texasToday;
}

/** Her working shifts in these dates, in posted and draft schedules. */
function affectedShifts(staffId: string, startDate: string, endDate: string) {
  return db
    .select({
      assignmentId: assignment.id,
      status: assignment.status,
      shiftId: shift.id,
      date: shift.date,
      scheduleStatus: schedule.status,
      scheduleName: schedule.name,
      scheduleUnit: schedule.unit,
    })
    .from(assignment)
    .innerJoin(shift, eq(assignment.shiftId, shift.id))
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

/** Only a posted shift that is still to come (or today's) is covered. */
function needsCoverage(a: AffectedShift, now: Date): boolean {
  return a.scheduleStatus === "published" && !shiftDateHasPassed(a.date, now);
}

/** What the awaited part finds out about one shift that needs coverage. */
interface CoveragePlan {
  daysUntilShift: number;
  /** Inside the unit's callout threshold: a callout, else an open shift. */
  isUrgent: boolean;
  /** Null for a shift with less than a full day to go: nobody is searched or told. */
  search: Awaited<ReturnType<typeof findCandidatesForShift>> | null;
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
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const daysUntilShift = Math.ceil(
    (new Date(a.date + "T00:00:00").getTime() - today.getTime()) /
      (1000 * 60 * 60 * 24),
  );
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
): void {
  if (plan.isUrgent) {
    const created = db
      .insert(callout)
      .values({
        assignmentId: a.assignmentId,
        staffId,
        shiftId: a.shiftId,
        reason: "other",
        reasonDetail: "Leave approved - urgent replacement needed",
        status: "open",
      })
      .returning()
      .get();
    logAuditEvent({
      entityType: "callout",
      entityId: created.id,
      action: "callout_logged",
      description: `Callout created due to approved leave for ${staffName}, shift on ${a.date}`,
      performedBy: "system",
    });
    return;
  }

  const { candidates, escalationStepsChecked } = plan.search!;
  const status = candidates.some((c) => c.staffId !== "agency")
    ? "pending_approval"
    : "no_candidates";
  db.insert(openShift)
    .values({
      id: plan.openShiftId,
      shiftId: a.shiftId,
      originalStaffId: staffId,
      originalAssignmentId: a.assignmentId,
      reason: "leave_approved",
      reasonDetail: `Leave approved - ${candidates.length > 0 ? "replacement candidates found" : "no candidates available"}`,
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
    description: `Coverage request created for shift on ${a.date}. Found ${candidates.length} candidate(s). Status: ${status}`,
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

/** Cancels one shift and does what follows from it. Runs inside the transaction. */
function cancelForLeave(
  a: AffectedShift,
  plan: CoveragePlan | null,
  staffId: string,
  staffName: string,
): void {
  db.update(assignment)
    .set({ status: "cancelled", updatedAt: new Date().toISOString() })
    .where(eq(assignment.id, a.assignmentId))
    .run();

  // A waiting swap for this shift could otherwise be approved later and move a
  // cancelled assignment.
  voidPendingSwaps({
    assignmentIds: [a.assignmentId],
    denialReason: `Assignment cancelled due to approved leave for ${staffName}`,
    auditDescription: `Swap request automatically denied — assignment on ${a.date} was cancelled by approved leave for ${staffName}`,
  });

  if (plan) {
    openCoverage(a, plan, staffId, staffName);
    return;
  }
  logAuditEvent({
    entityType: "assignment",
    entityId: a.assignmentId,
    action: "assignment_cancelled_for_leave",
    description:
      a.scheduleStatus === "draft"
        ? `Shift on ${a.date} in the draft schedule ${a.scheduleName} cancelled due to approved leave for ${staffName}`
        : `Shift on ${a.date} cancelled due to approved leave for ${staffName}. The date has passed, so no replacement was asked for`,
    previousState: { status: a.status },
    newState: { status: "cancelled" },
    performedBy: "system",
  });
}

/** Tells every nurse who could take the shift that it is open. */
function announce(a: AffectedShift, plan: CoveragePlan, staffId: string): void {
  for (const c of plan.search?.candidates ?? []) {
    // Agency rows are placeholders, not staff to notify.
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
}): Promise<LeaveRow> {
  const { staffId } = params;
  const now = new Date();
  const staffName = staffNameFor(staffId);

  const plans = new Map<string, CoveragePlan>();
  for (const a of affectedShifts(staffId, params.startDate, params.endDate)) {
    if (needsCoverage(a, now))
      plans.set(a.assignmentId, await planCoverage(a, staffId, now));
  }

  const { leave, shifts } = db.transaction(() => {
    const leave = params.save();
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

    const shifts = affectedShifts(staffId, leave.startDate, leave.endDate).map(
      (a) => ({
        a,
        plan: needsCoverage(a, now) ? plans.get(a.assignmentId) : null,
      }),
    );
    for (const { a, plan } of shifts) {
      if (plan === undefined)
        throw new LeaveRefused(
          `${staffName}'s shifts changed while the leave was being saved. Nothing was changed. Please try again.`,
        );
      cancelForLeave(a, plan, staffId, staffName);
    }
    // On leave = not working the holiday = no holiday credit.
    syncHolidayRowsForShifts(shifts.map(({ a }) => a.shiftId));
    // Fewer hours that week: a shift she keeps may no longer be overtime.
    reflagOvertimeForWeeks(
      [staffId],
      shifts.map(({ a }) => a.date),
    );
    return { leave, shifts };
  });

  sendLeaveNotice(
    composeLeaveDecided({
      staffId,
      outcome: "approved",
      startDate: leave.startDate,
      endDate: leave.endDate,
    }),
  );
  for (const { a, plan } of shifts) if (plan) announce(a, plan, staffId);
  return leave;
}
