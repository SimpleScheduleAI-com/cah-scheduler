import type { RuleEvaluator, RuleContext, RuleViolation } from "./types";
import { addDays, utcDayOfWeek, weekdayName } from "@/lib/date/week";
import { runDays } from "./consecutive-runs";
import { weekendDayOffMiss } from "@/lib/scenarios/preference-misses";
import { isRegularStaff } from "@/lib/engine/scheduler/contract";
import { endsOnLeave } from "@/lib/engine/scheduler/night-before-leave";

/** "07:00" as "7 a.m.", "00:30" as "12:30 a.m.". */
function clockTime(time: string): string {
  const [h, m] = time.split(":").map(Number);
  const minutes = m ? `:${String(m).padStart(2, "0")}` : "";
  return `${h % 12 || 12}${minutes} ${h < 12 ? "a.m." : "p.m."}`;
}

export const preferenceMatchRule: RuleEvaluator = {
  id: "preference-match",
  name: "Staff Preference Match",
  type: "soft",
  category: "preference",
  evaluate(context: RuleContext): RuleViolation[] {
    const violations: RuleViolation[] = [];

    for (const a of context.assignments) {
      const staff = context.staffMap.get(a.staffId);
      if (!staff?.preferences) continue;

      const prefs = staff.preferences;

      // Check shift type preference
      if (
        prefs.preferredShift !== "any" &&
        prefs.preferredShift !== a.shiftType
      ) {
        violations.push({
          ruleId: "preference-match",
          ruleName: "Staff Preference Match",
          ruleType: "soft",
          shiftId: a.shiftId,
          staffId: a.staffId,
          description: `${staff.firstName} ${staff.lastName} prefers ${prefs.preferredShift} shifts but assigned to ${a.shiftType} on ${a.date}`,
          penaltyScore: 0.5,
        });
      }

      // Check preferred days off
      // Read in UTC, as the preference count does (preference-misses.ts).
      const dayOfWeek = weekdayName(a.date);
      if (prefs.preferredDaysOff.includes(dayOfWeek)) {
        violations.push({
          ruleId: "preference-match",
          ruleName: "Staff Preference Match",
          ruleType: "soft",
          shiftId: a.shiftId,
          staffId: a.staffId,
          // A regular nurse's Saturday or Sunday wish gives way to other
          // nurses' weekends (founder, 2026-12-19); the flag says so.
          description: `${staff.firstName} ${staff.lastName} prefers ${dayOfWeek} off but is scheduled on ${a.date}${
            weekendDayOffMiss(
              prefs,
              a.date,
              isRegularStaff(staff) && !staff.weekendExempt,
            )
              ? " (a Saturday or Sunday day off gives way when keeping it would put another nurse over the weekend limit or the most weekends in a row, or leave another nurse a single-day weekend)"
              : ""
          }`,
          penaltyScore: 0.7,
        });
      }

      // Check weekend avoidance
      if (prefs.avoidWeekends) {
        const day = utcDayOfWeek(a.date);
        if (day === 0 || day === 6) {
          violations.push({
            ruleId: "preference-match",
            ruleName: "Staff Preference Match",
            ruleType: "soft",
            shiftId: a.shiftId,
            staffId: a.staffId,
            description: `${staff.firstName} ${staff.lastName} prefers no weekends but scheduled on ${a.date}`,
            penaltyScore: 0.6,
          });
        }
      }
    }

    // Days in a row above her own limit. Her own limit is a preference (the
    // hospital's limit is the hard rule, max-consecutive): the generator keeps
    // to it except as a last resort for a shift with no charge nurse or
    // supervisor (repair's `tryPastOwnLimit`), and a manager may go past it by
    // hand. Every day past the limit is flagged, on that day's shift.
    for (const day of runDays(context)) {
      const staff = context.staffMap.get(day.staffId);
      const limit = staff?.preferences?.maxConsecutiveDays;
      if (!staff || limit == null || day.length <= limit) continue;
      violations.push({
        ruleId: "preference-match",
        ruleName: "Staff Preference Match",
        ruleType: "soft",
        shiftId: day.shiftId,
        staffId: day.staffId,
        description: `${staff.firstName} ${staff.lastName} works ${day.length} days in a row (${day.start} to ${day.date}); own limit is ${limit}`,
        penaltyScore: 0.7,
      });
    }

    // A shift that ends on the first day of her approved leave: allowed (leave
    // blocks by the date a shift starts), avoided by the generator where it
    // can be (closing-phase.ts), and shown here when it stays, for regular
    // staff, on call included (the generator never moves an on-call shift).
    // Only the manager's flag: the fairness figures and the option
    // cards count preferences themselves (preference-misses.ts), not flags.
    for (const a of context.assignments) {
      const staff = context.staffMap.get(a.staffId);
      if (!staff || !isRegularStaff(staff)) continue;
      if (!endsOnLeave(staff.id, a, context.staffLeaves)) continue;
      violations.push({
        ruleId: "preference-match",
        ruleName: "Staff Preference Match",
        ruleType: "soft",
        shiftId: a.shiftId,
        staffId: a.staffId,
        description: `${staff.firstName} ${staff.lastName}'s ${a.shiftType.replace("_", "-")} shift on ${a.date} ends at ${clockTime(a.endTime)} on the first day of approved leave (${addDays(a.date, 1)})`,
        penaltyScore: 0.7,
        kind: "night-before-leave",
      });
    }

    return violations;
  },
};
