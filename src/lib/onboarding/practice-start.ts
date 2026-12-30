/**
 * Starts practice mode: a few marked examples on the real published schedule, for
 * the six daily tools. It starts on every published schedule with a shift ahead.
 *
 * The callout: when a shift is inside its unit's callout threshold, a short-notice
 * leave that becomes a callout on approval. When the schedule starts later than
 * that, a sick call for an early shift, logged as Log Callout does. The open
 * shift: a planned leave beyond the threshold. The swap: two other RNs whose trade
 * breaks no rule, whatever the manager does with the callout and the open shift
 * (`pickSwap`). An example the schedule has no shift for is left out, and the panel
 * says why.
 */
import { db } from "@/db";
import {
  assignment,
  schedule,
  shift,
  shiftDefinition,
  shiftSwapRequest,
  staff,
  staffLeave,
} from "@/db/schema";
import { and, asc, desc, eq, gte } from "drizzle-orm";
import { logAuditEvent } from "@/lib/audit/logger";
import { logCallout } from "@/lib/callout/log-callout";
import { actionablePlaces } from "@/lib/coverage/actionable-place";
import { placeCheckFor } from "@/lib/coverage/place-check";
import type { PlaceRow } from "@/lib/coverage/place-data";
import { formatDateOnly, formatDateRange, formatDay } from "@/lib/date/display";
import { hospitalToday } from "@/lib/date/hospital-time";
import { parseUTC } from "@/lib/date/week";
import { dayCount, type PracticeSkip } from "@/lib/onboarding/guide";
import {
  LEAVE_A_NOTE,
  LEAVE_B_NOTE,
  SICK_CALL_DETAIL,
  STARTED,
  SWAP_NOTE,
  calloutThreshold,
  practiceExists,
  type PracticeRun,
} from "@/lib/onboarding/practice-records";
import {
  GENERATION_IN_PROGRESS_MESSAGE,
  generationInProgress,
} from "@/lib/schedules/generation-status";
import { withAgreement } from "@/lib/swap/swap-agreement";
import {
  placeDataOnce,
  swapViolations,
  type SwapSide,
} from "@/lib/swap/swap-check";

/**
 * The assigned shifts of published schedules that have not started, soonest first,
 * then by name: the same schedule always gives the same examples.
 */
function comingShifts() {
  const { forNurses } = actionablePlaces();
  const today = parseUTC(hospitalToday()).getTime();
  const thresholds = new Map<string, number>();
  return db
    .select({
      assignmentId: assignment.id,
      source: assignment.assignmentSource,
      staffId: assignment.staffId,
      shiftId: shift.id,
      isChargeNurse: assignment.isChargeNurse,
      scheduleId: shift.scheduleId,
      unit: schedule.unit,
      date: shift.date,
      shiftName: shiftDefinition.name,
      startTime: shiftDefinition.startTime,
      durationHours: shiftDefinition.durationHours,
      role: staff.role,
      firstName: staff.firstName,
      lastName: staff.lastName,
    })
    .from(assignment)
    .innerJoin(shift, eq(assignment.shiftId, shift.id))
    .innerJoin(shiftDefinition, eq(shift.shiftDefinitionId, shiftDefinition.id))
    .innerJoin(schedule, eq(assignment.scheduleId, schedule.id))
    .innerJoin(staff, eq(assignment.staffId, staff.id))
    .where(
      and(
        eq(schedule.status, "published"),
        eq(assignment.status, "assigned"),
        gte(shift.date, hospitalToday()),
      ),
    )
    .orderBy(
      asc(shift.date),
      asc(shiftDefinition.startTime),
      asc(staff.lastName),
      asc(staff.firstName),
      asc(assignment.id),
    )
    .all()
    .filter(forNurses)
    .map((r) => {
      if (!thresholds.has(r.unit))
        thresholds.set(r.unit, calloutThreshold(r.unit));
      return {
        ...r,
        name: `${r.firstName} ${r.lastName}`,
        daysOut: (parseUTC(r.date).getTime() - today) / 86_400_000,
        threshold: thresholds.get(r.unit)!,
      };
    });
}
type Coming = ReturnType<typeof comingShifts>[number];

const sideOf = (r: Coming): SwapSide => ({
  staffId: r.staffId,
  name: r.name,
  shift: { ...r, name: r.shiftName },
});

/**
 * The first two RNs on different dates whose trade the approval would accept, now
 * and after the steps before it. `gaps` are the shifts of the callout and of the
 * planned leave: their two nurses and those shifts stay out of the swap, and the
 * trade is asked about as if both of its nurses also covered every gap they can.
 * So it can still be approved whoever the manager chooses there.
 */
function pickSwap(rows: Coming[], gaps: Coming[]): [Coming, Coming] | null {
  const rns = rows.filter(
    (r) =>
      r.role === "RN" &&
      !gaps.some((g) => g.staffId === r.staffId || g.shiftId === r.shiftId),
  );
  const places = gaps.flatMap((g) => placeCheckFor(g.shiftId, g.staffId) ?? []);
  const covers = new Map<string, PlaceRow[]>();
  /** The nurse's rows on the gaps, had the manager chosen that nurse for them. */
  const covering = (staffId: string): PlaceRow[] => {
    if (!covers.has(staffId))
      covers.set(
        staffId,
        places
          .filter((p) => p.check(staffId).allowed)
          .map(({ shift: s }) => ({
            ...s,
            shiftId: s.id,
            staffId,
            status: "assigned",
            isChargeNurse: false,
            assignmentSource: "manual",
          })),
      );
    return covers.get(staffId)!;
  };
  const read = placeDataOnce();
  const works = (a: Coming, b: Coming) => {
    const added = [...covering(a.staffId), ...covering(b.staffId)];
    return (
      swapViolations({ requester: sideOf(a), colleague: sideOf(b) }, (id) => {
        const data = read(id);
        return data && { ...data, rows: [...data.rows, ...added] };
      }).length === 0
    );
  };
  for (const [i, a] of rns.entries())
    for (const b of rns.slice(i + 1))
      if (b.staffId !== a.staffId && b.date !== a.date && works(a, b))
        return [a, b];
  return null;
}

/** Which shift each example uses; null when no nurse has a shift ahead. */
function plan() {
  const rows = comingShifts();
  if (rows.length === 0) return null;
  const inside = rows.filter((r) => r.daysOut <= r.threshold);
  const beyond = rows.filter((r) => r.daysOut > r.threshold);
  // Two days leave time to act on it.
  const shortNotice = inside.find((r) => r.daysOut >= 2) ?? inside[0] ?? null;
  const sickCall = shortNotice ? null : rows[0];
  const first = (shortNotice ?? sickCall)!;
  const planned = beyond.find((r) => r.staffId !== first.staffId) ?? null;
  const swap = pickSwap(rows, planned ? [first, planned] : [first]);

  const skipped: PracticeSkip[] = [];
  if (!planned) {
    const why =
      beyond.length === 0
        ? `your unit sends leave within ${dayCount(first.threshold)} of the shift to Callouts, and the last shift of your published schedule is on ${formatDay(rows[rows.length - 1].date)}`
        : `it needs a shift more than ${dayCount(first.threshold)} from today for a second nurse, and only ${first.name} has one`;
    if (sickCall) skipped.push({ step: "leave", why });
    skipped.push({ step: "open-shifts", why });
  }
  if (!swap)
    skipped.push({
      step: "swaps",
      why: "it needs two RNs, other than the nurses of the other examples, who can trade coming shifts without breaking a scheduling rule, and your published schedule has none",
    });
  return { shortNotice, sickCall, planned, swap, skipped };
}

/** Why practice mode cannot start, in words for the manager. */
function nothingToPractiseOn(): string {
  const last = db
    .select()
    .from(schedule)
    .where(eq(schedule.status, "published"))
    .orderBy(desc(schedule.endDate))
    .limit(1)
    .get();
  if (!last)
    return "Publish a schedule first. Practice mode uses your real roster and your published schedule.";
  if (last.endDate < hospitalToday())
    return `Your published schedule ended on ${formatDateOnly(last.endDate, true)}, so no schedule covers today. Create and publish the next period, then start practice mode.`;
  return `Nobody is assigned to a coming shift in your published schedule (${formatDateRange(last.startDate, last.endDate)}). Put nurses on its shifts, then start practice mode.`;
}

const example = (id: string, r: Coming) => ({
  id,
  staff: r.name,
  date: r.date,
  daysOut: r.daysOut,
});

export function startPractice() {
  const refuse = (status: number, error: string) => ({
    refused: { status, error },
  });
  if (practiceExists())
    return refuse(
      409,
      "Practice examples already exist. Remove them before creating new ones.",
    );
  const chosen = plan();
  if (!chosen) return refuse(422, nothingToPractiseOn());
  const { shortNotice, sickCall, planned, swap, skipped } = chosen;
  // The sick call changes the schedule at once; the others when they are approved.
  if (sickCall && generationInProgress(sickCall.scheduleId))
    return refuse(409, GENERATION_IN_PROGRESS_MESSAGE);

  return db.transaction(() => {
    const askLeave = (r: Coming, note: string) =>
      example(
        db
          .insert(staffLeave)
          .values({
            staffId: r.staffId,
            leaveType: "personal",
            startDate: r.date,
            endDate: r.date,
            status: "pending",
            notes: note,
            reason: note,
          })
          .returning()
          .get().id,
        r,
      );

    const run: PracticeRun = {
      skipped,
      sources: Object.fromEntries(
        (swap ?? []).map((r) => [r.assignmentId, r.source]),
      ),
    };
    const first = (shortNotice ?? sickCall)!;
    const about = [
      shortNotice && `short-notice leave for ${shortNotice.name}`,
      sickCall && `sick call of ${sickCall.name}`,
      planned && `planned leave for ${planned.name}`,
      swap && `swap between ${swap[0].name} and ${swap[1].name}`,
    ].filter(Boolean);
    logAuditEvent({
      entityType: "schedule",
      entityId: first.scheduleId,
      action: "updated",
      description: `${STARTED}. Examples made: ${about.join(", ")}`,
      newState: { ...run },
    });

    const leaveA = shortNotice && askLeave(shortNotice, LEAVE_A_NOTE);
    const leaveB = planned && askLeave(planned, LEAVE_B_NOTE);
    let sick: ReturnType<typeof example> | null = null;
    if (sickCall) {
      const result = logCallout({
        assignmentId: sickCall.assignmentId,
        reason: "sick",
        reasonDetail: SICK_CALL_DETAIL,
      });
      // Read a moment ago in the same process: it cannot be refused.
      if ("refused" in result) throw new Error(result.refused.error);
      sick = example(result.logged.id, sickCall);
    }
    const trade =
      swap &&
      db
        .insert(shiftSwapRequest)
        .values({
          requestingAssignmentId: swap[0].assignmentId,
          requestingStaffId: swap[0].staffId,
          targetAssignmentId: swap[1].assignmentId,
          targetStaffId: swap[1].staffId,
          status: "pending",
          notes: SWAP_NOTE,
          // Both nurses "agreed", so the lesson can be approved.
          validationNotes: withAgreement(
            null,
            "colleague",
            swap[1].name,
            hospitalToday(),
          ),
        })
        .returning()
        .get();
    return {
      created: {
        leaveA,
        leaveB,
        callout: sick,
        swap: swap &&
          trade && {
            id: trade.id,
            requesting: swap[0].name,
            target: swap[1].name,
            requestingDate: swap[0].date,
            targetDate: swap[1].date,
          },
      },
      skipped,
    };
  });
}
