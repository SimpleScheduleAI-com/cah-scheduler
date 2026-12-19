import type { RuleEvaluator, RuleContext, RuleViolation } from "./types";
import { db } from "@/db";
import { staffHolidayAssignment } from "@/db/schema";
import { eq, and } from "drizzle-orm";
import { isRegularStaff } from "@/lib/engine/scheduler/contract";
import {
  addDays,
  getWeekendId as saturdayOfWeekend,
  isWeekend,
  parseUTC,
} from "@/lib/date/week";
import {
  periodOfDates,
  scaledWeekendLimit,
  weekendsByStaff,
  weekendsOfPeriod,
  weekendsOverLimit,
} from "@/lib/engine/scheduler/weekends-worked";

import { WEEKEND_LIMIT_RULE_NAME } from "./rule-names";

/** What the Fairness Flags card shows for the weekend limit (it read "Weekend Shifts Required" before 1.26.0). */
export { WEEKEND_LIMIT_RULE_NAME };

/**
 * Holiday groups - maps individual holiday names to logical holiday groups.
 * Working either Christmas Eve OR Christmas Day counts as "worked Christmas".
 */
const HOLIDAY_GROUPS: Record<string, string> = {
  "Christmas Eve": "Christmas",
  "Christmas Day": "Christmas",
};

/**
 * Get the logical holiday name (merged for grouped holidays like Christmas).
 */
function getLogicalHolidayName(holidayName: string): string {
  return HOLIDAY_GROUPS[holidayName] ?? holidayName;
}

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
            `${elsewhere > 0 ? ` (${elsewhere} of them in another unit)` : ""}; ` +
            `the unit's limit is ${limit}${weeks > 0 ? ` for ${weeks} weeks` : ""}. ` +
            `Extra weekend: ${weekendLabel(saturday)}.`,
          penaltyScore: 0.5,
        });
      }
    }

    return violations;
  },
};

/**
 * Consecutive Weekend Rule (Soft)
 * Penalize staff who work more than the allowed consecutive weekends.
 * Default max is 2 consecutive weekends. Regular staff only: per-diem and agency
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

    // Helper to get weekend identifier (year-week)
    // Maps both Saturday AND Sunday to the same identifier by anchoring on Saturday.
    // Without this, Saturday (end of one ISO week) and Sunday (start of next ISO week)
    // would produce different week numbers, incorrectly treating them as separate weekends.
    // Read in UTC (date/week.ts): the same weekend on a server in any time zone.
    const getWeekendId = (dateStr: string): string => {
      const saturday = parseUTC(saturdayOfWeekend(dateStr));
      const year = saturday.getUTCFullYear();
      const startOfYear = new Date(Date.UTC(year, 0, 1));
      const days = Math.floor(
        (saturday.getTime() - startOfYear.getTime()) / (24 * 60 * 60 * 1000),
      );
      const weekNum = Math.ceil((days + startOfYear.getUTCDay() + 1) / 7);
      return `${year}-W${weekNum}`;
    };

    // Group weekend shifts by staff: the weekends she works in THIS schedule,
    // and apart the weekends she works in other schedules (before, after and
    // inside this one, any unit). Outside weekends extend a streak; a streak is
    // reported only when it contains a weekend of this schedule.
    const staffWeekends = new Map<string, Set<string>>();
    const outsideWeekends = new Map<string, Set<string>>();
    for (const a of context.assignments) {
      if (!isWeekend(a.date)) continue;
      const weekendId = getWeekendId(a.date);
      const existing = staffWeekends.get(a.staffId) ?? new Set();
      existing.add(weekendId);
      staffWeekends.set(a.staffId, existing);
    }
    for (const p of context.priorAssignments ?? []) {
      if (!isWeekend(p.date) || !staffWeekends.has(p.staffId)) continue;
      const ids = outsideWeekends.get(p.staffId) ?? new Set<string>();
      ids.add(getWeekendId(p.date));
      outsideWeekends.set(p.staffId, ids);
    }

    // "2026-W9" -> [2026, 9]; sorted by year, then week number (a plain string
    // sort puts W10 before W9).
    const parts = (id: string): [number, number] => {
      const [y, w] = id.split("-W").map(Number);
      return [y, w];
    };

    // Check consecutive weekends for each staff
    for (const [staffId, ownIds] of staffWeekends) {
      const staffInfo = context.staffMap.get(staffId);
      if (!staffInfo || !isRegularStaff(staffInfo)) continue;

      const all = new Set([...ownIds, ...(outsideWeekends.get(staffId) ?? [])]);
      const sorted = [...all].sort((x, y) => {
        const [xy, xw] = parts(x);
        const [yy, yw] = parts(y);
        return xy - yy || xw - yw;
      });

      // Split into runs of consecutive weekends; keep the longest run that
      // holds at least one weekend of this schedule.
      let best: string[] = [];
      let run: string[] = [];
      const closeRun = () => {
        if (run.some((id) => ownIds.has(id)) && run.length > best.length)
          best = run;
      };
      for (let i = 0; i < sorted.length; i++) {
        if (i > 0) {
          const [prevYear, prevWeek] = parts(sorted[i - 1]);
          const [currYear, currWeek] = parts(sorted[i]);
          // Check if consecutive (same year and week diff of 1, or year boundary)
          const isConsecutive =
            (prevYear === currYear && currWeek === prevWeek + 1) ||
            (currYear === prevYear + 1 && prevWeek >= 52 && currWeek === 1);
          if (!isConsecutive) {
            closeRun();
            run = [];
          }
        }
        run.push(sorted[i]);
      }
      closeRun();

      const maxFound = best.length;
      if (maxFound > maxConsecutive) {
        const excess = maxFound - maxConsecutive;
        const elsewhere = best.filter((id) => !ownIds.has(id)).length;
        violations.push({
          ruleId: "consecutive-weekends",
          ruleName: "Consecutive Weekends Penalty",
          ruleType: "soft",
          shiftId: "",
          staffId,
          description: `${staffInfo.firstName} ${staffInfo.lastName} is scheduled for ${maxFound} consecutive weekends, exceeding max of ${maxConsecutive}${elsewhere > 0 ? ` (${elsewhere} of them in other schedules)` : ""}`,
          penaltyScore: excess * 0.8,
        });
      }
    }

    return violations;
  },
};

/**
 * Holiday Fairness Rule (Soft)
 * Tracks holiday fairness ANNUALLY (not per schedule period).
 * Christmas Eve and Christmas Day are merged as a single "Christmas" holiday.
 * Staff should work a fair distribution of holidays throughout the year.
 * Only regular staff (full-time, part-time, float) who have at least one
 * assignment in the schedule being checked are flagged, and the average is taken
 * over regular staff only: per-diem and agency staff are neither flagged nor
 * counted.
 */
export const holidayFairnessRule: RuleEvaluator = {
  id: "holiday-fairness",
  name: "Holiday Fairness",
  type: "soft",
  category: "fairness",
  evaluate: (context: RuleContext): RuleViolation[] => {
    const violations: RuleViolation[] = [];

    if (context.publicHolidays.length === 0) return violations;

    // Get the year from the schedule. Parse from the string directly:
    // new Date("2026-01-01").getFullYear() returns 2025 on a server west of
    // UTC, pointing the holiday-history query at the wrong year.
    const scheduleYear = context.scheduleStartDate
      ? parseInt(context.scheduleStartDate.slice(0, 4), 10)
      : new Date().getFullYear();

    // Build a map of holiday dates to their logical names (merging Christmas)
    const holidayDateToName = new Map<string, string>();
    for (const h of context.publicHolidays) {
      const logicalName = getLogicalHolidayName(h.name);
      holidayDateToName.set(h.date, logicalName);
    }

    // Get historical holiday assignments for this year from the tracking table
    const historicalAssignments = db
      .select()
      .from(staffHolidayAssignment)
      .where(eq(staffHolidayAssignment.year, scheduleYear))
      .all();

    // Build map of staff -> set of unique holidays worked this year (historical)
    const staffYearlyHolidays = new Map<string, Set<string>>();
    for (const ha of historicalAssignments) {
      const existing = staffYearlyHolidays.get(ha.staffId) ?? new Set();
      existing.add(ha.holidayName);
      staffYearlyHolidays.set(ha.staffId, existing);
    }

    // Add current schedule holiday assignments (using logical names)
    for (const a of context.assignments) {
      const logicalHolidayName = holidayDateToName.get(a.date);
      if (!logicalHolidayName) continue;

      const existing = staffYearlyHolidays.get(a.staffId) ?? new Set();
      existing.add(logicalHolidayName);
      staffYearlyHolidays.set(a.staffId, existing);
    }

    // Calculate the count of unique holidays per staff (for this year)
    const staffHolidayCounts = new Map<string, number>();
    for (const [staffId, holidays] of staffYearlyHolidays) {
      staffHolidayCounts.set(staffId, holidays.size);
    }

    // Calculate average across active regular staff (per-diem and agency staff
    // choose their days: they are not part of the comparison)
    const activeStaffCount = [...context.staffMap.values()].filter(
      (s) => s.isActive && isRegularStaff(s),
    ).length;
    if (activeStaffCount === 0) return violations;

    let totalHolidayCount = 0;
    for (const [staffId, count] of staffHolidayCounts) {
      const person = context.staffMap.get(staffId);
      if (person && isRegularStaff(person)) totalHolidayCount += count;
    }
    const average = totalHolidayCount / activeStaffCount;

    // Staff with at least one assignment in the schedule being checked
    const staffOnThisSchedule = new Set(
      context.assignments.map((a) => a.staffId),
    );

    // Get unique logical holidays in the current schedule
    const uniqueHolidaysInSchedule = new Set([...holidayDateToName.values()]);

    // Check each active staff for fairness
    for (const [staffId, staffInfo] of context.staffMap) {
      if (!staffInfo.isActive) continue;
      if (staffInfo.weekendExempt) continue; // Use same exemption for holidays
      if (!isRegularStaff(staffInfo)) continue;
      if (!staffOnThisSchedule.has(staffId)) continue;

      const count = staffHolidayCounts.get(staffId) ?? 0;

      // Penalize if significantly above average (more than 1 holiday above)
      if (count > average + 1) {
        violations.push({
          ruleId: "holiday-fairness",
          ruleName: "Holiday Fairness (Annual)",
          ruleType: "soft",
          shiftId: "",
          staffId,
          description: `${staffInfo.firstName} ${staffInfo.lastName} has worked ${count} holidays this year, above average of ${average.toFixed(1)}`,
          penaltyScore: (count - average) * 0.4,
        });
      }

      // Penalize if significantly below average (only if they could have worked more)
      if (count < average - 1 && uniqueHolidaysInSchedule.size > 0) {
        violations.push({
          ruleId: "holiday-fairness",
          ruleName: "Holiday Fairness (Annual)",
          ruleType: "soft",
          shiftId: "",
          staffId,
          description: `${staffInfo.firstName} ${staffInfo.lastName} has worked ${count} holidays this year, below average of ${average.toFixed(1)}`,
          penaltyScore: (average - count) * 0.3,
        });
      }
    }

    return violations;
  },
};
