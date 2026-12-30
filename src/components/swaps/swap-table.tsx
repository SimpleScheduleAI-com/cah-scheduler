"use client";

import {
  ListBody,
  ListCell,
  ListHead,
  ListHeader,
  ListRow,
  ListTable,
  WrappedText,
  PracticeBadge,
  StatusCell,
} from "@/components/ui/list-table";
import { RowActions } from "@/components/ui/row-actions";
import { formatDay } from "@/lib/date/display";
import {
  isPracticeText,
  stripPracticeMarker,
} from "@/lib/onboarding/practice-marker";
import { SHIFT_GONE } from "@/lib/swap/shift-gone";
import { denialText, swapStanding } from "@/lib/swap/swap-agreement";

export type SwapRow = Parameters<typeof swapStanding>[0] &
  Parameters<typeof denialText>[0] & {
    id: string;
    targetAssignmentId: string | null;
    status: "pending" | "approved" | "denied" | "cancelled";
    notes: string | null;
    requestor: { firstName: string; lastName: string } | null;
    target: { firstName: string; lastName: string } | null;
    requestorShiftDate: string | null;
    targetShiftDate: string | null;
  };

const STATUS_COLORS = {
  pending: "warning",
  approved: "default",
  denied: "destructive",
  cancelled: "outline",
} as const;

/** A practice-seeded swap carries the "[PRACTICE]" marker in its notes. */
export const isPracticeSwap = (req: Pick<SwapRow, "notes">): boolean =>
  isPracticeText(req.notes);

export function SwapTable<T extends SwapRow>({
  rows,
  saving,
  onReview,
  onDeny,
}: {
  rows: T[];
  saving: boolean;
  onReview: (row: T) => void;
  onDeny: (row: T) => void;
}) {
  return (
    <ListTable>
      <ListHeader>
        <ListHead className="w-[22%] lg:w-[20%]">Gives Up</ListHead>
        <ListHead className="w-[22%] lg:w-[20%]">Swaps With</ListHead>
        <ListHead wide>Notes</ListHead>
        <ListHead className="lg:w-[25%]">Status</ListHead>
        <ListHead className="w-30">
          <span className="sr-only">Actions</span>
        </ListHead>
      </ListHeader>
      <ListBody>
        {rows.map((req) => {
          const practice = isPracticeSwap(req);
          const { standing, text } = swapStanding(req, "manager");
          // Said by the badge when a nurse declined.
          const reason =
            standing === "stopped"
              ? req.stopped
              : text.endsWith(" declined")
                ? null
                : denialText(req);
          const name = `${req.requestor?.firstName} ${req.requestor?.lastName}`;
          const ready = standing === "ready";
          return (
            <ListRow
              key={req.id}
              className={
                practice ? "bg-amber-50 dark:bg-amber-950/20" : undefined
              }
            >
              <ListCell on="who">
                {name} {practice && <PracticeBadge />}
                <div className="text-xs leading-4 font-normal text-muted-foreground">
                  {req.requestorShiftDate
                    ? formatDay(req.requestorShiftDate)
                    : SHIFT_GONE}
                </div>
              </ListCell>
              <ListCell on="what">
                <span className="text-muted-foreground md:hidden">With </span>
                <div className="leading-[1.1rem] max-md:inline">
                  {req.target
                    ? `${req.target.firstName} ${req.target.lastName}`
                    : "Open request"}
                </div>
                {(req.targetShiftDate || req.targetAssignmentId) && (
                  <div className="text-xs leading-4 text-muted-foreground max-md:inline max-md:before:content-['_·_']">
                    {req.targetShiftDate
                      ? formatDay(req.targetShiftDate)
                      : SHIFT_GONE}
                  </div>
                )}
              </ListCell>
              <ListCell on="detail" wide>
                <WrappedText text={stripPracticeMarker(req.notes)} />
              </ListCell>
              <StatusCell
                label={text}
                variant={
                  standing === "waiting" || standing === "stopped"
                    ? "outline"
                    : STATUS_COLORS[req.status]
                }
                note={reason}
              />
              <ListCell on="actions">
                <RowActions
                  of={name}
                  // One that cannot go ahead can only be denied.
                  primary={
                    ready || standing === "waiting"
                      ? {
                          label: ready ? "Approve" : "Review",
                          variant: ready ? "default" : "outline",
                          disabled: saving,
                          onClick: () => onReview(req),
                        }
                      : undefined
                  }
                  more={
                    req.status === "pending"
                      ? [
                          {
                            label: "Deny",
                            destructive: true,
                            disabled: saving,
                            onClick: () => onDeny(req),
                          },
                        ]
                      : []
                  }
                  history={{
                    entityId: req.id,
                    entityType: "swap_request",
                    title: "Swap Request History",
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
