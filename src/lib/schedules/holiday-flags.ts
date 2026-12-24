/**
 * The holiday flags as the schedule page's box prints them (1.38.1): the
 * holidays and their days once, over the list, and per nurse how many of how
 * many and the fair number. Before, every nurse's row spelled out the same
 * days. The flag's own text (weekend-holiday-fairness.ts) still says it all.
 */
import { formatDay } from "@/lib/date/display";
import type { HolidayFlag } from "@/lib/engine/rules/types";
import type { NamedHoliday } from "@/lib/engine/scheduler/holiday-share";

/** "a", "a and b", "a, b and c". */
export const inOrder = (parts: string[]): string =>
  parts.length < 2
    ? parts.join()
    : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;

/** "Christmas (Thu, Dec 24 and Fri, Dec 25)" */
export const holidayWithDays = (h: NamedHoliday): string =>
  `${h.name} (${h.days.map(formatDay).join(" and ")})`;

export function holidayFlagWords(flags: readonly HolidayFlag[]): {
  heading: string | null;
  line: (f: HolidayFlag) => string;
} {
  const days = new Map<string, Set<string>>();
  for (const h of flags.flatMap((f) => f.named)) {
    const known = days.get(h.name) ?? new Set();
    h.days.forEach((d) => known.add(d));
    days.set(h.name, known);
  }
  const all: NamedHoliday[] = [...days]
    .map(([name, d]) => ({ name, days: [...d].sort() }))
    .sort((a, b) => a.days[0].localeCompare(b.days[0]));
  const isWhole = (h: NamedHoliday) => days.get(h.name)?.size === h.days.length;
  return {
    heading:
      all.length === 0
        ? null
        : `Holidays below are over the twelve months that end with this schedule: ${inOrder(all.map(holidayWithDays))}.`,
    line: (f) => {
      // Not worked, and all of the heading's were possible: nothing to add.
      const same =
        f.worked === 0 &&
        f.named.length === all.length &&
        f.named.every(isWhole);
      const which = same
        ? ""
        : ` (${inOrder(f.named.map((h) => (isWhole(h) ? h.name : holidayWithDays(h))))})`;
      return `Holidays: ${f.worked || "none"} of ${f.possible} possible${which}; ${f.above ? "above" : "below"} a fair number of ${f.fairNumber.toFixed(1)}`;
    },
  };
}
