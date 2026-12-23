/**
 * Statuses that do not count as working, shared by every reader. In a file of
 * its own, with no database, so a page can use it too.
 */
export const WORKING_STATUS_EXCLUDED = [
  "called_out",
  "cancelled",
  "swapped",
] as const;

export function isWorkingStatus(status: string): boolean {
  return !(WORKING_STATUS_EXCLUDED as readonly string[]).includes(status);
}
