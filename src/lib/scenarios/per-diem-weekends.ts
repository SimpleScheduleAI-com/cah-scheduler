/**
 * Per-diem nurses with more weekends than the unit allows a regular nurse, in a
 * row or in the period (1.41.2). They work only days they offered, the generator
 * does not limit their weekends, and every count of the fairness order, the flags
 * and the lines beside this one is of regular nurses. So this is information:
 * worked out from the stored shifts when the page is opened, never stored, and
 * read by no score, order or pick.
 */
import type { SchedulerContext } from "@/lib/engine/scheduler/types";
import {
  longestRunByStaff,
  type RunRow,
} from "@/lib/engine/scheduler/weekend-run-facts";
import {
  overLimit,
  shownFigureOptions,
  weekendsByStaff,
} from "@/lib/engine/scheduler/weekends-worked";
import { addDays, getWeekendId } from "@/lib/date/week";

export interface PerDiemWeekends {
  name: string;
  /** The longest run of weekends in a row, when it is over the unit's most. */
  run?: {
    count: number;
    /** How many of them the nurse works in this schedule. */
    here: number;
    /** The Saturday of its first weekend and the Sunday of its last. */
    from: string;
    to: string;
    /** It holds a weekend of an earlier schedule. */
    earlier: boolean;
    /** The later schedules it goes on into, by name, the first one first. */
    into: string[];
  };
  /** Weekends worked in the schedule's dates, when over the limit for them, and how many there are. */
  period?: { worked: number; of: number };
}

/**
 * For `rows` of the schedule of `context`, by name. Earlier schedules count as
 * they do for regular nurses (`shownFigureOptions`). `later`: the weekend shifts
 * of the schedules that follow, for a page that names the runs of regular nurses
 * into them (`runsIntoNextOf`); a page that looks back only gives none.
 */
export function perDiemWeekends(
  rows: readonly RunRow[],
  context: SchedulerContext,
  later: readonly (RunRow & { schedule: string })[] = [],
): PerDiemWeekends[] {
  const { staffMap } = context;
  const perDiem = (id: string) =>
    staffMap.get(id)?.employmentType === "per_diem";
  const {
    outside,
    maxConsecutiveWeekends: max,
    weekendLimit: { limit, period, weekends },
  } = shownFigureOptions(context);
  const inPeriod = weekendsByStaff(rows, outside, period, perDiem);
  const runs = longestRunByStaff(rows, [...outside, ...later], perDiem);
  return [...runs]
    .flatMap(([id, run]) => {
      const worked = inPeriod.get(id);
      const over = overLimit(worked, limit) > 0;
      if (run.weekends.length <= max && !over) return [];
      const s = staffMap.get(id)!;
      const out: PerDiemWeekends = { name: `${s.firstName} ${s.lastName}` };
      if (run.weekends.length > max)
        out.run = {
          count: run.weekends.length,
          here: run.weekends.length - run.elsewhere.length,
          from: run.weekends[0],
          to: addDays(run.weekends[run.weekends.length - 1], 1),
          earlier:
            period !== null && run.elsewhere.some((w) => w < period.start),
          into: [
            ...new Set(
              later
                .filter(
                  (r) =>
                    r.staffId === id &&
                    run.elsewhere.includes(getWeekendId(r.date)),
                )
                .map((r) => r.schedule),
            ),
          ],
        };
      if (over) out.period = { worked: worked!.all.size, of: weekends };
      return [out];
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}
