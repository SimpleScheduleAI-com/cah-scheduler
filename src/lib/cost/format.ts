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

/** The line every screen that shows labor cost carries. */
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

/** What a dashboard cost figure shows for a unit or the hospital. */
export type CostFigure =
  { kind: "dash" } | { kind: "add-rates" } | { kind: "amount"; text: string };

/**
 * The figure a dashboard shows for a schedule's cost: a dash with no schedule
 * (or one with nothing in it); "add rates" when nothing is costed and something
 * is uncosted (never $0 as if it were known); "under $1" for a total that
 * rounds to $0; else whole dollars. Absent (undefined) reads like null.
 */
export function costFigure(
  cost:
    | {
        total: number;
        uncosted: { staffCount: number; hours: number };
      }
    | null
    | undefined,
): CostFigure {
  // An absent cost (a response without the field) reads like no schedule.
  if (cost == null) return { kind: "dash" };
  if (cost.total === 0 && (cost.uncosted?.hours ?? 0) > 0)
    return { kind: "add-rates" };
  if (cost.total === 0) return { kind: "dash" };
  // A total above zero that rounds to $0 must not read as nothing.
  if (Math.round(cost.total) === 0) return { kind: "amount", text: "under $1" };
  return { kind: "amount", text: formatDollars(cost.total) };
}

/** The line under a dashboard cost figure: the premium in whole dollars, or none. */
export function overtimePremiumLine(premium: number): string {
  const whole = Math.round(premium);
  return whole === 0
    ? "No overtime premium"
    : `${formatDollars(whole)} overtime premium`;
}

/**
 * What one shift would cost with one replacement candidate: `$504`, or
 * `$756 (8 h at overtime)` when part of it is beyond 40 hours, or `No rate` when
 * the candidate has no hourly rate (`estimatedCost` is null). Null (show
 * nothing) when the field is absent: a recommendation stored before the cost
 * was added must not claim the nurse has no rate.
 */
export function candidateCostLabel(c: {
  estimatedCost?: number | null;
  overtimeHours?: number;
}): string | null {
  if (c.estimatedCost === undefined) return null;
  if (c.estimatedCost === null) return "No rate";
  const overtime = c.overtimeHours ?? 0;
  if (overtime <= 0) return formatDollars(c.estimatedCost);
  const h = Math.round(overtime * 10) / 10;
  return `${formatDollars(c.estimatedCost)} (${h} h at overtime)`;
}
