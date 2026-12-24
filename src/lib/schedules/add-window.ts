/**
 * Who may be put on a shift by hand: the one answer for the window of a shift
 * (GET /api/shifts/[id]/eligible-staff) and for saving what it offers
 * (POST /api/schedules/[id]/assignments), so a nurse the window lists as
 * unavailable cannot be added by a window opened earlier or a hand-made
 * request either (1.34.2). The rules are the generator's (`passesHardRules`),
 * with the nurse's shifts in other units' real schedules counted.
 */
import { buildContext } from "@/lib/engine/rule-engine";
import {
  getRejectionReasons,
  passesHardRules,
} from "@/lib/engine/scheduler/eligibility";
import { buildStateFrom } from "@/lib/engine/scheduler/understaffed";
import type { SchedulerContext } from "@/lib/engine/scheduler/types";
import type { ShiftInfo, StaffInfo } from "@/lib/engine/rules/types";
import { plainRestReasons } from "@/lib/schedules/rest-words";
import { outsideAssignmentDrafts } from "@/lib/staffing/outside-assignments";

export function loadAddWindow(scheduleId: string) {
  // The rules on adding a nurse do not read the weekends of earlier schedules.
  const ruleContext = buildContext(scheduleId, { fairnessHistory: null });
  const context: SchedulerContext = {
    scheduleId,
    shifts: [...ruleContext.shiftMap.values()],
    shiftMap: ruleContext.shiftMap,
    staffList: [...ruleContext.staffMap.values()],
    staffMap: ruleContext.staffMap,
    prnAvailability: ruleContext.prnAvailability,
    staffLeaves: ruleContext.staffLeaves,
    unitConfig: ruleContext.unitConfig,
    scheduleUnit: ruleContext.scheduleUnit,
    publicHolidays: ruleContext.publicHolidays,
    priorAssignments: outsideAssignmentDrafts(
      ruleContext.priorAssignments ?? [],
    ),
  };

  // With what each nurse holds in OTHER schedules (other units' shifts, and the
  // days around this schedule), for overlap, rest and hours.
  const state = buildStateFrom(ruleContext.assignments, context);

  /** The rules in the way; empty when she may be added. */
  const reasonsAgainst = (person: StaffInfo, shift: ShiftInfo): string[] => {
    if (passesHardRules(person, shift, state, context)) return [];
    const reasons = plainRestReasons(
      getRejectionReasons(person, shift, state, context),
    );
    return reasons.length > 0 ? reasons : ["blocked by a scheduling rule"];
  };

  return { ruleContext, context, state, reasonsAgainst };
}

/** Why `staffId` may not be added to `shiftId`, as the refused save says it; null when she may. */
export function addRefusal(
  scheduleId: string,
  shiftId: string,
  staffId: string,
): string | null {
  const { context, reasonsAgainst } = loadAddWindow(scheduleId);
  const shift = context.shiftMap.get(shiftId);
  const person = context.staffMap.get(staffId);
  if (!shift || !person) return null; // the insert's foreign keys answer these
  const reasons = reasonsAgainst(person, shift);
  return reasons.length === 0
    ? null
    : `${person.firstName} ${person.lastName} cannot be added to this shift: ${reasons.join("; ")}.`;
}
