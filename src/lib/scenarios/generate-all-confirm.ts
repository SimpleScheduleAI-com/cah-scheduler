/**
 * "Generate all units for these dates" replaces the current schedule of every
 * unit it generates: hand edits and an applied variant included. This decides
 * whether the manager is asked first, and what the question lists. Pure, so
 * the rule is tested without a page.
 */
import { countOf, listOf } from "@/lib/text/count";

/** The requests still waiting on a schedule, by kind (`waitingRequestsOn`). */
export interface WaitingRequests {
  swaps: number;
  callouts: number;
  openShifts: number;
  /** Hands raised for those open shifts by a nurse who gets a message. */
  raisedHands: number;
}

export interface ConfirmMember {
  name: string;
  assignmentCount: number;
  /** Requests still waiting on it: writing it again closes them (1.40.2). */
  waitingRequests?: WaitingRequests;
  /** Why this unit gets no job (no staff, no shifts); such a unit is not replaced. */
  skipped?: string | null;
  job?: { status: string } | null;
}

export interface ConfirmLine {
  name: string;
  assignmentCount: number;
  waitingRequests?: WaitingRequests;
}

export const CONFIRM_TITLE = "Generate all units for these dates?";
export const CONFIRM_BODY =
  "This replaces the current schedule of every unit listed, including any changes made by hand and any option you applied. The current schedules are cleared first: a unit that then cannot be generated is left empty.";

/**
 * The members whose schedule the run would replace, when at least one of them
 * already has assignments or a request waiting on it; null when the run can start at once. A member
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
  if (
    !replaced.some((m) => m.assignmentCount > 0) &&
    closesRequestsText(replaced) === null
  )
    return null;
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
 * The requests that are closed when these schedules are written again: the one
 * sentence for Generate, "Generate all units" and Apply; null when none is
 * waiting. A message goes to both nurses of a waiting swap and to those who raised
 * a hand, and to nobody else (`tellClosedRequests`).
 */
export function closesRequestsText(
  replaced: readonly { waitingRequests?: WaitingRequests }[],
): string | null {
  const sum = (kind: keyof WaitingRequests) =>
    replaced.reduce((n, r) => n + (r.waitingRequests?.[kind] ?? 0), 0);
  const kinds = (
    [
      [sum("swaps"), "shift swap"],
      [sum("callouts"), "callout"],
      [sum("openShifts"), "open shift"],
    ] as const
  ).filter(([n]) => n > 0);
  if (kinds.length === 0) return null;
  const total = kinds.reduce((n, [k]) => n + k, 0);
  const on = replaced.length === 1 ? "this schedule" : "these schedules";
  const told = [
    ...(sum("swaps") > 0 ? ["each nurse in a swap"] : []),
    ...(sum("raisedHands") > 0 ? ["each nurse who raised a hand"] : []),
  ];
  return (
    `This closes ${countOf(total, "request")} still waiting on ${on}: ${listOf(kinds.map(([n, kind]) => countOf(n, kind)))}. ` +
    (told.length > 0
      ? `In the nurse app, ${listOf(told)} is told.`
      : "No nurse gets a message about it.")
  );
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
 * assignments or requests waiting on it, else "start".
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
 * empty draft starts at once; a draft with people on it, or with requests waiting
 * on it, asks first, since the run replaces and closes them; anything else is not generated, so its options open.
 */
export function decideGenerate(schedule: {
  status: string;
  assignmentCount: number;
  waitingRequests?: WaitingRequests;
}): "start" | "ask" | "open-options" {
  if (schedule.status !== "draft") return "open-options";
  return schedule.assignmentCount > 0 || closesRequestsText([schedule])
    ? "ask"
    : "start";
}
