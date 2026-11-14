import type { RuleEvaluator, RuleContext, RuleViolation } from "./types";
import { shiftNeed } from "@/lib/staffing/need";
import { computeCoverage, formatCounts } from "@/lib/staffing/coverage";

export const minStaffRule: RuleEvaluator = {
  id: "min-staff",
  name: "Minimum Staff Per Shift",
  type: "hard",
  category: "staffing",
  evaluate(context: RuleContext): RuleViolation[] {
    const violations: RuleViolation[] = [];

    for (const [shiftId, shift] of context.shiftMap) {
      if (shift.countsTowardStaffing === false) continue;

      // How many staff the shift needs, by role, comes from the one shared
      // calculation (band, night numbers, unit floor); this rule only checks
      // who is on the shift against it.
      const need = shiftNeed(shift, context);
      const roles = context.assignments
        .filter((a) => a.shiftId === shiftId)
        .map((a) => context.staffMap.get(a.staffId)?.role ?? "");
      const coverage = computeCoverage(roles, need);

      if (need.typed) {
        if (coverage.shortTotal === 0) continue;
        const { rn, lvn, cna } = coverage.have;
        violations.push({
          ruleId: "min-staff",
          ruleName: "Minimum Staff Per Shift",
          ruleType: "hard",
          shiftId,
          description: `Shift on ${shift.date} (${shift.shiftType}) is short ${formatCounts(coverage.short)} — needs ${formatCounts(need)}; has ${formatCounts({ rn, lvn, cna })}`,
        });
      } else if (roles.length < need.total) {
        violations.push({
          ruleId: "min-staff",
          ruleName: "Minimum Staff Per Shift",
          ruleType: "hard",
          shiftId,
          description: `Shift on ${shift.date} (${shift.shiftType}) has ${roles.length} staff, requires ${need.total}`,
        });
      }
    }

    return violations;
  },
};
