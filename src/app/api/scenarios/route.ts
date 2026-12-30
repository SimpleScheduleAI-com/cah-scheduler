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
  costDifferenceFromFairness,
  withReference,
} from "@/lib/scenarios/variants";
import { scheduleCost } from "@/lib/cost/schedule-cost";
import type { Preferences } from "@/lib/scenarios/preference-misses";
import {
  variantChanges,
  type ShiftChange,
} from "@/lib/scenarios/variant-changes";
import { changedSinceMade } from "@/lib/scenarios/changed-since";
import { staffNamedInShare } from "@/lib/scenarios/fairness-order";
import {
  perDiemWeekendsOf,
  runsIntoNextOf,
} from "@/lib/scenarios/runs-into-next";
import { perDiemUse } from "@/lib/scenarios/per-diem-use";
import { buildSchedulerContext } from "@/lib/engine/scheduler";
import { optionFlagsOf } from "@/lib/scenarios/option-flags";
import {
  GONE_NURSE_NAME,
  alsoWorseLine,
  alsoWorseRows,
  perDiemLine,
  perDiemWeekendsLine,
  runsIntoNextLine,
} from "@/lib/scenarios/variant-wording";
import {
  compareWithFairness,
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

  // The reference of every row is its schedule's Fairness row; `legacy`,
  // `notOffered` and the pair counts are worked out from the stored rows on
  // every read, nothing about them is stored.
  const rows = withReference(scenarios);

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
  const fairnessRowOf = new Map(
    rows
      .filter((r) => r.name === SCENARIO_NAMES.fair)
      .map((r) => [r.scheduleId, r]),
  );
  const fairnessCost = new Map(
    withCost
      .filter((r) => r.row.name === SCENARIO_NAMES.fair)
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
  // The nurses a stored figure names (the most overtime, unmet preferences or
  // weekend shifts on one nurse, the longest run of weekends, the most
  // weekends worked, 1.28.0, the nurses a Cost option cuts below contract,
  // 1.41.0, those either option has past contract,
  // and, 1.33.0, those far from their fair number of weekends or not in the
  // weekend share), by row.
  const figureStaffIds = (r: (typeof rows)[number]): string[] => {
    const f = r.fairnessFigures;
    return f
      ? [
          ...f.mostOvertime.staffIds,
          ...f.mostUnmetPreferences.staffIds,
          ...f.mostWeekendShifts.staffIds,
          ...(f.weekendRuns?.longest.staffIds ?? []),
          ...(f.weekendLimit?.most.staffIds ?? []),
          ...(f.contractCuts?.map((c) => c.staffId) ?? []),
          ...(f.pastContract?.map((n) => n.staffId) ?? []),
          ...(f.extraHours?.nurses.map((n) => n.staffId) ?? []),
          ...staffNamedInShare(f.weekendShare, f.holidayShare),
        ]
      : [];
  };
  const staffIds = [
    ...new Set([
      ...rows.flatMap((r) =>
        (r.assignmentSnapshot ?? []).map((p) => p.staffId),
      ),
      ...rows.flatMap(figureStaffIds),
    ]),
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
  const fairnessFacts = new Map(
    rows
      .filter((r) => r.name === SCENARIO_NAMES.fair)
      .map((r) => [r.scheduleId, factsOf.get(r.id)!]),
  );
  const changedSince = new Map(
    scheduleIds.map((id) => [
      id,
      changedSinceMade(
        id,
        rows
          .filter((r) => r.scheduleId === id)
          .map((r) => ({
            createdAt: r.createdAt,
            history: r.fairnessFigures?.history,
          })),
      ),
    ]),
  );
  const nameOf = (id: string) => staffNames.get(id) ?? GONE_NURSE_NAME;
  const intoNext = new Map(scheduleIds.map((id) => [id, runsIntoNextOf(id)]));
  const datedRows = (r: (typeof rows)[number]) =>
    (r.assignmentSnapshot ?? []).flatMap((a) => {
      const date = shiftInfo.get(a.shiftId)?.date;
      return date ? [{ staffId: a.staffId, date }] : [];
    });
  /** With the next schedule as it is today, as on the schedule page. */
  const intoNextOf = (r: (typeof rows)[number]) =>
    intoNext.get(r.scheduleId)!(datedRows(r));
  // Only a schedule with a card has the two lines on per-diem nurses.
  const perDiemOf = new Map(
    [...new Set(rows.filter((r) => !r.legacy).map((r) => r.scheduleId))].map(
      (id) => {
        const context = buildSchedulerContext(id);
        return [id, { context, weekends: perDiemWeekendsOf(id, context) }];
      },
    ),
  );

  return NextResponse.json(
    withCost.map(({ row, cost }) => {
      // A Cost row of a schedule generated now that was offered is the only
      // row compared with the Fairness row: a Cost row that is not offered
      // holds the Fairness schedule, and a legacy schedule has no reference.
      const compared =
        row.name === SCENARIO_NAMES.cost && !row.notOffered && !row.legacy;
      const fair = fairnessRowOf.get(row.scheduleId);
      const costDifference = compared
        ? costDifferenceFromFairness(
            true,
            cost,
            fairnessCost.get(row.scheduleId) ?? null,
          )
        : null;
      const fairFacts = fairnessFacts.get(row.scheduleId);
      // Staff without a pay rate, now, in either of the two schedules compared.
      // The choice compared dollars only when every rate was on file; which way
      // it went is in the figures (`pickedOn`), or, for options stored before
      // 1.32.9, taken from this count.
      const fairCost = fairnessCost.get(row.scheduleId);
      const staffWithoutRate =
        row.name !== SCENARIO_NAMES.cost || row.legacy
          ? null
          : cost.uncosted.staffCount + (fairCost?.uncosted.staffCount ?? 0) ===
              0
            ? 0
            : scheduleCost(row.scheduleId, [
                ...(row.assignmentSnapshot ?? []),
                ...(fair?.assignmentSnapshot ?? []),
              ]).uncosted.staffCount;
      // `...row` carries the stored verdict (`offered`, `notOfferedReason`) and
      // the stored figures (`fairnessFigures`).
      const changes: ShiftChange[] | null =
        compared && fair
          ? variantChanges(
              fair.assignmentSnapshot ?? [],
              row.assignmentSnapshot ?? [],
              shiftInfo,
              nameOf,
            )
          : null;
      // Flags the order does not compare, by the schedule page's own rules.
      const runs = intoNextOf(row);
      const perDiem = perDiemOf.get(row.scheduleId);
      const flagsOf = compared && fair ? optionFlagsOf(row.scheduleId) : null;
      const alsoWorse = flagsOf && {
        cost: flagsOf(row.assignmentSnapshot ?? []),
        fairness: flagsOf(fair?.assignmentSnapshot ?? []),
        today: changedSince.get(row.scheduleId) ?? false,
      };
      const perDiemOfOption =
        perDiem && perDiemUse(row.assignmentSnapshot ?? [], perDiem.context);
      return {
        ...row,
        alsoWorseLine:
          alsoWorse &&
          alsoWorseLine(alsoWorse.cost, alsoWorse.fairness, alsoWorse.today),
        /** The same, as rows of the card's comparison. */
        alsoWorseRows: alsoWorse
          ? alsoWorseRows(alsoWorse.cost, alsoWorse.fairness, alsoWorse.today)
          : [],
        /** The figures are not today's any more: the card says so. */
        figuresChangedSince: changedSince.get(row.scheduleId) ?? false,
        runsIntoNextLine: runsIntoNextLine(runs),
        perDiemWeekendsLine: perDiemWeekendsLine(
          perDiem?.weekends(datedRows(row)) ?? [],
        ),
        perDiemLine: perDiemOfOption && perDiemLine(perDiemOfOption),
        perDiemNurses: perDiemOfOption?.nurses,
        estimatedCost: {
          total: cost.total,
          overtimePremium: cost.overtimePremium,
          uncosted: cost.uncosted,
        },
        scheduleCostNow: costNow(row.scheduleId),
        costDifferenceFromFairness: costDifference,
        staffWithoutRate,
        figureNames: Object.fromEntries(
          figureStaffIds(row).map((id) => [id, nameOf(id)]),
        ),
        facts: factsOf.get(row.id)!,
        changes,
        comparison:
          compared && fair && fairFacts
            ? {
                ...compareWithFairness(
                  factsOf.get(row.id)!,
                  fairFacts,
                  costDifference,
                  {
                    fairness: fair.fairnessFigures ?? null,
                    cost: row.fairnessFigures ?? null,
                  },
                ),
                ...(runs && {
                  runsIntoNext: {
                    cost: runs.nurses.length,
                    fairness: intoNextOf(fair)?.nurses.length ?? 0,
                    limit: runs.limit,
                  },
                }),
              }
            : null,
      };
    }),
  );
}
