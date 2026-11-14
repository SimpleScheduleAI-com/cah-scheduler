import type { RuleEvaluator, RuleContext, RuleViolation } from "./types";
import { canBeCharge } from "@/lib/staffing/qualifications";

export const chargeNurseRule: RuleEvaluator = {
  id: "charge-nurse",
  name: "Charge Nurse Required",
  type: "hard",
  category: "staffing",
  evaluate(context: RuleContext): RuleViolation[] {
    const violations: RuleViolation[] = [];

    for (const [shiftId, shift] of context.shiftMap) {
      if (!shift.requiresChargeNurse) continue;

      const shiftAssignments = context.assignments.filter(
        (a) => a.shiftId === shiftId,
      );

      const hasChargeNurse = shiftAssignments.some((a) => {
        const staff = context.staffMap.get(a.staffId);
        // Valid charge: flagged as charge on this assignment AND the nurse can be
        // charge (an RN, charge-qualified, Level 4+; see canBeCharge). Level 1–3
        // and any LVN or CNA cannot be charge whatever their flags say.
        return a.isChargeNurse && canBeCharge(staff);
      });

      if (!hasChargeNurse && shiftAssignments.length > 0) {
        violations.push({
          ruleId: "charge-nurse",
          ruleName: "Charge Nurse Required",
          ruleType: "hard",
          shiftId,
          description: `Shift on ${shift.date} (${shift.shiftType}) requires a charge nurse but none assigned`,
        });
      }
    }

    return violations;
  },
};
