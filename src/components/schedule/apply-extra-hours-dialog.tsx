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
 * The Apply window, for an option that needs no reason: shown when it gives nurses
 * more hours past contract than Fairness Optimized does (1.41.0), whom it names,
 * and when applying closes requests that still wait on the schedule (1.41.7).
 * An option that also takes a nurse below contract asks in
 * `ChangeReasonDialog`, with both notes in it.
 */
export function ApplyExtraHoursDialog({
  optionName,
  note,
  closes,
  onCancel,
  onConfirm,
}: {
  /** The option asked about; null: the window is closed. */
  optionName: string | null;
  note: NursesNote | null;
  /** `closesRequestsLines`: null when no request is waiting. */
  closes: string[] | null;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Dialog
      open={optionName !== null}
      onOpenChange={(next) => !next && onCancel()}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Apply {optionName}</DialogTitle>
          <DialogDescription>
            {note
              ? "The app does not know whether a nurse wants extra hours: ask before you post the schedule."
              : "This replaces the shifts on the schedule now."}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2 text-sm">
          <NursesNoteText note={note} />
          <ClosesRequests lines={closes} />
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
