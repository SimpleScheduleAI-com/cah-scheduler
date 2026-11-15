/**
 * Rules that can never be switched off: the Rules page shows "Always active"
 * for them and the rules API refuses to deactivate them. Keyed by evaluator id.
 */
export const ALWAYS_ACTIVE_RULES: ReadonlySet<string> = new Set([
  "no-overlapping-shifts",
  "unit-qualification",
]);
