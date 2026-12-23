/**
 * Why the requests of a schedule were closed when it was written again. Stored on
 * each request and shown on its page, so it is in a file without the database.
 */
export const GENERATED_AGAIN = "The schedule was generated again";
export const OPTION_APPLIED = "Another option was applied to the schedule";

export type ReplaceReason = typeof GENERATED_AGAIN | typeof OPTION_APPLIED;

/** The stored note when it is one of these reasons; null for any other note. */
export function replaceReasonOf(
  note: string | null | undefined,
): ReplaceReason | null {
  return note === GENERATED_AGAIN || note === OPTION_APPLIED ? note : null;
}
