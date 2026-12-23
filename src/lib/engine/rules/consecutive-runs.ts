import type { RuleContext } from "./types";

/**
 * One day a nurse works in the schedule being checked, with the run of
 * consecutive worked days that ends on it.
 */
export interface RunDay {
  staffId: string;
  date: string;
  /** Days worked in a row up to and including this day. */
  length: number;
  /** First day of the run. */
  start: string;
  /** Days of the run, up to this day, that she works only in another schedule. */
  outsideDays: number;
  /** The schedules those days are in, by name. */
  outsideSchedules: string[];
  /** Her shift on this day in the schedule being checked ("" when none is found). */
  shiftId: string;
}

/**
 * Every day each nurse works in the schedule being checked, with the length of
 * the run of consecutive worked days it ends. One walk for the two rules that
 * read days in a row: the hospital's limit (max-consecutive, hard) and the
 * nurse's own limit (preference-match, a flag).
 *
 * Outside assignments (the days around the schedule and other units' days
 * inside it) extend a run, for staff who have assignments in this schedule;
 * a day she works only in another schedule is never reported itself (it is
 * that schedule's to flag). Staff in the order they first appear in
 * `context.assignments`, each one's days in date order.
 */
export function runDays(context: RuleContext): RunDay[] {
  const ownDates = new Map<string, Set<string>>();
  const allDates = new Map<string, Set<string>>();
  for (const a of context.assignments) {
    const own = ownDates.get(a.staffId) ?? new Set<string>();
    own.add(a.date);
    ownDates.set(a.staffId, own);
    const dates = allDates.get(a.staffId) ?? new Set<string>();
    dates.add(a.date);
    allDates.set(a.staffId, dates);
  }
  const schedulesOn = new Map<string, string[]>();
  for (const p of context.priorAssignments ?? []) {
    // Outside dates only extend runs for staff with current assignments.
    const dates = allDates.get(p.staffId);
    if (!dates) continue;
    dates.add(p.date);
    const key = `${p.staffId} ${p.date}`;
    if (p.scheduleName)
      schedulesOn.set(key, [...(schedulesOn.get(key) ?? []), p.scheduleName]);
  }

  const result: RunDay[] = [];
  for (const [staffId, dateSet] of allDates) {
    const own = ownDates.get(staffId)!;
    const dates = [...dateSet].sort();
    let length = 0;
    let start = dates[0];
    let outsideDays = 0;
    let outsideSchedules: string[] = [];
    for (let i = 0; i < dates.length; i++) {
      const joins =
        i > 0 &&
        (Date.parse(`${dates[i]}T00:00:00Z`) -
          Date.parse(`${dates[i - 1]}T00:00:00Z`)) /
          86_400_000 ===
          1;
      if (joins) {
        length++;
      } else {
        length = 1;
        start = dates[i];
        outsideDays = 0;
        outsideSchedules = [];
      }
      if (!own.has(dates[i])) {
        outsideDays++;
        outsideSchedules = [
          ...outsideSchedules,
          ...(schedulesOn.get(`${staffId} ${dates[i]}`) ?? []),
        ];
        continue;
      }
      result.push({
        staffId,
        date: dates[i],
        length,
        start,
        outsideDays,
        outsideSchedules,
        shiftId:
          context.assignments.find(
            (a) => a.staffId === staffId && a.date === dates[i],
          )?.shiftId ?? "",
      });
    }
  }
  return result;
}
