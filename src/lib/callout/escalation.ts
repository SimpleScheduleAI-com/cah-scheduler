import { weekBounds, isWeekend } from "@/lib/date/week";
import { shiftCostFor } from "@/lib/cost/labor-cost";
import {
  countWeekendsInSchedulePeriod,
  countConsecutiveDaysBefore,
} from "@/lib/coverage/staff-history";
import {
  SOURCE_BONUS,
  bestPickAdjustment,
  byCostOrder,
  countRecentPickups,
  sameLicenseAdjustment,
} from "@/lib/coverage/scoring";
import {
  blockLabel,
  placeCheckFor,
  type PlaceBlock,
} from "@/lib/coverage/place-check";

// Re-export so callers that import weekBounds from this module keep working.
export { weekBounds };

// Max candidates returned (eligible first, then ineligible for visibility)
const MAX_ELIGIBLE = 3;
const MAX_INELIGIBLE = 3;

export interface ReplacementCandidate {
  staffId: string;
  firstName: string;
  lastName: string;
  role: string;
  employmentType: string;
  icuCompetencyLevel: number;
  isChargeNurseQualified: boolean;
  reliabilityRating: number;
  source: "float" | "per_diem" | "overtime" | "agency";
  isAvailable: boolean;
  /** What an unavailable one is doing, then the rest it leaves: "Works the night shift that day; only 0h rest after this shift". */
  busyWith?: string;
  wouldBeOvertime: boolean;
  isEligible: boolean;
  ineligibilityReasons: string[];
  reasons: string[]; // why this person is a good recommendation (favourable or neutral facts only)
  cautions: string[]; // points against this person (shown with a warning mark)
  score: number; // numeric rank (higher = better)
  hoursThisWeek: number; // hours already scheduled in the shift's calendar week
  // What this shift would cost with this person, on top of the hours she already has this
  // week. Null when she has no hourly rate. Manager screens only: never on a nurse-facing route.
  estimatedCost: number | null;
  overtimeHours: number; // hours of this shift beyond 40 for her; 0 when the rate is unknown
  restHoursBefore?: number; // hours of rest between candidate's last preceding shift and this one
  weekendsThisPeriod: number; // distinct weekends already worked in the current schedule period
  consecutiveDaysBeforeShift: number; // consecutive working days ending the day before the shift
}

/** Reasons that keep a person off this list altogether: nothing the manager
 *  could do would make her a replacement, so showing her only confuses. */
const NOT_LISTED = new Set<PlaceBlock["rule"]>([
  "unknown",
  "inactive",
  "leftThePlace",
  "onShift",
  "unit",
  "role",
]);
/** Conflicts with another shift; on the shift's own date she shows as "Busy", with what. */
const TIMING = new Set<PlaceBlock["rule"]>([
  "overlap",
  "restBefore",
  "restAfter",
]);

export function getEscalationOptions(
  shiftId: string,
  calledOutStaffId: string,
  /** Everybody, for a list with "Show all"; else the first three of each group. */
  { all = false }: { all?: boolean } = {},
): ReplacementCandidate[] {
  const place = placeCheckFor(shiftId, calledOutStaffId);
  if (!place) return [];
  const { shift: shiftRow, chargeRequired: chargeNurseRequired } = place;
  const calledOutLevel = place.openLevel;

  const candidates: ReplacementCandidate[] = [];
  /** For the order only: supervision each candidate would not restore. */
  const leftAlone = new Map<string, number>();

  for (const s of place.staff) {
    const answer = place.check(s.id);
    if (answer.blocks.some((b) => NOT_LISTED.has(b.rule))) continue;

    const reasons: string[] = [];
    const cautions: string[] = [...answer.leftAlone];
    leftAlone.set(s.id, answer.leftAlone.length);

    // Everything in the way is the one place check's answer (the same one the
    // save asks). A clash with a shift of the same date is shown as "Busy"
    // (Assign switched off) rather than as a reason.
    const isAvailable = !(
      answer.worksThatDay && answer.blocks.some((b) => TIMING.has(b.rule))
    );
    const timing = answer.blocks.filter((b) => TIMING.has(b.rule));
    // What they are doing first, then the rest it leaves. An overlap is said
    // by the shift itself.
    const working = [
      ...answer.clashes,
      ...timing
        .filter((b) => b.rule !== "overlap" || b.elsewhere)
        .map((b) => blockLabel(b, shiftRow.unit)),
    ]
      .map((s, i) => (i === 0 ? s : s.charAt(0).toLowerCase() + s.slice(1)))
      .join("; ");
    const ineligibilityReasons = answer.blocks
      .filter((b) => !TIMING.has(b.rule))
      .map((b) => blockLabel(b, shiftRow.unit));
    if (isAvailable && timing.length > 0) ineligibilityReasons.push(working);
    const busyWith = isAvailable ? undefined : working;
    const isEligible = ineligibilityReasons.length === 0;
    const offeredThisDate = !answer.blocks.some((b) => b.rule === "prn");
    const { hoursThisWeek, restHoursBefore } = answer;

    // ── Hours + OT ────────────────────────────────────────────────────────
    const wouldBeOvertime = hoursThisWeek + shiftRow.durationHours > 40;
    // This shift's cost, on top of the hours she already has this week (the rate is on the
    // staff row read above).
    const shiftCost = shiftCostFor(
      s.hourlyRate ?? null,
      shiftRow.durationHours,
      hoursThisWeek,
    );

    // ── Source classification ─────────────────────────────────────────────
    let source: ReplacementCandidate["source"];
    switch (s.employmentType) {
      case "float":
        source = "float";
        break;
      case "per_diem":
        source = "per_diem";
        break;
      case "agency":
        source = "agency";
        break;
      default:
        source = "overtime";
        break;
    }

    // ── Recommendation reasons ────────────────────────────────────────────
    switch (source) {
      case "float":
        reasons.push("Float pool — first choice for coverage");
        break;
      case "per_diem":
        // Only claim availability when it is actually on file — the reason
        // string used to assert this without any check (part of the gap fix).
        reasons.push(
          offeredThisDate
            ? "PRN staff — offered this date as available"
            : "PRN staff",
        );
        break;
      case "overtime":
        // Overtime/hours context is shown as a con in the UI — not a pro
        break;
      case "agency":
        cautions.push("Agency — last resort");
        break;
    }

    if (s.icuCompetencyLevel >= calledOutLevel) {
      reasons.push(
        `Level ${s.icuCompetencyLevel}/5 — matches or exceeds called-out nurse`,
      );
    } else {
      cautions.push(
        `Level ${s.icuCompetencyLevel}/5 — below called-out nurse (Level ${calledOutLevel})`,
      );
    }

    if (chargeNurseRequired && s.isChargeNurseQualified) {
      reasons.push("Charge nurse qualified — can cover charge role");
    }

    const licenseAdj = sameLicenseAdjustment(s.role, place.openRole);
    if (licenseAdj.reason) reasons.push(licenseAdj.reason);

    if (hoursThisWeek > 0) {
      reasons.push(`${hoursThisWeek}h scheduled this week`);
    } else {
      reasons.push("No other shifts this week");
    }

    if (s.reliabilityRating >= 4) {
      reasons.push(`Reliability ${s.reliabilityRating}/5`);
    }

    // ── Score ────────────────────────────────────────────────────────────
    //
    // Competency is the primary axis. A candidate's contribution from
    // competency is capped at the called-out nurse's level — there is no
    // large bonus for being significantly over-qualified. Being under-
    // qualified for the vacancy scores proportionally lower regardless of
    // employment tier, so a Level 3 float never outranks a Level 5 full-
    // timer for a Level 5 vacancy.
    //
    // Example (Level 5 called-out, available):
    //   Level 5 float:  5×10 + 30 + 50 = 130
    //   Level 4 float:  4×10 + 30 + 50 = 120   (float preferred by 10 pts)
    //   Level 5 OT:     5×10 + 10 + 50 = 110
    //   Level 3 float:  3×10 + 30 + 50 = 110   (ties with Level 5 OT)
    //
    const effectiveLevel = Math.min(s.icuCompetencyLevel, calledOutLevel);
    const overflowLevel = Math.max(0, s.icuCompetencyLevel - calledOutLevel);
    // Small overflow bonus — slight preference for over-qualified candidates
    const competencyScore = effectiveLevel * 10 + overflowLevel * 2;

    // Source preference (float still preferred when competency is equal,
    // but no longer able to dominate when there is a large level mismatch).
    // The bonus table is shared with find-candidates via scoring.ts.
    let score = competencyScore + (SOURCE_BONUS[source] ?? 0);
    if (isAvailable) score += 50;
    score += s.reliabilityRating * 3;
    if (chargeNurseRequired && s.isChargeNurseQualified) score += 15;
    if (source === "overtime" && !wouldBeOvertime) score += 10;
    score += licenseAdj.bonus;
    score += Math.max(0, 40 - hoursThisWeek) * 0.2; // prefer less-loaded staff

    // Fatigue + fairness + OT-cost adjustment — shared with the open-shift
    // ranker so both surfaces agree on what "better" means.
    const weekendsThisPeriod = countWeekendsInSchedulePeriod(
      s.id,
      shiftRow.scheduleId,
      shiftRow.date,
      place.realWork,
    );
    const consecutiveDaysBeforeShift = countConsecutiveDaysBefore(
      s.id,
      shiftRow.date,
      place.realWork,
    );
    const adj = bestPickAdjustment({
      restHoursBefore,
      consecutiveDaysBeforeShift,
      weekendsThisPeriod,
      shiftIsWeekend: isWeekend(shiftRow.date),
      recentPickups: countRecentPickups(s.id),
      agency: source === "agency",
      hoursThisWeek,
      durationHours: shiftRow.durationHours,
    });
    score += adj.delta;
    cautions.push(...adj.notes);

    candidates.push({
      staffId: s.id,
      firstName: s.firstName,
      lastName: s.lastName,
      role: s.role,
      employmentType: s.employmentType,
      icuCompetencyLevel: s.icuCompetencyLevel,
      isChargeNurseQualified: s.isChargeNurseQualified,
      reliabilityRating: s.reliabilityRating,
      source,
      isAvailable,
      busyWith,
      wouldBeOvertime,
      isEligible,
      ineligibilityReasons,
      reasons,
      cautions,
      score,
      hoursThisWeek,
      estimatedCost: shiftCost ? shiftCost.cost : null,
      overtimeHours: shiftCost ? shiftCost.overtimeHours : 0,
      restHoursBefore,
      weekendsThisPeriod,
      consecutiveDaysBeforeShift,
    });
  }

  // ── Sort and limit ───────────────────────────────────────────────────────
  // Ordering rule, two steps.
  // 1. A nurse who can be assigned comes before one who is already working
  //    that day ("Busy" on the page, Assign switched off). A Busy nurse stays
  //    in the eligible group, so the manager sees she was considered, but she
  //    never takes one of the three places from somebody who can be assigned.
  // 2. Then cost order, cheapest labor first (byCostOrder in scoring.ts, shared
  //    with the open-shift list): agency always last, then no overtime before
  //    overtime, then the score.
  // The eligible-vs-ineligible partition is kept: the rule applies inside the
  // eligible group and, separately, inside the ineligible group (nobody there
  // can be assigned, so step 1 is applied to the eligible group only).
  const key = (c: ReplacementCandidate) => ({
    agency: c.source === "agency",
    overtime: c.wouldBeOvertime,
    score: c.score,
    leftAlone: leftAlone.get(c.staffId),
  });
  const inCostOrder = (a: ReplacementCandidate, b: ReplacementCandidate) =>
    byCostOrder(key(a), key(b));
  const assignableFirst = (a: ReplacementCandidate, b: ReplacementCandidate) =>
    a.isAvailable !== b.isAvailable
      ? a.isAvailable
        ? -1
        : 1
      : inCostOrder(a, b);

  const eligible = candidates
    .filter((c) => c.isEligible)
    .sort(assignableFirst)
    .slice(0, all ? undefined : MAX_ELIGIBLE);

  const ineligible = candidates
    .filter((c) => !c.isEligible)
    .sort(inCostOrder)
    .slice(0, all ? undefined : MAX_INELIGIBLE);

  return [...eligible, ...ineligible];
}
