import type { RuleEvaluator, RuleContext, RuleViolation } from "./types";
import { inSchedulesNamed } from "@/lib/staffing/outside-conflicts";
import { runDays } from "./consecutive-runs";

export const maxConsecutiveRule: RuleEvaluator = {
  id: "max-consecutive",
  name: "Maximum Consecutive Days",
  type: "hard",
  category: "rest",
  evaluate(context: RuleContext): RuleViolation[] {
    const violations: RuleViolation[] = [];
    const maxDays = (context.ruleParameters.maxConsecutiveDays as number) ?? 5;

    // The hospital's limit. Runs include the outside assignments' worked dates
    // (before and after the schedule, and other units' days inside it), so a
    // run spanning the schedule boundary or two units is counted; a violation
    // is only emitted for a day she works in the current schedule (`runDays`).
    // A nurse's own, lower limit is a preference: preference-match flags it.
    for (const day of runDays(context)) {
      // The first day of a run is never over a limit, whatever is stored (a
      // cleared field on the Rules page stores 0).
      if (day.length < 2 || !(day.length > maxDays)) continue;
      const staff = context.staffMap.get(day.staffId);
      violations.push({
        ruleId: "max-consecutive",
        ruleName: "Maximum Consecutive Days",
        ruleType: "hard",
        shiftId: day.shiftId,
        staffId: day.staffId,
        description: `${staff?.firstName} ${staff?.lastName} working ${day.length} consecutive days (${day.start} to ${day.date}), max allowed: ${maxDays}${day.outsideDays > 0 ? ` (${day.outsideDays} of them ${inSchedulesNamed(day.outsideSchedules)})` : ""}`,
      });
    }

    return violations;
  },
};
