import type { RuleEvaluator, RuleContext, RuleViolation } from "./types";
import { addDays } from "@/lib/date/week";

function parseTime(date: string, time: string): number {
  const [h, m] = time.split(":").map(Number);
  return new Date(
    `${date}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00`,
  ).getTime();
}

export const restHoursRule: RuleEvaluator = {
  id: "rest-hours",
  name: "Minimum Rest Between Shifts",
  type: "hard",
  category: "rest",
  evaluate(context: RuleContext): RuleViolation[] {
    const violations: RuleViolation[] = [];
    const minRestHours = (context.ruleParameters.minRestHours as number) ?? 10;

    // Group assignments by staff. Outside assignments (the 7 days before and
    // after the schedule from any schedule, and other units' rows inside it)
    // are merged in as pseudo-entries so the gap between an outside shift and
    // this schedule's shift is checked in both directions. They are flagged
    // `isPrior` so a violation is only ever attached to an assignment of this
    // schedule (a pair of two outside shifts is another schedule's concern).
    type Entry = (typeof context.assignments)[number] & {
      isPrior?: boolean;
      otherUnitShift?: string;
      scheduleName?: string;
    };
    const staffAssignments = new Map<string, Entry[]>();
    for (const a of context.assignments) {
      const list = staffAssignments.get(a.staffId) ?? [];
      list.push(a);
      staffAssignments.set(a.staffId, list);
    }
    for (const p of context.priorAssignments ?? []) {
      const list = staffAssignments.get(p.staffId);
      if (!list) continue; // no current assignments — nothing to protect
      list.push({
        id: `prior-${p.staffId}-${p.date}-${p.startTime}`,
        shiftId: "",
        staffId: p.staffId,
        date: p.date,
        startTime: p.startTime,
        endTime: p.endTime,
        durationHours: p.durationHours,
        shiftType: p.shiftType,
        isPrior: true,
        otherUnitShift: `${p.unit} ${p.shiftName ?? p.shiftType}`,
        scheduleName: p.scheduleName,
      } as Entry);
    }

    for (const [staffId, assignments] of staffAssignments) {
      if (assignments.length < 2) continue;

      const staff = context.staffMap.get(staffId);
      const sorted = [...assignments].sort((a, b) => {
        const dateCompare = a.date.localeCompare(b.date);
        if (dateCompare !== 0) return dateCompare;
        return a.startTime.localeCompare(b.startTime);
      });

      for (let i = 0; i < sorted.length - 1; i++) {
        const current = sorted[i];
        const next = sorted[i + 1];

        // Calculate end time of current shift
        let endTime: number;
        if (current.endTime < current.startTime) {
          // Night shift crossing midnight
          endTime = parseTime(addDays(current.date, 1), current.endTime);
        } else {
          endTime = parseTime(current.date, current.endTime);
        }

        const nextStart = parseTime(next.date, next.startTime);
        const restHours = (nextStart - endTime) / (1000 * 60 * 60);

        if (
          restHours < minRestHours &&
          restHours >= 0 &&
          !(current.isPrior && next.isPrior)
        ) {
          // Attach to the shift that belongs to this schedule.
          const own = next.isPrior ? current : next;
          // Say where the other shift is when one of the two is in another
          // schedule, so the manager knows the fix is not in this unit.
          const other = next.isPrior ? next : current.isPrior ? current : null;
          const otherNote = other
            ? ` — ${other === current ? "after" : "before"} working ${other.otherUnitShift} on ${other.date}${other.scheduleName ? `, in "${other.scheduleName}"` : ""}`
            : "";
          violations.push({
            ruleId: "rest-hours",
            ruleName: "Minimum Rest Between Shifts",
            ruleType: "hard",
            shiftId: own.shiftId,
            staffId,
            description: `${staff?.firstName} ${staff?.lastName} has only ${restHours.toFixed(1)}h rest between ${current.date} ${current.shiftType} and ${next.date} ${next.shiftType} (min: ${minRestHours}h)${otherNote}`,
          });
        }
      }
    }

    return violations;
  },
};
