import { format } from "date-fns";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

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
  denialReason: string | null;
  submittedAt: string | null;
  createdAt: string | null;
}

const STATUS_META: Record<
  LeaveRequest["status"],
  { label: string; className: string }
> = {
  pending: {
    label: "Pending",
    className:
      "bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-900/30 dark:text-amber-300 dark:border-amber-700",
  },
  approved: {
    label: "Approved",
    className:
      "bg-green-100 text-green-800 border-green-300 dark:bg-green-900/30 dark:text-green-300 dark:border-green-700",
  },
  denied: {
    label: "Denied",
    className:
      "bg-red-100 text-red-800 border-red-300 dark:bg-red-900/30 dark:text-red-300 dark:border-red-700",
  },
};

function typeLabel(v: string): string {
  return LEAVE_TYPES.find((t) => t.value === v)?.label ?? v;
}

/** One of the nurse's own time-off requests; a denied one says why. */
export function LeaveRequestCard({
  request: r,
  withdrawing,
  onWithdraw,
}: {
  request: LeaveRequest;
  withdrawing: boolean;
  onWithdraw: () => void;
}) {
  const meta = STATUS_META[r.status] ?? STATUS_META.pending;
  return (
    <Card>
      <CardContent className="flex items-start justify-between gap-3 p-4">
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
              {`Why it was denied: ${r.denialReason}`}
            </div>
          )}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-2">
          <Badge className={meta.className} variant="outline">
            {meta.label}
          </Badge>
          {r.status === "pending" && (
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs text-muted-foreground"
              disabled={withdrawing}
              onClick={onWithdraw}
            >
              {withdrawing ? "Withdrawing…" : "Withdraw"}
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
