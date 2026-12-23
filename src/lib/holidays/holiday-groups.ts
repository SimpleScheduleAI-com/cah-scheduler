/**
 * Holiday groups: working either Christmas Eve OR Christmas Day counts as
 * "worked Christmas". The one place that says which days are one holiday; pure,
 * so the scheduler and the cards can read it.
 */
const HOLIDAY_GROUPS: Record<string, string> = {
  "Christmas Eve": "Christmas",
  "Christmas Day": "Christmas",
};

export function getLogicalHolidayName(name: string): string {
  return HOLIDAY_GROUPS[name] ?? name;
}

/** One active day of the holiday list. */
export interface HolidayDay {
  date: string; // YYYY-MM-DD
  name: string;
}

/** One holiday: a day of the list, or the days that count as one. */
export interface Holiday {
  /**
   * Its date, or for a group the group's name and year ("Christmas 2026"): two
   * New Year's Days, or two Thanksgivings, are two holidays.
   */
  key: string;
  name: string;
  /** Its days among those given, in order. */
  days: string[];
}

/** The holidays of `days`, by their first day. A date listed twice is one day. */
export function holidaysOf(days: readonly HolidayDay[]): Holiday[] {
  const out = new Map<string, Holiday>();
  const dated = new Set<string>();
  const sorted = [...days].sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      Number(b.name in HOLIDAY_GROUPS) - Number(a.name in HOLIDAY_GROUPS) ||
      a.name.localeCompare(b.name),
  );
  for (const d of sorted) {
    if (dated.has(d.date)) continue;
    dated.add(d.date);
    const group = HOLIDAY_GROUPS[d.name];
    const key = group ? `${group} ${d.date.slice(0, 4)}` : d.date;
    const holiday = out.get(key) ?? { key, name: group ?? d.name, days: [] };
    holiday.days.push(d.date);
    out.set(key, holiday);
  }
  return [...out.values()];
}
