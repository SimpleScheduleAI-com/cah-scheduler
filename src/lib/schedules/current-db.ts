import { hospitalToday } from "@/lib/date/hospital-time";
import {
  loadHistorySchedules,
  type ScheduleRow,
} from "@/lib/history/load-real-work";
import {
  realShifts,
  shownSchedule,
  type ShownSchedule,
} from "@/lib/schedules/current";

export type { ScheduleRow };

/** Every schedule, the archived ones too: what `realShifts` is asked with. */
export const loadAllSchedules = loadHistorySchedules;

/** Every schedule that is not archived. */
export function loadSchedules(): ScheduleRow[] {
  return loadAllSchedules().filter((s) => s.status !== "archived");
}

/**
 * Whether a shift still to come is real work (`realShifts`), for the lists that
 * offer shifts to swap: the manager's two and the nurse's.
 */
export function comingRealWork(): (shift: {
  scheduleId: string;
  date: string;
}) => boolean {
  const { waits } = realShifts(loadAllSchedules());
  return ({ scheduleId, date }) => waits({ scheduleId, date, isOver: false });
}

/** The schedule a unit shows today (null: every unit), read from the database. */
export function loadShownSchedule(
  unitName: string | null,
  today: string = hospitalToday(),
): ShownSchedule<ScheduleRow> | null {
  return shownSchedule(unitName, loadSchedules(), today);
}
