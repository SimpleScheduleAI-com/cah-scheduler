/**
 * Clears the drafts a run for all units is about to replace (1.40.1), before the
 * first unit is built. All of them or none, in one transaction. The rows go the
 * way a new schedule's old rows go (`replaceAssignments`): waiting requests are
 * closed, and what decided ones name is kept as history.
 */
import { and, count, eq, notInArray } from "drizzle-orm";
import { db } from "@/db";
import { assignment, scenario, schedule } from "@/db/schema";
import { logAuditEvent } from "@/lib/audit/logger";
import { syncScheduleHolidayRows } from "@/lib/holidays/holiday-tracking";
import { WORKING_STATUS_EXCLUDED } from "@/lib/staffing/working-status";
import {
  replaceAssignments,
  tellClosedRequests,
  type ClosedRequests,
} from "./replace-assignments";
import { DRAFT_CLEARED } from "./replace-reasons";
import { waitingRequestCount } from "./waiting-requests";

export function clearDrafts(
  members: readonly { scheduleId: string; jobId: string }[],
): void {
  const closed = db.transaction(() =>
    members.flatMap(({ scheduleId, jobId }): ClosedRequests[] => {
      const people = db
        .select({ n: count() })
        .from(assignment)
        .where(
          and(
            eq(assignment.scheduleId, scheduleId),
            notInArray(assignment.status, [...WORKING_STATUS_EXCLUDED]),
          ),
        )
        .get()!.n;
      const options = db
        .delete(scenario)
        .where(eq(scenario.scheduleId, scheduleId))
        .run().changes;
      // Nothing there: nothing to say of it either.
      if (people === 0 && options === 0) return [];
      const requestsClosed = waitingRequestCount(scheduleId);
      const requests = replaceAssignments(scheduleId, [], DRAFT_CLEARED);
      syncScheduleHolidayRows(scheduleId);
      db.update(schedule)
        .set({ updatedAt: new Date().toISOString() })
        .where(eq(schedule.id, scheduleId))
        .run();
      logAuditEvent({
        entityType: "schedule",
        entityId: scheduleId,
        action: "updated",
        description: `Draft cleared to generate all units: ${people} ${people === 1 ? "assignment" : "assignments"} removed`,
        previousState: { assignmentCount: people },
        newState: {
          assignmentCount: 0,
          clearedForJob: jobId,
          requestsClosed,
        },
        performedBy: "system",
      });
      return [requests];
    }),
  );
  // The drafts are cleared: a notice that cannot be sent does not stop the run.
  for (const c of closed)
    try {
      tellClosedRequests(c);
    } catch (err) {
      console.error("[generate all] could not tell the nurses", err);
    }
}
