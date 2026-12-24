/** What the manager's Deny window says, and how far ahead a nurse's swap form looks. Pure. */

export interface SwapNurse {
  name: string;
  /** Has an active sign-in, so the nurse reads the app's message. */
  canSignIn: boolean;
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
