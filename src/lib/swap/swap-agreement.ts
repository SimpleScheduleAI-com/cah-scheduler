/**
 * Who has agreed to a swap request, and the words for where it stands. Pure, so
 * the routes and both pages read one definition.
 *
 * A directed swap happens only when both nurses agree (founder, 2026-12-23).
 * The agreements are lines in `validation_notes` of the request:
 * - the colleague has agreed when there is an `ACCEPTED_NOTE` line;
 * - the nurse who asked agrees by asking, so nothing is written for her. Only a
 *   request the manager entered for two nurses carries `NOBODY_AGREED_NOTE`,
 *   until it is replaced by a `REQUESTER_ACCEPTED_NOTE` line.
 */

/** What the colleague's "accept" writes, followed by her name and the date. */
export const ACCEPTED_NOTE = "Accepted by target nurse";
const REQUESTER_ACCEPTED_NOTE = "Accepted by requesting nurse";
/** A request the manager entered without either nurse's agreement. */
export const NOBODY_AGREED_NOTE = "Requesting nurse has not agreed yet";

export type SwapSideName = "requester" | "colleague";

interface AgreementFacts {
  requestingStaffId: string;
  targetStaffId: string | null;
  targetAssignmentId: string | null;
  validationNotes: string | null;
}

/** An open request names no colleague's shift: approving it posts the shift. */
export function isOpenSwap(
  request: Pick<AgreementFacts, "targetStaffId" | "targetAssignmentId">,
): boolean {
  return !request.targetStaffId || !request.targetAssignmentId;
}

const linesOf = (notes: string | null | undefined) =>
  notes ? notes.split("\n") : [];

const isAgreementLine = (line: string) =>
  line === NOBODY_AGREED_NOTE ||
  line.startsWith(ACCEPTED_NOTE) ||
  line.startsWith(REQUESTER_ACCEPTED_NOTE);

/** Whether this side's agreement is on record. */
export function hasAgreed(
  request: Pick<AgreementFacts, "validationNotes">,
  side: SwapSideName,
): boolean {
  const lines = linesOf(request.validationNotes);
  return side === "colleague"
    ? lines.some((l) => l.startsWith(ACCEPTED_NOTE))
    : !lines.includes(NOBODY_AGREED_NOTE);
}

/** The notes once this side has agreed. */
export function withAgreement(
  notes: string | null,
  side: SwapSideName,
  name: string,
  date: string,
): string {
  const lines = linesOf(notes);
  if (side === "colleague")
    return [`${ACCEPTED_NOTE} ${name} on ${date}`, ...lines].join("\n");
  return [
    ...lines.filter((l) => l !== NOBODY_AGREED_NOTE),
    `${REQUESTER_ACCEPTED_NOTE} ${name} on ${date}`,
  ].join("\n");
}

/** The sides whose agreement is still missing; none for an open request. */
export function sidesStillToAgree(request: AgreementFacts): SwapSideName[] {
  if (isOpenSwap(request)) return [];
  return (["requester", "colleague"] as const).filter(
    (side) => !hasAgreed(request, side),
  );
}

/** Whether the manager entered the request for its two nurses. */
export function enteredByManager(
  request: Pick<AgreementFacts, "validationNotes">,
): boolean {
  return linesOf(request.validationNotes).some(
    (l) => l === NOBODY_AGREED_NOTE || l.startsWith(REQUESTER_ACCEPTED_NOTE),
  );
}

/**
 * The side on which this nurse is asked for her agreement, and whether she gave
 * it; null when nobody asks her (she made the request, or is not in it).
 */
export function askedToAgree(
  request: AgreementFacts,
  staffId: string,
): { side: SwapSideName; agreed: boolean } | null {
  if (request.targetStaffId === staffId)
    return { side: "colleague", agreed: hasAgreed(request, "colleague") };
  if (request.requestingStaffId === staffId && enteredByManager(request))
    return { side: "requester", agreed: hasAgreed(request, "requester") };
  return null;
}

/** Whose agreement a request waits for, as the routes return it. */
export interface NotAgreed {
  /** Plain sentence for the nurse manager. */
  message: string;
  waitingFor: { staffId: string; name: string }[];
}

export function notAgreedMessage(
  waiting: { firstName: string; lastName: string }[],
): string {
  const names = waiting.map((p) => `${p.firstName} ${p.lastName}`);
  return waiting.length > 1
    ? `${names.join(" and ")} have not agreed to this swap yet. It can be approved once both accept.`
    : `${names[0]} has not agreed to this swap yet. It can be approved once ${waiting[0].firstName} accepts.`;
}

// ─── Withdrawn and declined ─────────────────────────────────────────────────

/** The reason a request is closed with when the nurse who asked takes it back. */
export const withdrawnReason = (name: string) => `${name} withdrew the request`;

const isWithdrawn = (reason: string | null) =>
  / withdrew the request$/.test(reason ?? "");

/** The nurse who asked can take her request back until it is decided. */
export function canWithdraw(
  request: { requestingStaffId: string; status: string },
  staffId: string,
): boolean {
  return request.requestingStaffId === staffId && request.status === "pending";
}

/** The reason a declined request is closed with. */
export const declinedReason = (name: string) => `${name} declined the swap`;

/** Who declined, from the reason (the second form is from before 1.32.11). */
function declinedBy(reason: string | null): string | null {
  return (
    reason?.match(/^(.+) declined the swap$/)?.[1] ??
    reason?.match(/^Declined by (.+)$/)?.[1] ??
    null
  );
}

/** The rules a denied swap would break, kept with the request: full sentences. */
export const denialNotes = (violations: { description: string }[]): string =>
  violations.map((v) => v.description).join(" ");

/** Why a request was denied, or null. A recorded agreement is not a reason. */
export function denialText(request: {
  status: string;
  denialReason: string | null;
  validationNotes: string | null;
}): string | null {
  if (request.status !== "denied") return null;
  if (request.denialReason) return request.denialReason;
  return (
    linesOf(request.validationNotes)
      .filter((l) => !isAgreementLine(l))
      .join("\n") || null
  );
}

// ─── Where it stands ────────────────────────────────────────────────────────

interface Person {
  firstName: string;
  lastName: string;
}

export interface SwapStanding {
  /**
   * Waiting for a nurse, ready for the manager, decided, or stopped: nobody has
   * decided it, and it can no longer go ahead.
   */
  standing: "waiting" | "ready" | "decided" | "stopped";
  text: string;
}

export function swapStanding(
  request: AgreementFacts & {
    status: "pending" | "approved" | "denied" | "cancelled";
    denialReason: string | null;
    requestor: Person | null;
    target: Person | null;
    /** Why it can no longer go ahead (`swapStopRule`), as the list route says it. */
    stopped?: string | null;
  },
  reader: "manager" | "nurse",
  /** The nurse who reads it on her own page: what she did herself reads "You". */
  readerId?: string | null,
): SwapStanding {
  const readerSide =
    readerId === request.requestingStaffId
      ? request.requestor
      : readerId === request.targetStaffId
        ? request.target
        : null;
  if (request.status !== "pending") {
    if (request.status === "cancelled" && isWithdrawn(request.denialReason))
      return {
        standing: "decided",
        // Only the nurse who asked can withdraw.
        text:
          readerId === request.requestingStaffId
            ? withdrawnReason("You")
            : request.denialReason!,
      };
    const name =
      request.status === "denied" ? declinedBy(request.denialReason) : null;
    const who =
      name &&
      readerSide &&
      name === `${readerSide.firstName} ${readerSide.lastName}`
        ? "You"
        : name;
    return {
      standing: "decided",
      text: who
        ? `${who} declined`
        : request.status.charAt(0).toUpperCase() + request.status.slice(1),
    };
  }
  if (request.stopped) return { standing: "stopped", text: "Cannot go ahead" };
  const waiting = sidesStillToAgree(request);
  if (waiting.length > 0) {
    const names = waiting.map((side) => {
      const p = side === "requester" ? request.requestor : request.target;
      return p ? `${p.firstName} ${p.lastName}` : "a nurse";
    });
    return {
      standing: "waiting",
      text: `Waiting for ${names.join(" and ")} to agree`,
    };
  }
  const isOpen = isOpenSwap(request);
  if (reader === "nurse")
    return {
      standing: "ready",
      text: isOpen
        ? "Waiting for your manager"
        : "Both agreed: waiting for your manager",
    };
  return {
    standing: "ready",
    text: isOpen
      ? "Ready for your decision"
      : "Both agreed: ready for your decision",
  };
}
