"use client";

import {
  ListBody,
  ListCell,
  ListHead,
  ListHeader,
  ListRow,
  ListTable,
  OneLine,
  PracticeBadge,
  StatusCell,
  TwoLines,
} from "@/components/ui/list-table";
import { RowActions } from "@/components/ui/row-actions";
import { formatDayRange, formatStamp } from "@/lib/date/display";
import {
  LEAVE_STATUS_LABELS,
  shownLeaveStatus,
  type ShownLeaveStatus,
} from "@/lib/leave/leave-status";
import {
  isPracticeText,
  stripPracticeMarker,
} from "@/lib/onboarding/practice-marker";
import { countOf } from "@/lib/text/count";

export interface LeaveRow {
  id: string;
  staffFirstName: string | null;
  staffLastName: string | null;
  leaveType: string;
  startDate: string;
  endDate: string;
  status: "pending" | "approved" | "denied";
  notes: string | null;
  reason: string | null;
  submittedAt: string;
  approvedAt: string | null;
  denialReason: string | null;
}

export const LEAVE_TYPE_LABELS: Record<string, string> = {
  vacation: "Vacation",
  sick: "Sick Leave",
  maternity: "Maternity/Paternity",
  medical: "Medical Leave",
  personal: "Personal",
  bereavement: "Bereavement",
  other: "Other",
};

export const LEAVE_STATUS_COLORS: Record<
  ShownLeaveStatus,
  "default" | "secondary" | "destructive" | "warning"
> = {
  pending: "warning",
  approved: "default",
  denied: "destructive",
  cancelled: "secondary",
};

/** The days of a leave, the first and the last counted. */
export function leaveDays(startDate: string, endDate: string): number {
  return (
    Math.round((Date.parse(endDate) - Date.parse(startDate)) / 86_400_000) + 1
  );
}

/** A practice-seeded leave carries the marker in notes (falls back to reason). */
export function isPracticeLeave(
  req: Pick<LeaveRow, "notes" | "reason">,
): boolean {
  return isPracticeText(req.notes) || isPracticeText(req.reason);
}

export function LeaveTable<T extends LeaveRow>({
  rows,
  saving,
  onApprove,
  onDeny,
  onCancel,
  onView,
}: {
  rows: T[];
  saving: boolean;
  onApprove: (row: T) => void;
  onDeny: (row: T) => void;
  onCancel: (row: T) => void;
  onView: (row: T) => void;
}) {
  return (
    <ListTable>
      <ListHeader>
        <ListHead className="w-[24%] lg:w-[20%]">Staff</ListHead>
        <ListHead className="lg:w-[27%]">Leave</ListHead>
        <ListHead wide>Submitted</ListHead>
        <ListHead className="w-22 lg:w-[17%]">Status</ListHead>
        <ListHead className="w-30">
          <span className="sr-only">Actions</span>
        </ListHead>
      </ListHeader>
      <ListBody>
        {rows.map((req) => {
          const practice = isPracticeLeave(req);
          const name = `${req.staffFirstName} ${req.staffLastName}`;
          const status = shownLeaveStatus(req);
          return (
            <ListRow
              key={req.id}
              className={
                practice ? "bg-amber-50 dark:bg-amber-950/20" : undefined
              }
            >
              <ListCell on="who">
                {name} {practice && <PracticeBadge />}
              </ListCell>
              <ListCell on="what">
                <TwoLines
                  main={formatDayRange(req.startDate, req.endDate)}
                  sub={`${LEAVE_TYPE_LABELS[req.leaveType] || req.leaveType}, ${countOf(leaveDays(req.startDate, req.endDate), "day")}`}
                />
              </ListCell>
              <ListCell on="detail" wide>
                <div className="text-xs leading-4 text-muted-foreground max-md:hidden">
                  {formatStamp(req.submittedAt, "MMM d, yyyy")}
                </div>
                <OneLine text={stripPracticeMarker(req.reason)} />
              </ListCell>
              <StatusCell
                label={LEAVE_STATUS_LABELS[status]}
                variant={LEAVE_STATUS_COLORS[status]}
                note={req.status === "denied" ? req.denialReason : null}
              />
              <ListCell on="actions">
                <RowActions
                  of={name}
                  primary={
                    req.status === "pending"
                      ? {
                          label: "Approve",
                          disabled: saving,
                          onClick: () => onApprove(req),
                        }
                      : {
                          label: "View",
                          variant: "outline",
                          onClick: () => onView(req),
                        }
                  }
                  more={
                    req.status === "pending"
                      ? [
                          {
                            label: "Deny",
                            destructive: true,
                            onClick: () => onDeny(req),
                          },
                          { label: "View", onClick: () => onView(req) },
                        ]
                      : req.status === "approved"
                        ? [
                            {
                              label: "Cancel leave",
                              destructive: true,
                              disabled: saving,
                              onClick: () => onCancel(req),
                            },
                          ]
                        : []
                  }
                  history={{
                    entityId: req.id,
                    entityType: "leave",
                    title: "Leave Request History",
                  }}
                />
              </ListCell>
            </ListRow>
          );
        })}
      </ListBody>
    </ListTable>
  );
}
