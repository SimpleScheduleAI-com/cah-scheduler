import { inSchedulesNamed } from "@/lib/staffing/outside-conflicts";
import type { RuleEvaluator, RuleContext, RuleViolation } from "./types";
import { isRegularStaff } from "@/lib/engine/scheduler/contract";
import {
  addDays,
  getWeekendId as saturdayOfWeekend,
  isWeekend,
} from "@/lib/date/week";
import {
  periodOfDates,
  scaledWeekendLimit,
  weekendsByStaff,
  weekendsOfPeriod,
  weekendsOverLimit,
} from "@/lib/engine/scheduler/weekends-worked";

import {
  longestRunByStaff,
  runOutsideRows,
} from "@/lib/engine/scheduler/weekend-run-facts";
import {
  holidayCounts,
  holidayFacts,
  holidaysBehind,
  holidaysWorkedByStaff,
  type HolidayCount,
  type NamedHoliday,
} from "@/lib/engine/scheduler/holiday-share";
import { formatDay } from "@/lib/date/display";
import { WEEKEND_LIMIT_RULE_NAME } from "./rule-names";

/** What the Fairness Flags card shows for the weekend limit (it read "Weekend Shifts Required" before 1.26.0). */
export { WEEKEND_LIMIT_RULE_NAME };

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

/** "Jan 16-17" / "Jan 30-Feb 1" for the weekend whose Saturday is `saturday`. */
function weekendLabel(saturday: string): string {
  const sunday = addDays(saturday, 1);
  const m1 = MONTHS[Number(saturday.slice(5, 7)) - 1];
  const m2 = MONTHS[Number(sunday.slice(5, 7)) - 1];
  const d1 = Number(saturday.slice(8, 10));
  const d2 = Number(sunday.slice(8, 10));
  return m1 === m2 ? `${m1} ${d1}-${d2}` : `${m1} ${d1}-${m2} ${d2}`;
}

/**
 * Weekends Over the Limit (Soft; rule id "weekend-count", 1.26.0).
 * A weekend is Saturday + Sunday, worked when she has a shift on either day
 * (weekends-worked.ts, the same count the schedule builder uses). The limit is
 * the unit's weekend number scaled to the schedule's length
 * (`scaledWeekendLimit`: 3 per 6 weeks is 2 in a 4-week schedule). One flag per
 * weekend over the limit, on her first shift of that weekend, the latest of
 * her weekends in this schedule being the ones over. Weekends she works in
 * other units' schedules inside these dates count toward her total but are
 * never flagged here (that schedule flags them). Regular staff only
 * (full-time, part-time, float), and not weekend-exempt staff.
 */
export const weekendCountRule: RuleEvaluator = {
  id: "weekend-count",
  name: WEEKEND_LIMIT_RULE_NAME,
  type: "soft",
  category: "fairness",
  evaluate: (context: RuleContext): RuleViolation[] => {
    const violations: RuleViolation[] = [];
    // The schedule's dates (the builder reads its shifts' first and last
    // dates, the same dates for a schedule with shifts on every day); its
    // shifts' dates when the context carries no schedule dates.
    const period =
      context.scheduleStartDate && context.scheduleEndDate
        ? { start: context.scheduleStartDate, end: context.scheduleEndDate }
        : periodOfDates([...context.shiftMap.values()].map((s) => s.date));
    if (!period) return violations;
    const limit = scaledWeekendLimit(
      {
        weekendShiftsRequired: context.unitConfig?.weekendShiftsRequired ?? 3,
        schedulePeriodWeeks: context.unitConfig?.schedulePeriodWeeks ?? 6,
      },
      period,
    );
    const inSchedule = weekendsOfPeriod(period).length;
    const byStaff = weekendsByStaff(
      context.assignments,
      context.priorAssignments ?? [],
      period,
      (id) => {
        const s = context.staffMap.get(id);
        return !!s && s.isActive && !s.weekendExempt && isRegularStaff(s);
      },
    );
    const weeks = Math.round(
      (Date.parse(`${period.end}T00:00:00Z`) -
        Date.parse(`${period.start}T00:00:00Z`)) /
        (7 * 86_400_000),
    );

    for (const [staffId, w] of byStaff) {
      const extra = weekendsOverLimit(w, limit);
      if (extra.length === 0) continue;
      const staffInfo = context.staffMap.get(staffId)!;
      const name = `${staffInfo.firstName} ${staffInfo.lastName}`;
      const elsewhere = w.all.size - w.own.size;
      for (const saturday of extra) {
        const first = context.assignments
          .filter(
            (a) =>
              a.staffId === staffId &&
              isWeekend(a.date) &&
              saturdayOfWeekend(a.date) === saturday,
          )
          .sort((a, b) => a.date.localeCompare(b.date))[0];
        violations.push({
          ruleId: "weekend-count",
          ruleName: WEEKEND_LIMIT_RULE_NAME,
          ruleType: "soft",
          shiftId: first?.shiftId ?? "",
          staffId,
          description:
            `${name} works ${w.all.size} of the ${inSchedule} weekends in this schedule` +
            `${
              elsewhere > 0
                ? ` (${elsewhere} of them ${inSchedulesNamed(
                    weekendSchedules(
                      context,
                      staffId,
                      [...w.all].filter((d) => !w.own.has(d)),
                    ),
                  )})`
                : ""
            }; ` +
            `the unit's limit is ${limit}${weeks > 0 ? ` for ${weeks} weeks` : ""}. ` +
            `Extra weekend: ${weekendLabel(saturday)}.`,
          penaltyScore: 0.5,
        });
      }
    }

    return violations;
  },
};

/** The names of the other schedules in which she works the given weekends (Saturdays). */
function weekendSchedules(
  context: RuleContext,
  staffId: string,
  saturdays: readonly string[],
): string[] {
  const wanted = new Set(saturdays);
  const history = context.fairnessHistory;
  return [
    ...(context.priorAssignments ?? []).flatMap((p) =>
      p.staffId === staffId &&
      p.scheduleName &&
      isWeekend(p.date) &&
      wanted.has(saturdayOfWeekend(p.date))
        ? [p.scheduleName]
        : [],
    ),
    ...saturdays.flatMap(
      (saturday) => history?.workedIn?.get(`${staffId} ${saturday}`) ?? [],
    ),
  ];
}

/**
 * Consecutive Weekend Rule (Soft)
 * Penalize staff who work more than the allowed consecutive weekends.
 * Default max is 2 consecutive weekends, weekends worked in earlier schedules
 * counted (1.34.0). Regular staff only: per-diem and agency
 * staff choose the days they offer and are never flagged.
 */
export const consecutiveWeekendRule: RuleEvaluator = {
  id: "consecutive-weekends",
  name: "Consecutive Weekends Penalty",
  type: "soft",
  category: "fairness",
  evaluate: (context: RuleContext): RuleViolation[] => {
    const violations: RuleViolation[] = [];

    const maxConsecutive = context.unitConfig?.maxConsecutiveWeekends ?? 2;

    // Her longest run that holds a weekend of THIS schedule, by the one
    // definition of a run (weekend-run-facts.ts), which the builder, the
    // repair step and the cards count with. Weekends elsewhere lengthen it:
    // other units inside the period and earlier schedules, never later ones
    // (the record of 1.34.0; until then only the 7 days before were seen).
    const longest = longestRunByStaff(
      context.assignments,
      runOutsideRows(context.priorAssignments ?? [], context.fairnessHistory),
      (id) => {
        const s = context.staffMap.get(id);
        return !!s && isRegularStaff(s);
      },
    );
    for (const [staffId, { weekends, elsewhere }] of longest) {
      const staffInfo = context.staffMap.get(staffId)!;
      const found = weekends.length;
      if (found <= maxConsecutive) continue;
      const before = context.fairnessHistory?.before ?? "";
      const where =
        elsewhere.length > 0
          ? ` (${elsewhere.length} of them ${inSchedulesNamed(weekendSchedules(context, staffId, elsewhere))}${elsewhere.some((w) => w < before) ? ", counting the weekends before this schedule" : ""})`
          : "";
      violations.push({
        ruleId: "consecutive-weekends",
        ruleName: "Consecutive Weekends Penalty",
        ruleType: "soft",
        shiftId: "",
        staffId,
        description: `${staffInfo.firstName} ${staffInfo.lastName} is scheduled for ${found} consecutive weekends, exceeding max of ${maxConsecutive}${where}`,
        penaltyScore: (found - maxConsecutive) * 0.8,
      });
    }

    return violations;
  },
};

/** "a", "a and b", "a, b and c". */
const inOrder = (parts: string[]): string =>
  parts.length < 2
    ? parts.join()
    : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;

/** The flag names the holidays it counts, with their days (1.37.0). */
function holidayWords(c: HolidayCount, holidays: NamedHoliday[]): string {
  const named = inOrder(
    holidays.map((h) => `${h.name} (${h.days.map(formatDay).join(" and ")})`),
  );
  const could = `${c.had.size} ${c.had.size === 1 ? "holiday" : "holidays"} she could work in the twelve months that end with this schedule`;
  return c.worked > 0
    ? `has worked or is scheduled for ${named}; ${c.worked} of the ${could},`
    : `has worked or is scheduled for none of the ${could}: ${named};`;
}

/**
 * Holiday Fairness Rule (Soft)
 * Holidays over the twelve months that end with this schedule (1.36.0), counted
 * from the shifts nurses really worked, by the count the generator, the cards
 * and Analytics use (holiday-share.ts): a holiday is a date, Christmas Eve and
 * Christmas Day are one, and a nurse is measured against her own fair number,
 * so a holiday on her approved leave or before her hire date is not held
 * against her. Flagged: a nurse in the share (regular home staff, not
 * weekend-exempt) with a shift in this schedule who is more than one holiday
 * above or below her fair number; below only when this schedule has a holiday.
 */
export const holidayFairnessRule: RuleEvaluator = {
  id: "holiday-fairness",
  name: "Holiday Fairness",
  type: "soft",
  category: "fairness",
  evaluate: (context: RuleContext): RuleViolation[] => {
    const violations: RuleViolation[] = [];
    if (context.publicHolidays.length === 0) return violations;

    const onThisSchedule = new Set(context.assignments.map((a) => a.staffId));
    const counts = holidayCounts(
      holidayFacts(context),
      holidaysWorkedByStaff(context.assignments, context),
    );
    for (const [staffId, c] of counts) {
      if (!onThisSchedule.has(staffId)) continue;
      const above = c.ahead > 1 + 1e-9;
      if (!above && c.ahead >= -1 - 1e-9) continue;
      const s = context.staffMap.get(staffId)!;
      violations.push({
        ruleId: "holiday-fairness",
        ruleName: "Holiday Fairness",
        ruleType: "soft",
        shiftId: "",
        staffId,
        description: `${s.firstName} ${s.lastName} ${holidayWords(c, holidaysBehind(staffId, c, context.assignments, context))} ${above ? "above" : "below"} her fair number of ${c.fair.toFixed(1)}`,
        penaltyScore: Math.abs(c.ahead) * (above ? 0.4 : 0.3),
      });
    }
    return violations;
  },
};
