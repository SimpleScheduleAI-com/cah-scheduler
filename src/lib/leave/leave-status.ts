/**
 * The status of a leave as people read it. The table knows waiting, approved and
 * denied; an approved leave that was cancelled later is stored as "denied" with
 * its approval date kept, so everything that asks for approved leave stops
 * counting it. A request that was never approved has no approval date.
 *
 * No database here: the pages use it.
 */
export type ShownLeaveStatus = "pending" | "approved" | "denied" | "cancelled";

export function shownLeaveStatus(leave: {
  status: string;
  approvedAt?: string | null;
}): ShownLeaveStatus {
  return leave.status === "denied" && leave.approvedAt
    ? "cancelled"
    : (leave.status as ShownLeaveStatus);
}

export const LEAVE_STATUS_LABELS: Record<ShownLeaveStatus, string> = {
  pending: "Pending",
  approved: "Approved",
  denied: "Denied",
  cancelled: "Cancelled",
};
