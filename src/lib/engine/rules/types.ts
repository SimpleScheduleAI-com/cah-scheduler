import type { NamedHoliday } from "@/lib/engine/scheduler/holiday-share";
import type { FairnessHistory } from "@/lib/history/fairness-history";
import type { ShiftNeed } from "@/lib/staffing/need";

export type RuleCategory =
  "staffing" | "rest" | "fairness" | "cost" | "skill" | "preference";
export type RuleType = "hard" | "soft";

export interface RuleViolation {
  ruleId: string;
  ruleName: string;
  ruleType: RuleType;
  shiftId: string;
  staffId?: string;
  description: string;
  penaltyScore?: number;
  /**
   * Set when a flag is not what its rule's name says, so that a reader can
   * tell it apart without its text: a shift that ends on the first day of
   * approved leave is a Staff Preference Match flag but no unmet preference.
   */
  kind?: "night-before-leave";
  /** A holiday flag's facts, for a list that says the shared ones once (1.38.1). */
  holiday?: HolidayFlag;
}

export interface HolidayFlag {
  worked: number;
  /** Holidays of the twelve months not on approved leave or before the hire date. */
  possible: number;
  above: boolean;
  fairNumber: number;
  /** The ones worked, with the days worked; with none, the possible ones. */
  named: NamedHoliday[];
}

export interface AssignmentInfo {
  id: string;
  shiftId: string;
  staffId: string;
  isChargeNurse: boolean;
  isOvertime: boolean;
  isFloat: boolean;
  floatFromUnit: string | null;
  date: string;
  shiftType: string;
  startTime: string;
  endTime: string;
  durationHours: number;
  unit: string;
}

export interface StaffInfo {
  id: string;
  firstName: string;
  lastName: string;
  role: string;
  employmentType: string;
  icuCompetencyLevel: number;
  isChargeNurseQualified: boolean;
  certifications: string[];
  fte: number;
  reliabilityRating: number;
  homeUnit: string | null;
  crossTrainedUnits: string[];
  weekendExempt: boolean;
  isActive: boolean;
  /** YYYY-MM-DD. Read by the fair number of weekends only (1.33.2). */
  hireDate?: string;
  preferences: {
    preferredShift: string;
    maxHoursPerWeek: number;
    maxConsecutiveDays: number;
    preferredDaysOff: string[];
    avoidWeekends: boolean;
  } | null;
}

export interface ShiftInfo {
  id: string;
  date: string;
  shiftType: string;
  startTime: string;
  endTime: string;
  durationHours: number;
  requiredStaffCount: number;
  requiresChargeNurse: boolean;
  actualCensus: number | null;
  censusBandId: string | null;
  unit: string;
  countsTowardStaffing: boolean;
  acuityLevel: string | null;
  acuityExtraStaff: number;
  sitterCount: number;
  /** Role-typed staffing need, set by buildContext. Read it via shiftNeed(). */
  need?: ShiftNeed;
}

export interface CensusBandInfo {
  id: string;
  unit?: string;
  color?: string;
  minPatients: number;
  maxPatients: number;
  requiredRNs: number;
  requiredLPNs: number;
  requiredCNAs: number;
  requiredRNsNight?: number | null;
  requiredLPNsNight?: number | null;
  requiredCNAsNight?: number | null;
  requiredChargeNurses: number;
  patientToNurseRatio: string;
}

export interface UnitConfig {
  id: string;
  name: string;
  weekendRuleType: "count_per_period" | "alternate_weekends";
  weekendShiftsRequired: number;
  schedulePeriodWeeks: number;
  holidayShiftsRequired: number;
  maxOnCallPerWeek: number;
  maxOnCallWeekendsPerMonth: number;
  maxConsecutiveWeekends: number;
  minStaffDay: number;
  minStaffNight: number;
}

export interface PRNAvailabilityInfo {
  staffId: string;
  availableDates: string[];
}

export interface StaffLeaveInfo {
  staffId: string;
  startDate: string;
  endDate: string;
  status: string;
}

export interface PublicHolidayInfo {
  date: string;
  name: string;
}

/** An outside assignment: a worked assignment of another schedule that the
 *  schedule being checked has to respect (design 7.5). It is one of: any
 *  schedule's assignment in the 7 days before the schedule starts or the 7
 *  days after it ends, or an assignment of a draft/published schedule of a
 *  different unit inside the schedule's dates. Lets the per-nurse rules see
 *  across the schedule boundary and across units. Context only: never itself
 *  reported as a violation. */
export interface PriorAssignmentInfo {
  staffId: string;
  date: string;
  startTime: string;
  endTime: string;
  durationHours: number;
  shiftType: string;
  /** the unit of the shift's definition (its real unit, for messages) */
  unit: string;
  /** always true for rows built by buildContext */
  outside?: boolean;
  /** the shift definition's name, for messages ("Day Shift") */
  shiftName?: string;
  /** the name of the schedule the shift is in, for messages */
  scheduleName?: string;
  /** before the schedule starts, inside its dates, or after it ends */
  window?: "before" | "inside" | "after";
  /** whether the shift counts toward staffing (overtime and 60-hour rules only count those) */
  countsTowardStaffing?: boolean;
}

export interface RuleContext {
  assignments: AssignmentInfo[];
  staffMap: Map<string, StaffInfo>;
  shiftMap: Map<string, ShiftInfo>;
  censusBands: CensusBandInfo[];
  unitConfig: UnitConfig | null;
  prnAvailability: PRNAvailabilityInfo[];
  staffLeaves: StaffLeaveInfo[];
  publicHolidays: PublicHolidayInfo[];
  scheduleStartDate: string;
  scheduleEndDate: string;
  scheduleUnit: string;
  ruleParameters: Record<string, unknown>;
  /** Outside assignments (see PriorAssignmentInfo): other schedules' working
   *  assignments the person already holds. The name is kept from when it held
   *  only the 7 days before the schedule. Optional — absent in legacy callers/tests. */
  priorAssignments?: PriorAssignmentInfo[];
  /** What earlier schedules say about each nurse's weekends (1.34.0): read by
   *  everything that counts weekends in a row, and by nothing that counts
   *  hours, rest or cost. Absent in legacy callers/tests. */
  fairnessHistory?: FairnessHistory;
  /** The hospital's limit on days in a row as the Rules page stores it (see
   *  `hospitalMaxConsecutiveDays` in rule-engine.ts). Not read by any rule
   *  evaluator (each reads its own `ruleParameters`); carried here so the
   *  schedule generator, which builds its context from this one, has it. */
  hospitalMaxConsecutiveDays?: number;
}

export interface RuleEvaluator {
  id: string;
  name: string;
  type: RuleType;
  category: RuleCategory;
  evaluate: (context: RuleContext) => RuleViolation[];
}

export interface EvaluationResult {
  isValid: boolean;
  hardViolations: RuleViolation[];
  softViolations: RuleViolation[];
  totalPenalty: number;
}
