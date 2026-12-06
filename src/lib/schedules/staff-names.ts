/**
 * The names the schedule page prints for staff ids. It only knows the people
 * who hold an assignment on the schedule; anyone else (a nurse of another
 * unit named in a flag) is called "A nurse not on this schedule", never by id.
 */

export const NOT_ON_SCHEDULE_NAME = "A nurse not on this schedule";

interface ShiftWithPeople {
  assignments: {
    staffId: string;
    staffFirstName: string;
    staffLastName: string;
  }[];
}

/** Staff id -> full name, for everyone with an assignment on these shifts. */
export function staffNamesOf(shifts: ShiftWithPeople[]): Map<string, string> {
  const names = new Map<string, string>();
  for (const shift of shifts)
    for (const a of shift.assignments)
      if (!names.has(a.staffId))
        names.set(a.staffId, `${a.staffFirstName} ${a.staffLastName}`);
  return names;
}

/** The name for a staff id, or the plain fallback. Never the id. */
export function staffNameFor(
  names: Map<string, string>,
  staffId: string,
): string {
  return names.get(staffId) ?? NOT_ON_SCHEDULE_NAME;
}
