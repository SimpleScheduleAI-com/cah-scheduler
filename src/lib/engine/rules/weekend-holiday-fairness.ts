import type {
  RuleEvaluator,
  RuleContext,
  RuleViolation,
  AssignmentInfo,
} from "./types";
import { db } from "@/db";
import { staffHolidayAssignment } from "@/db/schema";
import { eq, and } from "drizzle-orm";
import { isRegularStaff } from "@/lib/engine/scheduler/contract";
import {
  getWeekendId as saturdayOfWeekend,
  isWeekend,
  parseUTC,
} from "@/lib/date/week";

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

/**
 * Weekend Count Rule (Soft)
 * Flags each weekend assignment beyond the required count per schedule period.
 * Default is 3 weekend shifts per 6-week schedule.
 * Once a staff member has worked the required number of weekends, any additional
 * weekend assignment is flagged on that specific shift — the manager can swap it
 * for a non-weekend shift to reduce the penalty.
 * Staff marked as weekend_exempt are excluded. So are per-diem and agency staff
 * (not regular staff: they choose the days they offer).
 */
export const weekendCountRule: RuleEvaluator = {
  id: "weekend-count",
  name: "Weekend Shifts Required",
  type: "soft",
  category: "fairness",
  evaluate: (context: RuleContext): RuleViolation[] => {
    const violations: RuleViolation[] = [];

    const requiredCount = context.unitConfig?.weekendShiftsRequired ?? 3;

    // Collect all weekend assignments per staff
    const staffWeekendAssignments = new Map<string, AssignmentInfo[]>();
    for (const a of context.assignments) {
      if (!isWeekend(a.date)) continue;
      const list = staffWeekendAssignments.get(a.staffId) ?? [];
      list.push(a);
      staffWeekendAssignments.set(a.staffId, list);
    }

    // Weekend shifts the person holds in other units' schedules inside this
    // schedule's dates count toward her total (outside assignments). They are
    // never flagged here.
    const outsideWeekendShifts = new Set<AssignmentInfo>();
    for (const p of context.priorAssignments ?? []) {
      if (!isWeekend(p.date)) continue;
      if (
        !context.scheduleStartDate ||
        p.date < context.scheduleStartDate ||
        p.date > context.scheduleEndDate
      )
        continue;
      const list = staffWeekendAssignments.get(p.staffId);
      if (!list) continue; // no weekend shift here — nothing to flag
      const entry: AssignmentInfo = {
        id: `outside-${p.staffId}-${p.date}-${p.startTime}`,
        shiftId: "",
        staffId: p.staffId,
        isChargeNurse: false,
        isOvertime: false,
        isFloat: false,
        floatFromUnit: null,
        date: p.date,
        shiftType: p.shiftType,
        startTime: p.startTime,
        endTime: p.endTime,
        durationHours: p.durationHours,
        unit: p.unit,
      };
      outsideWeekendShifts.add(entry);
      list.push(entry);
    }

    // Flag each assignment beyond the required count
    for (const [staffId, assignments] of staffWeekendAssignments) {
      const staffInfo = context.staffMap.get(staffId);
      if (!staffInfo?.isActive || staffInfo.weekendExempt) continue;
      if (!isRegularStaff(staffInfo)) continue;

      const totalWeekendShifts = assignments.length;
      if (totalWeekendShifts <= requiredCount) continue;

      // Sort chronologically — the first `requiredCount` are the required ones;
      // everything after is excess and gets flagged on its specific shift
      const sorted = [...assignments].sort((a, b) =>
        a.date.localeCompare(b.date),
      );
      const excessAssignments = sorted.slice(requiredCount);

      for (const a of excessAssignments) {
        if (outsideWeekendShifts.has(a)) continue;
        violations.push({
          ruleId: "weekend-count",
          ruleName: "Weekend Shifts Required",
          ruleType: "soft",
          shiftId: a.shiftId,
          staffId,
          description: `${staffInfo.firstName} ${staffInfo.lastName} already has ${requiredCount} required weekend shifts — this is extra weekend shift ${sorted.indexOf(a) + 1} of ${totalWeekendShifts}. Consider swapping for a weekday shift.`,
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
