import type {
  ShiftInfo,
  StaffInfo,
  PRNAvailabilityInfo,
  StaffLeaveInfo,
  UnitConfig,
  PublicHolidayInfo,
} from "@/lib/engine/rules/types";
import type { FairnessHistory } from "@/lib/history/fairness-history";
import type { LaterWeekends } from "@/lib/history/later-weekends";
import type { WeekendShareOutcome } from "./weekend-share-step";

/**
 * The order in which the generator prefers who works a place: "balanced"
 * (staff with no overtime, staff on one extra shift, agency, ...), "fairness"
 * (agency before any staff overtime) or "cost" (among staff with no overtime
 * Balanced's shape, the exact role and then within contract, before the
 * cheapest shift in dollars; dollars first only when everyone is overtime or
 * agency; Balanced's tiers when there are no rates).
 * Carried by the weight profile; choice.ts is the one place it is read.
 */
export type CostPolicy = "balanced" | "fairness" | "cost";

export interface WeightProfile {
  overtime: number;
  preference: number;
  weekendCount: number;
  consecutiveWeekends: number;
  holidayFairness: number;
  skillMix: number;
  float: number;
  chargeClustering: number;
  /** Flat penalty for using agency nurses (markup cost 2–3× base pay vs OT at 1.5×). */
  agency: number;
  /** The cost order the generator uses for this profile (see CostPolicy). */
  costPolicy: CostPolicy;
  /**
   * When true, the weekend sweep takes no exchange that adds a missed
   * preference (the count of `preferenceChecks`). The runner sets it for the
   * sweep of the Fairness candidate it derives from Balanced; no profile sets it.
   */
  protectPreferences?: boolean;
  /**
   * When true, the weekend sweep exchanges only two shifts of the same length
   * that are both on call or both not, so each nurse's paid hours stay exactly
   * what they were. The runner sets it for Balanced's free exchanges
   * (`takeFreeFairnessExchanges`); no profile sets it.
   */
  equalHoursOnly?: boolean;
}

export interface AssignmentDraft {
  shiftId: string;
  staffId: string;
  date: string;
  shiftType: string;
  startTime: string;
  endTime: string;
  durationHours: number;
  unit: string;
  isChargeNurse: boolean;
  isOvertime: boolean;
  isFloat: boolean;
  floatFromUnit: string | null;
  /** Set on rows seeded from other schedules (outside assignments): context
   *  for the state, never returned, moved or counted as this schedule's own. */
  outside?: true;
  /** Outside rows only: where the row falls relative to this schedule's dates. */
  outsideWindow?: "before" | "inside" | "after";
  /** Outside rows only: the shift definition's name, for messages. */
  shiftName?: string;
  /** The name of the other schedule it is in, for messages. */
  scheduleName?: string;
  /** Outside rows only: false when the shift does not count toward staffing
   *  (the overtime rule leaves such rows out of the week's hours). */
  countsTowardStaffing?: boolean;
}

export interface UnderstaffedShift {
  shiftId: string;
  date: string;
  shiftType: string;
  unit: string;
  required: number;
  assigned: number;
  /** Places still short by role, e.g. "1 RN, 1 LVN" (absent when only charge is missing). */
  shortByRole?: string;
  reasons: string[];
}

export interface GenerationResult {
  assignments: AssignmentDraft[];
  understaffed: UnderstaffedShift[];
  /**
   * Weekend shifts handed off from regular nurses over the weekend limit
   * (`handOffExtraWeekends`, agency.ts; the Fairness builds only). Absent when
   * none moved.
   */
  weekendHandOffs?: {
    perDiem: number;
    staff: number;
    agency: number;
    traded: number;
  };
  /**
   * What the final fill's last resort did on shifts that already had everyone
   * they needed (`FinalFillReport`, repair.ts, 1.27.1). Absent when both
   * counts are 0, and when the caller runs the final fill itself
   * (`callerRunsClosingPhase`).
   */
  finalFill?: { gaveUpPlace: number; keptExtra: number };
  /**
   * What the weekend trade did on this build (`finishWithWeekendTrade`,
   * weekend-share-step.ts, 1.33.0). Absent when the caller runs the closing
   * phase itself (`callerRunsClosingPhase`).
   */
  weekendTrade?: WeekendShareOutcome;
}

export interface SchedulerContext {
  scheduleId: string;
  /** All shift slots that need to be filled */
  shifts: ShiftInfo[];
  /** Shift lookup by ID — O(1) alternative to shifts.find() */
  shiftMap: Map<string, ShiftInfo>;
  /** Flat list of all active staff */
  staffList: StaffInfo[];
  /** Staff lookup by ID */
  staffMap: Map<string, StaffInfo>;
  prnAvailability: PRNAvailabilityInfo[];
  staffLeaves: StaffLeaveInfo[];
  unitConfig: UnitConfig | null;
  scheduleUnit: string;
  publicHolidays: PublicHolidayInfo[];
  /** Outside assignments (other schedules' working assignments: the 7 days
   *  before and after the period from any schedule, and other units' draft or
   *  published rows inside it), mapped to draft shape with synthetic shiftIds
   *  and `outside: true`. Seeded into SchedulerState (but never returned in
   *  results) so overlap, rest, consecutive-days, weekly and 60h-window checks
   *  see across the schedule boundary and across units. */
  priorAssignments?: AssignmentDraft[];
  /** What earlier schedules say about each nurse's weekends (1.34.0). Read
   *  by the counts of weekends in a row and the six-month share; its weekends are never rows in
   *  SchedulerState, so hours, rest and cost do not see them. The same object
   *  for every build of a generation. */
  fairnessHistory?: FairnessHistory;
  /** The weekends each nurse works in later schedules that exist already
   *  (1.37.2), as far as a run of them can go. Read by the counts of weekends
   *  in a row alone; hours, rest and cost see `priorAssignments` only. Absent
   *  when nobody works a weekend after this schedule. */
  laterWeekends?: LaterWeekends;
  /** Weekends worked just before this schedule (`recentWeekends`): a tie-break in
   *  the score, only on the builds made without the six-month share (1.35.1). */
  recentWeekends?: ReadonlyMap<string, number>;
  /** Hourly rate per staff id (null = no rate on file). Present only for a run
   *  under the "cost" policy that was given rates (generateSchedule's
   *  `opts.hourlyRates`); absent = the generator has no rates and "cost"
   *  behaves as "balanced". Never set for Balanced or Fairness. */
  hourlyRates?: Map<string, number | null>;
  /** The hospital's limit on days in a row as the Rules page stores it (the
   *  active Maximum Consecutive Days rule's `maxConsecutiveDays`), when it is
   *  a whole number of 1 or more. The ceiling of repair's last resort
   *  (`tryPastOwnLimit`), so the generator cannot make a run the checker then
   *  reports as a compliance issue. Absent = 5. */
  hospitalMaxConsecutiveDays?: number;
}

// Re-export types from rules for convenience
export type { ShiftInfo, StaffInfo, UnitConfig };
