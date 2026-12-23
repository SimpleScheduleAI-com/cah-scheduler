/**
 * What a page may say about an error: a sentence for the manager. The error
 * itself goes to the server log only.
 */
export function plainError(
  where: string,
  err: unknown,
  sentence: string,
): string {
  console.error(where, err);
  return sentence;
}

/** "Error: …", "TypeError: …": how a caught error reads as text. */
const RAW = /^\w*Error\b/;

/**
 * The same for a text that was stored: a raw error becomes `sentence`, a plain
 * one stays. For the generation jobs, which store why they failed.
 */
export function plainStoredError(
  stored: string | null,
  sentence: string,
): string | null {
  return stored !== null && RAW.test(stored) ? sentence : stored;
}

export const GENERATION_FAILED =
  "The schedule could not be generated. Nothing was changed. Generate again.";
