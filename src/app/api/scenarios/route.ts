import { db } from "@/db";
import {
  scenario,
  shift,
  shiftDefinition,
  staff,
  staffPreferences,
} from "@/db/schema";
import { eq, inArray } from "drizzle-orm";
import { NextResponse } from "next/server";
import {
  SCENARIO_NAMES,
  costDifferenceFromBalanced,
  withSameAsBalanced,
} from "@/lib/scenarios/variants";
import { scheduleCost } from "@/lib/cost/schedule-cost";
import type { Preferences } from "@/lib/scenarios/preference-misses";
import {
  variantChanges,
  type ShiftChange,
} from "@/lib/scenarios/variant-changes";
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

  // The plain facts of each snapshot (overtime, agency, float, weekend spread,
  // preferences not met): the shift dates and types of the schedules in the
  // result and the staff, with their preferences, in any snapshot, each read
  // once for the whole request.
  const scheduleIds = [...new Set(rows.map((r) => r.scheduleId))];
  const shiftInfo = new Map<
    string,
    { date: string; shiftType: string; shiftName: string }
  >();
  if (scheduleIds.length > 0)
    for (const s of db
      .select({
        id: shift.id,
        date: shift.date,
        shiftType: shiftDefinition.shiftType,
        shiftName: shiftDefinition.name,
      })
      .from(shift)
      .innerJoin(
        shiftDefinition,
        eq(shift.shiftDefinitionId, shiftDefinition.id),
      )
      .where(inArray(shift.scheduleId, scheduleIds))
      .all())
      shiftInfo.set(s.id, {
        date: s.date,
        shiftType: s.shiftType,
        shiftName: s.shiftName,
      });
  const staffIds = [
    ...new Set(
      rows.flatMap((r) => (r.assignmentSnapshot ?? []).map((p) => p.staffId)),
    ),
  ];
  const staffNames = new Map<string, string>();
  const staffFacts = new Map<
    string,
    {
      employmentType: string;
      weekendExempt: boolean;
      preferences: Preferences | null;
    }
  >();
  if (staffIds.length > 0) {
    const prefsOf = new Map(
      db
        .select()
        .from(staffPreferences)
        .where(inArray(staffPreferences.staffId, staffIds))
        .all()
        .map((p) => [p.staffId, p]),
    );
    for (const s of db
      .select({
        id: staff.id,
        firstName: staff.firstName,
        lastName: staff.lastName,
        employmentType: staff.employmentType,
        weekendExempt: staff.weekendExempt,
      })
      .from(staff)
      .where(inArray(staff.id, staffIds))
      .all()) {
      const pref = prefsOf.get(s.id);
      staffNames.set(s.id, `${s.firstName} ${s.lastName}`);
      staffFacts.set(s.id, {
        employmentType: s.employmentType,
        weekendExempt: s.weekendExempt,
        // The same defaults the scheduler reads a stored row with.
        preferences: pref
          ? {
              preferredShift: pref.preferredShift ?? "any",
              preferredDaysOff: (pref.preferredDaysOff as string[]) ?? [],
              avoidWeekends: pref.avoidWeekends ?? false,
            }
          : null,
      });
    }
  }
  const factsOf = new Map<string, VariantFacts>(
    rows.map((r) => [
      r.id,
      variantFacts(
        (r.assignmentSnapshot ?? []) as SnapshotRow[],
        shiftInfo,
        staffFacts,
      ),
    ]),
  );
  const balancedFacts = new Map(
    rows
      .filter((r) => r.name === SCENARIO_NAMES.balanced)
      .map((r) => [r.scheduleId, factsOf.get(r.id)!]),
  );
  const balancedRows = new Map(
    rows
      .filter((r) => r.name === SCENARIO_NAMES.balanced)
      .map((r) => [r.scheduleId, r.assignmentSnapshot ?? []]),
  );
  const balancedFairness = new Map(
    rows
      .filter((r) => r.name === SCENARIO_NAMES.balanced)
      .map((r) => [r.scheduleId, r.fairnessScore]),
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
      const changes: ShiftChange[] | null =
        offered && balancedRows.has(row.scheduleId)
          ? variantChanges(
              balancedRows.get(row.scheduleId)!,
              row.assignmentSnapshot ?? [],
              shiftInfo,
              (id) => staffNames.get(id) ?? "A nurse no longer on the roster",
            )
          : null;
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
        changes,
        comparison:
          offered && balanced
            ? compareWithBalanced(
                factsOf.get(row.id)!,
                balanced,
                costDifference,
                {
                  balanced: balancedFairness.get(row.scheduleId) ?? null,
                  variant: row.fairnessScore,
                },
              )
            : null,
      };
    }),
  );
}
