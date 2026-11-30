import { db } from "@/db";
import { scenario, shift, staff } from "@/db/schema";
import { eq, inArray } from "drizzle-orm";
import { NextResponse } from "next/server";
import {
  SCENARIO_NAMES,
  costDifferenceFromBalanced,
  withSameAsBalanced,
} from "@/lib/scenarios/variants";
import { scheduleCost } from "@/lib/cost/schedule-cost";
import {
  compareWithBalanced,
  variantFacts,
  type SnapshotRow,
  type VariantFacts,
} from "@/lib/scenarios/variant-facts";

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

  // The plain facts of each snapshot (overtime, agency, float, weekend spread):
  // the shift dates of the schedules in the result and the staff in any
  // snapshot, each read once for the whole request.
  const scheduleIds = [...new Set(rows.map((r) => r.scheduleId))];
  const shiftDate = new Map<string, string>();
  if (scheduleIds.length > 0)
    for (const s of db
      .select({ id: shift.id, date: shift.date })
      .from(shift)
      .where(inArray(shift.scheduleId, scheduleIds))
      .all())
      shiftDate.set(s.id, s.date);
  const staffIds = [
    ...new Set(
      rows.flatMap((r) => (r.assignmentSnapshot ?? []).map((p) => p.staffId)),
    ),
  ];
  const staffFacts = new Map<
    string,
    { employmentType: string; weekendExempt: boolean }
  >();
  if (staffIds.length > 0)
    for (const s of db
      .select({
        id: staff.id,
        employmentType: staff.employmentType,
        weekendExempt: staff.weekendExempt,
      })
      .from(staff)
      .where(inArray(staff.id, staffIds))
      .all())
      staffFacts.set(s.id, s);
  const factsOf = new Map<string, VariantFacts>(
    rows.map((r) => [
      r.id,
      variantFacts(
        (r.assignmentSnapshot ?? []) as SnapshotRow[],
        shiftDate,
        staffFacts,
      ),
    ]),
  );
  const balancedFacts = new Map(
    rows
      .filter((r) => r.name === SCENARIO_NAMES.balanced)
      .map((r) => [r.scheduleId, factsOf.get(r.id)!]),
  );

  return NextResponse.json(
    withCost.map(({ row, cost }) => {
      const costDifference =
        row.name === SCENARIO_NAMES.balanced
          ? null
          : costDifferenceFromBalanced(
              !row.sameAsBalanced,
              cost,
              balancedCost.get(row.scheduleId) ?? null,
            );
      const balanced = balancedFacts.get(row.scheduleId);
      const offered =
        row.name !== SCENARIO_NAMES.balanced && !row.sameAsBalanced;
      // `...row` carries the stored verdict: `offered` and `notOfferedReason`
      // (null on Balanced and on rows stored before the verdict was written).
      return {
        ...row,
        estimatedCost: {
          total: cost.total,
          overtimePremium: cost.overtimePremium,
          uncosted: cost.uncosted,
        },
        scheduleCostNow: costNow(row.scheduleId),
        costDifferenceFromBalanced: costDifference,
        facts: factsOf.get(row.id)!,
        comparison:
          offered && balanced
            ? compareWithBalanced(
                factsOf.get(row.id)!,
                balanced,
                costDifference,
              )
            : null,
      };
    }),
  );
}
