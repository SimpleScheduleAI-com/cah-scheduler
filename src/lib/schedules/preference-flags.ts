/**
 * What the Fairness Flags card says about Staff Preference Match flags. A shift
 * that ends on the first day of approved leave is flagged under that rule
 * (rules/preference-match.ts) but is not an unmet preference, so it is counted
 * and worded by itself. It is told apart by the flag's `kind`, never its text.
 */
import type { RuleViolation } from "@/lib/engine/rules/types";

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
