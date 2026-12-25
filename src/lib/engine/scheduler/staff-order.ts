import type { StaffInfo } from "@/lib/engine/rules/types";

/**
 * Settles a tie between two nurses by last name, then first name, never by id:
 * ids are random per import, so an id would give the same hospital another
 * schedule after a re-import. 0 for two nurses of one name: `sort` is stable, so
 * they stay in the order of the list, which is that of the staff file.
 */
export function byStaffName(
  a: Pick<StaffInfo, "firstName" | "lastName"> | undefined,
  b: Pick<StaffInfo, "firstName" | "lastName"> | undefined,
): number {
  if (!a || !b) return 0;
  if (a.lastName !== b.lastName) return a.lastName < b.lastName ? -1 : 1;
  if (a.firstName !== b.firstName) return a.firstName < b.firstName ? -1 : 1;
  return 0;
}
