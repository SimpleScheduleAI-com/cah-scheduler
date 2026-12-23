/**
 * What the change log stores as codes, in words (1.33.2): used by every list
 * that shows it (dashboard, change log and its download, history windows).
 */

const ENTITIES: Record<string, string> = {
  assignment: "Assignment",
  schedule: "Schedule",
  shift: "Shift",
  unit: "Unit",
  staff: "Staff",
  rule: "Rule",
  scenario: "Schedule option",
  callout: "Callout",
  leave: "Leave",
  swap_request: "Swap request",
  open_shift: "Open shift",
  prn_availability: "PRN availability",
};

/** "open_shift" as "Open shift". */
export function entityWords(entityType: string): string {
  const known = ENTITIES[entityType];
  if (known) return known;
  const words = entityType.replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const PERFORMERS: Record<string, string> = {
  nurse_manager: "the nurse manager",
  charge_nurse: "the charge nurse",
  system: "the app",
};

/** Who did it, to read after "by": the name when one was stored, else the role. */
export const performerWords = (performedBy: string): string =>
  PERFORMERS[performedBy] ?? performedBy;
