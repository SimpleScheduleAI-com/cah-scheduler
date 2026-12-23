/**
 * The dollar cells of the leader summary. Work without a pay rate is shown as
 * hours with no rate, never as "none" or $0, and a sum that leaves such work
 * out says so on the same line. No database: the page uses it.
 */
import { formatDollars } from "@/lib/cost/format";
import type { LeaderCost } from "@/lib/leader/leader-summary";

export type LeaderCostPart =
  "staffRegular" | "staffOvertime" | "agency" | "total";

type Costed = {
  cost: Pick<LeaderCost, LeaderCostPart | "noRate">;
};

/** A sum above zero that rounds to $0 must not read as nothing. */
const dollars = (n: number) =>
  Math.round(n) === 0 ? "under $1" : formatDollars(n);

export function leaderCostText({ cost }: Costed, part: LeaderCostPart): string {
  const { staffHours, staffOvertimeHours, agencyHours } = cost.noRate;
  const without = staffHours + agencyHours > 0;
  if (cost.total === 0 && !without) return "—";

  if (part === "total") {
    const hours = [
      [staffHours, "staff"],
      [agencyHours, "agency"],
    ]
      .filter(([h]) => Number(h) > 0)
      .map(([h, who]) => `${h} ${who} ${h === 1 ? "hour" : "hours"}`)
      .join(" and ");
    if (cost.total === 0) return `Pay rates not set (${hours})`;
    return without
      ? `${dollars(cost.total)} (does not include ${hours} with no rate)`
      : dollars(cost.total);
  }

  const noRate = {
    staffRegular: staffHours,
    staffOvertime: staffOvertimeHours,
    agency: agencyHours,
  }[part];
  const amount = cost[part];
  if (amount === 0) return noRate > 0 ? `${noRate} h, rate not set` : "none";
  return noRate > 0
    ? `${dollars(amount)}, plus ${noRate} h with no rate`
    : dollars(amount);
}
