"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { denySwapText, type SwapNurse } from "@/lib/swap/window-words";

interface DenySwapFormProps {
  requester: SwapNurse;
  /** Null for an open request. */
  colleague: SwapNurse | null;
  saving: boolean;
  /** Why the server refused; shown above the buttons. */
  error: string | null;
  onCancel: () => void;
  onConfirm: (reason: string) => void;
}

/** The window's content, so that it can be tested without a window. */
export function DenySwapForm({
  requester,
  colleague,
  saving,
  error,
  onCancel,
  onConfirm,
}: DenySwapFormProps) {
  const [reason, setReason] = useState("");
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        {denySwapText({ requester, colleague })}
      </p>
      <div>
        <Label htmlFor="swap-denial-reason">Reason (optional)</Label>
        <Textarea
          id="swap-denial-reason"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          rows={3}
          className="mt-1"
        />
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button
          variant="destructive"
          onClick={() => onConfirm(reason.trim())}
          disabled={saving}
        >
          {saving ? "Saving…" : "Confirm Denial"}
        </Button>
      </div>
    </div>
  );
}

/** Asks before a swap is denied. Mount it per request, so each starts empty. */
export function DenySwapDialog(props: DenySwapFormProps) {
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && !props.saving && props.onCancel()}
    >
      <DialogContent className="sm:max-w-md" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>Deny Swap Request</DialogTitle>
        </DialogHeader>
        <DenySwapForm {...props} />
      </DialogContent>
    </Dialog>
  );
}
