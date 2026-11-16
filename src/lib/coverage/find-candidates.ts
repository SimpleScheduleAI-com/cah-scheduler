import { db } from "@/db";
import {
  staff,
  assignment,
  shift,
  shiftDefinition,
  staffLeave,
  prnAvailability,
  unit as unitTable,
} from "@/db/schema";
import { eq, and, ne, gte, lte, or } from "drizzle-orm";
import { weekBounds, isWeekend, addDays, parseUTC } from "@/lib/date/week";
import { canBeCharge } from "@/lib/staffing/qualifications";
import { shiftCostFor } from "@/lib/cost/labor-cost";
import {
  canWorkInUnit,
  isQualifiedForUnit,
  notTrainedReason,
  resolveQualificationUnits,
} from "@/lib/staffing/unit-qualification";
import {
  SOURCE_BONUS,
  bestPickAdjustment,
  countRecentPickups,
  sameLicenseAdjustment,
} from "@/lib/coverage/scoring";
import {
  ROLE_RANK,
  countWeekendsInSchedulePeriod,
  countConsecutiveDaysBefore,
} from "@/lib/coverage/staff-history";

// Source preference bonus — kept small relative to competency so a large
// level mismatch can override tier preference. A non-OT regular nurse at the
// same competency level as a PRN nurse scores identically (overtime source
// bonus 10 + non-OT bonus 10 = 20, same as PRN source bonus 20).
// The bonus table itself lives in scoring.ts — the single definition both
// rankers share (see that module for the consolidation rationale).

export interface CandidateRecommendation {
  staffId: string;
  staffName: string;
  role: string;
  icuCompetencyLevel: number;
  isChargeNurseQualified: boolean;
  source: "float" | "per_diem" | "overtime" | "agency";
  reasons: string[]; // favourable or neutral facts only
  /**
   * Points against this candidate (shown with a cross). Recommendations stored
   * before 1.13.1 have no `cautions`; readers must treat a missing list as [].
   */
  cautions: string[];
  score: number;
  isOvertime: boolean;
  hoursThisWeek: number;
  /**
   * What this shift would cost with this candidate, on top of the hours she
   * already has this week (`hoursThisWeek`). Null when she has no hourly rate
   * (never 0 as if it were known). Manager screens only; no nurse-facing
   * route may pass it on. (Recommendations stored before the cost was added
   * lack both fields: the stored type in schema.ts has them optional.)
   */
  estimatedCost: number | null;
  /** Hours of this shift beyond 40 for her this week; 0 when the rate is unknown. */
  overtimeHours: number;
  fteHoursPerWeek?: number; // contracted weekly hours (fte * 40); only set for overtime-tier candidates
  restHoursBefore?: number; // hours of rest between candidate's last preceding shift and this one
  weekendsThisPeriod: number;
  consecutiveDaysBeforeShift: number;
}

export interface ShiftDetails {
  id: string;
  date: string;
  startTime: string;
  endTime: string;
  durationHours: number;
  unit: string;
  shiftType: string;
  scheduleId: string;
}

/** Context derived from the original staff member being replaced. */
interface VacancyContext {
  /** Role rank of the original staff — candidates below this rank are skipped. */
  requiredRoleRank: number;
  /** Stored role of the place left open; undefined for a plain unfilled shift. */
  openRole?: string;
  /** ICU competency level of the original staff — used as the scoring ceiling. */
  calledOutLevel: number;
  /** True when the original assignment carried the charge nurse role. */
  chargeRequired: boolean;
}

// ---------------------------------------------------------------------------
// Public entry point
// ---------------------------------------------------------------------------

/**
 * Find the top candidates to fill a shift, following escalation order:
 * 1. Float pool staff
 * 2. PRN (Per Diem) staff who are available
 * 3. Regular staff for overtime
 * 4. Agency (marked but requires external contact)
 */
export async function findCandidatesForShift(
  shiftId: string,
  excludeStaffId?: string,
  // Default 3 keeps the manager-facing "top recommendations" contract every
  // existing caller relies on. The nurse-facing open-shift board passes
  // Infinity: ALL rule-eligible nurses may see and raise a hand for a vacancy
  // (founder direction 2026-08-15) — top-3 is a phone-outreach concept, not a
  // visibility one.
  limit = 3,
): Promise<{
  candidates: CandidateRecommendation[];
  escalationStepsChecked: string[];
}> {
  const shiftRecord = db
    .select({
      id: shift.id,
      date: shift.date,
      startTime: shiftDefinition.startTime,
      endTime: shiftDefinition.endTime,
      durationHours: shiftDefinition.durationHours,
      unit: shiftDefinition.unit,
      shiftType: shiftDefinition.shiftType,
      scheduleId: shift.scheduleId,
    })
    .from(shift)
    .innerJoin(shiftDefinition, eq(shift.shiftDefinitionId, shiftDefinition.id))
    .where(eq(shift.id, shiftId))
    .get();

  if (!shiftRecord) {
    return { candidates: [], escalationStepsChecked: [] };
  }

  const vacancyContext = buildVacancyContext(shiftId, excludeStaffId);

  const allCandidates: CandidateRecommendation[] = [];
  const escalationStepsChecked: string[] = [];

  escalationStepsChecked.push("float");
  allCandidates.push(
    ...(await findFloatCandidates(shiftRecord, excludeStaffId, vacancyContext)),
  );

  escalationStepsChecked.push("per_diem");
  allCandidates.push(
    ...(await findPRNCandidates(shiftRecord, excludeStaffId, vacancyContext)),
  );

  escalationStepsChecked.push("overtime");
  allCandidates.push(
    ...(await findOvertimeCandidates(
      shiftRecord,
      excludeStaffId,
      vacancyContext,
    )),
  );

  // Agency is a last-resort tier. If this is a charge nurse shift, agency
  // staff cannot be charge-qualified, so including them would surface the same
  // hard-rule-violation warning we are trying to eliminate. Skip them entirely
  // — if there are zero qualified candidates, the UI already shows "No
  // coverage candidates found", which is the correct signal for the manager.
  escalationStepsChecked.push("agency");
  if (!vacancyContext.chargeRequired) {
    allCandidates.push({
      staffId: "agency",
      staffName: "Request Agency Staff",
      role: "Agency",
      icuCompetencyLevel: 0,
      isChargeNurseQualified: false,
      source: "agency",
      reasons: ["External staffing agency", "Requires phone call to agency"],
      cautions: ["Higher cost option"],
      score: 10,
      isOvertime: false,
      hoursThisWeek: 0,
      // A placeholder for a phone call, not a person: no rate to cost.
      estimatedCost: null,
      overtimeHours: 0,
      weekendsThisPeriod: 0,
      consecutiveDaysBeforeShift: 0,
    });
  }

  // Ordering rule: cost order, cheapest labor first.
  // 1. Agency ALWAYS last — 2-3x base pay, more expensive than overtime (1.5x),
  //    so it must never outrank internal staff even when they'd be on OT.
  // 2. Never rank an overtime candidate above an eligible straight-time one —
  //    reducing overtime cost is the core value proposition.
  // 3. Within a bucket, the existing score decides (float keeps its tier bonus).
  const sortedCandidates = allCandidates
    .sort((a, b) => {
      const aAgency = a.source === "agency" ? 1 : 0;
      const bAgency = b.source === "agency" ? 1 : 0;
      if (aAgency !== bAgency) return aAgency - bAgency;
      if (a.isOvertime !== b.isOvertime) return a.isOvertime ? 1 : -1;
      return b.score - a.score;
    })
    .slice(0, Number.isFinite(limit) ? limit : allCandidates.length);

  return { candidates: sortedCandidates, escalationStepsChecked };
}

// ---------------------------------------------------------------------------
// Vacancy context
// ---------------------------------------------------------------------------

function buildVacancyContext(
  shiftId: string,
  excludeStaffId?: string,
): VacancyContext {
  const defaults: VacancyContext = {
    requiredRoleRank: 0,
    calledOutLevel: 1,
    chargeRequired: false,
  };
  if (!excludeStaffId) return defaults;

  const originalStaff = db
    .select({ role: staff.role, icuCompetencyLevel: staff.icuCompetencyLevel })
    .from(staff)
    .where(eq(staff.id, excludeStaffId))
    .get();
  if (!originalStaff) return defaults;

  const originalAssignment = db
    .select({ isChargeNurse: assignment.isChargeNurse })
    .from(assignment)
    .where(
      and(
        eq(assignment.shiftId, shiftId),
        eq(assignment.staffId, excludeStaffId),
      ),
    )
    .get();

  return {
    requiredRoleRank: ROLE_RANK[originalStaff.role] ?? 0,
    openRole: originalStaff.role,
    calledOutLevel: originalStaff.icuCompetencyLevel ?? 1,
    chargeRequired: originalAssignment?.isChargeNurse === true,
  };
}

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

/**
 * Compute a candidate's score.
 *
 * Competency is the primary axis. effectiveLevel is capped at calledOutLevel
 * so a large over-qualification does not give an unfair tier advantage, but
 * being under-qualified always scores proportionally lower regardless of
 * employment tier (a Level 3 float never outranks a Level 5 regular nurse for
 * a Level 5 vacancy).
 *
 * Source bonus is kept small (30/20/10) so a 2-level competency gap (20 pts)
 * overrides the float-vs-overtime tier difference (20 pts).
 *
 * Non-OT regular staff receive +10 to match PRN source bonus (20 = 10+10),
 * ensuring a same-level, non-overtime regular nurse scores identically to a
 * PRN nurse — consistent with the reasoning that a nurse not yet at 40h is
 * no more expensive than a PRN shift.
 */
function candidateScore(
  candidateLevel: number,
  isChargeQualified: boolean,
  isHomeUnit: boolean,
  reliabilityRating: number,
  source: "float" | "per_diem" | "overtime" | "agency",
  hoursThisWeek: number,
  durationHours: number,
  vacancyContext: VacancyContext,
  licenseBonus: number,
): number {
  const effectiveLevel = Math.min(
    candidateLevel,
    vacancyContext.calledOutLevel,
  );
  const overflowLevel = Math.max(
    0,
    candidateLevel - vacancyContext.calledOutLevel,
  );
  let score = effectiveLevel * 10 + overflowLevel * 2;

  score += SOURCE_BONUS[source] ?? 0;
  score += reliabilityRating * 3;
  if (vacancyContext.chargeRequired && isChargeQualified) score += 15;
  if (source === "overtime" && hoursThisWeek + durationHours <= 40) score += 10;
  if (isHomeUnit) score += 5;
  score += licenseBonus;
  score += Math.max(0, 40 - hoursThisWeek) * 0.2; // prefer less-loaded staff

  return score;
}

/**
 * Cautions for one candidate: the shared adjustment's notes, plus the
 * "already covering a callout this week" warning. Both say the nurse has been
 * asked to cover lately, so the warning is added only when the adjustment did
 * not already add its "Covered ... rotating the ask" caution (one fact, one
 * line).
 */
function buildCautions(
  adjustmentNotes: string[],
  recentPickups: number,
  availability: { calloutWarning?: string },
): string[] {
  const cautions = [...adjustmentNotes];
  if (availability.calloutWarning && recentPickups === 0) {
    cautions.push(availability.calloutWarning);
  }
  return cautions;
}

/**
 * What this shift would cost with this candidate, on top of the hours she
 * already has this week. The rate is on the staff row the finder already read.
 */
function costFields(
  rate: number | null | undefined,
  durationHours: number,
  hoursThisWeek: number,
): { estimatedCost: number | null; overtimeHours: number } {
  const c = shiftCostFor(rate ?? null, durationHours, hoursThisWeek);
  return {
    estimatedCost: c ? c.cost : null,
    overtimeHours: c ? c.overtimeHours : 0,
  };
}

/** The hospital's unit names as stored. */
function storedUnitNames(): string[] {
  return db
    .select({ name: unitTable.name })
    .from(unitTable)
    .all()
    .map((u) => u.name);
}

/**
 * Whether a nurse is at home in, or qualified for, the shift's unit. Her stored
 * units are resolved against the unit table first (case and spacing), the same
 * way the rule context resolves them, so a value stored as "icu" still matches
 * a unit named "ICU".
 */
function unitStanding(
  s: { homeUnit: string | null; crossTrainedUnits: unknown },
  unitNames: readonly string[],
  unitName: string,
): { isHomeUnit: boolean; isQualified: boolean } {
  const units = resolveQualificationUnits(s, unitNames);
  return {
    isHomeUnit: units.homeUnit !== null && units.homeUnit === unitName,
    isQualified: isQualifiedForUnit(units, unitName),
  };
}

// ---------------------------------------------------------------------------
// Per-tier candidate finders
// ---------------------------------------------------------------------------

async function findFloatCandidates(
  shiftDetails: ShiftDetails,
  excludeStaffId: string | undefined,
  vacancyContext: VacancyContext,
): Promise<CandidateRecommendation[]> {
  const candidates: CandidateRecommendation[] = [];
  const unitNames = storedUnitNames();

  const floatStaff = db
    .select()
    .from(staff)
    .where(
      and(
        eq(staff.employmentType, "float"),
        eq(staff.isActive, true),
        excludeStaffId ? ne(staff.id, excludeStaffId) : undefined,
      ),
    )
    .all();

  for (const s of floatStaff) {
    if ((ROLE_RANK[s.role] ?? 0) < vacancyContext.requiredRoleRank) continue;

    const { isHomeUnit, isQualified } = unitStanding(
      s,
      unitNames,
      shiftDetails.unit,
    );
    if (!isQualified) continue;

    if (vacancyContext.chargeRequired && !canBeCharge(s)) continue;

    const availability = await checkStaffAvailability(s.id, shiftDetails, {
      trainingChecked: true,
    });
    if (!availability.available) continue;

    const reasons: string[] = ["Float pool staff - designed for coverage"];
    if (isHomeUnit) {
      reasons.push(`Home unit is ${shiftDetails.unit}`);
    } else {
      reasons.push(`Cross-trained for ${shiftDetails.unit}`);
    }
    if (s.icuCompetencyLevel >= 3)
      reasons.push(`Competency Level ${s.icuCompetencyLevel}`);
    if (vacancyContext.chargeRequired && s.isChargeNurseQualified)
      reasons.push("Charge nurse qualified");

    const hoursThisWeek = availability.hoursThisWeek;
    const weekendsThisPeriod = countWeekendsInSchedulePeriod(
      s.id,
      shiftDetails.scheduleId,
      shiftDetails.date,
    );
    const consecutiveDaysBeforeShift = countConsecutiveDaysBefore(
      s.id,
      shiftDetails.date,
    );
    const licenseAdj = sameLicenseAdjustment(s.role, vacancyContext.openRole);
    if (licenseAdj.reason) reasons.push(licenseAdj.reason);
    const recentPickups = countRecentPickups(s.id);
    const adj = bestPickAdjustment({
      restHoursBefore: availability.restHoursBefore,
      consecutiveDaysBeforeShift,
      weekendsThisPeriod,
      shiftIsWeekend: isWeekend(shiftDetails.date),
      recentPickups,
      hoursThisWeek,
      durationHours: shiftDetails.durationHours,
    });
    candidates.push({
      staffId: s.id,
      staffName: `${s.firstName} ${s.lastName}`,
      role: s.role,
      icuCompetencyLevel: s.icuCompetencyLevel,
      isChargeNurseQualified: s.isChargeNurseQualified,
      source: "float",
      reasons,
      cautions: buildCautions(adj.notes, recentPickups, availability),
      score:
        candidateScore(
          s.icuCompetencyLevel,
          s.isChargeNurseQualified,
          isHomeUnit,
          s.reliabilityRating,
          "float",
          hoursThisWeek,
          shiftDetails.durationHours,
          vacancyContext,
          licenseAdj.bonus,
        ) + adj.delta,
      isOvertime: hoursThisWeek + shiftDetails.durationHours > 40,
      hoursThisWeek,
      ...costFields(s.hourlyRate, shiftDetails.durationHours, hoursThisWeek),
      restHoursBefore: availability.restHoursBefore,
      weekendsThisPeriod,
      consecutiveDaysBeforeShift,
    });
  }

  return candidates;
}

async function findPRNCandidates(
  shiftDetails: ShiftDetails,
  excludeStaffId: string | undefined,
  vacancyContext: VacancyContext,
): Promise<CandidateRecommendation[]> {
  const candidates: CandidateRecommendation[] = [];
  const unitNames = storedUnitNames();

  const prnStaff = db
    .select()
    .from(staff)
    .where(
      and(
        eq(staff.employmentType, "per_diem"),
        eq(staff.isActive, true),
        excludeStaffId ? ne(staff.id, excludeStaffId) : undefined,
      ),
    )
    .all();

  for (const s of prnStaff) {
    if ((ROLE_RANK[s.role] ?? 0) < vacancyContext.requiredRoleRank) continue;

    const { isHomeUnit, isQualified } = unitStanding(
      s,
      unitNames,
      shiftDetails.unit,
    );
    if (!isQualified) continue;

    // PRN must have marked this date as available.
    // Build a Set from all records for this staff member (same logic as rule engine)
    // to guard against JSON-parsing edge cases.
    const prnAvail = db
      .select()
      .from(prnAvailability)
      .where(eq(prnAvailability.staffId, s.id))
      .all();
    const availableSet = new Set<string>();
    for (const a of prnAvail) {
      for (const d of (a.availableDates as string[]) ?? []) {
        availableSet.add(d);
      }
    }
    if (!availableSet.has(shiftDetails.date)) continue;

    if (vacancyContext.chargeRequired && !canBeCharge(s)) continue;

    const availability = await checkStaffAvailability(s.id, shiftDetails, {
      trainingChecked: true,
    });
    if (!availability.available) continue;

    const reasons: string[] = ["PRN staff - marked available for this date"];
    if (isHomeUnit) {
      reasons.push(`Home unit is ${shiftDetails.unit}`);
    } else {
      reasons.push(`Cross-trained for ${shiftDetails.unit}`);
    }
    if (s.reliabilityRating >= 4)
      reasons.push(`High reliability rating (${s.reliabilityRating}/5)`);
    if (vacancyContext.chargeRequired && s.isChargeNurseQualified)
      reasons.push("Charge nurse qualified");

    const hoursThisWeek = availability.hoursThisWeek;
    const weekendsThisPeriod = countWeekendsInSchedulePeriod(
      s.id,
      shiftDetails.scheduleId,
      shiftDetails.date,
    );
    const consecutiveDaysBeforeShift = countConsecutiveDaysBefore(
      s.id,
      shiftDetails.date,
    );
    const licenseAdj = sameLicenseAdjustment(s.role, vacancyContext.openRole);
    if (licenseAdj.reason) reasons.push(licenseAdj.reason);
    const recentPickups = countRecentPickups(s.id);
    const adj = bestPickAdjustment({
      restHoursBefore: availability.restHoursBefore,
      consecutiveDaysBeforeShift,
      weekendsThisPeriod,
      shiftIsWeekend: isWeekend(shiftDetails.date),
      recentPickups,
      hoursThisWeek,
      durationHours: shiftDetails.durationHours,
    });
    candidates.push({
      staffId: s.id,
      staffName: `${s.firstName} ${s.lastName}`,
      role: s.role,
      icuCompetencyLevel: s.icuCompetencyLevel,
      isChargeNurseQualified: s.isChargeNurseQualified,
      source: "per_diem",
      reasons,
      cautions: buildCautions(adj.notes, recentPickups, availability),
      score:
        candidateScore(
          s.icuCompetencyLevel,
          s.isChargeNurseQualified,
          isHomeUnit,
          s.reliabilityRating,
          "per_diem",
          hoursThisWeek,
          shiftDetails.durationHours,
          vacancyContext,
          licenseAdj.bonus,
        ) + adj.delta,
      isOvertime: false,
      hoursThisWeek,
      ...costFields(s.hourlyRate, shiftDetails.durationHours, hoursThisWeek),
      restHoursBefore: availability.restHoursBefore,
      weekendsThisPeriod,
      consecutiveDaysBeforeShift,
    });
  }

  return candidates;
}

async function findOvertimeCandidates(
  shiftDetails: ShiftDetails,
  excludeStaffId: string | undefined,
  vacancyContext: VacancyContext,
): Promise<CandidateRecommendation[]> {
  const candidates: CandidateRecommendation[] = [];
  const unitNames = storedUnitNames();

  const regularStaff = db
    .select()
    .from(staff)
    .where(
      and(
        or(
          eq(staff.employmentType, "full_time"),
          eq(staff.employmentType, "part_time"),
        ),
        eq(staff.isActive, true),
        excludeStaffId ? ne(staff.id, excludeStaffId) : undefined,
      ),
    )
    .all();

  for (const s of regularStaff) {
    if ((ROLE_RANK[s.role] ?? 0) < vacancyContext.requiredRoleRank) continue;

    const { isHomeUnit, isQualified } = unitStanding(
      s,
      unitNames,
      shiftDetails.unit,
    );
    if (!isQualified) continue;

    if (vacancyContext.chargeRequired && !canBeCharge(s)) continue;

    const availability = await checkStaffAvailability(s.id, shiftDetails, {
      trainingChecked: true,
    });
    if (!availability.available) continue;

    const hoursThisWeek = availability.hoursThisWeek;
    const wouldBeOvertime = hoursThisWeek + shiftDetails.durationHours > 40;

    const reasons: string[] = [];
    // Overtime/hours context is shown as a con in the UI — not included in reasons
    if (isHomeUnit) {
      reasons.push(`Home unit is ${shiftDetails.unit}`);
    } else {
      reasons.push(`Cross-trained for ${shiftDetails.unit}`);
    }
    if (s.flexHoursYearToDate < 20)
      reasons.push("Low flex hours YTD (fair distribution)");
    if (vacancyContext.chargeRequired && s.isChargeNurseQualified)
      reasons.push("Charge nurse qualified");

    const weekendsThisPeriod = countWeekendsInSchedulePeriod(
      s.id,
      shiftDetails.scheduleId,
      shiftDetails.date,
    );
    const consecutiveDaysBeforeShift = countConsecutiveDaysBefore(
      s.id,
      shiftDetails.date,
    );
    const licenseAdj = sameLicenseAdjustment(s.role, vacancyContext.openRole);
    if (licenseAdj.reason) reasons.push(licenseAdj.reason);
    const recentPickups = countRecentPickups(s.id);
    const adj = bestPickAdjustment({
      restHoursBefore: availability.restHoursBefore,
      consecutiveDaysBeforeShift,
      weekendsThisPeriod,
      shiftIsWeekend: isWeekend(shiftDetails.date),
      recentPickups,
      hoursThisWeek,
      durationHours: shiftDetails.durationHours,
    });
    candidates.push({
      staffId: s.id,
      staffName: `${s.firstName} ${s.lastName}`,
      role: s.role,
      icuCompetencyLevel: s.icuCompetencyLevel,
      isChargeNurseQualified: s.isChargeNurseQualified,
      source: "overtime",
      reasons,
      cautions: buildCautions(adj.notes, recentPickups, availability),
      score:
        candidateScore(
          s.icuCompetencyLevel,
          s.isChargeNurseQualified,
          isHomeUnit,
          s.reliabilityRating,
          "overtime",
          hoursThisWeek,
          shiftDetails.durationHours,
          vacancyContext,
          licenseAdj.bonus,
        ) + adj.delta,
      isOvertime: wouldBeOvertime,
      hoursThisWeek,
      ...costFields(s.hourlyRate, shiftDetails.durationHours, hoursThisWeek),
      fteHoursPerWeek: s.fte * 40,
      restHoursBefore: availability.restHoursBefore,
      weekendsThisPeriod,
      consecutiveDaysBeforeShift,
    });
  }

  return candidates;
}

// ---------------------------------------------------------------------------
// Availability check
// ---------------------------------------------------------------------------

interface AvailabilityResult {
  available: boolean;
  hoursThisWeek: number;
  reason?: string;
  restHoursBefore?: number;
  /** True when she is not trained for the shift's unit (`reason` says so). The
   *  fill routes refuse this with HTTP 400, other conflicts with 422. */
  notTrained?: boolean;
  /** Set when the candidate already has a callout_replacement assignment this week. */
  calloutWarning?: string;
}

/**
 * `trainingChecked`: the caller already dropped everyone not trained for the
 * unit (the three candidate finders do, with the same resolution), so the
 * unit check is skipped to save a query per candidate. The fill routes, which
 * run this on the staff id the page sends, leave it off.
 */
export async function checkStaffAvailability(
  staffId: string,
  shiftDetails: ShiftDetails,
  options: { trainingChecked?: boolean } = {},
): Promise<AvailabilityResult> {
  const shiftDate = parseUTC(shiftDetails.date);
  // Monday–Sunday week (canonical, UTC-safe). weekStart/weekEnd are YYYY-MM-DD strings.
  const { weekStart, weekEnd } = weekBounds(shiftDetails.date);

  // 0. Unit training: a nurse works only in her home unit or a unit she is
  // cross-trained for (agency staff are exempt). Every route that puts a nurse
  // on a shift runs this check on the staff id the page sends, so a stale or
  // hand-made request cannot place someone in a unit she is not trained for.
  const person = options.trainingChecked
    ? undefined
    : db
        .select({
          employmentType: staff.employmentType,
          homeUnit: staff.homeUnit,
          crossTrainedUnits: staff.crossTrainedUnits,
        })
        .from(staff)
        .where(eq(staff.id, staffId))
        .get();
  if (person) {
    const units = resolveQualificationUnits(person, storedUnitNames());
    if (!canWorkInUnit({ ...person, ...units }, shiftDetails.unit)) {
      return {
        available: false,
        hoursThisWeek: 0,
        reason: notTrainedReason(shiftDetails.unit),
        notTrained: true,
      };
    }
  }

  // 1. Approved leave
  const leaveRecords = db
    .select()
    .from(staffLeave)
    .where(
      and(
        eq(staffLeave.staffId, staffId),
        eq(staffLeave.status, "approved"),
        lte(staffLeave.startDate, shiftDetails.date),
        gte(staffLeave.endDate, shiftDetails.date),
      ),
    )
    .all();
  if (leaveRecords.length > 0) {
    return { available: false, hoursThisWeek: 0, reason: "On approved leave" };
  }

  // 2. Same-date assignments: check for overlap and insufficient same-day rest
  const sameDateRows = db
    .select({
      assignmentId: assignment.id,
      status: assignment.status,
      shiftDate: shift.date,
      durationHours: shiftDefinition.durationHours,
      startTime: shiftDefinition.startTime,
      endTime: shiftDefinition.endTime,
    })
    .from(assignment)
    .innerJoin(shift, eq(assignment.shiftId, shift.id))
    .innerJoin(shiftDefinition, eq(shift.shiftDefinitionId, shiftDefinition.id))
    .where(
      and(eq(assignment.staffId, staffId), eq(shift.date, shiftDetails.date)),
    )
    .all();

  // A callout means "I'm not coming in that day" — a nurse who called out of
  // ANY shift on this date is not a coverage candidate for the date, even for
  // a non-overlapping shift. (Fluidity review, founder 2026-08-15.) A manager
  // can still assign them manually; the recommender just won't suggest it.
  if (sameDateRows.some((a) => a.status === "called_out")) {
    return {
      available: false,
      hoursThisWeek: 0,
      reason: "Called out of a shift this day",
    };
  }

  // Only shifts the nurse is actually working can block via overlap/rest:
  // cancelled (leave-released) and swapped (given away) rows are not theirs.
  const existingAssignments = sameDateRows.filter(
    (a) => a.status !== "cancelled" && a.status !== "swapped",
  );

  for (const existing of existingAssignments) {
    if (
      shiftsOverlap(
        existing.startTime,
        existing.endTime,
        shiftDetails.startTime,
        shiftDetails.endTime,
      )
    ) {
      return {
        available: false,
        hoursThisWeek: 0,
        reason: "Already assigned to overlapping shift",
      };
    }
    const gapMins = sameDayShiftGapMinutes(
      existing.startTime,
      existing.endTime,
      shiftDetails.startTime,
      shiftDetails.endTime,
    );
    if (gapMins < 10 * 60) {
      return {
        available: false,
        hoursThisWeek: 0,
        reason: `Insufficient rest between same-day shifts (${Math.round(gapMins / 60)}h gap)`,
      };
    }
  }

  // 3. Weekly hours + 60h cap. Only hours the nurse will ACTUALLY work count:
  // called_out (didn't work it), cancelled (leave-released) and swapped
  // (given away) must all free the hours — otherwise a nurse who called out
  // of a 12h shift still ranks as if they were about to hit overtime
  // (fluidity gap found in founder review, 2026-08-15; the callout ranker and
  // the manual-assignment OT badge already excluded these).
  const weekAssignments = db
    .select({ durationHours: shiftDefinition.durationHours })
    .from(assignment)
    .innerJoin(shift, eq(assignment.shiftId, shift.id))
    .innerJoin(shiftDefinition, eq(shift.shiftDefinitionId, shiftDefinition.id))
    .where(
      and(
        eq(assignment.staffId, staffId),
        gte(shift.date, weekStart),
        lte(shift.date, weekEnd),
        ne(assignment.status, "cancelled"),
        ne(assignment.status, "called_out"),
        ne(assignment.status, "swapped"),
      ),
    )
    .all();
  const hoursThisWeek = weekAssignments.reduce(
    (sum, a) => sum + (a.durationHours || 0),
    0,
  );

  if (hoursThisWeek + shiftDetails.durationHours > 60) {
    return {
      available: false,
      hoursThisWeek,
      reason: "Would exceed 60 hours in 7 days",
    };
  }

  // 3b. On-call limits — max 1 on-call shift per week; max 1 on-call weekend per month.
  // Query on-call type assignments this week to enforce the weekly limit.
  const onCallThisWeek = db
    .select({ id: assignment.id })
    .from(assignment)
    .innerJoin(shift, eq(assignment.shiftId, shift.id))
    .innerJoin(shiftDefinition, eq(shift.shiftDefinitionId, shiftDefinition.id))
    .where(
      and(
        eq(assignment.staffId, staffId),
        eq(shiftDefinition.shiftType, "on_call"),
        gte(shift.date, weekStart),
        lte(shift.date, weekEnd),
        ne(assignment.status, "cancelled"),
        ne(assignment.status, "called_out"),
      ),
    )
    .all();
  if (onCallThisWeek.length >= 1) {
    return {
      available: false,
      hoursThisWeek,
      reason: "Already has an on-call shift this week (max 1/week)",
    };
  }

  // On-call weekend limit: max 1 per calendar month.
  if (isWeekend(shiftDetails.date)) {
    const monthStart = new Date(
      Date.UTC(shiftDate.getUTCFullYear(), shiftDate.getUTCMonth(), 1),
    );
    const monthEnd = new Date(
      Date.UTC(shiftDate.getUTCFullYear(), shiftDate.getUTCMonth() + 1, 0),
    );
    const onCallWeekendsThisMonth = db
      .select({ date: shift.date })
      .from(assignment)
      .innerJoin(shift, eq(assignment.shiftId, shift.id))
      .innerJoin(
        shiftDefinition,
        eq(shift.shiftDefinitionId, shiftDefinition.id),
      )
      .where(
        and(
          eq(assignment.staffId, staffId),
          eq(shiftDefinition.shiftType, "on_call"),
          gte(shift.date, monthStart.toISOString().slice(0, 10)),
          lte(shift.date, monthEnd.toISOString().slice(0, 10)),
          ne(assignment.status, "cancelled"),
          ne(assignment.status, "called_out"),
        ),
      )
      .all()
      .filter((r) => isWeekend(r.date));
    if (onCallWeekendsThisMonth.length >= 1) {
      return {
        available: false,
        hoursThisWeek,
        reason: "Already has an on-call weekend this month (max 1/month)",
      };
    }
  }

  // 4. Rest hours — check D-1 and D+1 assignments
  //
  // Bug fix: the previous code used `newStartHour - prevEndHour` for the D-1
  // rest gap, which treats both times as if they're on the same calendar day.
  // A nurse who finished a day shift at 19:00 on D-1 has 24h of rest before a
  // shift starting at 19:00 on D, not 0h. The correct formula spans midnight:
  //   regular D-1 shift → gap = 24h − prevEnd + newStart
  //   overnight D-1 shift (ends early on D) → gap = newStart − prevEnd
  //
  // Also added: D+1 check. If the candidate has a shift on D+1 and the new
  // shift is overnight, we verify they have ≥10h rest after finishing it.
  const prevDate = addDays(shiftDetails.date, -1);
  const nextDate = addDays(shiftDetails.date, 1);

  // Rest only matters against shifts the nurse actually works — a called-out
  // or swapped-away D-1 shift was NOT worked, so it must not manufacture a
  // phantom short-rest exclusion.
  const adjacentAssignments = db
    .select({
      date: shift.date,
      startTime: shiftDefinition.startTime,
      endTime: shiftDefinition.endTime,
    })
    .from(assignment)
    .innerJoin(shift, eq(assignment.shiftId, shift.id))
    .innerJoin(shiftDefinition, eq(shift.shiftDefinitionId, shiftDefinition.id))
    .where(
      and(
        eq(assignment.staffId, staffId),
        ne(assignment.status, "cancelled"),
        ne(assignment.status, "called_out"),
        ne(assignment.status, "swapped"),
        or(eq(shift.date, prevDate), eq(shift.date, nextDate)),
      ),
    )
    .all();

  const toMins = (t: string) => {
    const [h, m] = t.split(":").map(Number);
    return h * 60 + (m ?? 0);
  };
  const newStartMins = toMins(shiftDetails.startTime);
  // Overnight new shift: end is past midnight, so express as minutes from shiftDate midnight
  const newEndMins =
    shiftDetails.endTime <= shiftDetails.startTime
      ? toMins(shiftDetails.endTime) + 24 * 60
      : toMins(shiftDetails.endTime);

  let restHoursBefore: number | undefined;

  for (const adj of adjacentAssignments) {
    if (adj.date === prevDate) {
      // Gap from D-1 shift end → new shift start
      const adjEndMins = toMins(adj.endTime);
      const adjIsOvernight = adj.endTime <= adj.startTime;
      const gapMins = adjIsOvernight
        ? newStartMins - adjEndMins // overnight D-1 ends on D — gap is simple subtraction
        : 24 * 60 - adjEndMins + newStartMins; // regular D-1 ends on D-1 — gap spans midnight
      if (gapMins < 10 * 60) {
        return {
          available: false,
          hoursThisWeek,
          reason: `Insufficient rest before this shift (${Math.round(gapMins / 60)}h)`,
        };
      }
      if (restHoursBefore === undefined || gapMins / 60 < restHoursBefore) {
        restHoursBefore = gapMins / 60;
      }
    }

    if (adj.date === nextDate) {
      // Gap from new shift end → D+1 shift start
      // Express D+1 start as minutes from shiftDate midnight by adding 24h
      const nextStartFromD = toMins(adj.startTime) + 24 * 60;
      const gapMins = nextStartFromD - newEndMins;
      if (gapMins < 10 * 60) {
        return {
          available: false,
          hoursThisWeek,
          reason: `Insufficient rest after this shift (${Math.round(gapMins / 60)}h)`,
        };
      }
    }
  }

  // 5. Callout-replacement warning — not a hard block, but surfaces a note to the manager.
  // If the candidate already has a callout_replacement assignment this week, flag it so
  // the manager can make an informed decision rather than unknowingly stacking coverage.
  const calloutReplacementsThisWeek = db
    .select({ id: assignment.id })
    .from(assignment)
    .innerJoin(shift, eq(assignment.shiftId, shift.id))
    .where(
      and(
        eq(assignment.staffId, staffId),
        eq(assignment.assignmentSource, "callout_replacement"),
        gte(shift.date, weekStart),
        lte(shift.date, weekEnd),
        ne(assignment.status, "cancelled"),
        ne(assignment.status, "called_out"),
      ),
    )
    .all();
  const calloutWarning =
    calloutReplacementsThisWeek.length >= 1
      ? "Already covering one callout this week — confirm this is acceptable"
      : undefined;

  return { available: true, hoursThisWeek, restHoursBefore, calloutWarning };
}

// ---------------------------------------------------------------------------
// Time helpers
// ---------------------------------------------------------------------------

function shiftsOverlap(
  start1: string,
  end1: string,
  start2: string,
  end2: string,
): boolean {
  const toMinutes = (time: string) => {
    const [h, m] = time.split(":").map(Number);
    return h * 60 + m;
  };
  const s1 = toMinutes(start1);
  let e1 = toMinutes(end1);
  const s2 = toMinutes(start2);
  let e2 = toMinutes(end2);
  if (e1 < s1) e1 += 24 * 60;
  if (e2 < s2) e2 += 24 * 60;
  return s1 < e2 && s2 < e1;
}

/**
 * Returns the minimum forward time gap (in minutes) between two same-day
 * non-overlapping shifts. Both directions are checked and the smaller
 * positive gap is returned.
 *
 * Example: Day 07:00–19:00 then Night 19:00–07:00 → gap = 0 min.
 */
function sameDayShiftGapMinutes(
  start1: string,
  end1: string,
  start2: string,
  end2: string,
): number {
  const toMins = (t: string) => {
    const [h, m] = t.split(":").map(Number);
    return h * 60 + (m || 0);
  };
  const s1 = toMins(start1);
  let e1 = toMins(end1);
  const s2 = toMins(start2);
  let e2 = toMins(end2);
  if (e1 < s1) e1 += 24 * 60;
  if (e2 < s2) e2 += 24 * 60;
  const gapA = s2 - e1;
  const gapB = s1 - e2;
  const pos = [gapA, gapB].filter((g) => g >= 0);
  return pos.length > 0 ? Math.min(...pos) : Infinity;
}
