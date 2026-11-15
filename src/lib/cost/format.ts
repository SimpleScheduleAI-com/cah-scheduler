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
