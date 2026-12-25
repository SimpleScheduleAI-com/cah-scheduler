/**
 * The one fairness order: which of two schedules is fairer. Figures per
 * schedule, read from its rows, and one comparison that walks them in order.
 * Pure, no database: the generation run, the API and the card wording all call
 * it, so "fairer" means the same thing everywhere.
 *
 * The order (first difference decides; lower is fairer on every step):
 *  1. overtime shifts worked by staff (everyone but agency),
 *  2. the most overtime shifts on one staff nurse,
 *  3. the most unmet preferences on one nurse,
 *  4. unmet preferences in all,
 *  5. the longest run of weekends in a row over the unit's maximum (how far
 *     over: a run within the maximum counts 0),
 *  6. how many nurses have a run over the maximum,
 *  7. the most weekends over the unit's weekend limit on one nurse,
 *  8. weekends over the limit in all,
 *  9. the widest gap in weekends over six months (1.35.0): whole weekends
 *     between the nurse furthest above her fair number and the one furthest
 *     below hers, only when both options were measured with an earlier schedule,
 * 10. single-day weekends (a nurse working only the Saturday or only the
 *     Sunday, other than her own preferred day off),
 * 11. preferred Saturday or Sunday days off not met (regular nurses).
 * Steps 5-11 are the weekends criterion; it stays after overtime and
 * preferences (founder's order, staff overtime, preferences, weekends).
 *
 * Weekend days off (founder, 2026-12-19, "Yes, give way"): a regular nurse's
 * preferred day off that falls on a Saturday or Sunday gives way when
 * honouring it would cost another nurse a weekend (over the limit, over the
 * maximum in a row, or a single-day weekend). So those misses are counted at
 * step 11, after the weekend measures, and not in steps 3-4: counted there,
 * the pick would favour the build in which someone else carries the weekend.
 * Every other wish (other days off, shift type, avoid weekends, and every wish
 * of a per-diem or agency nurse) stays in steps 3-4.
 *
 * Populations: steps 1-2 count overtime rows of anyone whose employment type is
 * not "agency" (per-diem included; a row whose nurse is unknown counts as
 * staff). Steps 3-4 count `preferenceChecks` misses over every row and every
 * employment type less the weekend day-off misses of regular nurses
 * (`splitMisses`). Steps 5-6 count runs of regular (`isRegularStaff`) nurses,
 * exempt or not, measured by `weekend-run-facts.ts` (the measure of the
 * closing phase's weekend goal): weekends worked outside the schedule
 * lengthen a run that holds one of its own. Steps 7, 8 and 10 count regular,
 * non-exempt nurses, measured by `weekends-worked.ts` (the measure of the
 * flag and the closing phase): a weekend is Saturday + Sunday, worked when
 * either day is, other units' shifts inside the period counted. Figures stored
 * before 1.24.0 have no run figures and read as nobody over on steps 5-6;
 * figures stored before 1.26.0 have no weekend-limit figures and read as 0 on
 * steps 7, 8, 10 and 11 (their steps 3-4 still hold every miss).
 */
import type { ScheduleRead } from "@/lib/history/fairness-history";
import { isWeekend } from "@/lib/date/week";
import { isRegularStaff } from "@/lib/engine/scheduler/contract";
import {
  longestRunByStaff,
  runsByStaff,
  type RunRow,
} from "@/lib/engine/scheduler/weekend-run-facts";
import {
  overLimit,
  singleDayWeekends,
  weekendsByStaff,
} from "@/lib/engine/scheduler/weekends-worked";
import { splitMisses, type Preferences } from "./preference-misses";

export interface WorstOff {
  /** The highest count on one nurse; 0 when nobody has any. */
  count: number;
  /** Everyone tied at that count, sorted; empty when count is 0. */
  staffIds: string[];
}

/** Weekends in a row, for regular staff. */
export interface WeekendRunFigures {
  /** The unit's maximum the runs were measured against. */
  max: number;
  /** The longest run, and everyone who has it (zero and nobody when no one works a weekend). */
  longest: WorstOff;
  /** Everyone with a run over the maximum, sorted. */
  over: string[];
  /**
   * True when the longest run of someone over the maximum holds a weekend
   * before the schedule (1.34.0). For the card's words; absent otherwise, and
   * on options stored before, whose runs stopped 7 days before the schedule.
   */
  countsEarlier?: true;
}

/** Which earlier schedules the weekend counts read (1.34.0), as the screens name them. */
export interface HistoryRead {
  /** The start of the schedule: only days before it are read. */
  before: string;
  /** The first day read. */
  from: string;
  schedules: ScheduleRead[];
  /**
   * The later schedules that existed when the option was made and whose
   * weekends the generator counted (`LaterWeekends.schedules`, 1.41.1). Absent
   * when there were none, and on options stored before.
   */
  later?: ScheduleRead[];
}

/** Weekends worked against the unit's weekend limit, for regular, non-exempt nurses (1.26.0). */
export interface WeekendLimitFigures {
  /** The limit for this schedule's length (the unit's number, scaled). */
  limit: number;
  /** Weekends with a day in the schedule. */
  weekends: number;
  /** The most weekends one nurse works, and everyone who works that many. */
  most: WorstOff;
  /** Everyone over the limit, sorted. */
  over: string[];
  /** The most weekends over the limit on one nurse (step 7). */
  mostOver: number;
  /** Weekends over the limit in all (step 8). */
  totalOver: number;
  /**
   * Single-day weekends in all (step 10), less those that follow a nurse's own
   * preferred day off (`singleDaysOwnWish`).
   */
  singleDays: number;
  /**
   * Single-day weekends where the other day is one of the nurse's own preferred
   * days off (1.33.2; absent on options stored before). For the card, so its
   * count matches the calendar; not a step of the order.
   */
  singleDaysOwnWish?: number;
  /** Preferred Saturday/Sunday days off not met, and the nurses who worked one (step 11). */
  weekendDaysOff: { misses: number; staffIds: string[] };
  /**
   * Fairness builds only: weekend shifts a nurse over the limit gave to
   * per-diem, other regular staff or agency (`handOffExtraWeekends`), and how
   * many of them were trades for a weekday shift of the taker's in the same
   * week. Absent when none moved. Not a step of the order.
   */
  handedOff?: {
    perDiem: number;
    staff: number;
    agency: number;
    traded: number;
  };
  /**
   * Fairness builds only: weekend shifts that stay with agency because every
   * regular nurse free to take one would go over the weekend limit (`limit`)
   * or only over the most weekends in a row (`run`)
   * (`weekendsKeptWithAgency`, agency.ts). Absent when there are none. Not a
   * step of the order.
   */
  keptWithAgency?: { limit: number; run: number };
}

export interface FairnessFigures {
  staffOvertime: number;
  mostOvertime: WorstOff;
  mostUnmetPreferences: WorstOff;
  unmetPreferences: number;
  /** Absent on figures stored before 1.24.0. */
  weekendRuns?: WeekendRunFigures;
  /** Absent on figures stored before 1.26.0. */
  weekendLimit?: WeekendLimitFigures;
  /**
   * The earlier schedules this option's weekends in a row were counted with
   * (1.34.0). Both options of a schedule carry the same. Absent on figures
   * stored before. Not a step of the order.
   */
  history?: HistoryRead;
  /** Weekend shifts (not part of the order since 1.26.0; kept for the card and for stored figures). */
  mostWeekendShifts: WorstOff;
  regularWeekendShifts: number;
  /**
   * Every build (1.27.1): what the final fill's last resort did when a charge
   * nurse or supervisor joined a shift that already had everyone it needed
   * (`FinalFillReport`, repair.ts): nurses who gave up their place, and
   * shifts that keep one extra nurse because nobody on them could. Absent
   * when both are 0, and on figures stored before. Not a step of the order.
   */
  finalFill?: { gaveUpPlace: number; keptExtra: number };
  /**
   * Every build (1.33.0): weekends per regular nurse and who is a whole
   * weekend or more below her fair number (`weekendShareFigures`,
   * weekend-fair-number.ts). Absent on figures stored before, and when the
   * unit has no regular nurse. Only its six-month gap is a step of the order.
   */
  weekendShare?: WeekendShareFigures;
  /**
   * Every build (1.36.0): holidays per regular nurse over the last twelve
   * months and who is still far from her fair number (`holidayShareFigures`,
   * holiday-share.ts). Absent on figures stored before and when there was no
   * holiday. Not a step of the order.
   */
  holidayShare?: HolidayShareFigures;
  /**
   * The Cost option only (1.28.0): the regular nurses it gives fewer hours
   * than Fairness Optimized does while they are below their contract hours
   * in it (`cutBelowContract`), sorted by id. Present only on a Cost option
   * offered with such cuts (`decideCost`); absent on every other row and on
   * options stored before. Applying an option that has them needs a reason.
   * Not a step of the order.
   */
  contractCuts?: ContractCut[];
  /**
   * The Fairness Optimized schedule only (1.41.0): the regular nurses still past
   * contract hours after a per-diem nurse took what one could
   * (`settlePastContract`), sorted by id. Absent when nobody is, and on options
   * stored before. Not a step of the order.
   */
  pastContract?: PastContractHours[];
  /**
   * The Cost option only (1.41.0): the regular nurses it gives more hours past
   * contract than Fairness Optimized does (`extraContractHours`). Absent when
   * there are none, and on options stored before. Not a step of the order.
   */
  extraHours?: ExtraContractHours;
  /**
   * The Cost row only (1.32.9): whether the run compared its schedules in
   * dollars or, because a pay rate was missing, on shift counts
   * (`poolHasDollars`). For the card's words; absent on every other row and
   * on options stored before. Not a step of the order.
   */
  pickedOn?: PickBasis;
}

export type PickBasis = "price" | "counts";

/** Weekends per regular nurse of the unit, for the cards and the schedule page (1.33.0). */
export interface WeekendShareFigures {
  /** Weekends in the schedule; one with a single day in it counts. */
  weekends: number;
  /** The fewest and the most weekends one nurse in the share works; null when nobody is in it. */
  fewest: number | null;
  most: number | null;
  /** Nurses in the share a whole weekend or more below their fair number, furthest below first. */
  low: LowWeekendNurse[];
  /** Regular nurses who are not in the share, with why, in roster order (1.33.2). */
  outside?: OutsideWeekendShare[];
  /**
   * The same nurses over the look-back window and this schedule together
   * (1.35.0); `low` is then over that time too. Absent without an earlier
   * schedule and on options stored before.
   */
  sixMonths?: SixMonthWeekends;
  /**
   * Nurses in the share a whole weekend or more above their fair number over
   * six months, furthest above first (1.35.1). Absent when nobody is, without
   * an earlier schedule, and on options stored before.
   */
  high?: HighWeekendNurse[];
  /** Options stored by 1.33.0 and 1.33.1 only: the finished build with the trades was refused, for a reason not stored. */
  tradeRefused?: true;
}

/** Holidays per regular nurse of the unit over twelve months, for the cards and the schedule page (1.36.0). */
export interface HolidayShareFigures {
  fewest: number;
  most: number;
  /** Nurses behind their fair number by more than one holiday against a colleague of their role, furthest first. */
  low: LowHolidayNurse[];
  /** The other end: those ahead, furthest first. */
  high: HighHolidayNurse[];
}

export interface LowHolidayNurse {
  staffId: string;
  worked: number;
  /** Her fair number, to one decimal. */
  fairNumber: number;
  /** Names of the holidays she was on approved leave for. */
  onLeave: string[];
  /** Her hire date, when a holiday counted falls before it. */
  startedOn?: string;
  /** Generated options only: an exchange would have helped her, but made the finished schedule worse in this way. */
  exchangeWorse?: WeekendShareRefusal;
}

export interface HighHolidayNurse {
  staffId: string;
  worked: number;
  fairNumber: number;
  /** Of them, the holidays worked in this schedule. */
  here: number;
  /** Names of this schedule's holidays where nobody else could be in charge of her shift. */
  onlyCharge?: string[];
  exchangeWorse?: WeekendShareRefusal;
}

/** Everyone the weekend share or the holiday share names, for the routes that look up their names. */
export function staffNamedInShare(
  weekends: WeekendShareFigures | null | undefined,
  holidays?: HolidayShareFigures | null,
): string[] {
  return [
    ...(weekends?.low ?? []),
    ...(weekends?.high ?? []),
    ...(weekends?.outside ?? []),
    ...(holidays?.low ?? []),
    ...(holidays?.high ?? []),
  ].map((n) => n.staffId);
}

/** Weekends per nurse in the share over six months, this schedule included (1.35.0). */
export interface SixMonthWeekends {
  fewest: number;
  most: number;
  /**
   * Whole weekends between the nurse furthest above her fair number and the
   * one furthest below hers: step 9 of the order.
   */
  widestGap: number;
}

/** One nurse far below her fair number of weekends, with what is known of why (1.33.0). */
export interface LowWeekendNurse {
  staffId: string;
  worked: number;
  /** Her fair number, to one decimal. */
  fairNumber: number;
  /** Weekends she could not work because of approved leave. */
  leaveWeekends: number;
  /** Over six months only: all the weekends counted for her, leave and dates before her hire included (1.35.0). */
  ofWeekends?: number;
  /** She works as many weekends in this schedule as she should or can: what is left is from before (1.35.0). */
  allSheCould?: true;
  /** She works the weekend limit in this schedule, this many (1.35.1). */
  atLimit?: number;
  /** Her hire date, when weekends of the schedule fall before it (1.33.2). */
  startedOn?: string;
  /** Her preferred days off that are weekend days. */
  weekendDaysOff: ("Saturday" | "Sunday")[];
  /** Generated options only: a trade would have helped her, but made the finished schedule worse in this way (1.33.2). */
  tradeWorse?: WeekendShareRefusal;
  /** Options stored by 1.33.0 and 1.33.1 only: nurses outside the share were in this list, with why. */
  weekendExempt?: boolean;
  avoidsWeekends?: boolean;
}

/**
 * What kept weekends of this schedule with a nurse (1.37.0): of her `of`
 * weekends in it, those on which nobody else could be charge nurse, nobody else
 * could supervise a Level 2 nurse, or no other nurse of her role could work,
 * with what kept those off (`why`). Each weekend is counted once.
 */
export interface WeekendDuty {
  of: number;
  charge: number;
  supervisor: number;
  others: number;
  why: ("leave" | "working" | "limit" | "rules")[];
  role: string;
}

/** One nurse far above her fair number of weekends over six months, with what is known of why (1.35.1). */
export interface HighWeekendNurse {
  staffId: string;
  worked: number;
  /** Her fair number, to one decimal. */
  fairNumber: number;
  /** Of them, the weekends worked in this schedule. */
  here: number;
  /**
   * Set when every nurse of her role who is below her own number cannot take
   * another weekend of this schedule: each works the weekend limit, or (then
   * `some` is true) every weekend she has.
   */
  othersFull?: {
    role: string;
    fullTime: boolean;
    limit: number;
    some: boolean;
  };
  /** What kept the weekends with her; not stored before 1.37.0. */
  duty?: WeekendDuty;
  /** Generated options only: as for a low nurse. */
  tradeWorse?: WeekendShareRefusal;
}

/** A regular nurse who takes no part in sharing the weekends (1.33.2). */
export interface OutsideWeekendShare {
  staffId: string;
  why: "exempt" | "avoids weekends" | "on leave" | "not started";
  startedOn?: string;
}

/** Why a finished build with weekend trades was not kept (`weekendShareRefusal`, weekend-share-step.ts). */
export type WeekendShareRefusal =
  | "places filled"
  | "charge nurse"
  | "supervisor"
  | "agency shifts"
  | "below contract"
  | "night before leave"
  | "holiday shifts"
  | "no nurse helped"
  | FairnessStep;

/** One nurse a Cost option cuts below contract (1.28.0), in hours. */
export interface ContractCut {
  staffId: string;
  /** Her period target hours (contract hours less leave and other units' hours). */
  targetHours: number;
  /** Her period hours in Fairness Optimized. */
  fairnessHours: number;
  /** Her period hours in the Cost option. */
  costHours: number;
}

/** A regular nurse past contract hours for the period (1.41.0). */
export interface PastContractHours {
  staffId: string;
  /** Contract hours over the period, leave taken off, for all units together. */
  contractHours: number;
  /** Hours in this schedule. */
  hours: number;
  /** Hours in other units' schedules on the same dates. */
  elsewhereHours: number;
}

/** Whom a Cost option gives more hours past contract than Fairness Optimized does (1.41.0). */
export interface ExtraContractHours {
  /** Sorted by id. */
  nurses: {
    staffId: string;
    contractHours: number;
    /** Hours in the Cost option, and in Fairness Optimized. */
    costHours: number;
    fairnessHours: number;
    elsewhereHours: number;
  }[];
  /** True when per-diem nurses of the same roles work at least that many more hours in Fairness Optimized. */
  perDiemInFairness: boolean;
  /**
   * True when, besides, every per-diem nurse of those roles in Fairness
   * Optimized is paid more an hour than each of these nurses (1.41.1): then the
   * card says why the option is cheaper. Absent otherwise, and when a rate is
   * missing.
   */
  perDiemCostsMore?: true;
}

export const FAIRNESS_STEPS = [
  "staffOvertime",
  "mostOvertime",
  "mostUnmetPreferences",
  "unmetPreferences",
  "longestWeekendRunOver",
  "staffOverWeekendRuns",
  "mostWeekendsOverLimit",
  "weekendsOverLimit",
  "widestWeekendGap",
  "singleDayWeekends",
  "weekendDaysOffNotMet",
] as const;

/** The order for figures without the six-month gap: no earlier schedule, or stored before 1.35.0. */
const STEPS_WITHOUT_GAP = FAIRNESS_STEPS.filter(
  (s) => s !== "widestWeekendGap",
);

/**
 * The order of 1.24.0 to 1.25.1 (weekend shifts, not weekends over the
 * limit), for two sets of figures of which one was stored before 1.26.0 and
 * so has no `weekendLimit`: those are compared on the measures they have, so
 * an option stored before still reads with the step it was decided on.
 */
export const LEGACY_FAIRNESS_STEPS = [
  "staffOvertime",
  "mostOvertime",
  "mostUnmetPreferences",
  "unmetPreferences",
  "longestWeekendRunOver",
  "staffOverWeekendRuns",
  "mostWeekendShifts",
  "regularWeekendShifts",
] as const;

export type FairnessStep =
  (typeof FAIRNESS_STEPS)[number] | (typeof LEGACY_FAIRNESS_STEPS)[number];

/**
 * The steps two sets of figures are compared on: the current order, without the
 * six-month gap unless both have it, or the older order when either has no
 * weekend-limit figures.
 */
export function stepsFor(
  a: FairnessFigures,
  b: FairnessFigures,
): readonly FairnessStep[] {
  if (!a.weekendLimit || !b.weekendLimit) return LEGACY_FAIRNESS_STEPS;
  return a.weekendShare?.sixMonths && b.weekendShare?.sixMonths
    ? FAIRNESS_STEPS
    : STEPS_WITHOUT_GAP;
}

export interface FigureRow {
  staffId: string;
  date: string; // YYYY-MM-DD
  shiftType: string;
  isOvertime: boolean;
}

export interface FigureStaff {
  employmentType: string;
  weekendExempt: boolean;
  preferences?: Preferences | null;
}

function add(counts: Map<string, number>, id: string, n: number): void {
  counts.set(id, (counts.get(id) ?? 0) + n);
}

/** The highest count and everyone tied at it (sorted); zero and nobody when all are 0. */
function worstOff(counts: Map<string, number>): WorstOff {
  let count = 0;
  for (const n of counts.values()) if (n > count) count = n;
  if (count === 0) return { count: 0, staffIds: [] };
  const staffIds = [...counts]
    .filter(([, n]) => n === count)
    .map(([id]) => id)
    .sort();
  return { count, staffIds };
}

/**
 * The figures of a schedule. With `runs` (the unit's maximum, and the rows of
 * other schedules and just outside the period) the run figures are measured
 * too; without, they are left out, as on figures stored before 1.24.0.
 */
export interface FigureOptions {
  maxConsecutiveWeekends: number;
  outside?: readonly RunRow[];
  /** The earlier schedules `outside` holds the weekends of (1.34.0); copied onto the figures. */
  history?: HistoryRead;
  /** The weekend limit and the schedule's period (1.26.0); without, the limit figures are left out. */
  weekendLimit?: {
    limit: number;
    period: { start: string; end: string } | null;
    weekends: number;
  };
}

export function fairnessFigures(
  rows: FigureRow[],
  staff: Map<string, FigureStaff>,
  runs?: FigureOptions,
): FairnessFigures {
  const overtime = new Map<string, number>();
  const unmet = new Map<string, number>();
  const weekends = new Map<string, number>();
  let staffOvertime = 0;
  let unmetPreferences = 0;
  let regularWeekendShifts = 0;
  let weekendDayOffMisses = 0;
  const weekendDayOffStaff = new Set<string>();

  for (const row of rows) {
    const person = staff.get(row.staffId);

    if (row.isOvertime && person?.employmentType !== "agency") {
      staffOvertime++;
      add(overtime, row.staffId, 1);
    }

    const { ordinary: misses, weekendDayOff } = splitMisses(
      person?.preferences,
      row.date,
      row.shiftType,
      heldToLimit(person),
    );
    unmetPreferences += misses;
    add(unmet, row.staffId, misses);
    if (weekendDayOff > 0) {
      weekendDayOffMisses += weekendDayOff;
      weekendDayOffStaff.add(row.staffId);
    }

    if (person && isRegularStaff(person) && !person.weekendExempt) {
      const weekend = isWeekend(row.date) ? 1 : 0;
      regularWeekendShifts += weekend;
      add(weekends, row.staffId, weekend);
    }
  }

  return {
    staffOvertime,
    mostOvertime: worstOff(overtime),
    mostUnmetPreferences: worstOff(unmet),
    unmetPreferences,
    ...(runs ? { weekendRuns: weekendRunFigures(rows, staff, runs) } : {}),
    ...(runs?.history ? { history: runs.history } : {}),
    ...(runs?.weekendLimit
      ? {
          weekendLimit: weekendLimitFigures(rows, staff, runs, {
            misses: weekendDayOffMisses,
            staffIds: [...weekendDayOffStaff].sort(),
          }),
        }
      : {}),
    mostWeekendShifts: worstOff(weekends),
    regularWeekendShifts,
  };
}

/** Weekends in a row of regular staff: the run figures of an option, and of a schedule as it stands. */
export function weekendRunFigures(
  rows: readonly RunRow[],
  staff: Map<string, Pick<FigureStaff, "employmentType">>,
  runs: Pick<FigureOptions, "maxConsecutiveWeekends" | "outside" | "history">,
): WeekendRunFigures {
  const max = runs.maxConsecutiveWeekends;
  const outside = runs.outside ?? [];
  const regular = (id: string) => {
    const person = staff.get(id);
    return !!person && isRegularStaff(person);
  };
  const byStaff = runsByStaff(rows, outside, regular, max);
  const longest = new Map<string, number>();
  const over: string[] = [];
  for (const [id, r] of byStaff) {
    longest.set(id, r.longest);
    if (r.totalOver > 0) over.push(id);
  }
  const before = runs.history?.before;
  const countsEarlier =
    before !== undefined &&
    over.length > 0 &&
    [
      ...longestRunByStaff(rows, outside, (id) => over.includes(id)).values(),
    ].some((r) => r.elsewhere.some((w) => w < before));
  return {
    max,
    longest: worstOff(longest),
    over: over.sort(),
    ...(countsEarlier ? { countsEarlier: true as const } : {}),
  };
}

/** Regular, non-exempt nurses: the people held to the weekend limit. */
const heldToLimit = (person: FigureStaff | undefined): boolean =>
  !!person && isRegularStaff(person) && !person.weekendExempt;

function weekendLimitFigures(
  rows: FigureRow[],
  staff: Map<string, FigureStaff>,
  runs: FigureOptions,
  weekendDaysOff: WeekendLimitFigures["weekendDaysOff"],
): WeekendLimitFigures {
  const { limit, period, weekends } = runs.weekendLimit!;
  const byStaff = weekendsByStaff(rows, runs.outside ?? [], period, (id) =>
    heldToLimit(staff.get(id)),
  );
  const worked = new Map<string, number>();
  const over: string[] = [];
  let mostOver = 0;
  let totalOver = 0;
  let singleDays = 0;
  let allSingles = 0;
  for (const [id, w] of byStaff) {
    worked.set(id, w.all.size);
    const n = overLimit(w, limit);
    if (n > 0) over.push(id);
    mostOver = Math.max(mostOver, n);
    totalOver += n;
    singleDays += singleDayWeekends(
      w,
      period,
      staff.get(id)?.preferences?.preferredDaysOff ?? [],
    );
    allSingles += singleDayWeekends(w, period);
  }
  return {
    limit,
    weekends,
    most: worstOff(worked),
    over: over.sort(),
    mostOver,
    totalOver,
    singleDays,
    singleDaysOwnWish: allSingles - singleDays,
    weekendDaysOff,
  };
}

/** The number a step compares: a count, or the highest count of a worst-off. */
export function stepValue(f: FairnessFigures, step: FairnessStep): number {
  switch (step) {
    case "staffOvertime":
      return f.staffOvertime;
    case "mostOvertime":
      return f.mostOvertime.count;
    case "mostUnmetPreferences":
      return f.mostUnmetPreferences.count;
    case "unmetPreferences":
      return f.unmetPreferences;
    case "longestWeekendRunOver":
      return f.weekendRuns
        ? Math.max(0, f.weekendRuns.longest.count - f.weekendRuns.max)
        : 0;
    case "staffOverWeekendRuns":
      return f.weekendRuns?.over.length ?? 0;
    case "mostWeekendsOverLimit":
      return f.weekendLimit?.mostOver ?? 0;
    case "weekendsOverLimit":
      return f.weekendLimit?.totalOver ?? 0;
    case "widestWeekendGap":
      return f.weekendShare?.sixMonths?.widestGap ?? 0;
    case "singleDayWeekends":
      return f.weekendLimit?.singleDays ?? 0;
    case "weekendDaysOffNotMet":
      return f.weekendLimit?.weekendDaysOff.misses ?? 0;
    case "mostWeekendShifts":
      return f.mostWeekendShifts.count;
    case "regularWeekendShifts":
      return f.regularWeekendShifts;
  }
}

/** Negative when `a` is fairer, positive when `b` is, 0 when equal on every step. */
export function compareFairness(
  a: FairnessFigures,
  b: FairnessFigures,
): number {
  for (const step of stepsFor(a, b)) {
    const diff = stepValue(a, step) - stepValue(b, step);
    if (diff !== 0) return diff;
  }
  return 0;
}

/** Every step on which `other` is worse than `figures`, in the order's order (1.33.2). */
export function worseSteps(
  figures: FairnessFigures,
  other: FairnessFigures,
): FairnessStep[] {
  return stepsFor(figures, other).filter(
    (step) => stepValue(other, step) > stepValue(figures, step),
  );
}

/** The first step on which the two differ; null when equal on every step. */
export function decidingStep(
  a: FairnessFigures,
  b: FairnessFigures,
): FairnessStep | null {
  for (const step of stepsFor(a, b))
    if (stepValue(a, step) !== stepValue(b, step)) return step;
  return null;
}
