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
  isICUUnit,
  type HardRuleBlock,
  type HardRuleContext,
} from "@/lib/engine/scheduler/eligibility";
import { SchedulerState, toDateTime } from "@/lib/engine/scheduler/state";
import { addDays, isWeekend, weekBounds } from "@/lib/date/week";
import { roleLabel } from "@/lib/staffing/labels";
import {
  conflictBetween,
  otherShiftLabels,
  othersInFullestWeek,
  othersInRun,
} from "@/lib/staffing/outside-conflicts";
import { startsOn } from "@/lib/staffing/hire-date";
import { isWorkingStatus } from "@/lib/staffing/load";
import { canBeCharge, canSupervise } from "@/lib/staffing/qualifications";
import {
  notTrainedReason,
  resolveQualificationUnits,
} from "@/lib/staffing/unit-qualification";
import { ROLE_RANK } from "@/lib/coverage/staff-history";
import {
  loadPlaceData,
  type PlaceData,
  type PlaceRow,
  type ShiftDetails,
} from "@/lib/coverage/place-data";

/**
 * `elsewhere`: her shifts in other schedules that the block comes from, named
 * (1.34.1), so the manager knows where to look.
 */
export type PlaceBlock = (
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
  | { rule: "role"; role: string; openRole: string }
) & { elsewhere?: string };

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
  /** Her shifts that overlap it or leave too little rest, in words: "Works the night shift that day". */
  clashes: string[];
  /** She already covers a callout this week: a caution, not a rule. */
  calloutWarning?: string;
  /**
   * Who on the shift stays without supervision with her in the place, one
   * sentence each: a caution, never a block (an empty place is no better).
   */
  leftAlone: string[];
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
  /** What counts as real work, seen from the shift's schedule. */
  realWork: PlaceData["realWork"];
  /** Whether the shift's unit is this person's home unit. */
  isHomeUnit: (person: PlaceData["staff"][number]) => boolean;
  check: (staffId: string) => PlaceAnswer;
  /** Whom to ask an agency for: role, unit, charge duty. */
  agencyRequest: string;
  /** What more to ask for, when the nurse who left was a supervisor. */
  agencyCautions: string[];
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

  const supervision = supervisionLost(
    original,
    state.getShiftAssignments(target.id).flatMap((a) => {
      const p = people.get(a.staffId);
      return p ? [p] : [];
    }),
    target.unit,
  );

  function check(staffId: string): PlaceAnswer {
    const person = people.get(staffId);
    const own = data.rows.filter((r) => r.staffId === staffId);
    const held = own.filter((r) => isWorkingStatus(r.status));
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
      clashes: held
        .filter((r) => r.shiftId !== target.id && conflictBetween(target, r))
        .map((r) => worksWords(r, target.date)),
      calloutWarning: own.some(
        (r) =>
          r.assignmentSource === "callout_replacement" &&
          isWorkingStatus(r.status) &&
          r.date >= weekStart &&
          r.date <= weekEnd,
      )
        ? COVERING_ONE_CALLOUT
        : undefined,
      leftAlone: supervision
        .filter((s) => !person || !s.restoredBy(person))
        .map((s) => `${s.who} would have no ${s.needs} on this shift.`),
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
      ).map((block) => nameElsewhere(block, target, held)),
    );
    return answer(blocks);
  }

  return {
    shift: target,
    staff: data.staff,
    realWork: data.realWork,
    openRole: original?.role,
    openLevel: original?.icuCompetencyLevel ?? 1,
    chargeRequired,
    isHomeUnit: (person) =>
      resolveQualificationUnits(person, data.unitNames).homeUnit ===
      target.unit,
    check,
    agencyRequest: `${original ? withArticle(original.role) : "a nurse"} trained for ${target.unit}${chargeRequired ? " who can be charge nurse (charge-qualified, Level 4 or above)" : ""}`,
    agencyCautions: supervision.map(
      (s) => `Ask for a ${s.needs}: ${s.who} would have none on this shift`,
    ),
  };
}

/** What someone does around `date`: "Works the night shift that day", "Works the night before". */
function worksWords(r: PlaceRow, date: string): string {
  const when =
    r.date === date
      ? "that day"
      : r.date < date
        ? "the day before"
        : "the next day";
  if (r.shiftType === "on_call") return `Is on call ${when}`;
  if (r.shiftType === "night" && r.date < date) return "Works the night before";
  return `Works the ${r.shiftType} shift ${when}`;
}

/** The block with the shifts in other schedules it comes from, when there are any. */
function nameElsewhere(
  block: HardRuleBlock,
  target: ShiftDetails,
  held: PlaceRow[],
): PlaceBlock {
  const isOther = (r: PlaceRow) => r.scheduleName !== undefined;
  const sameMonth = (r: PlaceRow) =>
    r.date.slice(0, 7) === target.date.slice(0, 7) && isWeekend(r.date);
  const { weekStart, weekEnd } = weekBounds(target.date);
  const from = (): PlaceRow[] => {
    switch (block.rule) {
      case "overlap":
      case "restBefore":
      case "restAfter":
        return held.filter(
          (r) => isOther(r) && conflictBetween(target, r)?.kind === block.rule,
        );
      case "consecutiveDays":
        return othersInRun(target.date, held, isOther);
      case "hours7Days":
        return othersInFullestWeek(target.date, held, isOther);
      case "onCallWeek":
        return held.filter(
          (r) =>
            isOther(r) &&
            r.shiftType === "on_call" &&
            r.date >= weekStart &&
            r.date <= weekEnd,
        );
      case "onCallWeekend":
        return held.filter(
          (r) => isOther(r) && r.shiftType === "on_call" && sameMonth(r),
        );
      default:
        return [];
    }
  };
  const rows = from();
  return rows.length === 0
    ? block
    : { ...block, elsewhere: otherShiftLabels(rows) };
}

type Person = PlaceData["staff"][number];

/**
 * The supervision that went with the nurse who left: a Level 2 on an ICU/ER
 * shift needs a Level 4+ RN, a Level 1 in any unit a Level 5 (the rules of
 * `hardRuleBlocks`, seen from the nurses who stay). Empty when she supervised
 * nobody or somebody still on the shift does.
 */
function supervisionLost(
  original: Person | undefined,
  staying: Person[],
  unit: string,
): { who: string; needs: string; restoredBy: (p: Person) => boolean }[] {
  const lost = (
    level: number,
    needs: string,
    supervises: (p: Person) => boolean,
  ) => {
    const alone = staying.filter((p) => p.icuCompetencyLevel === level);
    if (!original || !supervises(original) || staying.some(supervises))
      return [];
    if (alone.length === 0) return [];
    const names = alone.map((p) => `${p.firstName} ${p.lastName}`).sort();
    const who = `${names.join(" and ")} (Level ${level})`;
    return [{ who, needs, restoredBy: supervises }];
  };
  return [
    ...(isICUUnit(unit)
      ? lost(2, "Level 4 or above RN", (p) => canSupervise(p))
      : []),
    ...lost(1, "Level 5 nurse", (p) => p.icuCompetencyLevel === 5),
  ];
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

/** `, counting ICU Night Shift on Mon, Jan 4, in "ICU Jan"`, or nothing. */
const elsewhere = (block: PlaceBlock, word = "counting") =>
  block.elsewhere ? `, ${word} ${block.elsewhere}` : "";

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
    case "notHired":
      return `Not yet hired: ${startsOn(block.starts)}`;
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
      return `Already working ${block.elsewhere ?? "an overlapping shift"}`;
    case "restBefore":
      return `Only ${tenths(block.hours)}h rest before this shift${elsewhere(block, "after")}`;
    case "restAfter":
      return `Only ${tenths(block.hours)}h rest after this shift${elsewhere(block, "before")}`;
    case "consecutiveDays":
      return `More than ${block.limit} days in a row${elsewhere(block)}`;
    case "hours7Days":
      return `More than ${block.limit} hours in 7 days${elsewhere(block)}`;
    case "onCallWeek":
      return `Already on call this week (limit ${block.limit} a week)${elsewhere(block)}`;
    case "onCallWeekend":
      return `Already on call on a weekend this month (limit ${block.limit} a month)${elsewhere(block)}`;
  }
}

/**
 * The same reason as a sentence, for a refused save: about her, by `name`, or to
 * her ("You ...") when `name` is null because she is the reader.
 */
export function blockSentence(
  block: PlaceBlock,
  name: string | null,
  unit: string,
): string {
  const who = name ?? "You";
  const is = name ? `${name} is` : "You are";
  const alreadyHas = name ? `${name} already has` : "You already have";
  const needs = name ? "needs" : "need";
  switch (block.rule) {
    case "unknown":
      return name
        ? "This person is not on the staff list."
        : "You are not on the staff list.";
    case "inactive":
      return `${is} not an active staff member.`;
    case "leftThePlace":
      return `${is} the nurse whose place is being covered.`;
    case "onShift":
      return `${alreadyHas} a record on this shift, so a second one cannot be added.`;
    case "calledOut":
      return `${who} called out of a shift that day.`;
    case "charge":
      return `${who} cannot be the charge nurse, and this place needs one: an RN, charge-qualified, Level 4 or above.`;
    case "role":
      return `${is} ${withArticle(block.role)} and cannot cover ${withArticle(block.openRole)} place.`;
    case "unit":
      return `${is} ${notTrainedReason(unit)}.`;
    case "notHired":
      return `${is} not yet hired that day: ${startsOn(block.starts)}.`;
    case "leave":
      return `${is} on approved leave that day.`;
    case "prn":
      return `${name ? `${name} is PRN` : "You are per diem"} and did not offer this date.`;
    case "icuLevel":
      return `${is} competency Level 1, and ${unit} needs Level 2 or above.`;
    case "preceptor":
      return `${is} competency Level 1 and ${needs} a Level 5 preceptor on the shift.`;
    case "supervisor":
      return `${is} competency Level 2 and ${needs} a Level 4 or above RN on the shift.`;
    case "overlap":
      return `${is} already working ${block.elsewhere ?? "an overlapping shift"}.`;
    case "restBefore":
      return `${who} would have only ${tenths(block.hours)} hours of rest before this shift (10 needed)${elsewhere(block, "after")}.`;
    case "restAfter":
      return `${who} would have only ${tenths(block.hours)} hours of rest after this shift (10 needed)${elsewhere(block, "before")}.`;
    case "consecutiveDays":
      return `${who} would work more than ${block.limit} days in a row${elsewhere(block)}.`;
    case "hours7Days":
      return `${who} would work more than ${block.limit} hours in 7 days${elsewhere(block)}.`;
    case "onCallWeek":
      return `${alreadyHas} an on-call shift this week (limit ${block.limit} a week)${elsewhere(block)}.`;
    case "onCallWeekend":
      return `${alreadyHas} an on-call weekend this month (limit ${block.limit} a month)${elsewhere(block)}.`;
  }
}

/** A block in a few words, to count how many nurses it stops. */
function blockCountText(block: PlaceBlock): string | null {
  switch (block.rule) {
    case "unknown":
    case "inactive":
    case "leftThePlace":
    case "unit":
    case "role":
      return null; // not among the nurses counted
    case "onShift":
      return "already on this shift or taken off it";
    case "calledOut":
      return "called out that day";
    case "charge":
      return "not able to be the charge nurse";
    case "notHired":
      return "not yet hired";
    case "leave":
      return "on approved leave";
    case "prn":
      return "PRN and did not offer this date";
    case "icuLevel":
      return "below Level 2";
    case "preceptor":
      return "Level 1 with no Level 5 nurse on the shift";
    case "supervisor":
      return "Level 2 with no Level 4 or above RN on the shift";
    case "overlap":
      return "working at that time";
    case "restBefore":
    case "restAfter":
      return "short of 10 hours of rest";
    case "consecutiveDays":
      return `past ${block.limit} days in a row`;
    case "hours7Days":
      return `past ${block.limit} hours in 7 days`;
    case "onCallWeek":
    case "onCallWeekend":
      return "at the on-call limit";
  }
}

/** How many reasons the one line names, the most common first. */
const REASONS_SHOWN = 3;

/**
 * One line for a list that offers nobody: what stops the hospital's own staff
 * who are trained for the unit and of a role that could cover the place. A nurse
 * stopped by two rules is counted once, under the first, so the numbers add up.
 */
export function whyNobody(place: PlaceCheck): string {
  const { unit } = place.shift;
  const counts = new Map<string, number>();
  let people = 0;
  for (const s of place.staff) {
    if (!s.isActive || s.employmentType === "agency") continue;
    const { blocks } = place.check(s.id);
    if (blocks.some((b) => ["leftThePlace", "unit", "role"].includes(b.rule)))
      continue;
    people++;
    const first = blocks.map(blockCountText).find((text) => text !== null);
    if (first) counts.set(first, (counts.get(first) ?? 0) + 1);
  }
  const who = place.openRole
    ? `trained for ${unit} who could cover ${withArticle(place.openRole)} place`
    : `trained for ${unit}`;
  if (people === 0)
    return `None of your staff can take this shift: nobody else is ${who.replace(" who could", " and could")}.`;
  const byCount = [...counts].sort((a, b) => b[1] - a[1]);
  const reasons = byCount
    .slice(0, REASONS_SHOWN)
    .map(([text, n]) => `${n} ${text}`);
  const others = byCount
    .slice(REASONS_SHOWN)
    .reduce((sum, [, n]) => sum + n, 0);
  if (others > 0) reasons.push(`${others} for other reasons`);
  return `None of your staff can take this shift. Of ${people} ${who}: ${reasons.join(", ")}.`;
}

/**
 * The save check: `refusal` is null when `staffId` may take the place, otherwise
 * the body of the 422 answer; `cautions` names who stays without supervision.
 * Synchronous, so a route runs it inside its transaction.
 */
export function decidePlace(
  shiftId: string,
  originalStaffId: string,
  staffId: string,
  /** "her": the nurse herself reads the reasons, so they say "You". */
  { readBy = "manager" }: { readBy?: "manager" | "her" } = {},
): {
  refusal: { error: string; reasons: string[] } | null;
  cautions: string[];
} {
  const place = placeCheckFor(shiftId, originalStaffId);
  if (!place) {
    const gone = "This shift no longer exists.";
    return { refusal: { error: gone, reasons: [gone] }, cautions: [] };
  }
  const { allowed, blocks, leftAlone } = place.check(staffId);
  if (allowed) return { refusal: null, cautions: leftAlone };
  const person = place.staff.find((s) => s.id === staffId);
  const name = person ? `${person.firstName} ${person.lastName}` : staffId;
  const reasons = blocks.map((b) =>
    blockSentence(b, readBy === "her" ? null : name, place.shift.unit),
  );
  return {
    refusal: { error: `Cannot fill this shift. ${reasons.join(" ")}`, reasons },
    cautions: [],
  };
}
