import { isWeekend } from "@/lib/date/week";
import { shiftCostFor } from "@/lib/cost/labor-cost";
import {
  SOURCE_BONUS,
  bestPickAdjustment,
  byCostOrder,
  countRecentPickups,
  sameLicenseAdjustment,
} from "@/lib/coverage/scoring";
import {
  countWeekendsInSchedulePeriod,
  countConsecutiveDaysBefore,
} from "@/lib/coverage/staff-history";
import {
  placeCheckFor,
  whyNobody,
  type PlaceCheck,
} from "@/lib/coverage/place-check";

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

type RankedCandidate = CandidateRecommendation & { leftAlone: number };

// ---------------------------------------------------------------------------
// Public entry point
// ---------------------------------------------------------------------------

/**
 * Find the top candidates to fill a shift, following escalation order:
 * 1. Float pool staff
 * 2. PRN (Per Diem) staff who are available
 * 3. Regular staff for overtime
 * 4. The agency nurses on the hospital's staff list
 *
 * After them comes one entry that names nobody (staffId "agency"): ask an
 * outside agency.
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
  /** Set when none of the hospital's own staff can take the shift: why, in one line. */
  nobodyReason?: string;
  /** The place needs a nurse who can be charge: what an agency is asked for. */
  chargePlace?: boolean;
}> {
  const place = placeCheckFor(shiftId, excludeStaffId);
  if (!place) {
    return { candidates: [], escalationStepsChecked: [] };
  }

  const ownStaff: RankedCandidate[] = [];
  const escalationStepsChecked: string[] = [];
  for (const tier of ["float", "per_diem", "overtime"] as const) {
    escalationStepsChecked.push(tier);
    ownStaff.push(...findTierCandidates(place, tier));
  }
  // Agency is the last resort. The agency nurses on the staff list are asked the
  // same place check as everybody else, the charge duty included.
  escalationStepsChecked.push("agency");
  const agencyNurses = findTierCandidates(place, "agency");

  let nobodyReason = ownStaff.length === 0 ? whyNobody(place) : undefined;
  if (nobodyReason && place.chargeRequired)
    nobodyReason += ` If you call an agency: ask for ${place.agencyRequest}.`;

  // Ordering rule: cost order, cheapest labor first (byCostOrder in scoring.ts,
  // shared with the callout list): agency always last, then no overtime before
  // overtime, then the score (float keeps its tier bonus).
  const key = (c: RankedCandidate) => ({
    agency: c.source === "agency",
    overtime: c.isOvertime,
    score: c.score,
    leftAlone: c.leftAlone,
  });
  const people = [...ownStaff, ...agencyNurses]
    .sort((a, b) => byCostOrder(key(a), key(b)))
    .map((ranked): CandidateRecommendation => {
      // For the order only; the sentences themselves are in `cautions`.
      const { leftAlone, ...candidate } = ranked;
      void leftAlone;
      return candidate;
    });
  // Asking an outside agency names nobody, so it comes after every person. A
  // charge place has no such entry: whom to ask for is said by `chargePlace` and
  // `nobodyReason`.
  const allCandidates = place.chargeRequired
    ? people
    : [...people, outsideAgency(place)];
  const sortedCandidates = allCandidates.slice(
    0,
    Number.isFinite(limit) ? limit : allCandidates.length,
  );

  return {
    candidates: sortedCandidates,
    escalationStepsChecked,
    ...(nobodyReason ? { nobodyReason } : {}),
    ...(place.chargeRequired ? { chargePlace: true } : {}),
  };
}

/** The entry for a phone call to an outside agency: no person, so no rate to cost. */
function outsideAgency(place: PlaceCheck): CandidateRecommendation {
  return {
    staffId: "agency",
    staffName: "Request Agency Staff",
    role: "Agency",
    icuCompetencyLevel: 0,
    isChargeNurseQualified: false,
    source: "agency",
    reasons: [
      `Ask for ${place.agencyRequest}`,
      "External staffing agency",
      "Requires phone call to agency",
    ],
    cautions: ["Higher cost option", ...place.agencyCautions],
    score: 10,
    isOvertime: false,
    hoursThisWeek: 0,
    estimatedCost: null,
    overtimeHours: 0,
    weekendsThisPeriod: 0,
    consecutiveDaysBeforeShift: 0,
  };
}

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

/**
 * Compute a candidate's score.
 *
 * Competency is the primary axis. effectiveLevel is capped at the leaving nurse's level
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
  place: PlaceCheck,
  licenseBonus: number,
): number {
  const effectiveLevel = Math.min(candidateLevel, place.openLevel);
  const overflowLevel = Math.max(0, candidateLevel - place.openLevel);
  let score = effectiveLevel * 10 + overflowLevel * 2;

  score += SOURCE_BONUS[source] ?? 0;
  score += reliabilityRating * 3;
  if (place.chargeRequired && isChargeQualified) score += 15;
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

// ---------------------------------------------------------------------------
// Candidates of one tier
// ---------------------------------------------------------------------------

type StaffRow = PlaceCheck["staff"][number];
type Tier = CandidateRecommendation["source"];

const TIER_EMPLOYMENT: Record<Tier, readonly StaffRow["employmentType"][]> = {
  float: ["float"],
  per_diem: ["per_diem"],
  overtime: ["full_time", "part_time"],
  agency: ["agency"],
};

function tierReasons(place: PlaceCheck, tier: Tier, s: StaffRow): string[] {
  const reasons: string[] = [];
  if (tier === "float")
    reasons.push("Float pool staff - designed for coverage");
  if (tier === "per_diem")
    reasons.push("PRN staff - marked available for this date");
  // Overtime/hours context is shown as a con in the UI, not included in reasons.
  if (place.isHomeUnit(s)) reasons.push(`Home unit is ${place.shift.unit}`);
  // Agency staff are exempt from unit training, so nothing is claimed about it.
  else if (tier === "agency") reasons.push("Agency nurse on your staff list");
  else reasons.push(`Cross-trained for ${place.shift.unit}`);
  if (tier === "float" && s.icuCompetencyLevel >= 3)
    reasons.push(`Competency Level ${s.icuCompetencyLevel}`);
  if (tier === "per_diem" && s.reliabilityRating >= 4)
    reasons.push(`High reliability rating (${s.reliabilityRating}/5)`);
  if (tier === "overtime" && s.flexHoursYearToDate < 20)
    reasons.push("Under 20 hours sent home for low census this year");
  if (place.chargeRequired && s.isChargeNurseQualified)
    reasons.push("Charge nurse qualified");
  return reasons;
}

/** Everyone of `tier` who may take the place (place-check.ts), scored. */
function findTierCandidates(place: PlaceCheck, tier: Tier): RankedCandidate[] {
  const { date, durationHours, scheduleId } = place.shift;
  const candidates: RankedCandidate[] = [];

  for (const s of place.staff) {
    if (!TIER_EMPLOYMENT[tier].includes(s.employmentType)) continue;
    const answer = place.check(s.id);
    if (!answer.allowed) continue;

    const { hoursThisWeek, restHoursBefore } = answer;
    const reasons = tierReasons(place, tier, s);
    const weekendsThisPeriod = countWeekendsInSchedulePeriod(
      s.id,
      scheduleId,
      date,
      place.realWork,
    );
    const consecutiveDaysBeforeShift = countConsecutiveDaysBefore(
      s.id,
      date,
      place.realWork,
    );
    const licenseAdj = sameLicenseAdjustment(s.role, place.openRole);
    if (licenseAdj.reason) reasons.push(licenseAdj.reason);
    const recentPickups = countRecentPickups(s.id);
    const adj = bestPickAdjustment({
      restHoursBefore,
      consecutiveDaysBeforeShift,
      weekendsThisPeriod,
      shiftIsWeekend: isWeekend(date),
      recentPickups,
      agency: tier === "agency",
      hoursThisWeek,
      durationHours,
    });
    candidates.push({
      staffId: s.id,
      staffName: `${s.firstName} ${s.lastName}`,
      role: s.role,
      icuCompetencyLevel: s.icuCompetencyLevel,
      isChargeNurseQualified: s.isChargeNurseQualified,
      source: tier,
      reasons,
      cautions: [
        ...answer.leftAlone,
        ...(tier === "agency" ? ["Agency: last resort"] : []),
        // How often somebody was asked lately is a point about own staff only.
        ...buildCautions(
          adj.notes,
          recentPickups,
          tier === "agency" ? {} : answer,
        ),
      ],
      leftAlone: answer.leftAlone.length,
      score:
        candidateScore(
          s.icuCompetencyLevel,
          s.isChargeNurseQualified,
          place.isHomeUnit(s),
          s.reliabilityRating,
          tier,
          hoursThisWeek,
          durationHours,
          place,
          licenseAdj.bonus,
        ) + adj.delta,
      isOvertime: tier !== "per_diem" && hoursThisWeek + durationHours > 40,
      hoursThisWeek,
      ...costFields(s.hourlyRate, durationHours, hoursThisWeek),
      ...(tier === "overtime" ? { fteHoursPerWeek: s.fte * 40 } : {}),
      restHoursBefore,
      weekendsThisPeriod,
      consecutiveDaysBeforeShift,
    });
  }

  return candidates;
}
