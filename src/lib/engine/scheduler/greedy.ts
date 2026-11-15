import type { ShiftInfo, StaffInfo } from "@/lib/engine/rules/types";
import type {
  AssignmentDraft,
  GenerationResult,
  SchedulerContext,
  WeightProfile,
} from "./types";
import { SchedulerState, shiftEndDateTime } from "./state";
import { passesHardRules, getRejectionReasons, isICUUnit } from "./eligibility";
import { softPenalty } from "./scoring";
import { canBeCharge, canSupervise } from "@/lib/staffing/qualifications";
import { shiftNeed } from "@/lib/staffing/need";
import { computeCoverage, formatCounts } from "@/lib/staffing/coverage";
import {
  canFillPlace,
  nextShortPlace,
  overRank,
  type PlaceKind,
} from "@/lib/staffing/places";
import { roleLabel } from "@/lib/staffing/labels";

// ─── Helpers ─────────────────────────────────────────────────────────────────

function getShiftPriority(shift: ShiftInfo): number {
  // Most constrained first:
  //   1. Weekend ICU/ER charge  — these come at the END of the week in date order, so charge
  //      nurses accumulate too many hours Mon–Fri before the slot is reached.  Processing them
  //      FIRST guarantees they get first pick of the charge-qualified pool.
  //   2. Weekday ICU/ER charge
  //   3. ICU/ER (non-charge)
  //   4. Night
  //   5. Day / Evening
  //   6. On-call
  const icu = isICUUnit(shift.unit);
  if (icu && shift.requiresChargeNurse) {
    const dayOfWeek = new Date(shift.date).getDay(); // 0 = Sunday, 6 = Saturday
    if (dayOfWeek === 0 || dayOfWeek === 6) return 1; // weekend ICU charge
    return 2; // weekday ICU charge
  }
  if (icu) return 3;
  if (shift.shiftType === "night") return 4;
  if (shift.shiftType === "day" || shift.shiftType === "evening") return 5;
  return 6; // on_call
}

function sortShiftsByDifficulty(shifts: ShiftInfo[]): ShiftInfo[] {
  return [...shifts].sort((a, b) => {
    const pa = getShiftPriority(a);
    const pb = getShiftPriority(b);
    if (pa !== pb) return pa - pb;
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    return a.startTime < b.startTime ? -1 : 1;
  });
}

function buildDraft(
  staff: StaffInfo,
  shift: ShiftInfo,
  isChargeNurse: boolean,
  state: SchedulerState,
): AssignmentDraft {
  const weekHours = state.getWeeklyHours(staff.id, shift.date);
  const isOvertime = weekHours + shift.durationHours > 40;
  const isFloat = !!(staff.homeUnit && staff.homeUnit !== shift.unit);
  return {
    shiftId: shift.id,
    staffId: staff.id,
    date: shift.date,
    shiftType: shift.shiftType,
    startTime: shift.startTime,
    endTime: shiftEndDateTime(shift.date, shift.startTime, shift.durationHours)
      .toTimeString()
      .slice(0, 5),
    durationHours: shift.durationHours,
    unit: shift.unit,
    isChargeNurse,
    isOvertime,
    isFloat,
    floatFromUnit: isFloat ? (staff.homeUnit ?? null) : null,
  };
}

/** Pick the best candidate from `eligible` using soft penalty scoring. */
function pickBest(
  eligible: StaffInfo[],
  shift: ShiftInfo,
  state: SchedulerState,
  weights: WeightProfile,
  currentShiftAssignments: AssignmentDraft[],
  staffMap: Map<string, StaffInfo>,
  isChargeCandidate: boolean,
  context: SchedulerContext,
): StaffInfo {
  return eligible.reduce((best, candidate) => {
    const score = softPenalty(
      candidate,
      shift,
      state,
      weights,
      currentShiftAssignments,
      staffMap,
      isChargeCandidate,
      context.unitConfig,
      context.historicalWeekendCounts ?? new Map(),
      context.publicHolidays.map((h) => h.date),
    );
    const bestScore = softPenalty(
      best,
      shift,
      state,
      weights,
      currentShiftAssignments,
      staffMap,
      isChargeCandidate,
      context.unitConfig,
      context.historicalWeekendCounts ?? new Map(),
      context.publicHolidays.map((h) => h.date),
    );
    return score < bestScore ? candidate : best;
  });
}

/**
 * Greedy schedule construction.
 *
 * Iterates through shifts ordered by constraint difficulty (most constrained
 * first). For each shift:
 *  1. Fills the charge nurse slot (if required and not yet filled)
 *  2. Fills the remaining places by role, highest short place first
 *
 * Uses hard rules as a filter and soft rule penalty scores to rank candidates.
 * Never violates hard rules — understaffed slots are recorded for manager review.
 */
export function greedyConstruct(
  context: SchedulerContext,
  weights: WeightProfile,
): GenerationResult {
  const state = new SchedulerState();
  // Seed the prior period's final week so rest-hours, consecutive-days, and
  // 60h-window checks see across the schedule boundary. These drafts live
  // only in state (synthetic shiftIds) — never in the returned assignments.
  for (const p of context.priorAssignments ?? []) {
    state.addAssignment(p);
  }
  const assignments: AssignmentDraft[] = [];
  const understaffed: GenerationResult["understaffed"] = [];

  const activeStaff = context.staffList.filter((s) => s.isActive);
  const sortedShifts = sortShiftsByDifficulty(context.shifts);

  // Pre-compute all ICU/ER charge shifts so the charge protection look-ahead
  // can reference upcoming slots without re-scanning on every iteration.
  const icuChargeShifts = sortedShifts.filter(
    (s) => isICUUnit(s.unit) && s.requiresChargeNurse,
  );

  for (const shift of sortedShifts) {
    const need = shiftNeed(shift, { unitConfig: context.unitConfig });
    const slotReasons: string[] = [];

    // ── Pass 1: Fill charge nurse slot ──────────────────────────────────────
    if (shift.requiresChargeNurse) {
      const alreadyHasCharge = state
        .getShiftAssignments(shift.id)
        .some((a) => a.isChargeNurse);
      if (!alreadyHasCharge) {
        const eligible = activeStaff.filter(
          (s) =>
            canBeCharge(s) && // Hard rule: charge must be an RN, qualified, Level 4+
            !state
              .getShiftAssignments(shift.id)
              .some((a) => a.staffId === s.id) &&
            passesHardRules(s, shift, state, context),
        );

        if (eligible.length > 0) {
          // Prefer non-OT candidates first — avoids concentrating charge duty on a single
          // Level 5 nurse who is already running at full weekly capacity. Level 4 stand-ins
          // are used once Level 5 nurses would exceed the 40h target.
          const nonOTCharge = eligible.filter(
            (s) =>
              state.getWeeklyHours(s.id, shift.date) + shift.durationHours <=
              40,
          );
          const chargePool = nonOTCharge.length > 0 ? nonOTCharge : eligible;

          // Within the non-OT pool, still prefer Level 5 (primary charge) over Level 4 (stand-in)
          const level5Pool = chargePool.filter(
            (s) => s.icuCompetencyLevel === 5,
          );
          const topTier = level5Pool.length > 0 ? level5Pool : chargePool;
          const currentSlotAssignments = state.getShiftAssignments(shift.id);
          const best = pickBest(
            topTier,
            shift,
            state,
            weights,
            currentSlotAssignments,
            context.staffMap,
            true,
            context,
          );
          const draft = buildDraft(best, shift, true, state);
          assignments.push(draft);
          state.addAssignment(draft);
        } else {
          slotReasons.push("no eligible charge nurse available");
        }
      }
    }

    // ── Pass 1.5: Ensure Level 4+ supervisor on ICU/ER shifts ───────────────
    // The competency-pairing hard rule requires Level 4+ on every ICU/ER shift.
    // We fill that slot before regular candidates so Level 2 staff can be placed safely.
    if (isICUUnit(shift.unit)) {
      const shiftAssigns1 = state.getShiftAssignments(shift.id);
      // Only an RN counts as the supervisor (an LVN/CNA Level 4+ does not)
      const alreadyHasLevel4 = shiftAssigns1.some((a) =>
        canSupervise(context.staffMap.get(a.staffId)),
      );
      if (!alreadyHasLevel4) {
        const supervisorEligible = activeStaff.filter(
          (s) =>
            canSupervise(s) &&
            !shiftAssigns1.some((a) => a.staffId === s.id) &&
            passesHardRules(s, shift, state, context),
        );
        if (supervisorEligible.length > 0) {
          const currentSlotAssignments = state.getShiftAssignments(shift.id);
          const best = pickBest(
            supervisorEligible,
            shift,
            state,
            weights,
            currentSlotAssignments,
            context.staffMap,
            false,
            context,
          );
          // If the shift still needs a charge nurse and this Level 4+ is charge-qualified,
          // designate them as charge — satisfies supervision AND charge requirement at once.
          const stillNeedsCharge =
            shift.requiresChargeNurse &&
            !state.getShiftAssignments(shift.id).some((a) => a.isChargeNurse);
          const assignAsCharge = stillNeedsCharge && canBeCharge(best);
          const draft = buildDraft(best, shift, assignAsCharge, state);
          assignments.push(draft);
          state.addAssignment(draft);
        } else {
          slotReasons.push("no eligible Level 4+ staff for ICU/ER supervision");
        }
      }
    }

    // ── Pass 2: Fill the short places, highest place first ──────────────────
    // Each round recomputes coverage from the roles now on the shift, takes the
    // highest short place (RN, LVN, CNA, any role) and fills it from tiered pools.
    const rolesOnShift = () =>
      state
        .getShiftAssignments(shift.id)
        .map((a) => context.staffMap.get(a.staffId)?.role ?? "");
    const unfillable = new Set<PlaceKind>();
    let placed = 0;
    while (placed < need.total + 4) {
      const place = nextShortPlace(
        computeCoverage(rolesOnShift(), need).short,
        unfillable,
      );
      if (place === null) break;

      const currentSlotAssignments = state.getShiftAssignments(shift.id);
      const assignedIds = new Set(currentSlotAssignments.map((a) => a.staffId));

      // Charge protection look-ahead: before allowing a Level 4+ charge-qualified
      // nurse into a regular (non-charge) slot, check whether doing so would exhaust
      // their 60h rolling-window capacity for an upcoming ICU/ER charge shift where
      // they are the last available charge nurse.  Only blocks when the nurse is
      // genuinely the final option — avoids over-constraining the candidate pool.
      const protectedChargeNurseIds = new Set<string>();
      const lookAheadCutoff = new Date(shift.date);
      lookAheadCutoff.setDate(lookAheadCutoff.getDate() + 7);
      const lookAheadCutoffStr = lookAheadCutoff.toISOString().slice(0, 10);

      for (const upcoming of icuChargeShifts) {
        // Only look ahead: shifts after the current one, within 7 days, not yet charged
        if (upcoming.date <= shift.date || upcoming.date > lookAheadCutoffStr)
          continue;
        if (state.getShiftAssignments(upcoming.id).some((a) => a.isChargeNurse))
          continue;

        // Identify Level 4+ nurses who would still be eligible for the upcoming
        // charge shift WITHOUT today's proposed assignment consuming their hours.
        const eligibleForUpcoming = activeStaff.filter(
          (s) =>
            canBeCharge(s) &&
            !assignedIds.has(s.id) &&
            passesHardRules(s, upcoming, state, context),
        );

        // For each candidate that would become ineligible for `upcoming` after
        // being assigned to the current shift, count remaining alternatives.
        for (const candidate of eligibleForUpcoming) {
          const wouldBeBlocked = state.wouldExceed7DayHoursAfterAdding(
            candidate.id,
            shift.date,
            shift.durationHours,
            upcoming.date,
            upcoming.durationHours,
            60,
          );
          if (!wouldBeBlocked) continue;

          // This candidate would be knocked out by today's assignment.
          // Count how many other Level 4+ nurses remain eligible for `upcoming`.
          const otherCount = eligibleForUpcoming.filter(
            (other) =>
              other.id !== candidate.id &&
              !state.wouldExceed7DayHoursAfterAdding(
                other.id,
                shift.date,
                shift.durationHours,
                upcoming.date,
                upcoming.durationHours,
                60,
              ),
          ).length;

          if (otherCount === 0) {
            // candidate is the sole remaining charge nurse for `upcoming` —
            // protect them from being consumed by the current regular slot.
            protectedChargeNurseIds.add(candidate.id);
          }
        }
      }

      const candidates = activeStaff.filter(
        (s) =>
          !assignedIds.has(s.id) &&
          !protectedChargeNurseIds.has(s.id) &&
          canFillPlace(s.role, place) &&
          passesHardRules(s, shift, state, context),
      );

      if (candidates.length === 0) {
        unfillable.add(place);
        // Collect why the top staff who could fill this place were rejected
        const label = placeLabel(place);
        const qualifying = activeStaff.filter((s) =>
          canFillPlace(s.role, place),
        );
        const unassigned = qualifying.filter((s) => !assignedIds.has(s.id));
        if (qualifying.length === 0) {
          slotReasons.push(`${label}no staff of this role`);
        } else if (unassigned.length === 0) {
          slotReasons.push(`${label}no more staff of this role available`);
        } else {
          for (const r of collectRejectionReasonsSummary(
            unassigned,
            shift,
            state,
            context,
          )) {
            slotReasons.push(`${label}${r}`);
          }
        }
        continue; // try the next short place
      }

      // Pool tiers, first non-empty wins. "No overtime" means the nurse can cover this
      // shift without crossing the 40h threshold (part-time staff above their FTE target
      // but under 40h are still non-OT). Within each overtime tier an exact-role fit
      // (overRank 0) beats a higher license; a higher license without overtime beats an
      // exact-role fit that would run into overtime.
      const rank = (s: StaffInfo) => overRank(s.role, place);
      const lowestRank = (list: StaffInfo[]) => {
        const min = Math.min(...list.map(rank));
        return list.filter((s) => rank(s) === min);
      };
      const noOT = candidates.filter(
        (s) =>
          state.getWeeklyHours(s.id, shift.date) + shift.durationHours <= 40,
      );
      const inOT = candidates.filter((s) => !noOT.includes(s));
      const eligible =
        [
          noOT.filter((s) => rank(s) === 0),
          lowestRank(noOT),
          inOT.filter((s) => rank(s) === 0),
          lowestRank(inOT),
        ].find((pool) => pool.length > 0) ?? candidates;

      // Charge-distribution preference: once a charge-qualified nurse is already on
      // this shift, prefer non-charge-qualified nurses for all remaining regular slots.
      // Only falls back to the charge-qualified pool if no non-charge alternative is
      // eligible. Mirrors the non-OT preference above — a hard tier rather than a soft
      // penalty, so the 0.8-pt chargeClustering score cannot be outweighed by other
      // scoring factors (preference match, weekend quota, skill mix) that would otherwise
      // cause a 3rd+ charge-qualified nurse to be placed on the same shift.
      const hasChargeAlready = currentSlotAssignments.some(
        (a) => context.staffMap.get(a.staffId)?.isChargeNurseQualified,
      );
      const nonChargePool = hasChargeAlready
        ? eligible.filter((s) => !s.isChargeNurseQualified)
        : eligible;
      const chargeFilteredEligible =
        nonChargePool.length > 0 ? nonChargePool : eligible;

      const best = pickBest(
        chargeFilteredEligible,
        shift,
        state,
        weights,
        currentSlotAssignments,
        context.staffMap,
        false,
        context,
      );
      const draft = buildDraft(best, shift, false, state);
      assignments.push(draft);
      state.addAssignment(draft);
      placed++;
    }

    // Record understaffing: a short place, or a required charge nurse still missing
    const assigned = state.getShiftAssignments(shift.id).length;
    const coverage = computeCoverage(rolesOnShift(), need);
    const chargeMissing =
      shift.requiresChargeNurse &&
      !state.getShiftAssignments(shift.id).some((a) => a.isChargeNurse);
    if (coverage.shortTotal > 0 || chargeMissing) {
      understaffed.push({
        shiftId: shift.id,
        date: shift.date,
        shiftType: shift.shiftType,
        unit: shift.unit,
        required: need.total,
        assigned,
        ...(coverage.shortTotal > 0
          ? { shortByRole: formatCounts(coverage.short) }
          : {}),
        reasons: [...new Set(slotReasons)],
      });
    }
  }

  return { assignments, understaffed };
}

/** Prefix for reasons recorded against a place, e.g. "RN: ". */
function placeLabel(place: PlaceKind): string {
  if (place === "rn") return "RN: ";
  if (place === "lvn") return `${roleLabel("LPN")}: `;
  if (place === "cna") return "CNA: ";
  return "Any role: ";
}

/** Summarise rejection reasons from up to 5 unassigned staff (de-duped). */
function collectRejectionReasonsSummary(
  staff: StaffInfo[],
  shift: ShiftInfo,
  state: SchedulerState,
  context: SchedulerContext,
): string[] {
  const reasonCounts = new Map<string, number>();
  for (const s of staff.slice(0, 10)) {
    for (const reason of getRejectionReasons(s, shift, state, context)) {
      reasonCounts.set(reason, (reasonCounts.get(reason) ?? 0) + 1);
    }
  }
  // Return the most common reasons
  return [...reasonCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([r]) => r);
}
