/**
 * A nurse's fair number of weekends (1.33.0; one count for all readers since
 * 1.33.2): the one definition, for the closing phase's weekend trade
 * (closing-phase.ts), the guard on the finished build (weekend-share-step.ts),
 * the option cards, the schedule page and the export. Pure, no database. The
 * weekend limit (weekends-worked.ts) is a ceiling; this is what tells a nurse
 * who gets too few.
 *
 * Who shares: the active regular nurses (full-time, part-time, float) of the
 * schedule's unit (`isHomeStaff`) of one role, less those who are
 * weekend-exempt or asked to avoid weekends, and those with no weekend to work
 * at all. Per-diem and agency nurses are not part of it: they offer the days
 * they want.
 *
 * A weekend belongs to the schedule when at least one of its days does; only
 * the days inside the schedule are looked at. So at an edge (a schedule that
 * starts on a Sunday or ends on a Saturday) the one day inside stands for the
 * weekend, alike for worked and for free.
 *
 * Worked: she has a shift on either day of it, here or in another unit's
 * schedule. One day counts as the weekend, as for the weekend limit.
 * Free: no day of it is on her approved leave or before her hire date.
 * Had: it was free, or she worked it. A weekend with leave on the Sunday and a
 * shift on the Saturday is one she had: it cannot count as worked and at the
 * same time as one she was away for.
 *
 * Fair number: the weekends those nurses worked, all together, shared by FTE x
 * the weekends each had. Nobody's number is above the weekends she had; what
 * she cannot take is shared among the others of her role by the same weights,
 * so the numbers of a role always add up to the weekends it worked. A nurse
 * who worked every weekend she had is therefore never below.
 *
 * Clearly below: a whole weekend or more under her fair number. A nurse half a
 * weekend under is not: weekends cannot be split finer.
 *
 * It is counted inside one schedule. What a nurse worked in the schedule
 * before does not change it (docs/DECISIONS.md, 2026-12-23).
 */
import { addDays } from "@/lib/date/week";
import type {
  OutsideWeekendShare,
  WeekendShareFigures,
} from "@/lib/scenarios/fairness-order";
import { isHomeStaff, isRegularStaff } from "./contract";
import type { SchedulerContext } from "./types";
import {
  weekendLimitFacts,
  weekendOf,
  weekendsOfPeriod,
} from "./weekends-worked";

/** Guards the floor against float noise such as 0.9999999999. */
const EPS = 1e-9;

/** A regular home nurse, as the fair number sees her. Weekends are Saturday ids. */
export interface WeekendSharer {
  role: string;
  fte: number;
  /** Weekends of the schedule with no day of it on her approved leave or before her hire date. */
  free: ReadonlySet<string>;
  /** Those not free because of approved leave, all of it after her hire date. */
  onLeave: ReadonlySet<string>;
  /** Her hire date, when a weekend of the schedule has a day before it. */
  startedOn?: string;
  /** False for a weekend-exempt nurse and one who asked to avoid weekends. */
  shares: boolean;
}

/** One nurse in the share. */
export interface WeekendShare {
  worked: number;
  fair: number;
  /** Whole weekends below; 0 when less than one. */
  below: number;
}

type WorkedWeekends = ReadonlyMap<string, ReadonlySet<string>>;
const NONE: ReadonlySet<string> = new Set();

const sharersCache = new WeakMap<object, Map<string, WeekendSharer>>();

/** Every active regular nurse of the unit, by id, in roster order. Remembered per context. */
export function weekendSharers(
  context: SchedulerContext,
): Map<string, WeekendSharer> {
  const hit = sharersCache.get(context);
  if (hit) return hit;
  const { period } = weekendLimitFacts(context);
  const weekends = (period ? weekendsOfPeriod(period) : []).map((saturday) => ({
    saturday,
    days: [saturday, addDays(saturday, 1)].filter(
      (d) => d >= period!.start && d <= period!.end,
    ),
  }));
  const out = new Map<string, WeekendSharer>();
  for (const s of context.staffList) {
    if (!isRegularStaff(s) || !isHomeStaff(s, context)) continue;
    const leaves = context.staffLeaves.filter(
      (l) => l.staffId === s.id && l.status === "approved",
    );
    const free = new Set<string>();
    const onLeave = new Set<string>();
    let startedOn: string | undefined;
    for (const { saturday, days } of weekends) {
      if (s.hireDate && days.some((d) => d < s.hireDate!))
        startedOn = s.hireDate;
      else if (
        days.some((d) => leaves.some((l) => l.startDate <= d && d <= l.endDate))
      )
        onLeave.add(saturday);
      else free.add(saturday);
    }
    out.set(s.id, {
      role: s.role,
      fte: s.fte,
      free,
      onLeave,
      ...(startedOn ? { startedOn } : {}),
      shares: !s.weekendExempt && !s.preferences?.avoidWeekends,
    });
  }
  sharersCache.set(context, out);
  return out;
}

/** The weekends (Saturday ids) with a row of hers inside the period. */
export function weekendsWorkedIn(
  rows: Iterable<{ date: string }>,
  period: { start: string; end: string } | null,
): Set<string> {
  const out = new Set<string>();
  for (const r of rows) {
    if (!period || r.date < period.start || r.date > period.end) continue;
    const w = weekendOf(r.date);
    if (w) out.add(w.saturday);
  }
  return out;
}

/** The weekends each person works in the schedule's period: `rows` and her shifts in other units' schedules. */
export function weekendsWorkedByStaff(
  rows: readonly { staffId: string; date: string }[],
  context: SchedulerContext,
): Map<string, Set<string>> {
  const { period } = weekendLimitFacts(context);
  const rowsOf = new Map<string, { date: string }[]>();
  for (const r of [...rows, ...(context.priorAssignments ?? [])]) {
    const list = rowsOf.get(r.staffId) ?? [];
    list.push(r);
    rowsOf.set(r.staffId, list);
  }
  return new Map(
    [...rowsOf].map(([id, list]) => [id, weekendsWorkedIn(list, period)]),
  );
}

/** Whole weekends `worked` is under `fair`; 0 when less than one. */
export function wholeWeekendsBelow(fair: number, worked: number): number {
  return Math.max(0, Math.floor(fair - worked + EPS));
}

/**
 * Every nurse in the share, in the order of `sharers`: weekends worked, fair
 * number and whole weekends below. All readers take their numbers from here.
 */
export function weekendShares(
  sharers: ReadonlyMap<string, WeekendSharer>,
  worked: WorkedWeekends,
): Map<string, WeekendShare> {
  const nurses: {
    id: string;
    role: string;
    worked: number;
    had: number;
    weight: number;
    fair: number;
  }[] = [];
  const weekendsOfRole = new Map<string, number>();
  for (const [id, s] of sharers) {
    if (!s.shares) continue;
    const mine = worked.get(id) ?? NONE;
    let had = s.free.size;
    for (const w of mine) if (!s.free.has(w)) had++;
    if (had === 0) continue;
    nurses.push({
      id,
      role: s.role,
      worked: mine.size,
      had,
      weight: s.fte * had,
      fair: 0,
    });
    weekendsOfRole.set(s.role, (weekendsOfRole.get(s.role) ?? 0) + mine.size);
  }
  for (const [role, total] of weekendsOfRole) {
    let left = total;
    let open = nurses.filter((n) => n.role === role && n.weight > 0);
    // Each turn settles the nurses whose part would be more than they had.
    while (open.length > 0) {
      const weight = open.reduce((sum, n) => sum + n.weight, 0);
      const part = left / weight;
      const full = open.filter((n) => part * n.weight > n.had + EPS);
      if (full.length === 0) {
        for (const n of open) n.fair = (left * n.weight) / weight;
        break;
      }
      for (const n of full) {
        n.fair = n.had;
        left -= n.had;
      }
      open = open.filter((n) => !full.includes(n));
    }
  }
  return new Map(
    nurses.map((n) => [
      n.id,
      {
        worked: n.worked,
        fair: n.fair,
        below: wholeWeekendsBelow(n.fair, n.worked),
      },
    ]),
  );
}

/** The nurses clearly below, with their whole weekends below (1 or more). */
export function clearlyBelow(
  sharers: ReadonlyMap<string, WeekendSharer>,
  worked: WorkedWeekends,
): Map<string, number> {
  const out = new Map<string, number>();
  for (const [id, s] of weekendShares(sharers, worked))
    if (s.below >= 1) out.set(id, s.below);
  return out;
}

/**
 * What the option cards and the schedule page say about weekends per nurse:
 * the fewest and the most among the nurses in the share, every one of them who
 * is clearly below with the facts that explain it, and the regular nurses who
 * are not in the share, with why. Null when the unit has no regular nurse.
 */
export function weekendShareFigures(
  rows: readonly { staffId: string; date: string }[],
  context: SchedulerContext,
): WeekendShareFigures | null {
  const sharers = weekendSharers(context);
  if (sharers.size === 0) return null;
  const worked = weekendsWorkedByStaff(rows, context);
  const shares = weekendShares(sharers, worked);
  const counts = [...shares.values()].map((s) => s.worked);
  const low = [...shares]
    .filter(([, s]) => s.below >= 1)
    // The sort is stable: ties keep the roster's order.
    .sort(([, a], [, b]) => b.below - a.below)
    .map(([staffId, s]) => {
      const { onLeave, startedOn } = sharers.get(staffId)!;
      const mine = worked.get(staffId) ?? NONE;
      const daysOff =
        context.staffMap.get(staffId)?.preferences?.preferredDaysOff ?? [];
      return {
        staffId,
        worked: s.worked,
        fairNumber: Math.round(s.fair * 10) / 10,
        leaveWeekends: [...onLeave].filter((w) => !mine.has(w)).length,
        ...(startedOn ? { startedOn } : {}),
        weekendDaysOff: (["Saturday", "Sunday"] as const).filter((d) =>
          daysOff.includes(d),
        ),
      };
    });
  const outside: OutsideWeekendShare[] = [];
  for (const [staffId, s] of sharers) {
    if (shares.has(staffId)) continue;
    if (context.staffMap.get(staffId)?.weekendExempt)
      outside.push({ staffId, why: "exempt" });
    else if (!s.shares) outside.push({ staffId, why: "avoids weekends" });
    else
      outside.push({
        staffId,
        why: s.onLeave.size > 0 ? "on leave" : "not started",
        ...(s.startedOn ? { startedOn: s.startedOn } : {}),
      });
  }
  return {
    weekends: weekendLimitFacts(context).weekends,
    fewest: counts.length > 0 ? Math.min(...counts) : null,
    most: counts.length > 0 ? Math.max(...counts) : null,
    low,
    ...(outside.length > 0 ? { outside } : {}),
  };
}
