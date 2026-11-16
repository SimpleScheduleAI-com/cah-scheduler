/**
 * An hourly rate is optional. Blank means unknown (null): the hours of staff
 * with no rate are left out of every labour-cost figure and counted, never
 * guessed. One parser serves the staff form, the staff API and the import.
 */

export const MAX_HOURLY_RATE = 500;

export const HOURLY_RATE_ERROR = `Hourly rate must be a number between 0 and ${MAX_HOURLY_RATE}.`;

/** null for blank; a number 0..500 rounded to cents (text may carry a leading $ and thousands commas); otherwise an error message. */
export function parseHourlyRate(
  value: unknown,
): { ok: true; rate: number | null } | { ok: false; error: string } {
  if (value === null || value === undefined) return { ok: true, rate: null };
  let num: number;
  if (typeof value === "number") {
    num = value;
  } else if (typeof value === "string") {
    let text = value.trim();
    if (text === "") return { ok: true, rate: null };
    // Typed or pasted from a pay sheet: `$42.50`, `1,042.50`. Only a leading $,
    // spaces and thousands commas are dropped; anything else stays an error.
    if (text.startsWith("$")) text = text.slice(1).trim();
    if (/^\d{1,3}(,\d{3})+(\.\d*)?$/.test(text)) text = text.replace(/,/g, "");
    if (!/^(\d+\.?\d*|\.\d+)$/.test(text)) {
      return { ok: false, error: HOURLY_RATE_ERROR };
    }
    num = Number(text);
  } else {
    return { ok: false, error: HOURLY_RATE_ERROR };
  }
  if (!Number.isFinite(num) || num < 0 || num > MAX_HOURLY_RATE) {
    return { ok: false, error: HOURLY_RATE_ERROR };
  }
  return { ok: true, rate: Math.round((num + 1e-9) * 100) / 100 };
}
