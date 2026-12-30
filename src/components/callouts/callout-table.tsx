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
  TwoLines,
} from "@/components/ui/list-table";
import { RowActions } from "@/components/ui/row-actions";
import { calloutAnswer } from "@/lib/callout/callout-counts";
import { dayInList, formatStamp } from "@/lib/date/display";
import { hospitalToday } from "@/lib/date/hospital-time";
import { stripPracticeMarker } from "@/lib/onboarding/practice-marker";

export type CalloutRow = Parameters<typeof calloutAnswer>[0] & {
  id: string;
  reason: string;
  reasonDetail: string | null;
  calledOutAt: string;
  staffFirstName: string;
  staffLastName: string;
  shiftDate: string | null;
  shiftName: string | null;
  scheduleArchived: boolean;
  /** False: its schedule was archived or replaced, so it waits for nobody. */
  counted?: boolean;
  /** Not counted, but over: who covered it can still be recorded. */
  canRecord?: boolean;
};

export const CALLOUT_REASON_LABELS: Record<string, string> = {
  sick: "Sick",
  family_emergency: "Family Emergency",
  personal: "Personal",
  no_show: "No Show",
  other: "Other",
};

export function CalloutTable<T extends CalloutRow>({
  rows,
  isPractice,
  onFind,
  onClose,
  onView,
}: {
  rows: T[];
  isPractice: (row: T) => boolean;
  onFind: (row: T) => void;
  onClose: (row: T) => void;
  onView: (row: T) => void;
}) {
  const today = hospitalToday();
  return (
    <ListTable>
      <ListHeader>
        <ListHead className="w-[24%] lg:w-[17%]">Staff</ListHead>
        <ListHead className="w-[22%] lg:w-[19%]">Shift</ListHead>
        <ListHead wide>Reason, Called Out</ListHead>
        <ListHead>Status</ListHead>
        <ListHead className="w-31 lg:w-44">
          <span className="sr-only">Actions</span>
        </ListHead>
      </ListHeader>
      <ListBody>
        {rows.map((c) => {
          const practice = isPractice(c);
          const answer = calloutAnswer(c);
          const name = `${c.staffFirstName} ${c.staffLastName}`;
          const canFill = c.counted !== false || c.canRecord === true;
          return (
            <ListRow
              key={c.id}
              className={
                practice ? "bg-amber-50 dark:bg-amber-950/20" : undefined
              }
            >
              <ListCell on="who">
                {name} {practice && <PracticeBadge />}
              </ListCell>
              <ListCell on="what">
                <TwoLines
                  main={c.shiftDate ? dayInList(c.shiftDate, today) : "—"}
                  sub={c.shiftName}
                />
              </ListCell>
              <ListCell on="detail" wide>
                <WrappedText
                  className="text-inherit"
                  text={[
                    CALLOUT_REASON_LABELS[c.reason] ?? c.reason,
                    stripPracticeMarker(c.reasonDetail),
                  ]
                    .filter(Boolean)
                    .join(": ")}
                />
                <div
                  title={formatStamp(c.calledOutAt)}
                  className="text-xs leading-4 text-muted-foreground max-md:hidden"
                >
                  {formatStamp(c.calledOutAt, "MMM d, h:mm a")}
                </div>
              </ListCell>
              <StatusCell
                label={answer.label}
                variant={answer.variant}
                note={[
                  answer.line,
                  c.scheduleArchived
                    ? "Archived schedule, not counted"
                    : c.counted === false &&
                      "Another schedule replaced this one, not counted",
                ]
                  .filter(Boolean)
                  .join(". ")}
              />
              <ListCell on="actions">
                <RowActions
                  of={name}
                  primary={
                    c.status === "open" && canFill
                      ? {
                          label: "Find Replacement",
                          short: "Find",
                          onClick: () => onFind(c),
                        }
                      : {
                          label: "View",
                          variant: "outline",
                          onClick: () => onView(c),
                        }
                  }
                  more={
                    c.status === "open"
                      ? [
                          {
                            label: "Close without a replacement",
                            onClick: () => onClose(c),
                          },
                          ...(canFill
                            ? [{ label: "View", onClick: () => onView(c) }]
                            : []),
                        ]
                      : []
                  }
                  history={{
                    entityId: c.id,
                    entityType: "callout",
                    title: "Callout History",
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
