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
import {
  REPLACE_DRAFT_BODY,
  REPLACE_DRAFT_TITLE,
  assignmentsText,
} from "@/lib/scenarios/generate-all-confirm";

/**
 * Asked before "Generate Schedule" on the schedule page when the draft already
 * has people on it: one press now starts the run (1.38.0), and the run replaces
 * them. The options made before can be opened instead.
 */
export function ReplaceDraftDialog({
  open,
  assignmentCount,
  onCancel,
  onSeeOptions,
  onConfirm,
}: {
  open: boolean;
  assignmentCount: number;
  onCancel: () => void;
  onSeeOptions: () => void;
  onConfirm: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onCancel()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{REPLACE_DRAFT_TITLE}</DialogTitle>
          <DialogDescription>
            This draft has {assignmentsText(assignmentCount)}.{" "}
            {REPLACE_DRAFT_BODY}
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
