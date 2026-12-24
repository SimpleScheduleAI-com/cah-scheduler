/**
 * Whether a shift can change hands in a swap: the one answer for the lists of
 * shifts to swap, the request, each nurse's yes, the manager's window and the
 * approval. It asks about the shift itself; whether the nurse who takes it may
 * work it is swap-check.ts, and who agreed is swap-agreement.ts.
 *
 * `swapStopRule` asks it of both shifts of a waiting request: the lists, the
 * counts and every step of the request read that one.
 *
 * Synchronous, so the approval asks again inside its transaction.
 */
import { db } from "@/db";
import { assignment, schedule, shift, shiftDefinition } from "@/db/schema";
import { eq, inArray } from "drizzle-orm";
import { formatDay } from "@/lib/date/display";
import { shiftHasEnded, shiftHasStarted } from "@/lib/date/hospital-time";
import { comingRealWork } from "@/lib/schedules/current-db";
import { isOpenSwap } from "@/lib/swap/swap-agreement";

export interface SwapShiftFacts {
  staffId: string;
  status: string;
  scheduleId: string;
  date: string;
  startTime: string;
  durationHours: number;
}

/**
 * - `holder`: it is another nurse's now;
 * - `status`: it is not simply assigned any more: called out, given away,
 *   cancelled, confirmed or flexed;
 * - `schedule`: its schedule is not the real one for its unit and date, or is
 *   archived (`comingRealWork`);
 * - `started`: it is under way, on the hospital's clock. A swap stops at the
 *   start (the founder, 2026-12-24: "Yes, from start"); a nurse who cannot finish
 *   a shift is a callout;
 * - `over`: it has ended. The record says who worked it.
 */
export type SwapShiftStop =
  "holder" | "status" | "schedule" | "started" | "over";

/** Reads the schedules once; the answer is for this moment, so do not keep it. */
export function swapShiftRule(
  now: Date = new Date(),
): (s: SwapShiftFacts, holderId: string) => SwapShiftStop | null {
  const isReal = comingRealWork();
  return (s, holderId) => {
    if (s.staffId !== holderId) return "holder";
    if (s.status !== "assigned") return "status";
    if (!isReal(s)) return "schedule";
    if (!shiftHasStarted(s, now)) return null;
    return shiftHasEnded(s, now) ? "over" : "started";
  };
}

/** What the rule asks about, for one assignment; undefined when it is gone. */
export function readSwapShift(
  assignmentId: string,
): SwapShiftFacts | undefined {
  return db
    .select({
      staffId: assignment.staffId,
      status: assignment.status,
      scheduleId: assignment.scheduleId,
      date: shift.date,
      startTime: shiftDefinition.startTime,
      durationHours: shiftDefinition.durationHours,
    })
    .from(assignment)
    .innerJoin(shift, eq(assignment.shiftId, shift.id))
    .innerJoin(shiftDefinition, eq(shift.shiftDefinitionId, shiftDefinition.id))
    .where(eq(assignment.id, assignmentId))
    .get();
}

/** A shift a request names, as the lists show it. */
export interface NamedSwapShift extends SwapShiftFacts {
  shiftId: string;
  shiftName: string;
  shiftType: string;
  unit: string;
  scheduleStatus: "draft" | "published" | "archived";
}

/** The shifts of many requests in one read, by assignment id. */
export function readSwapShifts(
  requests: readonly {
    requestingAssignmentId: string;
    targetAssignmentId: string | null;
  }[],
): Map<string, NamedSwapShift> {
  const ids = [
    ...new Set(
      requests.flatMap((r) =>
        [r.requestingAssignmentId, r.targetAssignmentId].filter(
          (id): id is string => id !== null,
        ),
      ),
    ),
  ];
  if (ids.length === 0) return new Map();
  return new Map(
    db
      .select({
        assignmentId: assignment.id,
        staffId: assignment.staffId,
        status: assignment.status,
        scheduleId: assignment.scheduleId,
        date: shift.date,
        startTime: shiftDefinition.startTime,
        durationHours: shiftDefinition.durationHours,
        shiftId: shift.id,
        shiftName: shiftDefinition.name,
        shiftType: shiftDefinition.shiftType,
        unit: schedule.unit,
        scheduleStatus: schedule.status,
      })
      .from(assignment)
      .innerJoin(shift, eq(assignment.shiftId, shift.id))
      .innerJoin(
        shiftDefinition,
        eq(shift.shiftDefinitionId, shiftDefinition.id),
      )
      .innerJoin(schedule, eq(assignment.scheduleId, schedule.id))
      .where(inArray(assignment.id, ids))
      .all()
      .map(({ assignmentId, ...s }) => [assignmentId, s]),
  );
}

/** Why a waiting request can no longer go ahead: the first of its shifts that cannot change hands. */
export interface SwapStop {
  /** Who held the shift when the request was made. */
  staffId: string;
  staffName: string;
  /** `gone`: the assignment no longer exists. */
  kind: SwapShiftStop | "gone";
  /** "the shift on Tue, Mar 3 is already over" */
  what: string;
}

/**
 * The one answer to "can this waiting request still go ahead?", for both its
 * shifts (an open request has one). Reads the schedules once, so ask it for
 * every row of a list; `shiftOf` and `nameOf` give what was read for them. The
 * answer is for this moment. A request that was decided is not asked about.
 */
export function swapStopRule(now?: Date): (
  request: {
    requestingAssignmentId: string;
    requestingStaffId: string;
    targetAssignmentId: string | null;
    targetStaffId: string | null;
  },
  shiftOf: (assignmentId: string) => SwapShiftFacts | undefined,
  nameOf: (staffId: string) => string,
) => SwapStop | null {
  const rule = swapShiftRule(now);
  return (request, shiftOf, nameOf) => {
    const sides = [[request.requestingAssignmentId, request.requestingStaffId]];
    if (!isOpenSwap(request))
      sides.push([request.targetAssignmentId!, request.targetStaffId!]);
    for (const [assignmentId, staffId] of sides) {
      const s = shiftOf(assignmentId);
      const kind = s ? rule(s, staffId) : "gone";
      if (!kind) continue;
      const staffName = nameOf(staffId);
      const what =
        !s || kind === "gone"
          ? `${staffName}'s shift no longer exists`
          : `the shift on ${formatDay(s.date)} ${swapShiftText(kind, staffName)}`;
      return { staffId, staffName, kind, what };
    }
    return null;
  };
}

/** The reason as the lists show it: a sentence. */
export const swapStopSentence = ({ what }: SwapStop): string =>
  `${what.charAt(0).toUpperCase()}${what.slice(1)}.`;

const REPLACED_SCHEDULE =
  "is in a schedule that was archived or replaced by another one";

/** After "the shift on Tue, Mar 3 ...". */
export function swapShiftText(stop: SwapShiftStop, holder: string): string {
  switch (stop) {
    case "holder":
      return `is no longer assigned to ${holder}`;
    case "status":
      return `is no longer active for ${holder}`;
    case "schedule":
      return REPLACED_SCHEDULE;
    case "started":
      return "has already started";
    case "over":
      return "is already over";
  }
}

/** Why it cannot be asked for, as the request route answers and the window says. */
export function cannotSwapText(stop: SwapShiftStop): string {
  const cannot = "That shift can no longer be swapped";
  if (stop === "started") return `${cannot}: it has already started.`;
  if (stop === "over") return `${cannot}: it is already over.`;
  return stop === "schedule"
    ? `${cannot}: it ${REPLACED_SCHEDULE}.`
    : `${cannot}.`;
}
