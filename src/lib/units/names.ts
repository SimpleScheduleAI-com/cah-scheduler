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

/**
 * The home unit a new-staff form starts with: the hospital's only unit when it
 * has exactly one, otherwise none (the manager must choose).
 */
export function defaultHomeUnit(unitNames: readonly string[]): string | null {
  return unitNames.length === 1 ? unitNames[0] : null;
}

/**
 * Resolves the unit names of a staff request against the stored unit names. A
 * name that matches (ignoring case and surrounding spaces) is replaced by the
 * unit's own name; one that matches nothing is an error naming it. A field the
 * request leaves out (undefined) stays out of the result; a blank or null home
 * unit resolves to null; cross-trained entries are resolved one by one, blanks
 * dropped, duplicates removed.
 */
export function resolveStaffUnits(
  input: { homeUnit?: unknown; crossTrainedUnits?: unknown },
  unitNames: readonly string[],
):
  | { homeUnit?: string | null; crossTrainedUnits?: string[] }
  | { error: string } {
  const notFound = (typed: string) => ({
    error: `No unit named "${typed}". Add it under Units first.`,
  });
  const result: { homeUnit?: string | null; crossTrainedUnits?: string[] } = {};

  if (input.homeUnit !== undefined) {
    const typed =
      typeof input.homeUnit === "string" ? input.homeUnit.trim() : "";
    if (input.homeUnit === null || typed === "") {
      result.homeUnit = null;
    } else {
      const match = matchUnitName(typed, unitNames);
      if (match === null) return notFound(typed);
      result.homeUnit = match;
    }
  }

  if (input.crossTrainedUnits !== undefined) {
    const entries = Array.isArray(input.crossTrainedUnits)
      ? input.crossTrainedUnits
      : [];
    const resolved: string[] = [];
    for (const entry of entries) {
      const typed = typeof entry === "string" ? entry.trim() : String(entry);
      if (typed === "") continue;
      const match = matchUnitName(typed, unitNames);
      if (match === null) return notFound(typed);
      if (!resolved.includes(match)) resolved.push(match);
    }
    result.crossTrainedUnits = resolved;
  }

  return result;
}
