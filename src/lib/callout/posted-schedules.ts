/**
 * The schedules a nurse can call out of: the posted ones. The shifts of a draft
 * have not been given to anybody; there the manager changes the schedule itself.
 */
export function postedSchedules<T extends { status: string }>(
  schedules: T[],
): T[] {
  return schedules.filter((s) => s.status === "published");
}
