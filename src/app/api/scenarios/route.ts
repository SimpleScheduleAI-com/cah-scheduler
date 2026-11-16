import { db } from "@/db";
import { scenario } from "@/db/schema";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import {
  SCENARIO_NAMES,
  costDifferenceFromBalanced,
  withSameAsBalanced,
} from "@/lib/scenarios/variants";
import { scheduleCost } from "@/lib/cost/schedule-cost";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const scheduleId = searchParams.get("scheduleId");

  const query = db.select().from(scenario);
  const scenarios = scheduleId
    ? query.where(eq(scenario.scheduleId, scheduleId)).all()
    : query.all();

  // `sameAsBalanced` is worked out from the stored snapshots on every read;
  // nothing about it is stored.
  const rows = withSameAsBalanced(scenarios);

  // The estimated cost of each stored snapshot, at today's rates, by the one
  // cost rule. This route is manager-only (not in NURSE_RULES).
  const withCost = rows.map((r) => ({
    row: r,
    cost: scheduleCost(r.scheduleId, r.assignmentSnapshot ?? []),
  }));
  // What each schedule costs NOW (its live assignments), once per schedule per
  // request: the stored snapshots are as generated, and the schedule may have
  // changed since (a call-out filled, a hand change).
  const nowBySchedule = new Map<
    string,
    { total: number; uncosted: { staffCount: number; hours: number } }
  >();
  const costNow = (id: string) => {
    let known = nowBySchedule.get(id);
    if (!known) {
      const c = scheduleCost(id);
      known = { total: c.total, uncosted: c.uncosted };
      nowBySchedule.set(id, known);
    }
    return known;
  };
  const balancedCost = new Map(
    withCost
      .filter((r) => r.row.name === SCENARIO_NAMES.balanced)
      .map((r) => [r.row.scheduleId, r.cost]),
  );

  return NextResponse.json(
    withCost.map(({ row, cost }) => ({
      ...row,
      estimatedCost: {
        total: cost.total,
        overtimePremium: cost.overtimePremium,
        uncosted: cost.uncosted,
      },
      scheduleCostNow: costNow(row.scheduleId),
      costDifferenceFromBalanced:
        row.name === SCENARIO_NAMES.balanced
          ? null
          : costDifferenceFromBalanced(
              !row.sameAsBalanced,
              cost,
              balancedCost.get(row.scheduleId) ?? null,
            ),
    })),
  );
}
