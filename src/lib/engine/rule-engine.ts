import { db } from "@/db";
import {
  staff,
  staffPreferences,
  shift,
  shiftDefinition,
  assignment,
  rule,
  censusBand,
  unit,
  staffLeave,
  publicHoliday,
  schedule,
} from "@/db/schema";
import { eq, and, gte, lt, ne } from "drizzle-orm";
import { getEvaluator } from "./rules";
import { matchUnitName } from "@/lib/units/names";
import { loadOutsideAssignments } from "@/lib/staffing/outside-assignments";
import { loadRealWork } from "@/lib/history/load-real-work";
import { computeShiftNeed } from "@/lib/staffing/need";
import { loadPrnDatesByStaff } from "@/lib/staffing/prn-dates";
import type { FairnessHistory } from "@/lib/history/fairness-history";
import { loadFairnessHistory } from "@/lib/history/load-fairness-history";
import type {
  RuleContext,
  EvaluationResult,
  AssignmentInfo,
  StaffInfo,
  ShiftInfo,
  CensusBandInfo,
  UnitConfig,
  PRNAvailabilityInfo,
  StaffLeaveInfo,
  PublicHolidayInfo,
  PriorAssignmentInfo,
} from "./rules/types";
import {
  addDays,
  utcDayOfWeek,
  getWeekendId,
} from "@/lib/engine/scheduler/state";

/**
 * Everything the rules and the generator read about one schedule. The record
 * of earlier schedules is loaded here unless the caller already holds it
 * (`opts.fairnessHistory`): a generation makes several contexts of the same
 * schedule and reads the record once. Null leaves it out: the builds that do
 * not count the runs nurses arrive with (1.34.1, runner.ts).
 */
export function buildContext(
  scheduleId: string,
  opts: { fairnessHistory?: FairnessHistory | null } = {},
): RuleContext {
  // Fetch the schedule to get unit and date range
  const scheduleRecord = db
    .select()
    .from(schedule)
    .where(eq(schedule.id, scheduleId))
    .get();

  const scheduleUnit = scheduleRecord?.unit ?? "ICU";
  const scheduleStartDate = scheduleRecord?.startDate ?? "";
  const scheduleEndDate = scheduleRecord?.endDate ?? "";

  // Fetch unit configuration
  const unitRecord = db
    .select()
    .from(unit)
    .where(and(eq(unit.name, scheduleUnit), eq(unit.isActive, true)))
    .get();

  const unitConfig: UnitConfig | null = unitRecord
    ? {
        id: unitRecord.id,
        name: unitRecord.name,
        weekendRuleType: unitRecord.weekendRuleType as
          "count_per_period" | "alternate_weekends",
        weekendShiftsRequired: unitRecord.weekendShiftsRequired,
        schedulePeriodWeeks: unitRecord.schedulePeriodWeeks,
        holidayShiftsRequired: unitRecord.holidayShiftsRequired,
        maxOnCallPerWeek: unitRecord.maxOnCallPerWeek,
        maxOnCallWeekendsPerMonth: unitRecord.maxOnCallWeekendsPerMonth,
        maxConsecutiveWeekends: unitRecord.maxConsecutiveWeekends,
        minStaffDay: unitRecord.minStaffDay,
        minStaffNight: unitRecord.minStaffNight,
      }
    : null;

  // Fetch all active assignments for this schedule.
  // Exclude called_out and cancelled — those staff are not working the shift and
  // should not trigger leave-conflict, rest-hours, or any other rule violation.
  const assignments = db
    .select({
      id: assignment.id,
      shiftId: assignment.shiftId,
      staffId: assignment.staffId,
      isChargeNurse: assignment.isChargeNurse,
      isOvertime: assignment.isOvertime,
      isFloat: assignment.isFloat,
      floatFromUnit: assignment.floatFromUnit,
      shiftDate: shift.date,
      shiftDefId: shift.shiftDefinitionId,
    })
    .from(assignment)
    .innerJoin(shift, eq(assignment.shiftId, shift.id))
    .where(
      and(
        eq(assignment.scheduleId, scheduleId),
        ne(assignment.status, "called_out"),
        ne(assignment.status, "cancelled"),
        ne(assignment.status, "swapped"),
      ),
    )
    .all();

  // Fetch shift definitions
  const shiftDefs = db.select().from(shiftDefinition).all();
  const shiftDefMap = new Map(shiftDefs.map((sd) => [sd.id, sd]));

  // Fetch all shifts for this schedule
  const shifts = db
    .select()
    .from(shift)
    .where(eq(shift.scheduleId, scheduleId))
    .all();

  // Build shift map
  const shiftMap = new Map<string, ShiftInfo>();
  for (const s of shifts) {
    const def = shiftDefMap.get(s.shiftDefinitionId);
    if (!def) continue;
    shiftMap.set(s.id, {
      id: s.id,
      date: s.date,
      shiftType: def.shiftType,
      startTime: def.startTime,
      endTime: def.endTime,
      durationHours: def.durationHours,
      requiredStaffCount: s.requiredStaffCount ?? def.requiredStaffCount,
      requiresChargeNurse: s.requiresChargeNurse ?? def.requiresChargeNurse,
      actualCensus: s.actualCensus,
      censusBandId: s.censusBandId ?? null,
      unit: def.unit,
      countsTowardStaffing: def.countsTowardStaffing,
      acuityLevel: s.acuityLevel,
      acuityExtraStaff: s.acuityExtraStaff ?? 0,
      sitterCount: s.sitterCount ?? 0,
    });
  }

  // Build assignment info
  const assignmentInfos: AssignmentInfo[] = assignments.map((a) => {
    const shiftInfo = shiftMap.get(a.shiftId);
    return {
      id: a.id,
      shiftId: a.shiftId,
      staffId: a.staffId,
      isChargeNurse: a.isChargeNurse,
      isOvertime: a.isOvertime,
      isFloat: a.isFloat,
      floatFromUnit: a.floatFromUnit,
      date: a.shiftDate,
      shiftType: shiftInfo?.shiftType ?? "",
      startTime: shiftInfo?.startTime ?? "",
      endTime: shiftInfo?.endTime ?? "",
      durationHours: shiftInfo?.durationHours ?? 0,
      unit: shiftInfo?.unit ?? scheduleUnit,
    };
  });

  // Fetch all staff with preferences
  const allStaff = db.select().from(staff).all();
  const allPrefs = db.select().from(staffPreferences).all();
  const prefsMap = new Map(allPrefs.map((p) => [p.staffId, p]));

  // A nurse's home unit and cross-trained units are stored as typed (the staff
  // API does not normalise them). Resolve each against the stored unit names
  // once, here, so everything downstream compares clean values: a match becomes
  // the unit's stored name; a home unit that names no stored unit becomes null
  // (float-pool staff); an unmatched cross-trained entry is dropped.
  const unitNames = db
    .select({ name: unit.name })
    .from(unit)
    .all()
    .map((u) => u.name);

  const staffMap = new Map<string, StaffInfo>();
  for (const s of allStaff) {
    const pref = prefsMap.get(s.id);
    staffMap.set(s.id, {
      id: s.id,
      firstName: s.firstName,
      lastName: s.lastName,
      role: s.role,
      employmentType: s.employmentType,
      icuCompetencyLevel: s.icuCompetencyLevel,
      isChargeNurseQualified: s.isChargeNurseQualified,
      certifications: (s.certifications as string[]) ?? [],
      fte: s.fte,
      reliabilityRating: s.reliabilityRating,
      homeUnit: s.homeUnit ? matchUnitName(s.homeUnit, unitNames) : null,
      crossTrainedUnits: ((s.crossTrainedUnits as string[]) ?? []).flatMap(
        (name) => {
          const stored = matchUnitName(name, unitNames);
          return stored === null ? [] : [stored];
        },
      ),
      weekendExempt: s.weekendExempt,
      isActive: s.isActive,
      hireDate: s.hireDate,
      preferences: pref
        ? {
            preferredShift: pref.preferredShift ?? "any",
            maxHoursPerWeek: pref.maxHoursPerWeek ?? 40,
            maxConsecutiveDays: pref.maxConsecutiveDays ?? 3,
            preferredDaysOff: (pref.preferredDaysOff as string[]) ?? [],
            avoidWeekends: pref.avoidWeekends ?? false,
          }
        : null,
    });
  }

  // Fetch census bands
  const bands = db
    .select()
    .from(censusBand)
    .where(eq(censusBand.isActive, true))
    .all();
  const censusBandInfos: CensusBandInfo[] = bands.map((b) => ({
    id: b.id,
    unit: b.unit,
    color: b.color,
    minPatients: b.minPatients,
    maxPatients: b.maxPatients,
    requiredRNs: b.requiredRNs,
    requiredLPNs: b.requiredLPNs,
    requiredCNAs: b.requiredCNAs,
    requiredRNsNight: b.requiredRNsNight,
    requiredLPNsNight: b.requiredLPNsNight,
    requiredCNAsNight: b.requiredCNAsNight,
    requiredChargeNurses: b.requiredChargeNurses,
    patientToNurseRatio: b.patientToNurseRatio,
  }));

  // Attach the role-typed need to every shift, computed from the raw shift and
  // definition values (bands are matched by unit inside computeShiftNeed), then
  // overwrite the headcount fields the scheduler reads so it fills the same
  // total the checker counts. acuityExtraStaff is zeroed because the need
  // already includes it; summing both would double-count.
  for (const [shiftId, shiftInfo] of shiftMap) {
    const need = computeShiftNeed(
      {
        shiftType: shiftInfo.shiftType,
        unit: shiftInfo.unit,
        requiredStaffCount: shiftInfo.requiredStaffCount,
        acuityExtraStaff: shiftInfo.acuityExtraStaff,
        censusBandId: shiftInfo.censusBandId,
        acuityLevel: shiftInfo.acuityLevel,
        actualCensus: shiftInfo.actualCensus,
        requiresChargeNurse: shiftInfo.requiresChargeNurse,
      },
      censusBandInfos,
      unitConfig,
    );
    shiftMap.set(shiftId, {
      ...shiftInfo,
      need,
      requiredStaffCount: need.total,
      acuityExtraStaff: 0,
    });
  }

  // Fetch PRN availability — load all submissions across all schedules, then
  // aggregate dates per staff. The eligibility check already gates by date, so
  // loading across scheduleIds is safe and means PRN staff with standing
  // availability don't lose it just because a new schedule was created.
  const prnAvailabilityInfos: PRNAvailabilityInfo[] = [
    ...loadPrnDatesByStaff().entries(),
  ].map(([staffId, dates]) => ({ staffId, availableDates: [...dates] }));

  // Fetch approved staff leaves that overlap with schedule dates, and those
  // that start the day after it ends: the schedule's last night ends on that
  // day (endsOnLeave, scheduler/night-before-leave.ts). No shift starts on it,
  // so the leave rule and the contract targets read nothing from them.
  const staffLeaveRecords = db
    .select()
    .from(staffLeave)
    .where(eq(staffLeave.status, "approved"))
    .all()
    .filter((l) => {
      // Check if leave overlaps with schedule
      return (
        l.startDate <= addDays(scheduleEndDate, 1) &&
        l.endDate >= scheduleStartDate
      );
    });

  const staffLeaveInfos: StaffLeaveInfo[] = staffLeaveRecords.map((l) => ({
    staffId: l.staffId,
    startDate: l.startDate,
    endDate: l.endDate,
    status: l.status,
  }));

  // Fetch public holidays within schedule range
  const publicHolidayRecords = db
    .select()
    .from(publicHoliday)
    .where(eq(publicHoliday.isActive, true))
    .all()
    .filter((h) => h.date >= scheduleStartDate && h.date <= scheduleEndDate);

  const publicHolidayInfos: PublicHolidayInfo[] = publicHolidayRecords.map(
    (h) => ({
      date: h.date,
      name: h.name,
    }),
  );

  // Historical weekend counts — look back one schedule period before this schedule starts.
  // Used by the scheduler's scoring function so nurses who worked many weekends recently
  // are deprioritised for weekend slots in the new period, preventing the same staff from
  // always landing on weekends in every successive schedule generation.
  const historicalWeekendCounts = new Map<string, number>();
  const priorAssignments: PriorAssignmentInfo[] = [];
  let fairnessHistory = opts.fairnessHistory ?? undefined;
  if (scheduleStartDate) {
    // The record of earlier schedules: weekends worked over 26 weeks, for the
    // counts of weekends in a row. Apart from priorAssignments below, which
    // feed hours, rest and cost and stay the 7 days they always were.
    if (opts.fairnessHistory === undefined)
      fairnessHistory = loadFairnessHistory(
        { id: scheduleId, unit: scheduleUnit, startDate: scheduleStartDate },
        staffMap.values(),
      );
    const lookbackWeeks = unitConfig?.schedulePeriodWeeks ?? 6;
    const lookbackStartStr = addDays(scheduleStartDate, -lookbackWeeks * 7);
    // The 7 days immediately before the schedule are returned as
    // priorAssignments (and seeded into the scheduler's state), so the
    // historical weekend window stops where the prior window begins —
    // otherwise the last pre-schedule weekend would be counted twice.
    const priorWindowStart = addDays(scheduleStartDate, -7);

    const target = {
      id: scheduleId,
      unit: scheduleUnit,
      startDate: scheduleStartDate,
      endDate: scheduleEndDate,
    };
    const real = loadRealWork(target);
    const histRows = db
      .select({
        staffId: assignment.staffId,
        scheduleId: assignment.scheduleId,
        date: shift.date,
      })
      .from(assignment)
      .innerJoin(shift, eq(assignment.shiftId, shift.id))
      .where(
        and(
          gte(shift.date, lookbackStartStr),
          lt(shift.date, priorWindowStart),
          ne(assignment.status, "called_out"),
          ne(assignment.status, "cancelled"),
          ne(assignment.status, "swapped"),
        ),
      )
      .all()
      .filter((r) => real.counts(r));

    // Count distinct weekend UNITS per staff (Sat+Sun of same week = 1 weekend).
    // Using a Set of Saturday-anchored weekend IDs mirrors the semantics of
    // getWeekendCount() in SchedulerState — a nurse working both Sat and Sun
    // of the same weekend counts as 1, not 2.
    const historicalWeekendIds = new Map<string, Set<string>>();
    for (const row of histRows) {
      const day = utcDayOfWeek(row.date);
      if (day === 0 || day === 6) {
        const weekendId = getWeekendId(row.date);
        const ids = historicalWeekendIds.get(row.staffId) ?? new Set<string>();
        ids.add(weekendId);
        historicalWeekendIds.set(row.staffId, ids);
      }
    }
    for (const [staffId, ids] of historicalWeekendIds) {
      historicalWeekendCounts.set(staffId, ids.size);
    }

    // Outside assignments (design 7.5): working assignments of OTHER
    // schedules this schedule has to respect, from the one shared loader.
    priorAssignments.push(...loadOutsideAssignments(target));
  }

  return {
    assignments: assignmentInfos,
    staffMap,
    shiftMap,
    censusBands: censusBandInfos,
    unitConfig,
    prnAvailability: prnAvailabilityInfos,
    staffLeaves: staffLeaveInfos,
    publicHolidays: publicHolidayInfos,
    scheduleStartDate,
    scheduleEndDate,
    scheduleUnit,
    ruleParameters: {},
    historicalWeekendCounts,
    priorAssignments,
    fairnessHistory,
    hospitalMaxConsecutiveDays: hospitalMaxConsecutiveDays(),
  };
}

/**
 * The hospital's limit on days in a row as the Rules page stores it: the
 * `maxConsecutiveDays` of the active rule whose evaluator is
 * "max-consecutive", when it is a whole number of 1 or more. Undefined when
 * the rule is switched off or the value is unusable (the generator then keeps
 * its own ceiling of 5).
 */
export function hospitalMaxConsecutiveDays(): number | undefined {
  for (const r of db.select().from(rule).where(eq(rule.isActive, true)).all()) {
    const params = (r.parameters ?? {}) as Record<string, unknown>;
    if (params.evaluator !== "max-consecutive") continue;
    const n = params.maxConsecutiveDays;
    return typeof n === "number" && Number.isInteger(n) && n >= 1
      ? n
      : undefined;
  }
  return undefined;
}

export function evaluateSchedule(scheduleId: string): EvaluationResult {
  const context = buildContext(scheduleId);

  // Fetch active rules
  const activeRules = db
    .select()
    .from(rule)
    .where(eq(rule.isActive, true))
    .all();

  const hardViolations: EvaluationResult["hardViolations"] = [];
  const softViolations: EvaluationResult["softViolations"] = [];

  for (const r of activeRules) {
    const params = r.parameters as Record<string, unknown>;
    const evaluatorId = params.evaluator as string;
    if (!evaluatorId) continue;

    const evaluator = getEvaluator(evaluatorId);
    if (!evaluator) continue;

    // Merge rule parameters into context
    const ruleContext: RuleContext = {
      ...context,
      ruleParameters: params,
    };

    const violations = evaluator.evaluate(ruleContext);

    for (const v of violations) {
      if (r.ruleType === "hard") {
        hardViolations.push(v);
      } else {
        softViolations.push({
          ...v,
          penaltyScore: (v.penaltyScore ?? 1) * r.weight,
        });
      }
    }
  }

  const totalPenalty = softViolations.reduce(
    (sum, v) => sum + (v.penaltyScore ?? 0),
    0,
  );

  return {
    isValid: hardViolations.length === 0,
    hardViolations,
    softViolations,
    totalPenalty,
  };
}
