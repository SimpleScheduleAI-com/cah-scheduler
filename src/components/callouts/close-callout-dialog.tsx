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
import { CLOSE_REASONS, isLoggedByMistake } from "@/lib/callout/close-callout";

/** What closing does, for the reason chosen so far. */
export function closeEffect(
  staffName: string,
  reason: string,
  shiftOver = false,
): string {
  if (isLoggedByMistake(reason) && shiftOver)
    return `This shift is already over. ${staffName} is recorded as having worked it. If somebody was already put in this place, nothing changes and the app tells you.`;
  return isLoggedByMistake(reason)
    ? `${staffName} goes back on the shift, and the app stops asking for a replacement. If somebody was already put in this place, nothing changes and the app tells you.`
    : `The app stops asking for a replacement and adds nobody to the shift. ${staffName} stays marked as called out. The callout cannot be opened again.`;
}

/**
 * Asks why a callout is closed with nobody chosen, and says what closing does.
 * Give it a `key` per callout, so that each one starts with an empty reason.
 */
export function CloseCalloutDialog({
  staffName,
  shift,
  shiftOver,
  saving,
  error,
  onCancel,
  onConfirm,
}: {
  staffName: string;
  shift: string;
  shiftOver: boolean;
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
          <DialogTitle>Close without a replacement</DialogTitle>
          <DialogDescription>
            {staffName}, {shift}. {closeEffect(staffName, trimmed, shiftOver)}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Label htmlFor="close-reason">Reason</Label>
          <div className="flex flex-wrap gap-2">
            {CLOSE_REASONS.map((r) => (
              <Button
                key={r}
                type="button"
                size="sm"
                variant={trimmed === r ? "default" : "outline"}
                onClick={() => setReason(r)}
              >
                {r}
              </Button>
            ))}
          </div>
          <Textarea
            id="close-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Choose one above, or write your own"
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
            Go back
          </Button>
          <Button
            onClick={() => onConfirm(trimmed)}
            disabled={!trimmed || saving}
          >
            {saving ? "Saving…" : "Close callout"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
