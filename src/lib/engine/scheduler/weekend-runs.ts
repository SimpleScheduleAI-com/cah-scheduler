/**
 * Breaking runs of weekends in a row that are longer than the unit allows
 * (`maxConsecutiveWeekends`, default 2), by exchanging shifts of the same
 * length between nurses. Since 1.25.0 this is the second goal of the closing
 * phase (`closing-phase.ts`), which holds the moves and the guards and ends
 * every build; `breakWeekendRuns` is that phase with this goal alone (tests
 * and measurements), and every guard of the phase holds in it, the guard
 * against more quick night-to-day turnarounds included. What follows is the
 * run goal as built in 1.24.0.
 *
 * Why a step of its own: the earlier steps see runs only through a soft
 * penalty or not at all, and levelling (which runs after the weekend sweep)
 * moves weekend shifts without looking at runs, so a build could end with a
 * nurse on four weekends in a row (docs/KNOWN-TRAPS.md). This step runs after
 * everything else that moves shifts, so what it leaves is what the manager
 * gets. Founder, 2026-12-13: "When we are talking about fairness, only think
 * about fairness. Cost can be secondary."
 *
 * What counts: runs of regular staff (`isRegularStaff`; per-diem and agency
 * choose their days and are not limited), with weekends worked in other
 * units' schedules, just after the period and, since 1.34.0, in earlier
 * schedules (the record, src/lib/history) counted, measured by
 * `weekend-run-facts.ts`, the one measure the fairness figures and the cards
 * also use.
 *
 * The moves, for a nurse over the maximum, giving up one of her weekends in
 * the run (the one that shortens her runs most, the middle first):
 *  - an exchange: a partner takes her weekend shift, she takes one of the
 *    partner's shifts: a weekday, or a weekend day (a weekend she already
 *    works, or one that does not lengthen a run; the guards and the
 *    objective decide);
 *  - a rotation: partner 1 takes her weekend shift, partner 2 takes one of
 *    partner 1's shifts, she takes one of partner 2's shifts (as above);
 *  - when she works both days of that weekend, two exchanges together (one
 *    per day), since giving one day alone leaves the weekend worked.
 * Every shift moved in one move has the same length, and none is on call, so
 * nobody's paid hours change. A partner may be anyone the hard rules allow,
 * agency and per-diem included: an agency nurse working the weekend while the
 * staff nurse works the agency nurse's weekday is a wanted move.
 *
 * Guards, under every policy; a move is taken only when all hold:
 *  - every nurse moved passes every hard rule (`passesHardRules`) for the
 *    shift she takes; a charge place goes only to a nurse who can be charge
 *    and stays a charge place; no shift loses its ICU/ER supervisor or its
 *    Level 1's preceptor (`keepsSupervision`); no shift's role shortfall
 *    grows (`worsensShortfall`), so each nurse is valid for her role in the
 *    place she takes;
 *  - nobody's hours over 40 in a week rise;
 *  - no week is pushed above a nurse's contract week (`weeklyContractHours`)
 *    or, for staff without a contract, her max-hours preference, unless it
 *    already was;
 *  - no nurse misses more preferences (`preferenceChecks`, the count behind
 *    the fairness figures);
 *  - a weekend-exempt nurse never takes a weekend shift;
 *  - no regular partner ends over the maximum, or, if she already was, with a
 *    longer run or more weekends over it;
 *  - no nurse ends with more weekend shifts than the most any regular nurse
 *    of her role held before the step (unless she holds no more than before);
 *  - under the "cost" policy dollars do not rise. Under "fairness" and
 *    "balanced" dollars take no part. (With equal lengths and no hours over
 *    40 added, dollars cannot rise anyway; the check states the rule.)
 *
 * Not built (docs/DECISIONS.md): booking a new agency shift so that a nurse
 * can drop a weekend, which would leave a regular nurse below her contract
 * hours. Runs that no move of these kinds (two-nurse exchanges, three-nurse
 * rotations, both-day exchanges) can break remain.
 *
 * Termination: a move is taken only when the objective (longest run over the
 * maximum, staff over it, weekends over it in all; `compareRunObjective`)
 * strictly improves. The objective is a triple of whole numbers, none below
 * 0, so it can fall only finitely many times and the loop ends; the move cap
 * (the number of assignments) is a second stop.
 */
import type { AssignmentDraft, SchedulerContext, WeightProfile } from "./types";
import { isRegularStaff } from "./contract";
import { closingPhase, type RefusalReason } from "./closing-phase";
import {
  runObjective,
  runOutsideRows,
  runsByStaff,
  weekendRunMaximum,
  type RunObjective,
} from "./weekend-run-facts";

export type { RefusalReason } from "./closing-phase";

export interface BreakWeekendRunsOptions {
  /** Called after each move taken, with the objective it leaves (tests). */
  onMove?: (objective: RunObjective) => void;
  /**
   * Called for each move refused, with the nurse over the maximum it was for,
   * the guard that refused it, and, when the move is known, a key naming it
   * (the same move refused again gives the same key) and whether it would
   * have strictly improved the objective had the guard let it through. A
   * measurement of what blocks a run counts each key once and looks at the
   * moves that would have helped. Refusals of a partner before any move is
   * formed (a weekend-exempt or busy partner) carry no move.
   */
  onRefused?: (
    staffId: string,
    reason: RefusalReason,
    move?: { key: string; helps: boolean },
  ) => void;
  /**
   * Most rotations and both-day exchanges looked at (each read by the guards
   * that need no state change, the ones that pass then tried in full), over
   * the whole call: the search bound, a safety stop. Exchanges of one shift
   * are not bounded. Default 150,000, the smallest round figure at which the
   * 12-week vacancy roster (Med-Surg, seed 1) finds every move the unbounded
   * search finds (100,000 and 125,000 left a nurse over); measured
   * 2026-12-13: at most 3.5 seconds per build there, the whole job 23.5
   * seconds (24.4 unbounded).
   */
  maxCompoundTries?: number;
}

/** The run objective of a schedule: what the step lowers, read from the drafts and the context's outside rows. */
export function weekendRunObjective(
  assignments: readonly AssignmentDraft[],
  context: SchedulerContext,
): RunObjective {
  return runObjective(
    runsByStaff(
      assignments,
      runOutsideRows(
        context.priorAssignments ?? [],
        context.fairnessHistory,
        true,
      ),
      (id) => {
        const s = context.staffMap.get(id);
        return !!s && isRegularStaff(s);
      },
      weekendRunMaximum(context.unitConfig),
    ).values(),
  );
}

/** The closing phase with the run goal alone (every guard of the phase holds). */
export function breakWeekendRuns(
  assignments: AssignmentDraft[],
  context: SchedulerContext,
  weights: Pick<WeightProfile, "costPolicy">,
  opts: BreakWeekendRunsOptions = {},
): AssignmentDraft[] {
  return closingPhase(assignments, context, weights, {
    goals: ["weekendRuns"],
    maxCompoundTries: opts.maxCompoundTries,
    onMove: opts.onMove ? (_, o) => opts.onMove!(o.weekendRuns) : undefined,
    onRefused: opts.onRefused
      ? (_, id, reason, move) => opts.onRefused!(id, reason, move)
      : undefined,
  });
}
