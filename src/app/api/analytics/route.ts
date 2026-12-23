import { loadRealWork } from "@/lib/history/load-real-work";
import { NextResponse } from "next/server";
import { db } from "@/db";
import {
  assignment,
  shift,
  schedule,
  staff,
  callout,
  shiftDefinition,
  unit,
} from "@/db/schema";
import { sql, eq, and, desc, inArray, notInArray, ne } from "drizzle-orm";
import {
  loadStaffingInputs,
  needForShiftRow,
  WORKING_STATUS_EXCLUDED,
} from "@/lib/staffing/load";
import { computeCoverage } from "@/lib/staffing/coverage";
import { evaluateSchedule } from "@/lib/engine/rule-engine";
import { loadCurrentSchedule } from "@/lib/schedules/current-db";
import { matchUnitName } from "@/lib/units/names";
import { scheduleCost } from "@/lib/cost/schedule-cost";
import { getWeekStart } from "@/lib/date/week";
import { formatDateOnly } from "@/lib/date/display";
import {
  scaledWeekendLimit,
  weekendsByStaff,
} from "@/lib/engine/scheduler/weekends-worked";
import { buildSchedulerContext } from "@/lib/engine/scheduler";
import {
  countsTwelveMonths,
  holidayNumbers,
} from "@/lib/engine/scheduler/holiday-share";
import { weekendCounts } from "@/lib/engine/scheduler/weekend-fair-number";
import { isRegularStaff } from "@/lib/engine/scheduler/contract";
import { filledPercent } from "@/lib/staffing/percent";

/** The default schedule: a unit's current schedule, else the first unit's that has one. */
function defaultSchedule(unitParam: string | null) {
  const unitNames = db
    .select({ name: unit.name })
    .from(unit)
    .where(eq(unit.isActive, true))
    .all()
    .map((u) => u.name);
  if (unitNames.length <= 1) return loadCurrentSchedule(null);
  const asked = unitParam ? matchUnitName(unitParam, unitNames) : null;
  for (const name of asked ? [asked] : unitNames) {
    const current = loadCurrentSchedule(name);
    if (current) return current;
  }
  return null;
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const paramScheduleId = searchParams.get("scheduleId");
    const paramUnit = searchParams.get("unit");

    // Resolve target schedule — use explicit ID if provided, otherwise the
    // current schedule of the unit asked for (`unit`), or of the first unit that
    // has one when none is asked for (the page's picker changes it)
    const targetSchedule = paramScheduleId
      ? await db
          .select()
          .from(schedule)
          .where(eq(schedule.id, paramScheduleId))
          .limit(1)
          .then((r) => r[0] ?? null)
      : defaultSchedule(paramUnit);

    if (!targetSchedule) {
      return NextResponse.json({
        scheduleId: null,
        scheduleName: null,
        scheduleStartDate: null,
        scheduleEndDate: null,
        fillRateTrend: [],
        overtimeByStaff: [],
        calloutTrend: [],
        weekendDistribution: [],
        weekendsOverSixMonths: null,
        holidayBalance: [],
        costAnalysis: {
          total: 0,
          straightTime: 0,
          overtimePremium: 0,
          perDiem: 0,
          agency: 0,
          overtimeHours: 0,
          byRole: { RN: 0, LPN: 0, CNA: 0 },
          byWeek: [],
          uncosted: { staffCount: 0, hours: 0 },
        },
        staffWorkload: [],
        complianceMetrics: {
          hardViolations: 0,
          softViolations: 0,
          overtimeInstances: 0,
          unfilledShifts: 0,
        },
      });
    }

    const scheduleId = targetSchedule.id;

    // Schedule length in weeks (used for overtime threshold)
    const scheduleWeeks = Math.max(
      1,
      Math.round(
        (new Date(targetSchedule.endDate).getTime() -
          new Date(targetSchedule.startDate).getTime()) /
          (7 * 24 * 60 * 60 * 1000),
      ),
    );

    // Band and unit-floor numbers are loaded once (shared by fill rate + unfilled
    // shift calculations); need per shift comes from the one shared calculation.
    const staffingInputs = loadStaffingInputs();

    // ─── 1. Fill Rate Trend ───────────────────────────────────────────────────

    // Fetch all shifts with their definition info (unit + fallback required count)
    const shiftsWithData = await db
      .select({
        shiftId: shift.id,
        date: shift.date,
        shiftType: shiftDefinition.shiftType,
        requiredStaff: shift.requiredStaffCount,
        requiresChargeNurse: shift.requiresChargeNurse,
        acuityExtraStaff: shift.acuityExtraStaff,
        censusBandId: shift.censusBandId,
        acuityLevel: shift.acuityLevel,
        actualCensus: shift.actualCensus,
        defUnit: shiftDefinition.unit,
        defRequired: shiftDefinition.requiredStaffCount,
        defRequiresCharge: shiftDefinition.requiresChargeNurse,
        defCountsTowardStaffing: shiftDefinition.countsTowardStaffing,
      })
      .from(shift)
      .innerJoin(
        shiftDefinition,
        eq(shift.shiftDefinitionId, shiftDefinition.id),
      )
      .where(eq(shift.scheduleId, scheduleId));

    // Load working assignments per shift (exclude cancelled, swapped and
    // called_out). The staff role is needed because coverage is by role.
    const shiftIds = shiftsWithData.map((s) => s.shiftId);
    const activeAssignments =
      shiftIds.length > 0
        ? await db
            .select({ shiftId: assignment.shiftId, role: staff.role })
            .from(assignment)
            .innerJoin(staff, eq(assignment.staffId, staff.id))
            .where(
              and(
                inArray(assignment.shiftId, shiftIds),
                notInArray(assignment.status, [...WORKING_STATUS_EXCLUDED]),
              ),
            )
        : [];

    const rolesByShift = new Map<string, string[]>();
    for (const a of activeAssignments) {
      const list = rolesByShift.get(a.shiftId) ?? [];
      list.push(a.role);
      rolesByShift.set(a.shiftId, list);
    }

    // Need and coverage per shift. Shifts that do not count toward staffing
    // (e.g. on-call) are left out of fill rate and unfilled counts.
    const shiftCoverage = shiftsWithData
      .filter((s) => s.defCountsTowardStaffing)
      .map((s) => {
        const need = needForShiftRow(
          {
            shiftType: s.shiftType,
            unit: s.defUnit,
            requiredStaffCount: s.requiredStaff,
            defRequiredStaffCount: s.defRequired,
            acuityExtraStaff: s.acuityExtraStaff,
            censusBandId: s.censusBandId,
            acuityLevel: s.acuityLevel,
            actualCensus: s.actualCensus,
            requiresChargeNurse: s.requiresChargeNurse,
            defRequiresChargeNurse: s.defRequiresCharge,
          },
          staffingInputs,
        );
        const coverage = computeCoverage(
          rolesByShift.get(s.shiftId) ?? [],
          need,
        );
        return { date: s.date, need, coverage };
      });

    // Group by ISO week and calculate fill rate: places filled by the right
    // kind of person, over places needed.
    // Use Monday as week start (matching the assignment dialog and schedule grid display)
    const weeklyFillRate: { [key: string]: { total: number; filled: number } } =
      {};
    for (const s of shiftCoverage) {
      const weekKey = getWeekStart(s.date);

      if (!weeklyFillRate[weekKey])
        weeklyFillRate[weekKey] = { total: 0, filled: 0 };
      weeklyFillRate[weekKey].total += s.need.total;
      weeklyFillRate[weekKey].filled += s.need.total - s.coverage.shortTotal;
    }

    const fillRateTrend = Object.entries(weeklyFillRate)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([week, data]) => ({
        label: formatDateOnly(week),
        value: filledPercent(data.filled, data.total),
      }))
      .slice(0, 6);

    // ─── 2. Overtime by Staff (top 10) ────────────────────────────────────────

    const staffWithHours = await db
      .select({
        firstName: staff.firstName,
        lastName: staff.lastName,
        totalHours: sql<number>`sum(${shiftDefinition.durationHours})`,
      })
      .from(assignment)
      .innerJoin(staff, eq(assignment.staffId, staff.id))
      .innerJoin(shift, eq(assignment.shiftId, shift.id))
      .innerJoin(
        shiftDefinition,
        eq(shift.shiftDefinitionId, shiftDefinition.id),
      )
      .where(
        and(
          eq(shift.scheduleId, scheduleId),
          ne(assignment.status, "cancelled"),
          ne(assignment.status, "swapped"),
          ne(assignment.status, "called_out"),
        ),
      )
      .groupBy(assignment.staffId, staff.firstName, staff.lastName)
      .orderBy(desc(sql`sum(${shiftDefinition.durationHours})`))
      .limit(10);

    const overtimeThreshold = 40 * scheduleWeeks;
    const overtimeByStaff = staffWithHours.map((s) => {
      const overtimeHours = Math.max(0, s.totalHours - overtimeThreshold);
      return {
        label: `${s.firstName.substring(0, 1)}. ${s.lastName}`,
        value: Math.round(overtimeHours),
        color:
          overtimeHours > overtimeThreshold * 0.2
            ? "#ef4444"
            : overtimeHours > overtimeThreshold * 0.1
              ? "#f59e0b"
              : "#3B82F6",
      };
    });

    // ─── 3. Callout Trend — scoped to selected schedule ───────────────────────

    const callouts = await db
      .select({ date: shift.date })
      .from(callout)
      .innerJoin(shift, eq(callout.shiftId, shift.id))
      .where(eq(shift.scheduleId, scheduleId))
      .orderBy(desc(shift.date))
      .limit(100);

    const weeklyCallouts: { [key: string]: number } = {};
    for (const c of callouts) {
      const weekKey = getWeekStart(c.date);
      weeklyCallouts[weekKey] = (weeklyCallouts[weekKey] || 0) + 1;
    }

    const calloutTrend = Object.entries(weeklyCallouts)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([week, count]) => ({
        label: formatDateOnly(week),
        value: count,
      }))
      .slice(-4);

    // ─── 4. Weekend Distribution ──────────────────────────────────────────────
    // Weekends worked (a Saturday and its Sunday count as one, 1.26.0), per
    // nurse, the 15 with the most. Shifts the nurse works in another unit's
    // schedule inside these dates count when that schedule is the real one there
    // (loadRealWork, 1.34.2), as for the "Weekends Over the Limit" flag. A regular nurse held to the limit (not weekend-exempt) is red over
    // the unit's limit scaled to this schedule's length (scaledWeekendLimit,
    // the flag's and the builder's number), amber at it; everyone else blue.

    const period = {
      start: targetSchedule.startDate,
      end: targetSchedule.endDate,
    };
    const realWork = loadRealWork(targetSchedule);
    const weekendRows = db
      .select({
        staffId: assignment.staffId,
        date: shift.date,
        scheduleId: shift.scheduleId,
      })
      .from(assignment)
      .innerJoin(shift, eq(assignment.shiftId, shift.id))
      .where(
        and(
          sql`${shift.date} >= ${period.start}`,
          sql`${shift.date} <= ${period.end}`,
          notInArray(assignment.status, [...WORKING_STATUS_EXCLUDED]),
          sql`strftime('%w', ${shift.date}) IN ('0', '6')`,
        ),
      )
      .all()
      .filter((r) => realWork.counts(r));
    const unitRow = db
      .select({
        weekendShiftsRequired: unit.weekendShiftsRequired,
        schedulePeriodWeeks: unit.schedulePeriodWeeks,
      })
      .from(unit)
      .where(eq(unit.name, targetSchedule.unit))
      .get();
    const weekendLimit = scaledWeekendLimit(
      {
        weekendShiftsRequired: unitRow?.weekendShiftsRequired ?? 3,
        schedulePeriodWeeks: unitRow?.schedulePeriodWeeks ?? 6,
      },
      period,
    );
    const byNurse = weekendsByStaff(
      weekendRows.filter((r) => r.scheduleId === scheduleId),
      weekendRows.filter((r) => r.scheduleId !== scheduleId),
      period,
      () => true,
    );
    const people = byNurse.size
      ? db
          .select({
            id: staff.id,
            firstName: staff.firstName,
            lastName: staff.lastName,
            employmentType: staff.employmentType,
            weekendExempt: staff.weekendExempt,
          })
          .from(staff)
          .where(inArray(staff.id, [...byNurse.keys()]))
          .all()
      : [];
    const weekendDistribution = people
      .map((p) => ({ p, weekends: byNurse.get(p.id)?.all.size ?? 0 }))
      .sort(
        (a, b) =>
          b.weekends - a.weekends ||
          a.p.lastName.localeCompare(b.p.lastName) ||
          a.p.firstName.localeCompare(b.p.firstName),
      )
      .slice(0, 15)
      .map(({ p, weekends }) => {
        const held = isRegularStaff(p) && !p.weekendExempt;
        return {
          label: `${p.firstName.substring(0, 1)}. ${p.lastName}`,
          value: weekends,
          color:
            held && weekends > weekendLimit
              ? "#ef4444"
              : held && weekends === weekendLimit
                ? "#f59e0b"
                : "#3B82F6",
        };
      });

    // The same weekends beside the last six months, for the nurses who share
    // them, from the function the cards and the export use (1.35.0). Null
    // without an earlier schedule: the panel above says it all then.
    const context = buildSchedulerContext(scheduleId);
    const counts = weekendCounts(
      weekendRows.filter((r) => r.scheduleId === scheduleId),
      context,
    );
    const weekendsOverSixMonths =
      (context.fairnessHistory?.schedulesRead.length ?? 0) === 0
        ? null
        : [...counts].flatMap(([id, c]) => {
            const s = context.staffMap.get(id);
            return s && c.fairNumber !== null
              ? [{ name: `${s.firstName} ${s.lastName}`, ...c }]
              : [];
          });

    // ─── 5. Holidays over the last twelve months ─────────────────────────────
    // Every nurse in the holiday share, by the count the cards, the export and
    // the Holiday Fairness flag use (1.36.0). Null when none of them had one.
    const holidayRows = db
      .select({ staffId: assignment.staffId, date: shift.date })
      .from(assignment)
      .innerJoin(shift, eq(assignment.shiftId, shift.id))
      .where(
        and(
          eq(shift.scheduleId, scheduleId),
          notInArray(assignment.status, [...WORKING_STATUS_EXCLUDED]),
        ),
      )
      .all();
    const holidays = [...holidayNumbers(holidayRows, context)].flatMap(
      ([id, c]) => {
        const s = context.staffMap.get(id);
        return s && c.fairNumber !== null
          ? [{ name: `${s.firstName} ${s.lastName}`, ...c }]
          : [];
      },
    );
    const holidaysOverTwelveMonths = countsTwelveMonths(context)
      ? holidays
      : null;

    // ─── 6. Cost Analysis ─────────────────────────────────────────────────────
    // The one cost rule, applied to the selected schedule. Per-diem and agency
    // are those pay types' totals (each including its own overtime premium).
    const cost = scheduleCost(scheduleId);
    const costAnalysis = {
      total: cost.total,
      straightTime: cost.straightTime,
      overtimePremium: cost.overtimePremium,
      perDiem: cost.byPayType.per_diem,
      agency: cost.byPayType.agency,
      overtimeHours: cost.overtimeHours,
      byRole: cost.byRole,
      byWeek: cost.byWeek,
      uncosted: cost.uncosted,
    };

    // ─── 7. Staff Workload ────────────────────────────────────────────────────

    const staffWorkloadRows = await db
      .select({
        firstName: staff.firstName,
        lastName: staff.lastName,
        totalHours: sql<number>`sum(${shiftDefinition.durationHours})`,
      })
      .from(assignment)
      .innerJoin(staff, eq(assignment.staffId, staff.id))
      .innerJoin(shift, eq(assignment.shiftId, shift.id))
      .innerJoin(
        shiftDefinition,
        eq(shift.shiftDefinitionId, shiftDefinition.id),
      )
      .where(
        and(
          eq(shift.scheduleId, scheduleId),
          ne(assignment.status, "cancelled"),
          ne(assignment.status, "swapped"),
          ne(assignment.status, "called_out"),
        ),
      )
      .groupBy(staff.firstName, staff.lastName)
      .orderBy(desc(sql`sum(${shiftDefinition.durationHours})`))
      .limit(12);

    const staffWorkload = staffWorkloadRows.map((s) => ({
      label: `${s.firstName.substring(0, 1)}. ${s.lastName}`,
      value: Math.round(s.totalHours),
      color:
        s.totalHours > overtimeThreshold * 1.1
          ? "#ef4444"
          : s.totalHours > overtimeThreshold
            ? "#f59e0b"
            : "#3B82F6",
    }));

    // ─── 8. Compliance Metrics ────────────────────────────────────────────────

    // Same numbers the schedule page shows: the rule engine on this schedule.
    // The scenario row's stored violation lists are never filled by generation.
    const evaluation = evaluateSchedule(scheduleId);
    const hardViolationCount = evaluation.hardViolations.length;
    const softViolationCount = evaluation.softViolations.length;

    // Overtime instances: working assignments flagged as overtime (a called-out
    // row no longer works the shift, so it is not an overtime instance)
    const overtimeInstances = await db
      .select({ count: sql<number>`count(*)` })
      .from(assignment)
      .innerJoin(shift, eq(assignment.shiftId, shift.id))
      .where(
        and(
          eq(shift.scheduleId, scheduleId),
          eq(assignment.isOvertime, true),
          notInArray(assignment.status, [...WORKING_STATUS_EXCLUDED]),
        ),
      )
      .then((r) => r[0]?.count ?? 0);

    // Unfilled shifts: any place still short, by role
    const unfilledShifts = shiftCoverage.filter(
      (s) => s.coverage.shortTotal > 0,
    ).length;

    return NextResponse.json({
      scheduleId,
      scheduleName: targetSchedule.name,
      scheduleStartDate: targetSchedule.startDate,
      scheduleEndDate: targetSchedule.endDate,
      fillRateTrend,
      overtimeByStaff,
      calloutTrend,
      weekendDistribution,
      weekendsOverSixMonths,
      holidaysOverTwelveMonths,
      costAnalysis,
      staffWorkload,
      complianceMetrics: {
        hardViolations: hardViolationCount,
        softViolations: softViolationCount,
        overtimeInstances,
        unfilledShifts,
      },
    });
  } catch (error) {
    console.error("Analytics API error:", error);
    return NextResponse.json(
      { error: "Failed to fetch analytics data" },
      { status: 500 },
    );
  }
}
