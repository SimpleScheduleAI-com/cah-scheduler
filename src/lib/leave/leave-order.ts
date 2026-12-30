/** The order of the Leave page's list. No database here: the page uses it. */
import { parseDbTime } from "@/lib/date/db-time";
import { shownLeaveStatus, type ShownLeaveStatus } from "./leave-status";

export type LeaveColumn = "staff" | "leave" | "submitted" | "status";
export type SortDirection = "asc" | "desc";

interface SortableLeave {
  id: string;
  staffFirstName: string | null;
  staffLastName: string | null;
  startDate: string;
  endDate: string;
  status: string;
  approvedAt?: string | null;
  submittedAt: string;
}

const STATUS_RANK: Record<ShownLeaveStatus, number> = {
  pending: 0,
  approved: 1,
  denied: 2,
  cancelled: 3,
};

const byText = (a: string, b: string) => a.localeCompare(b);
const name = (r: SortableLeave) => `${r.staffFirstName} ${r.staffLastName}`;
const byName = (a: SortableLeave, b: SortableLeave) => byText(name(a), name(b));
const byDays = (a: SortableLeave, b: SortableLeave) =>
  byText(a.startDate, b.startDate) || byText(a.endDate, b.endDate);
/** What settles two rows that are otherwise level. */
const tieBreak = (a: SortableLeave, b: SortableLeave) =>
  byDays(a, b) || byName(a, b) || byText(a.id, b.id);
const submitted = (r: SortableLeave) =>
  parseDbTime(r.submittedAt)?.getTime() ?? 0;

const COMPARE: Record<
  LeaveColumn,
  (a: SortableLeave, b: SortableLeave) => number
> = {
  staff: byName,
  leave: byDays,
  submitted: (a, b) => submitted(a) - submitted(b),
  status: (a, b) =>
    STATUS_RANK[shownLeaveStatus(a)] - STATUS_RANK[shownLeaveStatus(b)],
};

/**
 * Pending requests first; then leave that has not ended, soonest first day
 * first; then leave that has ended, the latest last day first.
 */
export function defaultLeaveOrder<T extends SortableLeave>(
  rows: readonly T[],
  today: string,
): T[] {
  const group = (r: T) =>
    r.status === "pending" ? 0 : r.endDate >= today ? 1 : 2;
  return [...rows].sort(
    (a, b) =>
      group(a) - group(b) ||
      (group(a) === 2 ? byText(b.endDate, a.endDate) : 0) ||
      tieBreak(a, b),
  );
}

/** By one column; rows level on it keep the same order both ways. */
export function sortLeave<T extends SortableLeave>(
  rows: readonly T[],
  column: LeaveColumn,
  direction: SortDirection,
): T[] {
  const sign = direction === "asc" ? 1 : -1;
  return [...rows].sort(
    (a, b) => sign * COMPARE[column](a, b) || tieBreak(a, b),
  );
}
