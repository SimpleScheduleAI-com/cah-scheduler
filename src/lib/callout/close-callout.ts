/**
 * Closing a callout without a replacement (status "unfilled_approved"). The
 * reason is stored as the last of the callout's steps: there is no column for it.
 */
import type { EscalationStep } from "@/types/callout";

const CLOSED_STEP = "closed_without_replacement";

/** The reason that also puts the nurse back on her shift. */
export const LOGGED_BY_MISTAKE = "Logged by mistake";

export function isLoggedByMistake(reason: string): boolean {
  return (
    reason.trim().replace(/\.$/, "").toLowerCase() ===
    LOGGED_BY_MISTAKE.toLowerCase()
  );
}

/** Reasons offered with one tap; the manager can write another. */
export const CLOSE_REASONS = [
  "Covered by a nurse added by hand",
  "The shift runs short",
  LOGGED_BY_MISTAKE,
] as const;

export function withCloseReason(
  steps: EscalationStep[] | null | undefined,
  reason: string,
): EscalationStep[] {
  return [
    ...(steps ?? []),
    {
      step: CLOSED_STEP,
      attempted: true,
      result: reason,
      timestamp: new Date().toISOString(),
    },
  ];
}

/** Why it was closed; null for an open or filled one, and for an old record. */
export function closeReasonOf(
  steps: EscalationStep[] | null | undefined,
): string | null {
  return steps?.find((s) => s.step === CLOSED_STEP)?.result ?? null;
}

/** The steps tried to find somebody, without the closing one. */
export function searchSteps(
  steps: EscalationStep[] | null | undefined,
): EscalationStep[] {
  return (steps ?? []).filter((s) => s.step !== CLOSED_STEP);
}

/** The words for a callout's status. */
export const CALLOUT_STATUS_LABELS: Record<string, string> = {
  open: "Open",
  filled: "Filled",
  unfilled_approved: "Closed without a replacement",
};
