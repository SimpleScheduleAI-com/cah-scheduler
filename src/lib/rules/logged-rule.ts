import type { rule } from "@/db/schema";

type Rule = typeof rule.$inferSelect;

/** The settings of a rule as the change log holds them, before and after. */
export const loggedRule = (
  r: Rule,
): Pick<Rule, "ruleType" | "weight" | "isActive" | "parameters"> => ({
  ruleType: r.ruleType,
  weight: r.weight,
  isActive: r.isActive,
  parameters: r.parameters,
});
