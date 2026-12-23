import { db } from "@/db";
import {
  staff,
  schedule,
  shift,
  assignment,
  callout,
  exceptionLog,
  shiftDefinition,
  staffLeave,
  openShift,
  prnAvailability,
  unit,
  shiftSwapRequest,
} from "@/db/schema";
import { eq, desc, inArray, and, gt, count, ne } from "drizzle-orm";
import { NextResponse } from "next/server";
import {
  loadStaffingInputs,
  needForShiftRow,
  isWorkingStatus,
} from "@/lib/staffing/load";
import { STILL_OPEN_STATUSES } from "@/lib/coverage/open-shift-status";
import { computeCoverage } from "@/lib/staffing/coverage";
import { isUnschedulable } from "@/lib/staffing/unit-qualification";
import { PRN_TEMPLATE_SCHEDULE_ID } from "@/lib/prn-availability";
import { currentScheduleForUnit, localToday } from "@/lib/schedules/current";
import { matchUnitName } from "@/lib/units/names";
import { scheduleCost } from "@/lib/cost/schedule-cost";
import { filledPercent } from "@/lib/staffing/percent";

type ScheduleRow = typeof schedule.$inferSelect;
type StaffingInputs = ReturnType<typeof loadStaffingInputs>;

interface ScheduleStats {
  totalShifts: number;
  totalAssignments: number;
  totalSlots: number;
  filledSlots: number;
  understaffedShifts: number;
  overstaffedShifts: number;
}

const EMPTY_STATS: ScheduleStats = {
  totalShifts: 0,
  totalAssignments: 0,
  totalSlots: 0,
  filledSlots: 0,
  understaffedShifts: 0,
  overstaffedShifts: 0,
};

/** Shifts, places filled of places needed, short and excess shifts of one schedule. */
function statsForSchedule(
  sched: ScheduleRow | null,
  staffingInputs: StaffingInputs,
): ScheduleStats {
  if (!sched) return { ...EMPTY_STATS };
  const stats = { ...EMPTY_STATS };

  const shifts = db
    .select({
      id: shift.id,
      shiftType: shiftDefinition.shiftType,
      requiredStaffCount: shift.requiredStaffCount,
      requiresChargeNurse: shift.requiresChargeNurse,
      acuityExtraStaff: shift.acuityExtraStaff,
      censusBandId: shift.censusBandId,
      acuityLevel: shift.acuityLevel,
      actualCensus: shift.actualCensus,
      defRequiredStaff: shiftDefinition.requiredStaffCount,
      defRequiresCharge: shiftDefinition.requiresChargeNurse,
      defCountsTowardStaffing: shiftDefinition.countsTowardStaffing,
      defUnit: shiftDefinition.unit,
    })
    .from(shift)
    .innerJoin(shiftDefinition, eq(shift.shiftDefinitionId, shiftDefinition.id))
    .where(eq(shift.scheduleId, sched.id))
    .all();

  stats.totalShifts = shifts.length;

  // Load all assignments for this schedule in one query (avoids N+1). The
  // staff role is needed because coverage is by role, not by headcount.
  const shiftIds = shifts.map((s) => s.id);
  const allAssignments =
    shiftIds.length > 0
      ? db
          .select({
            shiftId: assignment.shiftId,
            status: assignment.status,
            role: staff.role,
          })
          .from(assignment)
          .innerJoin(staff, eq(assignment.staffId, staff.id))
          .where(inArray(assignment.shiftId, shiftIds))
          .all()
      : [];

  // Only count working assignments — exclude cancelled (leave), called_out
  // and swapped.
  const rolesByShift = new Map<string, string[]>();
  for (const a of allAssignments) {
    if (!isWorkingStatus(a.status)) continue;
    const list = rolesByShift.get(a.shiftId) ?? [];
    list.push(a.role);
    rolesByShift.set(a.shiftId, list);
  }

  for (const s of shifts) {
    const roles = rolesByShift.get(s.id) ?? [];
    stats.totalAssignments += roles.length;
    // Shifts that do not count toward staffing (e.g. on-call) stay out of
    // fill rate, understaffed and overstaffed.
    if (!s.defCountsTowardStaffing) continue;

    const need = needForShiftRow(
      {
        shiftType: s.shiftType,
        unit: s.defUnit,
        requiredStaffCount: s.requiredStaffCount,
        defRequiredStaffCount: s.defRequiredStaff,
        acuityExtraStaff: s.acuityExtraStaff,
        censusBandId: s.censusBandId,
        acuityLevel: s.acuityLevel,
        actualCensus: s.actualCensus,
        requiresChargeNurse: s.requiresChargeNurse,
        defRequiresChargeNurse: s.defRequiresCharge,
      },
      staffingInputs,
    );
    const coverage = computeCoverage(roles, need);
    stats.totalSlots += need.total;
    stats.filledSlots += need.total - coverage.shortTotal;
    if (coverage.shortTotal > 0) stats.understaffedShifts++;
    else if (coverage.surplus > 0) stats.overstaffedShifts++;
  }
  return stats;
}

/** The cost facts the dashboard shows for one schedule (never a rate). */
interface DashboardCost {
  total: number;
  overtimePremium: number;
  uncosted: { staffCount: number; hours: number };
}

/** The unit's current schedule's cost, by the one cost rule; null with no schedule. */
function laborCostOf(sched: ScheduleRow | null): DashboardCost | null {
  if (!sched) return null;
  const c = scheduleCost(sched.id);
  return {
    total: c.total,
    overtimePremium: c.overtimePremium,
    uncosted: c.uncosted,
  };
}

/**
 * "All units": the cards' costs added up; null only when no card has a cost.
 * Dollars are added as cents so the sum has no float drift. `uncosted.staffCount`
 * is summed over cards, so a nurse working in two units with no rate can be
 * counted twice; the hours are exact.
 */
function sumLaborCosts(
  costs: readonly (DashboardCost | null)[],
): DashboardCost | null {
  const present = costs.filter((c): c is DashboardCost => c !== null);
  if (present.length === 0) return null;
  const cents = (n: number) => Math.round(n * 100);
  return {
    total: present.reduce((s, c) => s + cents(c.total), 0) / 100,
    overtimePremium:
      present.reduce((s, c) => s + cents(c.overtimePremium), 0) / 100,
    uncosted: {
      staffCount: present.reduce((s, c) => s + c.uncosted.staffCount, 0),
      hours:
        Math.round(present.reduce((s, c) => s + c.uncosted.hours, 0) * 100) /
        100,
    },
  };
}

function fillRateOf(stats: ScheduleStats): number {
  return filledPercent(stats.filledSlots, stats.totalSlots);
}

function scheduleInfoOf(sched: ScheduleRow | null) {
  return sched
    ? {
        id: sched.id,
        name: sched.name,
        status: sched.status,
        startDate: sched.startDate,
        endDate: sched.endDate,
      }
    : null;
}

/** Open callouts on the shifts of schedules that belong to `unitName`. */
function openCalloutsForUnit(unitName: string): number {
  return (
    db
      .select({ cnt: count() })
      .from(callout)
      .innerJoin(shift, eq(callout.shiftId, shift.id))
      .innerJoin(schedule, eq(shift.scheduleId, schedule.id))
      .where(and(eq(callout.status, "open"), eq(schedule.unit, unitName)))
      .get()?.cnt ?? 0
  );
}

/** What the "ended" notice carries when a draft already covers today. */
interface EndedNotice {
  endDate: string;
  daysAgo: number;
  /** Only when a draft of the unit covers today: the ended schedule's name and that draft. */
  scheduleName?: string;
  draft?: { id: string; name: string };
}

/**
 * Schedule ending soon: warn if <=7 days remain AND no next schedule exists yet
 * (of the same unit, when `unitName` is given). Ended: the period is over and
 * nothing published covers today. When the unit has a DRAFT whose dates cover
 * today, the ended notice also names the ended schedule and that draft, so the
 * notice can say to publish the draft instead of asking for a next period.
 */
function coverageAlerts(
  current: ScheduleRow | null,
  unitName: string | null,
  allSchedules: readonly ScheduleRow[],
  todayDate: string,
): {
  scheduleEndingSoon: { daysUntilEnd: number } | null;
  scheduleEnded: EndedNotice | null;
} {
  let scheduleEndingSoon: { daysUntilEnd: number } | null = null;
  let scheduleEnded: EndedNotice | null = null;
  if (!current) return { scheduleEndingSoon, scheduleEnded };

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const endDate = new Date(current.endDate + "T00:00:00");
  const daysUntilEnd = Math.ceil(
    (endDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24),
  );

  if (daysUntilEnd >= 0 && daysUntilEnd <= 7) {
    const nextSchedule = db
      .select({ id: schedule.id })
      .from(schedule)
      .where(
        and(
          gt(schedule.startDate, current.endDate),
          ne(schedule.status, "archived"),
          ne(schedule.id, PRN_TEMPLATE_SCHEDULE_ID),
          unitName === null ? undefined : eq(schedule.unit, unitName),
        ),
      )
      .get();
    if (!nextSchedule) {
      scheduleEndingSoon = { daysUntilEnd };
    }
  } else if (daysUntilEnd < 0) {
    // The most recent period is over and nothing published covers today. This
    // must be the loudest state, not a silent one — the day after a schedule
    // ends is exactly when swaps, callouts, and practice mode all go dark
    // (founder-reported live gap, 2026-08-31). If the unit already has a draft
    // for the current dates, the notice carries it: what is missing is
    // publishing it, not creating a period.
    scheduleEnded = {
      endDate: current.endDate,
      daysAgo: -daysUntilEnd,
    };
    const covering = allSchedules
      .filter(
        (s) =>
          s.status === "draft" &&
          s.id !== PRN_TEMPLATE_SCHEDULE_ID &&
          (unitName === null || s.unit === unitName) &&
          s.startDate <= todayDate &&
          todayDate <= s.endDate,
      )
      .sort(
        (a, b) =>
          b.startDate.localeCompare(a.startDate) ||
          b.createdAt.localeCompare(a.createdAt) ||
          b.id.localeCompare(a.id),
      )[0];
    if (covering && current.status === "published") {
      scheduleEnded = {
        ...scheduleEnded,
        scheduleName: current.name,
        draft: { id: covering.id, name: covering.name },
      };
    }
  }
  return { scheduleEndingSoon, scheduleEnded };
}

/**
 * GET /api/dashboard[?unit=<name>|all]
 *
 * A hospital with one unit (or none) gets one dashboard over its current
 * schedule, as before; `unit` is ignored. With several units the default is
 * `all`: hospital totals summed over each unit's current schedule plus one card
 * per unit (`unitCards`). `unit=<name>` shows that unit alone: staff whose home
 * unit it is, its current schedule, its open callouts. A name that matches no
 * unit falls back to the default; `selectedUnit` says what was shown.
 */
export async function GET(request?: Request) {
  const activeStaff = db
    .select()
    .from(staff)
    .where(eq(staff.isActive, true))
    .all();

  // Active staff who can be scheduled nowhere: no home unit and no
  // cross-trained unit (agency staff exempt).
  // A home unit that names no current unit counts as none.
  const storedUnitNames = db
    .select({ name: unit.name })
    .from(unit)
    .all()
    .map((u) => u.name);
  const unschedulableStaffCount = activeStaff.filter((s) =>
    isUnschedulable(s, storedUnitNames),
  ).length;

  const activeUnitNames = db
    .select({ name: unit.name })
    .from(unit)
    .where(eq(unit.isActive, true))
    .all()
    .map((u) => u.name);
  const multiUnit = activeUnitNames.length > 1;

  const requested = request
    ? new URL(request.url).searchParams.get("unit")
    : null;
  const requestedUnit =
    multiUnit && requested && requested.trim().toLowerCase() !== "all"
      ? matchUnitName(requested, activeUnitNames)
      : null;
  // "all" only exists with several units; a one-unit hospital has no choice.
  const selectedUnit: "all" | string | null = !multiUnit
    ? null
    : (requestedUnit ?? "all");

  const today = localToday();
  const allSchedules = db
    .select()
    .from(schedule)
    .where(ne(schedule.status, "archived"))
    .all();
  const staffingInputs = loadStaffingInputs();

  // Which schedule(s) and which staff the numbers are about.
  const showingAll = selectedUnit === "all";
  const scopeStaff =
    selectedUnit === null || showingAll
      ? activeStaff
      : activeStaff.filter((s) => s.homeUnit === selectedUnit);
  const totalFTE = scopeStaff.reduce((sum, s) => sum + s.fte, 0);

  let currentSchedule: ScheduleRow | null = null;
  let stats: ScheduleStats = { ...EMPTY_STATS };
  let unitCards: object[] | null = null;
  let anyCurrent = false;
  let laborCost: DashboardCost | null = null;
  // Per-unit ending-soon / ended notices (several units), each naming the unit.
  let alertSoon: { daysUntilEnd: number; unit?: string } | null = null;
  let alertEnded: (EndedNotice & { unit?: string }) | null = null;

  if (showingAll) {
    const cards = activeUnitNames.map((name) => {
      const current = currentScheduleForUnit(name, allSchedules, today);
      const unitStats = statsForSchedule(current, staffingInputs);
      const unitStaff = activeStaff.filter((s) => s.homeUnit === name);
      return {
        unit: name,
        staffCount: unitStaff.length,
        totalFTE: unitStaff.reduce((sum, s) => sum + s.fte, 0),
        scheduleInfo: scheduleInfoOf(current),
        laborCost: laborCostOf(current),
        ...unitStats,
        fillRate: fillRateOf(unitStats),
        openCallouts: openCalloutsForUnit(name),
        ...(() => {
          const a = coverageAlerts(current, name, allSchedules, today);
          return {
            scheduleEndingSoon: a.scheduleEndingSoon && {
              ...a.scheduleEndingSoon,
              unit: name,
            },
            scheduleEnded: a.scheduleEnded && {
              ...a.scheduleEnded,
              unit: name,
            },
          };
        })(),
      };
    });
    unitCards = cards;
    anyCurrent = cards.some((c) => c.scheduleInfo !== null);
    laborCost = sumLaborCosts(cards.map((c) => c.laborCost));
    // Totals are sums over each unit's current schedule; the rate is places
    // filled of places needed overall, not an average of percentages.
    for (const c of cards) {
      stats.totalShifts += c.totalShifts;
      stats.totalAssignments += c.totalAssignments;
      stats.totalSlots += c.totalSlots;
      stats.filledSlots += c.filledSlots;
      stats.understaffedShifts += c.understaffedShifts;
      stats.overstaffedShifts += c.overstaffedShifts;
    }
  } else {
    currentSchedule = currentScheduleForUnit(selectedUnit, allSchedules, today);
    stats = statsForSchedule(currentSchedule, staffingInputs);
    anyCurrent = currentSchedule !== null;
    laborCost = laborCostOf(currentSchedule);
    const a = coverageAlerts(
      currentSchedule,
      selectedUnit,
      allSchedules,
      today,
    );
    alertSoon =
      a.scheduleEndingSoon && selectedUnit
        ? { ...a.scheduleEndingSoon, unit: selectedUnit }
        : a.scheduleEndingSoon;
    alertEnded =
      a.scheduleEnded && selectedUnit
        ? { ...a.scheduleEnded, unit: selectedUnit }
        : a.scheduleEnded;
  }

  // Open callouts: the hospital's whole count (one unit and "all units"), or
  // the ones on this unit's schedules.
  const openCalloutsCount =
    selectedUnit !== null && !showingAll
      ? openCalloutsForUnit(selectedUnit)
      : db.select().from(callout).where(eq(callout.status, "open")).all()
          .length;

  // Pending swap requests
  const pendingSwapsCount =
    db
      .select({ cnt: count() })
      .from(shiftSwapRequest)
      .where(eq(shiftSwapRequest.status, "pending"))
      .get()?.cnt ?? 0;

  // Pending leave requests
  const pendingLeaveCount =
    db
      .select({ cnt: count() })
      .from(staffLeave)
      .where(eq(staffLeave.status, "pending"))
      .get()?.cnt ?? 0;

  // Open shifts needing manager action (posted but unfilled)
  const openShiftsCount =
    db
      .select({ cnt: count() })
      .from(openShift)
      .where(inArray(openShift.status, [...STILL_OPEN_STATUSES]))
      .get()?.cnt ?? 0;

  // Active units count (for Getting Started checklist)
  const unitsCount =
    db.select({ cnt: count() }).from(unit).where(eq(unit.isActive, true)).get()
      ?.cnt ?? 0;

  // PRN staff who haven't submitted availability for the current schedule
  let prnMissingCount = 0;
  if (anyCurrent) {
    const prnStaff = db
      .select({ id: staff.id })
      .from(staff)
      .where(
        and(eq(staff.isActive, true), eq(staff.employmentType, "per_diem")),
      )
      .all();

    // Imported availability uses a fixed template schedule ID, not the actual schedule ID.
    // Match what the PRN Availability page does: check if the staff member has any record at all.
    const submittedIds = new Set(
      db
        .select({ staffId: prnAvailability.staffId })
        .from(prnAvailability)
        .all()
        .map((r) => r.staffId),
    );
    prnMissingCount = prnStaff.filter((s) => !submittedIds.has(s.id)).length;
  }

  // Recent audit entries
  const recentAudit = db
    .select()
    .from(exceptionLog)
    .orderBy(desc(exceptionLog.createdAt))
    .limit(10)
    .all();

  return NextResponse.json({
    staffCount: scopeStaff.length,
    totalFTE,
    scheduleInfo: scheduleInfoOf(currentSchedule),
    totalShifts: stats.totalShifts,
    totalAssignments: stats.totalAssignments,
    totalSlots: stats.totalSlots,
    // places filled by the right kind of person: totalSlots minus what is short
    filledSlots: stats.filledSlots,
    fillRate: fillRateOf(stats),
    understaffedShifts: stats.understaffedShifts,
    overstaffedShifts: stats.overstaffedShifts,
    laborCost,
    openCallouts: openCalloutsCount,
    pendingSwapsCount,
    pendingLeaveCount,
    openShiftsCount,
    prnMissingCount,
    // The staff who can be scheduled nowhere belong to no unit's list.
    unschedulableStaffCount:
      selectedUnit !== null && !showingAll ? 0 : unschedulableStaffCount,
    scheduleEndingSoon: alertSoon,
    scheduleEnded: alertEnded,
    unitsCount,
    recentAudit,
    // Several units only: what the switcher offers, what is shown, one card
    // per unit (with "all units").
    ...(multiUnit
      ? { unitNames: activeUnitNames, selectedUnit, unitCards }
      : {}),
  });
}
