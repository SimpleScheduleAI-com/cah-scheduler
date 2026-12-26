"use client";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { ClosesRequests } from "@/components/schedule/closes-requests";
import {
  REPLACE_DRAFT_BODY,
  REPLACE_DRAFT_TITLE,
  assignmentsText,
  closesRequestsLines,
  type WaitingRequests,
} from "@/lib/scenarios/generate-all-confirm";

/**
 * Asked before "Generate Schedule" on the schedule page when the draft already
 * has people on it, or requests waiting on it: one press now starts the run
 * (1.38.0), and the run replaces and closes them. The options made before can be opened instead.
 */
export function ReplaceDraftDialog({
  open,
  assignmentCount,
  waitingRequests,
  onCancel,
  onSeeOptions,
  onConfirm,
}: {
  open: boolean;
  assignmentCount: number;
  /** Requests still waiting on the draft. */
  waitingRequests?: WaitingRequests;
  onCancel: () => void;
  onSeeOptions: () => void;
  onConfirm: () => void;
}) {
  const closes = closesRequestsLines([{ waitingRequests }]);
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onCancel()}>
      {/* Wide enough for the three buttons side by side (1.41.9). */}
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{REPLACE_DRAFT_TITLE}</DialogTitle>
          <DialogDescription asChild>
            <div className="space-y-2">
              {assignmentCount > 0 && (
                <p>
                  This draft has {assignmentsText(assignmentCount)}.{" "}
                  {REPLACE_DRAFT_BODY}
                </p>
              )}
              <ClosesRequests lines={closes} />
            </div>
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="outline" onClick={onSeeOptions}>
            See the options already made
          </Button>
          <Button onClick={onConfirm}>Generate again</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
