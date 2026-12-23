/**
 * A nurse's fair number of weekends (1.33.0): the one definition, for the
 * closing phase's weekend trade (closing-phase.ts), the option cards and the
 * schedule page. Pure, no database. The weekend limit (weekends-worked.ts) is
 * a ceiling; this is what tells a nurse who gets too few.
 *
 * Who shares: the active regular nurses (full-time, part-time, float) of the
 * schedule's unit (`isHomeStaff`) of one role, less those who are
 * weekend-exempt or asked to avoid weekends. Per-diem and agency nurses are
 * not part of it: they offer the days they want.
 *
 * Fair number = the weekends those nurses work in the period, all together,
 * shared by FTE x the weekends each is free, a weekend being free when neither
 * its Saturday nor its Sunday is on her approved leave. A weekend counts as
 * worked when she works either day of it, here or in another unit's schedule
 * inside the period.
 *
 * Clearly below: a whole weekend or more under her fair number. A nurse half a
 * weekend under is not: weekends cannot be split finer.
 *
 * It is counted inside one schedule. What a nurse worked in the schedule
 * before does not change it (docs/DECISIONS.md, 2026-12-23).
 */
import { addDays } from "@/lib/date/week";
import type { WeekendShareFigures } from "@/lib/scenarios/fairness-order";
import { isHomeStaff, isRegularStaff } from "./contract";
import type { SchedulerContext } from "./types";
import {
  weekendLimitFacts,
  weekendOf,
  weekendsOfPeriod,
} from "./weekends-worked";

/** Guards the floor against float noise such as 0.9999999999. */
const EPS = 1e-9;

/** A regular home nurse, as the fair number sees her. */
export interface WeekendSharer {
  role: string;
  /** Weekends of the period with neither day on her approved leave. */
  freeWeekends: number;
  /** FTE x free weekends: her part of the role's weekends. */
  weight: number;
  /** False for a weekend-exempt nurse and one who asked to avoid weekends. */
  shares: boolean;
}

const sharersCache = new WeakMap<object, Map<string, WeekendSharer>>();

/** Every active regular nurse of the unit, by id, in roster order. Remembered per context. */
export function weekendSharers(
  context: SchedulerContext,
): Map<string, WeekendSharer> {
  const hit = sharersCache.get(context);
  if (hit) return hit;
  const { period } = weekendLimitFacts(context);
  const weekends = period ? weekendsOfPeriod(period) : [];
  const out = new Map<string, WeekendSharer>();
  for (const s of context.staffList) {
    if (!isRegularStaff(s) || !isHomeStaff(s, context)) continue;
    const leaves = context.staffLeaves.filter(
      (l) => l.staffId === s.id && l.status === "approved",
    );
    const away = (d: string) =>
      leaves.some((l) => l.startDate <= d && d <= l.endDate);
    const freeWeekends = weekends.filter(
      (saturday) => !away(saturday) && !away(addDays(saturday, 1)),
    ).length;
    out.set(s.id, {
      role: s.role,
      freeWeekends,
      weight: s.fte * freeWeekends,
      shares: !s.weekendExempt && !s.preferences?.avoidWeekends,
    });
  }
  sharersCache.set(context, out);
  return out;
}

/** Distinct weekends with a row of hers inside the period, every schedule. */
export function weekendsWorkedIn(
  rows: Iterable<{ date: string }>,
  period: { start: string; end: string } | null,
): number {
  const out = new Set<string>();
  for (const r of rows) {
    if (period && (r.date < period.start || r.date > period.end)) continue;
    const w = weekendOf(r.date);
    if (w) out.add(w.saturday);
  }
  return out.size;
}

/**
 * The fair number of every nurse in `sharers`. One who does not share
 * (`shares` false) adds nothing to the sums; her number is what her FTE and
 * free weekends would earn her at her role's rate, so a card can say she has
 * few weekends and why.
 */
export function fairNumbers(
  sharers: ReadonlyMap<string, WeekendSharer>,
  worked: (staffId: string) => number,
): Map<string, number> {
  const byRole = new Map<string, { weight: number; weekends: number }>();
  for (const [id, s] of sharers) {
    if (!s.shares) continue;
    const t = byRole.get(s.role) ?? { weight: 0, weekends: 0 };
    t.weight += s.weight;
    t.weekends += worked(id);
    byRole.set(s.role, t);
  }
  const out = new Map<string, number>();
  for (const [id, s] of sharers) {
    const t = byRole.get(s.role);
    out.set(id, t && t.weight > 0 ? (t.weekends * s.weight) / t.weight : 0);
  }
  return out;
}

/** Whole weekends `worked` is under `fair`; 0 when less than one. */
export function wholeWeekendsBelow(fair: number, worked: number): number {
  return Math.max(0, Math.floor(fair - worked + EPS));
}

/** The nurses who share and are clearly below, with their whole weekends below (1 or more). */
export function clearlyBelow(
  sharers: ReadonlyMap<string, WeekendSharer>,
  worked: (staffId: string) => number,
): Map<string, number> {
  const out = new Map<string, number>();
  for (const [id, fair] of fairNumbers(sharers, worked)) {
    if (!sharers.get(id)!.shares) continue;
    const below = wholeWeekendsBelow(fair, worked(id));
    if (below >= 1) out.set(id, below);
  }
  return out;
}

/**
 * What the option cards and the schedule page say about weekends per nurse:
 * the fewest and the most among regular nurses with a free weekend, and every
 * nurse a whole weekend or more below her fair number with the facts that
 * explain it. Weekend-exempt nurses and those who asked to avoid weekends are
 * listed too when they are that far below, after the others. Null when the
 * unit has no regular nurse with a free weekend.
 */
export function weekendShareFigures(
  rows: readonly { staffId: string; date: string }[],
  context: SchedulerContext,
): WeekendShareFigures | null {
  const { period, weekends } = weekendLimitFacts(context);
  const sharers = new Map(
    [...weekendSharers(context)].filter(([, s]) => s.freeWeekends > 0),
  );
  if (sharers.size === 0) return null;
  const rowsOf = new Map<string, { date: string }[]>();
  for (const r of [...rows, ...(context.priorAssignments ?? [])]) {
    if (!sharers.has(r.staffId)) continue;
    const list = rowsOf.get(r.staffId) ?? [];
    list.push(r);
    rowsOf.set(r.staffId, list);
  }
  const worked = new Map(
    [...sharers.keys()].map((id) => [
      id,
      weekendsWorkedIn(rowsOf.get(id) ?? [], period),
    ]),
  );
  const fair = fairNumbers(sharers, (id) => worked.get(id) ?? 0);
  const low = [...sharers]
    .map(([staffId, s]) => {
      const staff = context.staffMap.get(staffId)!;
      return {
        below: wholeWeekendsBelow(fair.get(staffId)!, worked.get(staffId)!),
        shares: s.shares,
        nurse: {
          staffId,
          worked: worked.get(staffId)!,
          fairNumber: Math.round(fair.get(staffId)! * 10) / 10,
          leaveWeekends: weekends - s.freeWeekends,
          ...(staff.weekendExempt ? { weekendExempt: true as const } : {}),
          ...(staff.preferences?.avoidWeekends
            ? { avoidsWeekends: true as const }
            : {}),
          weekendDaysOff: (["Saturday", "Sunday"] as const).filter((d) =>
            staff.preferences?.preferredDaysOff.includes(d),
          ),
        },
      };
    })
    .filter((x) => x.below >= 1)
    // The sort is stable: ties keep the roster's order.
    .sort((a, b) => Number(b.shares) - Number(a.shares) || b.below - a.below)
    .map((x) => x.nurse);
  return {
    weekends,
    fewest: Math.min(...worked.values()),
    most: Math.max(...worked.values()),
    low,
  };
}
