/** Money is shown in whole dollars with thousands separators: $12,480. */
const DOLLARS = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});

const RATE = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatDollars(n: number): string {
  return DOLLARS.format(n);
}

/** An hourly rate, with cents: $42.50. */
export function formatRate(n: number): string {
  return RATE.format(n);
}

/** The line every screen that shows labour cost carries. */
export const ESTIMATE_LINE =
  "Estimate: base pay and overtime only. Shift differentials and benefits are not included.";

/** The note shown whenever some staff have no hourly rate. */
export function missingRateNote(staffCount: number, hours: number): string {
  const h = Math.round(hours * 10) / 10;
  return staffCount === 1
    ? `1 staff has no hourly rate: ${h} h not costed.`
    : `${staffCount} staff have no hourly rate: ${h} h not costed.`;
}

/**
 * The second cost line of an offered variant's card, from its difference to
 * Balanced in dollars. Whole dollars: a difference that rounds to $0 reads as
 * the same cost. Null (no line) when there is no difference to show.
 */
export function costDifferenceLine(diff: number | null): string | null {
  if (diff === null || !Number.isFinite(diff)) return null;
  const whole = Math.round(Math.abs(diff));
  if (whole === 0) return "Same cost as Balanced";
  return diff < 0
    ? `${formatDollars(whole)} less than Balanced`
    : `${formatDollars(whole)} more than Balanced`;
}

/**
 * The first cost line of a variant card. When nothing is costed and something
 * is uncosted there is no dollar figure to show (never $0 as if it were known).
 */
export function estimatedCostLine(cost: {
  total: number;
  uncosted: { staffCount: number; hours: number };
}): string {
  if (cost.total === 0 && cost.uncosted.hours > 0)
    return "Estimated cost: add hourly rates on the Staff page";
  return `Estimated cost ${formatDollars(cost.total)}`;
}
