/**
 * Whether what an option's stored figures were counted from has changed since
 * the option was made (1.37.0). The figures are never worked out again: they say
 * why this option was made. So the card says when they are no longer today's.
 *
 * Read from what is already stored: the places in the change log after the
 * generation. Nothing is written.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  assignment,
  callout,
  exceptionLog,
  openShift,
  scenario,
  schedule,
  shift,
  shiftSwapRequest,
} from "@/db/schema";
import { loadFairnessHistory } from "@/lib/history/load-fairness-history";
import type { HistoryRead } from "./fairness-order";

type Entry = typeof exceptionLog.$inferSelect;

/** What puts somebody on a shift or takes somebody off, by what the entry is about. */
const WHO_WORKS: Partial<Record<Entry["entityType"], Entry["action"][]>> = {
  assignment: [
    "manual_assignment",
    "deleted",
    "updated",
    "assignment_cancelled_for_leave",
  ],
  callout: ["callout_logged", "callout_filled"],
  open_shift: ["open_shift_filled"],
  swap_request: ["swap_approved", "open_swap_approved"],
  schedule: ["schedule_auto_generated"],
  scenario: ["scenario_applied"],
};

/** The entry's place in the log: created_at is to the second, two changes can share it. */
const place = sql<number>`${exceptionLog}.rowid`;

const scheduleOfShift = (shiftId: string | undefined): string | undefined =>
  shiftId === undefined
    ? undefined
    : db
        .select({ id: shift.scheduleId })
        .from(shift)
        .where(eq(shift.id, shiftId))
        .get()?.id;

const scheduleOfAssignment = (id: string): string | undefined =>
  db
    .select({ id: assignment.scheduleId })
    .from(assignment)
    .where(eq(assignment.id, id))
    .get()?.id;

/** The schedules whose shifts an entry changed. */
function schedulesOf(e: Entry): (string | undefined)[] {
  switch (e.entityType) {
    case "schedule":
      return [e.entityId];
    case "scenario":
      return [
        db
          .select({ id: scenario.scheduleId })
          .from(scenario)
          .where(eq(scenario.id, e.entityId))
          .get()?.id,
      ];
    case "assignment":
      // A removed one is gone; the entry holds the row as it was.
      return [
        scheduleOfAssignment(e.entityId) ??
          (e.previousState?.scheduleId as string | undefined),
      ];
    case "callout":
      return [
        scheduleOfShift(
          db
            .select({ id: callout.shiftId })
            .from(callout)
            .where(eq(callout.id, e.entityId))
            .get()?.id,
        ),
      ];
    case "open_shift":
      return [
        scheduleOfShift(
          db
            .select({ id: openShift.shiftId })
            .from(openShift)
            .where(eq(openShift.id, e.entityId))
            .get()?.id,
        ),
      ];
    case "swap_request": {
      const r = db
        .select()
        .from(shiftSwapRequest)
        .where(eq(shiftSwapRequest.id, e.entityId))
        .get();
      return [r?.requestingAssignmentId, r?.targetAssignmentId].map((id) =>
        id ? scheduleOfAssignment(id) : undefined,
      );
    }
    default:
      return [];
  }
}

/** Where the generation that made these options stands in the log. */
function madeAtPlace(scheduleId: string, createdAt: string): number {
  const last = sql<number | null>`max(${place})`;
  return (
    db
      .select({ at: last })
      .from(exceptionLog)
      .where(
        and(
          eq(exceptionLog.entityId, scheduleId),
          eq(exceptionLog.action, "schedule_auto_generated"),
        ),
      )
      .get()?.at ??
    db
      .select({ at: last })
      .from(exceptionLog)
      .where(sql`datetime(${exceptionLog.createdAt}) <= datetime(${createdAt})`)
      .get()?.at ??
    0
  );
}

/**
 * True when somebody was put on or taken off this schedule since the options
 * were made (or since one of them was last applied, which replaces every row),
 * or on one of the earlier schedules the figures were counted with, or when
 * other earlier schedules count now. Publishing alone changes no figure.
 */
export function changedSinceMade(
  scheduleId: string,
  options: readonly {
    createdAt: string;
    history: Pick<HistoryRead, "schedules"> | undefined;
  }[],
): boolean {
  const own = db
    .select()
    .from(schedule)
    .where(eq(schedule.id, scheduleId))
    .get();
  if (!own || options.length === 0) return false;
  const made = madeAtPlace(scheduleId, options[0].createdAt);

  // Options stored before 1.34.0 do not say what they looked back at.
  const read = options.find((o) => o.history)?.history?.schedules;
  const earlier = new Set<string>();
  if (read) {
    const now = loadFairnessHistory(own, []).schedulesRead;
    const names = (list: readonly { name: string; unit: string }[]) =>
      list
        .map((s) => JSON.stringify([s.unit, s.name]))
        .sort()
        .join();
    if (names(now) !== names(read)) return true;
    for (const s of now) earlier.add(s.id);
  }

  const entries = db
    .select()
    .from(exceptionLog)
    .where(
      and(
        sql`${place} > ${made}`,
        inArray(
          exceptionLog.entityType,
          Object.keys(WHO_WORKS) as Entry["entityType"][],
        ),
      ),
    )
    .orderBy(place)
    .all()
    .filter((e) => WHO_WORKS[e.entityType]?.includes(e.action));
  let ownChanged = false;
  for (const e of entries) {
    const changed = schedulesOf(e);
    if (changed.some((id) => id !== undefined && earlier.has(id))) return true;
    if (!changed.includes(scheduleId)) continue;
    // An applied option replaces every row, but leaves open what is on leave now.
    ownChanged =
      e.action === "scenario_applied"
        ? Number(e.newState?.leftOpenForLeave ?? 0) > 0
        : true;
  }
  return ownChanged;
}
