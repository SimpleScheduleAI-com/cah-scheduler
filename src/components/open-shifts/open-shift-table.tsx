"use client";

import { Badge } from "@/components/ui/badge";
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
import {
  openShiftStatusBadge,
  stillNeedsNurse,
} from "@/lib/coverage/open-shift-status";
import { coverageAnswer } from "@/lib/coverage/request-view";
import { dayInList } from "@/lib/date/display";
import { hospitalToday } from "@/lib/date/hospital-time";

export const OPEN_SHIFT_SOURCE_LABELS: Record<string, string> = {
  float: "Float Pool",
  per_diem: "PRN",
  overtime: "Extra Shift",
  agency: "Agency",
};

const PRIORITY_VARIANTS: Record<
  string,
  "default" | "secondary" | "destructive"
> = { low: "secondary", high: "default", urgent: "destructive" };

export type OpenShiftTableRow = Parameters<typeof openShiftStatusBadge>[0] & {
  id: string;
  priority: string;
  recommendations:
    | {
        staffId: string;
        staffName: string;
        source: string;
        reasons: string[];
      }[]
    | null;
  /** Not counted, but over: who covered it can still be recorded. */
  canRecord?: boolean;
  notChecked?: boolean;
  filledByName?: string | null;
  interests?: unknown[];
  shiftDate: string;
  shiftName: string;
  startTime: string;
  endTime: string;
  unit: string;
  originalStaffFirstName: string;
  originalStaffLastName: string;
};

export function OpenShiftTable<T extends OpenShiftTableRow>({
  rows,
  isPractice,
  onReview,
  onCancel,
}: {
  rows: T[];
  isPractice: (row: T) => boolean;
  onReview: (row: T) => void;
  onCancel: (row: T) => void;
}) {
  const today = hospitalToday();
  return (
    <ListTable>
      <ListHeader>
        <ListHead className="w-[24%] lg:w-[21%]">Shift</ListHead>
        <ListHead className="w-[20%] lg:w-[17%]">Original Staff</ListHead>
        <ListHead wide>Recommended or Assigned</ListHead>
        <ListHead className="lg:w-[22%]">Status</ListHead>
        <ListHead className="w-28">
          <span className="sr-only">Actions</span>
        </ListHead>
      </ListHeader>
      <ListBody>
        {rows.map((req) => {
          const practice = isPractice(req);
          const { candidate, line } = coverageAnswer(req);
          const badge = openShiftStatusBadge(req);
          const waits = stillNeedsNurse(req.status);
          const day = dayInList(req.shiftDate, today);
          const hands = req.interests?.length ?? 0;
          return (
            <ListRow
              key={req.id}
              className={
                practice ? "bg-amber-50 dark:bg-amber-950/20" : undefined
              }
            >
              <ListCell on="who">
                <div className="leading-[1.1rem]">
                  {day} {practice && <PracticeBadge />}
                </div>
                <div
                  title={`${req.shiftName}, ${req.startTime}–${req.endTime}`}
                  className="text-xs leading-4 font-normal text-muted-foreground max-md:hidden"
                >
                  {req.shiftName}, {req.unit}
                </div>
              </ListCell>
              <ListCell on="what">
                <span className="text-muted-foreground md:hidden">
                  {req.shiftName}, {req.unit}, for{" "}
                </span>
                {req.originalStaffFirstName} {req.originalStaffLastName}
              </ListCell>
              <ListCell on="detail" wide>
                {candidate ? (
                  <>
                    <div className="leading-[1.1rem]">
                      {candidate.staffName}
                      <span className="text-xs text-muted-foreground">
                        {" · "}
                        {OPEN_SHIFT_SOURCE_LABELS[candidate.source]}
                      </span>
                    </div>
                    <WrappedText
                      className="max-md:hidden"
                      text={candidate.reasons[0]}
                    />
                  </>
                ) : (
                  <WrappedText
                    text={line}
                    className={waits ? "text-amber-600" : undefined}
                  />
                )}
              </ListCell>
              <StatusCell
                label={badge.label}
                variant={badge.variant}
                note={badge.detail}
              >
                {PRIORITY_VARIANTS[req.priority] && (
                  <Badge
                    variant={PRIORITY_VARIANTS[req.priority]}
                    className="px-2"
                  >
                    {req.priority.charAt(0).toUpperCase() +
                      req.priority.slice(1)}
                  </Badge>
                )}
                {hands > 0 && (
                  <Badge variant="secondary" className="px-2">
                    🖐 {hands} volunteered
                  </Badge>
                )}
              </StatusCell>
              <ListCell on="actions">
                <RowActions
                  of={`${day}, ${req.shiftName}`}
                  // Also when nobody is listed: an agency can be asked.
                  // Not when its schedule is gone: it can only be cancelled.
                  primary={
                    waits && (req.counted !== false || req.canRecord)
                      ? { label: "Review", onClick: () => onReview(req) }
                      : undefined
                  }
                  more={
                    waits
                      ? [
                          {
                            label: "Cancel request",
                            destructive: true,
                            onClick: () => onCancel(req),
                          },
                        ]
                      : []
                  }
                  history={{
                    entityId: req.id,
                    entityType: "open_shift",
                    title: "Coverage Request History",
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
