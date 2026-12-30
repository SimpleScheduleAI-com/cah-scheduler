/**
 * What practice mode made and what followed from it, read from the database: for
 * the panel (GET /api/practice-examples) and for the removal. A row is a practice
 * one by its own text (`isPracticeEntry`). Before 1.41.10 approving a practice
 * leave did not mark the callout or open shift that followed; those are found
 * through the leave and the change log.
 */
import { db } from "@/db";
import {
  assignment,
  callout,
  exceptionLog,
  openShift,
  schedule,
  shift,
  shiftSwapRequest,
  staff,
  staffLeave,
  unit,
} from "@/db/schema";
import { and, desc, eq, gte, inArray, like, lte, or, sql } from "drizzle-orm";
import { LEAVE_CALLOUT_DETAIL } from "@/lib/leave/approve-leave";
import { takenOffBy } from "@/lib/leave/cancel-leave";
import type { PracticeSkip } from "@/lib/onboarding/guide";
import {
  PRACTICE_MARKER,
  isPracticeEntry,
  stripPracticeMarker,
} from "@/lib/onboarding/practice-marker";
import { logPosition } from "@/lib/schedules/put-back";
import { swapRefusal } from "@/lib/swap/swap-check";
import { swapRequestProblem } from "@/lib/swap/swap-request-state";

// The marker is what everything matches on; the rest is the lesson.
export const LEAVE_A_NOTE =
  "[PRACTICE] Short-notice — approve me and watch the Callouts page";
export const LEAVE_B_NOTE =
  "[PRACTICE] Planned leave — approve me and watch Open Shifts";
export const SWAP_NOTE =
  "[PRACTICE] Two nurses want to trade — approve or deny";
export const SICK_CALL_DETAIL =
  "[PRACTICE] Called in sick for a coming shift. Open it and choose who covers.";

/** The change log's line for a start; its new state holds the `PracticeRun`. */
export const STARTED = "Practice mode started";

const MARKED = `%${PRACTICE_MARKER}%`;
const DEFAULT_THRESHOLD_DAYS = 7;

export type LeaveRow = typeof staffLeave.$inferSelect;
type SwapRow = typeof shiftSwapRequest.$inferSelect;
type AssignmentRow = typeof assignment.$inferSelect;

/** What the start knew and no practice row can hold. */
export interface PracticeRun {
  /** The steps that have no example, and why. */
  skipped: PracticeSkip[];
  /** How each nurse of the practice swap came on the shift, by assignment id. */
  sources: Record<string, AssignmentRow["assignmentSource"]>;
}

export function lastPracticeRun(): PracticeRun & {
  /** Where the start stands in the change log; null when the log has none. */
  startedAt: number | null;
} {
  const start = db
    .select({ state: exceptionLog.newState, row: sql<number>`rowid` })
    .from(exceptionLog)
    .where(
      and(
        eq(exceptionLog.entityType, "schedule"),
        eq(exceptionLog.action, "updated"),
        like(exceptionLog.description, `${STARTED}%`),
      ),
    )
    .orderBy(desc(sql`rowid`))
    .limit(1)
    .get();
  const state = start?.state as Partial<PracticeRun> | null | undefined;
  return {
    skipped: state?.skipped ?? [],
    sources: state?.sources ?? {},
    startedAt: start?.row ?? null,
  };
}

/** Within how many days of a shift the unit sends approved leave to Callouts. */
export function calloutThreshold(unitName: string | null): number {
  if (!unitName) return DEFAULT_THRESHOLD_DAYS;
  return (
    db
      .select({ days: unit.calloutThresholdDays })
      .from(unit)
      .where(eq(unit.name, unitName))
      .get()?.days ?? DEFAULT_THRESHOLD_DAYS
  );
}

export const practiceLeaves = (): LeaveRow[] =>
  db
    .select()
    .from(staffLeave)
    .where(or(like(staffLeave.notes, MARKED), like(staffLeave.reason, MARKED)))
    .all();

export const practiceSwaps = () =>
  db
    .select()
    .from(shiftSwapRequest)
    .where(like(shiftSwapRequest.notes, MARKED))
    .all();

/** The nurse's records in the leave's dates, whatever their status. */
function recordsIn(leave: LeaveRow) {
  return db
    .select({ row: assignment, date: shift.date, unit: schedule.unit })
    .from(assignment)
    .innerJoin(shift, eq(assignment.shiftId, shift.id))
    .innerJoin(schedule, eq(assignment.scheduleId, schedule.id))
    .where(
      and(
        eq(assignment.staffId, leave.staffId),
        gte(shift.date, leave.startDate),
        lte(shift.date, leave.endDate),
      ),
    )
    .all();
}

/** The records a practice leave took off their shift, with where in the change log. */
export function takenOffByPractice(): { row: AssignmentRow; since: number }[] {
  return practiceLeaves().flatMap((leave) => {
    const approvedAt = logPosition(leave.id, "leave_approved");
    if (approvedAt === 0) return [];
    return recordsIn(leave).flatMap(({ row }) => {
      const taken = takenOffBy(row.id, approvedAt);
      return taken ? [{ row, since: taken.since }] : [];
    });
  });
}

export function practiceCallouts(): (typeof callout.$inferSelect)[] {
  const off = new Map(takenOffByPractice().map((t) => [t.row.id, t.since]));
  return db
    .select()
    .from(callout)
    .where(
      or(
        like(callout.reasonDetail, MARKED),
        inArray(callout.assignmentId, [...off.keys()]),
      ),
    )
    .all()
    .filter(
      (c) =>
        isPracticeEntry(c) ||
        (c.reasonDetail === LEAVE_CALLOUT_DETAIL &&
          logPosition(c.id, "callout_logged") >= off.get(c.assignmentId)!),
    );
}

export function practiceOpenShifts(): (typeof openShift.$inferSelect)[] {
  const off = new Map(takenOffByPractice().map((t) => [t.row.id, t.since]));
  return db
    .select()
    .from(openShift)
    .where(
      or(
        like(openShift.reasonDetail, MARKED),
        inArray(openShift.originalAssignmentId, [...off.keys()]),
      ),
    )
    .all()
    .filter(
      (o) =>
        isPracticeEntry(o) ||
        (o.reason === "leave_approved" &&
          logPosition(o.id, "open_shift_created") >=
            off.get(o.originalAssignmentId ?? "")!),
    );
}

export const practiceExists = (): boolean =>
  practiceLeaves().length > 0 ||
  practiceSwaps().length > 0 ||
  practiceCallouts().length > 0;

function nameOf(staffId: string | null): string | null {
  const s = staffId
    ? db
        .select({ firstName: staff.firstName, lastName: staff.lastName })
        .from(staff)
        .where(eq(staff.id, staffId))
        .get()
    : null;
  return s ? `${s.firstName} ${s.lastName}` : null;
}

/** Why the pending practice swap could not be approved now, by the approval's own checks. */
function swapBlock(swap: SwapRow): "rule" | "changed" | null {
  if (swap.status !== "pending") return null;
  if (swapRequestProblem(swap.id)) return "changed";
  return swapRefusal(swap) ? "rule" : null;
}

/** The practice chain as the panel and the step texts need it. */
export function practiceStatus() {
  const leaves = practiceLeaves();
  const leaveItem = (note: string) => {
    const l = leaves.find((x) => x.notes === note || x.reason === note);
    return l
      ? {
          id: l.id,
          status: l.status,
          staffName: nameOf(l.staffId),
          date: l.startDate,
          thresholdDays: calloutThreshold(recordsIn(l)[0]?.unit ?? null),
        }
      : null;
  };
  const swap = practiceSwaps()[0];
  const call = practiceCallouts()[0];
  const open = practiceOpenShifts()[0];
  const callShift = call
    ? db
        .select({ date: shift.date, unit: schedule.unit })
        .from(shift)
        .innerJoin(schedule, eq(shift.scheduleId, schedule.id))
        .where(eq(shift.id, call.shiftId))
        .get()
    : null;
  const active = practiceExists();
  return {
    active,
    items: {
      leaveA: leaveItem(LEAVE_A_NOTE),
      leaveB: leaveItem(LEAVE_B_NOTE),
      swap: swap
        ? {
            id: swap.id,
            status: swap.status,
            requestingName: nameOf(swap.requestingStaffId),
            targetName: nameOf(swap.targetStaffId),
            blocked: swapBlock(swap),
          }
        : null,
      generatedCallout: call
        ? {
            id: call.id,
            status: call.status,
            /** Logged as a sick call, not opened by the practice leave. */
            direct:
              stripPracticeMarker(call.reasonDetail) !== LEAVE_CALLOUT_DETAIL,
            staffName: nameOf(call.staffId),
            date: callShift?.date ?? null,
            thresholdDays: calloutThreshold(callShift?.unit ?? null),
          }
        : null,
      generatedOpenShift: open ? { id: open.id, status: open.status } : null,
    },
    skipped: active ? lastPracticeRun().skipped : [],
  };
}
