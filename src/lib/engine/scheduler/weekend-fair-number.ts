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
 * Over six months (1.35.0; founder, 2026-12-23: in proportion to her hours).
 * With earlier schedules on record, "worked", "had" and the fair number cover
 * the look-back window (fairness-history.ts) and this schedule together; a
 * weekend the start cuts in two is one weekend. Approved leave and dates before
 * the hire date are not held against her there either, so nobody makes up for
 * leave, and a new nurse is owed only her share of the weekends since she
 * came. What she should work in THIS schedule is her fair number less what she
 * already worked, never below 0 nor above the weekends she has here; "clearly
 * below", which the trade works on, is measured against that. With no earlier
 * schedule all of it is the count inside this schedule, as before.
 */
import { addDays } from "@/lib/date/week";
import type {
  HighWeekendNurse,
  OutsideWeekendShare,
  SixMonthWeekends,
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
  /** Those with a day before her hire date, and that date when there are any. */
  beforeHire: ReadonlySet<string>;
  startedOn?: string;
  /** False for a weekend-exempt nurse and one who asked to avoid weekends. */
  shares: boolean;
  /** Her weekends in the look-back window; empty sets without an earlier schedule. */
  earlier: {
    worked: ReadonlySet<string>;
    /** Those she could have worked, the worked ones included. */
    had: ReadonlySet<string>;
    onLeave: ReadonlySet<string>;
    beforeHire: ReadonlySet<string>;
  };
}

/** One nurse in the share. */
export interface WeekendShare {
  /** Weekends worked in this schedule. */
  worked: number;
  /** Weekends worked in the look-back window and this schedule together. */
  total: number;
  /** Her fair number for the window and this schedule together. */
  fair: number;
  /** Whole weekends `total` is below `fair`; 0 when less than one. */
  belowFair: number;
  /** Whole weekends below what she should work in this schedule; 0 when less than one. */
  below: number;
}

type WorkedWeekends = ReadonlyMap<string, ReadonlySet<string>>;
const NONE: ReadonlySet<string> = new Set();
const union = (...sets: ReadonlySet<string>[]): Set<string> =>
  new Set(sets.flatMap((s) => [...s]));
const without = (a: ReadonlySet<string>, b: ReadonlySet<string>): number => {
  let n = 0;
  for (const x of a) if (!b.has(x)) n++;
  return n;
};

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
  const history = context.fairnessHistory?.shareOff
    ? undefined
    : context.fairnessHistory;
  const out = new Map<string, WeekendSharer>();
  for (const s of context.staffList) {
    if (!isRegularStaff(s) || !isHomeStaff(s, context)) continue;
    const leaves = context.staffLeaves.filter(
      (l) => l.staffId === s.id && l.status === "approved",
    );
    const free = new Set<string>();
    const onLeave = new Set<string>();
    const beforeHire = new Set<string>();
    for (const { saturday, days } of weekends) {
      if (s.hireDate && days.some((d) => d < s.hireDate!))
        beforeHire.add(saturday);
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
      beforeHire,
      ...(beforeHire.size > 0 ? { startedOn: s.hireDate! } : {}),
      shares: !s.weekendExempt && !s.preferences?.avoidWeekends,
      earlier: {
        worked: history?.earlierWeekends.get(s.id) ?? NONE,
        had: history?.available.get(s.id) ?? NONE,
        onLeave: history?.onLeave?.get(s.id) ?? NONE,
        beforeHire: history?.beforeHire?.get(s.id) ?? NONE,
      },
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

/** One nurse's part in dividing the weekends of a role. */
interface Part {
  id: string;
  role: string;
  had: number;
  weight: number;
  fair: number;
}

/** Shares `total` weekends among `nurses` by weight, nobody above what she had. */
function divide(nurses: Part[], total: number): void {
  let left = total;
  let open = nurses.filter((n) => n.weight > 0);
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

/**
 * What she should work in this schedule: `fair` less the weekends of `earlier`
 * already worked, never below 0 nor above those she has here (`hadHere`, a
 * weekend already worked on its day before the start left out).
 */
const targetHere = (
  fair: number,
  earlier: ReadonlySet<string>,
  hadHere: ReadonlySet<string>,
): number =>
  Math.min(without(hadHere, earlier), Math.max(0, fair - earlier.size));

/**
 * Every nurse in the share, in the order of `sharers`: weekends worked, fair
 * number and whole weekends below. All readers take their numbers from here.
 */
export function weekendShares(
  sharers: ReadonlyMap<string, WeekendSharer>,
  worked: WorkedWeekends,
): Map<string, WeekendShare> {
  const nurses: (Part & {
    mine: ReadonlySet<string>;
    total: number;
    s: WeekendSharer;
  })[] = [];
  const weekendsOfRole = new Map<string, number>();
  for (const [id, s] of sharers) {
    if (!s.shares) continue;
    const mine = worked.get(id) ?? NONE;
    const had = union(s.earlier.had, s.earlier.worked, s.free, mine).size;
    if (had === 0) continue;
    const total = s.earlier.worked.size + without(mine, s.earlier.worked);
    nurses.push({
      id,
      role: s.role,
      had,
      weight: s.fte * had,
      fair: 0,
      mine,
      total,
      s,
    });
    weekendsOfRole.set(s.role, (weekendsOfRole.get(s.role) ?? 0) + total);
  }
  for (const [role, total] of weekendsOfRole)
    divide(
      nurses.filter((n) => n.role === role),
      total,
    );
  return new Map(
    nurses.map(({ id, mine, total, fair, s }) => [
      id,
      {
        worked: mine.size,
        total,
        fair,
        belowFair: wholeWeekendsBelow(fair, total),
        below: wholeWeekendsBelow(
          targetHere(fair, s.earlier.worked, union(s.free, mine)),
          without(mine, s.earlier.worked),
        ),
      },
    ]),
  );
}

const targetsCache = new WeakMap<object, Map<string, number>>();

/**
 * What each nurse in the share should work in this schedule, before anybody is
 * placed (1.35.0): as `weekendShares`, with the weekends the schedule will need
 * guessed from the record (as many per nurse, by FTE and weekends she has, as
 * before). For the placement score. Empty without an earlier schedule, and for
 * a role that worked no weekend in the record.
 */
export function weekendTargets(context: SchedulerContext): Map<string, number> {
  const hit = targetsCache.get(context);
  if (hit) return hit;
  const out = new Map<string, number>();
  if (context.fairnessHistory?.shareOff) return out;
  const nurses = [...weekendSharers(context)].flatMap(([id, s]) => {
    const before = union(s.earlier.had, s.earlier.worked);
    const had = union(before, s.free).size;
    return s.shares && had > 0
      ? [
          {
            id,
            s,
            role: s.role,
            had,
            before: before.size,
            weight: s.fte * had,
            fair: 0,
          },
        ]
      : [];
  });
  for (const role of new Set(nurses.map((n) => n.role))) {
    const group = nurses.filter((n) => n.role === role);
    const worked = group.reduce((sum, n) => sum + n.s.earlier.worked.size, 0);
    const weightBefore = group.reduce((sum, n) => sum + n.s.fte * n.before, 0);
    if (worked === 0 || weightBefore === 0) continue;
    const weight = group.reduce((sum, n) => sum + n.weight, 0);
    divide(group, (worked * weight) / weightBefore);
    for (const n of group)
      out.set(n.id, targetHere(n.fair, n.s.earlier.worked, n.s.free));
  }
  targetsCache.set(context, out);
  return out;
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
 * The nurses a whole weekend or more above their fair number, with their whole
 * weekends above (1.35.0). Only once an earlier schedule is on record: inside
 * one schedule that is a matter of rounding, over six months it adds up.
 */
export function clearlyAbove(
  sharers: ReadonlyMap<string, WeekendSharer>,
  worked: WorkedWeekends,
): Map<string, number> {
  const out = new Map<string, number>();
  if (![...sharers.values()].some((s) => s.earlier.worked.size > 0)) return out;
  for (const [id, s] of weekendShares(sharers, worked)) {
    const above = wholeWeekendsBelow(s.total, s.fair);
    if (above >= 1) out.set(id, above);
  }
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
  // With an earlier schedule on record the shares cover six months.
  const overMonths = countsSixMonths(context);
  const { limit } = weekendLimitFacts(context);
  const low = [...shares]
    .filter(([, s]) => s.belowFair >= 1)
    // The sort is stable: ties keep the roster's order.
    .sort(([, a], [, b]) => b.belowFair - a.belowFair)
    .map(([staffId, s]) => {
      const {
        onLeave: awayHere,
        earlier,
        free,
        ...sharer
      } = sharers.get(staffId)!;
      const startedOn =
        sharer.startedOn ??
        (earlier.beforeHire.size > 0
          ? (context.staffMap.get(staffId)?.hireDate ?? undefined)
          : undefined);
      const mine = union(worked.get(staffId) ?? NONE, earlier.had);
      const onLeave = union(awayHere, earlier.onLeave);
      const daysOff =
        context.staffMap.get(staffId)?.preferences?.preferredDaysOff ?? [];
      return {
        staffId,
        worked: s.total,
        fairNumber: Math.round(s.fair * 10) / 10,
        leaveWeekends: [...onLeave].filter((w) => !mine.has(w)).length,
        ...(overMonths
          ? {
              ofWeekends: union(
                free,
                mine,
                onLeave,
                earlier.beforeHire,
                sharer.beforeHire,
              ).size,
            }
          : {}),
        ...(s.below < 1 ? { allSheCould: true as const } : {}),
        ...(overMonths && s.worked >= limit ? { atLimit: s.worked } : {}),
        ...(startedOn ? { startedOn } : {}),
        weekendDaysOff: (["Saturday", "Sunday"] as const).filter((d) =>
          daysOff.includes(d),
        ),
      };
    });
  const high = [...clearlyAbove(sharers, worked)]
    .sort(([, a], [, b]) => b - a)
    .map(([staffId]): HighWeekendNurse => {
      const s = shares.get(staffId)!;
      const { role } = sharers.get(staffId)!;
      const under = [...shares].filter(
        ([id, o]) => sharers.get(id)!.role === role && o.total < o.fair - EPS,
      );
      const everyWeekend = under.filter(
        ([id, o]) =>
          o.worked < limit &&
          without(sharers.get(id)!.free, worked.get(id) ?? NONE) === 0,
      );
      const full =
        under.length > 0 &&
        under.every((u) => u[1].worked >= limit || everyWeekend.includes(u));
      return {
        staffId,
        worked: s.total,
        fairNumber: Math.round(s.fair * 10) / 10,
        here: s.worked,
        ...(full
          ? {
              othersFull: {
                role,
                fullTime: under.every(
                  ([id]) =>
                    context.staffMap.get(id)?.employmentType === "full_time",
                ),
                limit,
                some: everyWeekend.length > 0,
              },
            }
          : {}),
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
    ...(high.length > 0 ? { high } : {}),
    ...(outside.length > 0 ? { outside } : {}),
    ...(overMonths && shares.size > 0
      ? { sixMonths: sixMonthFigures([...shares.values()]) }
      : {}),
  };
}

/** The spread over the window and this schedule, for the cards and the fairness order. */
function sixMonthFigures(shares: WeekendShare[]): SixMonthWeekends {
  const totals = shares.map((s) => s.total);
  const ahead = shares.map((s) => s.total - s.fair);
  return {
    fewest: Math.min(...totals),
    most: Math.max(...totals),
    widestGap: wholeWeekendsBelow(Math.max(...ahead), Math.min(...ahead)),
  };
}

/** One person's weekends for the export and Analytics (1.35.0). */
export interface WeekendCount {
  /** In this schedule's period, all units. */
  here: number;
  /** In the look-back window and this schedule together. */
  sixMonths: number;
  /** Her fair number for that time, to one decimal; null outside the share. */
  fairNumber: number | null;
}

/** True when an earlier schedule counts, so that there is something to say over six months. */
export const countsSixMonths = (context: SchedulerContext): boolean =>
  [...weekendSharers(context).values()].some(
    ({ earlier: e }) => e.had.size + e.onLeave.size + e.beforeHire.size > 0,
  );

/** The weekends of everyone in `rows` and everyone in the share, by the counts the cards use. */
export function weekendCounts(
  rows: readonly { staffId: string; date: string }[],
  context: SchedulerContext,
): Map<string, WeekendCount> {
  const worked = weekendsWorkedByStaff(rows, context);
  const shares = weekendShares(weekendSharers(context), worked);
  const ids = new Set([...shares.keys(), ...rows.map((r) => r.staffId)]);
  return new Map(
    [...ids].map((id) => {
      const here = worked.get(id) ?? NONE;
      const share = shares.get(id);
      const earlier = context.fairnessHistory?.earlierWeekends.get(id) ?? NONE;
      return [
        id,
        {
          here: here.size,
          sixMonths: union(earlier, here).size,
          fairNumber: share ? Math.round(share.fair * 10) / 10 : null,
        },
      ];
    }),
  );
}
