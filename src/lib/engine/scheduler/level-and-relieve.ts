/**
 * The last step of generation: levelling and overtime relief, alternating
 * until relief makes no move.
 *
 * Why both, and why in turn: the agency pass may give a staff nurse an extra
 * shift and levelling frees nurses, so either can leave overtime that a move
 * would relieve (relieveOvertime). But a relief move has none of levelling's
 * guards: its taker may be a per-diem nurse, a nurse of another unit or one
 * past her period target, so it can widen the hours-minus-share distances
 * levelling closed. Levelling after it repairs that. The list returned is the
 * output of a levelling pass on which relief found nothing: a levelled
 * schedule with no relievable overtime.
 *
 * It ends: every relief move strictly lowers the total hours over 40, or
 * leaves it and removes one agency booking; levelling never adds overtime and
 * never moves an agency booking (agency nurses are not givers or receivers),
 * so a round in which relief moves something can not repeat for ever. A cap
 * of LEVEL_AND_RELIEVE_MAX_ROUNDS rounds guards it anyway, with a warning, as
 * the sweeps do.
 */
import type { AssignmentDraft, SchedulerContext, WeightProfile } from "./types";
import { levelHours } from "./levelling";
import { relieveOvertime } from "./overtime-relief";
import { recomputeOvertimeFlags } from "./local-search";

/** Rounds (one levelling and one relief pass each) before the loop gives up. */
export const LEVEL_AND_RELIEVE_MAX_ROUNDS = 20;

/**
 * Levelling, then overtime relief, repeated while relief changes the list
 * (compared as (shiftId, staffId) pairs). Returns the last levelling pass's
 * list, with fresh overtime flags; at the cap, the last relief pass's list.
 * The input list is not changed (its assignments' isOvertime flags may be
 * refreshed, as after every pass).
 */
export function levelAndRelieve(
  assignments: AssignmentDraft[],
  context: SchedulerContext,
  weights: WeightProfile,
): AssignmentDraft[] {
  const prior = context.priorAssignments ?? [];
  let list = assignments;
  for (let round = 1; ; round++) {
    const levelled = levelHours(list, context);
    recomputeOvertimeFlags(levelled, prior);
    const relieved = relieveOvertime(levelled, context, weights);
    if (samePairs(relieved, levelled)) return levelled;
    recomputeOvertimeFlags(relieved, prior);
    if (round >= LEVEL_AND_RELIEVE_MAX_ROUNDS) {
      console.warn(
        `[scheduler] levelAndRelieve: hit ${LEVEL_AND_RELIEVE_MAX_ROUNDS}-round cap`,
      );
      return relieved;
    }
    list = relieved;
  }
}

/** True when the two lists hold the same (shiftId, staffId) pairs. */
export function samePairs(a: AssignmentDraft[], b: AssignmentDraft[]): boolean {
  if (a.length !== b.length) return false;
  const key = (list: AssignmentDraft[]) =>
    list.map((x) => `${x.shiftId}\u0000${x.staffId}`).sort();
  const ka = key(a);
  const kb = key(b);
  return ka.every((k, i) => k === kb[i]);
}
