/**
 * The one way of counting a schedule's shifts: places needed, filled and open,
 * shifts with no charge nurse and shifts that miss a required supervisor. The
 * dashboard, the menu's badges, the To do page, the leader summary and analytics
 * all read their numbers here, so a number on one page is the same number on
 * another.
 *
 * - Only people who work the shift count: a called-out, cancelled or given-away
 *   row is a record, not staff.
 * - A shift that does not count toward staffing (on-call) is left out of every
 *   number.
 * - Need and coverage are `needForShiftRow` and `computeCoverage`, as on the
 *   schedule page. "No charge nurse" and "no supervisor" are the answers of the
 *   rules themselves (`chargeNurseRule`, `level1PreceptorRule`,
 *   `level2SupervisionRule`) with the hospital's own parameters. One addition:
 *   the charge rule says nothing about a shift with nobody on it; here such a
 *   shift has no charge nurse.
 * - A rule the hospital switched off asks for nothing.
 *
 * Reads only.
 */
import { db } from "@/db";
import {
  assignment,
  rule,
  schedule,
  shift,
  shiftDefinition,
  staff,
} from "@/db/schema";
import { eq, inArray } from "drizzle-orm";
import { chargeNurseRule } from "@/lib/engine/rules/charge-nurse";
import {
  level1PreceptorRule,
  level2SupervisionRule,
} from "@/lib/engine/rules/competency-pairing";
import type { RuleContext, RuleEvaluator } from "@/lib/engine/rules/types";
import { hospitalToday, shiftHasEnded } from "@/lib/date/hospital-time";
import { addDays } from "@/lib/date/week";
import { countOf } from "@/lib/text/count";
import { computeCoverage, formatCounts, type Coverage } from "./coverage";
import {
  isWorkingStatus,
  loadStaffingInputs,
  needForShiftRow,
  type StaffingInputs,
} from "./load";
import type { ShiftNeed } from "./need";
import { filledPercent } from "./percent";

/** One shift of a schedule, counted. */
export interface ShiftCount {
  id: string;
  scheduleId: string;
  /** The unit of the schedule. */
  unit: string;
  date: string;
  name: string;
  shiftType: string;
  startTime: string;
  endTime: string;
  durationHours: number;
  /** False for on-call: the shift is in no number below. */
  countsTowardStaffing: boolean;
  need: ShiftNeed;
  coverage: Coverage;
  /** People who work it. */
  working: number;
  /** Places with nobody. */
  open: number;
  noCharge: boolean;
  noSupervisor: boolean;
  /** Any of the three: a full shift with no charge nurse is not fully staffed. */
  needsAttention: boolean;
  /** The same in plain words, one short sentence part each; empty when nothing is missing. */
  gaps: string[];
}

/** The numbers of a set of shifts. */
export interface CountTotals {
  shifts: number;
  needed: number;
  filled: number;
  open: number;
  /** Shifts with an open place. */
  short: number;
  noCharge: number;
  noSupervisor: number;
  /** Shifts with an open place, no charge nurse or no supervisor, each once. */
  needAttention: number;
  /** Full shifts with more people than they need. */
  extraStaff: number;
  /** Places filled of places needed, rounded down: 100 only when every place is filled. */
  fillRate: number;
}

type Working = {
  shiftId: string;
  staffId: string;
  isChargeNurse: boolean;
  role: string;
  person: typeof staff.$inferSelect;
};

/** The active rules' parameters by evaluator; null for a rule that is switched off. */
function ruleParameters(): (
  evaluator: string,
) => Record<string, unknown> | null {
  const stored = new Map<
    string,
    { active: boolean; params: Record<string, unknown> }
  >();
  for (const r of db.select().from(rule).all()) {
    const params = (r.parameters ?? {}) as Record<string, unknown>;
    const id = params.evaluator;
    if (typeof id !== "string" || stored.get(id)?.active) continue;
    stored.set(id, { active: r.isActive, params });
  }
  return (evaluator) => {
    const found = stored.get(evaluator);
    // A hospital whose rules were never loaded is held to the standard ones.
    if (!found) return {};
    return found.active ? found.params : null;
  };
}

/** Every shift of the given schedules, counted, by date and start time. */
export function shiftCounts(
  scheduleIds: readonly string[],
  inputs: StaffingInputs = loadStaffingInputs(),
): ShiftCount[] {
  if (scheduleIds.length === 0) return [];
  const rows = db
    .select({
      shift,
      def: shiftDefinition,
      unit: schedule.unit,
    })
    .from(shift)
    .innerJoin(shiftDefinition, eq(shift.shiftDefinitionId, shiftDefinition.id))
    .innerJoin(schedule, eq(shift.scheduleId, schedule.id))
    .where(inArray(shift.scheduleId, [...scheduleIds]))
    .all();
  const working: Working[] = db
    .select({
      shiftId: assignment.shiftId,
      staffId: assignment.staffId,
      isChargeNurse: assignment.isChargeNurse,
      status: assignment.status,
      person: staff,
    })
    .from(assignment)
    .innerJoin(staff, eq(assignment.staffId, staff.id))
    .where(inArray(assignment.scheduleId, [...scheduleIds]))
    .all()
    .filter((a) => isWorkingStatus(a.status))
    .map((a) => ({ ...a, role: a.person.role }));

  const byShift = new Map<string, Working[]>();
  for (const a of working) {
    const list = byShift.get(a.shiftId) ?? [];
    list.push(a);
    byShift.set(a.shiftId, list);
  }

  const counted = rows.filter((r) => r.def.countsTowardStaffing);
  const requiresCharge = (r: (typeof rows)[number]) =>
    r.shift.requiresChargeNurse ?? r.def.requiresChargeNurse;
  // What the three rules read of a schedule; nothing else of it is asked.
  const context = {
    assignments: working,
    staffMap: new Map(working.map((a) => [a.staffId, a.person])),
    shiftMap: new Map(
      counted.map((r) => [
        r.shift.id,
        {
          id: r.shift.id,
          date: r.shift.date,
          shiftType: r.def.shiftType,
          unit: r.def.unit,
          requiresChargeNurse: requiresCharge(r),
        },
      ]),
    ),
  };
  const parameters = ruleParameters();
  const violationsOf = (evaluator: RuleEvaluator) => {
    const params = parameters(evaluator.id);
    return params === null
      ? null
      : evaluator.evaluate({
          ...context,
          ruleParameters: params,
        } as unknown as RuleContext);
  };

  const charge = violationsOf(chargeNurseRule);
  const noCharge = new Set(charge?.map((v) => v.shiftId));

  const supervisor = new Map<string, Set<string>>();
  const missing = (shiftId: string, words: string) => {
    const set = supervisor.get(shiftId) ?? new Set<string>();
    supervisor.set(shiftId, set.add(words));
  };
  for (const v of violationsOf(level2SupervisionRule) ?? [])
    missing(v.shiftId, "no Level 4 or above RN");
  for (const v of violationsOf(level1PreceptorRule) ?? []) {
    const p = context.staffMap.get(v.staffId ?? "");
    missing(
      v.shiftId,
      `no Level 5 preceptor for ${p ? `${p.firstName} ${p.lastName}` : "a Level 1 nurse"}`,
    );
  }

  return rows
    .map((r): ShiftCount => {
      const people = byShift.get(r.shift.id) ?? [];
      const need = needForShiftRow(
        {
          shiftType: r.def.shiftType,
          unit: r.def.unit,
          requiredStaffCount: r.shift.requiredStaffCount,
          defRequiredStaffCount: r.def.requiredStaffCount,
          acuityExtraStaff: r.shift.acuityExtraStaff,
          censusBandId: r.shift.censusBandId,
          acuityLevel: r.shift.acuityLevel,
          actualCensus: r.shift.actualCensus,
          requiresChargeNurse: r.shift.requiresChargeNurse,
          defRequiresChargeNurse: r.def.requiresChargeNurse,
        },
        inputs,
      );
      const coverage = computeCoverage(
        people.map((a) => a.role),
        need,
      );
      const counts = r.def.countsTowardStaffing;
      const open = counts ? coverage.shortTotal : 0;
      const isNoCharge =
        noCharge.has(r.shift.id) ||
        (charge !== null &&
          counts &&
          people.length === 0 &&
          need.total > 0 &&
          requiresCharge(r));
      const supervisors = [...(supervisor.get(r.shift.id) ?? [])];
      return {
        id: r.shift.id,
        scheduleId: r.shift.scheduleId,
        unit: r.unit,
        date: r.shift.date,
        name: r.def.name,
        shiftType: r.def.shiftType,
        startTime: r.def.startTime,
        endTime: r.def.endTime,
        durationHours: r.def.durationHours,
        countsTowardStaffing: counts,
        need,
        coverage,
        working: people.length,
        open,
        noCharge: isNoCharge,
        noSupervisor: supervisors.length > 0,
        needsAttention: open > 0 || isNoCharge || supervisors.length > 0,
        gaps: [
          ...(open > 0
            ? [
                `${countOf(open, "place")} open (${formatCounts(coverage.short)})`,
              ]
            : []),
          ...(isNoCharge ? ["no charge nurse"] : []),
          ...supervisors,
        ],
      };
    })
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        a.startTime.localeCompare(b.startTime) ||
        a.unit.localeCompare(b.unit),
    );
}

/** The numbers of these shifts, added up. */
export function totalsOf(shifts: readonly ShiftCount[]): CountTotals {
  const counted = shifts.filter((s) => s.countsTowardStaffing);
  const howMany = (is: (s: ShiftCount) => boolean) => counted.filter(is).length;
  const needed = counted.reduce((n, s) => n + s.need.total, 0);
  const open = counted.reduce((n, s) => n + s.open, 0);
  return {
    shifts: counted.length,
    needed,
    filled: needed - open,
    open,
    short: howMany((s) => s.open > 0),
    noCharge: howMany((s) => s.noCharge),
    noSupervisor: howMany((s) => s.noSupervisor),
    needAttention: howMany((s) => s.needsAttention),
    extraStaff: howMany((s) => s.open === 0 && s.coverage.surplus > 0),
    fillRate: filledPercent(needed - open, needed),
  };
}

/**
 * The shifts that are over and the ones still to come, by the hospital's clock.
 * A shift that has begun and not ended is still to come: it can still be helped.
 */
export function splitByNow<
  T extends { date: string; startTime: string; durationHours: number },
>(shifts: readonly T[], now: Date = new Date()): { over: T[]; toCome: T[] } {
  const today = hospitalToday(now);
  const dayBeforeYesterday = addDays(today, -2);
  const out = { over: [] as T[], toCome: [] as T[] };
  for (const s of shifts) {
    // The clock is asked only for the few shifts near now.
    const over =
      s.date < dayBeforeYesterday || (s.date <= today && shiftHasEnded(s, now));
    (over ? out.over : out.toCome).push(s);
  }
  return out;
}

/** Several schedules' numbers as one: rates are worked out again, never averaged. */
export function addTotals(parts: readonly CountTotals[]): CountTotals {
  const sum = (of: (t: CountTotals) => number) =>
    parts.reduce((n, t) => n + of(t), 0);
  const needed = sum((t) => t.needed);
  const filled = sum((t) => t.filled);
  return {
    shifts: sum((t) => t.shifts),
    needed,
    filled,
    open: sum((t) => t.open),
    short: sum((t) => t.short),
    noCharge: sum((t) => t.noCharge),
    noSupervisor: sum((t) => t.noSupervisor),
    needAttention: sum((t) => t.needAttention),
    extraStaff: sum((t) => t.extraStaff),
    fillRate: filledPercent(filled, needed),
  };
}
