/**
 * "Generate all units for these dates" replaces the current schedule of every
 * unit it generates: hand edits and an applied variant included. This decides
 * whether the manager is asked first, and what the question lists. Pure, so
 * the rule is tested without a page.
 */

export interface ConfirmMember {
  name: string;
  assignmentCount: number;
  /** Requests still waiting on it: writing it again closes them (1.40.2). */
  waitingRequests?: number;
  /** Why this unit gets no job (no staff, no shifts); such a unit is not replaced. */
  skipped?: string | null;
  job?: { status: string } | null;
}

export interface ConfirmLine {
  name: string;
  assignmentCount: number;
  waitingRequests?: number;
}

export const CONFIRM_TITLE = "Generate all units for these dates?";
export const CONFIRM_BODY =
  "This replaces the current schedule of every unit listed, including any changes made by hand and any option you applied. The current schedules are cleared first: a unit that then cannot be generated is left empty.";

/**
 * The members whose schedule the run would replace, when at least one of them
 * already has assignments; null when the run can start at once. A member
 * that is skipped, or whose job is already pending or running, is not
 * replaced by this run and is not listed.
 */
export function membersToConfirm(
  members: readonly ConfirmMember[],
): ConfirmLine[] | null {
  const replaced = members.filter(
    (m) =>
      !m.skipped && m.job?.status !== "pending" && m.job?.status !== "running",
  );
  if (!replaced.some((m) => m.assignmentCount > 0)) return null;
  return replaced.map((m) => ({
    name: m.name,
    assignmentCount: m.assignmentCount,
    waitingRequests: m.waitingRequests,
  }));
}

/** "N assignments" (a single one reads "1 assignment"). */
export function assignmentsText(count: number): string {
  return `${count} ${count === 1 ? "assignment" : "assignments"}`;
}

/**
 * The requests that go with the drafts a run replaces, said in the boxes that ask
 * before it; null when none is waiting. The nurses told are those of a pending
 * swap and those who raised a hand for an open shift.
 */
export function closesRequestsText(
  replaced: readonly { waitingRequests?: number }[],
): string | null {
  const n = replaced.reduce((sum, r) => sum + (r.waitingRequests ?? 0), 0);
  if (n === 0) return null;
  const on = replaced.length === 1 ? "on this schedule" : "on these schedules";
  const what =
    n === 1
      ? `1 request still waiting ${on} (a shift swap, a callout or an open shift) is`
      : `${n} requests still waiting ${on} (shift swaps, callouts or open shifts) are`;
  return `${what} closed too. Any nurse waiting for an answer is told.`;
}

export const CANNOT_CHECK_MESSAGE =
  "Could not check what would be replaced. Try again.";

export type GenerateAllDecision =
  | { action: "ask"; lines: ConfirmLine[] }
  | { action: "start" }
  | { action: "cannot-check" };

/**
 * What a click on "Generate all units" does, from the fresh lookup of the group:
 * `null` means the lookup failed (network error, a non-ok answer, an answer
 * that is not a list). Without the lookup nobody knows what the run would
 * replace, and the server never refuses to replace assignments, so nothing is
 * started: "cannot-check". With the lookup, "ask" when a unit it replaces has
 * assignments, else "start".
 */
export function decideGenerateAll(
  members: readonly ConfirmMember[] | null,
): GenerateAllDecision {
  if (members === null) return { action: "cannot-check" };
  const lines = membersToConfirm(members);
  return lines ? { action: "ask", lines } : { action: "start" };
}

export const REPLACE_DRAFT_TITLE = "Generate this schedule again?";
export const REPLACE_DRAFT_BODY =
  "Generating again replaces them, including any changes made by hand and any option you applied.";

/**
 * What a press of "Generate Schedule" on the schedule page does (1.38.0): an
 * empty draft starts at once; a draft with people on it asks first, since the
 * run replaces them; anything else is not generated, so its options open.
 */
export function decideGenerate(schedule: {
  status: string;
  assignmentCount: number;
}): "start" | "ask" | "open-options" {
  if (schedule.status !== "draft") return "open-options";
  return schedule.assignmentCount > 0 ? "ask" : "start";
}
