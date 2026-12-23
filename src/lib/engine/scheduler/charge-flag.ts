/**
 * The charge flag on a nurse who is already on the shift (1.25.1).
 *
 * A shift that requires a charge nurse is covered only when one of its nurses
 * is FLAGGED as charge and can be charge (`canBeCharge`: RN, charge-qualified,
 * Level 4+; the rule `charge-nurse` and `isChargeMissing` read it the same
 * way). The generator's steps that put a person on a shift for another reason
 * (repair's fill of a short place, a swap, levelling, the closing phase) carry
 * the flag of the place they fill, so a nurse who could be charge can sit on a
 * shift unflagged while the shift is reported "no charge nurse" (stress test
 * B3, ICU nights of 2027-01-08 and 2027-01-15). Flagging her costs nothing:
 * nobody moves, no hours change.
 *
 * `chargeToFlag` picks her; `flagChargeOnShift` flags her on one shift (used
 * by repair before it looks for a person to bring in); `ensureChargeFlags` is
 * the invariant every build ends with, so what is measured, shown and written
 * never reports a missing charge nurse that a flag would supply.
 */
import type { ShiftInfo, StaffInfo } from "@/lib/engine/rules/types";
import { canBeCharge } from "@/lib/staffing/qualifications";
import type { AssignmentDraft, SchedulerContext } from "./types";

/** True when one of `onShift` is flagged as charge and can be charge (the rule's test). */
function hasValidCharge(
  onShift: AssignmentDraft[],
  context: SchedulerContext,
): boolean {
  return onShift.some(
    (a) => a.isChargeNurse && canBeCharge(context.staffMap.get(a.staffId)),
  );
}

/**
 * One person replacing another on `shift` never leaves it without somebody who
 * can be its charge nurse, when it had one (1.34.2). Flagged or not: the flag is
 * set at the end of a build (`ensureChargeFlags`), so before it the only nurse
 * who can be charge may sit on the shift without one.
 */
export function keepsChargeNurse(
  shift: Pick<ShiftInfo, "requiresChargeNurse">,
  before: readonly StaffInfo[],
  after: readonly StaffInfo[],
): boolean {
  return (
    !shift.requiresChargeNurse ||
    !before.some((s) => canBeCharge(s)) ||
    after.some((s) => canBeCharge(s))
  );
}

/**
 * The assignment of `onShift` (all of one shift) to flag as charge, or null:
 * null when the shift does not require a charge nurse, already has a valid
 * one, or holds nobody who `canBeCharge`. Of several: Level 5 before Level 4
 * (§3.2: Level 4 is the stand-in), then a nurse who is not agency, then the
 * first in the list.
 */
export function chargeToFlag(
  shift: ShiftInfo,
  onShift: AssignmentDraft[],
  context: SchedulerContext,
): AssignmentDraft | null {
  if (!shift.requiresChargeNurse || hasValidCharge(onShift, context))
    return null;
  let best: AssignmentDraft | null = null;
  let bestRank = -Infinity;
  for (const a of onShift) {
    const s = context.staffMap.get(a.staffId);
    if (!canBeCharge(s)) continue;
    const rank =
      s!.icuCompetencyLevel * 2 + (s!.employmentType === "agency" ? 0 : 1);
    if (rank > bestRank) {
      best = a;
      bestRank = rank;
    }
  }
  return best;
}

/**
 * `assignments` with the charge flag set on one nurse already on `shift`
 * (`chargeToFlag`), or null when there is nobody to flag. The flagged
 * assignment is a copy; the others are the same objects.
 */
export function flagChargeOnShift(
  shift: ShiftInfo,
  assignments: AssignmentDraft[],
  context: SchedulerContext,
): AssignmentDraft[] | null {
  const pick = chargeToFlag(
    shift,
    assignments.filter((a) => a.shiftId === shift.id),
    context,
  );
  if (!pick) return null;
  return assignments.map((a) =>
    a === pick ? { ...a, isChargeNurse: true } : a,
  );
}

/**
 * The invariant every build ends with (1.25.1): each shift that requires a
 * charge nurse, has no valid one flagged and has a nurse on it who may be
 * charge gets that nurse flagged (`chargeToFlag`). Nobody moves. Returns the
 * input array itself when nothing changes, else a new array in which only the
 * flagged assignments are copies.
 */
export function ensureChargeFlags(
  assignments: AssignmentDraft[],
  context: SchedulerContext,
): AssignmentDraft[] {
  const byShift = new Map<string, AssignmentDraft[]>();
  for (const a of assignments) {
    const list = byShift.get(a.shiftId);
    if (list) list.push(a);
    else byShift.set(a.shiftId, [a]);
  }
  const toFlag = new Set<AssignmentDraft>();
  for (const [shiftId, onShift] of byShift) {
    const shift = context.shiftMap.get(shiftId);
    if (!shift) continue;
    const pick = chargeToFlag(shift, onShift, context);
    if (pick) toFlag.add(pick);
  }
  if (toFlag.size === 0) return assignments;
  return assignments.map((a) =>
    toFlag.has(a) ? { ...a, isChargeNurse: true } : a,
  );
}
