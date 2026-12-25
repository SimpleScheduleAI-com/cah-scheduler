/**
 * A per-diem nurse before a regular nurse past contract, on the schedule shown
 * as Fairness Optimized (1.41.0; founder, 2026-12-25). Hours past contract are
 * a nurse's to volunteer for, and the app has no record of who wants them; a
 * per-diem nurse has offered the day. So on that schedule a regular nurse works
 * past contract only where no per-diem nurse can take the shift. Cost Optimized
 * may still use the cheaper hour, and names the nurse (`extraContractHours`).
 *
 * The unit of measure is hours over the whole schedule period, every unit's
 * shifts together, never one week. It is an order of choice below the fairness
 * order: a move that makes anything in that order, or the cover, worse is not
 * made. That order counts regular nurses only, so what the shift does to the
 * per-diem nurse's weekends is asked here (1.41.1). The runner calls it once,
 * on the build already picked.
 */
import { preferenceChecks } from "@/lib/scenarios/preference-misses";
import type {
  ExtraContractHours,
  PastContractHours,
} from "@/lib/scenarios/fairness-order";
import { isWeekend } from "@/lib/date/week";
import { canBeCharge } from "@/lib/staffing/qualifications";
import type { StaffInfo } from "@/lib/engine/rules/types";
import { keepsChargeNurse } from "./charge-flag";
import {
  cutsBelowContract,
  isHomeStaff,
  isRegularStaff,
  outsidePeriodHours,
  periodContractHours,
  periodHours,
  periodInfo,
} from "./contract";
import { passesHardRules } from "./eligibility";
import { lessFairRefusal } from "./holiday-exchange-step";
import {
  holidayFacts,
  holidayObjective,
  holidaysWorkedByStaff,
} from "./holiday-share";
import { keepsSupervision } from "./levelling";
import { recomputeOvertimeFlags } from "./local-search";
import { endsOnLeave } from "./night-before-leave";
import { quickTurnaroundCount } from "./quick-turnarounds";
import { makeDraft } from "./repair";
import { byStaffName } from "./staff-order";
import type { SchedulerState } from "./state";
import type { AssignmentDraft, SchedulerContext } from "./types";
import { buildStateFrom } from "./understaffed";
import { newWeekendOver } from "./weekend-limit";
import { coverRefusal } from "./weekend-share-step";

const EPS = 1e-9;
/** A per-diem nurse takes a shift only up to this many hours in its week. */
const WEEK_HOURS = 40;

/** Full-time and part-time nurses, and a float of this unit; a float of another unit is counted there. */
const heldToContract = (s: StaffInfo, context: SchedulerContext): boolean =>
  isRegularStaff(s) &&
  (s.employmentType !== "float" || isHomeStaff(s, context));

/** The hours of every nurse held to a contract who works in `rows`, by id. */
function hoursAgainstContract(
  rows: readonly AssignmentDraft[],
  context: SchedulerContext,
): PastContractHours[] {
  const period = periodInfo(context);
  const state = buildStateFrom(rows, context);
  const here = new Set(rows.map((r) => r.staffId));
  return context.staffList
    .filter((s) => here.has(s.id) && heldToContract(s, context))
    .map((s) => ({
      staffId: s.id,
      contractHours: periodContractHours(s, context, period),
      hours: periodHours(s.id, state, period),
      elsewhereHours: outsidePeriodHours(s.id, context, period),
    }))
    .sort((a, b) => (a.staffId < b.staffId ? -1 : 1));
}

const past = (h: PastContractHours): number =>
  Math.max(0, h.hours + h.elsewhereHours - h.contractHours);

/** The regular nurses working in `rows` who are past contract hours for the period, by id. */
export function pastContractHours(
  rows: readonly AssignmentDraft[],
  context: SchedulerContext,
): PastContractHours[] {
  return hoursAgainstContract(rows, context).filter((h) => past(h) > EPS);
}

/**
 * Whom `cost` gives more hours past contract than `fairness` does; null when
 * nobody. `rateOf`: a nurse's pay for an hour, when it is known.
 */
export function extraContractHours(
  cost: readonly AssignmentDraft[],
  fairness: readonly AssignmentDraft[],
  context: SchedulerContext,
  rateOf: (staffId: string) => number | null | undefined,
): ExtraContractHours | null {
  const inFairness = new Map(
    hoursAgainstContract(fairness, context).map((h) => [h.staffId, h]),
  );
  const extraByRole = new Map<string, number>();
  const nurses: ExtraContractHours["nurses"] = [];
  for (const h of pastContractHours(cost, context)) {
    const fairnessHours = inFairness.get(h.staffId)?.hours ?? 0;
    const extra = past(h) - past({ ...h, hours: fairnessHours });
    if (extra <= EPS) continue;
    const { hours: costHours, ...rest } = h;
    nurses.push({ ...rest, costHours, fairnessHours });
    const role = context.staffMap.get(h.staffId)!.role;
    extraByRole.set(role, (extraByRole.get(role) ?? 0) + extra);
  }
  if (nurses.length === 0) return null;
  const perDiemHours = (rows: readonly AssignmentDraft[], role: string) =>
    rows.reduce((sum, r) => {
      const s = context.staffMap.get(r.staffId);
      return s?.employmentType === "per_diem" && s.role === role
        ? sum + r.durationHours
        : sum;
    }, 0);
  const perDiemInFairness = [...extraByRole].every(
    ([role, hours]) =>
      perDiemHours(fairness, role) - perDiemHours(cost, role) >= hours - EPS,
  );
  const roleOf = (id: string) => context.staffMap.get(id)?.role;
  const isPerDiem = (id: string) =>
    context.staffMap.get(id)?.employmentType === "per_diem";
  const costsMore = nurses.every((n) =>
    fairness.every((r) => {
      if (!isPerDiem(r.staffId) || roleOf(r.staffId) !== roleOf(n.staffId))
        return true;
      const [theirs, own] = [rateOf(r.staffId), rateOf(n.staffId)];
      return theirs != null && own != null && theirs > own;
    }),
  );
  return {
    nurses,
    perDiemInFairness,
    ...(perDiemInFairness && costsMore ? { perDiemCostsMore: true } : {}),
  };
}

/** One shift given by a regular nurse past contract to a per-diem nurse. */
export interface PerDiemMove {
  shiftId: string;
  from: string;
  to: string;
}

/** Holidays per nurse are no less even, and nobody has the same one again who had not. */
function holidaysNoWorse(
  after: AssignmentDraft[],
  before: AssignmentDraft[],
  context: SchedulerContext,
): boolean {
  const facts = holidayFacts(context);
  const of = (rows: AssignmentDraft[]) =>
    holidayObjective(facts, holidaysWorkedByStaff(rows, context));
  const a = of(after);
  const b = of(before);
  return a.uneven <= b.uneven + EPS && a.sameAgain <= b.sameAgain;
}

/**
 * `list` with the shift `row` given to the per-diem nurse `to`, or null when
 * that nurse cannot take it. `state` holds the list without `row`. What the move
 * costs the taker is asked of the taker alone: in the totals of the schedule it
 * could hide behind what the giving nurse is relieved of.
 */
function give(
  list: AssignmentDraft[],
  row: AssignmentDraft,
  to: StaffInfo,
  state: SchedulerState,
  context: SchedulerContext,
): AssignmentDraft[] | null {
  const shift = context.shiftMap.get(row.shiftId)!;
  const others = state
    .getShiftAssignments(shift.id)
    .map((a) => context.staffMap.get(a.staffId)!);
  if (others.some((s) => s.id === to.id)) return null;
  if (row.isChargeNurse && !canBeCharge(to)) return null;
  if (isWeekend(shift.date) && to.weekendExempt) return null;
  const weekends = newWeekendOver(to.id, shift.date, state, context);
  if (weekends.limit || weekends.run) return null;
  if (preferenceChecks(to.preferences, shift.date, shift.shiftType).misses > 0)
    return null;
  if (endsOnLeave(to.id, shift, context.staffLeaves)) return null;
  const mostHours = Math.min(
    WEEK_HOURS,
    to.preferences?.maxHoursPerWeek ?? WEEK_HOURS,
  );
  if (
    state.getWeeklyHours(to.id, shift.date) + shift.durationHours >
    mostHours + EPS
  )
    return null;
  const before = [...others, context.staffMap.get(row.staffId)!];
  const after = [...others, to];
  if (
    !keepsChargeNurse(shift, before, after) ||
    !keepsSupervision(shift, before, after) ||
    !passesHardRules(to, shift, state, context)
  )
    return null;
  const draft = makeDraft(to.id, shift, row.isChargeNurse, state, context);
  const held = state.getStaffAssignments(to.id);
  if (quickTurnaroundCount([...held, draft]) > quickTurnaroundCount(held))
    return null;
  const next = list.map((a) => (a === row ? draft : { ...a }));
  recomputeOvertimeFlags(next, context.priorAssignments ?? []);
  return coverRefusal(next, list, context) === null &&
    lessFairRefusal(next, list, context) === null &&
    holidaysNoWorse(next, list, context)
    ? next
    : null;
}

/**
 * `rows` after every shift a per-diem nurse can take from a regular nurse of
 * the same role past contract hours has been given to one. Per-diem nurses only:
 * never agency, never another regular nurse. No move takes the giving nurse
 * below contract, for the period or for a week (`cutsBelowContract`, as every
 * trade since 1.37.5). The nurse most past contract gives first, the latest
 * shift first. Whose turn it is to take: a nurse of this unit before one of
 * another unit, on a weekend the fewest weekends in the period, then the fewest
 * hours. Ties go by name (`byStaffName`), never by id. The input is not
 * changed, and comes back itself when there is nothing to move.
 */
export function settlePastContract(
  rows: AssignmentDraft[],
  context: SchedulerContext,
): { assignments: AssignmentDraft[]; moves: PerDiemMove[] } {
  const period = periodInfo(context);
  const person = (id: string) => context.staffMap.get(id)!;
  const perDiem = context.staffList.filter(
    (s) => s.isActive && s.employmentType === "per_diem",
  );
  const moves: PerDiemMove[] = [];
  let list = rows;

  const nextMove = (): AssignmentDraft[] | null => {
    const givers = pastContractHours(list, context).sort(
      (a, b) =>
        past(b) - past(a) || byStaffName(person(a.staffId), person(b.staffId)),
    );
    if (givers.length === 0) return null;
    const state = buildStateFrom(list, context);
    const hoursOf = new Map(
      perDiem.map((s) => [
        s.id,
        periodHours(s.id, state, period) +
          outsidePeriodHours(s.id, context, period),
      ]),
    );
    const visits = (s: StaffInfo) => (isHomeStaff(s, context) ? 0 : 1);
    const takersOn = (date: string) => {
      const weekends = new Map(
        perDiem.map((s) => [
          s.id,
          isWeekend(date) ? state.getWeekendCount(s.id) : 0,
        ]),
      );
      return [...perDiem].sort(
        (a, b) =>
          visits(a) - visits(b) ||
          weekends.get(a.id)! - weekends.get(b.id)! ||
          hoursOf.get(a.id)! - hoursOf.get(b.id)! ||
          byStaffName(a, b),
      );
    };
    for (const giver of givers) {
      const from = person(giver.staffId);
      const cutsWeek = (a: AssignmentDraft): boolean => {
        const hours = state.getWeeklyHours(from.id, a.date);
        return cutsBelowContract(from, hours, hours - a.durationHours);
      };
      const shifts = list
        .filter(
          (a) =>
            a.staffId === from.id &&
            a.durationHours <= past(giver) + EPS &&
            !cutsWeek(a),
        )
        .sort(
          (a, b) =>
            b.date.localeCompare(a.date) ||
            b.startTime.localeCompare(a.startTime),
        );
      for (const row of shifts) {
        state.removeAssignment(row);
        for (const to of takersOn(row.date)) {
          if (to.role !== from.role) continue;
          const next = give(list, row, to, state, context);
          if (!next) continue;
          moves.push({ shiftId: row.shiftId, from: from.id, to: to.id });
          return next;
        }
        state.addAssignment(row);
      }
    }
    return null;
  };

  // Each move takes hours from the regular nurses, so it ends.
  for (let next = nextMove(); next; next = nextMove()) list = next;
  return { assignments: list, moves };
}
