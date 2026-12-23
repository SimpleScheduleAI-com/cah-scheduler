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

/** Whole dollars. Never `$NaN` or `-$0`: a value that is not a number shows a dash. */
export function formatDollars(n: number): string {
  if (!Number.isFinite(n)) return "—";
  const text = DOLLARS.format(n);
  return text === "-$0" ? "$0" : text;
}

/** An hourly rate, with cents: $42.50. */
export function formatRate(n: number): string {
  return RATE.format(n);
}

/** The line every screen that shows labor cost carries. */
export const ESTIMATE_LINE =
  "Estimate: base pay, with overtime at 1.5× over 40 hours in a Monday–Sunday week. Shift differentials and benefits are not included.";

/** The note shown whenever some staff have no hourly rate. */
export function missingRateNote(staffCount: number, hours: number): string {
  const h = Math.round(hours * 10) / 10;
  return staffCount === 1
    ? `1 staff member has no hourly rate: ${h} h not costed.`
    : `${staffCount} staff have no hourly rate: ${h} h not costed.`;
}

/**
 * The second cost line of an offered Cost card, from its difference to
 * Fairness Optimized in dollars. Whole dollars: a difference that rounds to $0 reads as
 * the same cost. Null (no line) when there is no difference to show.
 */
export function costDifferenceLine(diff: number | null): string | null {
  if (diff === null || !Number.isFinite(diff)) return null;
  const whole = Math.round(Math.abs(diff));
  if (whole === 0) return "Same cost as Fairness Optimized";
  return diff < 0
    ? `${formatDollars(whole)} less than Fairness Optimized`
    : `${formatDollars(whole)} more than Fairness Optimized`;
}

/** A snapshot with no costed rows and no uncosted staff: an empty or legacy variant. */
function isEmptyCost(cost: {
  total: number;
  uncosted: { staffCount: number; hours: number };
}): boolean {
  return (
    cost.total === 0 &&
    cost.uncosted.staffCount === 0 &&
    cost.uncosted.hours === 0
  );
}

/**
 * The first cost line of a variant card: the cost of the schedule as it was
 * generated, at today's rates. When nothing is costed and something is
 * uncosted there is no dollar figure to show (never $0 as if it were known);
 * an empty or legacy snapshot shows a dash.
 */
export function estimatedCostLine(cost: {
  total: number;
  uncosted: { staffCount: number; hours: number };
}): string {
  if (cost.total === 0 && cost.uncosted.hours > 0)
    return "Estimated cost: add hourly rates on the Staff page";
  if (isEmptyCost(cost)) return "Estimated cost as generated —";
  return `Estimated cost as generated ${formatDollars(cost.total)}`;
}

/**
 * The second line of the active variant's card when the schedule has changed
 * since it was generated (a call-out filled, a hand change): what the schedule
 * costs now, when that differs from the variant's as-generated total by $1 or
 * more. Null when either side is missing or the snapshot is empty.
 */
export function scheduleNowLine(
  now:
    | { total: number; uncosted: { staffCount: number; hours: number } }
    | null
    | undefined,
  asGenerated: {
    total: number;
    uncosted: { staffCount: number; hours: number };
  },
): string | null {
  if (now == null || isEmptyCost(asGenerated)) return null;
  if (Math.abs(now.total - asGenerated.total) < 1) return null;
  return `The schedule now costs ${formatDollars(now.total)} (it has changed since it was generated).`;
}

/**
 * Under an OFFERED Cost card whose difference to Fairness Optimized is above zero:
 * the dollar check runs when a schedule is generated, and rates typed or
 * another unit generated since can leave the variant dearer. Null otherwise.
 */
export function costlierAtTodaysRatesLine(diff: number | null): string | null {
  if (diff === null || !Number.isFinite(diff)) return null;
  if (Math.round(diff) <= 0) return null;
  return "It costs more than Fairness Optimized at today's rates. Generate again to re-check.";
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

/**
 * The line under a dashboard cost figure: the premium in whole dollars, or
 * "No overtime premium". Null (no line) when the premium is zero but some hours
 * are uncosted (`uncostedHours`): those hours may be overtime, so none is not claimed.
 */
export function overtimePremiumLine(
  premium: number,
  uncostedHours = 0,
): string | null {
  const whole = Math.round(premium);
  if (whole !== 0) return `${formatDollars(whole)} overtime premium`;
  return uncostedHours > 0 ? null : "No overtime premium";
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
