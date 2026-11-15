/**
 * The one labour cost rule. Pure: no database, so pages may import its types.
 *
 * Straight time is rate x hours. Weeks are Monday to Sunday (`getWeekStart`,
 * the key `recomputeOvertimeFlags` uses). Within one person's week the shifts
 * are walked in that function's order (date, own before outside on the same
 * date, then start time) and the hours beyond 40 are premium hours: an own shift
 * carries an extra 0.5 x rate for each of them. An outside shift (hours in
 * another schedule) only moves the running total; it is never costed here.
 * Hours of a person with no rate are left out and counted in `uncosted`. An own
 * shift marked `costed: false` (on-call) is walked like any other, so the
 * premium hours agree with the stored overtime flag, but costs nothing.
 *
 * Every dollar figure in the app comes from here. Each shift's straight and
 * premium amounts are rounded to whole cents and summed as cents, so the parts
 * always add up to the total; screens show whole dollars through `formatDollars`.
 */
import { getWeekStart } from "@/lib/date/week";

export type PayType = "regular" | "per_diem" | "agency";
type Role = "RN" | "LPN" | "CNA";

export interface CostShift {
  staffId: string;
  date: string; // YYYY-MM-DD
  startTime: string; // HH:mm
  durationHours: number;
  own: boolean; // false = hours in another schedule: counted toward 40, never costed
  /** Own shifts only; default true. False (on-call): the shift walks the week and can carry
   *  premium hours like any other, but costs nothing and is not "uncosted". */
  costed?: boolean;
}

export interface CostStaff {
  hourlyRate: number | null;
  role: Role;
  employmentType: string;
}

export interface LaborCostWeek {
  weekStart: string;
  straightTime: number;
  overtimePremium: number;
  perDiem: number;
  agency: number;
  total: number;
}

export interface LaborCost {
  total: number;
  straightTime: number;
  overtimePremium: number;
  overtimeHours: number;
  byPayType: Record<PayType, number>;
  byRole: Record<Role, number>;
  byWeek: LaborCostWeek[];
  costedHours: number;
  uncosted: { staffCount: number; hours: number };
  /** Premium hours per own shift, keyed `${staffId}|${date}|${startTime}`. */
  overtimeHoursByShift: Map<string, number>;
}

/** A `LaborCost` as the cost route sends it: the Map as a plain object. */
export type LaborCostJson = Omit<LaborCost, "overtimeHoursByShift"> & {
  overtimeHoursByShift: Record<string, number>;
};

export const OVERTIME_MULTIPLIER = 1.5;
export const WEEKLY_OVERTIME_THRESHOLD = 40;

const round2 = (n: number): number => Math.round(n * 100) / 100;
/** Dollars to whole cents (a tiny epsilon keeps x.xx5 from falling to the lower cent). */
const toCents = (dollars: number): number => Math.round(dollars * 100 + 1e-6);
const fromCents = (cents: number): number => cents / 100;

/** Full-time, part-time and float staff are paid as regular staff. */
export function payTypeOf(employmentType: string): PayType {
  if (employmentType === "per_diem") return "per_diem";
  if (employmentType === "agency") return "agency";
  return "regular";
}

/** Hours of a shift beyond 40, given the hours already worked this week. */
function premiumHoursOf(hoursAlready: number, durationHours: number): number {
  return Math.min(
    durationHours,
    Math.max(0, hoursAlready + durationHours - WEEKLY_OVERTIME_THRESHOLD),
  );
}

export function laborCost(
  shifts: CostShift[],
  staff: Map<string, CostStaff>,
): LaborCost {
  // Same walk order as recomputeOvertimeFlags (local-search.ts).
  const ordered = [...shifts].sort((a, b) =>
    a.date !== b.date
      ? a.date.localeCompare(b.date)
      : a.own !== b.own
        ? a.own
          ? -1
          : 1
        : a.startTime.localeCompare(b.startTime),
  );

  // Money is accumulated in whole cents (each shift's straight amount and
  // premium amount rounded once), so every breakdown adds up to the total.
  const weekHours = new Map<string, number>();
  const overtimeHoursByShift = new Map<string, number>();
  const byPayType: Record<PayType, number> = {
    regular: 0,
    per_diem: 0,
    agency: 0,
  };
  const byRole: Record<Role, number> = { RN: 0, LPN: 0, CNA: 0 };
  const weeks = new Map<
    string,
    { straight: number; premium: number; perDiem: number; agency: number }
  >();
  const uncostedStaff = new Set<string>();
  let straightTime = 0;
  let overtimePremium = 0;
  let overtimeHours = 0;
  let costedHours = 0;
  let uncostedHours = 0;

  for (const s of ordered) {
    const weekStart = getWeekStart(s.date);
    const key = `${s.staffId}:${weekStart}`;
    const already = weekHours.get(key) ?? 0;
    weekHours.set(key, already + s.durationHours);
    if (!s.own) continue;

    const premiumHours = premiumHoursOf(already, s.durationHours);
    if (premiumHours > 0) {
      const shiftKey = `${s.staffId}|${s.date}|${s.startTime}`;
      overtimeHoursByShift.set(
        shiftKey,
        (overtimeHoursByShift.get(shiftKey) ?? 0) + premiumHours,
      );
    }
    // An own shift that is not costed (on-call) walked the week above; it
    // costs nothing and is not "uncosted" either.
    if (s.costed === false) continue;

    const person = staff.get(s.staffId);
    const rate = person?.hourlyRate ?? null;
    if (!person || rate === null) {
      uncostedStaff.add(s.staffId);
      uncostedHours += s.durationHours;
      continue;
    }

    const straight = toCents(rate * s.durationHours);
    const premium = toCents((OVERTIME_MULTIPLIER - 1) * rate * premiumHours);
    const payType = payTypeOf(person.employmentType);
    straightTime += straight;
    overtimePremium += premium;
    overtimeHours += premiumHours;
    costedHours += s.durationHours;
    byPayType[payType] += straight + premium;
    byRole[person.role] += straight + premium;
    const week = weeks.get(weekStart) ?? {
      straight: 0,
      premium: 0,
      perDiem: 0,
      agency: 0,
    };
    week.straight += straight;
    week.premium += premium;
    if (payType === "per_diem") week.perDiem += straight + premium;
    if (payType === "agency") week.agency += straight + premium;
    weeks.set(weekStart, week);
  }

  return {
    total: fromCents(straightTime + overtimePremium),
    straightTime: fromCents(straightTime),
    overtimePremium: fromCents(overtimePremium),
    overtimeHours: round2(overtimeHours),
    byPayType: {
      regular: fromCents(byPayType.regular),
      per_diem: fromCents(byPayType.per_diem),
      agency: fromCents(byPayType.agency),
    },
    byRole: {
      RN: fromCents(byRole.RN),
      LPN: fromCents(byRole.LPN),
      CNA: fromCents(byRole.CNA),
    },
    byWeek: [...weeks.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([weekStart, w]) => ({
        weekStart,
        straightTime: fromCents(w.straight),
        overtimePremium: fromCents(w.premium),
        perDiem: fromCents(w.perDiem),
        agency: fromCents(w.agency),
        total: fromCents(w.straight + w.premium),
      })),
    costedHours: round2(costedHours),
    uncosted: { staffCount: uncostedStaff.size, hours: round2(uncostedHours) },
    overtimeHoursByShift,
  };
}

/** What one more shift costs for one person: used by candidate lists. */
export function shiftCostFor(
  rate: number | null,
  durationHours: number,
  hoursAlreadyThisWeek: number,
): { cost: number; overtimeHours: number } | null {
  if (rate === null) return null;
  const premiumHours = premiumHoursOf(hoursAlreadyThisWeek, durationHours);
  return {
    cost: fromCents(
      toCents(rate * durationHours) +
        toCents((OVERTIME_MULTIPLIER - 1) * rate * premiumHours),
    ),
    overtimeHours: round2(premiumHours),
  };
}

/** The route's JSON form of a `LaborCost`. */
export function laborCostToJson(cost: LaborCost): LaborCostJson {
  return {
    ...cost,
    overtimeHoursByShift: Object.fromEntries(cost.overtimeHoursByShift),
  };
}
