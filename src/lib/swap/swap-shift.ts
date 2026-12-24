/**
 * Whether a shift can change hands in a swap: the one answer for the lists of
 * shifts to swap, the request, each nurse's yes, the manager's window and the
 * approval. It asks about the shift itself; whether the nurse who takes it may
 * work it is swap-check.ts, and who agreed is swap-agreement.ts.
 *
 * Synchronous, so the approval asks again inside its transaction.
 */
import { db } from "@/db";
import { assignment, shift, shiftDefinition } from "@/db/schema";
import { eq } from "drizzle-orm";
import { hospitalToday, shiftHasEnded } from "@/lib/date/hospital-time";
import { comingRealWork } from "@/lib/schedules/current-db";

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
 * - `over`: it has ended, on the hospital's clock. The record says who worked it.
 */
export type SwapShiftStop = "holder" | "status" | "schedule" | "over";

/** Reads the schedules once; the answer is for this moment, so do not keep it. */
export function swapShiftRule(): (
  s: SwapShiftFacts,
  holderId: string,
) => SwapShiftStop | null {
  const isReal = comingRealWork();
  const now = new Date();
  const today = hospitalToday(now);
  return (s, holderId) => {
    if (s.staffId !== holderId) return "holder";
    if (s.status !== "assigned") return "status";
    if (!isReal(s)) return "schedule";
    if (s.date <= today && shiftHasEnded(s, now)) return "over";
    return null;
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
    case "over":
      return "is already over";
  }
}

/** Why it cannot be asked for, as the request route answers and the window says. */
export function cannotSwapText(stop: SwapShiftStop): string {
  const cannot = "That shift can no longer be swapped";
  if (stop === "over") return `${cannot}: it is already over.`;
  return stop === "schedule"
    ? `${cannot}: it ${REPLACED_SCHEDULE}.`
    : `${cannot}.`;
}
