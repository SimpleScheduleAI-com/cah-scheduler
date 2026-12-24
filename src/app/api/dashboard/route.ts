import { db } from "@/db";
import { staff, exceptionLog, unit } from "@/db/schema";
import { eq, desc, count } from "drizzle-orm";
import { NextResponse } from "next/server";
import { inPlainWords } from "@/lib/audit/entry-names";
import { hospitalToday } from "@/lib/date/hospital-time";
import { withoutDaysOffReason } from "@/lib/scenarios/variant-wording";
import {
  loadManagerQueue,
  queueCounts,
  queueOfUnit,
} from "@/lib/queue/manager-queue";
import {
  shownSchedule,
  shownScheduleNote,
  type ShownSchedule,
} from "@/lib/schedules/current";
import { loadAllSchedules, type ScheduleRow } from "@/lib/schedules/current-db";
import { scheduleAlerts } from "@/lib/schedules/ended-notice";
import { prnWithoutDates } from "@/lib/staffing/prn-readiness";
import {
  scheduleWork,
  workCost,
  type ScheduleWork,
} from "@/lib/staffing/schedule-work";
import {
  addTotals,
  totalsOf,
  type CountTotals,
} from "@/lib/staffing/shift-counts";
import { isUnschedulable } from "@/lib/staffing/unit-qualification";
import { matchUnitName } from "@/lib/units/names";

/** How many lines of the To do list "Needs attention" shows. */
const ATTENTION_LINES = 8;

/** The numbers of one schedule or of several, under the names the page reads. */
function figuresOf({
  period,
  toCome,
}: {
  period: CountTotals;
  toCome: CountTotals;
}) {
  return {
    totalShifts: period.shifts,
    totalSlots: period.needed,
    // places filled by the right kind of person
    filledSlots: period.filled,
    openPlaces: period.open,
    fillRate: period.fillRate,
    understaffedShifts: period.short,
    noChargeShifts: period.noCharge,
    noSupervisorShifts: period.noSupervisor,
    shiftsNeedAttention: period.needAttention,
    overstaffedShifts: period.extraStaff,
    toCome,
  };
}

/** The cost facts the dashboard shows for one schedule (never a rate). */
interface DashboardCost {
  total: number;
  overtimePremium: number;
  uncosted: { staffCount: number; hours: number };
}

/** The unit's current schedule's cost, by the one cost rule; null with no schedule. */
function laborCostOf(
  sched: ScheduleRow | null,
  work: ScheduleWork | null,
): DashboardCost | null {
  if (!sched || !work) return null;
  const c = workCost(sched.id, work.rows).all;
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

/** The schedule shown, with what it is: never one of the future or the past as if it were now. */
function scheduleInfoOf(shown: ShownSchedule<ScheduleRow> | null) {
  if (!shown) return null;
  const { schedule: s, state } = shown;
  return {
    id: s.id,
    name: s.name,
    status: s.status,
    startDate: s.startDate,
    endDate: s.endDate,
    state,
  };
}

/**
 * GET /api/dashboard[?unit=<name>|all]
 *
 * A hospital with one unit (or none) gets one dashboard over the schedule it
 * shows today (`shownSchedule`); `unit` is ignored. With several units the
 * default is `all`: hospital totals summed over the schedule each unit shows
 * plus one card per unit (`unitCards`). `unit=<name>` shows that unit alone:
 * staff whose home unit it is, its schedule, its open callouts. A name that
 * matches no unit falls back to the default; `selectedUnit` says what was shown.
 *
 * Nothing is counted here: staffing numbers come from
 * src/lib/staffing/shift-counts.ts (the shifts that count: schedule-work.ts), what waits for the manager from
 * src/lib/queue/manager-queue.ts.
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

  const now = new Date();
  const today = hospitalToday(now);
  const allSchedules = loadAllSchedules();

  // Which schedule(s) and which staff the numbers are about.
  const showingAll = selectedUnit === "all";
  const oneUnit = showingAll ? null : selectedUnit;
  const scopeStaff =
    oneUnit === null
      ? activeStaff
      : activeStaff.filter((s) => s.homeUnit === oneUnit);
  const totalFTE = scopeStaff.reduce((sum, s) => sum + s.fte, 0);

  const queue = loadManagerQueue(now);
  const waiting = queueCounts(queue);

  /** What one unit shows (null: a hospital with one unit). */
  const unitView = (name: string | null) => {
    const shown = shownSchedule(name, allSchedules, today);
    const work = shown
      ? scheduleWork(shown.schedule.id, allSchedules, now)
      : null;
    const none = totalsOf([]);
    return {
      totals: work ?? { period: none, toCome: none },
      shared: {
        scheduleInfo: scheduleInfoOf(shown),
        scheduleNote: shownScheduleNote(name, shown),
        laborCost: laborCostOf(shown?.schedule ?? null, work),
        ...scheduleAlerts(name, shown, allSchedules, today),
      },
    };
  };

  let view: object;
  let unitCards: object[] | null = null;
  if (showingAll) {
    const views = activeUnitNames.map((name) => ({ name, ...unitView(name) }));
    unitCards = views.map(({ name, totals, shared }) => {
      const unitStaff = activeStaff.filter((s) => s.homeUnit === name);
      return {
        unit: name,
        staffCount: unitStaff.length,
        totalFTE: unitStaff.reduce((sum, s) => sum + s.fte, 0),
        ...shared,
        ...figuresOf(totals),
        openCallouts: queueCounts(queueOfUnit(queue, name)).callouts,
      };
    });
    // Totals are sums over the schedule each unit shows; the rate is places
    // filled of places needed overall, not an average of percentages.
    view = {
      scheduleInfo: null,
      scheduleNote: null,
      scheduleEndingSoon: null,
      scheduleEnded: null,
      laborCost: sumLaborCosts(views.map((v) => v.shared.laborCost)),
      ...figuresOf({
        period: addTotals(views.map((v) => v.totals.period)),
        toCome: addTotals(views.map((v) => v.totals.toCome)),
      }),
    };
  } else {
    const { totals, shared } = unitView(selectedUnit);
    view = { ...shared, ...figuresOf(totals) };
  }

  const attention = queueOfUnit(queue, oneUnit).toDo;

  // Active units count (for Getting Started checklist)
  const unitsCount =
    db.select({ cnt: count() }).from(unit).where(eq(unit.isActive, true)).get()
      ?.cnt ?? 0;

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
    ...view,
    // Open callouts: the hospital's (one unit and "all units"), or this unit's.
    openCallouts: queueCounts(queueOfUnit(queue, oneUnit)).callouts,
    pendingSwapsCount: waiting.swapsReady,
    pendingLeaveCount: waiting.leave,
    openShiftsCount: waiting.openShifts,
    prnMissingCount: prnWithoutDates(today).length,
    attention: attention.slice(0, ATTENTION_LINES),
    attentionTotal: attention.length,
    // The staff who can be scheduled nowhere belong to no unit's list.
    unschedulableStaffCount: oneUnit === null ? unschedulableStaffCount : 0,
    unitsCount,
    // Short here; the audit trail has the whole text.
    recentAudit: inPlainWords(recentAudit).map((e) => ({
      ...e,
      description: withoutDaysOffReason(e.description),
    })),
    // Several units only: what the switcher offers, what is shown, one card
    // per unit (with "all units").
    ...(multiUnit
      ? { unitNames: activeUnitNames, selectedUnit, unitCards }
      : {}),
  });
}
