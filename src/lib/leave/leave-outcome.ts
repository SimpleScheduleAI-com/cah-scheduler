/**
 * What approving a leave did to the nurse's shifts: the counts in the answer of
 * the approve call, and the sentence the Leave page shows. No database here: the
 * page uses it.
 */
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
