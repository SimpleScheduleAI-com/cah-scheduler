/**
 * "May this swap be approved, and what would it do?" The one answer: the
 * manager's approval window and the approval itself both ask it, so the window
 * cannot say yes to a swap the approval refuses.
 *
 * Each nurse is asked about the shift she takes with the check every fill after
 * posting uses (`createPlaceCheck`: the generator's hard rules, the role of the
 * place, its charge duty, "called out that day"), as if the shift she gives up
 * were already gone. Synchronous, so the approval runs it inside its transaction.
 */
import { db } from "@/db";
import {
  assignment,
  schedule,
  shift,
  shiftDefinition,
  staff,
} from "@/db/schema";
import { and, eq } from "drizzle-orm";
import { laborCost, type CostShift } from "@/lib/cost/labor-cost";
import {
  blockSentence,
  createPlaceCheck,
  type PlaceBlock,
  type PlaceCheck,
} from "@/lib/coverage/place-check";
import { loadPlaceData } from "@/lib/coverage/place-data";
import { formatDateAs, formatDay } from "@/lib/date/display";
import { weekBounds } from "@/lib/date/week";
import { roleLabel } from "@/lib/staffing/labels";
import { loadOutsideAssignments } from "@/lib/staffing/outside-assignments";
import { isWorkingStatus } from "@/lib/staffing/working-status";

/** One rule the swap would break, as both routes return it. */
export interface SwapViolation {
  staffId: string;
  staffName: string;
  ruleId: string;
  severity: "hard";
  description: string;
}

/** What approving would do, for the manager to read first. */
export interface SwapPreview {
  /** Who gets what, one sentence each. */
  effects: string[];
  /** Worth knowing, never in the way: overtime, supervision. */
  notes: string[];
}

interface SwapShift {
  assignmentId: string;
  shiftId: string;
  scheduleId: string;
  isChargeNurse: boolean;
  date: string;
  startTime: string;
  durationHours: number;
  name: string;
}

export interface SwapSide {
  staffId: string;
  name: string;
  /** The shift she gives up. */
  shift: SwapShift;
}

interface SwapRequestFacts {
  requestingStaffId: string;
  requestingAssignmentId: string;
  targetStaffId: string | null;
  targetAssignmentId: string | null;
}

function nameOf(staffId: string): string | null {
  const row = db
    .select({ firstName: staff.firstName, lastName: staff.lastName })
    .from(staff)
    .where(eq(staff.id, staffId))
    .get();
  return row ? `${row.firstName} ${row.lastName}` : null;
}

function sideOf(staffId: string, assignmentId: string): SwapSide | null {
  const row = db
    .select({
      assignmentId: assignment.id,
      shiftId: assignment.shiftId,
      scheduleId: assignment.scheduleId,
      isChargeNurse: assignment.isChargeNurse,
      date: shift.date,
      startTime: shiftDefinition.startTime,
      durationHours: shiftDefinition.durationHours,
      name: shiftDefinition.name,
    })
    .from(assignment)
    .innerJoin(shift, eq(assignment.shiftId, shift.id))
    .innerJoin(shiftDefinition, eq(shift.shiftDefinitionId, shiftDefinition.id))
    .where(eq(assignment.id, assignmentId))
    .get();
  const name = row && nameOf(staffId);
  return row && name ? { staffId, name, shift: row } : null;
}

/** The two nurses of a directed swap and their shifts; null when a record is gone. */
export function swapSides(
  request: SwapRequestFacts,
): { requester: SwapSide; colleague: SwapSide } | null {
  if (!request.targetStaffId || !request.targetAssignmentId) return null;
  const requester = sideOf(
    request.requestingStaffId,
    request.requestingAssignmentId,
  );
  const colleague = sideOf(request.targetStaffId, request.targetAssignmentId);
  return requester && colleague ? { requester, colleague } : null;
}

// ─── The rules ──────────────────────────────────────────────────────────────

const RULE_ID: Record<PlaceBlock["rule"], string> = {
  unknown: "not-on-staff",
  inactive: "inactive-staff",
  leftThePlace: "same-nurse",
  onShift: "already-on-shift",
  calledOut: "called-out",
  charge: "charge-nurse",
  role: "role-compatibility",
  unit: "unit-qualification",
  notHired: "before-hire-date",
  leave: "leave-conflict",
  prn: "prn-availability",
  icuLevel: "icu-competency",
  preceptor: "competency-pairing",
  supervisor: "competency-pairing",
  overlap: "no-overlapping-shifts",
  restBefore: "rest-hours",
  restAfter: "rest-hours",
  consecutiveDays: "max-consecutive",
  hours7Days: "max-hours-60",
  onCallWeek: "on-call-limits",
  onCallWeekend: "on-call-limits",
};

/** Said of the shift she would take; the other rules read as after a callout. */
function describe(
  block: PlaceBlock,
  taker: SwapSide,
  giver: SwapSide,
  unit: string,
): string {
  const date = formatDay(giver.shift.date);
  switch (block.rule) {
    case "unit":
      return `${taker.name} is not trained for ${unit} and cannot take this shift.`;
    case "leave":
      return `${taker.name} has approved leave on ${date} and cannot be assigned this shift.`;
    case "prn":
      return `${taker.name} is PRN and has not offered ${date} as an available date.`;
    case "role":
      return `${giver.name} (${roleLabel(block.openRole)}) and ${taker.name} (${roleLabel(block.role)}) have different roles: ${roleLabel(block.role)} staff cannot cover ${roleLabel(block.openRole)} shifts.`;
    default:
      return blockSentence(block, taker.name, unit);
  }
}

/** Reads each shift's surroundings once, for a list that checks many swaps. */
export function placeDataOnce(): typeof loadPlaceData {
  const read = new Map<string, ReturnType<typeof loadPlaceData>>();
  return (shiftId) => {
    if (!read.has(shiftId)) read.set(shiftId, loadPlaceData(shiftId));
    return read.get(shiftId)!;
  };
}

/** The check of the place `giver` leaves, with `taker`'s own shift already gone. */
function placeTakenBy(
  taker: SwapSide,
  giver: SwapSide,
  placeData = loadPlaceData,
): PlaceCheck | null {
  const data = placeData(giver.shift.shiftId);
  if (!data) return null;
  return createPlaceCheck(
    {
      ...data,
      // When both work the same shift her row stays, and the check refuses it.
      rows: data.rows.filter(
        (r) =>
          r.staffId !== taker.staffId ||
          r.shiftId !== taker.shift.shiftId ||
          r.shiftId === giver.shift.shiftId,
      ),
    },
    giver.staffId,
  );
}

const bothWays = (sides: { requester: SwapSide; colleague: SwapSide }) =>
  [
    [sides.requester, sides.colleague],
    [sides.colleague, sides.requester],
  ] as const;

/**
 * Every hard rule the swap would break, the requester's side first. Asked by the
 * lists of possible swaps, the request, each nurse's yes and the approval.
 */
export function swapViolations(
  sides: { requester: SwapSide; colleague: SwapSide },
  placeData = loadPlaceData,
): SwapViolation[] {
  return bothWays(sides).flatMap(([taker, giver]) => {
    const place = placeTakenBy(taker, giver, placeData);
    if (!place) return [];
    return place.check(taker.staffId).blocks.map((block) => ({
      staffId: taker.staffId,
      staffName: taker.name,
      ruleId: RULE_ID[block.rule],
      severity: "hard" as const,
      description: describe(block, taker, giver, place.shift.unit),
    }));
  });
}

/** Why a swap is refused, as the routes answer it; null when no rule is in the way. */
export function swapRefusal(
  request: SwapRequestFacts,
): { error: string; violations: SwapViolation[] } | null {
  const sides = swapSides(request);
  const violations = sides ? swapViolations(sides) : [];
  return violations.length > 0
    ? {
        error: [
          "This swap is not possible.",
          ...violations.map((v) => v.description),
        ].join(" "),
        violations,
      }
    : null;
}

// ─── What it would do ───────────────────────────────────────────────────────

const onDate = (s: SwapShift) =>
  `${s.name} on ${formatDateAs(s.date, "EEE, MMM d")}`;

/**
 * Her hours in the week of the shift she takes, once the shifts have moved, by
 * the rule that sets the overtime mark: the shifts of that schedule plus the
 * hours in other schedules the mark counts (`scheduleCost`).
 */
function overtimeNote(taker: SwapSide, giver: SwapSide): string | null {
  const taken = giver.shift;
  const givenUp = taker.shift;
  const sched = db
    .select()
    .from(schedule)
    .where(eq(schedule.id, taken.scheduleId))
    .get();
  if (!sched) return null;
  const { weekStart, weekEnd } = weekBounds(taken.date);

  const inSchedule = db
    .select({
      assignmentId: assignment.id,
      status: assignment.status,
      date: shift.date,
      startTime: shiftDefinition.startTime,
      durationHours: shiftDefinition.durationHours,
    })
    .from(assignment)
    .innerJoin(shift, eq(assignment.shiftId, shift.id))
    .innerJoin(shiftDefinition, eq(shift.shiftDefinitionId, shiftDefinition.id))
    .where(
      and(
        eq(assignment.scheduleId, sched.id),
        eq(assignment.staffId, taker.staffId),
      ),
    )
    .all()
    .filter(
      (r) =>
        isWorkingStatus(r.status) && r.assignmentId !== givenUp.assignmentId,
    );
  const elsewhere = loadOutsideAssignments(sched, [taker.staffId]).filter(
    (r) =>
      r.countsTowardStaffing !== false &&
      !(
        givenUp.scheduleId !== sched.id &&
        r.date === givenUp.date &&
        r.startTime === givenUp.startTime
      ),
  );
  const week: CostShift[] = [...inSchedule, ...elsewhere, taken]
    .filter((r) => r.date >= weekStart && r.date <= weekEnd)
    .map((r) => ({
      staffId: taker.staffId,
      date: r.date,
      startTime: r.startTime,
      durationHours: r.durationHours,
      own: true,
    }));

  const sum = (hours: Iterable<number>) =>
    Math.round([...hours].reduce((a, b) => a + b, 0) * 10) / 10;
  const overtime = sum(
    laborCost(week, new Map()).overtimeHoursByShift.values(),
  );
  if (overtime === 0) return null;
  const total = sum(week.map((r) => r.durationHours));
  return `${taker.name} would work ${total} hours in the week of ${formatDateAs(weekStart, "EEE, MMM d")}: ${overtime} ${overtime === 1 ? "hour" : "hours"} of overtime.`;
}

/** What approving a directed swap that breaks no rule would do. */
export function swapPreview(sides: {
  requester: SwapSide;
  colleague: SwapSide;
}): SwapPreview {
  const effects: string[] = [];
  const notes: string[] = [];
  for (const [taker, giver] of bothWays(sides)) {
    effects.push(
      `${taker.name} takes ${giver.name}'s ${onDate(giver.shift)}${giver.shift.isChargeNurse ? ", as charge nurse" : ""}.`,
    );
    const overtime = overtimeNote(taker, giver);
    if (overtime) notes.push(overtime);
    notes.push(
      ...(placeTakenBy(taker, giver)?.check(taker.staffId).leftAlone ?? []),
    );
  }
  return { effects, notes };
}

/** What approving an open swap would do: her shift is posted, nobody takes it yet. */
export function openSwapPreview(request: SwapRequestFacts): SwapPreview {
  const side = sideOf(
    request.requestingStaffId,
    request.requestingAssignmentId,
  );
  if (!side) return { effects: [], notes: [] };
  const named = request.targetStaffId ? nameOf(request.targetStaffId) : null;
  return {
    effects: [
      `${side.name} comes off the ${onDate(side.shift)}, and the shift is posted as an open shift.`,
      `Until somebody takes it, that shift is one nurse short${side.shift.isChargeNurse ? " and has no charge nurse" : ""}.`,
    ],
    notes: named
      ? [
          `The request names ${named} but none of ${named}'s shifts, so nothing changes for ${named}.`,
        ]
      : [],
  };
}
