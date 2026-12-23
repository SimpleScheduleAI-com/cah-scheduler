"use client";

import { useState } from "react";
import { format } from "date-fns";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  LEAVE_STATUS_LABELS,
  type ShownLeaveStatus,
  shownLeaveStatus,
} from "@/lib/leave/leave-status";

// Leave types — matches the staff_leave.leaveType schema enum.
export const LEAVE_TYPES: { value: string; label: string }[] = [
  { value: "vacation", label: "Vacation" },
  { value: "sick", label: "Sick" },
  { value: "personal", label: "Personal" },
  { value: "medical", label: "Medical" },
  { value: "maternity", label: "Maternity" },
  { value: "bereavement", label: "Bereavement" },
  { value: "other", label: "Other" },
];

export interface LeaveRequest {
  id: string;
  leaveType: string;
  startDate: string;
  endDate: string;
  status: "pending" | "approved" | "denied";
  reason: string | null;
  /** Set once it was approved; a denied one that has it was cancelled later. */
  approvedAt?: string | null;
  denialReason: string | null;
  submittedAt: string | null;
  createdAt: string | null;
}

const STATUS_CLASS: Record<ShownLeaveStatus, string> = {
  pending:
    "bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-900/30 dark:text-amber-300 dark:border-amber-700",
  approved:
    "bg-green-100 text-green-800 border-green-300 dark:bg-green-900/30 dark:text-green-300 dark:border-green-700",
  denied:
    "bg-red-100 text-red-800 border-red-300 dark:bg-red-900/30 dark:text-red-300 dark:border-red-700",
  cancelled: "bg-muted text-muted-foreground",
};

function typeLabel(v: string): string {
  return LEAVE_TYPES.find((t) => t.value === v)?.label ?? v;
}

/**
 * One of the nurse's own time-off requests; a denied or cancelled one says why.
 * A waiting one can be withdrawn, after a second question.
 */
export function LeaveRequestCard({
  request: r,
  withdrawing,
  onWithdraw,
}: {
  request: LeaveRequest;
  withdrawing: boolean;
  onWithdraw: () => void;
}) {
  const status = shownLeaveStatus(r);
  const [confirming, setConfirming] = useState(false);
  return (
    <Card>
      <CardContent className="space-y-3 p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-0.5">
            <div className="font-medium">{typeLabel(r.leaveType)}</div>
            <div className="text-sm text-muted-foreground">
              {format(new Date(r.startDate + "T00:00:00"), "MMM d")} –{" "}
              {format(new Date(r.endDate + "T00:00:00"), "MMM d, yyyy")}
            </div>
            {r.reason && (
              <div className="text-xs break-words text-muted-foreground">
                {r.reason}
              </div>
            )}
            {r.status === "denied" && r.denialReason && (
              <div className="pt-1 text-sm break-words">
                {`Why it was ${status}: ${r.denialReason}`}
              </div>
            )}
          </div>
          <div className="flex shrink-0 flex-col items-end gap-2">
            <Badge className={STATUS_CLASS[status]} variant="outline">
              {LEAVE_STATUS_LABELS[status]}
            </Badge>
            {r.status === "pending" && !confirming && (
              <Button
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs text-muted-foreground"
                disabled={withdrawing}
                onClick={() => setConfirming(true)}
              >
                Withdraw request
              </Button>
            )}
          </div>
        </div>
        {r.status === "pending" && confirming && (
          <div className="space-y-2 rounded-md border p-3 text-sm">
            <p>
              Withdraw this request? It is removed, and your shifts stay as they
              are.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="destructive"
                size="sm"
                disabled={withdrawing}
                onClick={onWithdraw}
              >
                {withdrawing ? "Withdrawing…" : "Yes, withdraw"}
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={withdrawing}
                onClick={() => setConfirming(false)}
              >
                Keep request
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
