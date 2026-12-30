/** How many candidates a replacement list shows before "Show all". */
export const CANDIDATES_SHOWN = 3;

/**
 * The candidates a list shows: the first of those who can take the shift and the
 * first of those who cannot, or everybody once the manager asked for all.
 */
export function visibleCandidates<T extends object>(
  candidates: T[],
  all: boolean,
): T[] {
  if (all) return candidates;
  // The open-shift list holds only nurses who can take it, so has no such field.
  const refused = (c: T) => "isEligible" in c && c.isEligible === false;
  const can = candidates.filter((c) => !refused(c));
  const cannot = candidates.filter(refused);
  return [
    ...can.slice(0, CANDIDATES_SHOWN),
    ...cannot.slice(0, CANDIDATES_SHOWN),
  ];
}

/** False for a nurse a rule keeps off the shift, or who works that day ("Busy"). */
const canTake = (c: object): boolean =>
  !("isEligible" in c && c.isEligible === false) &&
  !("isAvailable" in c && c.isAvailable === false);

/**
 * The people a replacement window shows (Open Shifts and Callouts), in the order
 * they stand: own staff who can take the shift, agency nurses who can, and who
 * cannot. The best agency nurse on the staff list is always there, so she is seen
 * also when three staff nurses can take the shift. The entry for an outside
 * agency names nobody and has its own line on the page. `total` is everybody.
 */
export function shownCandidates<T extends { staffId: string; source: string }>(
  candidates: T[],
  all: boolean,
): { staff: T[]; agency: T[]; cannot: T[]; total: number } {
  const people = candidates.filter((c) => c.staffId !== "agency");
  const isAgencyChoice = (c: T) => c.source === "agency" && canTake(c);
  const agency = people.filter(isAgencyChoice);
  const others = visibleCandidates(
    people.filter((c) => !isAgencyChoice(c)),
    all,
  );
  return {
    staff: others.filter(canTake),
    agency: all ? agency : agency.slice(0, 1),
    cannot: others.filter((c) => !canTake(c)),
    total: people.length,
  };
}
