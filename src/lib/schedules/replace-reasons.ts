/**
 * Why the requests of a schedule were closed when it was written again. Stored on
 * each request and shown on its page, so it is in a file without the database.
 */
export const GENERATED_AGAIN = "The schedule was generated again";
/** "Generate all units" clears every unit's draft before it starts (1.40.1); a unit may then fail. */
export const DRAFT_CLEARED = "The schedule was cleared to be generated again";
export const OPTION_APPLIED = "Another option was applied to the schedule";

/** Why an open shift was closed when the nurse who left the place is back on it. */
const PUT_BACK = " was put back on the shift";
export const putBackReason = (name: string) => `${name}${PUT_BACK}`;
export const isPutBackReason = (note: string | null | undefined) =>
  note?.endsWith(PUT_BACK) ?? false;

/** Why a coverage request was closed when the leave behind it was cancelled. */
const LEAVE_CANCELLED = "'s leave was cancelled";
export const leaveCancelledReason = (name: string) =>
  `${name}${LEAVE_CANCELLED}`;
export const isLeaveCancelledReason = (note: string | null | undefined) =>
  note?.endsWith(LEAVE_CANCELLED) ?? false;

const NOT_A_DRAFT = "Only a draft schedule can take another option.";

/**
 * Why a saved option cannot be applied to a schedule with this status; null when
 * it can. Applying replaces every shift, so, like Generate, it is for drafts:
 * nurses rely on a posted schedule. The route and the page both ask here.
 */
export function applyRefusal(scheduleStatus: string): string | null {
  if (scheduleStatus === "draft") return null;
  return scheduleStatus === "published"
    ? `${NOT_A_DRAFT} Unpublish it first.`
    : NOT_A_DRAFT;
}

const REPLACE_REASONS = [
  GENERATED_AGAIN,
  DRAFT_CLEARED,
  OPTION_APPLIED,
] as const;
export type ReplaceReason = (typeof REPLACE_REASONS)[number];

/** The stored note when it is one of these reasons; null for any other note. */
export function replaceReasonOf(
  note: string | null | undefined,
): ReplaceReason | null {
  return REPLACE_REASONS.find((r) => r === note) ?? null;
}
