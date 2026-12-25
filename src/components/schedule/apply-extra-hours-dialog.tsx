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
import type { NursesNote } from "@/lib/scenarios/variant-wording";

/** Nurses past contract hours, by name (1.41.0): on a card and in the Apply window. */
export function NursesNoteText({ note }: { note: NursesNote | null }) {
  if (!note) return null;
  return (
    <div>
      <p>{note.heading}</p>
      <ul className="mt-0.5 max-h-60 space-y-0.5 overflow-y-auto text-xs">
        {note.lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Asked before applying a Cost option that gives nurses more hours past
 * contract than Fairness Optimized does (1.41.0): names them, needs no reason.
 * An option that also takes a nurse below contract asks in
 * `ChangeReasonDialog`, with this note in it.
 */
export function ApplyExtraHoursDialog({
  note,
  onCancel,
  onConfirm,
}: {
  /** Null: closed. */
  note: NursesNote | null;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Dialog open={note !== null} onOpenChange={(next) => !next && onCancel()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Apply Cost Optimized</DialogTitle>
          <DialogDescription>
            The app does not know whether a nurse wants extra hours: ask before
            you post the schedule.
          </DialogDescription>
        </DialogHeader>
        <div className="text-sm">
          <NursesNoteText note={note} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button onClick={onConfirm}>Apply</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
