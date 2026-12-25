import { isHomeStaff } from "@/lib/engine/scheduler/contract";
import type { SchedulerContext } from "@/lib/engine/scheduler/types";
import { hoursInSchedule } from "@/lib/staffing/hours-against-contract";
import { canBeCharge } from "@/lib/staffing/qualifications";
import { isWorkingStatus } from "@/lib/staffing/working-status";
import type {
  NurseGridHoliday,
  NurseGridLeave,
  NurseGridPerson,
} from "./nurse-grid";

/** What the "By nurse" view needs beyond the shifts themselves. */
export interface NurseGridSource {
  people: NurseGridPerson[];
  /** Approved leave of these people, dates only: the kind of leave stays out. */
  leave: NurseGridLeave[];
  holidays: NurseGridHoliday[];
}

/**
 * Who has a row: the unit's own active staff, with or without a shift, and
 * anybody else who works in this schedule. Agency staff only when they do.
 */
export function nurseGridSource(
  context: SchedulerContext,
  assignments: readonly { shiftId: string; staffId: string; status: string }[],
): NurseGridSource {
  const hoursOf = hoursInSchedule(context, assignments);
  const working = new Set(
    assignments.filter((a) => isWorkingStatus(a.status)).map((a) => a.staffId),
  );
  const people = context.staffList
    .filter(
      (s) =>
        working.has(s.id) ||
        (s.employmentType !== "agency" && isHomeStaff(s, context)),
    )
    .map((s) => ({
      id: s.id,
      firstName: s.firstName,
      lastName: s.lastName,
      role: s.role,
      employmentType: s.employmentType,
      canBeCharge: canBeCharge(s),
      scheduledHours: hoursOf(s.id),
      fromUnit:
        s.homeUnit && s.homeUnit !== context.scheduleUnit ? s.homeUnit : null,
    }));
  const shown = new Set(people.map((p) => p.id));
  return {
    people,
    leave: context.staffLeaves
      .filter((l) => l.status === "approved" && shown.has(l.staffId))
      .map(({ staffId, startDate, endDate }) => ({
        staffId,
        startDate,
        endDate,
      })),
    holidays: context.publicHolidays.map(({ date, name }) => ({ date, name })),
  };
}
