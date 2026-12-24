import { weekendTargets } from "./weekend-fair-number";
import type { StaffInfo } from "@/lib/engine/rules/types";
import type {
  AssignmentDraft,
  GenerationResult,
  SchedulerContext,
  WeightProfile,
} from "./types";
import { getWeekStart, type SchedulerState } from "./state";
import { buildStateFrom } from "./understaffed";
import { passesHardRules, isICUUnit } from "./eligibility";
import { penaltyParts, softPenalty, type PenaltyParts } from "./scoring";
import { addDays, getWeekendId, isWeekend } from "@/lib/date/week";
import { shareSpread, weekendTallies } from "./weekend-share";
import { preferenceChecks } from "@/lib/scenarios/preference-misses";
import {
  choiceInputs,
  costRatesFor,
  costTier,
  dollarRatesFor,
  narrowForPlace,
  preferByCost,
  shiftCostOf,
  shiftPreferenceFits,
} from "./choice";
import { isRegularStaff, periodInfo, withinContract } from "./contract";
import { hasWeekendRoom } from "./choice";
import { singleDaysChange } from "./weekends-worked";
import { canBeCharge, canSupervise } from "@/lib/staffing/qualifications";
import { shiftNeed } from "@/lib/staffing/need";
import { worsensShortfall } from "@/lib/staffing/places";

// ---------------------------------------------------------------------------
// Seeded PRNG — mulberry32
//
// A minimal, fast, zero-dependency 32-bit PRNG. Produces the same sequence
// for the same seed, giving fully reproducible schedules. Used instead of
// Math.random() throughout the local search so the base seed recorded in the
// audit log is sufficient to reproduce any generated schedule.
//
// Reference: https://gist.github.com/tommyettinger/46a874533244883189143505d203312c
// ---------------------------------------------------------------------------
export function mulberry32(seed: number): () => number {
  let s = seed | 0;
  return function () {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------
// Late Acceptance buffer size (K)
//
// The LA algorithm accepts a candidate if it scores no worse than the solution
// K iterations ago. K=200 gives a look-back window large enough to escape
// shallow local optima without inflating the acceptance rate so much that
// the search becomes a random walk.
// ---------------------------------------------------------------------------
const LA_BUFFER_SIZE = 200;

/**
 * Compute a proxy total penalty from a flat list of assignments.
 * Accepts a pre-built SchedulerState — callers are responsible for keeping
 * it in sync with `assignments`. This eliminates the O(A²) rebuild on every call.
 */
function computeTotalPenalty(
  assignments: AssignmentDraft[],
  state: SchedulerState,
  context: SchedulerContext,
  weights: WeightProfile,
): number {
  // Precompute shift → all assignments map once (O(n)) to avoid O(n²) filter in the loop below
  const shiftCoworkers = new Map<string, AssignmentDraft[]>();
  for (const a of assignments) {
    const list = shiftCoworkers.get(a.shiftId);
    if (list) list.push(a);
    else shiftCoworkers.set(a.shiftId, [a]);
  }

  let total = 0;
  for (const a of assignments) {
    const staffInfo = context.staffMap.get(a.staffId);
    const shiftInfo = context.shiftMap.get(a.shiftId);
    if (!staffInfo || !shiftInfo) continue;

    const currentShiftAssignments = (
      shiftCoworkers.get(a.shiftId) ?? []
    ).filter((x) => x.staffId !== a.staffId);

    total += softPenalty(
      staffInfo,
      shiftInfo,
      state,
      weights,
      currentShiftAssignments,
      context.staffMap,
      a.isChargeNurse,
      context.unitConfig,
      weekendTargets(context),
      context.publicHolidays.map((h) => h.date),
      undefined,
      context.recentWeekends,
    );
  }
  return total;
}

// ---------------------------------------------------------------------------
// Delta penalty helpers
//
// Instead of calling computeTotalPenalty(allAssignments, ...) on every swap
// candidate — which is O(A) per evaluation — these three helpers identify the
// ~15-30 assignments whose softPenalty actually changes, score only those, and
// return the net delta.  The key insight is that a staff swap only affects:
//
//   1. Coworkers on the two touched shifts (skill mix, charge clustering).
//   2. Each swapped staff member's other assignments in the affected calendar
//      weeks (OT / capacity-spreading component).
//
// All remaining assignments are unchanged and need not be rescored.
// ---------------------------------------------------------------------------

/**
 * Collect the minimal set of assignments whose softPenalty changes when `a`
 * (staffA on shiftA) and `b` (staffB on shiftB) are swapped.  Uses O(1)
 * SchedulerState lookups — no full-array scan.
 */
function buildAffectedSet(
  a: AssignmentDraft,
  b: AssignmentDraft,
  state: SchedulerState,
): AssignmentDraft[] {
  const seen = new Set<string>();
  const result: AssignmentDraft[] = [];

  const add = (x: AssignmentDraft) => {
    const k = `${x.staffId}:${x.shiftId}`;
    if (!seen.has(k)) {
      seen.add(k);
      result.push(x);
    }
  };

  // 1. Everyone on shiftA and shiftB (coworker effects)
  for (const x of state.getShiftAssignments(a.shiftId)) add(x);
  for (const x of state.getShiftAssignments(b.shiftId)) add(x);

  // 2. StaffA's other assignments in the two affected calendar weeks (OT delta)
  const weekA = getWeekStart(a.date);
  const weekB = getWeekStart(b.date);
  for (const x of state.getStaffAssignments(a.staffId)) {
    const w = getWeekStart(x.date);
    if (w === weekA || w === weekB) add(x);
  }

  // 3. StaffB's other assignments in the same weeks
  for (const x of state.getStaffAssignments(b.staffId)) {
    const w = getWeekStart(x.date);
    if (w === weekA || w === weekB) add(x);
  }

  return result;
}

/**
 * Sum softPenalty for a subset of assignments.
 * Coworker lists are fetched from `state` so skill-mix reflects the current
 * (possibly already-mutated) full shift composition.
 *
 * `holidayAvg` is the precomputed average holiday assignments per staff member.
 * When provided it is forwarded to softPenalty(), bypassing the O(staff×assignments)
 * inner loop in Section 9. Callers should compute it once per scoring pass and
 * pass it here to avoid recomputing it on every call.
 */
function scoreSubset(
  subset: AssignmentDraft[],
  state: SchedulerState,
  context: SchedulerContext,
  weights: WeightProfile,
  holidayAvg?: number,
): PenaltyParts {
  const total = { base: 0, share: 0 };
  for (const x of subset) {
    const staffInfo = context.staffMap.get(x.staffId);
    const shiftInfo = context.shiftMap.get(x.shiftId);
    if (!staffInfo || !shiftInfo) continue;
    const coworkers = state
      .getShiftAssignments(x.shiftId)
      .filter((c) => c.staffId !== x.staffId);
    const parts = penaltyParts(
      staffInfo,
      shiftInfo,
      state,
      weights,
      coworkers,
      context.staffMap,
      x.isChargeNurse,
      context.unitConfig,
      weekendTargets(context),
      context.publicHolidays.map((h) => h.date),
      holidayAvg,
      context.recentWeekends,
    );
    total.base += parts.base;
    total.share += parts.share;
  }
  return total;
}

/**
 * The change a move is judged by. What is owed from earlier schedules counts
 * only when the move leaves overtime and missed preferences as they are
 * (`level`), summed over every row it touches (1.35.2): it neither pays for
 * them nor stands in the way of removing them.
 */
const judged = (
  before: PenaltyParts,
  after: PenaltyParts,
  level: () => boolean,
): number => {
  const share = after.share - before.share;
  return after.base - before.base + (share !== 0 && level() ? share : 0);
};

// ─── Consecutive-weekend delta helpers ───────────────────────────────────────
//
// softPenalty() contains an `alreadyThisWeekend` guard that returns 0 for the
// consecutive-weekend component whenever the candidate shift's weekend is already
// in state.  During delta calculations, computeSwapDeltaPenalty temporarily adds
// the new assignments BEFORE re-scoring — so the guard fires for both the old and
// new assignments, making the consecutive-weekend delta permanently 0.
//
// These helpers bypass softPenalty() and compute the consecutive-weekend penalty
// directly from the nurse's complete weekend set in the ORIGINAL (unmutated) state,
// simulating the proposed change without touching the state at all.

// Module-level caches for weekendIdForDate and areConsecutiveWeekendIds.
// Both functions are called in the hot sweep inner loop (twice per computeSwapDeltaPenalty ×
// every candidate swap × every sweep restart). The same ~42 date strings appear throughout a
// 6-week schedule, so memoization eliminates nearly all Date object allocation.
const _weekendIdCache = new Map<string, string | null>();
const _satMsCache = new Map<string, number>();

/** Returns the Saturday-anchored weekend ID for a date, or null if it is a weekday. */
function weekendIdForDate(dateStr: string): string | null {
  const hit = _weekendIdCache.get(dateStr);
  if (hit !== undefined) return hit;
  const d = new Date(dateStr + "T00:00:00Z");
  const day = d.getUTCDay();
  if (day === 0)
    d.setUTCDate(d.getUTCDate() - 1); // Sunday → Saturday
  else if (day !== 6) {
    _weekendIdCache.set(dateStr, null);
    return null;
  } // weekday → null
  const result = d.toISOString().slice(0, 10);
  _weekendIdCache.set(dateStr, result);
  return result;
}

/** True if two Saturday-anchored weekend IDs are exactly one week apart. */
function areConsecutiveWeekendIds(satA: string, satB: string): boolean {
  let msA = _satMsCache.get(satA);
  if (msA === undefined) {
    msA = new Date(satA + "T00:00:00Z").getTime();
    _satMsCache.set(satA, msA);
  }
  let msB = _satMsCache.get(satB);
  if (msB === undefined) {
    msB = new Date(satB + "T00:00:00Z").getTime();
    _satMsCache.set(satB, msB);
  }
  return Math.abs((msB - msA) / 604800000 - 1) < 0.01;
}

/**
 * Total consecutive-weekend penalty for a sorted array of Saturday-anchored weekend IDs.
 *
 * Uses "steady-state" scoring: every weekend in a run of N sees the full run,
 * so each weekend in an over-limit run contributes the same per-weekend penalty:
 *   weight × (0.5 + (N − maxConsecutive) × 0.5)
 *
 * Old and new states use the same formula, so delta sign and relative magnitude
 * are correct for swap decisions.
 */
function totalStreakPenalty(
  sortedIds: string[],
  maxConsecutive: number,
  weights: WeightProfile,
): number {
  if (!sortedIds.length) return 0;
  let penalty = 0;
  let runLen = 1;
  for (let i = 1; i <= sortedIds.length; i++) {
    const atEnd = i === sortedIds.length;
    if (!atEnd && areConsecutiveWeekendIds(sortedIds[i - 1], sortedIds[i])) {
      runLen++;
    } else {
      if (runLen > maxConsecutive) {
        const excess = runLen - maxConsecutive;
        penalty += runLen * weights.consecutiveWeekends * (0.5 + excess * 0.5);
      }
      runLen = 1;
    }
  }
  return penalty;
}

/**
 * Consecutive-weekend penalty delta for one nurse when they lose `removedDate`
 * and gain `gainedDate` (pass null when no weekend shift is involved on that side).
 *
 * Must be called BEFORE any state mutation so that getStaffAssignments() reflects
 * the current (pre-swap) state.
 *
 * The weekend of `removedDate` leaves her set only when it is the one shift she
 * holds in it. (It used to leave always, so handing over the Saturday of a
 * weekend she also works the Sunday of read as a broken streak: a phantom gain
 * of a whole streak penalty, in both directions of the same swap.)
 *
 * The weekends before the schedule come from the record of earlier schedules
 * when the state has one (1.34.0), in place of her seeded rows of those days,
 * and the weekends after it from the record of later ones (1.37.3): what she
 * gives up here never takes one of them away.
 */
export function staffConsecWeekendDelta(
  staffId: string,
  removedDate: string | null,
  gainedDate: string | null,
  state: SchedulerState,
  maxConsecutive: number,
  weights: WeightProfile,
): number {
  // Shifts held per weekend: a nurse who works Saturday and Sunday and gives up
  // one of them still works that weekend.
  const shiftsInWeekend = new Map<string, number>();
  const earlier = state.weekendsBeforeSchedule(staffId);
  const later = state.weekendsAfterSchedule(staffId);
  for (const wid of [...(earlier?.weekends ?? []), ...(later?.weekends ?? [])])
    shiftsInWeekend.set(wid, Infinity);
  for (const a of state.getStaffAssignments(staffId)) {
    if (earlier && a.date < earlier.before) continue;
    if (later && a.date > later.after) continue;
    const wid = weekendIdForDate(a.date);
    if (wid) shiftsInWeekend.set(wid, (shiftsInWeekend.get(wid) ?? 0) + 1);
  }
  const oldIds = new Set(shiftsInWeekend.keys());

  const newIds = new Set(oldIds);
  if (removedDate !== null) {
    const wid = weekendIdForDate(removedDate);
    if (wid && (shiftsInWeekend.get(wid) ?? 0) <= 1) newIds.delete(wid);
  }
  if (gainedDate !== null) {
    const wid = weekendIdForDate(gainedDate);
    if (wid) newIds.add(wid);
  }

  const oldP = totalStreakPenalty([...oldIds].sort(), maxConsecutive, weights);
  const newP = totalStreakPenalty([...newIds].sort(), maxConsecutive, weights);
  return newP - oldP;
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Compute the average number of holiday assignments per staff member.
 *
 * Called once per local-search / sweep pass rather than inside softPenalty()
 * to avoid an O(staff × assignments) loop on every scoring call.
 * Staleness is negligible: the average changes by ≤ 1/staffCount per swap.
 */
function computeHolidayAvg(
  state: SchedulerState,
  staffMap: Map<string, StaffInfo>,
  publicHolidayDates: string[],
): number {
  if (publicHolidayDates.length === 0) return 0;
  let total = 0;
  let count = 0;
  for (const [sid] of staffMap) {
    for (const a of state.getStaffAssignments(sid)) {
      // Own places only (same as softPenalty's fallback): outside rows count
      // in a nurse's own holiday count, not in the average.
      if (!a.outside && publicHolidayDates.includes(a.date)) total++;
    }
    count++;
  }
  return count > 0 ? total / count : 0;
}

/**
 * Compute the net penalty delta of swapping `a` ↔ `b` without committing the
 * swap.  Temporarily mutates `state` (remove a & b, add newA & newB), scores
 * the affected set, then restores — safe because JS is single-threaded.
 *
 * Returns (newPenalty − oldPenalty).  Negative = improvement.
 */
function computeSwapDeltaPenalty(
  a: AssignmentDraft,
  b: AssignmentDraft,
  newA: AssignmentDraft,
  newB: AssignmentDraft,
  state: SchedulerState,
  context: SchedulerContext,
  weights: WeightProfile,
  holidayAvg?: number,
): number {
  const affected = buildAffectedSet(a, b, state);
  const oldScore = scoreSubset(affected, state, context, weights, holidayAvg);

  // Apply the swap in-place
  state.removeAssignment(a);
  state.removeAssignment(b);
  state.addAssignment(newA);
  state.addAssignment(newB);

  // Remap a → newA and b → newB within the affected list
  const newAffected = affected.map((x) => {
    if (x.staffId === a.staffId && x.shiftId === a.shiftId) return newA;
    if (x.staffId === b.staffId && x.shiftId === b.shiftId) return newB;
    return x;
  });
  const newScore = scoreSubset(
    newAffected,
    state,
    context,
    weights,
    holidayAvg,
  );

  // Restore
  state.removeAssignment(newA);
  state.removeAssignment(newB);
  state.addAssignment(a);
  state.addAssignment(b);

  // Add consecutive-weekend component, which is invisible to softPenalty() due to
  // the alreadyThisWeekend guard firing on both old and new scores above.
  // staffConsecWeekendDelta works on the original (now-restored) state.
  const maxC = context.unitConfig?.maxConsecutiveWeekends ?? 2;
  const cwDelta =
    staffConsecWeekendDelta(
      a.staffId,
      a.date,
      newB.date,
      state,
      maxC,
      weights,
    ) +
    staffConsecWeekendDelta(b.staffId, b.date, newA.date, state, maxC, weights);

  return (
    judged(oldScore, newScore, () => swapStaysLevel(state, a, b, context)) +
    cwDelta
  );
}

/**
 * Compute the net penalty delta of replacing `old` with `replacement` (same shift,
 * different staffId) without committing. Temporarily mutates `state`, scores the
 * affected set, then restores.
 *
 * Returns (newPenalty − oldPenalty). Negative = improvement.
 */
function computeReplacementDeltaPenalty(
  old: AssignmentDraft,
  replacement: AssignmentDraft,
  state: SchedulerState,
  context: SchedulerContext,
  weights: WeightProfile,
  holidayAvg?: number,
): number {
  // Build minimal affected set (mirrors buildAffectedSet logic for a single replacement):
  //  1. All coworkers on the shift (skill mix, charge clustering)
  //  2. Old staff's same-week assignments (OT delta when they're removed)
  //  3. New staff's same-week assignments (OT delta when they gain a shift)
  const seen = new Set<string>();
  const affected: AssignmentDraft[] = [];
  const addToAffected = (x: AssignmentDraft) => {
    const k = `${x.staffId}:${x.shiftId}`;
    if (!seen.has(k)) {
      seen.add(k);
      affected.push(x);
    }
  };

  for (const x of state.getShiftAssignments(old.shiftId)) addToAffected(x);
  const week = getWeekStart(old.date);
  for (const x of state.getStaffAssignments(old.staffId)) {
    if (getWeekStart(x.date) === week) addToAffected(x);
  }
  for (const x of state.getStaffAssignments(replacement.staffId)) {
    if (getWeekStart(x.date) === week) addToAffected(x);
  }

  const oldScore = scoreSubset(affected, state, context, weights, holidayAvg);

  state.removeAssignment(old);
  state.addAssignment(replacement);

  const newAffected = affected.map((x) =>
    x.staffId === old.staffId && x.shiftId === old.shiftId ? replacement : x,
  );
  const newScore = scoreSubset(
    newAffected,
    state,
    context,
    weights,
    holidayAvg,
  );

  // Restore
  state.removeAssignment(replacement);
  state.addAssignment(old);

  // Add consecutive-weekend component (invisible to softPenalty due to alreadyThisWeekend guard).
  const maxC = context.unitConfig?.maxConsecutiveWeekends ?? 2;
  const cwDelta =
    staffConsecWeekendDelta(old.staffId, old.date, null, state, maxC, weights) +
    staffConsecWeekendDelta(
      replacement.staffId,
      null,
      replacement.date,
      state,
      maxC,
      weights,
    );

  const missesOf = (x: AssignmentDraft) =>
    preferenceChecks(
      context.staffMap.get(x.staffId)?.preferences,
      x.date,
      x.shiftType,
    ).misses;
  // `old` is in the state, `replacement` is not.
  const hoursOver = (x: AssignmentDraft, held: number) => {
    const hours = state.getWeeklyHours(x.staffId, x.date) - held;
    return Math.max(0, hours + x.durationHours - 40) - Math.max(0, hours - 40);
  };
  // A miss that moves to another nurse can make the most on one nurse worse
  // (1.36.0): equal is only when neither shift is a miss.
  const level = () =>
    missesOf(old) + missesOf(replacement) === 0 &&
    Math.abs(hoursOver(old, old.durationHours) - hoursOver(replacement, 0)) <
      SWEEP_EPS;
  return judged(oldScore, newScore, level) + cwDelta;
}

/**
 * What swapping `a` and `b` (each nurse takes the other's shift) does to hours
 * over 40: one entry per nurse and per week the swap touches, the hours over 40
 * she holds after it minus the hours over 40 she holds before it. Both
 * assignments must be in `state`. A swap inside one week keeps the week's total
 * only when the two shifts have the same length; an 8-hour shift swapped for a
 * 12-hour one inside a week changes hours.
 */
function swapOvertimeChanges(
  state: SchedulerState,
  a: AssignmentDraft,
  b: AssignmentDraft,
): number[] {
  const weeks = [...new Set([getWeekStart(a.date), getWeekStart(b.date)])];
  const changes: number[] = [];
  for (const [staffId, gives, gets] of [
    [a.staffId, a, b],
    [b.staffId, b, a],
  ] as const) {
    for (const week of weeks) {
      const before = state.getWeeklyHours(staffId, week);
      const after =
        before -
        (getWeekStart(gives.date) === week ? gives.durationHours : 0) +
        (getWeekStart(gets.date) === week ? gets.durationHours : 0);
      changes.push(Math.max(0, after - 40) - Math.max(0, before - 40));
    }
  }
  return changes;
}

/**
 * True when the swap leaves either nurse with more hours over 40 in some week
 * than she holds now. The one 40-hour check of every swap that must not add
 * overtime (isSwapValid and the weekend sweep). A same-week swap is judged on
 * the week's hours before and after, so an 8-hour shift for a 12-hour one
 * counts, and a 12-hour for a 12-hour one never does.
 */
export function wouldAddOvertime(
  state: SchedulerState,
  a: AssignmentDraft,
  b: AssignmentDraft,
): boolean {
  return swapOvertimeChanges(state, a, b).some((c) => c > SWEEP_EPS);
}

/**
 * True when the two nurses together miss more preferences after exchanging the
 * two shifts than before. Counted by `preferenceChecks`, the one count behind
 * the variant card's "preferences not met" and the stored preference score; a
 * nurse with no preferences counts 0. The weekend sweep asks it under weights
 * with `protectPreferences`.
 */
/**
 * Would exchanging the two shifts change how many paid hours either nurse
 * works? True when the shifts differ in length, or when exactly one of them is
 * on call (on-call hours are not paid hours: labor-cost.ts). The weekend sweep
 * asks it under weights with `equalHoursOnly`.
 */
export function changesPaidHours(
  a: AssignmentDraft,
  b: AssignmentDraft,
): boolean {
  return (
    a.durationHours !== b.durationHours ||
    (a.shiftType === "on_call") !== (b.shiftType === "on_call")
  );
}

export function wouldAddPreferenceMiss(
  a: AssignmentDraft,
  b: AssignmentDraft,
  context: SchedulerContext,
): boolean {
  const [ofA, ofB] = preferenceMissChanges(a, b, context);
  return ofA + ofB > 0;
}

/** Missed preferences of each of the two nurses after exchanging the two shifts, less before. */
function preferenceMissChanges(
  a: AssignmentDraft,
  b: AssignmentDraft,
  context: SchedulerContext,
): [number, number] {
  const missesOf = (staffId: string, d: AssignmentDraft) =>
    preferenceChecks(
      context.staffMap.get(staffId)?.preferences,
      d.date,
      d.shiftType,
    ).misses;
  return [
    missesOf(a.staffId, b) - missesOf(a.staffId, a),
    missesOf(b.staffId, a) - missesOf(b.staffId, b),
  ];
}

/**
 * True when the swap changes neither nurse's hours over 40 nor her missed
 * preferences. Hers, not the two nurses' together (1.36.0): a miss moved from
 * one to the other can make the most on one nurse worse.
 */
const swapStaysLevel = (
  state: SchedulerState,
  a: AssignmentDraft,
  b: AssignmentDraft,
  context: SchedulerContext,
): boolean =>
  preferenceMissChanges(a, b, context).every((c) => c === 0) &&
  swapOvertimeChanges(state, a, b).every((c) => Math.abs(c) < SWEEP_EPS);

/**
 * Quick hard-rule check for a proposed swap.
 * Temporarily removes the two assignments from `currentState` in-place,
 * checks hard rules, then restores — no clone required.
 *
 * Also refuses a swap that puts a weekend-exempt nurse on a weekend shift she
 * did not hold, or that adds a shift-type mismatch; `enforcePreferences: false`
 * switches those two guards off (the overtime sweep: removing overtime wins).
 */
export function isSwapValid(
  currentState: SchedulerState,
  allAssignments: AssignmentDraft[],
  indexA: number,
  indexB: number,
  context: SchedulerContext,
  opts: { enforcePreferences?: boolean } = {},
): boolean {
  const enforcePreferences = opts.enforcePreferences ?? true;
  const a = allAssignments[indexA];
  const b = allAssignments[indexB];

  // A nurse's own two assignments "swap" into the same schedule: a no-op that
  // reads as a gain to a sweep and is taken for ever.
  if (a.staffId === b.staffId) return false;

  const staffA = context.staffMap.get(a.staffId);
  const staffB = context.staffMap.get(b.staffId);
  const shiftA = context.shiftMap.get(a.shiftId);
  const shiftB = context.shiftMap.get(b.shiftId);

  if (!staffA || !staffB || !shiftA || !shiftB) return false;

  // Cheap guards before any state work (hot loop: flags and string compares).
  // Removing overtime outranks both preferences, so the overtime sweep's swap
  // phase calls this with enforcePreferences: false.
  if (enforcePreferences) {
    // Guard W: a weekend-exempt nurse never gains a weekend shift she did not
    // already hold (she gives up a weekend one only in exchange for another).
    const weekendA = isWeekend(shiftA.date);
    const weekendB = isWeekend(shiftB.date);
    if (weekendB && !weekendA && staffA.weekendExempt) return false;
    if (weekendA && !weekendB && staffB.weekendExempt) return false;
    // Guard M: the two moved assignments may not hold more shift-type
    // mismatches after the swap than before it.
    const mismatchesBefore =
      (shiftPreferenceFits(staffA, shiftA) ? 0 : 1) +
      (shiftPreferenceFits(staffB, shiftB) ? 0 : 1);
    const mismatchesAfter =
      (shiftPreferenceFits(staffA, shiftB) ? 0 : 1) +
      (shiftPreferenceFits(staffB, shiftA) ? 0 : 1);
    if (mismatchesAfter > mismatchesBefore) return false;

    // Guard O: a swap never leaves either nurse with more hours over 40 in a
    // week than she holds now. The score the search follows cannot see
    // everything a move changes (a nurse's weekend count, for one), so without
    // this a swap that looks better can quietly turn a 36-hour week into an
    // overtime one. Checked against the state before the swap, for swaps
    // between weeks and inside one week alike. Switched off with the two guards
    // above, for the overtime sweep.
    if (wouldAddOvertime(currentState, a, b)) return false;
  }

  // Temporarily remove both assignments for hard-rule evaluation.
  // JS is single-threaded — safe to mutate and restore unconditionally via finally.
  currentState.removeAssignment(a);
  currentState.removeAssignment(b);

  // Build draftA outside try so it's available for restoration in finally.
  const draftA: AssignmentDraft = {
    ...a,
    shiftId: shiftB.id,
    date: shiftB.date,
    shiftType: shiftB.shiftType,
    startTime: shiftB.startTime,
    endTime: shiftB.endTime,
    durationHours: shiftB.durationHours,
    unit: shiftB.unit,
    isFloat: !!(staffA.homeUnit && staffA.homeUnit !== shiftB.unit),
    floatFromUnit:
      staffA.homeUnit && staffA.homeUnit !== shiftB.unit
        ? (staffA.homeUnit ?? null)
        : null,
  };
  let draftAAdded = false;

  try {
    // ── Collective constraint checks ──────────────────────────────────────────

    // Guard 1: Charge-slot integrity.
    if (a.isChargeNurse && !canBeCharge(staffB)) return false;
    if (b.isChargeNurse && !canBeCharge(staffA)) return false;

    // Guard 2: ICU/ER supervision. After the swap each ICU/ER shift keeps its
    // remaining staff plus the incoming person; at least one of them must be an
    // RN Level 4+ supervisor (whether or not a Level 2 is on the shift).
    if (isICUUnit(shiftA.unit)) {
      const stillHasSupervisorOnA = currentState
        .getShiftAssignments(shiftA.id)
        .some((r) => canSupervise(context.staffMap.get(r.staffId)));
      if (!stillHasSupervisorOnA && !canSupervise(staffB)) return false;
    }
    if (isICUUnit(shiftB.unit)) {
      const stillHasSupervisorOnB = currentState
        .getShiftAssignments(shiftB.id)
        .some((r) => canSupervise(context.staffMap.get(r.staffId)));
      if (!stillHasSupervisorOnB && !canSupervise(staffA)) return false;
    }

    // Guard 3: role mix. A swap between different roles must not make either
    // shift's role shortfall worse. Same-role swaps cannot, so skip the work.
    if (staffA.role !== staffB.role) {
      const rolesOf = (shiftId: string): string[] =>
        currentState
          .getShiftAssignments(shiftId)
          .map((r) => context.staffMap.get(r.staffId)?.role ?? "");
      const remainingA = rolesOf(shiftA.id);
      const remainingB = rolesOf(shiftB.id);
      if (
        worsensShortfall(
          [...remainingA, staffA.role],
          [...remainingA, staffB.role],
          shiftNeed(shiftA, { unitConfig: context.unitConfig }),
        )
      )
        return false;
      if (
        worsensShortfall(
          [...remainingB, staffB.role],
          [...remainingB, staffA.role],
          shiftNeed(shiftB, { unitConfig: context.unitConfig }),
        )
      )
        return false;
    }

    // ── Individual eligibility checks ─────────────────────────────────────────

    if (!passesHardRules(staffA, shiftB, currentState, context)) return false;
    currentState.addAssignment(draftA);
    draftAAdded = true;
    if (!passesHardRules(staffB, shiftA, currentState, context)) return false;

    return true;
  } finally {
    // Always restore — try/finally guarantees execution on every return path.
    if (draftAAdded) currentState.removeAssignment(draftA);
    currentState.addAssignment(a);
    currentState.addAssignment(b);
  }
}

/**
 * Local search: improves the greedy result via random swap moves.
 *
 * Uses Late Acceptance (Burke & Bykov, 2012) rather than plain hill climbing.
 * The acceptance criterion is: accept the candidate if its penalty is no worse
 * than the solution LA_BUFFER_SIZE iterations ago. This allows the search to
 * cross shallow local optima and neutral plateaus that hill climbing would
 * get stuck in, without the parameter sensitivity of simulated annealing.
 *
 * The working solution (subject to LA acceptance) is tracked separately from
 * the best solution seen, which is returned at the end. This ensures the
 * search can explore worse territory temporarily without losing improvements.
 *
 * Randomness is driven by a seeded mulberry32 PRNG so the same seed always
 * produces the same schedule — fully reproducible given the seed recorded in
 * the audit log.
 *
 * @param seed  32-bit integer seed for the PRNG. Record this to reproduce.
 */
export function localSearch(
  result: GenerationResult,
  context: SchedulerContext,
  weights: WeightProfile,
  maxIterations = 500,
  seed = 0,
): GenerationResult {
  if (result.assignments.length < 4) return result;

  const rand = mulberry32(seed);

  const assignments = [...result.assignments];

  // Build state once — updated incrementally on every accepted swap
  // (with the outside rows and the record of earlier schedules)
  const state = buildStateFrom(assignments, context);

  let currentPenalty = computeTotalPenalty(
    assignments,
    state,
    context,
    weights,
  );

  // Late Acceptance circular buffer — stores penalties of past solutions
  const laBuffer = new Array<number>(LA_BUFFER_SIZE).fill(currentPenalty);
  let laIdx = 0;

  // Track the best solution seen (LA may temporarily accept worse solutions)
  let bestPenalty = currentPenalty;
  let bestAssignments = [...assignments];

  // Precompute holiday average once for this pass — forwarded to softPenalty()
  // Section 9, avoiding O(staff × assignments) recomputation on every call.
  const publicHolidayDates = context.publicHolidays.map((h) => h.date);
  let holidayAvg = computeHolidayAvg(
    state,
    context.staffMap,
    publicHolidayDates,
  );

  for (let iter = 0; iter < maxIterations; iter++) {
    // Pick two distinct random assignments on different shifts
    const i = Math.floor(rand() * assignments.length);
    let j = Math.floor(rand() * assignments.length);
    let tries = 0;
    while (
      (j === i || assignments[i].shiftId === assignments[j].shiftId) &&
      tries < 10
    ) {
      j = Math.floor(rand() * assignments.length);
      tries++;
    }
    if (j === i || assignments[i].shiftId === assignments[j].shiftId) continue;

    if (!isSwapValid(state, assignments, i, j, context)) continue;

    const a = assignments[i];
    const b = assignments[j];
    const shiftA = context.shiftMap.get(a.shiftId)!;
    const shiftB = context.shiftMap.get(b.shiftId)!;
    const staffA = context.staffMap.get(a.staffId)!;
    const staffB = context.staffMap.get(b.staffId)!;

    const newA: AssignmentDraft = {
      ...a,
      staffId: b.staffId,
      unit: shiftA.unit,
      isFloat: !!(staffB.homeUnit && staffB.homeUnit !== shiftA.unit),
      floatFromUnit:
        staffB.homeUnit && staffB.homeUnit !== shiftA.unit
          ? (staffB.homeUnit ?? null)
          : null,
    };
    const newB: AssignmentDraft = {
      ...b,
      staffId: a.staffId,
      unit: shiftB.unit,
      isFloat: !!(staffA.homeUnit && staffA.homeUnit !== shiftB.unit),
      floatFromUnit:
        staffA.homeUnit && staffA.homeUnit !== shiftB.unit
          ? (staffA.homeUnit ?? null)
          : null,
    };

    // Delta penalty: only re-scores the ~15-30 affected assignments instead of
    // all ~280.  Temporarily mutates and restores state internally.
    const delta = computeSwapDeltaPenalty(
      a,
      b,
      newA,
      newB,
      state,
      context,
      weights,
      holidayAvg,
    );
    const newPenalty = currentPenalty + delta;

    // Late Acceptance: accept if no worse than K iterations ago
    if (newPenalty <= laBuffer[laIdx]) {
      // Commit the swap permanently
      state.removeAssignment(a);
      state.removeAssignment(b);
      state.addAssignment(newA);
      state.addAssignment(newB);
      assignments[i] = newA;
      assignments[j] = newB;
      currentPenalty = newPenalty;

      if (newPenalty < bestPenalty) {
        bestPenalty = newPenalty;
        bestAssignments = [...assignments];
      }

      // Refresh holiday average after an accepted swap (O(staff×assignments) but
      // only runs on accepted moves, not every iteration).
      holidayAvg = computeHolidayAvg(
        state,
        context.staffMap,
        publicHolidayDates,
      );
    }

    // Always advance the buffer with the current (post-accept/reject) solution
    laBuffer[laIdx] = currentPenalty;
    laIdx = (laIdx + 1) % LA_BUFFER_SIZE;
  }

  return { assignments: bestAssignments, understaffed: result.understaffed };
}

/**
 * Recompute isOvertime on every draft in calendar order.
 *
 * `outside` is what the nurses hold in other schedules (context.priorAssignments):
 * those hours count toward each Monday-to-Sunday week before this schedule's own
 * drafts are walked, so the stored flag agrees with the overtime rule
 * (overtime-v2.ts: same `getWeekStart`, same "more than 40 h" test, same walk in
 * date order, own shift first on a tie, outside rows that do not count toward
 * staffing left out). Flags are set on this schedule's own drafts only.
 *
 * Defined here (and re-exported from index.ts) so the overtimeReductionSweep
 * below can call it without a circular import.
 */
export function recomputeOvertimeFlags(
  assignments: AssignmentDraft[],
  outside: readonly AssignmentDraft[] = [],
): void {
  const entries: { draft: AssignmentDraft; own: boolean }[] = [
    ...assignments.map((draft) => ({ draft, own: true })),
    ...outside
      .filter((p) => p.countsTowardStaffing !== false)
      .map((draft) => ({ draft, own: false })),
  ];
  entries.sort((a, b) =>
    a.draft.date !== b.draft.date
      ? a.draft.date.localeCompare(b.draft.date)
      : a.own !== b.own
        ? a.own
          ? -1
          : 1
        : a.draft.startTime.localeCompare(b.draft.startTime),
  );
  const weekHours = new Map<string, number>();
  for (const { draft, own } of entries) {
    const key = `${draft.staffId}:${getWeekStart(draft.date)}`;
    const current = weekHours.get(key) ?? 0;
    if (own) draft.isOvertime = current + draft.durationHours > 40;
    weekHours.set(key, current + draft.durationHours);
  }
}

/**
 * Targeted OT-reduction pass: deterministically tries to swap every overtime
 * assignment with every other assignment on a different shift. Accepts swaps
 * that reduce total weighted penalty (using the variant's own weights — so
 * FAIR won't sacrifice weekend equity to reduce OT, while COST_OPTIMIZED will
 * aggressively accept OT-reducing swaps even at a small preference cost).
 *
 * Exhausts the 2-assignment-swap neighbourhood for OT assignments — far more
 * targeted than the random swaps in localSearch(). Converges when no improving
 * swap remains. Runs after localSearch() for all three weight profiles.
 *
 * It always ends, well before the iteration cap. Every move lowers the
 * schedule's total hours over 40: a swap only when the two nurses' combined
 * hours over 40 fall (and the penalty goes down), a replacement because the
 * overtime assignment leaves. The penalty estimate alone could go down for a
 * swap and for its reverse, and for a nurse's own two assignments.
 */
export function overtimeReductionSweep(
  initialAssignments: AssignmentDraft[],
  context: SchedulerContext,
  weights: WeightProfile,
): AssignmentDraft[] {
  const assignments = [...initialAssignments];

  // Build state once — updated incrementally on each accepted swap
  // (with the outside rows and the record of earlier schedules)
  const state = buildStateFrom(assignments, context);

  let currentPenalty = computeTotalPenalty(
    assignments,
    state,
    context,
    weights,
  );
  let madeProgress = true;
  let sweepIter = 0;
  const MAX_SWEEP_ITERS = 500;
  const otPublicHolidayDates = context.publicHolidays.map((h) => h.date);
  // Contract targets for the replacement pass's order of choice, built once.
  const choice = choiceInputs(context);
  // Rates for the replacement pass under "cost" (null otherwise).
  const rates = costRatesFor(weights.costPolicy, context);

  while (madeProgress) {
    if (++sweepIter > MAX_SWEEP_ITERS) {
      console.warn(
        `[scheduler] overtimeReductionSweep: hit ${MAX_SWEEP_ITERS}-iteration cap`,
      );
      break;
    }
    madeProgress = false;
    recomputeOvertimeFlags(assignments, context.priorAssignments ?? []); // refresh flags before each pass

    // Precompute holiday average once per sweep iteration — avoids O(staff×assignments)
    // inside every softPenalty call during the inner swap/replacement loops.
    const otHolidayAvg = computeHolidayAvg(
      state,
      context.staffMap,
      otPublicHolidayDates,
    );

    const otIndices = assignments
      .map((_, i) => i)
      .filter((i) => assignments[i].isOvertime);

    if (otIndices.length === 0) break;

    outer: for (const otIdx of otIndices) {
      for (let j = 0; j < assignments.length; j++) {
        if (j === otIdx) continue;
        if (assignments[otIdx].shiftId === assignments[j].shiftId) continue;
        if (
          !isSwapValid(state, assignments, otIdx, j, context, {
            enforcePreferences: false,
          })
        )
          continue;

        const a = assignments[otIdx];
        const b = assignments[j];
        // A swap is taken only when the two nurses' combined hours over 40 (in
        // the weeks it touches) are lower after it than before. That total can
        // not fall for ever, so the sweep ends; a swap and its reverse, or a
        // swap that only reads as a gain to the penalty estimate, can not both
        // pass.
        const otChange = swapOvertimeChanges(state, a, b).reduce(
          (sum, c) => sum + c,
          0,
        );
        if (otChange >= -SWEEP_EPS) continue;
        const shiftA = context.shiftMap.get(a.shiftId)!;
        const shiftB = context.shiftMap.get(b.shiftId)!;
        const staffA = context.staffMap.get(a.staffId)!;
        const staffB = context.staffMap.get(b.staffId)!;

        const newA: AssignmentDraft = {
          ...a,
          staffId: b.staffId,
          isFloat: !!(staffB.homeUnit && staffB.homeUnit !== shiftA.unit),
          floatFromUnit:
            staffB.homeUnit && staffB.homeUnit !== shiftA.unit
              ? (staffB.homeUnit ?? null)
              : null,
        };
        const newB: AssignmentDraft = {
          ...b,
          staffId: a.staffId,
          isFloat: !!(staffA.homeUnit && staffA.homeUnit !== shiftB.unit),
          floatFromUnit:
            staffA.homeUnit && staffA.homeUnit !== shiftB.unit
              ? (staffA.homeUnit ?? null)
              : null,
        };

        const delta = computeSwapDeltaPenalty(
          a,
          b,
          newA,
          newB,
          state,
          context,
          weights,
          otHolidayAvg,
        );
        if (delta < 0) {
          state.removeAssignment(a);
          state.removeAssignment(b);
          state.addAssignment(newA);
          state.addAssignment(newB);
          assignments[otIdx] = newA;
          assignments[j] = newB;
          currentPenalty += delta;
          madeProgress = true;
          break outer; // restart sweep with updated state
        }
      }
    }

    // ── Pass 2: Replacement pass ──────────────────────────────────────────────
    // Only runs when the swap pass finds nothing (madeProgress still false).
    // For each OT assignment, tries replacing it with an unassigned eligible
    // non-OT staff member from context.staffList — something the swap pass
    // cannot do because it only rearranges existing assignments.
    if (!madeProgress) {
      replacementOuter: for (const otIdx of otIndices) {
        const a = assignments[otIdx];
        const shiftA = context.shiftMap.get(a.shiftId)!;

        // Quick lookup: staff already on this specific shift (to skip them)
        const staffOnShift = new Set(
          state.getShiftAssignments(a.shiftId).map((x) => x.staffId),
        );

        // Gather everyone who passes the guards and the hard rules, then apply
        // the one order of choice (narrowForPlace) to decide who is tried first.
        // The cost order: a replacement must come before the nurse she
        // replaces (costTier). Under "balanced" a staff nurse's one extra shift
        // is never handed to agency, or to a weekend-exempt nurse on a weekend;
        // under "fairness" agency comes before that extra shift, so it may be.
        // Under "cost" with rates, when the replaced nurse and every candidate
        // have a rate (dollarRatesFor), a replacement within contract (judged
        // with the replaced assignment out of the state) qualifies whatever her
        // cost; one beyond contract must cost fewer dollars for the shift than
        // the nurse she replaces (her rate, her week counted without this
        // shift). Otherwise the tier comparison decides.
        const replacedStaff = context.staffMap.get(a.staffId);
        if (!replacedStaff) continue;
        state.removeAssignment(a);
        const replacedTier = costTier(
          replacedStaff,
          shiftA,
          state,
          weights.costPolicy,
        );
        const replacedCost = rates
          ? shiftCostOf(replacedStaff, shiftA, state, rates)
          : null;
        state.addAssignment(a);

        // Everyone who passes the guards and the hard rules; the cost test
        // (dollars or tier) comes after, once we know which one applies.
        const eligible: StaffInfo[] = [];
        for (const staffInfo of context.staffList) {
          if (!staffInfo.isActive) continue;
          if (staffOnShift.has(staffInfo.id)) continue;

          // If this is a charge slot, replacement must be able to be charge
          if (a.isChargeNurse && !canBeCharge(staffInfo)) continue;

          // On an ICU/ER shift the replacement must not leave the shift without
          // an RN Level 4+ supervisor (the others stay, `a` leaves, staffInfo joins).
          if (
            isICUUnit(shiftA.unit) &&
            !canSupervise(staffInfo) &&
            !state
              .getShiftAssignments(a.shiftId)
              .some(
                (x) =>
                  x.staffId !== a.staffId &&
                  canSupervise(context.staffMap.get(x.staffId)),
              )
          )
            continue;

          // A replacement of a different role must not worsen the shift's
          // role shortfall.
          const replacedRole = context.staffMap.get(a.staffId)?.role ?? "";
          if (staffInfo.role !== replacedRole) {
            const before = state
              .getShiftAssignments(a.shiftId)
              .map((x) => context.staffMap.get(x.staffId)?.role ?? "");
            const after = state
              .getShiftAssignments(a.shiftId)
              .map((x) =>
                x.staffId === a.staffId
                  ? staffInfo.role
                  : (context.staffMap.get(x.staffId)?.role ?? ""),
              );
            if (
              worsensShortfall(
                before,
                after,
                shiftNeed(shiftA, { unitConfig: context.unitConfig }),
              )
            )
              continue;
          }

          // Replacement must not push this staff into OT in shiftA's week
          if (
            state.getWeeklyHours(staffInfo.id, shiftA.date) +
              shiftA.durationHours >
            40
          )
            continue;

          // Check hard rules — temporarily remove OT assignment so overlap/rest
          // checks reflect the state after the original is gone.
          state.removeAssignment(a);
          let hardOk = false;
          try {
            hardOk = passesHardRules(staffInfo, shiftA, state, context);
          } finally {
            state.addAssignment(a);
          }
          if (!hardOk) continue;
          eligible.push(staffInfo);
        }
        if (eligible.length === 0) continue;

        // Dollars decide only when the replaced nurse and every candidate have
        // a rate to compare; otherwise the tier comparison.
        const dollars =
          rates &&
          replacedCost !== null &&
          dollarRatesFor(eligible, weights.costPolicy, context)
            ? { rates, replacedCost }
            : null;
        let valid: StaffInfo[];
        state.removeAssignment(a);
        try {
          valid = eligible.filter((staffInfo) => {
            if (dollars) {
              if (
                withinContract(
                  staffInfo,
                  shiftA,
                  state,
                  choice.targets,
                  choice.period,
                )
              )
                return true;
              const cost = shiftCostOf(staffInfo, shiftA, state, dollars.rates);
              return cost !== null && cost < dollars.replacedCost;
            }
            return (
              costTier(staffInfo, shiftA, state, weights.costPolicy) <
              replacedTier
            );
          });
        } finally {
          state.addAssignment(a);
        }
        if (valid.length === 0) continue;

        // Narrow with the replaced nurse out of the state, so "a charge-qualified
        // nurse is already on the shift" does not count her.
        let narrowed: StaffInfo[];
        state.removeAssignment(a);
        try {
          narrowed = narrowForPlace(valid, shiftA, state, context, choice);
        } finally {
          state.addAssignment(a);
        }

        // The preference decides WHO is tried first, never whether an overtime
        // assignment can be removed: the narrowed candidates in order, then the
        // valid ones the narrowing dropped, each with the same `delta < 0` test.
        // Cheapest cost group first, and inside a group the narrowed
        // candidates before the ones the narrowing dropped. The groups are
        // costTier's; under dollars they are the cost order's own (preferByCost,
        // judged with the replaced assignment out of the state): its first
        // group, then its first group of the rest, and so on, so a nurse within
        // contract comes first, then the cheaper shift, and a weekend-exempt
        // nurse on a weekend shift last.
        const preferred = new Set(narrowed);
        const triedRank = new Map<string, number>();
        state.removeAssignment(a);
        try {
          if (dollars) {
            let left = valid;
            for (let group = 0; left.length > 0; group++) {
              const first = new Set(
                preferByCost(left, shiftA, state, weights.costPolicy, {
                  context,
                  inputs: choice,
                }),
              );
              for (const v of first) triedRank.set(v.id, group);
              left = left.filter((v) => !first.has(v));
            }
          } else {
            for (const v of valid)
              triedRank.set(
                v.id,
                costTier(v, shiftA, state, weights.costPolicy),
              );
          }
        } finally {
          state.addAssignment(a);
        }
        const tryOrder = [
          ...narrowed,
          ...valid.filter((staffInfo) => !preferred.has(staffInfo)),
        ].sort((x, y) => triedRank.get(x.id)! - triedRank.get(y.id)!);
        for (const staffInfo of tryOrder) {
          const replacement: AssignmentDraft = {
            ...a,
            staffId: staffInfo.id,
            isFloat: !!(
              staffInfo.homeUnit && staffInfo.homeUnit !== shiftA.unit
            ),
            floatFromUnit:
              staffInfo.homeUnit && staffInfo.homeUnit !== shiftA.unit
                ? (staffInfo.homeUnit ?? null)
                : null,
            isOvertime: false,
          };

          const delta = computeReplacementDeltaPenalty(
            a,
            replacement,
            state,
            context,
            weights,
            otHolidayAvg,
          );
          if (delta < 0) {
            state.removeAssignment(a);
            state.addAssignment(replacement);
            assignments[otIdx] = replacement;
            currentPenalty += delta;
            madeProgress = true;
            break replacementOuter;
          }
        }
      }
    }
  }

  console.log(`[scheduler] overtimeReductionSweep: ${sweepIter} iterations`);
  return assignments;
}

/** A swap must lower the penalty by more than this to count as an improvement. */
const SWEEP_EPS = 1e-9;

/**
 * Targeted weekend-redistribution pass: tries to swap weekend assignments from
 * nurses with an above-average weekend share to nurses with a below-average
 * one (weekend share, `weekend-share.ts`, 1.21.0: weekend shifts over all her
 * shifts in the period, for regular, non-exempt staff only; per-diem and agency
 * nurses are neither givers nor takers).
 *
 * The swap is only accepted when it reduces total weighted penalty, so FAIR
 * (weekend equity weight 3.0) will aggressively redistribute while BALANCED
 * accepts only when the improvement outweighs other costs, and COST_OPTIMIZED
 * will skip swaps that would increase overtime cost. Under weights with
 * `protectPreferences` (the runner sets it for the Fairness candidate derived
 * from Balanced) it also skips any swap, in either phase, that adds a missed
 * preference (`wouldAddPreferenceMiss`); a swap that keeps the count equal or
 * lowers it is judged as before.
 *
 * Deterministically exhausts the excess-weekend × deficit-staff pairing space
 * rather than sampling randomly. Converges when no improving swap exists.
 *
 * It always ends, well before the iteration cap. The penalty change it reads
 * is an estimate (it rescores the assignments near the swap, not the whole
 * schedule), so "the estimate went down" alone can be true of a swap and of
 * its reverse. Each phase therefore only takes swaps that also lower a count
 * which cannot go down for ever:
 *  - Phase 1 moves one weekend shift from nurse A to nurse B in exchange for
 *    one of B's weekday shifts, only when the fairness score itself (the
 *    coefficient of variation of weekend shares, shareSpread) falls. Totals
 *    never change in a swap, so the shares take finitely many values and the
 *    score cannot fall for ever. (A stand-in, the sum of w^2 / t, agreed with
 *    the score only when every nurse held the same number of shifts.)
 *  - Phase 2 (streak repair) never raises the score and must lower the
 *    consecutive-weekend penalty itself.
 */
export function weekendRedistributionSweep(
  initialAssignments: AssignmentDraft[],
  context: SchedulerContext,
  weights: WeightProfile,
): AssignmentDraft[] {
  const assignments = [...initialAssignments];

  // Build state once — updated incrementally on each accepted swap
  // (with the outside rows and the record of earlier schedules)
  const state = buildStateFrom(assignments, context);

  let currentPenalty = computeTotalPenalty(
    assignments,
    state,
    context,
    weights,
  );
  let madeProgress = true;
  let sweepIter = 0;
  const MAX_SWEEP_ITERS = 500;
  const wrPublicHolidayDates = context.publicHolidays.map((h) => h.date);
  // Shifts a nurse works in other units inside the period (they never change)
  // count toward her weekend share.
  const wrPeriod = periodInfo(context);
  const outsideRows = (context.priorAssignments ?? []).filter(
    (p) => p.outside && p.date >= wrPeriod.start && p.date <= wrPeriod.end,
  );

  while (madeProgress) {
    if (++sweepIter > MAX_SWEEP_ITERS) {
      console.warn(
        `[scheduler] weekendRedistributionSweep: hit ${MAX_SWEEP_ITERS}-iteration cap`,
      );
      break;
    }
    madeProgress = false;

    // Precompute holiday average once per sweep iteration
    const wrHolidayAvg = computeHolidayAvg(
      state,
      context.staffMap,
      wrPublicHolidayDates,
    );

    // Weekend and total shifts per nurse who counts (weekendTallies), her
    // outside rows included; only nurses with places here are in it.
    const here = new Set(assignments.map((a) => a.staffId));
    const tallies = weekendTallies(
      [...assignments, ...outsideRows.filter((p) => here.has(p.staffId))],
      context.staffMap,
    );
    if (tallies.size < 2) break;
    const shareOf = (id: string) => {
      const t = tallies.get(id)!;
      return t.weekend / t.total;
    };
    const mean =
      [...tallies.keys()].reduce((sum, id) => sum + shareOf(id), 0) /
      tallies.size;
    // The fairness score itself (weekend share, uncapped), now and after one
    // weekend shift moves from A to B: the sweep decides by it, so it can never
    // make the score worse.
    const spread = shareSpread(tallies);

    // Nurses below the average share (targets for receiving weekends)
    const deficitStaffIds = new Set(
      [...tallies.keys()].filter((id) => shareOf(id) < mean - SWEEP_EPS),
    );

    // Weekend assignments held by nurses above the average share
    const excessIndices = assignments
      .map((a, i) => ({ a, i }))
      .filter(
        ({ a }) =>
          isWeekend(a.date) &&
          tallies.has(a.staffId) &&
          shareOf(a.staffId) > mean + SWEEP_EPS,
      )
      .map(({ i }) => i);

    // Streak repair (Phase 2) looks at every weekend shift of a nurse who
    // counts, whatever her share: a nurse below the average share can still
    // hold too many weekends in a row.
    const streakIndices = assignments
      .map((a, i) => ({ a, i }))
      .filter(({ a }) => isWeekend(a.date) && tallies.has(a.staffId))
      .map(({ i }) => i);
    if (excessIndices.length === 0 && streakIndices.length === 0) break;

    outer: for (const exIdx of excessIndices) {
      // Weekends are worked as Saturday+Sunday pairs (1.26.0): the sweep moves
      // a weekend shift only off a weekend its holder works one day of (her
      // weekend goes, whole), never half of a pair (that would leave her and
      // the taker each a single day).
      const given = assignments[exIdx];
      const givenSat = getWeekendId(given.date);
      const givenOther =
        given.date === givenSat ? addDays(givenSat, 1) : givenSat;
      if (state.hasWorkedDate(given.staffId, givenOther)) continue;
      const givenShift = context.shiftMap.get(given.shiftId)!;
      for (let j = 0; j < assignments.length; j++) {
        if (j === exIdx) continue;
        if (assignments[exIdx].shiftId === assignments[j].shiftId) continue;
        if (!deficitStaffIds.has(assignments[j].staffId)) continue;
        // The partner's shift is a weekday one and the swap lowers the
        // fairness score. A weekend-for-weekend swap moves nothing; a swap
        // that only trades places used to be taken and taken back until the cap.
        if (isWeekend(assignments[j].date)) continue;
        if (
          spread.afterMove(
            assignments[exIdx].staffId,
            assignments[j].staffId,
          ) >=
          spread.now - SWEEP_EPS
        )
          continue;
        // The taker must have room for the weekend: it pairs with a day she
        // works, or it keeps her within the weekend limit and the run maximum
        // (hasWeekendRoom, the greedy's own test).
        const taker = context.staffMap.get(assignments[j].staffId);
        if (!taker || !hasWeekendRoom(taker, givenShift, state, context))
          continue;
        // Nor more single-day weekends (singleDaysChange): the batch gate
        // judges the weekend measures in the closing phase's order, and a
        // move it would refuse must not be proposed (bound 9).
        const giver = context.staffMap.get(given.staffId);
        const counted = (s: StaffInfo | undefined) =>
          !!s && isRegularStaff(s) && !s.weekendExempt;
        if (
          singleDaysChange({
            date: given.date,
            period: wrPeriod.start ? wrPeriod : null,
            giverCounted: counted(giver),
            giverWorksOther: false,
            giverDaysOff: giver?.preferences?.preferredDaysOff ?? [],
            takerCounted: counted(taker),
            takerWorksOther: state.hasWorkedDate(taker.id, givenOther),
            takerDaysOff: taker.preferences?.preferredDaysOff ?? [],
          }) > 0
        )
          continue;
        if (!isSwapValid(state, assignments, exIdx, j, context)) continue;

        const a = assignments[exIdx];
        const b = assignments[j];
        const shiftA = context.shiftMap.get(a.shiftId)!;
        const shiftB = context.shiftMap.get(b.shiftId)!;
        const staffA = context.staffMap.get(a.staffId)!;
        const staffB = context.staffMap.get(b.staffId)!;

        // OT guard: unconditionally reject swaps that would push either staff member
        // over 40h in the week they're gaining a shift. The penalty weight alone cannot
        // always block this — when weekend equity improves for multiple staff, the
        // combined delta can still be negative even with a high OT weight. Without this
        // guard, weekendRedistributionSweep undoes OT gains from overtimeReductionSweep,
        // causing all three variants to converge to the same OT count.
        if (wouldAddOvertime(state, a, b)) continue;
        // Preference guard (the derived Fairness candidate): no exchange that adds a missed preference.
        if (weights.protectPreferences && wouldAddPreferenceMiss(a, b, context))
          continue;
        // Paid-hours guard (Balanced's free exchanges): same length, same kind.
        if (weights.equalHoursOnly && changesPaidHours(a, b)) continue;

        const newA: AssignmentDraft = {
          ...a,
          staffId: b.staffId,
          isFloat: !!(staffB.homeUnit && staffB.homeUnit !== shiftA.unit),
          floatFromUnit:
            staffB.homeUnit && staffB.homeUnit !== shiftA.unit
              ? (staffB.homeUnit ?? null)
              : null,
        };
        const newB: AssignmentDraft = {
          ...b,
          staffId: a.staffId,
          isFloat: !!(staffA.homeUnit && staffA.homeUnit !== shiftB.unit),
          floatFromUnit:
            staffA.homeUnit && staffA.homeUnit !== shiftB.unit
              ? (staffA.homeUnit ?? null)
              : null,
        };

        const delta = computeSwapDeltaPenalty(
          a,
          b,
          newA,
          newB,
          state,
          context,
          weights,
          wrHolidayAvg,
        );
        if (delta < -SWEEP_EPS) {
          state.removeAssignment(a);
          state.removeAssignment(b);
          state.addAssignment(newA);
          state.addAssignment(newB);
          assignments[exIdx] = newA;
          assignments[j] = newB;
          currentPenalty += delta;
          madeProgress = true;
          break outer; // restart sweep with updated counts
        }
      }
    }

    // ── Phase 2: streak-repair fallback ──────────────────────────────────────
    // Runs only when Phase 1 (deficit-only swaps) found no improvement AND
    // there are nurses with consecutive-weekend streak > maxConsecutive
    // (any nurse who counts, not only those above the average share).
    // Widens the partner pool to any nurse with fewer weekend shifts than the
    // streak-violating nurse (not just deficit nurses). Sorted ascending by
    // weekend count so deficit nurses are still tried first within this pool.
    if (!madeProgress) {
      const maxConsecutiveWknd =
        context.unitConfig?.maxConsecutiveWeekends ?? 2;
      const lookBound = context.unitConfig?.schedulePeriodWeeks ?? 6;

      streakRepairOuter: for (const exIdx of streakIndices) {
        const exStaffId = assignments[exIdx].staffId;

        // Compute backward streak for this nurse's weekend assignment, and
        // the weekends after it when they run on into a later schedule
        const exDate = assignments[exIdx].date;
        // (date arithmetic through the UTC-safe helpers of lib/date/week)
        const exSat = getWeekendId(exDate);
        const streakBack = state.weekendsInARowBefore(
          exStaffId,
          exSat,
          lookBound,
        );
        const streakAhead = state.weekendsInARowIntoLater(
          exStaffId,
          exSat,
          lookBound,
        );
        if (1 + streakBack + streakAhead <= maxConsecutiveWknd) continue; // no streak violation here

        // Candidate partners: any other nurse who counts, lowest weekend share
        // first. A weekend-for-weekend swap leaves every share as it is; a
        // weekday partner may not raise the fairness score.
        const candidates = assignments
          .map((a, j) => ({ a, j }))
          .filter(
            ({ a, j }) =>
              j !== exIdx &&
              a.shiftId !== assignments[exIdx].shiftId &&
              tallies.has(a.staffId) &&
              a.staffId !== exStaffId &&
              (isWeekend(a.date) ||
                spread.afterMove(exStaffId, a.staffId) <=
                  spread.now + SWEEP_EPS),
          )
          .sort((x, y) => shareOf(x.a.staffId) - shareOf(y.a.staffId));

        for (const { j } of candidates) {
          if (!isSwapValid(state, assignments, exIdx, j, context)) continue;

          const a = assignments[exIdx];
          const b = assignments[j];

          // Streak repair takes a swap only when the consecutive-weekend
          // penalty of the two nurses goes down (state is unchanged here).
          const streakDelta =
            staffConsecWeekendDelta(
              a.staffId,
              a.date,
              b.date,
              state,
              maxConsecutiveWknd,
              weights,
            ) +
            staffConsecWeekendDelta(
              b.staffId,
              b.date,
              a.date,
              state,
              maxConsecutiveWknd,
              weights,
            );
          if (streakDelta >= -SWEEP_EPS) continue;
          const shiftA = context.shiftMap.get(a.shiftId)!;
          const shiftB = context.shiftMap.get(b.shiftId)!;
          const staffA = context.staffMap.get(a.staffId)!;
          const staffB = context.staffMap.get(b.staffId)!;

          // OT guard (same as Phase 1)
          if (wouldAddOvertime(state, a, b)) continue;
          // Preference guard (same as Phase 1)
          if (
            weights.protectPreferences &&
            wouldAddPreferenceMiss(a, b, context)
          )
            continue;
          // Paid-hours guard (same as Phase 1)
          if (weights.equalHoursOnly && changesPaidHours(a, b)) continue;

          const newA: AssignmentDraft = {
            ...a,
            staffId: b.staffId,
            isFloat: !!(staffB.homeUnit && staffB.homeUnit !== shiftA.unit),
            floatFromUnit:
              staffB.homeUnit && staffB.homeUnit !== shiftA.unit
                ? (staffB.homeUnit ?? null)
                : null,
          };
          const newB: AssignmentDraft = {
            ...b,
            staffId: a.staffId,
            isFloat: !!(staffA.homeUnit && staffA.homeUnit !== shiftB.unit),
            floatFromUnit:
              staffA.homeUnit && staffA.homeUnit !== shiftB.unit
                ? (staffA.homeUnit ?? null)
                : null,
          };

          const delta = computeSwapDeltaPenalty(
            a,
            b,
            newA,
            newB,
            state,
            context,
            weights,
            wrHolidayAvg,
          );
          if (delta < -SWEEP_EPS) {
            state.removeAssignment(a);
            state.removeAssignment(b);
            state.addAssignment(newA);
            state.addAssignment(newB);
            assignments[exIdx] = newA;
            assignments[j] = newB;
            currentPenalty += delta;
            madeProgress = true;
            break streakRepairOuter;
          }
        }
      }
    }
  }

  console.log(
    `[scheduler] weekendRedistributionSweep: ${sweepIter} iterations`,
  );
  return assignments;
}
