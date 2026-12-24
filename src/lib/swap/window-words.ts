/**
 * The words of the manager's swap window: what happens after a request is saved,
 * how a shift is named in its lists, and what a denial does. Pure.
 */
import { formatDay } from "@/lib/date/display";

export interface SwapNurse {
  name: string;
  /** Has an active sign-in, so the request can be answered on the nurse's own page. */
  canSignIn: boolean;
}

const AFTER_BOTH = "It comes to you for approval when both have agreed.";

/**
 * What happens to a request between two nurses once it is saved. A nurse without
 * a sign-in is asked by nobody and reads no message: only the manager can record
 * the yes ("Review", record-agreement.ts), and until then the request waits.
 */
export function swapNextSteps({
  nurses,
  bothAgreed,
}: {
  nurses: readonly [SwapNurse, SwapNurse];
  bothAgreed: boolean;
}): string[] {
  const asked = nurses.filter((n) => n.canSignIn);
  const cannot = nurses.filter((n) => !n.canSignIn);
  if (bothAgreed)
    return [
      "The request is ready for your approval as soon as you save it. Both nurses get a message that you recorded their agreement.",
      ...cannot.map(
        (n) =>
          `${n.name} has no sign-in to this app and will not see the message: tell them yourself.`,
      ),
    ];
  const ask =
    asked.length === 2
      ? "Both nurses are asked to confirm on their phones. "
      : asked.length === 1
        ? `${asked[0].name} is asked to confirm on the phone. `
        : "";
  return [
    `${ask}${AFTER_BOTH}`,
    ...cannot.map(
      (n) =>
        `${n.name} has no sign-in to this app, so nobody asks them and the request waits. When they tell you yes, open "Review" on the request and choose "Record that ${n.name} agreed".`,
    ),
  ];
}

/** A shift in the window's lists. One of a draft can still change, so it says so. */
export function swapShiftLabel(a: {
  date: string;
  shiftName: string;
  startTime: string;
  endTime: string;
  scheduleName: string;
  scheduleStatus: string;
}): string {
  const shift = `${formatDay(a.date)} — ${a.shiftName} (${a.startTime}–${a.endTime})`;
  return a.scheduleStatus === "draft"
    ? `${shift}, ${a.scheduleName}, draft`
    : shift;
}

/**
 * What a denial does and who hears of it. Only a nurse with a sign-in reads the
 * app's message. `colleague`: null for an open request.
 */
export function denySwapText({
  requester,
  colleague,
}: {
  requester: SwapNurse;
  colleague: SwapNurse | null;
}): string {
  const nurses = colleague ? [requester, colleague] : [requester];
  const told = nurses.filter((n) => n.canSignIn);
  const cannot = nurses.filter((n) => !n.canSignIn);
  const keep = colleague
    ? `${requester.name} and ${colleague.name} keep their shifts`
    : `${requester.name} keeps the shift`;
  const who =
    told.length === 2
      ? "both are"
      : told.length === 1
        ? `${colleague ? told[0].name : ""} is`.trim()
        : null;
  return [
    who
      ? `${keep}, and ${who} told in the app, with your reason if you give one.`
      : `${keep}.`,
    ...cannot.map((n) => `${n.name} has no sign-in: tell them yourself.`),
    "This cannot be undone.",
  ].join(" ");
}

/** How far ahead a nurse is offered colleagues' shifts on the swap form. */
export const SWAP_DAYS_AHEAD = 35;
