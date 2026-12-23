/**
 * One line of the manager's To do list: its shape, and the words for how soon
 * the shift starts and how long the request has waited. No database, so the
 * pages use it.
 */
import { countOf } from "@/lib/text/count";

export type QueueKind =
  "callout" | "open_shift" | "agency" | "leave" | "swap" | "gap";

export const QUEUE_KINDS: Record<QueueKind, string> = {
  callout: "Callout",
  open_shift: "Open shift",
  agency: "Agency request",
  leave: "Leave request",
  swap: "Shift swap",
  gap: "Staffing gap",
};

export interface QueueLine {
  id: string;
  kind: QueueKind;
  unit: string | null;
  shiftId: string | null;
  /** What it is, in full sentences. */
  what: string;
  /** The hospital's wall clock, YYYY-MM-DDTHH:MM. */
  startsAt: string;
  /** "Mon, Jan 4, Day Shift, 07:00" or, for leave with no shift, "From Mon, Jan 4". */
  when: string;
  startsIn: StartsIn;
  /** "2 days"; null for a gap, which nobody asked about. */
  waited: string | null;
  /** The shift has no charge nurse or misses a supervisor. */
  safety: boolean;
  /** What the shift is missing, in plain words. */
  gaps: string[];
  href: string;
  action: string;
  /** Swaps: both nurses agreed, or it is an open request. */
  ready?: boolean;
}

export interface ManagerQueue {
  toDo: QueueLine[];
  waiting: QueueLine[];
  over: QueueLine[];
  /** The active units, for the filter. */
  units: string[];
}

export interface StartsIn {
  text: string;
  /** "now" under 24 hours, "week" within 7 days. */
  urgency: "now" | "week" | "later";
}

const minutesBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}:00Z`) - Date.parse(`${from}:00Z`)) / 60_000);

/** `clock` and `startsAt` are both the hospital's wall clock. */
export function startsIn(
  startsAt: string,
  clock: string,
  hasTime = true,
): StartsIn {
  const minutes = minutesBetween(clock, startsAt);
  const days = Math.round(
    minutesBetween(
      `${clock.slice(0, 10)}T00:00`,
      `${startsAt.slice(0, 10)}T00:00`,
    ) / 1440,
  );
  const urgency = minutes < 1440 ? "now" : days <= 7 ? "week" : "later";
  if (!hasTime)
    return {
      urgency,
      text:
        days < 0
          ? "has started"
          : days === 0
            ? "starts today"
            : `starts in ${countOf(days, "day")}`,
    };
  if (minutes <= 0) return { urgency, text: "has started" };
  if (minutes < 60)
    return { urgency, text: `starts in ${countOf(minutes, "minute")}` };
  if (minutes < 1440)
    return {
      urgency,
      text: `starts in ${countOf(Math.floor(minutes / 60), "hour")}`,
    };
  return { urgency, text: `starts in ${countOf(Math.max(1, days), "day")}` };
}

/** How long ago `since` was: "5 hours", "2 days"; null when it is not known. */
export function waitedFor(since: Date | null, now: Date): string | null {
  if (!since) return null;
  const hours = Math.floor((now.getTime() - since.getTime()) / 3_600_000);
  if (hours < 1) return "less than an hour";
  if (hours < 48) return countOf(hours, "hour");
  return countOf(Math.floor(hours / 24), "day");
}

/** How the menu's numbers go together, for the To do page. */
export const QUEUE_COUNT_HELP =
  "The number beside To do counts what you can act on now, shifts with a gap included. The numbers beside Callouts, Open Shifts and Leave also count records of shifts that are over and were never closed. Swaps waiting for a nurse, and anything in an archived schedule, are in no number.";
