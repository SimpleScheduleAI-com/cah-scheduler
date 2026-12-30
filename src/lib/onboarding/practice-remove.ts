/**
 * Removes practice mode: the published schedule is as it was before it. Whatever
 * the examples changed is undone: replacements come off, the nurses who left are
 * back, the approved swap is traded back, and overtime marks and holiday credit
 * are set again for everybody who was moved. The change log keeps everything.
 *
 * Left alone, and said in `kept`: a schedule written again since (generated, or an
 * option applied), a shift that changed hands since by something that was not
 * practice, and a census tier that is not back at what it was at the start.
 *
 * One transaction; pressing twice changes nothing the second time.
 */
import { db } from "@/db";
import {
  assignment,
  callout,
  exceptionLog,
  openShift,
  shift,
  shiftDefinition,
  shiftSwapRequest,
  staffLeave,
} from "@/db/schema";
import { and, asc, eq, inArray, or, sql } from "drizzle-orm";
import { logAuditEvent } from "@/lib/audit/logger";
import { formatDay } from "@/lib/date/display";
import { syncHolidayRowsForShifts } from "@/lib/holidays/holiday-tracking";
import {
  lastPracticeRun,
  practiceCallouts,
  practiceExists,
  practiceLeaves,
  practiceOpenShifts,
  practiceSwaps,
  takenOffByPractice,
  type PracticeRun,
} from "@/lib/onboarding/practice-records";
import { logPosition, statusBefore } from "@/lib/schedules/put-back";
import {
  handOver,
  isReplacedRecord,
  retireRecord,
} from "@/lib/schedules/replaced-record";
import { reflagOvertimeForWeeks } from "@/lib/staffing/overtime-flag";
import { isWorkingStatus } from "@/lib/staffing/working-status";
import { voidPendingSwaps } from "@/lib/swap/swap-request-state";

type AssignmentRow = typeof assignment.$inferSelect;
type CalloutRow = typeof callout.$inferSelect;
type OpenShiftRow = typeof openShift.$inferSelect;
type SwapRow = typeof shiftSwapRequest.$inferSelect;

const SWAP_KEPT =
  "The practice swap was left in place, because one of its two shifts changed again after it was approved. Check those two shifts on the schedule.";

const SCHEDULE_KEPT =
  "The schedule was written again during practice, so the new schedule was left as it is.";

/** The Census page shows a shift without a tier as Green. */
const tierWord = (level: string | null | undefined): string => {
  const tier = level ?? "green";
  return tier[0].toUpperCase() + tier.slice(1);
};
const CENSUS_NAMED = 3;

/** The shifts whose census tier was changed since the start and is not back. */
function censusKept(startedAt: number): string[] {
  /** The tier each shift had at the start: what its first change since replaced. */
  const before = new Map<string, string>();
  for (const { shiftId, state } of db
    .select({
      shiftId: exceptionLog.entityId,
      state: exceptionLog.previousState,
    })
    .from(exceptionLog)
    .where(
      and(
        eq(exceptionLog.action, "acuity_changed"),
        sql`${exceptionLog}.rowid > ${startedAt}`,
      ),
    )
    .orderBy(asc(sql`rowid`))
    .all())
    if (!before.has(shiftId))
      before.set(
        shiftId,
        tierWord(
          (state as { acuityLevel?: string | null } | null)?.acuityLevel,
        ),
      );
  const changed = db
    .select({
      id: shift.id,
      date: shift.date,
      level: shift.acuityLevel,
      name: shiftDefinition.name,
      unit: shiftDefinition.unit,
    })
    .from(shift)
    .innerJoin(shiftDefinition, eq(shift.shiftDefinitionId, shiftDefinition.id))
    .where(inArray(shift.id, [...before.keys()]))
    .orderBy(asc(shift.date), asc(shiftDefinition.startTime))
    .all()
    .filter((s) => tierWord(s.level) !== before.get(s.id));
  return changed.length > CENSUS_NAMED
    ? [
        `The census tier of ${changed.length} shifts is not what it was before practice, so check them on the Census page.`,
      ]
    : changed.map(
        (s) =>
          `The census tier of ${s.name} (${s.unit}) on ${formatDay(s.date)} is still ${tierWord(s.level)}, so set it back to ${before.get(s.id)} on the Census page if that was only practice.`,
      );
}

const recordOf = (id: string) =>
  db.select().from(assignment).where(eq(assignment.id, id)).get();

export function removePractice() {
  const removed = {
    swaps: 0,
    callouts: 0,
    openShifts: 0,
    replacementAssignments: 0,
    restoredAssignments: 0,
    leaves: 0,
  };
  /** What could not be put back, in words for the manager. */
  const kept: string[] = [];
  /** Everybody whose week changed, with the shift. */
  const moved: { staffId: string; shiftId: string }[] = [];

  /** Takes a replacement off, with whatever was asked because they left again. */
  const takeOff = (row: AssignmentRow, since: number): void => {
    moved.push(row);
    db.select()
      .from(callout)
      .where(eq(callout.assignmentId, row.id))
      .all()
      .filter((c) => logPosition(c.id, "callout_logged") > since)
      .forEach(removeCallout);
    db.select()
      .from(openShift)
      .where(eq(openShift.originalAssignmentId, row.id))
      .all()
      .filter((o) => logPosition(o.id, "open_shift_created") > since)
      .forEach(removeOpenShift);
    voidPendingSwaps({
      assignmentIds: [row.id],
      denialReason: "The shift was part of practice mode, which was removed.",
      auditDescription:
        "Swap request automatically denied: the shift was part of practice mode, which was removed",
    });
    // An older request can name this record; it is history then, not deleted.
    const named =
      db
        .select({ id: callout.id })
        .from(callout)
        .where(eq(callout.assignmentId, row.id))
        .get() ??
      db
        .select({ id: openShift.id })
        .from(openShift)
        .where(
          or(
            eq(openShift.originalAssignmentId, row.id),
            eq(openShift.filledByAssignmentId, row.id),
          ),
        )
        .get() ??
      db
        .select({ id: shiftSwapRequest.id })
        .from(shiftSwapRequest)
        .where(
          or(
            eq(shiftSwapRequest.requestingAssignmentId, row.id),
            eq(shiftSwapRequest.targetAssignmentId, row.id),
          ),
        )
        .get();
    if (named) retireRecord(row.id);
    else db.delete(assignment).where(eq(assignment.id, row.id)).run();
    removed.replacementAssignments += 1;
  };

  const removeCallout = (c: CalloutRow): void => {
    const filledAt = logPosition(c.id, "callout_filled");
    db.delete(callout).where(eq(callout.id, c.id)).run();
    removed.callouts += 1;
    if (!c.replacementStaffId) return;
    db.select()
      .from(assignment)
      .where(
        and(
          eq(assignment.shiftId, c.shiftId),
          eq(assignment.staffId, c.replacementStaffId),
          eq(assignment.assignmentSource, "callout_replacement"),
        ),
      )
      .all()
      .filter((row) => !isReplacedRecord(row))
      .forEach((row) => takeOff(row, filledAt));
  };

  const removeOpenShift = (o: OpenShiftRow): void => {
    const filledAt = logPosition(o.id, "open_shift_filled");
    // The open shift first: it names the replacement's record.
    db.delete(openShift).where(eq(openShift.id, o.id)).run();
    removed.openShifts += 1;
    const row = o.filledByAssignmentId && recordOf(o.filledByAssignmentId);
    if (
      row &&
      row.staffId === o.filledByStaffId &&
      !isReplacedRecord(row) &&
      // Generated again since: the row is then the new schedule's.
      row.assignmentSource !== "auto_generated" &&
      row.assignmentSource !== "scenario_applied"
    )
      takeOff(row, filledAt);
  };

  /** Puts a nurse back who left the shift at `since` in the change log. */
  const putBack = (id: string, since: number): void => {
    const row = recordOf(id);
    // Working again already.
    if (!row || isWorkingStatus(row.status)) return;
    if (isReplacedRecord(row)) {
      if (!kept.includes(SCHEDULE_KEPT)) kept.push(SCHEDULE_KEPT);
      return;
    }
    if (row.status === "swapped") return;
    const status = statusBefore(since);
    db.update(assignment)
      .set({ status, updatedAt: new Date().toISOString() })
      .where(eq(assignment.id, id))
      .run();
    logAuditEvent({
      entityType: "assignment",
      entityId: id,
      action: "updated",
      description:
        "Put back on the shift, and any replacement taken off: practice examples removed",
      previousState: { status: row.status },
      newState: { status },
    });
    moved.push(row);
    removed.restoredAssignments += 1;
  };

  /** Trades the two shifts of an approved practice swap back; false when they changed since. */
  const tradeBack = (s: SwapRow, sources: PracticeRun["sources"]): boolean => {
    /** The working row through which the swap put this nurse on the shift. */
    const givenTo = (id: string, staffId: string) => {
      const named = recordOf(id);
      if (!named) return undefined;
      return db
        .select()
        .from(assignment)
        .where(
          and(
            eq(assignment.shiftId, named.shiftId),
            eq(assignment.staffId, staffId),
            eq(assignment.assignmentSource, "swap"),
          ),
        )
        .all()
        .find(
          (r) =>
            isWorkingStatus(r.status) &&
            // Another record only when the swap retired the named one (`handOver`).
            (r.id === id || isReplacedRecord(named)),
        );
    };
    /** The nurse is on the shift by another record since, so it cannot go back. */
    const isTaken = (row: AssignmentRow, staffId: string) =>
      db
        .select()
        .from(assignment)
        .where(
          and(
            eq(assignment.shiftId, row.shiftId),
            eq(assignment.staffId, staffId),
          ),
        )
        .all()
        .some((r) => !isReplacedRecord(r));

    if (!s.targetAssignmentId || !s.targetStaffId) return false;
    const own = givenTo(s.requestingAssignmentId, s.targetStaffId);
    const other = givenTo(s.targetAssignmentId, s.requestingStaffId);
    if (
      !own ||
      !other ||
      isTaken(own, s.requestingStaffId) ||
      isTaken(other, s.targetStaffId)
    )
      return false;
    for (const [row, id, staffId] of [
      [own, s.requestingAssignmentId, s.requestingStaffId],
      [other, s.targetAssignmentId, s.targetStaffId],
    ] as const) {
      handOver(row.id, staffId);
      if (sources[id])
        db.update(assignment)
          .set({ assignmentSource: sources[id] })
          .where(eq(assignment.id, id))
          .run();
      logAuditEvent({
        entityType: "assignment",
        entityId: id,
        action: "updated",
        description: "Practice swap traded back: practice examples removed",
        previousState: { staffId: row.staffId },
        newState: { staffId },
      });
      moved.push(row, { staffId, shiftId: row.shiftId });
    }
    return true;
  };

  db.transaction(() => {
    if (!practiceExists()) return;
    const leaves = practiceLeaves();
    // Read before anything is deleted: the requests say who left which shift.
    const off = new Map(takenOffByPractice().map((t) => [t.row.id, t.since]));
    const calls = practiceCallouts();
    for (const c of calls)
      off.set(c.assignmentId, logPosition(c.id, "callout_logged"));
    const opens = practiceOpenShifts();
    calls.forEach(removeCallout);
    opens.forEach(removeOpenShift);
    for (const [id, since] of off) putBack(id, since);

    const { sources, startedAt } = lastPracticeRun();
    for (const s of practiceSwaps()) {
      if (s.status === "approved" && !tradeBack(s, sources))
        kept.push(SWAP_KEPT);
      db.delete(shiftSwapRequest).where(eq(shiftSwapRequest.id, s.id)).run();
      removed.swaps += 1;
    }

    // Everybody who was moved: the holiday credit, and the marks of their weeks.
    syncHolidayRowsForShifts(moved.map((m) => m.shiftId));
    const dates = new Map(
      moved.length === 0
        ? []
        : db
            .select({ id: shift.id, date: shift.date })
            .from(shift)
            .where(
              inArray(
                shift.id,
                moved.map((m) => m.shiftId),
              ),
            )
            .all()
            .map((r) => [r.id, r.date]),
    );
    for (const m of moved)
      reflagOvertimeForWeeks([m.staffId], [dates.get(m.shiftId)!]);

    for (const leave of leaves) {
      logAuditEvent({
        entityType: "leave",
        entityId: leave.id,
        action: "deleted",
        description: `Practice leave removed (${leave.startDate} to ${leave.endDate})`,
        previousState: leave,
      });
      db.delete(staffLeave).where(eq(staffLeave.id, leave.id)).run();
      removed.leaves += 1;
    }
    if (startedAt !== null) kept.push(...censusKept(startedAt));
  });
  return { removed, kept };
}
