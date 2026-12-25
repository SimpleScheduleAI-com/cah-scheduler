import { buildContext } from "@/lib/engine/rule-engine";
import type { FairnessHistory } from "@/lib/history/fairness-history";
import type { LaterWeekends } from "@/lib/history/later-weekends";
import { loadLaterWeekends } from "@/lib/history/load-later-weekends";
import type {
  AssignmentDraft,
  GenerationResult,
  SchedulerContext,
  WeightProfile,
} from "./types";
import { greedyConstruct } from "./greedy";
import {
  fillOpenGaps,
  repairHardViolations,
  type FinalFillReport,
} from "./repair";
import { describeUnderstaffed } from "./understaffed";
import {
  handOffCount,
  handOffExtraWeekends,
  replaceAgencyShifts,
  replaceStaffOvertimeWithAgency,
} from "./agency";
import { relieveOvertime } from "./overtime-relief";
import { levelAndRelieve } from "./level-and-relieve";
import { closingPhase } from "./closing-phase";
import { finishWithBothTrades } from "./weekend-share-step";
import { ensureChargeFlags } from "./charge-flag";
import { periodOfDates, scaledWeekendLimit } from "./weekends-worked";
import { outsideAssignmentDrafts } from "@/lib/staffing/outside-assignments";
import {
  localSearch,
  mulberry32,
  recomputeOvertimeFlags,
  overtimeReductionSweep,
  weekendRedistributionSweep,
} from "./local-search";

/**
 * Build a SchedulerContext from a schedule ID using the existing rule-engine
 * context builder. The returned context has an empty `assignments` array so
 * the scheduler starts from a blank slate. `opts.fairnessHistory`: the record
 * of earlier schedules when the caller already holds it, null to leave it out;
 * loaded otherwise. `opts.laterWeekends`: the same for the weekends worked
 * after it. That one is loaded here and not by `buildContext`: the rules look
 * back only and never see it. `opts.replacing`: drafts whose rows are about to
 * be replaced and hold nobody.
 */
export function buildSchedulerContext(
  scheduleId: string,
  opts: {
    fairnessHistory?: FairnessHistory | null;
    laterWeekends?: LaterWeekends | null;
    replacing?: readonly string[];
  } = {},
): SchedulerContext {
  // Reuse the rule-engine's context builder — it fetches all schedule data
  const ruleContext = buildContext(scheduleId, opts);

  const staffList = [...ruleContext.staffMap.values()];
  const shifts = [...ruleContext.shiftMap.values()];

  // ── The weekend limit for this schedule's length ───────────────────────
  // The unit stores its weekend number for the STANDARD period (default 3 per
  // 6-week block). `scaledWeekendLimit` (weekends-worked.ts) scales it to the
  // schedule's first-to-last shift dates, the same formula the rule engine's
  // "Weekends Over the Limit" flag uses, and the result is stored here as the
  // context's `weekendShiftsRequired`, which everything in the scheduler reads
  // (a 4-week schedule: 2). For a standard 6-week schedule it is unchanged.
  let unitConfig = ruleContext.unitConfig;
  const period = periodOfDates(shifts.map((s) => s.date));
  if (unitConfig && period) {
    const scaledRequired = scaledWeekendLimit(unitConfig, period);
    if (scaledRequired !== unitConfig.weekendShiftsRequired) {
      unitConfig = { ...unitConfig, weekendShiftsRequired: scaledRequired };
    }
  }

  // Map outside assignments (other schedules' working assignments: the 7 days
  // before and after the period, and other units' rows inside it) to draft
  // shape with synthetic shiftIds. Seeded into SchedulerState by the greedy /
  // repair / local-search phases so overlap, rest-hours, consecutive-days,
  // weekly-hours and 60h-window checks see across the schedule boundary and
  // across units; never included in generation results. The 7 days before keep
  // the `prior:` id prefix, the others use `outside:`.
  const priorAssignments = outsideAssignmentDrafts(
    ruleContext.priorAssignments ?? [],
  );

  const laterWeekends =
    opts.laterWeekends === undefined && ruleContext.scheduleEndDate
      ? loadLaterWeekends({
          id: scheduleId,
          unit: ruleContext.scheduleUnit,
          startDate: ruleContext.scheduleStartDate,
          endDate: ruleContext.scheduleEndDate,
        })
      : (opts.laterWeekends ?? undefined);

  return {
    scheduleId,
    shifts,
    shiftMap: ruleContext.shiftMap,
    staffList,
    staffMap: ruleContext.staffMap,
    prnAvailability: ruleContext.prnAvailability,
    staffLeaves: ruleContext.staffLeaves,
    unitConfig,
    scheduleUnit: ruleContext.scheduleUnit,
    publicHolidays: ruleContext.publicHolidays,
    priorAssignments,
    fairnessHistory: ruleContext.fairnessHistory,
    laterWeekends,
    hospitalMaxConsecutiveDays: ruleContext.hospitalMaxConsecutiveDays,
  };
}

/**
 * Generate a complete schedule using greedy construction + local search.
 *
 * @param scheduleId           The schedule to generate for
 * @param weights              Penalty weights for local search, OT sweep, and scoring
 * @param localSearchIterations  Number of swap attempts in the improvement phase
 * @param greedyWeights        Soft weights to use specifically for greedy construction.
 *                             Defaults to `weights` when omitted. Pass BALANCED here
 *                             when `weights` is COST_OPTIMIZED — the greedy's job is
 *                             to build a well-distributed feasible schedule; a high OT
 *                             weight at this stage depletes low-hour staff early and
 *                             paradoxically creates more structural OT. The variant's
 *                             cost-focused personality is then applied fully in the
 *                             local search and OT sweep phases. Only the soft weights
 *                             come from here: the cost policy (weights.costPolicy)
 *                             and the rates (opts.hourlyRates) are always the run's
 *                             own, in construction and everywhere after it.
 * @param seed                 32-bit integer seed for the local search PRNG.
 *                             The same seed + same weights always produces the same
 *                             schedule. Defaults to 0 when omitted;
 *                             pass an explicit seed from the runner to record it in
 *                             the audit log and enable later reproduction.
 * @param opts                 `hourlyRates`: staff id to hourly rate (null = none on
 *                             file), set on the context. Read only under the "cost"
 *                             policy; without it "cost" behaves as "balanced". The
 *                             runner passes it for the Cost variant only.
 */
export function generateSchedule(
  scheduleId: string,
  weights: WeightProfile,
  localSearchIterations = 500,
  greedyWeights?: WeightProfile,
  seed?: number,
  opts?: {
    hourlyRates?: Map<string, number | null>;
    /**
     * Leave the closing phase to the caller (it runs `closingPhase` itself
     * after a later step that moves shifts: the baseline build's free
     * exchanges in runner.ts).
     */
    callerRunsClosingPhase?: boolean;
    /** The record of earlier schedules, when the caller already holds it; null: not counted. */
    fairnessHistory?: FairnessHistory | null;
    /** The weekends worked in later schedules, when the caller already holds them; null: not counted. */
    laterWeekends?: LaterWeekends | null;
    /** Drafts whose rows are about to be replaced (`OutsideWindowSchedule.replacing`). */
    replacing?: readonly string[];
    /** The whole records, for the second weekend trade of a build made without the six-month share (`finishWithBothTrades`). */
    tradeRecords?: Pick<SchedulerContext, "fairnessHistory" | "laterWeekends">;
    /** SchedulerContext.recentWeekends. */
    recentWeekends?: ReadonlyMap<string, number>;
  },
): GenerationResult {
  // runner.ts always passes the seed it records; without one, always the same.
  const resolvedSeed = seed ?? 0;

  const context = buildSchedulerContext(scheduleId, {
    fairnessHistory: opts?.fairnessHistory,
    laterWeekends: opts?.laterWeekends,
    replacing: opts?.replacing,
  });
  if (opts?.hourlyRates) context.hourlyRates = opts.hourlyRates;
  if (opts?.recentWeekends) context.recentWeekends = opts.recentWeekends;

  const _t0 = Date.now();

  // Phase 1: Greedy construction
  // Use greedyWeights if provided — allows the caller to separate the
  // "build a feasible schedule" objective from the "optimise for X" objective.
  // The soft weights may come from greedyWeights; the cost order is always the
  // variant's own (weights.costPolicy).
  const greedy = greedyConstruct(
    context,
    greedyWeights ?? weights,
    weights.costPolicy,
  );
  const _t1 = Date.now();

  // Phase 1.5: Repair hard violations
  // Attempts to fix remaining charge / Level-4+ / understaffing violations by
  // moving specialised staff from lower-priority shifts into critical slots,
  // then back-filling the vacated slots with generalist nurses.
  const repaired = repairHardViolations(greedy, context, weights.costPolicy);
  const _t2 = Date.now();

  // Phase 2: Local search improvement (Late Acceptance metaheuristic)
  const improved = localSearch(
    repaired,
    context,
    weights,
    localSearchIterations,
    resolvedSeed,
  );
  const _t3 = Date.now();

  // Phase 3 (display fix): Recompute isOvertime in calendar order.
  // Construction uses most-constrained-first ordering, so weekend shifts are
  // built before the weekday shifts that actually trigger the 40h threshold.
  // Without this pass, the wrong shift (often a Tuesday) carries the OT badge
  // while later-in-the-week Saturday/Sunday shifts show nothing.
  recomputeOvertimeFlags(improved.assignments, context.priorAssignments ?? []);

  // Phase 4: Targeted OT-reduction sweep.
  // Deterministically tries every OT assignment as a swap candidate — exhausts
  // the 2-assignment-swap neighbourhood for OT assignments (OT_count × n
  // combinations per pass) rather than sampling randomly. FAIR won't sacrifice
  // weekend equity because computeTotalPenalty uses the variant's own weights.
  const afterOTSweep = overtimeReductionSweep(
    improved.assignments,
    context,
    weights,
  );
  recomputeOvertimeFlags(afterOTSweep, context.priorAssignments ?? []); // refresh flags after sweep
  const _t4 = Date.now();

  // Phase 5: Targeted weekend-redistribution sweep.
  // Deterministically tries to move weekend assignments from staff with above-
  // average weekend counts to staff with below-average counts. FAIR aggressively
  // accepts these swaps (weekend equity weight 3.0); BALANCED accepts only when
  // the equity improvement outweighs other soft costs; COST_OPTIMIZED skips
  // swaps that would increase overtime cost.
  const finalAssignments = weekendRedistributionSweep(
    afterOTSweep,
    context,
    weights,
  );
  recomputeOvertimeFlags(finalAssignments, context.priorAssignments ?? []); // refresh OT flags after potential staff moves
  const _t5 = Date.now();

  // Phase 5.5: Overtime relief. Overtime that one or two hand-overs can remove
  // (a free nurse takes a shift of the overtime nurse's week, or takes one of
  // another nurse's shifts so that nurse can take it), each tested with the
  // real hard rules; applied without a soft-penalty test.
  const relieved = relieveOvertime(finalAssignments, context, weights);
  recomputeOvertimeFlags(relieved, context.priorAssignments ?? []);
  const _t5r = Date.now();

  // Agency bookings construction made may no longer be needed: the sweeps
  // have changed who is free. Before levelling, so a regular nurse under
  // contract is offered the shift before levelling hands her someone else's.
  const withoutSpareAgency = replaceAgencyShifts(relieved, context, weights);
  recomputeOvertimeFlags(withoutSpareAgency, context.priorAssignments ?? []);
  const _t55 = Date.now();

  // Phase 6: Levelling and overtime relief in turn, last, so the result is
  // what the manager gets. Levelling moves shifts from the most over-scheduled
  // nurse of a role to the most under-scheduled one wherever every rule still
  // holds (coverage unchanged, no overtime added); relief removes overtime the
  // agency pass or levelling left that a move can relieve; levelling runs again
  // after any relief move. Ends on a levelled list with nothing to relieve.
  const levelled = levelAndRelieve(withoutSpareAgency, context, weights);
  const _t6 = Date.now();

  // Phase 7, the closing phase (closing-phase.ts): swap away missed
  // preferences, break runs of weekends in a row longer than the unit allows,
  // and remove quick night-to-day turnarounds, in that order, by exchanges
  // and rotations of shifts of the same length that keep every hard rule,
  // hours over 40 and contract weeks and leave no nurse worse on any of the
  // three. Last, because any step after it that moves shifts can undo it.
  // Last, the charge flag (charge-flag.ts, 1.25.1): a shift that requires a
  // charge nurse, has none flagged and holds a nurse who may be charge gets
  // her flagged; nobody moves. With callerRunsClosingPhase the caller ends the
  // build and applies it there.
  // Under the fairness policy only, after the closing phase: a regular nurse
  // still over the weekend limit gives a whole weekend to per-diem, a regular
  // nurse with room, or agency (handOffExtraWeekends, agency.ts, 1.27.0).
  // Then the final fill (fillOpenGaps, repair.ts, 1.27.0): a place, charge
  // duty or supervisor duty that repair left open and a later step freed
  // someone to take is filled by repair's own steps (a free person only; no
  // swap or release), after the last step that moves shifts and before the
  // charge flag. Under the fairness policy staff overtime an agency nurse can
  // take goes to her last, the charge place included (1.34.1).
  // With callerRunsClosingPhase the caller runs all of it. Its last
  // resort may take a place on a full shift for a charge nurse or supervisor
  // only from agency, per-diem, a nurse on overtime that week or a nurse who
  // stays at contract (1.27.1); `finalFill` counts that, for the figures.
  const finish = (closed: AssignmentDraft[]) => {
    const handOff = handOffExtraWeekends(closed, context, weights);
    const finalFill: FinalFillReport = { gaveUpPlace: 0, keptExtra: 0 };
    const filled = fillOpenGaps(
      handOff.assignments,
      context,
      weights.costPolicy,
      finalFill,
    );
    const assignments = ensureChargeFlags(
      weights.costPolicy === "fairness"
        ? replaceStaffOvertimeWithAgency(filled, context, true)
        : filled,
      context,
    );
    return { assignments, handedOff: handOff.handedOff, finalFill };
  };
  // The closing phase's last part (1.33.0): a nurse a whole weekend or more
  // below her fair number takes one in trade. The build is then finished with
  // and without the trades, and the one with them is kept only when it is no
  // worse (weekend-share-step.ts).
  const ended = opts?.callerRunsClosingPhase
    ? null
    : finishWithBothTrades(
        closingPhase(levelled, context, weights),
        context,
        opts?.tradeRecords?.fairnessHistory
          ? { ...context, ...opts.tradeRecords }
          : context,
        weights,
        finish,
      );
  const finalList = ended ? ended.result.assignments : levelled;
  const _t7 = Date.now();

  console.log(
    `[scheduler] ${context.shifts.length} shifts / ${context.staffList.filter((s) => s.isActive).length} active staff` +
      ` | greedy: ${_t1 - _t0}ms, repair: ${_t2 - _t1}ms, localSearch(${localSearchIterations}): ${_t3 - _t2}ms` +
      `, OTsweep: ${_t4 - _t3}ms, weekendSweep: ${_t5 - _t4}ms, relief: ${_t5r - _t5}ms, agency: ${_t55 - _t5r}ms, levelAndRelieve: ${_t6 - _t55}ms, closingPhase: ${_t7 - _t6}ms, total: ${_t7 - _t0}ms`,
  );

  // The list describes the schedule being returned, not the post-repair one.
  return {
    assignments: finalList,
    understaffed: describeUnderstaffed(finalList, context),
    ...(ended && handOffCount(ended.result.handedOff) > 0
      ? { weekendHandOffs: ended.result.handedOff }
      : {}),
    ...(ended &&
    ended.result.finalFill.gaveUpPlace + ended.result.finalFill.keptExtra > 0
      ? { finalFill: ended.result.finalFill }
      : {}),
    ...(ended ? { weekendTrade: ended.outcome } : {}),
  };
}

// Re-export types and profiles for convenience
export { BALANCED, FAIR, COST_OPTIMIZED } from "./weight-profiles";
export type {
  GenerationResult,
  AssignmentDraft,
  UnderstaffedShift,
  WeightProfile,
} from "./types";
