/**
 * What approving or cancelling a leave did to the nurse's shifts: what the call
 * answers, and the sentence the Leave page shows. No database here: the page
 * uses it.
 */
import { formatDateAs } from "@/lib/date/display";
import { countOf } from "@/lib/text/count";

export interface LeaveOutcome {
  /** Posted shifts cancelled, each with a callout or an open shift. */
  coverRequested: number;
  /** Shifts taken out of schedules that are drafts now, per schedule. */
  drafts: { name: string; shifts: number }[];
  /** Posted shifts that had already ended: cancelled, no cover requested. */
  alreadyOver: number;
}

const shiftsWere = (n: number, kind = "") =>
  `${n} ${kind}${n === 1 ? "shift was" : "shifts were"}`;

export function leaveOutcomeSentence(o: LeaveOutcome): string {
  const parts: string[] = [];
  if (o.coverRequested > 0)
    parts.push(
      `${shiftsWere(o.coverRequested, "posted ")} cancelled and cover requested`,
    );
  for (const d of o.drafts)
    parts.push(
      `${shiftsWere(d.shifts)} removed from the draft "${d.name}" (fill ${d.shifts === 1 ? "it" : "them"} before posting)`,
    );
  if (o.alreadyOver > 0)
    parts.push(
      `${shiftsWere(o.alreadyOver)} already over, so no cover was requested`,
    );
  return parts.length > 0 ? `${parts.join("; ")}.` : "No shifts to change.";
}

/** One shift a cancelled leave had taken her off. */
export interface LeaveShift {
  date: string;
  /** "Day Shift, Med-Surg". */
  shift: string;
  /** Name of the draft it is in; null for a posted schedule. */
  draft: string | null;
}

/** What cancelling an approved leave did to the shifts it had taken her off. */
export interface LeaveCancelOutcome {
  /** She works these again. */
  putBack: LeaveShift[];
  /** She does not, and why, to read after the date in brackets. */
  notPutBack: (LeaveShift & {
    why: string;
    /** Nobody works in the place and the shift still needs somebody. */
    coverOpen: boolean;
  })[];
  /** Already over: left as they are. */
  alreadyOver: number;
}

const shiftDay = (date: string) => formatDateAs(date, "EEE, MMM d");
const inDraft = (s: LeaveShift) =>
  s.draft ? ` in the draft "${s.draft}"` : "";

/** The sentence the Leave page shows after a leave was cancelled. */
export function leaveCancelledSentence(
  o: LeaveCancelOutcome,
  name: string,
): string {
  const parts: string[] = [];
  if (o.putBack.length > 0)
    parts.push(
      `${name} is back on ${countOf(o.putBack.length, "shift")}: ${o.putBack
        .map((s) => `${shiftDay(s.date)}${inDraft(s)}`)
        .join("; ")}.`,
    );
  if (o.notPutBack.length > 0)
    parts.push(
      `Not put back: ${o.notPutBack
        .map(
          (s) =>
            `${shiftDay(s.date)}${inDraft(s)} (${s.why}${s.coverOpen ? "; the shift still needs cover" : ""})`,
        )
        .join("; ")}.`,
    );
  if (o.alreadyOver > 0)
    parts.push(`${shiftsWere(o.alreadyOver)} already over and did not change.`);
  return parts.length > 0 ? parts.join(" ") : "No shifts to change.";
}
