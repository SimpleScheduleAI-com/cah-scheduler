/**
 * Rule names and descriptions that changed after databases already held the
 * old ones, by evaluator id (the `parameters.evaluator` of a rule row). The
 * Rules page shows these instead of the stored text, so an existing database
 * reads the current name without a data write; the seed and the Excel import
 * write them for new databases. Client-safe: no imports.
 */
export const WEEKEND_LIMIT_RULE_NAME = "Weekends Over the Limit";

export const WEEKEND_LIMIT_RULE_DESCRIPTION =
  "A weekend is Saturday and Sunday together. Regular staff should not work more weekends than the unit's weekend number (scaled to the schedule's length); each weekend over it is flagged";

export const CURRENT_RULE_TEXT: Record<
  string,
  { name: string; description: string }
> = {
  "weekend-count": {
    name: WEEKEND_LIMIT_RULE_NAME,
    description: WEEKEND_LIMIT_RULE_DESCRIPTION,
  },
};

/** The name and description to show for a rule row: the current text for its evaluator, else what is stored. */
export function ruleText(rule: {
  name: string;
  description?: string | null;
  parameters?: Record<string, unknown> | null;
}): { name: string; description: string } {
  const evaluator = rule.parameters?.evaluator;
  const current =
    typeof evaluator === "string" ? CURRENT_RULE_TEXT[evaluator] : undefined;
  return current ?? { name: rule.name, description: rule.description ?? "" };
}
