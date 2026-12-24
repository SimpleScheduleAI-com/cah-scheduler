/**
 * A nurse's fair number of holidays over twelve months (1.36.0): the one
 * definition, for the holiday exchange that ends every build, the Holiday Fairness flag, the option cards, the schedule
 * page, the export and Analytics. Pure, no database.
 *
 * Who shares: the active regular nurses (full-time, part-time, float) of the
 * schedule's unit, by role, less the weekend-exempt (the Holiday Fairness rule
 * has always left them out). A nurse who asked to avoid weekends is in: a
 * holiday is not a weekend. Per-diem and agency nurses are not: they offer the
 * days they want.
 *
 * A holiday is a day of the active holiday list, by its date; Christmas Eve and
 * Christmas Day are one (holiday-groups.ts). The twelve months end on the
 * schedule's last day. Worked: she has a shift on one of its days, in any unit.
 * Had: she worked it, or a schedule she could be on covered one of its days
 * after her hire date and outside her approved leave.
 *
 * Fair number: every holiday is shared equally among the nurses of the role who
 * had it, whatever their hours, so her fair number is, over the holidays she
 * had, the part of those nurses who worked it. A holiday on her leave or before
 * her hire date adds nothing: nobody makes up for leave, and a new nurse starts
 * level. The fair numbers of a role add up to the holidays it worked.
 */
import {
  holidaysOf,
  type Holiday,
  type HolidayDay,
} from "@/lib/holidays/holiday-groups";
import type { StaffInfo } from "@/lib/engine/rules/types";
import type { FairnessHistory } from "@/lib/history/fairness-history";
import type { HolidayShareFigures } from "@/lib/scenarios/fairness-order";
import { canBeCharge } from "@/lib/staffing/qualifications";
import { isHomeStaff, isRegularStaff } from "./contract";
import { passesHardRules } from "./eligibility";
import type { AssignmentDraft, SchedulerContext } from "./types";
import { buildStateFrom } from "./understaffed";

const EPS = 1e-6;
const NONE: ReadonlySet<string> = new Set();
/** Closer to her fair number than this, a nurse has neither few nor many. */
const AT_HER_NUMBER = 0.25;

/** What the count needs of a schedule: a scheduler context or a rule context has it. */
export interface HolidayContext {
  staffMap: ReadonlyMap<string, StaffInfo>;
  staffLeaves: readonly {
    staffId: string;
    startDate: string;
    endDate: string;
    status: string;
  }[];
  scheduleUnit: string;
  /** The active holidays inside the schedule. */
  publicHolidays: readonly HolidayDay[];
  fairnessHistory?: FairnessHistory;
}

/** One nurse in the share. Holidays are keys (holiday-groups.ts). */
interface HolidaySharer {
  role: string;
  /** Holidays of the schedule she could work, none of its days counted yet. */
  freeHere: ReadonlySet<string>;
  worked: ReadonlySet<string>;
  had: ReadonlySet<string>;
  onLeave: ReadonlySet<string>;
  beforeHire: ReadonlySet<string>;
}

/** The holidays of a schedule and the nurses who share them. */
export interface HolidayFacts {
  /** The schedule's holidays. */
  here: Holiday[];
  /** Key of the holiday on each date of the schedule. */
  keyOf: ReadonlyMap<string, string>;
  /** Name of every holiday counted, by key. */
  nameOf: ReadonlyMap<string, string>;
  sharers: ReadonlyMap<string, HolidaySharer>;
  /** Who worked each of the schedule's holidays the last time it came round. */
  lastTime: ReadonlyMap<string, ReadonlySet<string>>;
}

const factsCache = new WeakMap<object, HolidayFacts>();

/** Remembered per context. */
export function holidayFacts(context: HolidayContext): HolidayFacts {
  const hit = factsCache.get(context);
  if (hit) return hit;
  const here = holidaysOf(context.publicHolidays);
  const record = context.fairnessHistory?.holidays;
  const sharers = new Map<string, HolidaySharer>();
  for (const s of context.staffMap.values()) {
    if (!isRegularStaff(s) || s.weekendExempt || !isHomeStaff(s, context))
      continue;
    const leaves = context.staffLeaves.filter(
      (l) => l.staffId === s.id && l.status === "approved",
    );
    const free = new Set<string>();
    const onLeave = new Set(record?.onLeave.get(s.id) ?? []);
    const beforeHire = new Set(record?.beforeHire.get(s.id) ?? []);
    for (const h of here) {
      const hired = h.days.filter((d) => !s.hireDate || d >= s.hireDate);
      if (hired.length === 0) beforeHire.add(h.key);
      else if (
        hired.every((d) =>
          leaves.some((l) => l.startDate <= d && d <= l.endDate),
        )
      )
        onLeave.add(h.key);
      else free.add(h.key);
    }
    sharers.set(s.id, {
      role: s.role,
      freeHere: free,
      worked: record?.worked.get(s.id) ?? NONE,
      had: record?.had.get(s.id) ?? NONE,
      onLeave,
      beforeHire,
    });
  }
  const facts: HolidayFacts = {
    here,
    keyOf: new Map(here.flatMap((h) => h.days.map((d) => [d, h.key]))),
    nameOf: new Map(
      [...(record?.earlier ?? []), ...here].map((h) => [h.key, h.name]),
    ),
    sharers,
    lastTime: record?.lastTime ?? new Map(),
  };
  factsCache.set(context, facts);
  return facts;
}

/** True when a holiday of an earlier schedule counts, so that there is something to say over twelve months. */
export function countsTwelveMonths(context: HolidayContext): boolean {
  const record = context.fairnessHistory?.holidays;
  return [...holidayFacts(context).sharers.keys()].some((id) =>
    [record?.had, record?.onLeave, record?.beforeHire].some(
      (of) => (of?.get(id)?.size ?? 0) > 0,
    ),
  );
}

/** The schedule's holidays (keys) with one of `rows` on them. */
export function holidaysWorkedIn(
  rows: Iterable<{ date: string }>,
  facts: HolidayFacts,
): Set<string> {
  const out = new Set<string>();
  for (const r of rows) {
    const key = facts.keyOf.get(r.date);
    if (key) out.add(key);
  }
  return out;
}

/** The schedule's holidays each person works: `rows` and her shifts in other units' schedules. */
export function holidaysWorkedByStaff(
  rows: readonly { staffId: string; date: string }[],
  context: HolidayContext & {
    priorAssignments?: readonly { staffId: string; date: string }[];
  },
): Map<string, Set<string>> {
  const { keyOf } = holidayFacts(context);
  const out = new Map<string, Set<string>>();
  for (const r of [...rows, ...(context.priorAssignments ?? [])]) {
    const key = keyOf.get(r.date);
    if (!key) continue;
    const mine = out.get(r.staffId) ?? new Set<string>();
    mine.add(key);
    out.set(r.staffId, mine);
  }
  return out;
}

/** A holiday and days of it, for a text. */
export interface NamedHoliday {
  name: string;
  /** In order. */
  days: string[];
}

/**
 * The holidays behind a nurse's count (1.37.0), in order: the ones she worked
 * with the days she worked, and with none, the ones she could have worked with
 * all their days.
 */
export function holidaysBehind(
  staffId: string,
  count: HolidayCount,
  rows: readonly { staffId: string; date: string }[],
  context: HolidayContext & {
    priorAssignments?: readonly { staffId: string; date: string }[];
  },
): NamedHoliday[] {
  const record = context.fairnessHistory?.holidays;
  const mine = new Set(record?.workedOn.get(staffId) ?? []);
  for (const r of [...rows, ...(context.priorAssignments ?? [])])
    if (r.staffId === staffId) mine.add(r.date);
  const out = new Map<string, NamedHoliday>();
  for (const h of [...(record?.earlier ?? []), ...holidayFacts(context).here]) {
    const days =
      count.worked > 0
        ? h.days.filter((d) => mine.has(d))
        : count.had.has(h.key)
          ? h.days
          : [];
    if (days.length === 0) continue;
    const known = out.get(h.key);
    // Christmas Eve can be in one schedule and Christmas Day in the next.
    if (known) known.days.push(...days);
    else out.set(h.key, { name: h.name, days: [...days] });
  }
  return [...out.values()];
}

/** One nurse's holidays over the twelve months. */
export interface HolidayCount {
  role: string;
  /** Holidays she works in this schedule. */
  here: number;
  worked: number;
  /** The ones she worked or could have. */
  had: ReadonlySet<string>;
  fair: number;
  /** `worked` less `fair`. */
  ahead: number;
}

/** Every nurse in the share, in roster order. `workedHere`: her holidays (keys) in the schedule. */
export function holidayCounts(
  facts: HolidayFacts,
  workedHere: ReadonlyMap<string, ReadonlySet<string>>,
): Map<string, HolidayCount> {
  const people = [...facts.sharers].map(([id, s]) => {
    const here = workedHere.get(id) ?? NONE;
    const worked = new Set([...s.worked, ...here]);
    return {
      id,
      role: s.role,
      here: here.size,
      worked,
      had: new Set([...s.had, ...worked, ...s.freeHere]),
    };
  });
  const tally = new Map<string, { worked: number; had: number }>();
  for (const p of people)
    for (const key of p.had) {
      const at = `${p.role} ${key}`;
      const t = tally.get(at) ?? { worked: 0, had: 0 };
      t.had++;
      if (p.worked.has(key)) t.worked++;
      tally.set(at, t);
    }
  return new Map(
    people.map((p) => {
      let fair = 0;
      for (const key of p.had) {
        const t = tally.get(`${p.role} ${key}`)!;
        fair += t.worked / t.had;
      }
      return [
        p.id,
        {
          role: p.role,
          here: p.here,
          worked: p.worked.size,
          had: p.had,
          fair,
          ahead: p.worked.size - fair,
        },
      ];
    }),
  );
}

/**
 * How unevenly the holidays are shared: the squares of every nurse's distance
 * from her fair number, added up. An exchange between two nurses lowers it
 * exactly when the giver is more than one holiday further ahead than the taker.
 * Then how many nurses work a holiday they also worked the last time.
 */
export interface HolidayObjective {
  uneven: number;
  sameAgain: number;
}

export function holidayObjective(
  facts: HolidayFacts,
  workedHere: ReadonlyMap<string, ReadonlySet<string>>,
): HolidayObjective {
  let uneven = 0;
  for (const c of holidayCounts(facts, workedHere).values())
    uneven += c.ahead * c.ahead;
  let sameAgain = 0;
  for (const id of facts.sharers.keys())
    for (const key of workedHere.get(id) ?? NONE)
      if (facts.lastTime.get(key)?.has(id)) sameAgain++;
  return { uneven, sameAgain };
}

export function compareHolidayObjective(
  a: HolidayObjective,
  b: HolidayObjective,
): number {
  const d = a.uneven - b.uneven;
  return Math.abs(d) > EPS ? d : a.sameAgain - b.sameAgain;
}

/** True when an earlier holiday of the twelve months, or the last time of one of these, is on record: only then are holidays exchanged. */
export function holidaysOnRecord(facts: HolidayFacts): boolean {
  return (
    facts.here.length > 0 &&
    ([...facts.sharers.values()].some((s) => s.worked.size > 0) ||
      [...facts.lastTime.values()].some((ids) => ids.size > 0))
  );
}

/** True when `giver` handing holiday `key` to `taker` makes the share more even, or as even with nobody working it again. */
export function shouldHandOver(
  facts: HolidayFacts,
  counts: ReadonlyMap<string, HolidayCount>,
  giver: string,
  taker: string,
  key: string,
): boolean {
  const g = counts.get(giver);
  const t = counts.get(taker);
  if (!g || !t || g.role !== t.role) return false;
  const gap = g.ahead - t.ahead;
  if (gap > 1 + EPS) return true;
  const last = facts.lastTime.get(key);
  return gap > 1 - EPS && !!last?.has(giver) && !last.has(taker);
}

/**
 * Of the holidays `staffId` works in charge, the ones where nobody else who can
 * be charge could take that shift as the schedule stands (hard rules), by name.
 */
function onlyChargeOn(
  staffId: string,
  rows: readonly AssignmentDraft[],
  context: SchedulerContext,
  facts: HolidayFacts,
): string[] {
  const mine = rows.filter(
    (r) => r.staffId === staffId && r.isChargeNurse && facts.keyOf.has(r.date),
  );
  if (mine.length === 0) return [];
  const state = buildStateFrom([...rows], context);
  const names = mine
    .filter((r) => {
      const shift = context.shiftMap.get(r.shiftId);
      if (!shift) return false;
      const on = new Set(
        state.getShiftAssignments(r.shiftId).map((a) => a.staffId),
      );
      return !context.staffList.some(
        (s) =>
          s.id !== staffId &&
          s.isActive &&
          canBeCharge(s) &&
          (on.has(s.id) || passesHardRules(s, shift, state, context)),
      );
    })
    .map((r) => facts.nameOf.get(facts.keyOf.get(r.date)!)!);
  return [...new Set(names)];
}

/**
 * What the option cards and the schedule page say about holidays: the fewest
 * and the most per nurse over the twelve months, and, when the schedule has a
 * holiday, the nurses between whom the share is still more than one holiday
 * apart (not one who is at her own fair number but for a fraction), with the facts that explain it. Null without an earlier schedule that
 * held a holiday, as the six-month line is.
 */
export function holidayShareFigures(
  rows: readonly AssignmentDraft[],
  context: SchedulerContext,
): HolidayShareFigures | null {
  const facts = holidayFacts(context);
  if (!countsTwelveMonths(context)) return null;
  const counts = holidayCounts(facts, holidaysWorkedByStaff(rows, context));
  const worked = [...counts.values()].map((c) => c.worked);
  const names = (keys: ReadonlySet<string>) =>
    [...keys].sort().flatMap((k) => facts.nameOf.get(k) ?? []);
  const fairNumber = (c: HolidayCount) => Math.round(c.fair * 10) / 10;
  const of = (role: string) =>
    [...counts.values()].filter((c) => c.role === role).map((c) => c.ahead);
  const apart = (a: number, b: number) => a - b > 1 + EPS;
  const listed = facts.here.length > 0 ? [...counts] : [];
  const high = listed
    .filter(
      ([, c]) =>
        c.ahead >= AT_HER_NUMBER && apart(c.ahead, Math.min(...of(c.role))),
    )
    .sort(([, a], [, b]) => b.ahead - a.ahead)
    .map(([staffId, c]) => {
      const onlyCharge = onlyChargeOn(staffId, rows, context, facts);
      return {
        staffId,
        worked: c.worked,
        fairNumber: fairNumber(c),
        here: c.here,
        ...(onlyCharge.length > 0 ? { onlyCharge } : {}),
      };
    });
  const low = listed
    .filter(
      ([, c]) =>
        c.ahead <= -AT_HER_NUMBER && apart(Math.max(...of(c.role)), c.ahead),
    )
    .sort(([, a], [, b]) => a.ahead - b.ahead)
    .map(([staffId, c]) => {
      const s = facts.sharers.get(staffId)!;
      const startedOn =
        s.beforeHire.size > 0 ? context.staffMap.get(staffId)?.hireDate : null;
      return {
        staffId,
        worked: c.worked,
        fairNumber: fairNumber(c),
        onLeave: names(s.onLeave),
        ...(startedOn ? { startedOn } : {}),
      };
    });
  return {
    fewest: Math.min(...worked),
    most: Math.max(...worked),
    low,
    high,
  };
}

/** One person's holidays for the export and Analytics. */
export interface HolidayNumbers {
  /** In this schedule's period, all units. */
  here: number;
  /** In the twelve months that end with this schedule. */
  twelveMonths: number;
  /** Her fair number for that time, to one decimal; null outside the share. */
  fairNumber: number | null;
}

/** The holidays of everyone in `rows` and everyone in the share, by the count the cards use. */
export function holidayNumbers(
  rows: readonly { staffId: string; date: string }[],
  context: SchedulerContext,
): Map<string, HolidayNumbers> {
  const facts = holidayFacts(context);
  const workedHere = holidaysWorkedByStaff(rows, context);
  const counts = holidayCounts(facts, workedHere);
  const earlier = context.fairnessHistory?.holidays?.worked;
  return new Map(
    [...new Set([...counts.keys(), ...rows.map((r) => r.staffId)])].map(
      (id) => {
        const here = workedHere.get(id) ?? NONE;
        const count = counts.get(id);
        return [
          id,
          {
            here: here.size,
            twelveMonths: new Set([...(earlier?.get(id) ?? []), ...here]).size,
            fairNumber: count ? Math.round(count.fair * 10) / 10 : null,
          },
        ];
      },
    ),
  );
}
