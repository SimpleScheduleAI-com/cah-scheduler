"use client";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { LaborCostJson } from "@/lib/cost/labor-cost";
import {
  ESTIMATE_LINE,
  formatDollars,
  missingRateNote,
} from "@/lib/cost/format";
import { roleLabel } from "@/lib/staffing/labels";

const ROLES = ["RN", "LPN", "CNA"] as const;

/**
 * What a schedule costs, from the cost route's JSON (never computed here).
 * Shared by the schedule page and, later, the dashboard and analytics.
 */
export function LaborCostCard({
  cost,
  title = "Labor cost",
}: {
  cost: LaborCostJson;
  title?: string;
}) {
  const nothingAtAll = cost.costedHours === 0 && cost.uncosted.staffCount === 0;
  const nothingKnown = cost.costedHours === 0 && cost.uncosted.staffCount > 0;
  const byRole = ROLES.filter((r) => cost.byRole[r] > 0);

  return (
    <Card className="mb-6 gap-3 py-4" data-testid="labor-cost-card">
      <CardHeader className="px-4">
        <CardTitle className="text-sm">{title}</CardTitle>
      </CardHeader>
      <CardContent className="px-4 text-sm">
        {nothingAtAll ? (
          <p className="text-muted-foreground">No costed shifts yet.</p>
        ) : (
          <>
            {nothingKnown ? (
              <p className="text-muted-foreground">
                No cost can be shown yet: none of the scheduled staff has an
                hourly rate.
              </p>
            ) : (
              <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1">
                <dt className="font-medium">Total</dt>
                <dd className="font-semibold">{formatDollars(cost.total)}</dd>
                {/* Parts of the total, not additions to it: right under it, indented. */}
                <dt className="pl-4 text-muted-foreground">
                  of which per-diem
                </dt>
                <dd>{formatDollars(cost.byPayType.per_diem)}</dd>
                <dt className="pl-4 text-muted-foreground">of which agency</dt>
                <dd>{formatDollars(cost.byPayType.agency)}</dd>
                <dt className="text-muted-foreground">Straight time</dt>
                <dd>{formatDollars(cost.straightTime)}</dd>
                <dt className="text-muted-foreground">Overtime premium</dt>
                <dd>
                  {formatDollars(cost.overtimePremium)}
                  {cost.overtimeHours > 0 && (
                    <span className="ml-2 text-xs text-muted-foreground">
                      {cost.overtimeHours} h
                    </span>
                  )}
                </dd>
              </dl>
            )}
            {byRole.length > 0 && (
              <p className="mt-2 text-muted-foreground">
                By role:{" "}
                {byRole
                  .map(
                    (r) => `${roleLabel(r)} ${formatDollars(cost.byRole[r])}`,
                  )
                  .join(" · ")}
              </p>
            )}
            <p className="mt-2 text-xs text-muted-foreground">
              {ESTIMATE_LINE}
            </p>
            {cost.uncosted.staffCount > 0 && (
              <p className="mt-1 text-xs font-medium text-amber-700 dark:text-amber-400">
                {missingRateNote(cost.uncosted.staffCount, cost.uncosted.hours)}
              </p>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
