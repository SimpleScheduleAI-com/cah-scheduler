/**
 * Whether what an option's stored figures were counted from has changed since
 * the option was made (1.37.0). The figures are never worked out again: they say
 * why this option was made. So the card says when they are no longer today's.
 *
 * Read from the change log after the generation; nothing is written. It works by
 * what the figures are counted from, not by a list of events that count: every
 * entry about a shift counts unless it is known to move nobody
 * (`MOVES_NOBODY`), so a new way of changing a schedule brings up the line too.
 * Counted from: who works this schedule and the earlier ones it looked back at,
 * which earlier schedules are the real ones, the weekends and holidays its nurses
 * work in other units' real schedules for the same dates, approved leave, the
 * staff records and preferences, the holiday list, and every setting of the rules
 * and of the unit.
 *
 * Not seen: a change made without the app; and another unit's schedule for the
 * same dates generated again so that a nurse no longer works a weekend in it (the
 * log does not say who worked in the one before).
 */
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  assignment,
  callout,
  exceptionLog,
  openShift,
  publicHoliday,
  scenario,
  schedule,
  shift,
  shiftSwapRequest,
  staff,
  staffLeave,
  unit,
} from "@/db/schema";
import { addDays, isWeekend } from "@/lib/date/week";
import { isHomeStaff, isRegularStaff } from "@/lib/engine/scheduler/contract";
import type { StaffInfo } from "@/lib/engine/rules/types";
import { historyWindowStart } from "@/lib/history/fairness-history";
import { holidayReadFrom } from "@/lib/history/holiday-history";
import { loadFairnessHistory } from "@/lib/history/load-fairness-history";
import {
  loadHistorySchedules,
  type ScheduleRow,
} from "@/lib/history/load-real-work";
import { recordScheduleFor } from "@/lib/history/record-schedules";
import { loggedHoliday } from "@/lib/holidays/log-holiday-change";
import {
  differs,
  figureFieldsOf,
  loggedFigureFields,
  type FigureFields,
} from "@/lib/staff/figure-fields";
import { resolveQualificationUnits } from "@/lib/staffing/unit-qualification";
import type { HistoryRead } from "./fairness-order";

type Entry = typeof exceptionLog.$inferSelect;
type State = Record<string, unknown> | null;

/** What the log says about shifts that puts nobody on one and takes nobody off. */
const MOVES_NOBODY: Partial<Record<Entry["entityType"], Entry["action"][]>> = {
  assignment: ["override_hard_rule", "override_soft_rule", "safe_harbor"],
  // A closed or reopened request; whoever goes back on the shift has an entry.
  callout: ["updated"],
  open_shift: [
    "updated",
    "deleted",
    "agency_called",
    "open_shift_cancelled",
    "open_shift_interest",
    "open_shift_interest_withdrawn",
  ],
  swap_request: ["swap_requested", "swap_denied", "updated", "deleted"],
  scenario: ["scenario_selected", "scenario_rejected"],
  // The change of the shift itself has its own entry.
  schedule: ["created", "post_publish_amendment"],
};

/** The entry's place in the log: created_at is to the second, two changes can share it. */
const place = sql<number>`${exceptionLog}.rowid`;

/** A shift somebody was put on or taken off; no date: every shift of the schedule. */
interface Touched {
  scheduleId: string;
  date: string | null;
}

const byShift = (id: unknown): Touched[] =>
  typeof id === "string"
    ? db
        .select({ scheduleId: shift.scheduleId, date: shift.date })
        .from(shift)
        .where(eq(shift.id, id))
        .all()
    : [];

const byAssignment = (id: unknown): Touched[] =>
  typeof id === "string"
    ? db
        .select({ scheduleId: assignment.scheduleId, date: shift.date })
        .from(assignment)
        .innerJoin(shift, eq(assignment.shiftId, shift.id))
        .where(eq(assignment.id, id))
        .all()
    : [];

/** The shifts an entry about shifts is about. */
function touchedBy(e: Entry): Touched[] {
  const before: State = e.previousState;
  const after: State = e.newState;
  switch (e.entityType) {
    case "schedule":
      return [{ scheduleId: e.entityId, date: null }];
    case "scenario":
      return db
        .select({ scheduleId: scenario.scheduleId })
        .from(scenario)
        .where(eq(scenario.id, e.entityId))
        .all()
        .map((s) => ({ ...s, date: null }));
    case "assignment": {
      // A removed one is gone; the entry holds the row as it was. A filled
      // callout is logged under the nurse, with the shift.
      const kept = byAssignment(e.entityId);
      return kept.length > 0
        ? kept
        : byShift(before?.shiftId ?? after?.shiftId);
    }
    case "callout":
      return byShift(
        db
          .select({ id: callout.shiftId })
          .from(callout)
          .where(eq(callout.id, e.entityId))
          .get()?.id ?? after?.shiftId,
      );
    case "open_shift":
      return byShift(
        db
          .select({ id: openShift.shiftId })
          .from(openShift)
          .where(eq(openShift.id, e.entityId))
          .get()?.id ?? after?.shiftId,
      );
    case "swap_request": {
      const r =
        db
          .select()
          .from(shiftSwapRequest)
          .where(eq(shiftSwapRequest.id, e.entityId))
          .get() ?? before;
      return [
        ...byAssignment(r?.requestingAssignmentId),
        ...byAssignment(r?.targetAssignmentId),
      ];
    }
    default:
      return [];
  }
}

/** Everything an entry about one shift says of who was moved: itself, and the rows it is about. */
function whoIsIn(e: Entry): string {
  const table = {
    assignment,
    callout,
    open_shift: openShift,
    swap_request: shiftSwapRequest,
  }[e.entityType as "assignment" | "callout" | "open_shift" | "swap_request"];
  const row =
    table && db.select().from(table).where(eq(table.id, e.entityId)).get();
  return JSON.stringify([e.entityId, e.previousState, e.newState, row]);
}

/** An open shift posted by hand asks for one more nurse: nobody was taken off. */
const postedByHand = (e: Entry) =>
  e.action === "open_shift_created" && e.newState?.id === e.entityId;

/** Where the generation that made these options stands in the log. */
function madeAtPlace(scheduleId: string, createdAt: string): number {
  const last = sql<number | null>`max(${place})`;
  return (
    db
      .select({ at: last })
      .from(exceptionLog)
      .where(
        and(
          eq(exceptionLog.entityId, scheduleId),
          eq(exceptionLog.action, "schedule_auto_generated"),
        ),
      )
      .get()?.at ??
    db
      .select({ at: last })
      .from(exceptionLog)
      .where(sql`datetime(${exceptionLog.createdAt}) <= datetime(${createdAt})`)
      .get()?.at ??
    0
  );
}

/** A schedule before and after its status changed, for the question which one is real. */
function statusChange(
  s: ScheduleRow,
  e: Entry,
): { before: ScheduleRow; after: ScheduleRow } | null {
  const was = e.previousState?.status as ScheduleRow["status"] | undefined;
  const is = e.newState?.status as ScheduleRow["status"] | undefined;
  if (!was || !is || was === is) return null;
  // The posting date as it was is not in the log; when the change was made is
  // the latest it can have been.
  const posted = s.publishedAt ?? e.createdAt;
  return {
    before: {
      ...s,
      status: was,
      publishedAt: was === "published" ? posted : null,
    },
    after: {
      ...s,
      status: is,
      publishedAt:
        is === "published" || (is === "archived" && was === "published")
          ? posted
          : null,
    },
  };
}

/**
 * True when anything the figures of these options are counted from has changed
 * since they were made: see the top of this file. Applying an option replaces
 * every row of the schedule, so changes of its own shifts start again there.
 * Publishing changes a figure only when another schedule then stops counting.
 */
export function changedSinceMade(
  scheduleId: string,
  options: readonly {
    createdAt: string;
    history: Pick<HistoryRead, "schedules"> | undefined;
  }[],
): boolean {
  const own = db
    .select()
    .from(schedule)
    .where(eq(schedule.id, scheduleId))
    .get();
  if (!own || options.length === 0) return false;
  const made = madeAtPlace(scheduleId, options[0].createdAt);

  // Options stored before 1.34.0 do not say what they looked back at.
  const read = options.find((o) => o.history)?.history?.schedules;
  if (read) {
    const names = (list: readonly { name: string; unit: string }[]) =>
      list
        .map((s) => JSON.stringify([s.unit, s.name]))
        .sort()
        .join();
    if (names(loadFairnessHistory(own, []).schedulesRead) !== names(read))
      return true;
  }

  const entries = db
    .select()
    .from(exceptionLog)
    .where(sql`${place} > ${made}`)
    .orderBy(asc(place))
    .all();
  if (entries.length === 0) return false;

  const schedules = loadHistorySchedules();
  const byId = new Map(schedules.map((s) => [s.id, s]));
  const weekendsFrom = historyWindowStart(own.startDate);
  const holidaysFrom = holidayReadFrom(own.startDate, own.endDate);
  const from = !read
    ? own.startDate
    : weekendsFrom < holidaysFrom
      ? weekendsFrom
      : holidaysFrom;
  const holidays = new Set(
    db
      .select({ date: publicHoliday.date })
      .from(publicHoliday)
      .where(eq(publicHoliday.isActive, true))
      .all()
      .map((h) => h.date),
  );
  const earlierHolidays = [...holidays].filter(
    (d) => from <= d && d < weekendsFrom,
  );

  /** The dates before this schedule that `s` covers and the figures read. */
  const datesRead = (s: ScheduleRow): string[] => {
    if (!read) return [];
    const out = earlierHolidays.filter(
      (d) => s.startDate <= d && d <= s.endDate,
    );
    for (
      let d = s.startDate > weekendsFrom ? s.startDate : weekendsFrom;
      d < own.startDate && d <= s.endDate;
      d = addDays(d, 1)
    )
      out.push(d);
    return out;
  };
  /**
   * The weekend days and holidays of this schedule that another unit's schedule
   * covers: a shift there counts in a nurse's weekends and holidays. Her
   * weekdays there are in no figure.
   */
  const datesAlongside = (s: ScheduleRow): string[] => {
    const out: string[] = [];
    if (s.unit === own.unit) return out;
    for (let d = own.startDate; d <= own.endDate; d = addDays(d, 1))
      if (
        s.startDate <= d &&
        d <= s.endDate &&
        (isWeekend(d) || holidays.has(d))
      )
        out.push(d);
    return out;
  };
  const isReal = (s: ScheduleRow, date: string) =>
    recordScheduleFor(schedules, s.unit, date, own.id)?.id === s.id;
  const readEarlier = (t: Touched): boolean => {
    const s = byId.get(t.scheduleId);
    if (!s || s.id === own.id) return false;
    return datesRead(s).some(
      (d) => (t.date === null || t.date === d) && isReal(s, d),
    );
  };
  /** Another schedule is the real one on some date since this change of status. */
  const changesWhichIsReal = (e: Entry): boolean => {
    const s = byId.get(e.entityId);
    const change = s && s.id !== own.id ? statusChange(s, e) : null;
    if (!s || !change) return false;
    const realWith = (as: ScheduleRow, date: string) =>
      recordScheduleFor(
        schedules.map((x) => (x.id === s.id ? as : x)),
        s.unit,
        date,
        own.id,
      )?.id;
    const switches = (d: string) =>
      realWith(change.before, d) !== realWith(change.after, d);
    return (
      datesRead(s).some(switches) ||
      datesAlongside(s).some((d) => switches(d) && countedWorkIn(s.unit, d))
    );
  };

  const unitNames = db
    .select({ name: unit.name })
    .from(unit)
    .all()
    .map((u) => u.name);
  /** Of the unit, active, whatever her employment. */
  const ofTheUnit = (f: FigureFields): boolean =>
    isHomeStaff(
      { ...f, ...resolveQualificationUnits(f, unitNames) } as StaffInfo,
      { scheduleUnit: own.unit },
    );
  /** In the share of weekends and holidays (weekend-fair-number.ts, holiday-share.ts). */
  const shares = (f: FigureFields): boolean =>
    ofTheUnit(f) &&
    isRegularStaff(f) &&
    !f.weekendExempt &&
    f.hireDate <= own.endDate;
  const staffNow = (id: string): FigureFields | null => {
    const s = db.select().from(staff).where(eq(staff.id, id)).get();
    return s ? figureFieldsOf(s) : null;
  };

  /**
   * The nurses whose weekends or holidays elsewhere are in a figure: those in
   * the share, and other regular staff who work in this schedule.
   */
  const worksHere = new Set(
    db
      .selectDistinct({ id: assignment.staffId })
      .from(assignment)
      .where(eq(assignment.scheduleId, scheduleId))
      .all()
      .map((r) => r.id),
  );
  const countedIds = db
    .select()
    .from(staff)
    .all()
    .filter(
      (s) =>
        shares(figureFieldsOf(s)) || (isRegularStaff(s) && worksHere.has(s.id)),
    )
    .map((s) => s.id);
  /** Whether one of them has a shift on this date in any schedule of that unit. */
  const countedWorkIn = (unitName: string, date: string): boolean => {
    const ids = schedules.filter((s) => s.unit === unitName).map((s) => s.id);
    return db
      .select({ id: assignment.staffId })
      .from(assignment)
      .innerJoin(shift, eq(assignment.shiftId, shift.id))
      .where(and(inArray(shift.scheduleId, ids), eq(shift.date, date)))
      .all()
      .some((r) => countedIds.includes(r.id));
  };
  /** A change in another unit's real schedule for the same dates, of one of them. */
  const changedAlongside = (e: Entry, t: Touched): boolean => {
    const s = byId.get(t.scheduleId);
    if (!s || s.id === own.id) return false;
    const dates = datesAlongside(s).filter(
      (d) => (t.date === null || t.date === d) && isReal(s, d),
    );
    if (dates.length === 0) return false;
    // One shift: the entry, or the row it is about, names who was moved. The
    // whole schedule: whoever works in it now.
    if (t.date === null) return dates.some((d) => countedWorkIn(s.unit, d));
    const who = whoIsIn(e);
    return countedIds.some((id) => who.includes(JSON.stringify(id)));
  };

  const staffChanged = (e: Entry): boolean => {
    const now = staffNow(e.entityId);
    const wished = e.previousState?.preferences;
    if (wished !== undefined)
      return (
        !!now && ofTheUnit(now) && differs(wished, e.newState?.preferences)
      );
    const before = loggedFigureFields(e.previousState);
    const after = loggedFigureFields(e.newState);
    if (e.action === "created") return !!after && shares(after);
    if (e.action === "deleted") return !!before && shares(before);
    if (before && after)
      return differs(before, after) && (shares(before) || shares(after));
    // Written before 1.37.0: the entry does not say what changed, so it may
    // have been one of the fields.
    return !!now && shares({ ...now, isActive: true });
  };

  const leaveChanged = (e: Entry): boolean => {
    // Only approved leave is counted: a request, its edit and its denial change nothing.
    const counts =
      e.action === "leave_approved" ||
      (e.action === "updated" && e.newState?.status === "cancelled") ||
      (e.action === "deleted" && e.previousState?.status === "approved");
    if (!counts) return false;
    const l =
      db.select().from(staffLeave).where(eq(staffLeave.id, e.entityId)).get() ??
      (e.previousState as Partial<typeof staffLeave.$inferSelect> | null);
    if (!l?.staffId || !l.startDate || !l.endDate) return false;
    const now = staffNow(l.staffId);
    return (
      !!now && shares(now) && l.startDate <= own.endDate && l.endDate >= from
    );
  };

  const holidayChanged = (e: Entry): boolean => {
    const before = loggedHoliday(e.previousState);
    const after = loggedHoliday(e.newState);
    const what = (h: typeof before) => h && [h.name, h.date, h.isActive];
    return (
      differs(what(before), what(after)) &&
      [before, after].some((h) => h && from <= h.date && h.date <= own.endDate)
    );
  };

  // Any setting: which of them a figure of the day is counted with is not worth
  // a list that the next rule would have to be added to.
  const unitChanged = (e: Entry): boolean => {
    const settings = (s: State) => ({
      ...s,
      name: null,
      description: null,
      updatedAt: null,
    });
    return (
      e.newState?.name === own.unit &&
      differs(settings(e.previousState), settings(e.newState))
    );
  };
  const ruleChanged = (e: Entry): boolean =>
    loggedHoliday(e.previousState) || loggedHoliday(e.newState)
      ? holidayChanged(e)
      : differs(e.previousState, e.newState);

  let ownChanged = false;
  for (const e of entries) {
    switch (e.entityType) {
      case "staff":
        if (staffChanged(e)) return true;
        continue;
      case "leave":
        if (leaveChanged(e)) return true;
        continue;
      case "rule":
        if (ruleChanged(e)) return true;
        continue;
      case "unit":
        if (unitChanged(e)) return true;
        continue;
      // Days a per-diem nurse offers, and the patients of a shift: in no figure.
      case "prn_availability":
      case "shift":
        continue;
    }
    if (MOVES_NOBODY[e.entityType]?.includes(e.action) || postedByHand(e))
      continue;
    // A draft cleared before a run for all units lost its nurses, as when it is
    // generated again; the run may not have reached it (clear-drafts.ts).
    if (
      e.entityType === "schedule" &&
      e.action !== "schedule_auto_generated" &&
      !e.newState?.clearedForJob
    ) {
      if (changesWhichIsReal(e)) return true;
      continue;
    }
    const touched = touchedBy(e);
    if (touched.some((t) => readEarlier(t) || changedAlongside(e, t)))
      return true;
    if (!touched.some((t) => t.scheduleId === scheduleId)) continue;
    // An applied option replaces every row, but leaves open what is on leave now.
    ownChanged =
      e.action === "scenario_applied"
        ? Number(e.newState?.leftOpenForLeave ?? 0) > 0
        : true;
  }
  return ownChanged;
}
