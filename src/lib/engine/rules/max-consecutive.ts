import type { RuleEvaluator, RuleContext, RuleViolation } from "./types";

export const maxConsecutiveRule: RuleEvaluator = {
  id: "max-consecutive",
  name: "Maximum Consecutive Days",
  type: "hard",
  category: "rest",
  evaluate(context: RuleContext): RuleViolation[] {
    const violations: RuleViolation[] = [];
    const maxDays = (context.ruleParameters.maxConsecutiveDays as number) ?? 5;

    // Group assignments by staff — include the outside assignments' worked
    // dates (before and after the schedule, and other units' days inside it)
    // so runs spanning the schedule boundary or two units are counted.
    // Violations are only emitted for days she works in the current schedule
    // (see gate below).
    const ownDates = new Map<string, Set<string>>();
    const staffAssignments = new Map<string, Set<string>>();
    for (const a of context.assignments) {
      const own = ownDates.get(a.staffId) ?? new Set<string>();
      own.add(a.date);
      ownDates.set(a.staffId, own);
      const dates = staffAssignments.get(a.staffId) ?? new Set();
      dates.add(a.date);
      staffAssignments.set(a.staffId, dates);
    }
    for (const p of context.priorAssignments ?? []) {
      // Outside dates only extend runs for staff with current assignments —
      // purely-outside patterns were another schedule's concern.
      const dates = staffAssignments.get(p.staffId);
      if (dates) dates.add(p.date);
    }

    for (const [staffId, dateSet] of staffAssignments) {
      const staff = context.staffMap.get(staffId);
      const dates = [...dateSet].sort();

      const own = ownDates.get(staffId);
      let consecutive = 1;
      let streakStart = dates[0];
      // Days of the run that she works only in another schedule.
      let streakOutside = own?.has(dates[0]) ? 0 : 1;

      for (let i = 1; i < dates.length; i++) {
        const prev = new Date(dates[i - 1] + "T00:00:00Z");
        const curr = new Date(dates[i] + "T00:00:00Z");
        const diffDays =
          (curr.getTime() - prev.getTime()) / (1000 * 60 * 60 * 24);

        if (diffDays === 1) {
          consecutive++;
          if (!own?.has(dates[i])) streakOutside++;
          // Gate: only flag a day she works in the current schedule (an
          // outside day that extends the run is the other schedule's to flag).
          if (consecutive > maxDays && ownDates.get(staffId)?.has(dates[i])) {
            violations.push({
              ruleId: "max-consecutive",
              ruleName: "Maximum Consecutive Days",
              ruleType: "hard",
              shiftId:
                context.assignments.find(
                  (a) => a.staffId === staffId && a.date === dates[i],
                )?.shiftId ?? "",
              staffId,
              description: `${staff?.firstName} ${staff?.lastName} working ${consecutive} consecutive days (${streakStart} to ${dates[i]}), max allowed: ${maxDays}${streakOutside > 0 ? ` (${streakOutside} of them in other schedules)` : ""}`,
            });
          }
        } else {
          consecutive = 1;
          streakStart = dates[i];
          streakOutside = own?.has(dates[i]) ? 0 : 1;
        }
      }
    }

    return violations;
  },
};
