/**
 * Trimmed, case-insensitive match of `typed` against `unitNames`; returns the
 * stored name or null. A blank `typed` never matches.
 */
export function matchUnitName(
  typed: string,
  unitNames: readonly string[],
): string | null {
  const wanted = typed.trim().toLowerCase();
  if (wanted === "") return null;
  return unitNames.find((n) => n.trim().toLowerCase() === wanted) ?? null;
}
