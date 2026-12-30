/**
 * What the Fairness Flags card says about Staff Preference Match flags. A shift
 * that ends on the first day of approved leave is flagged under that rule
 * (rules/preference-match.ts) but is not an unmet preference, so it is counted
 * and worded by itself. It is told apart by the flag's `kind`, never its text.
 */
import type { RuleViolation } from "@/lib/engine/rules/types";
import { DAYS_OFF_GAVE_WAY } from "@/lib/scenarios/variant-wording";

type Flag = Pick<RuleViolation, "ruleId" | "ruleName" | "kind">;

export function countPreferenceFlags(flags: readonly Flag[]): {
  mismatches: number;
  nightsBeforeLeave: number;
} {
  let mismatches = 0;
  let nightsBeforeLeave = 0;
  for (const f of flags) {
    if (f.kind === "night-before-leave") nightsBeforeLeave++;
    else if (
      f.ruleId?.includes("preference") ||
      f.ruleName?.toLowerCase().includes("preference")
    )
      mismatches++;
  }
  return { mismatches, nightsBeforeLeave };
}

/**
 * The card's sentence about those shifts, null when there are none. It does not
 * say that nobody could take them: leave may have been approved after the
 * schedule was made, the manager may have placed the shift, and an on-call
 * shift is never swapped.
 */
export function leaveNightsNote(count: number): string | null {
  if (count === 0) return null;
  const subject = count === 1 ? "1 shift ends" : `${count} shifts end`;
  return `${subject} on the first day of a nurse's approved leave: when the app makes a schedule it swaps such a night away only if that costs nobody a preference, a weekend, a holiday or overtime.`;
}

/** What the Fairness Flags card calls the rule "Staff Preference Match". */
export const UNMET_PREFERENCES = "Unmet preferences";
/**
 * A nurse's flags of that rule are listed under this: it holds all four kinds of
 * `preferenceFlagRows`, so it says more than the cards' "Unmet preferences".
 */
export const PREFERENCES = "Preferences, days off or leave";

/**
 * The rows the card lists for that rule, in the option cards' words (1.38.0):
 * the rule flags unmet preferences, weekend days off that gave way, days worked
 * in a row past a nurse's own limit, and shifts that end on the first day of
 * leave. `unmet` and `gaveWay` are the cards' two counts for the schedule as it
 * stands (two rows since 1.38.2); the rows add up to the flags.
 */
export function preferenceFlagRows(
  flags: readonly Flag[],
  unmet: number,
  gaveWay: number,
): { label: string; count: number }[] {
  const { mismatches, nightsBeforeLeave } = countPreferenceFlags(flags);
  const asked = Math.min(unmet, mismatches);
  const daysOff = Math.min(gaveWay, mismatches - asked);
  return [
    { label: UNMET_PREFERENCES, count: asked },
    { label: DAYS_OFF_GAVE_WAY, count: daysOff },
    {
      label: "Days in a row past a nurse's own limit",
      count: mismatches - asked - daysOff,
    },
    {
      label: "Shifts ending on the first day of leave",
      count: nightsBeforeLeave,
    },
  ].filter((r) => r.count > 0);
}

/** Whether a flag is of that rule, by its id. */
export const isPreferenceFlag = (f: Pick<Flag, "ruleId">): boolean =>
  f.ruleId === "preference-match";
