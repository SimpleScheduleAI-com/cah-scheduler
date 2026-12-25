/**
 * The publish gate (founder, 2026-12-02: "a manager has to post something").
 *
 * A schedule with open staffing gaps (a shift missing people the roster may not
 * have, for example four of six charge nurses on leave in one week) can be
 * published with a recorded reason. A hard rule that protects a person (rest,
 * 60 hours, overlapping shifts, leave, competency, days in a row, per-diem
 * availability, unit qualification, on-call limits) never can: removing that
 * assignment always fixes it. One pure function, used by the server
 * (`PUT /api/schedules/[id]`) and by the schedule page.
 */

/** Hard rules whose violation is an open staffing gap: a shift missing people the roster may not have. */
export const GAP_RULE_IDS: readonly string[] = [
  "min-staff",
  "charge-nurse",
  "level2-supervision",
  "patient-ratio",
];

export type PublishMode = "clear" | "needs_reason" | "blocked";

export interface PublishGate<V extends { ruleId: string }> {
  mode: PublishMode;
  /** Violations of GAP_RULE_IDS. */
  gaps: V[];
  /** Every other hard violation: must be fixed before publishing. */
  blocking: V[];
}

/** clear: no hard violation; blocked: at least one is not a gap; needs_reason: all are gaps. */
export function publishGate<V extends { ruleId: string }>(
  hardViolations: V[],
): PublishGate<V> {
  const gaps: V[] = [];
  const blocking: V[] = [];
  for (const v of hardViolations) {
    (GAP_RULE_IDS.includes(v.ruleId) ? gaps : blocking).push(v);
  }
  const mode: PublishMode =
    blocking.length > 0
      ? "blocked"
      : gaps.length > 0
        ? "needs_reason"
        : "clear";
  return { mode, gaps, blocking };
}

const openGaps = (n: number) => `${n} open ${n === 1 ? "gap" : "gaps"}`;

/**
 * "1 to fix before publishing, 2 open gaps": what a count of both is made of
 * (1.40.2). The tile, the line above the grid, the lower box and a shift's
 * window all say it this way, so none calls a gap something that locks Publish.
 */
export function splitWords(blocking: number, gaps: number): string {
  return [
    ...(blocking > 0 ? [`${blocking} to fix before publishing`] : []),
    ...(gaps > 0 ? [openGaps(gaps)] : []),
  ].join(", ");
}

/** Gap counts by rule, for the dialog and the audit entry, in GAP_RULE_IDS order. */
export function summariseGaps<V extends { ruleId: string; ruleName?: string }>(
  gaps: V[],
): { ruleId: string; ruleName: string; count: number }[] {
  const out: { ruleId: string; ruleName: string; count: number }[] = [];
  for (const ruleId of GAP_RULE_IDS) {
    const ofRule = gaps.filter((g) => g.ruleId === ruleId);
    if (ofRule.length === 0) continue;
    out.push({
      ruleId,
      ruleName: ofRule[0].ruleName ?? ruleId,
      count: ofRule.length,
    });
  }
  return out;
}
