/**
 * The leader summary: one period of the hospital, each unit beside the others
 * and the hospital's total. It only reads, and it works nothing out by itself:
 * staffing numbers, agency and overtime come from schedule-work.ts (shift-counts.ts
 * and the one labor cost rule behind it), callouts from callout-counts.ts, weekends and holidays from the functions behind the
 * schedule page and the option cards.
 */
import { db } from "@/db";
import { callout, exceptionLog, publicHoliday, shift, unit } from "@/db/schema";
import { and, desc, eq, gte, lte } from "drizzle-orm";
import {
  calloutCounts,
  type CalloutCounts,
} from "@/lib/callout/callout-counts";
import { calloutCover } from "@/lib/schedules/place-now";
import { parseDbTime } from "@/lib/date/db-time";
import { formatDateAs, formatDateRange } from "@/lib/date/display";
import { hospitalToday } from "@/lib/date/hospital-time";
import { buildSchedulerContext } from "@/lib/engine/scheduler";
import {
  weekendSharers,
  weekendShares,
  weekendsWorkedByStaff,
} from "@/lib/engine/scheduler/weekend-fair-number";
import { figureOptionsOf } from "@/lib/engine/scheduler/weekends-worked";
import { isPosted } from "@/lib/history/record-schedules";
import { loadHolidayWork } from "@/lib/holidays/holiday-tracking";
import { PRN_TEMPLATE_SCHEDULE_ID } from "@/lib/prn-availability";
import { fairnessFigures } from "@/lib/scenarios/fairness-order";
import { shownSchedule } from "@/lib/schedules/current";
import { loadAllSchedules, type ScheduleRow } from "@/lib/schedules/current-db";
import {
  scheduleWork,
  workCost,
  workCounts,
  type ScheduleWork,
  type WorkCost,
} from "@/lib/staffing/schedule-work";
import { addTotals, type CountTotals } from "@/lib/staffing/shift-counts";

/** The lowest and the highest count, and who has it. */
export interface Ends {
  fewest: { count: number; names: string[] };
  most: { count: number; names: string[] };
}

export interface LeaderFairness {
  /** Weekends worked per regular nurse of the unit; null when nobody shares them. */
  weekends: Ends | null;
  overLimit: { limit: number; names: string[] };
  inARow: { max: number; names: string[] };
  /** Null when no holiday falls in the schedule. */
  holidays: Ends | null;
}

export interface LeaderCost {
  staffRegular: number;
  staffOvertime: number;
  agency: number;
  total: number;
  /** People with no pay rate and their hours: not in the dollars. */
  uncosted: { staffCount: number; hours: number };
  /** The same hours by who worked them. */
  noRate: WorkCost["noRate"];
}

/** The figures that add up over units. */
export interface LeaderFigures {
  coverage: {
    period: CountTotals;
    /** Only when the period holds today. */
    split: { soFar: CountTotals; toCome: CountTotals } | null;
  };
  callouts: CalloutCounts;
  agency: { shifts: number; hours: number };
  /** Staff only: agency overtime is in the agency's figures. */
  overtime: { shifts: number; hours: number };
  cost: LeaderCost;
}

export interface LeaderUnit {
  unit: string;
  schedule: { id: string; name: string } | null;
  /** Published when and by whom, draft, or no schedule. */
  status: string;
  /** Set when the unit's schedule has other dates than the period. */
  otherDates: string | null;
  figures: LeaderFigures | null;
  fairness: LeaderFairness | null;
}

export interface LeaderSummary {
  periods: { key: string; label: string }[];
  /** The period shown; null when the hospital has no schedule. */
  period: { key: string; label: string; holdsToday: boolean } | null;
  units: LeaderUnit[];
  hospital: LeaderFigures | null;
  asOf: string;
}

const day = (iso: string) => formatDateAs(iso, "EEE, MMM d");
const keyOf = (s: { startDate: string; endDate: string }) =>
  `${s.startDate}_${s.endDate}`;
const labelOf = (s: { startDate: string; endDate: string }) =>
  formatDateRange(s.startDate, s.endDate);
const round2 = (n: number) => Math.round(n * 100) / 100;

function statusOf(s: ScheduleRow | null): string {
  if (!s) return "No schedule";
  if (!isPosted(s)) return "Draft, not published";
  const at = parseDbTime(s.publishedAt);
  const who = db
    .select({ by: exceptionLog.performedBy })
    .from(exceptionLog)
    .where(
      and(
        eq(exceptionLog.entityType, "schedule"),
        eq(exceptionLog.entityId, s.id),
        eq(exceptionLog.action, "published"),
      ),
    )
    .orderBy(desc(exceptionLog.createdAt))
    .get()?.by;
  return [
    at ? `Published on ${day(hospitalToday(at))}` : "Published",
    // The log holds the role, not the person.
    who === "nurse_manager" ? " by the nurse manager" : "",
    s.status === "archived" ? " (archived since)" : "",
  ].join("");
}

/** Everyone tied at each end, in the order given. */
function endsOf(counts: [name: string, count: number][]): Ends | null {
  if (counts.length === 0) return null;
  const at = (count: number) => ({
    count,
    names: counts.filter(([, n]) => n === count).map(([name]) => name),
  });
  const all = counts.map(([, n]) => n);
  return { fewest: at(Math.min(...all)), most: at(Math.max(...all)) };
}

function fairnessOf(
  s: ScheduleRow,
  { rows, shiftIds }: Pick<ScheduleWork, "rows" | "shiftIds">,
): LeaderFairness | null {
  if (rows.length === 0) return null;
  const context = buildSchedulerContext(s.id);
  const nameOf = (id: string) => {
    const p = context.staffMap.get(id);
    return p ? `${p.firstName} ${p.lastName}` : "A nurse";
  };
  const sharers = weekendSharers(context);
  const shares = weekendShares(sharers, weekendsWorkedByStaff(rows, context));
  const figures = fairnessFigures(
    rows,
    context.staffMap,
    figureOptionsOf(context),
  );

  const hasHoliday = db
    .select({ id: publicHoliday.id })
    .from(publicHoliday)
    .where(
      and(
        eq(publicHoliday.isActive, true),
        gte(publicHoliday.date, s.startDate),
        lte(publicHoliday.date, s.endDate),
      ),
    )
    .get();
  // Christmas Eve and Christmas Day are one holiday, as in the holiday rule.
  const holidays = new Map<string, Set<string>>();
  if (hasHoliday)
    for (const h of loadHolidayWork()) {
      if (h.scheduleId !== s.id || !shiftIds.has(h.shiftId)) continue;
      const mine = holidays.get(h.staffId) ?? new Set<string>();
      holidays.set(h.staffId, mine.add(`${h.holidayName}|${h.year}`));
    }

  return {
    weekends: endsOf([...shares].map(([id, w]) => [nameOf(id), w.worked])),
    overLimit: {
      limit: figures.weekendLimit!.limit,
      names: figures.weekendLimit!.over.map(nameOf),
    },
    inARow: {
      max: figures.weekendRuns!.max,
      names: figures.weekendRuns!.over.map(nameOf),
    },
    holidays: hasHoliday
      ? endsOf(
          [...sharers.keys()].map((id) => [
            nameOf(id),
            holidays.get(id)?.size ?? 0,
          ]),
        )
      : null,
  };
}

function figuresAndFairness(
  s: ScheduleRow,
  schedules: readonly ScheduleRow[],
  now: Date,
  split: boolean,
): { figures: LeaderFigures; fairness: LeaderFairness | null } {
  const work = scheduleWork(s.id, schedules, now);
  const { agency, overtimeShifts } = workCounts(work.rows);
  const cost = workCost(s.id, work.rows);

  const callouts = calloutCounts(
    db
      .select({ call: callout })
      .from(callout)
      .innerJoin(shift, eq(callout.shiftId, shift.id))
      .where(eq(shift.scheduleId, s.id))
      .all()
      .map((c) => c.call)
      .filter((c) => work.shiftIds.has(c.shiftId))
      .map((c) => ({ ...c, coveredBy: calloutCover(c) })),
  );
  // Nothing of an archived schedule waits: one never closed found nobody.
  if (s.status === "archived") {
    callouts.notFilled += callouts.stillOpen;
    callouts.stillOpen = 0;
  }

  return {
    figures: {
      coverage: {
        period: work.period,
        split: split ? { soFar: work.soFar, toCome: work.toCome } : null,
      },
      callouts,
      agency,
      overtime: {
        shifts: overtimeShifts.staff,
        hours: cost.staffOvertimeHours,
      },
      cost: {
        staffRegular: cost.staff.straightTime,
        staffOvertime: cost.staff.overtimePremium,
        agency: cost.all.byPayType.agency,
        total: cost.all.total,
        uncosted: cost.all.uncosted,
        noRate: cost.noRate,
      },
    },
    fairness: fairnessOf(s, work),
  };
}

function addFigures(parts: LeaderFigures[]): LeaderFigures | null {
  if (parts.length === 0) return null;
  const sum = (of: (f: LeaderFigures) => number) =>
    round2(parts.reduce((n, f) => n + of(f), 0));
  const splits = parts.flatMap((f) => f.coverage.split ?? []);
  return {
    coverage: {
      period: addTotals(parts.map((f) => f.coverage.period)),
      split:
        splits.length > 0
          ? {
              soFar: addTotals(splits.map((s) => s.soFar)),
              toCome: addTotals(splits.map((s) => s.toCome)),
            }
          : null,
    },
    callouts: {
      total: sum((f) => f.callouts.total),
      byStaff: sum((f) => f.callouts.byStaff),
      byAgency: sum((f) => f.callouts.byAgency),
      notFilled: sum((f) => f.callouts.notFilled),
      stillOpen: sum((f) => f.callouts.stillOpen),
      withdrawn: sum((f) => f.callouts.withdrawn),
    },
    agency: {
      shifts: sum((f) => f.agency.shifts),
      hours: sum((f) => f.agency.hours),
    },
    overtime: {
      shifts: sum((f) => f.overtime.shifts),
      hours: sum((f) => f.overtime.hours),
    },
    cost: {
      staffRegular: sum((f) => f.cost.staffRegular),
      staffOvertime: sum((f) => f.cost.staffOvertime),
      agency: sum((f) => f.cost.agency),
      total: sum((f) => f.cost.total),
      uncosted: {
        staffCount: sum((f) => f.cost.uncosted.staffCount),
        hours: sum((f) => f.cost.uncosted.hours),
      },
      noRate: {
        staffHours: sum((f) => f.cost.noRate.staffHours),
        staffOvertimeHours: sum((f) => f.cost.noRate.staffOvertimeHours),
        agencyHours: sum((f) => f.cost.noRate.agencyHours),
      },
    },
  };
}

/** `periodKey` is one of the summary's own keys; anything else gives the default period. */
export function loadLeaderSummary(
  periodKey: string | null = null,
  now: Date = new Date(),
): LeaderSummary {
  const today = hospitalToday(now);
  const unitNames = db
    .select({ name: unit.name })
    .from(unit)
    .where(eq(unit.isActive, true))
    .all()
    .map((u) => u.name);
  // Drafts, published schedules, and archived ones that nurses once saw.
  const schedules = loadAllSchedules().filter(
    (s) =>
      unitNames.includes(s.unit) &&
      s.id !== PRN_TEMPLATE_SCHEDULE_ID &&
      (s.status === "draft" || isPosted(s)),
  );

  const byKey = new Map(schedules.map((s) => [keyOf(s), s]));
  const periods = [...byKey.values()].sort(
    (a, b) =>
      b.startDate.localeCompare(a.startDate) ||
      b.endDate.localeCompare(a.endDate),
  );
  const shownNow = new Map(
    unitNames.map((name) => [name, shownSchedule(name, schedules, today)]),
  );
  // What the dashboard shows: a schedule of today first, else the next, else the last.
  const inOrder = ["current", "draft", "next", "ended"] as const;
  const fallback = inOrder
    .flatMap((state) =>
      unitNames.flatMap((name) => {
        const shown = shownNow.get(name);
        return shown?.state === state ? [shown.schedule] : [];
      }),
    )
    .at(0);
  const chosen = byKey.get(periodKey ?? "") ?? fallback ?? periods.at(0);
  const base = {
    periods: periods.map((p) => ({ key: keyOf(p), label: labelOf(p) })),
    asOf: `${day(today)}`,
  };
  if (!chosen) return { ...base, period: null, units: [], hospital: null };
  const holdsToday = chosen.startDate <= today && today <= chosen.endDate;

  /** The unit's schedule for the period: the one the dashboard shows, else the best match by dates. */
  const scheduleOf = (name: string): ScheduleRow | null => {
    const shown = shownNow.get(name);
    if (
      holdsToday &&
      shown &&
      (shown.state === "current" || shown.state === "draft")
    )
      return shown.schedule;
    const days = (s: ScheduleRow) => {
      const from =
        s.startDate > chosen.startDate ? s.startDate : chosen.startDate;
      const to = s.endDate < chosen.endDate ? s.endDate : chosen.endDate;
      return (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;
    };
    const rank = (s: ScheduleRow) =>
      s.status === "published" ? 2 : isPosted(s) ? 1 : 0;
    return (
      schedules
        .filter((s) => s.unit === name && days(s) > 0)
        .sort(
          (a, b) =>
            Number(keyOf(b) === keyOf(chosen)) -
              Number(keyOf(a) === keyOf(chosen)) ||
            rank(b) - rank(a) ||
            days(b) - days(a) ||
            // Published last is the real one, as in `realSchedule`.
            (b.publishedAt ?? "").localeCompare(a.publishedAt ?? "") ||
            b.createdAt.localeCompare(a.createdAt) ||
            b.id.localeCompare(a.id),
        )
        .at(0) ?? null
    );
  };

  const units = unitNames.map((name): LeaderUnit => {
    const s = scheduleOf(name);
    return {
      unit: name,
      schedule: s && { id: s.id, name: s.name },
      status: statusOf(s),
      otherDates: s && keyOf(s) !== keyOf(chosen) ? labelOf(s) : null,
      ...(s
        ? figuresAndFairness(s, schedules, now, holdsToday)
        : { figures: null, fairness: null }),
    };
  });
  return {
    ...base,
    period: { key: keyOf(chosen), label: labelOf(chosen), holdsToday },
    units,
    hospital: addFigures(units.flatMap((u) => u.figures ?? [])),
  };
}
