/**
 * Contract hours, the period target and the "within contract" test.
 *
 * Pure helpers: no database, no clock. Hours are read from SchedulerState so
 * the numbers stay correct when the state also holds other units' schedules.
 */
import { addDays, getWeekStart, parseUTC } from "@/lib/date/week";
import type { ShiftInfo, StaffInfo } from "@/lib/engine/rules/types";
import { notYetHired } from "@/lib/staffing/hire-date";
import { isQualifiedForUnit } from "@/lib/staffing/unit-qualification";
import type { AssignmentDraft, SchedulerContext } from "./types";
import type { SchedulerState } from "./state";

/** Guards ceil/floor against float noise such as 24.000000000000004 / 12. */
const EPS = 1e-9;

/** full_time, part_time and float staff. */
export function isRegularStaff(
  staff: Pick<StaffInfo, "employmentType">,
): boolean {
  return (
    staff.employmentType === "full_time" ||
    staff.employmentType === "part_time" ||
    staff.employmentType === "float"
  );
}

/**
 * True when the nurse is active and belongs to the unit being scheduled: her
 * home unit is the schedule's unit, or she has no home unit (a float-pool
 * nurse) and the schedule's unit is one she is cross-trained for
 * (isQualifiedForUnit, the one definition of "trained for a unit").
 *
 * Only home staff have targets and can be "within contract" here. A nurse of
 * another unit, cross-trained or not, is not home staff: her contract belongs
 * to her own unit's schedule, so here she has no target and is never preferred
 * as "within contract" (she may still be picked when qualified). A float-pool
 * nurse belongs only to the units she is trained for, so a unit she is not
 * trained for gives her no target and does not count her in its hours; what she
 * holds in other units' schedules reduces her target (buildTargets).
 */
export function isHomeStaff(
  staff: StaffInfo,
  context: Pick<SchedulerContext, "scheduleUnit">,
): boolean {
  return (
    staff.isActive &&
    (staff.homeUnit
      ? staff.homeUnit === context.scheduleUnit
      : isQualifiedForUnit(staff, context.scheduleUnit))
  );
}

/**
 * (preferences?.maxHoursPerWeek ?? 40) * fte for regular staff; 0 for per_diem
 * and agency. Same figure scoring.ts calls fteTargetHours.
 */
export function weeklyContractHours(
  staff: Pick<StaffInfo, "employmentType" | "fte"> & {
    preferences?: Pick<
      NonNullable<StaffInfo["preferences"]>,
      "maxHoursPerWeek"
    > | null;
  },
): number {
  if (!isRegularStaff(staff)) return 0;
  return (staff.preferences?.maxHoursPerWeek ?? 40) * staff.fte;
}

/**
 * Whether a change of one Monday-to-Sunday week, from `before` to `after`
 * hours, takes it below the nurse's contract hours, or further below. The one
 * answer for every trade (1.37.5; founder, 2026-12-24): the weekend trades and
 * the holiday exchange, move by move (closing-phase.ts), and the finished
 * builds (`cutsAContractWeek`). A week of leave or one the schedule's edge cuts
 * is held to the whole contract week too: a trade may not make it shorter.
 */
export function cutsBelowContract(
  staff: Parameters<typeof weeklyContractHours>[0],
  before: number,
  after: number,
): boolean {
  return after < before - EPS && after < weeklyContractHours(staff) - EPS;
}

/**
 * True when some week of a nurse is cut below her contract hours in `after`
 * compared with `before` (`cutsBelowContract`), every unit's shifts counted.
 * The rows are two versions of one schedule.
 */
export function cutsAContractWeek(
  after: readonly AssignmentDraft[],
  before: readonly AssignmentDraft[],
  context: Pick<SchedulerContext, "staffMap" | "priorAssignments">,
): boolean {
  const hoursOf = (rows: readonly AssignmentDraft[]) => {
    const out = new Map<string, number>();
    for (const r of rows) {
      const at = `${r.staffId} ${getWeekStart(r.date)}`;
      out.set(at, (out.get(at) ?? 0) + r.durationHours);
    }
    return out;
  };
  const now = hoursOf(after);
  const outside = hoursOf(context.priorAssignments ?? []);
  for (const [at, hours] of hoursOf(before)) {
    const staff = context.staffMap.get(at.slice(0, at.lastIndexOf(" ")));
    if (!staff) continue;
    const elsewhere = outside.get(at) ?? 0;
    if (
      cutsBelowContract(
        staff,
        hours + elsewhere,
        (now.get(at) ?? 0) + elsewhere,
      )
    )
      return true;
  }
  return false;
}

/**
 * The period: first and last shift date in context.shifts, number of days, and
 * the usual shift length (the most common durationHours among context.shifts).
 */
export interface PeriodInfo {
  start: string;
  end: string;
  days: number;
  shiftHours: number;
}

export function periodInfo(context: SchedulerContext): PeriodInfo {
  const shifts = context.shifts;
  if (shifts.length === 0) {
    return { start: "", end: "", days: 0, shiftHours: 12 };
  }
  let start = shifts[0].date;
  let end = shifts[0].date;
  const counts = new Map<number, number>();
  for (const s of shifts) {
    if (s.date < start) start = s.date;
    if (s.date > end) end = s.date;
    counts.set(s.durationHours, (counts.get(s.durationHours) ?? 0) + 1);
  }
  // Most common length; a tie goes to the longer shift so the result is stable.
  let shiftHours = 12;
  let best = -1;
  for (const [hours, n] of counts) {
    if (n > best || (n === best && hours > shiftHours)) {
      best = n;
      shiftHours = hours;
    }
  }
  const days =
    Math.round(
      (parseUTC(end).getTime() - parseUTC(start).getTime()) / 86400000,
    ) + 1;
  return { start, end, days, shiftHours };
}

/** Days of the period she cannot work: approved leave, and before her hire date (1.35.1). */
function awayDaysInPeriod(
  staff: Pick<StaffInfo, "id" | "hireDate">,
  context: SchedulerContext,
  period: PeriodInfo,
): number {
  const leaves = context.staffLeaves.filter(
    (l) => l.staffId === staff.id && l.status === "approved",
  );
  if (leaves.length === 0 && !notYetHired(staff, period.start)) return 0;
  let count = 0;
  for (let i = 0; i < period.days; i++) {
    const date = addDays(period.start, i);
    if (
      notYetHired(staff, date) ||
      leaves.some((l) => l.startDate <= date && date <= l.endDate)
    )
      count++;
  }
  return count;
}

/**
 * Hours this nurse holds in OTHER schedules on dates inside the period
 * (outside assignments: other units' draft or published rows, and any other
 * schedule's rows that fall inside the dates). Read from the context, so it is
 * the same number for the whole run.
 */
export function outsidePeriodHours(
  staffId: string,
  context: SchedulerContext,
  period: PeriodInfo,
): number {
  let hours = 0;
  for (const a of context.priorAssignments ?? []) {
    if (a.staffId !== staffId || !a.outside) continue;
    if (a.date >= period.start && a.date <= period.end)
      hours += a.durationHours;
  }
  return hours;
}

/**
 * A regular nurse's contract hours over the whole period, every unit's shifts
 * together: the weekly contract (at most what fits in 40 hours) over the dates,
 * less approved leave and the days before the hire date, to the nearest whole
 * shift. 0 for per-diem and agency nurses.
 */
export function periodContractHours(
  staff: StaffInfo,
  context: SchedulerContext,
  period: PeriodInfo,
): number {
  const { days, shiftHours } = period;
  if (!isRegularStaff(staff) || days <= 0 || shiftHours <= 0) return 0;
  // Most shifts that fit in a 40-hour week (three 12s, five 8s).
  const weekCap = Math.floor(40 / shiftHours + EPS) * shiftHours;
  const weekly = Math.min(weeklyContractHours(staff), weekCap);
  const awayDays = awayDaysInPeriod(staff, context, period);
  const raw = weekly * (days / 7) * (1 - awayDays / days);
  // Nearest whole shift, half rounds up.
  return Math.floor(raw / shiftHours + 0.5 + EPS) * shiftHours;
}

/**
 * Target hours for THIS schedule's period, per staff id: the period target
 * (FTE over the dates, less approved leave and the days before her hire date) less what she already holds in
 * other schedules inside the period (outsidePeriodHours), never below 0. 0 for
 * per_diem and agency, and for staff who are not home staff (inactive, or of
 * another unit). Built once per run (per phase), never per candidate.
 */
export function buildTargets(context: SchedulerContext): Map<string, number> {
  const period = periodInfo(context);
  const targets = new Map<string, number>();
  for (const staff of context.staffList) {
    const contract = isHomeStaff(staff, context)
      ? periodContractHours(staff, context, period)
      : 0;
    targets.set(
      staff.id,
      contract === 0
        ? 0
        : Math.max(0, contract - outsidePeriodHours(staff.id, context, period)),
    );
  }
  return targets;
}

/**
 * Hours of this schedule's own assignments the nurse holds in `state` on dates
 * inside the period. Outside rows (other schedules', seeded into the state)
 * are excluded: they reduce her target instead (outsidePeriodHours).
 */
export function periodHours(
  staffId: string,
  state: SchedulerState,
  period: PeriodInfo,
): number {
  return state
    .getStaffAssignments(staffId)
    .filter((a) => !a.outside && a.date >= period.start && a.date <= period.end)
    .reduce((sum, a) => sum + a.durationHours, 0);
}

/**
 * True when the nurse is regular staff and, with this shift added, both hold:
 * her hours in the shift's Monday-to-Sunday week are at most her weekly
 * contract rounded up to a whole shift (and never more than 40) counting every
 * hour in the state, outside rows included, so overtime across units is seen,
 * and her own period hours are at most her target (already reduced by her
 * hours in other units). Staff who are not home staff have
 * target 0 (buildTargets), so for them this is always false.
 */
export function withinContract(
  staff: StaffInfo,
  shift: ShiftInfo,
  state: SchedulerState,
  targets: Map<string, number>,
  period: PeriodInfo,
): boolean {
  if (!isRegularStaff(staff)) return false;
  const shiftHours = shift.durationHours;
  if (shiftHours <= 0) return false;
  // Never past 40 hours: a 40-hour contract on 12-hour shifts rounds up to 48,
  // and a fourth shift would be overtime, not "within contract".
  const weeklyAllowed = Math.min(
    Math.ceil(weeklyContractHours(staff) / shiftHours - EPS) * shiftHours,
    40,
  );
  const weekHours = state.getWeeklyHours(staff.id, shift.date);
  if (weekHours + shiftHours > weeklyAllowed + EPS) return false;
  const target = targets.get(staff.id) ?? 0;
  return periodHours(staff.id, state, period) + shiftHours <= target + EPS;
}

/**
 * The unit's regular nurses with a contract on `state` (1.28.0): regular home
 * staff (`isRegularStaff`, `isHomeStaff`) with a period target above 0, by id
 * (sorted), with their own period hours (`periodHours`) and that target,
 * whether they are under it or not. What a Cost option that cuts a nurse below
 * contract records her Fairness hours from. `targets` and `period` default to
 * the context's own.
 */
export function contractHours(
  state: SchedulerState,
  context: SchedulerContext,
  targets: Map<string, number> = buildTargets(context),
  period: PeriodInfo = periodInfo(context),
): Record<string, { hours: number; target: number }> {
  const out: Record<string, { hours: number; target: number }> = {};
  for (const s of [...context.staffList].sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  )) {
    const target = targets.get(s.id) ?? 0;
    if (!isRegularStaff(s) || !isHomeStaff(s, context) || target <= 0) continue;
    out[s.id] = { hours: periodHours(s.id, state, period), target };
  }
  return out;
}

/**
 * The unit's regular nurses below contract on `state`, with their hours: the
 * nurses of `contractHours` whose period hours are under their target, hours
 * by id. What the Cost pick checks for cuts (`cutBelowContract`,
 * `costRefusal`, 1.25.1) and `two-cards-bounds.test.ts` checks. `targets` and
 * `period` default to the context's own.
 */
export function belowContractHours(
  state: SchedulerState,
  context: SchedulerContext,
  targets: Map<string, number> = buildTargets(context),
  period: PeriodInfo = periodInfo(context),
): Record<string, number> {
  return belowContractOf(contractHours(state, context, targets, period));
}

/** The nurses of a `contractHours` record under their target, hours by id. */
export function belowContractOf(
  contract: Record<string, { hours: number; target: number }>,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [id, c] of Object.entries(contract))
    if (c.hours < c.target) out[id] = c.hours;
  return out;
}
