/**
 * The competency level of a staff member added by hand. It has no default
 * (founder, 2026-12-23): Level 1 means "always with a Level 5 preceptor", so a
 * level nobody chose kept people from being offered for cover. The Excel import
 * uses Level 3 for a row without one. No database: the form uses it too.
 */
export const LEVEL_MISSING =
  "Choose a competency level (1 to 5) for this staff member.";

/** What the levels change in scheduling, shown under the field. */
export const LEVEL_HELP =
  "Level 1 must work with a Level 5 preceptor on every shift. Level 2 needs a Level 4 or 5 RN on the same shift in ICU and ER. Level 3 has no such limit. An RN at Level 4 or 5 can be charge nurse if marked charge qualified.";

/** A whole level from 1 to 5, or null when none was chosen. */
export function competencyLevelOf(value: unknown): number | null {
  return typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= 5
    ? value
    : null;
}
