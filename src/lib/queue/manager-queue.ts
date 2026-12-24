/**
 * Everything that waits for the manager, as one list: the one reader for the To
 * do page, the dashboard's "Needs attention", the menu's badges and the counts
 * beside them. Plain reads of the database: it never writes, so it does not use
 * GET /api/open-shifts, which can reopen a request while it lists them.
 *
 * Three groups:
 * - `toDo`: the manager can act now. Sorted by when the shift starts, then by
 *   risk. Its length is the menu's "To do" badge.
 * - `waiting`: swaps that still need a nurse's yes.
 * - `over`: the shift or the leave is over but the record was never closed.
 *
 * The counts by kind hold every open record of the kind, whichever the group.
 * Records of an archived schedule are in no group and in no count.
 */
import { db } from "@/db";
import {
  assignment,
  callout,
  openShift,
  openShiftInterest,
  schedule,
  shift,
  shiftDefinition,
  shiftSwapRequest,
  staff,
  staffLeave,
  unit,
} from "@/db/schema";
import { eq, inArray } from "drizzle-orm";
import { coverageReason } from "@/lib/coverage/request-view";
import { STILL_OPEN_STATUSES } from "@/lib/coverage/open-shift-status";
import { parseDbTime } from "@/lib/date/db-time";
import { formatDay, formatDayRange } from "@/lib/date/display";
import { hospitalNow } from "@/lib/date/hospital-time";
import { addDays } from "@/lib/date/week";
import { isPracticeText } from "@/lib/onboarding/practice-marker";
import { realShifts, shownSchedule, swapCounts } from "@/lib/schedules/current";
import { loadAllSchedules } from "@/lib/schedules/current-db";
import { addedSince, calloutPlace } from "@/lib/schedules/place-now";
import { replacementLeftText } from "@/lib/coverage/replacement-left";
import { countedShifts } from "@/lib/staffing/schedule-work";
import { splitByNow, type ShiftCount } from "@/lib/staffing/shift-counts";
import { isWorkingStatus } from "@/lib/staffing/working-status";
import {
  isOpenSwap,
  sidesStillToAgree,
  swapStanding,
} from "@/lib/swap/swap-agreement";
import { countOf } from "@/lib/text/count";
import {
  startsIn,
  waitedFor,
  type ManagerQueue,
  type QueueLine,
} from "./queue-line";

interface ShiftFacts {
  id: string;
  scheduleId: string;
  unit: string;
  name: string;
  date: string;
  startTime: string;
  durationHours: number;
}

/** Same start: the more dangerous first. */
const RISK: Record<QueueLine["kind"], number> = {
  callout: 1,
  gap: 2,
  open_shift: 3,
  agency: 3,
  swap: 4,
  leave: 5,
};

const REASONS: Record<string, string> = {
  sick: "sick",
  family_emergency: "family emergency",
  personal: "personal",
  no_show: "no show",
  other: "other reason",
};

const day = formatDay;

function byStart(a: QueueLine, b: QueueLine): number {
  const risk = (l: QueueLine) => (l.safety ? 0 : RISK[l.kind]);
  return (
    a.startsAt.localeCompare(b.startsAt) ||
    risk(a) - risk(b) ||
    (a.unit ?? "").localeCompare(b.unit ?? "") ||
    a.id.localeCompare(b.id)
  );
}

export function loadManagerQueue(now: Date = new Date()): ManagerQueue {
  const clock = hospitalNow(now);
  const today = clock.slice(0, 10);

  // ── What everything below looks things up in ──
  const people = new Map(
    db
      .select({
        id: staff.id,
        firstName: staff.firstName,
        lastName: staff.lastName,
        homeUnit: staff.homeUnit,
      })
      .from(staff)
      .all()
      .map((s) => [s.id, s]),
  );
  const nameOf = (id: string | null) => {
    const p = id ? people.get(id) : undefined;
    return p ? `${p.firstName} ${p.lastName}` : "A nurse";
  };
  const shiftFields = {
    id: shift.id,
    scheduleId: shift.scheduleId,
    unit: schedule.unit,
    name: shiftDefinition.name,
    date: shift.date,
    startTime: shiftDefinition.startTime,
    durationHours: shiftDefinition.durationHours,
  };
  const isOver = (s: ShiftFacts) => splitByNow([s], now).over.length > 0;

  // ── Shifts with a gap: posted schedules, and a draft that covers today ──
  const schedules = loadAllSchedules();
  // Nothing waits of an archived schedule, nor of one that is not the real one
  // for its unit on the date.
  const { waits: isWaiting } = realShifts(schedules);
  const waits = (s: ShiftFacts) => isWaiting({ ...s, isOver: isOver(s) });
  const activeUnits = db
    .select({ name: unit.name })
    .from(unit)
    .where(eq(unit.isActive, true))
    .all()
    .map((u) => u.name);
  const scheduleUnits = [...new Set(schedules.map((s) => s.unit))];
  const drafts = scheduleUnits.flatMap((name) => {
    const shown = shownSchedule(name, schedules, today);
    return shown?.state === "draft" ? [shown.schedule] : [];
  });
  // Yesterday counts: the night shift of a schedule's last evening still runs.
  const watched = [
    ...schedules.filter(
      (s) => s.status === "published" && s.endDate >= addDays(today, -1),
    ),
    ...drafts,
  ];
  const counted = countedShifts(
    watched.map((s) => s.id),
    schedules,
    now,
  );
  const { toCome } = splitByNow(counted, now);
  const countById = new Map(counted.map((s) => [s.id, s]));

  const line = (
    l: Omit<
      QueueLine,
      "startsAt" | "when" | "startsIn" | "waited" | "safety" | "gaps"
    > & { since: string | null; dateOnly?: string },
    s: ShiftFacts | ShiftCount | null,
  ): QueueLine => {
    const { since, dateOnly, ...rest } = l;
    const gap = s ? countById.get(s.id) : undefined;
    const startsAt = s
      ? `${s.date}T${s.startTime}`
      : `${dateOnly ?? today}T00:00`;
    return {
      ...rest,
      startsAt,
      when: s
        ? `${day(s.date)}, ${s.name}, ${s.startTime}`
        : `From ${day(dateOnly ?? today)}`,
      startsIn: startsIn(startsAt, clock, s !== null),
      waited: waitedFor(parseDbTime(since), now),
      safety: !!gap && (gap.noCharge || gap.noSupervisor),
      gaps: gap?.gaps ?? [],
    };
  };
  const practice = (is: boolean, words: string) =>
    is ? `Practice: ${words}` : words;

  const lines: { line: QueueLine; group: "toDo" | "waiting" | "over" }[] = [];

  /** What is true of an open request's place now: the app does not guess that a nurse added by hand covers it. */
  const nobodyYet = (
    added: string | null,
    words: string,
    toClose: string,
  ): string =>
    added
      ? `${added} ${added.includes(" and ") ? "were" : "was"} added to this shift by hand. If that covers it, ${toClose}.`
      : words;

  // ── Callouts nobody covers yet, or whose replacement left ──
  const calls = db
    .select({ call: callout, shift: shiftFields })
    .from(callout)
    .innerJoin(shift, eq(callout.shiftId, shift.id))
    .innerJoin(shiftDefinition, eq(shift.shiftDefinitionId, shiftDefinition.id))
    .innerJoin(schedule, eq(shift.scheduleId, schedule.id))
    .where(inArray(callout.status, ["open", "filled"]))
    .all()
    .filter(
      (c) =>
        waits(c.shift) &&
        (c.call.status === "open" ||
          calloutPlace(c.call, isOver(c.shift)).lapsed),
    );
  for (const { call, shift: s } of calls) {
    const lapsed = call.status !== "open";
    lines.push({
      group: isOver(s) ? "over" : "toDo",
      line: line(
        {
          id: `callout-${call.id}`,
          kind: "callout",
          unit: s.unit,
          shiftId: s.id,
          what: practice(
            isPracticeText(call.reasonDetail) || isPracticeText(call.reason),
            `${nameOf(call.staffId)} called out (${REASONS[call.reason] ?? call.reason}). ${
              lapsed
                ? `${replacementLeftText(nameOf(call.replacementStaffId))} and nobody took it over.`
                : nobodyYet(
                    addedSince({ callout: call }),
                    "Nobody is assigned yet.",
                    'close the callout with "Close without a replacement"',
                  )
            }`,
          ),
          // A filled callout cannot be filled again: somebody is put on the shift.
          href: lapsed ? `/schedule/${s.scheduleId}` : "/callouts",
          action: lapsed ? "Go to the schedule" : "Go to Callouts",
          since: call.calledOutAt,
        },
        s,
      ),
    });
  }

  // ── Open shifts and agency requests ──
  const opens = db
    .select({ open: openShift, shift: shiftFields })
    .from(openShift)
    .innerJoin(shift, eq(openShift.shiftId, shift.id))
    .innerJoin(shiftDefinition, eq(shift.shiftDefinitionId, shiftDefinition.id))
    .innerJoin(schedule, eq(shift.scheduleId, schedule.id))
    .where(inArray(openShift.status, [...STILL_OPEN_STATUSES]))
    .all()
    .filter((o) => waits(o.shift));
  const hands = new Map<string, string[]>();
  for (const h of db.select().from(openShiftInterest).all()) {
    const list = hands.get(h.openShiftId) ?? [];
    list.push(nameOf(h.staffId));
    hands.set(h.openShiftId, list);
  }
  for (const { open, shift: s } of opens) {
    const raised = hands.get(open.id) ?? [];
    const agency = open.status === "approved";
    const added = addedSince({ openShift: open });
    const answer = added
      ? `${agency ? "Agency requested" : "Open shift"}. ${nobodyYet(added, "", 'cancel the request with "Cancel request"')}`
      : agency
        ? "Agency requested. Nobody is assigned yet."
        : raised.length > 0
          ? `Open shift: ${countOf(raised.length, "nurse")} raised a hand (${raised.join(", ")}).`
          : open.status === "no_candidates"
            ? "Open shift: none of your staff could take it when it was last checked."
            : "Open shift: nobody has raised a hand yet.";
    lines.push({
      group: isOver(s) ? "over" : "toDo",
      line: line(
        {
          id: `open-shift-${open.id}`,
          kind: agency ? "agency" : "open_shift",
          unit: s.unit,
          shiftId: s.id,
          what: practice(
            isPracticeText(open.reasonDetail),
            `${answer} Reason: ${coverageReason(open.reason, open.reasonDetail)}.`,
          ),
          href: "/open-shifts",
          action: "Go to Open Shifts",
          since: agency ? (open.approvedAt ?? open.createdAt) : open.createdAt,
        },
        s,
      ),
    });
  }

  // ── Leave ──
  const leaves = db
    .select()
    .from(staffLeave)
    .where(eq(staffLeave.status, "pending"))
    .all();
  const theirShifts =
    leaves.length === 0
      ? []
      : db
          .select({
            staffId: assignment.staffId,
            assignmentStatus: assignment.status,
            shift: shiftFields,
          })
          .from(assignment)
          .innerJoin(shift, eq(assignment.shiftId, shift.id))
          .innerJoin(
            shiftDefinition,
            eq(shift.shiftDefinitionId, shiftDefinition.id),
          )
          .innerJoin(schedule, eq(shift.scheduleId, schedule.id))
          .where(
            inArray(assignment.staffId, [
              ...new Set(leaves.map((l) => l.staffId)),
            ]),
          )
          .all()
          .filter((a) => isWorkingStatus(a.assignmentStatus) && waits(a.shift));
  for (const l of leaves) {
    const affected = theirShifts
      .filter(
        (a) =>
          a.staffId === l.staffId &&
          l.startDate <= a.shift.date &&
          a.shift.date <= l.endDate,
      )
      .map((a) => a.shift)
      .filter((s) => !isOver(s))
      .sort((a, b) =>
        `${a.date}${a.startTime}`.localeCompare(`${b.date}${b.startTime}`),
      );
    const dates = formatDayRange(l.startDate, l.endDate);
    lines.push({
      group: l.endDate < today ? "over" : "toDo",
      line: {
        ...line(
          {
            id: `leave-${l.id}`,
            kind: "leave",
            unit: people.get(l.staffId)?.homeUnit ?? null,
            shiftId: affected[0]?.id ?? null,
            what: practice(
              isPracticeText(l.notes) || isPracticeText(l.reason),
              `${nameOf(l.staffId)} asks for leave (${l.leaveType}), ${dates}. ${affected.length === 0 ? "No shift is affected." : `${countOf(affected.length, "shift")} affected.`}`,
            ),
            href: "/leave",
            action: "Go to Leave",
            since: l.submittedAt,
            dateOnly: l.startDate,
          },
          affected[0] ?? null,
        ),
        // The shift's own gaps are not the leave's: approving it is what is asked.
        gaps: [],
        safety: false,
      },
    });
  }

  // ── Swaps ──
  const swaps = db
    .select()
    .from(shiftSwapRequest)
    .where(eq(shiftSwapRequest.status, "pending"))
    .all();
  const swapAssignments = swaps.flatMap((r) =>
    [r.requestingAssignmentId, r.targetAssignmentId].filter(
      (id): id is string => id !== null,
    ),
  );
  const swapShifts = new Map(
    swapAssignments.length === 0
      ? []
      : db
          .select({ assignmentId: assignment.id, shift: shiftFields })
          .from(assignment)
          .innerJoin(shift, eq(assignment.shiftId, shift.id))
          .innerJoin(
            shiftDefinition,
            eq(shift.shiftDefinitionId, shiftDefinition.id),
          )
          .innerJoin(schedule, eq(shift.scheduleId, schedule.id))
          .where(inArray(assignment.id, swapAssignments))
          .all()
          .map((a) => [a.assignmentId, a.shift] as const),
  );
  for (const r of swaps) {
    const isOpen = isOpenSwap(r);
    const own = swapShifts.get(r.requestingAssignmentId);
    const other = r.targetAssignmentId
      ? swapShifts.get(r.targetAssignmentId)
      : undefined;
    const sides = [own, other].filter((s): s is ShiftFacts => s !== undefined);
    // Both shifts are of schedules that no longer count: there is nothing to decide.
    if (!swapCounts(waits, sides)) continue;
    const first = sides
      .filter(waits)
      .sort((a, b) =>
        `${a.date}${a.startTime}`.localeCompare(`${b.date}${b.startTime}`),
      )[0];
    const ready = sidesStillToAgree(r).length === 0;
    const { text } = swapStanding(
      {
        ...r,
        requestor: people.get(r.requestingStaffId) ?? null,
        target: people.get(r.targetStaffId ?? "") ?? null,
      },
      "manager",
    );
    const words = isOpen
      ? `${nameOf(r.requestingStaffId)} asks to give this shift away.`
      : `Swap between ${nameOf(r.requestingStaffId)}${own ? ` (${day(own.date)})` : ""} and ${nameOf(r.targetStaffId)}${other ? ` (${day(other.date)})` : ""}.`;
    lines.push({
      group: !first || isOver(first) ? "over" : ready ? "toDo" : "waiting",
      line: {
        ...line(
          {
            id: `swap-${r.id}`,
            kind: "swap",
            unit: first?.unit ?? null,
            shiftId: first?.id ?? null,
            what: practice(isPracticeText(r.notes), `${words} ${text}.`),
            href: "/swaps",
            action: "Go to Shift Swaps",
            since: r.requestedAt,
            ready,
          },
          first ?? null,
        ),
        gaps: [],
        safety: false,
      },
    });
  }

  // ── Gaps, unless a line above already asks for somebody for every open place ──
  const asked = new Map<string, number>();
  for (const { line: l } of lines)
    if (
      l.shiftId &&
      (l.kind === "callout" || l.kind === "open_shift" || l.kind === "agency")
    )
      asked.set(l.shiftId, (asked.get(l.shiftId) ?? 0) + 1);
  const staffed = new Set(
    counted.filter((s) => s.working > 0).map((s) => s.scheduleId),
  );
  for (const s of watched) {
    const gaps = toCome.filter(
      (c) => c.scheduleId === s.id && c.needsAttention,
    );
    const base = {
      kind: "gap" as const,
      unit: s.unit,
      href: `/schedule/${s.id}`,
      action: "Go to the schedule",
      since: null,
    };
    if (!staffed.has(s.id)) {
      if (gaps.length === 0) continue;
      const l = line(
        {
          ...base,
          id: `empty-${s.id}`,
          shiftId: null,
          what: `Nobody is on "${s.name}" yet: ${countOf(gaps.length, "shift")} to fill.`,
        },
        gaps[0],
      );
      lines.push({ group: "toDo", line: { ...l, gaps: [] } });
      continue;
    }
    for (const gap of gaps) {
      if (gap.open > 0 && (asked.get(gap.id) ?? 0) >= gap.open) continue;
      const words = gap.gaps.join(", ");
      lines.push({
        group: "toDo",
        line: line(
          {
            ...base,
            id: `gap-${gap.id}`,
            shiftId: gap.id,
            what: `${words.charAt(0).toUpperCase()}${words.slice(1)}.${s.status === "draft" ? " Draft, not published." : ""}`,
          },
          gap,
        ),
      });
    }
  }

  const of = (group: "toDo" | "waiting" | "over") =>
    lines
      .filter((l) => l.group === group)
      .map((l) => l.line)
      .sort(byStart);
  return {
    toDo: of("toDo"),
    waiting: of("waiting"),
    over: of("over"),
    units: activeUnits,
  };
}

/** One unit's part of the queue; null is the whole hospital. */
export function queueOfUnit(
  queue: ManagerQueue,
  unitName: string | null,
): ManagerQueue {
  if (unitName === null) return queue;
  const own = (l: QueueLine) => l.unit === unitName;
  return {
    ...queue,
    toDo: queue.toDo.filter(own),
    waiting: queue.waiting.filter(own),
    over: queue.over.filter(own),
  };
}

export interface QueueCounts {
  toDo: number;
  callouts: number;
  /** Requests still without a nurse, agency requests included. */
  openShifts: number;
  leave: number;
  /** Swaps ready for the manager's decision; not the ones waiting on a nurse. */
  swapsReady: number;
}

/** The numbers beside the menu and on the dashboard: every open record of the kind. */
export function queueCounts(queue: ManagerQueue): QueueCounts {
  const all = [...queue.toDo, ...queue.waiting, ...queue.over];
  const howMany = (is: (l: QueueLine) => boolean) => all.filter(is).length;
  return {
    toDo: queue.toDo.length,
    callouts: howMany((l) => l.kind === "callout"),
    openShifts: howMany((l) => l.kind === "open_shift" || l.kind === "agency"),
    leave: howMany((l) => l.kind === "leave"),
    swapsReady: howMany((l) => l.kind === "swap" && l.ready === true),
  };
}
