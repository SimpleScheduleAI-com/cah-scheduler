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
import {
  hospitalToday,
  shiftHasEnded,
  shiftHasStarted,
} from "@/lib/date/hospital-time";
import { realShifts } from "@/lib/schedules/current";
import { loadAllSchedules } from "@/lib/schedules/current-db";

export interface PlaceShift {
  scheduleId: string;
  date: string;
  startTime: string;
  durationHours: number;
}

export interface ActionablePlaces {
  /** It can wait for the manager: in the counts, and somebody can be put on it. */
  counts: (place: PlaceShift) => boolean;
  /**
   * The shift is over and its schedule, posted once and archived since, is still
   * the record of what was worked: nothing waits, but who covered it can be
   * recorded, as a correction.
   */
  canRecord: (place: PlaceShift) => boolean;
  /**
   * A nurse can still offer to work it: it counts and has not started (the
   * founder, 2026-12-24: "Yes, from start"). The manager can still cover a shift
   * under way: that is a callout in the middle of it.
   */
  forNurses: (place: PlaceShift) => boolean;
}

/** Reads the schedules once; the answers are for this moment, so do not keep them. */
export function actionablePlaces(): ActionablePlaces {
  const real = realShifts(loadAllSchedules());
  const now = new Date();
  const today = hospitalToday(now);
  const isOver = (p: PlaceShift) => p.date <= today && shiftHasEnded(p, now);
  const asked = (p: PlaceShift, over: boolean) => ({
    scheduleId: p.scheduleId,
    date: p.date,
    isOver: over,
  });
  const counts = (p: PlaceShift) => real.waits(asked(p, isOver(p)));
  return {
    counts,
    canRecord: (p) => isOver(p) && !counts(p) && real.counts(asked(p, true)),
    forNurses: (p) => !shiftHasStarted(p, now) && real.waits(asked(p, false)),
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
  if (!place) return null;
  const places = actionablePlaces();
  if (places.counts(place) || places.canRecord(place)) return null;
  return "This shift is in a schedule that was archived or replaced by another one, so nobody can be put on it.";
}

/** Why a nurse cannot raise a hand for this shift any more; null when it is open to her. */
export function handsClosed(shiftId: string): string | null {
  const place = readPlace(shiftId);
  if (place && actionablePlaces().forNurses(place)) return null;
  if (!place || !shiftHasStarted(place)) return "the schedule changed";
  return shiftHasEnded(place) ? "it is already over" : "it has already started";
}
