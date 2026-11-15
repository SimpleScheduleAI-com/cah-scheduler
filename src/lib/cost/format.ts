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
