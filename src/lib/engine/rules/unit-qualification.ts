import type { RuleEvaluator, RuleContext, RuleViolation } from "./types";
import { isQualifiedForUnit } from "@/lib/staffing/unit-qualification";

/**
 * Unit Qualification Rule (Hard, always active)
 * A nurse works only in her home unit or a unit she is cross-trained for.
 * One violation per working assignment whose nurse is not qualified for the
 * shift's unit. Agency staff are exempt (they are brought in for a unit).
 * The context holds working assignments only (cancelled, called-out and
 * swapped ones are left out by buildContext).
 */
export const unitQualificationRule: RuleEvaluator = {
  id: "unit-qualification",
  name: "Unit Qualification",
  type: "hard",
  category: "staffing",
  evaluate: (context: RuleContext): RuleViolation[] => {
    const violations: RuleViolation[] = [];

    for (const a of context.assignments) {
      const member = context.staffMap.get(a.staffId);
      if (!member) continue;
      if (member.employmentType === "agency") continue;

      const unit = context.shiftMap.get(a.shiftId)?.unit ?? a.unit;
      if (isQualifiedForUnit(member, unit)) continue;

      violations.push({
        ruleId: "unit-qualification",
        ruleName: "Unit Qualification",
        ruleType: "hard",
        shiftId: a.shiftId,
        staffId: a.staffId,
        description: `${member.firstName} ${member.lastName} is not trained for ${unit} (home unit: ${member.homeUnit ?? "none"})`,
      });
    }

    return violations;
  },
};
