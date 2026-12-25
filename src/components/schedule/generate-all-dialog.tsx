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
  CONFIRM_BODY,
  CONFIRM_TITLE,
  assignmentsText,
  closesRequestsText,
  type ConfirmLine,
} from "@/lib/scenarios/generate-all-confirm";

/**
 * Asked before "Generate all units for these dates" when a unit already has
 * assignments: the run replaces each listed unit's schedule, hand changes and
 * an applied variant included. Used by the schedule page and the variants page.
 */
export function GenerateAllDialog({
  open,
  lines,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  lines: ConfirmLine[];
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const closes = closesRequestsText(lines);
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onCancel()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{CONFIRM_TITLE}</DialogTitle>
          <DialogDescription asChild>
            <div>
              <ul className="mb-3 list-disc space-y-1 pl-5 text-foreground">
                {lines.map((l, i) => (
                  <li key={`${l.name}-${i}`}>
                    {l.name} ({assignmentsText(l.assignmentCount)})
                  </li>
                ))}
              </ul>
              <p>{CONFIRM_BODY}</p>
              {closes && <p className="mt-2">{closes}</p>}
            </div>
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button onClick={onConfirm}>Generate all units</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
