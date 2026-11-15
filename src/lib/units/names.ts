/**
 * Trimmed match of `typed` against `unitNames`; returns the stored name or
 * null. A stored name that equals `typed` exactly wins; otherwise the first
 * stored name that matches ignoring case and surrounding spaces. A blank
 * `typed` never matches.
 */
export function matchUnitName(
  typed: string,
  unitNames: readonly string[],
): string | null {
  const trimmed = typed.trim();
  if (trimmed === "") return null;
  if (unitNames.includes(trimmed)) return trimmed;
  const wanted = trimmed.toLowerCase();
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
 * dropped, duplicates removed. A value equal to one the nurse already has
 * stored (`stored`, compared exactly after trimming) is accepted and kept as
 * it is even when it names no current unit, so a stale value does not block an
 * unrelated edit; a new value that names no unit is still refused.
 */
export function resolveStaffUnits(
  input: { homeUnit?: unknown; crossTrainedUnits?: unknown },
  unitNames: readonly string[],
  stored: { homeUnit?: string | null; crossTrainedUnits?: string[] } = {},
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
      if (match !== null) result.homeUnit = match;
      else if (stored.homeUnit === typed) result.homeUnit = typed;
      else return notFound(typed);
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
      let match = matchUnitName(typed, unitNames);
      if (match === null) {
        if (!(stored.crossTrainedUnits ?? []).includes(typed))
          return notFound(typed);
        match = typed;
      }
      if (!resolved.includes(match)) resolved.push(match);
    }
    result.crossTrainedUnits = resolved;
  }

  return result;
}
