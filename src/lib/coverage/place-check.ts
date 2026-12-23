/**
 * "May this nurse be put on this shift after posting?" The one answer: the
 * Callouts list, the open-shift list, the nurses' open-shift board and every
 * path that saves a replacement (callout fill, open-shift approve and fill)
 * call it, so a nurse a list offers is not refused at save for a rule and one it
 * hides cannot be saved by a hand-made request.
 *
 * The rules themselves are the generator's (`hardRuleBlocks`); this file adds
 * what only exists after posting: the place somebody left (her role, her charge
 * duty) and "called out that day". Pure apart from `placeCheckFor`, which loads.
 */
import {
  hardRuleBlocks,
  type HardRuleBlock,
  type HardRuleContext,
} from "@/lib/engine/scheduler/eligibility";
import { SchedulerState, toDateTime } from "@/lib/engine/scheduler/state";
import { addDays, weekBounds } from "@/lib/date/week";
import { roleLabel } from "@/lib/staffing/labels";
import { isWorkingStatus } from "@/lib/staffing/load";
import { canBeCharge } from "@/lib/staffing/qualifications";
import {
  notTrainedReason,
  resolveQualificationUnits,
} from "@/lib/staffing/unit-qualification";
import { ROLE_RANK } from "@/lib/coverage/staff-history";
import {
  loadPlaceData,
  type PlaceData,
  type ShiftDetails,
} from "@/lib/coverage/place-data";

export type PlaceBlock =
  | HardRuleBlock
  | {
      rule:
        | "unknown"
        | "inactive"
        | "leftThePlace"
        | "onShift"
        | "calledOut"
        | "charge";
    }
  | { rule: "role"; role: string; openRole: string };

export interface PlaceAnswer {
  allowed: boolean;
  /** Every rule in the way; empty when allowed. */
  blocks: PlaceBlock[];
  /** Hours she works in the shift's Monday-to-Sunday week, without this shift. */
  hoursThisWeek: number;
  /** Rest since her shift that day or the day before; undefined when there is none. */
  restHoursBefore?: number;
  /** She works another shift on the shift's own date. */
  worksThatDay: boolean;
  /** She already covers a callout this week: a caution, not a rule. */
  calloutWarning?: string;
}

export interface PlaceCheck {
  shift: ShiftDetails;
  staff: PlaceData["staff"];
  /** Role of the place left open; undefined for a plain unfilled shift. */
  openRole?: string;
  /** Competency level of the nurse who left it (1 when there is none). */
  openLevel: number;
  /** She was the shift's charge nurse, so her replacement must be able to be. */
  chargeRequired: boolean;
  /** Whether the shift's unit is this person's home unit. */
  isHomeUnit: (person: PlaceData["staff"][number]) => boolean;
  check: (staffId: string) => PlaceAnswer;
}

const COVERING_ONE_CALLOUT =
  "Already covering one callout this week — confirm this is acceptable";

/** The check for the place `originalStaffId` left on the shift of `data`. */
export function createPlaceCheck(
  data: PlaceData,
  originalStaffId?: string,
): PlaceCheck {
  const { shift: target } = data;
  const people = new Map(data.staff.map((s) => [s.id, s]));
  const original = originalStaffId ? people.get(originalStaffId) : undefined;
  const chargeRequired = data.rows.some(
    (r) =>
      r.shiftId === target.id &&
      r.staffId === original?.id &&
      r.isChargeNurse === true,
  );

  // Only shifts somebody really works count. The place being filled is empty,
  // even while the nurse who is leaving it still has her row (a leave or an
  // open swap about to be approved): she supervises nobody on it.
  const state = new SchedulerState();
  for (const r of data.rows) {
    if (!isWorkingStatus(r.status)) continue;
    if (r.shiftId === target.id && r.staffId === original?.id) continue;
    state.addAssignment({
      shiftId: r.shiftId,
      staffId: r.staffId,
      date: r.date,
      shiftType: r.shiftType,
      startTime: r.startTime,
      endTime: r.endTime,
      durationHours: r.durationHours,
      unit: r.unit,
      isChargeNurse: r.isChargeNurse,
      isOvertime: false,
      isFloat: false,
      floatFromUnit: null,
    });
  }
  const context: HardRuleContext = {
    staffLeaves: data.leaves,
    prnAvailability: [...data.prnDatesByStaff].map(([staffId, dates]) => ({
      staffId,
      availableDates: [...dates],
    })),
    staffMap: people,
    unitConfig: data.unitConfig,
    hospitalMaxConsecutiveDays: data.hospitalMaxConsecutiveDays,
  };
  const start = toDateTime(target.date, target.startTime);
  const dayBefore = addDays(target.date, -1);
  const { weekStart, weekEnd } = weekBounds(target.date);

  function check(staffId: string): PlaceAnswer {
    const person = people.get(staffId);
    const own = data.rows.filter((r) => r.staffId === staffId);
    const working = state.getStaffAssignments(staffId);
    const lastEnd = working.some(
      (a) => a.date === dayBefore || a.date === target.date,
    )
      ? state.getLastShiftEndBefore(staffId, start)
      : null;
    const facts = {
      hoursThisWeek: state.getWeeklyHours(staffId, target.date),
      restHoursBefore: lastEnd
        ? (start.getTime() - lastEnd.getTime()) / (1000 * 60 * 60)
        : undefined,
      worksThatDay: working.some((a) => a.date === target.date),
      calloutWarning: own.some(
        (r) =>
          r.assignmentSource === "callout_replacement" &&
          isWorkingStatus(r.status) &&
          r.date >= weekStart &&
          r.date <= weekEnd,
      )
        ? COVERING_ONE_CALLOUT
        : undefined,
    };
    const answer = (blocks: PlaceBlock[]): PlaceAnswer => ({
      allowed: blocks.length === 0,
      blocks,
      ...facts,
    });

    if (!person) return answer([{ rule: "unknown" }]);
    if (person.id === original?.id) return answer([{ rule: "leftThePlace" }]);
    // One row per nurse and shift (a unique index). A cancelled, called-out or
    // given-away row is the record of what happened and may still have its own
    // open vacancy, so it is not reused.
    if (own.some((r) => r.shiftId === target.id))
      return answer([{ rule: "onShift" }]);

    const blocks: PlaceBlock[] = [];
    if (!person.isActive) blocks.push({ rule: "inactive" });
    if (
      original &&
      (ROLE_RANK[person.role] ?? 0) < (ROLE_RANK[original.role] ?? 0)
    )
      blocks.push({
        rule: "role",
        role: person.role,
        openRole: original.role,
      });
    if (chargeRequired && !canBeCharge(person)) blocks.push({ rule: "charge" });
    // A callout means she is not coming in that day, for any shift of the date.
    if (own.some((r) => r.status === "called_out" && r.date === target.date))
      blocks.push({ rule: "calledOut" });
    blocks.push(
      ...hardRuleBlocks(
        { ...person, ...resolveQualificationUnits(person, data.unitNames) },
        target,
        state,
        context,
        // The hospital's limit on days in a row is the rule; her own lower
        // number is a preference the lists already rank by.
        { personalConsecutiveGivesWay: true },
      ),
    );
    return answer(blocks);
  }

  return {
    shift: target,
    staff: data.staff,
    openRole: original?.role,
    openLevel: original?.icuCompetencyLevel ?? 1,
    chargeRequired,
    isHomeUnit: (person) =>
      resolveQualificationUnits(person, data.unitNames).homeUnit ===
      target.unit,
    check,
  };
}

/** Loads and builds the check; null when the shift does not exist. */
export function placeCheckFor(
  shiftId: string,
  originalStaffId?: string,
): PlaceCheck | null {
  const data = loadPlaceData(shiftId);
  return data ? createPlaceCheck(data, originalStaffId) : null;
}

// ─── Wording ────────────────────────────────────────────────────────────────

const withArticle = (role: string) =>
  `${role === "CNA" ? "a" : "an"} ${roleLabel(role)}`;

const tenths = (hours: number) => Math.round(hours * 10) / 10;

/** The reason as the Callouts list shows it under a nurse's name. */
export function blockLabel(block: PlaceBlock, unit: string): string {
  switch (block.rule) {
    case "unknown":
      return "Not on the staff list";
    case "inactive":
      return "Not an active staff member";
    case "leftThePlace":
      return "The nurse being replaced";
    case "onShift":
      return "Already has a record on this shift";
    case "calledOut":
      return "Called out of a shift this day";
    case "charge":
      return "Not charge nurse qualified — called-out nurse held charge role";
    case "role":
      return `${roleLabel(block.role)} cannot cover ${withArticle(block.openRole)} place`;
    case "unit":
      return notTrainedReason(unit);
    case "leave":
      return "On approved leave";
    case "prn":
      return "PRN — did not offer this date as available";
    case "icuLevel":
      return `Level 1: ${unit} needs Level 2 or above`;
    case "preceptor":
      return "Level 1: needs a Level 5 preceptor on the shift";
    case "supervisor":
      return "Level 2: needs a Level 4 or above RN on the shift";
    case "overlap":
      return "Already working an overlapping shift";
    case "restBefore":
      return `Only ${tenths(block.hours)}h rest before this shift`;
    case "restAfter":
      return `Only ${tenths(block.hours)}h rest after this shift`;
    case "consecutiveDays":
      return `More than ${block.limit} days in a row`;
    case "hours7Days":
      return `More than ${block.limit} hours in 7 days`;
    case "onCallWeek":
      return `Already on call this week (limit ${block.limit} a week)`;
    case "onCallWeekend":
      return `Already on call on a weekend this month (limit ${block.limit} a month)`;
  }
}

/** The same reason as a sentence about her, for a refused save. */
export function blockSentence(
  block: PlaceBlock,
  name: string,
  unit: string,
): string {
  switch (block.rule) {
    case "unknown":
      return "This person is not on the staff list.";
    case "inactive":
      return `${name} is not an active staff member.`;
    case "leftThePlace":
      return `${name} is the nurse whose place is being covered.`;
    case "onShift":
      return `${name} already has a record on this shift, so a second one cannot be added.`;
    case "calledOut":
      return `${name} called out of a shift that day.`;
    case "charge":
      return `${name} cannot be the charge nurse, and this place needs one: an RN, charge-qualified, Level 4 or above.`;
    case "role":
      return `${name} is ${withArticle(block.role)} and cannot cover ${withArticle(block.openRole)} place.`;
    case "unit":
      return `${name} is ${notTrainedReason(unit)}.`;
    case "leave":
      return `${name} is on approved leave that day.`;
    case "prn":
      return `${name} is PRN and did not offer this date.`;
    case "icuLevel":
      return `${name} is competency Level 1, and ${unit} needs Level 2 or above.`;
    case "preceptor":
      return `${name} is competency Level 1 and needs a Level 5 preceptor on the shift.`;
    case "supervisor":
      return `${name} is competency Level 2 and needs a Level 4 or above RN on the shift.`;
    case "overlap":
      return `${name} is already working an overlapping shift.`;
    case "restBefore":
      return `${name} would have only ${tenths(block.hours)} hours of rest before this shift (10 needed).`;
    case "restAfter":
      return `${name} would have only ${tenths(block.hours)} hours of rest after this shift (10 needed).`;
    case "consecutiveDays":
      return `${name} would work more than ${block.limit} days in a row.`;
    case "hours7Days":
      return `${name} would work more than ${block.limit} hours in 7 days.`;
    case "onCallWeek":
      return `${name} already has an on-call shift this week (limit ${block.limit} a week).`;
    case "onCallWeekend":
      return `${name} already has an on-call weekend this month (limit ${block.limit} a month).`;
  }
}

/**
 * The save check: null when `staffId` may take the place, otherwise the body of
 * the 422 answer. Synchronous, so a route runs it inside its transaction.
 */
export function placeRefusal(
  shiftId: string,
  originalStaffId: string,
  staffId: string,
): { error: string; reasons: string[] } | null {
  const place = placeCheckFor(shiftId, originalStaffId);
  if (!place) {
    const gone = "This shift no longer exists.";
    return { error: gone, reasons: [gone] };
  }
  const { allowed, blocks } = place.check(staffId);
  if (allowed) return null;
  const person = place.staff.find((s) => s.id === staffId);
  const name = person ? `${person.firstName} ${person.lastName}` : staffId;
  const reasons = blocks.map((b) => blockSentence(b, name, place.shift.unit));
  return { error: `Cannot fill this shift. ${reasons.join(" ")}`, reasons };
}
