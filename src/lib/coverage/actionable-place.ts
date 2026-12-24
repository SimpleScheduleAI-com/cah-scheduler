/**
 * Whether a place somebody left can still be covered: the one answer for the
 * manager's Open Shifts and Callouts pages, the nurses' board, a raised hand,
 * the messages that point at the board, and every save that puts somebody on it.
 * The shift must be real work (`realShifts`): a request outlives the schedule it
 * was made for when that one is archived or replaced.
 *
 * Who may take the place is place-check.ts. That check looks from inside the
 * shift's own schedule and so never sees that another one replaced it.
 */
import { db } from "@/db";
import { shift, shiftDefinition } from "@/db/schema";
import { eq } from "drizzle-orm";
import { hospitalToday, shiftHasEnded } from "@/lib/date/hospital-time";
import { realShifts } from "@/lib/schedules/current";
import { loadAllSchedules } from "@/lib/schedules/current-db";

export interface PlaceShift {
  scheduleId: string;
  date: string;
  startTime: string;
  durationHours: number;
}

export interface ActionablePlaces {
  /** The manager can act on it, also after the shift, to record who worked it. */
  counts: (place: PlaceShift) => boolean;
  /** A nurse can still offer to work it: it counts and is not over. */
  forNurses: (place: PlaceShift) => boolean;
}

/** Reads the schedules once; the answers are for this moment, so do not keep them. */
export function actionablePlaces(): ActionablePlaces {
  const { waits } = realShifts(loadAllSchedules());
  const now = new Date();
  const today = hospitalToday(now);
  const isOver = (p: PlaceShift) => p.date <= today && shiftHasEnded(p, now);
  const ask = (p: PlaceShift, over: boolean) =>
    waits({ scheduleId: p.scheduleId, date: p.date, isOver: over });
  return {
    counts: (p) => ask(p, isOver(p)),
    forNurses: (p) => !isOver(p) && ask(p, false),
  };
}

function readPlace(shiftId: string): PlaceShift | undefined {
  return db
    .select({
      scheduleId: shift.scheduleId,
      date: shift.date,
      startTime: shiftDefinition.startTime,
      durationHours: shiftDefinition.durationHours,
    })
    .from(shift)
    .innerJoin(shiftDefinition, eq(shift.shiftDefinitionId, shiftDefinition.id))
    .where(eq(shift.id, shiftId))
    .get();
}

/** Why nobody can be put on this shift, whoever it is; null when somebody can. */
export function placeRefusal(shiftId: string): string | null {
  const place = readPlace(shiftId);
  if (!place || actionablePlaces().counts(place)) return null;
  return "This shift is in a schedule that was archived or replaced by another one, so nobody can be put on it.";
}

/** Whether a nurse can still raise a hand for this shift. */
export function takesHands(shiftId: string): boolean {
  const place = readPlace(shiftId);
  return !!place && actionablePlaces().forNurses(place);
}
