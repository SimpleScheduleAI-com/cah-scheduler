import { inSchedulesNamed } from "@/lib/staffing/outside-conflicts";
import type {
  RuleEvaluator,
  RuleContext,
  RuleViolation,
  AssignmentInfo,
} from "./types";
import { getWeekStart } from "@/lib/date/week";

/**
 * Overtime Rules V2 (Soft)
 *
 * Updated overtime calculation per Pradeep's feedback:
 * 1. Hours > 40 in a fixed work week = HIGH penalty (actual overtime)
 * 2. Hours > (FTE * 40) but <= 40 = LOW penalty (extra hours but not OT)
 *
 * Example: A 0.9 FTE nurse (36 hours standard) picks up 4 extra hours:
 * - Total: 40 hours
 * - This is NOT overtime (not > 40), but IS extra hours (> 36)
 * - Apply low penalty for extra hours, not high OT penalty
 *
 * It's better to pay staff extra shift premium than OT or agency rates.
 */
export const overtimeRulesV2: RuleEvaluator = {
  id: "overtime-v2",
  name: "Overtime & Extra Hours",
  type: "soft",
  category: "cost",
  evaluate: (context: RuleContext): RuleViolation[] => {
    const violations: RuleViolation[] = [];

    // Penalty weights
    const actualOtPenaltyWeight =
      (context.ruleParameters.actualOtPenaltyWeight as number) ?? 1.0;
    const extraHoursPenaltyWeight =
      (context.ruleParameters.extraHoursPenaltyWeight as number) ?? 0.3;

    // Group assignments by staff and week (Monday–Sunday) using the canonical
    // UTC-safe getWeekStart — an earlier local-time copy here mis-bucketed
    // shifts into the wrong week on servers west of UTC.

    // Group assignments by staff → week → list (to be sorted chronologically)
    const staffWeekAssignments = new Map<
      string,
      Map<string, AssignmentInfo[]>
    >();

    for (const a of context.assignments) {
      const shift = context.shiftMap.get(a.shiftId);
      // Only count shifts that count toward staffing
      if (!shift?.countsTowardStaffing) continue;

      const weekStart = getWeekStart(a.date);
      const staffWeeks =
        staffWeekAssignments.get(a.staffId) ??
        new Map<string, AssignmentInfo[]>();
      const weekList = staffWeeks.get(weekStart) ?? [];
      weekList.push(a);
      staffWeeks.set(weekStart, weekList);
      staffWeekAssignments.set(a.staffId, staffWeeks);
    }

    // Outside assignments (other schedules' rows) add to the week's hours of a
    // person who has shifts in this schedule that week, so overtime across
    // units is seen. They are flagged and never reported themselves.
    const outsideEntries = new Map<AssignmentInfo, string | undefined>();
    for (const p of context.priorAssignments ?? []) {
      if (p.countsTowardStaffing === false) continue;
      const weekList = staffWeekAssignments
        .get(p.staffId)
        ?.get(getWeekStart(p.date));
      if (!weekList) continue;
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
      outsideEntries.set(entry, p.scheduleName);
      weekList.push(entry);
    }

    // Walk through each staff member's week in chronological order.
    // For actual OT (>40h): flag only the shift that first crosses 40h (once per week).
    // For extra hours (above FTE, ≤40h): flag EVERY such shift using the marginal
    // extra hours contributed by that specific shift — not a running total — so the
    // penalty reflects what this shift alone adds rather than inflating it with hours
    // already flagged by earlier shifts.
    for (const [staffId, weekAssignmentsMap] of staffWeekAssignments) {
      const staffInfo = context.staffMap.get(staffId);
      if (!staffInfo) continue;

      // Skip agency/PRN staff with no FTE commitment (fte = 0).
      // They are scheduled on-demand and have no standard weekly hours to enforce.
      if (staffInfo.fte === 0) continue;

      const staffName = `${staffInfo.firstName} ${staffInfo.lastName}`;
      const standardHours = Math.min(staffInfo.fte * 40, 40); // cap at 40

      for (const [weekStart, assignments] of weekAssignmentsMap) {
        // Sort chronologically so we detect the exact crossing point
        const sorted = [...assignments].sort((a, b) =>
          a.date.localeCompare(b.date),
        );

        let cumulativeHours = 0;
        let outsideHours = 0; // of the running total, held in other schedules
        const outsideNames: (string | undefined)[] = [];
        let actualOtFlagged = false;

        for (const a of sorted) {
          const prevCumulative = cumulativeHours;
          cumulativeHours += a.durationHours;
          if (outsideEntries.has(a)) {
            outsideHours += a.durationHours;
            outsideNames.push(outsideEntries.get(a));
          }
          const elsewhere =
            outsideHours > 0
              ? ` (${+outsideHours.toFixed(1)} h of the week ${inSchedulesNamed(outsideNames)})`
              : "";

          // An outside shift only adds hours and is never reported here; the
          // first shift of THIS schedule past 40h carries the overtime flag.
          if (outsideEntries.has(a)) continue;

          // Case 1: This shift pushes past 40h → actual overtime (flagged once per week)
          if (!actualOtFlagged && cumulativeHours > 40) {
            const overtimeHours = cumulativeHours - 40;
            const penaltyScore = (overtimeHours / 12) * actualOtPenaltyWeight;

            violations.push({
              ruleId: "overtime-v2",
              ruleName: "Overtime",
              ruleType: "soft",
              shiftId: a.shiftId,
              staffId,
              description: `${staffName} reaches ${cumulativeHours.toFixed(1)}h in week of ${weekStart} — this shift causes ${overtimeHours.toFixed(1)}h of actual overtime (>40h)${elsewhere}`,
              penaltyScore,
            });
            actualOtFlagged = true;
          }
          // Case 2: This shift is in the extra-hours zone (above FTE target, ≤40h).
          // Flagged on EVERY shift in this zone — not just the first crossing — so
          // managers see each shift that compounds the over-scheduling.
          // Penalty uses the marginal extra hours this shift contributes:
          //   - If already above standard before this shift: all hours are extra
          //   - If crossing the threshold: only the portion above standard is extra
          else if (
            standardHours < 40 &&
            cumulativeHours > standardHours &&
            cumulativeHours <= 40
          ) {
            const shiftExtraHours =
              prevCumulative >= standardHours
                ? a.durationHours // already above FTE — full shift is extra
                : cumulativeHours - standardHours; // partial crossing — only excess portion
            // Total surplus over contract this week (so far). The penalty uses the
            // marginal shiftExtraHours so per-shift shares sum to this total without
            // double-counting, but the message leads with the total a manager expects.
            const totalAboveContract = cumulativeHours - standardHours;
            const penaltyScore =
              (shiftExtraHours / 12) * extraHoursPenaltyWeight;

            violations.push({
              ruleId: "extra-hours",
              ruleName: "Extra Hours Above FTE",
              ruleType: "soft",
              shiftId: a.shiftId,
              staffId,
              description: `${staffName} (${staffInfo.fte} FTE, ${standardHours}h/week) reaches ${cumulativeHours.toFixed(1)}h in week of ${weekStart} — ${totalAboveContract.toFixed(1)}h above contracted hours (${shiftExtraHours.toFixed(1)}h from this shift)${elsewhere}`,
              penaltyScore,
            });
          }
        }
      }
    }

    return violations;
  },
};
