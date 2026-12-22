import type { ShiftInfo, StaffInfo } from "@/lib/engine/rules/types";
import type {
  AssignmentDraft,
  CostPolicy,
  GenerationResult,
  SchedulerContext,
} from "./types";
import { SchedulerState, shiftEndDateTime } from "./state";
import { passesHardRules, isICUUnit } from "./eligibility";
import { buildStateFrom, describeUnderstaffed } from "./understaffed";
import {
  choiceInputs,
  finalFillInputs,
  narrowForCharge,
  narrowForPlace,
  preferByCost,
  preferForPlace,
  type ChoiceInputs,
} from "./choice";
import { canBeCharge, canSupervise } from "@/lib/staffing/qualifications";
import { flagChargeOnShift } from "./charge-flag";
import { isHomeStaff, isRegularStaff, periodHours } from "./contract";
import { recomputeOvertimeFlags } from "./local-search";
import { shiftNeed, type ShiftNeed } from "@/lib/staffing/need";
import { computeCoverage, type RoleCounts } from "@/lib/staffing/coverage";
import {
  canFillPlace,
  nextShortPlace,
  overRank,
  worsensShortfall,
  type PlaceKind,
} from "@/lib/staffing/places";

// ── Internal helpers ──────────────────────────────────────────────────────────

export function makeDraft(
  staffId: string,
  shift: ShiftInfo,
  isChargeNurse: boolean,
  state: SchedulerState,
  context: SchedulerContext,
): AssignmentDraft {
  const staff = context.staffMap.get(staffId)!;
  const weekHours = state.getWeeklyHours(staffId, shift.date);
  const isFloat = !!(staff.homeUnit && staff.homeUnit !== shift.unit);
  return {
    shiftId: shift.id,
    staffId,
    date: shift.date,
    shiftType: shift.shiftType,
    startTime: shift.startTime,
    endTime: shiftEndDateTime(shift.date, shift.startTime, shift.durationHours)
      .toTimeString()
      .slice(0, 5),
    durationHours: shift.durationHours,
    unit: shift.unit,
    isChargeNurse,
    isOvertime: weekHours + shift.durationHours > 40,
    isFloat,
    floatFromUnit: isFloat ? (staff.homeUnit ?? null) : null,
  };
}

/**
 * Criticality score — lower means more critical.
 * Used to prioritise repair order and determine which shifts can be raided
 * for staff (only raid from less critical = higher number).
 */
function shiftCriticality(shift: ShiftInfo): number {
  const icu = isICUUnit(shift.unit);
  if (icu && shift.requiresChargeNurse) return 1;
  if (shift.requiresChargeNurse) return 2;
  if (icu) return 3;
  if (shift.shiftType === "night") return 4;
  if (shift.shiftType === "day" || shift.shiftType === "evening") return 5;
  return 6; // on_call
}

/** Pick the candidate with the fewest rolling 7-day hours (most capacity remaining). */
function pickLeastLoaded(
  candidates: StaffInfo[],
  date: string,
  state: SchedulerState,
): StaffInfo {
  return candidates.reduce((best, c) =>
    state.getRolling7DayHours(c.id, date) <
    state.getRolling7DayHours(best.id, date)
      ? c
      : best,
  );
}

interface ViolatedShift {
  shift: ShiftInfo;
  needsCharge: boolean; // requiresChargeNurse but no isChargeNurse assignment present
  needsLevel4: boolean; // ICU/ER with staff present but no Level 4+ supervisor
  short: RoleCounts; // places still short by role (computeCoverage)
  shortTotal: number;
}

/** Stored role of the person behind an assignment; "" when unknown. */
function roleOf(a: AssignmentDraft, context: SchedulerContext): string {
  return context.staffMap.get(a.staffId)?.role ?? "";
}

function findViolations(
  assignments: AssignmentDraft[],
  context: SchedulerContext,
): ViolatedShift[] {
  const state = buildStateFrom(assignments, context.priorAssignments);
  const result: ViolatedShift[] = [];

  for (const shift of context.shifts) {
    const sa = state.getShiftAssignments(shift.id);
    const need = shiftNeed(shift, { unitConfig: context.unitConfig });
    const { short, shortTotal } = computeCoverage(
      sa.map((a) => roleOf(a, context)),
      need,
    );

    // A valid charge is flagged as charge AND can be charge (the checker's rule)
    const hasCharge = sa.some(
      (a) => a.isChargeNurse && canBeCharge(context.staffMap.get(a.staffId)),
    );
    const needsCharge = shift.requiresChargeNurse && !hasCharge;

    const hasLevel4 = sa.some((a) =>
      canSupervise(context.staffMap.get(a.staffId)),
    );
    // ICU shift that has some staff but is missing Level 4+ supervision.
    // (Empty ICU shifts are covered by shortfall — once Level 4+ is added,
    // Level 2 nurses become newly eligible and the shortfall shrinks.)
    const needsLevel4 = isICUUnit(shift.unit) && sa.length > 0 && !hasLevel4;

    if (needsCharge || needsLevel4 || shortTotal > 0) {
      result.push({ shift, needsCharge, needsLevel4, short, shortTotal });
    }
  }

  // Repair most critical shifts first
  return result.sort(
    (a, b) => shiftCriticality(a.shift) - shiftCriticality(b.shift),
  );
}

// ── Assignment attempt helpers ────────────────────────────────────────────────

/**
 * Try to directly assign a currently-unassigned eligible staff member to `shift`.
 * Returns the updated assignments array on success, null on failure.
 *
 * @param asCharge    - must be charge-qualified Level 4+
 * @param asLevel4    - must be Level 4+ (but not necessarily charge-qualified)
 */
function tryDirect(
  shift: ShiftInfo,
  asCharge: boolean,
  asLevel4: boolean,
  assignments: AssignmentDraft[],
  context: SchedulerContext,
  inputs: ChoiceInputs,
  policy: CostPolicy,
): AssignmentDraft[] | null {
  const state = buildStateFrom(assignments, context.priorAssignments);
  const onShift = new Set(
    state.getShiftAssignments(shift.id).map((a) => a.staffId),
  );

  const candidates = context.staffList.filter((s) => {
    if (!s.isActive || onShift.has(s.id)) return false;
    if (asCharge && !canBeCharge(s)) return false;
    if (asLevel4 && !canSupervise(s)) return false;
    return passesHardRules(s, shift, state, context);
  });

  if (candidates.length === 0) return null;

  // The one order of choice: the cost order, then the charge place's preferences
  // (or a place's, for a supervisor), then the least loaded.
  const byCost = preferByCost(candidates, shift, state, policy, {
    context,
    inputs,
  });
  const narrowed = asCharge
    ? narrowForCharge(byCost, shift, state, context, inputs, policy)
    : narrowForPlace(byCost, shift, state, context, inputs);
  const best = pickLeastLoaded(narrowed, shift.date, state);
  return [...assignments, makeDraft(best.id, shift, asCharge, state, context)];
}

/**
 * Who gives up her place when a charge nurse or supervisor joins a shift that
 * already had everyone it needs. First, someone whose leaving keeps the
 * shift's mix of roles (an RN leaves when an RN joins: the CNA or LVN is not
 * taken off so that an RN holds her place). Then: an agency nurse first, then
 * a nurse who is on overtime that week, then a per-diem nurse, then a nurse
 * floated from another unit, then whoever has the most hours that week. Never
 * the shift's charge nurse, and never someone whose leaving would put the
 * shift short of a role place or leave a Level 1 with no Level 5 when it had
 * one. With `mayLeave` (the final fill only, `mayGiveUpPlace`) only the
 * nurses it allows are considered, in the same order. Null when nobody can
 * leave.
 */
function pickLeaver(
  onShift: AssignmentDraft[],
  joining: StaffInfo,
  shift: ShiftInfo,
  state: SchedulerState,
  context: SchedulerContext,
  mayLeave?: (a: AssignmentDraft) => boolean,
): AssignmentDraft | null {
  const need = shiftNeed(shift, { unitConfig: context.unitConfig });
  const before = computeCoverage(
    onShift.map((a) => roleOf(a, context)),
    need,
  );
  const levelOf = (a: AssignmentDraft) =>
    context.staffMap.get(a.staffId)?.icuCompetencyLevel ?? 0;
  const orphanedLevel1 = (levels: number[]) =>
    levels.includes(1) && !levels.includes(5);
  const hadOrphan = orphanedLevel1(onShift.map(levelOf));
  /** The shift's coverage with `a` gone and the joiner on it. */
  const without = (a: AssignmentDraft) =>
    computeCoverage(
      [
        ...onShift.filter((x) => x !== a).map((x) => roleOf(x, context)),
        joining.role,
      ],
      need,
    );
  const canLeave = onShift.filter((a) => {
    if (a.isChargeNurse) return false;
    if (mayLeave && !mayLeave(a)) return false;
    if (without(a).shortTotal > before.shortTotal) return false;
    const levels = [
      ...onShift.filter((x) => x !== a).map(levelOf),
      joining.icuCompetencyLevel,
    ];
    return hadOrphan || !orphanedLevel1(levels);
  });
  if (canLeave.length === 0) return null;
  // Keep the mix of roles when someone's leaving allows it.
  const keepsMix = canLeave.filter(
    (a) => without(a).overQualified <= before.overQualified,
  );
  const pool = keepsMix.length > 0 ? keepsMix : canLeave;

  const weekHours = (a: AssignmentDraft) =>
    state.getWeeklyHours(a.staffId, shift.date);
  const rank = (a: AssignmentDraft) => {
    const s = context.staffMap.get(a.staffId);
    if (s?.employmentType === "agency") return 0;
    if (weekHours(a) > 40) return 1;
    if (s?.employmentType === "per_diem") return 2;
    if (s?.homeUnit && s.homeUnit !== shift.unit) return 3;
    return 4;
  };
  return [...pool].sort(
    (x, y) => rank(x) - rank(y) || weekHours(y) - weekHours(x),
  )[0];
}

/**
 * What the final fill's last resort did on shifts that already had everyone
 * they needed (1.27.1): `gaveUpPlace`, nurses who gave up their place to a
 * charge nurse or supervisor; `keptExtra`, shifts that kept one extra nurse
 * because nobody on them could give up the place. Added to by fillOpenGaps
 * when the caller passes one; stored on the option as `figures.finalFill`.
 */
export interface FinalFillReport {
  gaveUpPlace: number;
  keptExtra: number;
}

/**
 * The final fill only (1.27.1): may this nurse give up her place on `shift`
 * to a charge nurse or supervisor? Nothing runs after the final fill to
 * check her hours again, so only someone who loses nothing she is owed:
 * agency; per-diem; a nurse whose hours that week, this shift counted, are
 * over 40 (the shift is overtime for her, the week as getWeeklyHours counts
 * it, outside rows included); or a regular nurse whose own period hours
 * (`periodHours`) less this shift are still at or above her period target
 * (`buildTargets`, already less her hours in other units). A nurse exactly
 * at her target may not: she would end one shift below it. The period-target
 * test is for home staff of this unit only (`isHomeStaff`): a regular nurse
 * of another unit has her contract in her own unit's schedule, which this
 * one cannot see (her target here is 0), so she may leave only when the
 * shift is overtime for her that week.
 */
function mayGiveUpPlace(
  a: AssignmentDraft,
  shift: ShiftInfo,
  state: SchedulerState,
  context: SchedulerContext,
  inputs: ChoiceInputs,
): boolean {
  const s = context.staffMap.get(a.staffId);
  if (!s) return false;
  if (s.employmentType === "agency" || s.employmentType === "per_diem")
    return true;
  if (state.getWeeklyHours(a.staffId, shift.date) > 40) return true;
  if (!isRegularStaff(s) || !isHomeStaff(s, context)) return false;
  const target = inputs.targets.get(a.staffId) ?? 0;
  const after = periodHours(a.staffId, state, inputs.period) - a.durationHours;
  return after >= target - 1e-9;
}

/**
 * Last resort for a shift with no charge nurse (`asCharge`) or, in the ICU/ER,
 * no RN Level 4+ (`asLevel4`): a nurse's own days-in-a-row limit gives way, up
 * to the hospital's 5 days (founder, 2026-12-02: her own limit is a
 * preference; a shift without a charge nurse or supervisor breaks a hard
 * rule). The caller tries this only after tryDirect and trySwap found nobody
 * within every limit, so any other nurse who can take the place, an agency
 * charge nurse included, comes first. Every other hard rule still holds (rest,
 * 60 hours in 7 days, leave, unit, the hospital's 5 days).
 *
 * Of several nurses the one whose run of days would be shortest is taken, then
 * the usual order of choice. When the shift already had everyone it needs, she
 * takes the place of one of them (`pickLeaver`) so the shift does not end with
 * one nurse too many; when it was short, she fills the open place. The
 * schedule shows the exception as a Staff Preference Match flag
 * (rules/preference-match.ts).
 *
 * In the final fill (`finalFill` given, 1.27.1) nothing runs afterwards to
 * check the hours of the nurse who leaves, so only a nurse `mayGiveUpPlace`
 * allows may leave; when none may, she joins anyway and the shift keeps one
 * extra nurse (a shift without a charge nurse breaks a hard rule, an extra
 * nurse does not). Both are counted in `finalFill`. The early repair passes
 * none and keeps its behaviour.
 */
function tryPastOwnLimit(
  shift: ShiftInfo,
  asCharge: boolean,
  asLevel4: boolean,
  assignments: AssignmentDraft[],
  context: SchedulerContext,
  inputs: ChoiceInputs,
  policy: CostPolicy,
  finalFill?: FinalFillReport,
): AssignmentDraft[] | null {
  const state = buildStateFrom(assignments, context.priorAssignments);
  const onShift = state.getShiftAssignments(shift.id);
  const onShiftIds = new Set(onShift.map((a) => a.staffId));

  const candidates = context.staffList.filter((s) => {
    if (!s.isActive || onShiftIds.has(s.id)) return false;
    if (asCharge && !canBeCharge(s)) return false;
    if (asLevel4 && !canSupervise(s)) return false;
    return passesHardRules(s, shift, state, context, {
      personalConsecutiveGivesWay: true,
    });
  });
  if (candidates.length === 0) return null;

  // A nurse within every limit, her own included, always comes first. The
  // passes found none, but this loop's own moves can free one (a nurse who
  // left a full shift), and nobody's limit is spent while she can work.
  const withinOwnLimit = candidates.filter((s) =>
    passesHardRules(s, shift, state, context),
  );
  // Otherwise the shortest run of days first: the exception is kept as small
  // as it can be.
  const runOf = (s: StaffInfo) => state.consecutiveRunWith(s.id, shift.date);
  const shortestRun = Math.min(...candidates.map(runOf));
  const fewestDays =
    withinOwnLimit.length > 0
      ? withinOwnLimit
      : candidates.filter((s) => runOf(s) === shortestRun);
  const byCost = preferByCost(fewestDays, shift, state, policy, {
    context,
    inputs,
  });
  const narrowed = asCharge
    ? narrowForCharge(byCost, shift, state, context, inputs, policy)
    : narrowForPlace(byCost, shift, state, context, inputs);
  const best = pickLeastLoaded(narrowed, shift.date, state);
  const joined = makeDraft(best.id, shift, asCharge, state, context);

  const wasShort =
    computeCoverage(
      onShift.map((a) => roleOf(a, context)),
      shiftNeed(shift, { unitConfig: context.unitConfig }),
    ).shortTotal > 0;
  const leaver = wasShort
    ? null
    : pickLeaver(
        onShift,
        best,
        shift,
        state,
        context,
        finalFill
          ? (a) => mayGiveUpPlace(a, shift, state, context, inputs)
          : undefined,
      );
  if (finalFill && !wasShort) {
    if (leaver) finalFill.gaveUpPlace++;
    else finalFill.keptExtra++;
  }
  return [...assignments.filter((a) => a !== leaver), joined];
}

/**
 * Try to fix a Level 4+ requirement (charge or supervisor) by moving a Level 4+
 * nurse from a lower-criticality shift to `shift`.
 *
 * The key insight: moving a nurse changes which rolling 7-day windows contain
 * their hours. A nurse who is ineligible for Sunday charge (too many Mon–Fri
 * hours) may become eligible once their Friday regular shift is removed — the
 * Mon–Sun window drops from 72h to 60h.
 *
 * Safety conditions before raiding a donor shift:
 *   1. Donor shift must be LESS critical (higher criticality number) than `shift`
 *   2. Donor shift must retain at least 1 staff member
 *   3. Donor shift must not lose its own charge nurse (if it requires one)
 *   4. Donor ICU/ER shift must not be left with staff but no RN Level 4+
 *
 * After a successful swap, attempts to back-fill the vacated donor slot with
 * any eligible staff so the donor shift does not stay short-staffed.
 *
 * @param asCharge       - assign as charge nurse on `shift`
 * @param requireCharge  - require donor to be charge-qualified
 */
function trySwap(
  shift: ShiftInfo,
  asCharge: boolean,
  requireCharge: boolean,
  assignments: AssignmentDraft[],
  context: SchedulerContext,
  inputs: ChoiceInputs,
  policy: CostPolicy,
): AssignmentDraft[] | null {
  const shiftCrit = shiftCriticality(shift);
  const shiftLookup = new Map(context.shifts.map((s) => [s.id, s]));

  // Collect Level 4+ nurses assigned to other shifts, sorted least-critical-donor first
  const donorCandidates = assignments
    .filter((a) => {
      if (a.shiftId === shift.id) return false;
      const staff = context.staffMap.get(a.staffId);
      if (!staff) return false;
      return requireCharge ? canBeCharge(staff) : canSupervise(staff);
    })
    .sort((a, b) => {
      const sa = shiftLookup.get(a.shiftId);
      const sb = shiftLookup.get(b.shiftId);
      if (!sa || !sb) return 0;
      // Steal from LEAST critical shift first (highest criticality number)
      return shiftCriticality(sb) - shiftCriticality(sa);
    });

  for (const donor of donorCandidates) {
    const donorShift = shiftLookup.get(donor.shiftId);
    if (!donorShift) continue;

    // Only raid from less critical shifts
    if (shiftCriticality(donorShift) <= shiftCrit) continue;

    // Build temporary state without the donor assignment
    const tempAssignments = assignments.filter((a) => a !== donor);
    const tempState = buildStateFrom(tempAssignments, context.priorAssignments);

    // Can this nurse fill the violated shift in this new state?
    const staff = context.staffMap.get(donor.staffId)!;
    if (!passesHardRules(staff, shift, tempState, context)) continue;

    // ── Safety checks on the donor shift ───────────────────────────────────

    const donorRemaining = tempAssignments.filter(
      (a) => a.shiftId === donorShift.id,
    );

    // Never empty a shift completely
    if (donorRemaining.length === 0) continue;

    // Don't orphan the donor shift's own charge requirement
    if (donorShift.requiresChargeNurse && donor.isChargeNurse) {
      if (
        !donorRemaining.some(
          (a) =>
            a.isChargeNurse && canBeCharge(context.staffMap.get(a.staffId)),
        )
      )
        continue;
    }

    // Don't leave an ICU/ER donor shift (which still has staff) without an RN
    // Level 4+ supervisor, whether or not a Level 2 is on it: removing the only
    // supervisor creates a new hard violation as soon as a Level 2 is added.
    if (isICUUnit(donorShift.unit)) {
      const donorHasOtherSupervisor = donorRemaining.some((a) =>
        canSupervise(context.staffMap.get(a.staffId)),
      );
      if (!donorHasOtherSupervisor) continue;
    }

    // ── Commit the swap ─────────────────────────────────────────────────────

    const newDraft = makeDraft(staff.id, shift, asCharge, tempState, context);
    let result = [...tempAssignments, newDraft];

    // Back-fill the vacated donor slot (best-effort)
    // This restores the donor shift's staffing so it doesn't stay understaffed.
    const backfillState = buildStateFrom(result, context.priorAssignments);
    const donorOnShift = new Set(
      backfillState.getShiftAssignments(donorShift.id).map((a) => a.staffId),
    );
    const backfillCandidates = context.staffList.filter((s) => {
      if (!s.isActive || donorOnShift.has(s.id)) return false;
      return passesHardRules(s, donorShift, backfillState, context);
    });
    if (backfillCandidates.length > 0) {
      // The cost order first, so an agency nurse with no hours is not picked
      // for being the least loaded while a staff nurse could work.
      const bf = pickLeastLoaded(
        preferByCost(backfillCandidates, donorShift, backfillState, policy, {
          context,
          inputs,
        }),
        donorShift.date,
        backfillState,
      );
      result = [
        ...result,
        makeDraft(bf.id, donorShift, false, backfillState, context),
      ];
    }

    return result;
  }

  return null;
}

/**
 * Assign an eligible person not on `shift` to the short `place`. Candidates are
 * active staff who can fill the place and pass the hard rules; the cost order
 * for a place comes first (preferForPlace: cost group, then the exact role
 * before a higher license), then the one order of choice (narrowForPlace), then
 * the least loaded.
 */
function tryDirectPlace(
  shift: ShiftInfo,
  place: PlaceKind,
  assignments: AssignmentDraft[],
  context: SchedulerContext,
  inputs: ChoiceInputs,
  policy: CostPolicy,
): AssignmentDraft[] | null {
  const state = buildStateFrom(assignments, context.priorAssignments);
  const onShift = new Set(
    state.getShiftAssignments(shift.id).map((a) => a.staffId),
  );

  const candidates = context.staffList.filter(
    (s) =>
      s.isActive &&
      !onShift.has(s.id) &&
      canFillPlace(s.role, place) &&
      passesHardRules(s, shift, state, context),
  );
  if (candidates.length === 0) return null;

  // The cost order for a place (preferForPlace, as construction uses), then
  // the one order of choice, then the least loaded.
  const narrowed = narrowForPlace(
    preferForPlace(
      candidates,
      shift,
      state,
      (s) => overRank(s.role, place),
      policy,
      { context, inputs },
    ),
    shift,
    state,
    context,
    inputs,
  );
  const best = pickLeastLoaded(narrowed, shift.date, state);
  return [...assignments, makeDraft(best.id, shift, false, state, context)];
}

/** Whole days between two YYYY-MM-DD dates (absolute value). */
function daysApart(x: string, y: string): number {
  const ms = (d: string) => {
    const [yr, mo, dy] = d.split("-").map(Number);
    return Date.UTC(yr, mo - 1, dy);
  };
  return Math.abs(ms(x) - ms(y)) / 86_400_000;
}

/** Longest distance between two shifts at which removing one assignment can
 *  change a hard-rule outcome for the other (7-day hours window, 5-day run). */
const RELEASE_WINDOW_DAYS = 7;

/**
 * Release: move a person who can fill the short `place` on `shift` off another
 * shift Y, and back-fill Y in the same step. The move is made only when:
 *  - the person passes the hard rules for `shift` with their Y assignment gone,
 *  - someone eligible can back-fill Y,
 *  - Y's shortfall does not get worse, Y keeps a valid charge if it requires
 *    one, Y (ICU/ER, staffed) keeps an RN Level 4+, and Y does not end with a
 *    Level 1 and no Level 5 to precept them.
 * The charge flag is never moved: a person flagged charge on Y is not released.
 *
 * One SchedulerState serves the whole call: each mover is removed, tested and
 * put back (try/finally), as local-search does for swaps.
 */
function tryRelease(
  shift: ShiftInfo,
  place: PlaceKind,
  assignments: AssignmentDraft[],
  context: SchedulerContext,
  inputs: ChoiceInputs,
  policy: CostPolicy,
): AssignmentDraft[] | null {
  const state = buildStateFrom(assignments, context.priorAssignments);
  const onShift = new Set(
    state.getShiftAssignments(shift.id).map((a) => a.staffId),
  );
  // On-call limits look back a month, so only other shift types are windowed.
  const windowed = shift.shiftType !== "on_call";

  const movers = assignments
    .filter((a) => {
      if (a.shiftId === shift.id || a.isChargeNurse) return false;
      if (onShift.has(a.staffId)) return false;
      if (windowed && daysApart(a.date, shift.date) > RELEASE_WINDOW_DAYS)
        return false;
      const staff = context.staffMap.get(a.staffId);
      return !!staff && staff.isActive && canFillPlace(staff.role, place);
    })
    .sort(
      (a, b) =>
        state.getRolling7DayHours(a.staffId, shift.date) -
        state.getRolling7DayHours(b.staffId, shift.date),
    );

  for (const mover of movers) {
    const donorShift = context.shiftMap.get(mover.shiftId);
    if (!donorShift) continue;
    const staff = context.staffMap.get(mover.staffId)!;

    // Donor-side facts that do not depend on who back-fills
    const donorBefore = state.getShiftAssignments(donorShift.id);
    const rolesBefore = donorBefore.map((a) => roleOf(a, context));
    const donorRemaining = donorBefore.filter((a) => a !== mover);
    // The charge flag stays on Y's remaining people (the back-fill is not charge)
    if (
      donorShift.requiresChargeNurse &&
      !donorRemaining.some(
        (a) => a.isChargeNurse && canBeCharge(context.staffMap.get(a.staffId)),
      )
    )
      continue;
    const donorNeed = shiftNeed(donorShift, { unitConfig: context.unitConfig });
    const remainingRoles = donorRemaining.map((a) => roleOf(a, context));
    const remainingLevels = donorRemaining.map(
      (a) => context.staffMap.get(a.staffId)?.icuCompetencyLevel ?? 0,
    );
    const remainingHasSupervisor = donorRemaining.some((a) =>
      canSupervise(context.staffMap.get(a.staffId)),
    );
    const remainingIds = new Set(donorRemaining.map((a) => a.staffId));
    const icuDonor = isICUUnit(donorShift.unit);

    // (a) the mover must pass the hard rules for `shift` without their Y slot
    state.removeAssignment(mover);
    let moveDraft: AssignmentDraft | null = null;
    let fillDraft: AssignmentDraft | null = null;
    try {
      if (!passesHardRules(staff, shift, state, context)) continue;
      moveDraft = makeDraft(staff.id, shift, false, state, context);
      state.addAssignment(moveDraft);
      try {
        // (b) + (c) find a back-fill for Y that keeps Y no worse and valid
        // Valid back-fills with the shortfall each leaves; the smallest
        // shortfall still comes first (coverage wins), then the one order of
        // choice, then the least loaded.
        const fills: { staff: StaffInfo; short: number }[] = [];
        for (const b of context.staffList) {
          if (!b.isActive || b.id === staff.id) continue;
          // Cheap, state-free checks first
          const rolesAfter = [...remainingRoles, b.role];
          if (worsensShortfall(rolesBefore, rolesAfter, donorNeed)) continue;
          if (icuDonor && !remainingHasSupervisor && !canSupervise(b)) continue;
          const levels = [...remainingLevels, b.icuCompetencyLevel];
          if (levels.includes(1) && !levels.includes(5)) continue;
          if (remainingIds.has(b.id)) continue;
          if (!passesHardRules(b, donorShift, state, context)) continue;

          fills.push({
            staff: b,
            short: computeCoverage(rolesAfter, donorNeed).shortTotal,
          });
        }
        let bestFill: StaffInfo | null = null;
        if (fills.length > 0) {
          const minShort = Math.min(...fills.map((f) => f.short));
          const narrowed = narrowForPlace(
            preferByCost(
              fills.filter((f) => f.short === minShort).map((f) => f.staff),
              donorShift,
              state,
              policy,
              { context, inputs },
            ),
            donorShift,
            state,
            context,
            inputs,
          );
          bestFill = pickLeastLoaded(narrowed, donorShift.date, state);
        }
        if (bestFill) {
          fillDraft = makeDraft(bestFill.id, donorShift, false, state, context);
        }
      } finally {
        state.removeAssignment(moveDraft);
      }
    } finally {
      state.addAssignment(mover);
    }

    if (moveDraft && fillDraft) {
      return [...assignments.filter((a) => a !== mover), moveDraft, fillDraft];
    }
  }

  return null;
}

/**
 * Fill a shift's short places highest first; true when anything was added.
 * `release` lets a person move off another shift that is back-filled in the
 * same step (tryRelease, RN and LVN places only); without it only a person
 * who is free is added (tryDirectPlace).
 */
function repairShortfall(
  shift: ShiftInfo,
  assignments: AssignmentDraft[],
  context: SchedulerContext,
  inputs: ChoiceInputs,
  policy: CostPolicy,
  release = true,
): { assignments: AssignmentDraft[]; progress: boolean } {
  const need: ShiftNeed = shiftNeed(shift, { unitConfig: context.unitConfig });
  const skip = new Set<PlaceKind>();
  let progress = false;

  // Each success adds one person to the shift, so need.total + a margin bounds the loop.
  for (let i = 0; i < need.total + 4; i++) {
    const roles = assignments
      .filter((a) => a.shiftId === shift.id)
      .map((a) => roleOf(a, context));
    const place = nextShortPlace(computeCoverage(roles, need).short, skip);
    if (!place) break;

    let next = tryDirectPlace(
      shift,
      place,
      assignments,
      context,
      inputs,
      policy,
    );
    if (!next && release && (place === "rn" || place === "lvn")) {
      next = tryRelease(shift, place, assignments, context, inputs, policy);
    }
    if (next) {
      assignments = next;
      progress = true;
    } else {
      skip.add(place);
    }
  }
  return { assignments, progress };
}

/**
 * Repair's passes over the open places, in criticality order: a missing
 * charge nurse (a nurse on the shift flagged, then a free one brought in, then
 * a swap), a missing ICU/ER supervisor (a free one, then a swap), then the
 * short places by role (a free person, then a release). `moves` false leaves
 * out the swap and the release, the two steps that move a person off another
 * shift: only a person who is free is added (the final fill, fillOpenGaps,
 * whose last resort may still take a place on a full shift: mayGiveUpPlace).
 * Up to MAX_PASSES passes, so a supervisor added in one pass lets a Level 2
 * fill a place in the next.
 */
function fillPasses(
  start: AssignmentDraft[],
  context: SchedulerContext,
  inputs: ChoiceInputs,
  policy: CostPolicy,
  moves: boolean,
): AssignmentDraft[] {
  const MAX_PASSES = 3;
  let assignments = start;

  for (let pass = 0; pass < MAX_PASSES; pass++) {
    const violations = findViolations(assignments, context);
    if (violations.length === 0) break;

    let madeProgress = false;

    for (const { shift, needsCharge, needsLevel4, shortTotal } of violations) {
      // ── 1. Repair missing charge nurse ─────────────────────────────────
      // First a nurse already on the shift who may be charge: flagged, nobody
      // moves (1.25.1). A short place filled below, or by an earlier pass,
      // brings a person without the flag, and the steps after this one look
      // only for someone not on the shift. Flagging adds nobody, so the
      // shift's short places are still filled below.
      const flagged = needsCharge
        ? flagChargeOnShift(shift, assignments, context)
        : null;
      if (flagged) {
        assignments = flagged;
        madeProgress = true;
      } else if (needsCharge) {
        const direct = tryDirect(
          shift,
          true,
          false,
          assignments,
          context,
          inputs,
          policy,
        );
        if (direct) {
          assignments = direct;
          madeProgress = true;
          continue;
        }

        const swapped = moves
          ? trySwap(shift, true, true, assignments, context, inputs, policy)
          : null;
        if (swapped) {
          assignments = swapped;
          madeProgress = true;
          continue;
        }
      }

      // ── 2. Repair missing Level 4+ ICU supervisor (shift has staff but ──
      //       no Level 4+; not the same as a missing charge nurse)
      if (needsLevel4 && !needsCharge) {
        const direct = tryDirect(
          shift,
          false,
          true,
          assignments,
          context,
          inputs,
          policy,
        );
        if (direct) {
          assignments = direct;
          madeProgress = true;
          continue;
        }

        // requireCharge=false: any Level 4+ suffices for supervision
        const swapped = moves
          ? trySwap(shift, false, false, assignments, context, inputs, policy)
          : null;
        if (swapped) {
          assignments = swapped;
          madeProgress = true;
          continue;
        }
      }

      // ── 3. Fill short places by role ────────────────────────────────────
      // Highest short place first: Direct, then (RN/LVN places only) Release —
      // moving a person who can fill the place off a shift that can be
      // back-filled without getting worse. Plain swaps for general staffing
      // would only move the shortage.
      if (shortTotal > 0) {
        const repaired = repairShortfall(
          shift,
          assignments,
          context,
          inputs,
          policy,
          moves,
        );
        assignments = repaired.assignments;
        if (repaired.progress) madeProgress = true;
      }
    }

    if (!madeProgress) break;
  }
  return assignments;
}

/**
 * Last resort, after the passes have done what they can: a shift still
 * without a charge nurse or (ICU/ER) an RN Level 4+ may take a nurse past her
 * own days-in-a-row limit, never past the hospital's (tryPastOwnLimit).
 */
function pastOwnLimitFill(
  start: AssignmentDraft[],
  context: SchedulerContext,
  inputs: ChoiceInputs,
  policy: CostPolicy,
  finalFill?: FinalFillReport,
): AssignmentDraft[] {
  let assignments = start;
  for (const { shift, needsCharge, needsLevel4 } of findViolations(
    assignments,
    context,
  )) {
    if (!needsCharge && !needsLevel4) continue;
    // A nurse already on the shift who may be charge is flagged first (1.25.1).
    const flagged = needsCharge
      ? flagChargeOnShift(shift, assignments, context)
      : null;
    if (flagged) {
      assignments = flagged;
      continue;
    }
    const attempt = (asCharge: boolean) =>
      tryPastOwnLimit(
        shift,
        asCharge,
        !asCharge,
        assignments,
        context,
        inputs,
        policy,
        finalFill,
      );
    // A charge nurse also supervises. When the shift needs one and none can
    // come, a supervisor alone is still tried, so a Level 2 is not left alone.
    const pastOwnLimit =
      (needsCharge ? attempt(true) : null) ??
      (needsLevel4 ? attempt(false) : null);
    if (pastOwnLimit) assignments = pastOwnLimit;
  }
  return assignments;
}

// ── Public entry points ───────────────────────────────────────────────────────

/**
 * Post-construction repair phase.
 *
 * Runs after `greedyConstruct` and before `localSearch`. Scans for remaining
 * hard violations and attempts systematic repair in criticality order:
 *
 *  1. Missing charge nurse on charge-required shifts
 *  2. Missing Level 4+ ICU/ER supervisor
 *  3. Short places by role (RN, then LVN, then CNA, then any-role)
 *
 * For each violation two strategies are tried in order:
 *
 *  Strategy A — Direct assignment: find an eligible staff member not yet on
 *    the violated shift and assign them. This succeeds when the greedy pass
 *    over-constrained a slot (e.g., charge-protection look-ahead was too
 *    aggressive) but a nurse is still available.
 *
 *  Strategy B — Swap repair: move a Level 4+ nurse FROM a lower-criticality
 *    shift TO the violated slot. The key mechanism: by removing the nurse from
 *    their current assignment, the rolling 7-day hours in the windows containing
 *    the violated shift drop, potentially bringing them under the 60h cap. The
 *    vacated donor slot is then back-filled with any eligible (typically less
 *    specialised) nurse.
 *
 * Runs up to MAX_PASSES so cascading fixes take effect — for example, adding a
 * Level 4+ to an ICU shift makes Level 2 nurses newly eligible, reducing the
 * remaining shortfall in the next pass.
 *
 * Violations that cannot be resolved after all passes are preserved in
 * `understaffed`, described by `describeUnderstaffed` with the real reasons.
 */
export function repairHardViolations(
  result: GenerationResult,
  context: SchedulerContext,
  policy: CostPolicy = "balanced",
): GenerationResult {
  // Contract targets for the order of choice, built once per repair call.
  const inputs = choiceInputs(context);
  const passed = fillPasses(
    [...result.assignments],
    context,
    inputs,
    policy,
    true,
  );
  const assignments = pastOwnLimitFill(passed, context, inputs, policy);

  // Describe what is still short, from the final assignments, with the real reasons
  return {
    assignments,
    understaffed: describeUnderstaffed(assignments, context),
  };
}

/** At most this many rounds of the final fill (each: the passes, then the last resort). */
const FINAL_FILL_ROUNDS = 3;

/**
 * The final fill (1.27.0): every build runs it after its last step that moves
 * shifts and before the charge flag (ensureChargeFlags) and the measuring.
 * Repair runs early; the steps after it (local search, the sweeps, relief,
 * the agency pass, levelling, the closing phase, the free exchanges, the
 * weekend hand-off) move shifts and can free a nurse who could take a place
 * repair left open, and none of them fills an open place (stress test K seed
 * 2, ICU night of 2027-01-21: the baseline's closing phase gave the day's
 * charge to another nurse, which left Megan Foley free and legal for the open
 * night; the night stayed without a charge nurse).
 *
 * It is repair's own passes and last resort, in repair's order and with
 * repair's candidate order (the cost order: a regular nurse without overtime,
 * then per-diem, agency, then staff overtime up to the 60-hour rule; then the
 * order of choice; then the least loaded), with three differences. Between
 * nurses that order leaves equal, one for whom the shift would end on the first
 * day of her approved leave comes after the others (1.32.0, `finalFillInputs`);
 * alone, she still takes it. No swap and
 * no release: nobody is moved from one shift to another, so nothing a later
 * step settled is moved again; a person who is free and passes every hard
 * rule is added, and a nurse on the shift who may be charge is flagged. And
 * the last resort may still take one nurse off a shift: when a charge nurse
 * or supervisor joins a shift that already had everyone it needs, one nurse
 * gives up her place, and here (1.27.1; 1.27.0 said wrongly that nobody was
 * removed) only an agency or per-diem nurse, a nurse for whom the shift is
 * overtime that week, or a regular nurse still at or above her period target
 * without it (`mayGiveUpPlace`); when nobody may, the shift keeps one extra
 * nurse. Both are added to `report` when one is given (`FinalFillReport`);
 * the rule holds with or without it. Rounds repeat while one adds someone (a
 * supervisor added lets a Level 2 fill a place).
 * The same list (the same array) when nothing was open that anyone could
 * take; otherwise a new list with the overtime flags recomputed in calendar
 * order on copies (the input's drafts are not changed).
 */
export function fillOpenGaps(
  start: AssignmentDraft[],
  context: SchedulerContext,
  policy: CostPolicy = "balanced",
  report?: FinalFillReport,
): AssignmentDraft[] {
  const inputs = finalFillInputs(context);
  const counts: FinalFillReport = report ?? { gaveUpPlace: 0, keptExtra: 0 };
  let assignments = start;
  for (let round = 0; round < FINAL_FILL_ROUNDS; round++) {
    const passed = fillPasses(assignments, context, inputs, policy, false);
    const next = pastOwnLimitFill(passed, context, inputs, policy, counts);
    if (next === assignments) break;
    assignments = next;
  }
  if (assignments === start) return start;
  const copies = assignments.map((a) => ({ ...a }));
  recomputeOvertimeFlags(copies, context.priorAssignments ?? []);
  return copies;
}
