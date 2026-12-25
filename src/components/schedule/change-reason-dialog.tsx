"use client";

import { useEffect, useState, type ReactNode } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { APPLY_REASON_MIN_CHARS } from "@/lib/scenarios/variants";

/**
 * Reason prompt for changes to a PUBLISHED schedule.
 *
 * A published schedule is the version of record nurses have seen. Hand changes
 * after that are amendments — allowed, but each one must be explained. The
 * reason goes into the audit trail and, for assign/remove, is shown to the
 * affected nurse in their notification. Unpublish is the wholesale-rework path
 * and withdraws the schedule from everyone, so it needs a reason too.
 * Publishing a schedule that still has open staffing gaps is the fourth case:
 * the gaps are listed (children) and the reason is recorded with them.
 * Applying a Cost Optimized option that leaves nurses below contract with
 * fewer hours (1.28.0) is the fifth: the nurses are listed (children), and the
 * reason must be at least APPLY_REASON_MIN_CHARS characters, as the server
 * checks.
 */
export type ChangeReasonMode =
  | "assign"
  | "remove"
  | "unpublish"
  | "publish_with_gaps"
  | "apply_contract_cuts";

const COPY: Record<
  ChangeReasonMode,
  {
    title: string;
    description: string;
    confirm: string;
    placeholder: string;
    /** The fewest characters the trimmed reason needs; 1 when not given. */
    minLength?: number;
  }
> = {
  assign: {
    title: "Add to a published schedule",
    description:
      "Nurses have already seen this schedule. The reason is recorded in the audit trail and shown to the nurse being added.",
    confirm: "Add and notify",
    placeholder: "e.g. Covering for approved leave; census up on the 17th",
  },
  remove: {
    title: "Remove from a published schedule",
    description:
      "Nurses have already seen this schedule. The reason is recorded in the audit trail and shown to the nurse being removed.",
    confirm: "Remove and notify",
    placeholder:
      "e.g. Low census release; moved to night shift at nurse's request",
  },
  unpublish: {
    title: "Unpublish this schedule?",
    description:
      "This withdraws the schedule from every nurse until it is published again, and re-publishing alerts all of them. For a one-person change, close this and edit the shift instead — that is recorded as an amendment. Unpublish only for wholesale rework.",
    confirm: "Unpublish",
    placeholder: "e.g. Regenerating after three new hires start on the 21st",
  },
  publish_with_gaps: {
    title: "Publish with open gaps",
    description:
      "These shifts will be posted as they are. Say why they cannot be filled; the reason is recorded in the audit trail.",
    confirm: "Publish",
    placeholder:
      "e.g. Four charge nurses on approved leave; no agency charge nurse available",
  },
  apply_contract_cuts: {
    title: "Apply Cost Optimized",
    description:
      "This schedule leaves the nurses listed here under contract hours, with fewer hours than Fairness Optimized gives them. Say why you are applying it; the reason is recorded in the change log.",
    confirm: "Apply",
    placeholder: "e.g. Over budget this quarter; hours made up next schedule",
    minLength: APPLY_REASON_MIN_CHARS,
  },
};

interface ChangeReasonDialogProps {
  open: boolean;
  mode: ChangeReasonMode;
  onCancel: () => void;
  onConfirm: (reason: string) => void | Promise<void>;
  /** Shown between the description and the reason field (e.g. the list of open gaps). */
  children?: ReactNode;
}

export function ChangeReasonDialog({
  open,
  mode,
  onCancel,
  onConfirm,
  children,
}: ChangeReasonDialogProps) {
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const copy = COPY[mode];

  // Fresh textarea each time the dialog opens.
  useEffect(() => {
    if (open) {
      setReason("");
      setSubmitting(false);
    }
  }, [open]);

  const trimmed = reason.trim();
  const minLength = copy.minLength ?? 1;
  const tooShort = trimmed.length < minLength;

  async function confirm() {
    if (tooShort || submitting) return;
    setSubmitting(true);
    try {
      await onConfirm(trimmed);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onCancel()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription>{copy.description}</DialogDescription>
        </DialogHeader>
        {children}
        <div className="space-y-2">
          <Label htmlFor="change-reason">Reason</Label>
          <Textarea
            id="change-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={copy.placeholder}
            rows={3}
            autoFocus
          />
          {minLength > 1 && tooShort && (
            <p className="text-xs text-muted-foreground">
              At least {minLength} characters.
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel} disabled={submitting}>
            Cancel
          </Button>
          <Button
            onClick={confirm}
            disabled={tooShort || submitting}
            variant={mode === "unpublish" ? "destructive" : "default"}
          >
            {submitting ? "Saving…" : copy.confirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
