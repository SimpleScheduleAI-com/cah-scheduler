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
