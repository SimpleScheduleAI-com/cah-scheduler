"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

/** What cancelling does, one line each: the rules of `cancelLeave`. */
export const cancelLeaveEffects = (name: string): string[] => [
  `Shifts this leave took ${name} off, still without cover: ${name} is put back, and the request for cover is closed.`,
  "Shifts somebody else already covers: they stay with that person.",
  `Shifts ${name} can no longer work (rest, hours, other work): they still need cover.`,
  `Shifts that are over do not change. ${name} gets one message with the result.`,
];

/**
 * Asks why an approved leave is cancelled, and says what will happen. Give it a
 * `key` per leave, so that each one starts with an empty reason.
 */
export function CancelLeaveDialog({
  staffName,
  dates,
  saving,
  error,
  onCancel,
  onConfirm,
}: {
  staffName: string;
  dates: string;
  saving: boolean;
  /** Why the server refused; shown above the buttons. */
  error: string | null;
  onCancel: () => void;
  onConfirm: (reason: string) => void;
}) {
  const [reason, setReason] = useState("");
  const trimmed = reason.trim();
  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onCancel()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Cancel leave</DialogTitle>
          <DialogDescription>
            {staffName}, {dates}. This cannot be undone; a new leave can be
            entered.
          </DialogDescription>
        </DialogHeader>
        <ul className="list-disc space-y-1 pl-5 text-sm">
          {cancelLeaveEffects(staffName).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        <div className="space-y-2">
          <Label htmlFor="cancel-leave-reason">Reason</Label>
          <Textarea
            id="cancel-leave-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={`${staffName} reads this`}
            rows={2}
          />
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onCancel} disabled={saving}>
            Keep the leave
          </Button>
          <Button
            variant="destructive"
            onClick={() => onConfirm(trimmed)}
            disabled={!trimmed || saving}
          >
            {saving ? "Saving…" : "Cancel leave"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
