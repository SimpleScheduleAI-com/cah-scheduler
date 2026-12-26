/**
 * "Generate all units for these dates" replaces the current schedule of every
 * unit it generates: hand edits and an applied variant included. This decides
 * whether the manager is asked first, and what the question lists. Pure, so
 * the rule is tested without a page.
 */
import { formatDay } from "@/lib/date/display";
import { countOf, listOf } from "@/lib/text/count";

/** An open callout on a schedule, and what writing the schedule again does to it. */
export interface WaitingCallout {
  name: string;
  date: string;
  shiftType: string;
  /** On approved leave that day: neither Apply nor a run puts the nurse there. */
  onLeave: boolean;
  /** The schedule's options that have the nurse at work that day. */
  options: {
    id: string;
    /** On the shift of the callout. */
    onShift: boolean;
    /** The types of the other shifts of that date the option has the nurse on. */
    otherShifts: string[];
  }[];
}

/** The requests still waiting on a schedule, by kind (`waitingRequestsOn`). */
export interface WaitingRequests {
  swaps: number;
  callouts: WaitingCallout[];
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
    closesRequestsLines(replaced) === null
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

const inWords = (shiftType: string): string => shiftType.replace("_", " ");

/**
 * What happens to the nurses who called out (1.41.8), up to three of them named.
 * An option was made before every callout still open (a run closes them), so
 * applying it puts the nurse back when the option has the nurse on that shift. A
 * run does not read callouts: it may or may not. Neither puts anybody on a day of
 * approved leave.
 */
function calloutsText(
  callouts: readonly WaitingCallout[],
  optionId?: string,
): string[] {
  const say = (
    list: readonly WaitingCallout[],
    one: (name: string) => string,
    many: string | ((named: readonly WaitingCallout[]) => string),
  ): string[] => {
    if (list.length === 0) return [];
    const named = list
      .slice(0, 3)
      .map((c) => `${c.name} (${formatDay(c.date)}, ${inWords(c.shiftType)})`);
    const more = list.length - named.length;
    const who = listOf([...named, ...(more > 0 ? [`${more} more`] : [])]);
    return [
      list.length === 1
        ? `Callout of ${who}: ${one(list[0].name)}`
        : `Callouts of ${who}: ${typeof many === "string" ? many : many(list.slice(0, 3))}`,
    ];
  };
  if (optionId !== undefined) {
    const inOption = (c: WaitingCallout) =>
      c.onLeave ? undefined : c.options.find((o) => o.id === optionId);
    const back = (c: WaitingCallout) => inOption(c)?.onShift === true;
    // Not back on that shift, but on another one of the same date (1.41.9).
    const instead = (c: WaitingCallout): string =>
      listOf(
        (inOption(c)?.otherShifts ?? []).map(
          (t) => `${t === c.shiftType ? "another" : "the"} ${inWords(t)} shift`,
        ),
      );
    const off = callouts.filter((c) => !back(c));
    return [
      ...say(
        callouts.filter(back),
        (name) =>
          `this option was made before the callout, so applying it puts ${name} back on that shift. Log the callout again afterwards.`,
        "this option was made before the callouts, so applying it puts these nurses back on those shifts. Log the callouts again afterwards.",
      ),
      ...say(
        off.filter((c) => !instead(c)),
        (name) => `this option does not put ${name} back on that shift.`,
        "this option does not put these nurses back on those shifts.",
      ),
      ...say(
        off.filter((c) => instead(c)),
        (name) =>
          `this option does not put ${name} back on that shift; it has ${name} on ${instead(off.find((c) => instead(c))!)} that day instead.`,
        (named) =>
          `this option does not put these nurses back on those shifts; it has them on another shift that day instead: ${named.map((c) => `${c.name} on ${instead(c)}`).join(", ")}.`,
      ),
    ];
  }
  return [
    ...say(
      callouts.filter((c) => !c.onLeave),
      (name) =>
        `the new schedule does not know about the callout and may put ${name} on that shift again. Check that shift afterwards.`,
      "the new schedule does not know about the callouts and may put these nurses on those shifts again. Check those shifts afterwards.",
    ),
    ...say(
      callouts.filter((c) => c.onLeave),
      (name) =>
        `${name} is on approved leave that day and is not put on that shift.`,
      "these nurses are on approved leave on those days and are not put on those shifts.",
    ),
  ];
}

/**
 * The requests that are closed when these schedules are written again: the one
 * text for Generate, "Generate all units" and Apply, a line for the requests and
 * one for each sentence about callouts (`ClosesRequests` shows them); null when
 * none is waiting. A message goes to both nurses of a waiting swap and to those who
 * raised a hand, and to nobody else (`tellClosedRequests`). `optionId`: the option
 * about to be applied; without it the schedule is generated.
 */
export function closesRequestsLines(
  replaced: readonly { waitingRequests?: WaitingRequests }[],
  optionId?: string,
): string[] | null {
  const callouts = replaced.flatMap((r) => r.waitingRequests?.callouts ?? []);
  const sum = (kind: "swaps" | "openShifts" | "raisedHands") =>
    replaced.reduce((n, r) => n + (r.waitingRequests?.[kind] ?? 0), 0);
  const kinds = (
    [
      [sum("swaps"), "shift swap"],
      [callouts.length, "callout"],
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
  return [
    `This closes ${countOf(total, "request")} still waiting on ${on}: ${listOf(kinds.map(([n, kind]) => countOf(n, kind)))}. ` +
      (told.length > 0
        ? `In the nurse app, ${listOf(told)} is told that the request was closed because the schedule was changed.`
        : "No nurse gets a message about it."),
    ...calloutsText(callouts, optionId),
  ];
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
  return schedule.assignmentCount > 0 || closesRequestsLines([schedule])
    ? "ask"
    : "start";
}
