# Architecture

Session-boot system map. Pointers, not duplicated logic — code is the truth.
Sections: Scheduling engine · Units aware of each other · Generating all units ·
Labor cost · Rule engine · Staffing need and coverage · Units · Onboarding guide · Auth ·
Nurse portal · PRN availability · Notifications · Env flags · Deploy (Railway).

## Scheduling engine

> **Two options from five builds (1.23.0, 2026-12-12; ten to
> fifteen since 1.35.0, when earlier schedules have weekends).** A generation job
> makes the builds and offers two: **Fairness Optimized** (the fairest build
> on one order, written as the draft) and **Cost Optimized** (the cheapest,
> offered when at least $50 cheaper). Nothing a manager sees is named
> Balanced; the BALANCED weight profile keeps its name. See "Builds, pool and
> picks" below.
>
> **The baseline build takes the free weekend exchanges (2026-12-06).** In
> `runGenerationJob` (`scheduler/runner.ts`) the schedule from
> `generateSchedule(BALANCED)` goes through `takeFreeFairnessExchanges` before
> it is measured: the guarded Fairness sweep restricted to shifts of the same
> length and kind, kept all or nothing only when everybody's paid hours and
> overtime premium are unchanged by the cost rule, coverage and preceptors
> hold, overtime relief still finds nothing, and the result is kinder
> (`isKinder`, used only here). Both derived builds start from that schedule.
> The other four builds do not take these exchanges (KNOWN-TRAPS, "Two
> cards"). Callers of `generateSchedule(BALANCED)` outside the job (scripts,
> tests) get the schedule without this step.

Generation is a pipeline, not one algorithm; it works by role (1.13.0) and aims hours at each nurse's contract (1.14.0):

1. **Construction** — `greedyConstruct()` (`greedy.ts`). Per shift: charge
   nurse first, then the ICU/ER supervisor (both RN-only), then the remaining
   places one at a time, highest short place first (RN, LVN, CNA, any role),
   recomputing coverage after each pick. Candidates for a place pass the hard
   rules and `canFillPlace`; `preferForPlace` (`choice.ts`, 1.20.0) takes the
   cost group first (`costTier`: staff with no overtime, staff up to 48 hours,
   agency with no overtime, a weekend-exempt nurse on a weekend, the rest; a
   higher license on an extra shift after exact-role agency), then the exact
   role before a higher license (smallest step first). That is the `balanced`
   cost order. The weight profile's `costPolicy` (1.22.0, `types.ts`) changes it,
   and `choice.ts` is the one place that reads it: `"fairness"` swaps the two
   middle groups (agency with no overtime before a staff extra shift, and no
   cross-role exception); `"cost"`, when the context has `hourlyRates` and
   every candidate in the choice has a rate (`dollarRatesFor`), keeps
   the `balanced` shape among staff with no overtime (the lowest license rank,
   then within contract, then the cheapest shift) and puts dollars first only
   when every candidate is overtime or agency (`dollarChoice`,
   `cheapestByDollars`, through `shiftCostFor`), a weekend-exempt nurse on a
   weekend last; any choice with an unrated candidate uses the `balanced`
   order. Only the runner's two cost builds get rates. Repair's direct fill
   uses the same function; charge, supervisor and back-fills use
   `preferByCost`. Role preference is a tier, not
   a scoring weight; inside the tier `narrowForPlace` (`choice.ts`, 1.14.0)
   narrows step by step, only while someone is left: not weekend-exempt on a
   weekend, extra shifts spread among those left (`spreadExtraShifts`,
   1.22.0: when every candidate is staff past 40 hours with the shift, fewest
   weeks over 40 so far, then closest to her weekly contract), within
   contract, shift preference fits, not charge-qualified when
   a charge-qualified nurse is already on the shift; then the existing soft
   scoring picks. The charge place uses `narrowForCharge` (the cost order of
   the run's policy, within contract, preference, Level 5 before Level 4; it
   does not spread extra shifts, see KNOWN-TRAPS). The same order is used by
   repair's direct fill and release back-fill (a missing charge nurse or ICU/ER
   supervisor too: no overtime, then `narrowForCharge` or `narrowForPlace`),
   by the supervisor pass of construction, and by the overtime sweep's
   replacement pass. Any-role places carry no role preference. A place nobody can fill is skipped and the
   shift is reported short with the role named (`shortByRole`).
2. **Repair** — `repair.ts`, most critical shifts first: missing charge,
   missing supervisor, then short places by role. A short place is tried with
   Direct (add an eligible person) then Release (move a person from another
   shift and back-fill it; never opens a new hole; RN and LVN places only, a
   CNA or any-role place gets Direct only). A charge nurse is never
   released. The older `trySwap` step is unchanged. Last, a shift still
   without a charge nurse or ICU/ER supervisor may take a qualified nurse
   past her own days-in-a-row limit, never past the hospital's 5
   (`tryPastOwnLimit`; `passesHardRules` with `personalConsecutiveGivesWay`
   is used nowhere else).
3. **Improvement** — `localSearch()` (`local-search.ts`) runs randomized swap
   improvement. A swap between different roles is refused when it worsens
   either shift's shortfall (`worsensShortfall` in `isSwapValid`); the overtime
   sweep's replacement pass calls `worsensShortfall` directly, for the one
   shift it changes, when the replacement has a different role, and it
   considers active staff only. Same-role swaps skip the role check on
   purpose.
4. **Overtime relief**: `relieveOvertime()` (`overtime-relief.ts`, 1.22.0),
   after the weekend sweep and before the agency pass, in `generateSchedule`
   and on both derived builds. For each overtime assignment it tries the
   nurse's own shifts that week (the flagged one first): a free same-role
   nurse who stays at 40 hours or under takes one (one step), or nurse Y takes
   it once one of Y's shifts that week has gone to such a nurse Z (two steps).
   Every move is tested with `passesHardRules` and `keepsSupervision` and
   taken without a soft-penalty test; the taker is chosen by the run's order
   of choice. Agency nurses and weekend-exempt nurses on a weekend are never
   takers. Once no overtime assignment has a move, each agency booking gets
   the same one-step and two-step search, with the same takers, except that
   under the fairness policy a regular staff nurse is not a taker (Y and Z
   alike; Y not when she trades one day of that weekend for the other) when
   `handBackBreaksWeekendLimit()` (`weekend-limit.ts`, 1.23.1) says the
   weekend shift puts her past the unit's `maxConsecutiveWeekends`. It ends
   because every overtime move lowers the total hours over 40 and every
   agency move removes an agency row without raising them.
   `relievableOvertime()` reports which overtime assignments still have a move.
5. **Agency pass**: `replaceAgencyShifts()` (`agency.ts`, 1.19.1), after
   overtime relief and before levelling, in `generateSchedule` and on both
   derived builds in `runner.ts`: each agency shift goes to the nurse the order of
   choice prefers (`preferByCost`, then `narrowForCharge` for the charge place
   or `narrowForPlace`, then `softPenalty`) among same-role nurses who take it
   at 48 hours a week or under, pass the hard rules and keep supervision
   (`keepsSupervision`, exported from levelling), and the agency nurse herself. Swaps and the overtime sweep's
   replacement pass may still move agency shifts; this pass looks at them
   again afterwards. Under Cost with every candidate rated the 48-hour filter
   is dropped and dollars decide. Under Fairness a regular staff nurse is not
   a candidate when `handBackBreaksWeekendLimit()` refuses her (1.23.1),
   unless the booking is overtime for the agency nurse by her hours in the
   state (the flags are not refreshed inside the pass). Its mirror, `replaceStaffOvertimeWithAgency()`
   (same file, 1.22.0), runs only on the fairness derived build, between relief and the agency pass: a staff nurse's overtime
   shift that is not a charge place goes to the first agency nurse who can
   take it at 40 hours or under, with no penalty gate.
   Weekend fairness (1.21.0) is one measure, `weekend-share.ts`: each
   regular, non-exempt nurse's weekend shifts over all her shifts
   (`weekendTallies`) and the coefficient of variation of those shares
   (`weekendShareFairness`). The stored fairness score, the older scorer and the
   weekend sweep (excess/deficit by share; a swap only when the score, via
   `shareSpread`, falls) all
   read it. Weekends against the unit's limit (1.26.0) are one module,
   `weekends-worked.ts`: a weekend is a Saturday and its Sunday, worked when
   either day is; the limit is `scaledWeekendLimit` (the unit's number per
   period, scaled to the schedule's length), stored by
   `buildSchedulerContext` in `unitConfig.weekendShiftsRequired` and read by
   the rule `weekend-count` ("Weekends Over the Limit"), greedy's pair and
   room tiers (`preferThePair`, `hasWeekendRoom` in `choice.ts`), the
   weekend sweep's guards, the closing phase, the free-exchange gate and the
   fairness figures (`weekendLimit`).
6. **Levelling and relief in turn**: `levelAndRelieve()`
   (`level-and-relieve.ts`, 1.22.0), last in `generateSchedule` and on both
   derived builds: `levelHours()`, then `relieveOvertime()`; if relief
   moved anything (compared as (shiftId, staffId) pairs), again; it returns
   the last levelling pass's list, on which relief found nothing (cap 20
   rounds, with a warning). Relief alone after levelling is not enough: its
   taker can be a per-diem nurse or one past her target, which reopens the
   gaps levelling closed. `levelHours()` (`levelling.ts`, 1.14.0) moves shifts from the nurse furthest above her share of
   the role's work to the same-role regular home nurse furthest below hers;
   `canMoveShift` is the one test for a move. Targets, "within contract" and
   shares come from `contract.ts` (`buildTargets`, `withinContract`,
   `isHomeStaff`: active, and home unit equals the unit's, or no home unit and
   the unit is in her cross-trained list, through `isQualifiedForUnit`), and
   hours are read from `SchedulerState`, never summed from a list. Overtime
   flags are recomputed after it.
7. **The closing phase** (1.25.0; replaces the run step of 1.24.0):
   `closingPhase()` (`closing-phase.ts`), the last step that moves shifts, in
   `generateSchedule` and on both derived builds; on the baseline the runner
   calls it after the free exchanges instead (`callerRunsClosingPhase`). Four
   goals in order (1.26.0): missed preferences (most on one nurse, then the
   total, `preferenceChecks` less a regular nurse's Saturday/Sunday day off),
   weekends: runs over the unit's
   `maxConsecutiveWeekends` (longest over, staff over, weekends over;
   `weekend-run-facts.ts`, shared with the fairness figures and the cards),
   then weekends over the limit and single-day weekends (`weekends-worked.ts`),
   quick night-to-day turnarounds (`quick-turnarounds.ts`: a day or evening
   shift less than 48 hours after the end of the nurse's night; most on one
   nurse, then the total), and last a regular nurse's Saturday/Sunday days off,
   which give way to the weekend goal (founder, 2026-12-19). Exchanges first, rotations only when no exchange
   helps, both-day exchanges for runs, all of equal-length shifts (the nurse
   may take a shift on any day she does not already work). One set of guards
   for every goal: hard rules with every leg applied, charge, supervision,
   role mix, hours over 40, contract week, exempt staff, a weekend-shift
   ceiling, and no nurse worse on any of the three measures. The goals run in
   rounds until none moves; when a nurse is left over the weekend maximum the
   phase is pursued again with runs first and the better result in the goals'
   order is kept. `breakWeekendRuns()` (`weekend-runs.ts`) is the phase with
   the run goal alone. Any step added after it that moves shifts undoes it
   (KNOWN-TRAPS). Its last part (1.33.0) is **the weekend trade**:
   `finishWithWeekendTrade()` (`weekend-share-step.ts`) calls `tradeWeekends()`
   (`closing-phase.ts`), which gives a nurse a whole weekend or more below her
   fair number (`weekend-fair-number.ts`) one weekend of a colleague of her
   role for two weekday shifts, finishes the build with and without the trades
   through everything below, and keeps the traded one only when it is no worse
   on steps 1 to 10 of the fairness order, cover, overtime and agency. Whether a
   trade takes a week below contract hours is one function, `cutsBelowContract()`
   (`contract.ts`), for every trade and the finished builds (1.37.5). The
   derived builds start from the baseline without its trades. After it, on the Fairness builds only (1.27.0),
   **extra weekends are handed off**: `handOffExtraWeekends()`
   (`agency.ts`), after the closing phase in
   `generateSchedule` and on the Fairness derived build; it returns its
   input under any other cost policy and when nobody is over the weekend
   limit. A regular nurse still over gives a whole weekend to per-diem, a
   regular nurse with room, or agency, by a trade of the taker's weekday
   shifts of that week (nobody's hours change) or, when she stays at her
   period target, outright. It moves only weekends of nurses over the limit
   and its takers gain no unmet preference, quick turnaround, overtime or
   weekend over the limit (a regular taker no single day either), and the
   nurse who gives loses a whole weekend, so it undoes nothing the closing
   phase measured. The counts travel on `GenerationResult.weekendHandOffs` into
   `figures.weekendLimit.handedOff` (`measureCandidate`). `measureCandidate`
   also counts, on the Fairness builds, the agency weekend shifts the
   hand-back limit kept from every free regular nurse
   (`weekendsKeptWithAgency`, `agency.ts`) into
   `figures.weekendLimit.keptWithAgency`.
   Last, in every build path (1.27.0), **the final fill**: `fillOpenGaps()`
   (`repair.ts`), after the last step that moves shifts (the hand-off, the
   closing phase, or on the baseline the free exchanges' last round) and
   before `ensureChargeFlags()` and the measuring. Repair runs once, early;
   every step after it moves shifts and can free a person who could take a
   place repair left open, and none of them fills one (stress K seed 2, ICU
   night of 2027-01-21). The final fill is repair's own passes and last
   resort (`fillPasses`, `pastOwnLimitFill`: the same candidate filter and
   cost order) with `moves` off: only a free person is added and a nurse on
   the shift flagged; no swap and no release, so nothing a later step settled
   moves again. Its last resort can still take one nurse off a full shift
   when a charge nurse or supervisor joins it (1.27.1; 1.27.0 said nobody
   was taken off): only an agency or per-diem nurse, a nurse on overtime that
   week, or a regular nurse of this unit (`isHomeStaff`) still at or above
   her period target without the shift (`mayGiveUpPlace`); when none may, the shift keeps one extra nurse.
   The counts go out through an optional `FinalFillReport` (the return type
   is unchanged), on to `GenerationResult.finalFill` for the own runs, and
   into `figures.finalFill` (`measureCandidate`) for every build; the
   card line is `finalFillLine`. It returns its input itself when nothing
   open can be taken, otherwise copies with the overtime flags recomputed.
8. **Description**: `understaffed.ts`. `describeUnderstaffed()` is the one
   place the "unfilled" list is made: it runs on the final assignments in
   `generateSchedule` (after levelling and relief in turn), is what
   repair returns, and is recomputed in `runner.ts` for each build.
   `placeShortReasons()` gives the role-prefixed reasons for one short place
   (greedy uses it too, so the three texts exist once). `buildStateFrom()`
   (state plus prior-period seed) lives there as well.

The place logic (`nextShortPlace`, `canFillPlace`, `overRank`,
`worsensShortfall`) is pure and lives in `src/lib/staffing/places.ts`. The
construction, repair and improvement steps read need and coverage only through
`shiftNeed` and `computeCoverage`. Three weight profiles shape
scoring — `BALANCED`, `FAIR`, `COST_OPTIMIZED` — defined in
`weight-profiles.ts` as independent literal weight tables (overtime,
preference, weekendCount, consecutiveWeekends, holidayFairness, skillMix,
float, chargeClustering, agency) plus the `costPolicy` each one runs under
(`"balanced"`, `"fairness"`, `"cost"`).

### Builds, pool and picks (1.23.0)

`runner.ts` makes five builds, in this order and with the seeds of 1.22.0
(the baseline's seed first, the others drawn after it, so the baseline for a
seed is unchanged): (1) **baseline**, `generateSchedule` under BALANCED
(without its last step), then the free exchanges above (which refuse a
batch that makes runs worse) and `closingPhase()`, in rounds, another
while the phase moved something (at most 5, `freeExchangesAndRuns`); (2) **fairness own run**, `generateSchedule` under
FAIR with its own seed; (3) **fairness derived**, a copy of the baseline, then
`weekendRedistributionSweep()` (under `{ ...FAIR, protectPreferences: true }`,
so it takes no exchange that adds a missed preference), `relieveOvertime()`,
`replaceStaffOvertimeWithAgency()`, `replaceAgencyShifts()`,
`levelAndRelieve()`, `closingPhase()`, `handOffExtraWeekends()` (1.27.0), all
under FAIR weights, then the final fill; (4) **cost own run**,
`generateSchedule` under COST_OPTIMIZED (constructed with BALANCED soft
weights) with `opts.hourlyRates`; (5) **cost derived**, a copy of the baseline,
then `overtimeReductionSweep()`, `weekendRedistributionSweep()`,
`relieveOvertime()`, `replaceAgencyShifts()`, `levelAndRelieve()`,
`closingPhase()`, all under COST_OPTIMIZED weights on a context with
`hourlyRates`, then the final fill. Every build, the baseline after its
rounds included, ends with `fillOpenGaps()` and then `ensureChargeFlags()`
(1.27.0). The derived builds stay
because independent FAIR runs have lost to them before (a prior version's
local-search pass under FAIR weights interacted badly with
`staffConsecWeekendDelta` and was removed in v1.7.10).

Each build is measured once by `measureCandidate` (`runner.ts`) with the rates
of every nurse: coverage (`countCoverFlags` in `understaffed.ts`), overtime,
staff overtime, agency, unrounded scores (`rawScoreFromDrafts`; `costScore`),
`preferenceMisses`, a `pairsKey`, dollars (`draftsDollars`, null when any hour
is uncosted) and the eight **fairness figures** (`fairnessFigures`, with the
unit's maximum and the outside rows for the run figures,
`src/lib/scenarios/fairness-order.ts`). Then, in `src/lib/scenarios/variants.ts`:

- `eligiblePool(builds)` (1.25.1, coverage before fairness): the builds, in
  build order, whose total coverage gaps (`coverageGaps`: places short plus
  shifts without a charge nurse plus ICU/ER shifts without an RN supervisor,
  compared by `compareCoverage`) equal the smallest total of the five, not
  duplicates by `pairsKey`. Builds equal on the total are all in, whatever
  the mix; the fairness order decides among them. The baseline is in
  it only when it is among the best-covered. (`coversAsWellAs` is now only the
  guard of the baseline's free exchanges.)
- `pickFairest(pool)`: first by `compareFairness` (fairness-order.ts, the one
  place the order lives: staff overtime, the most on one nurse, the most unmet
  preferences on one nurse, unmet preferences in total, the longest run of
  weekends in a row over the unit's maximum, how many nurses are over it (both
  1.24.0), the most weekend shifts on one regular non-exempt nurse, their
  weekend shifts in total; first
  difference decides); ties to fewer whole cents when `poolHasDollars`, then
  the baseline, then pool order. Any build can win.
- `pickCheapest(pool, fairest)`: with dollars for every member, fewest cents
  (ties to the fairer, then pool order), offered when it is not the Fairness
  pick and saves at least `COST_MIN_SAVING_DOLLARS` ($50) in whole cents;
  without, the lowest cost score among members strictly behind on the order
  that pass `isCheaperByScore`. Before the price, it drops every member that
  `costRefusal` refuses against the Fairness pick (1.25.1): worse on any one
  of places short in total, shifts without a charge nurse, ICU/ER shifts
  without a supervisor, or more gaps in total (`cost_less_coverage`; pool
  members share the total but may differ in the kind of gap), or a nurse below contract given fewer hours than in
  the Fairness pick (`cutBelowContract`, `cost_below_contract`).
- `decideCost(pool, fairest)` (1.28.0, the one Cost decision the runner
  calls): `pickCheapest` first; when it is null, the same price rule over the
  members that cover no less (every refusal but `cost_less_coverage`), and
  such a pick is offered **with contract cuts** (`contractCuts`: each cut
  nurse's target, Fairness hours and Cost hours, from the measure's
  `contractHours`), stored in the Cost row's `fairness_figures.contractCuts`;
  the card names them and `PUT /api/scenarios/[id]` refuses to apply it
  without a reason (`applyReasonRefusal`). When neither gives a build, Cost
  is not offered; `costNotOfferedReason` gives `cost_less_coverage` when the
  cheapest on price covers less, else `notOfferedReason` (`cost_no_premium`,
  `cost_forced_overtime`, `cost_none_cheaper`) reads the Fairness pick.

The runner writes the Fairness pick to the live `assignment` table and stores
two `scenario` rows, "Fairness Optimized" (selected) and "Cost Optimized"
(offered true or false; when false it holds the Fairness pick), each with its
rounded scores, snapshot, coverage sentence (`coverageSentence`, next to the
matcher that strips it) and its figures in `scenario.fairness_figures` (JSON).
Two audit entries: the Fairness one lists every build (`candidates`, with
`inPool`, figures and dollars) and `storedCandidate`; the Cost one has
`offered`, `notOfferedReason`, `dollars`, `fairnessDollars` (its sentence
gives the reason's `notOfferedSentence`, never the code).

**The write is one transaction (final review, 2026-12-13).** The schedule's
old assignments, option rows and holiday-ledger rows stay in place during the
builds (no build reads them: the context drops this schedule's own
assignments, the outside rows skip it, the weekend history ends seven days
before the period, nothing in the builds reads `scenario` or
`staff_holiday_assignment`). After the picks, one `db.transaction` deletes the
old assignments and option rows, inserts the Fairness pick
(`writeAssignments`, which rebuilds the holiday ledger), checks the new
assignments' foreign keys (`assertWrittenAssignmentsResolve`), sets the
schedule's status and inserts the two rows and the two audit entries. A throw
anywhere rolls it all back, so a failed run leaves the previous draft and
options as they were. `foreign_keys` is OFF around the whole transaction (old
callout and swap rows reference the old assignments; a pragma cannot change
inside a transaction) and restored in a `finally`.

`GET /api/scenarios` reads rows through `withReference` (the reference is the
schedule's Fairness row; a schedule with a row named Balanced or without
stored figures is legacy, `isLegacySchedule`, and shows `LEGACY_SENTENCE`
instead of cards) and adds `facts` (`variantFacts`, recomputed from today's
records), `figureNames`, and for an offered Cost row `changes`,
`changedAssignments`, `fairnessAssignments`, `costDifferenceFromFairness` and
`comparison` (`compareWithFairness`: `decidingStep` and `figures` from the
**stored** figures). The page's card lines are in `variant-wording.ts`
(`overtimeLine`, `preferencesLine`, `weekendLine`, `agencyLine`, `lessFairLine`, `costCheckLine`, `visibleCards`, `statusBadge`). The unmet
preference count and the preference score share one count
(`preferenceChecks`, `src/lib/scenarios/preference-misses.ts`), which reads
the weekday in UTC (`weekdayName`, `utcDayOfWeek`), as `softPenalty` and the
preference-match rule do. Whatever "reverted guard" question comes up about
FAIR/COST regressions, start by reading the comments at `runner.ts` around the
five builds, not the weight tables themselves.

History (1.18.1, superseded by the two-card design, 1.23.0): before the two
cards, `chooseCandidate` kept a Cost candidate that beat Balanced by 0.005 or
had fewer exact `costUnits` (agency × 4 + overtime + float × 0.2, unrounded)
and changed a pair (`isOffered`); none of those functions exists now.

`overtimeReductionSweep` ends because every swap it takes lowers the two
nurses' combined hours over 40 (and `isSwapValid` refuses a nurse's own two
assignments) and every replacement removes an overtime assignment; its pass
count is in the same `[scheduler]` log line. `isSwapValid` and the weekend
sweep share one 40-hour check, `wouldAddOvertime` (`local-search.ts`).
`buildContext` resolves each nurse's home and cross-trained units against the
stored unit names (`matchUnitName`) so nothing downstream compares raw text.

`weekendRedistributionSweep` skips an exchange that adds a missed preference
when its weights carry `protectPreferences` (`wouldAddPreferenceMiss`, counted
by `preferenceChecks`, checked in both phases beside `wouldAddOvertime`). The
runner sets it for the fairness derived build's sweep only; no profile
carries it. The guard only skips exchanges, so the sweep still ends.

`weekendRedistributionSweep` ends because each accepted swap lowers a count
(phase 1: the weekend-share spread, `shareSpread`; phase 2: the
consecutive-weekend penalty), about 30 to 50 passes on the sample; the
iteration count is in the `[scheduler]` log line. `scoreFromDrafts` measures
fairness as weekend share (`weekendShareFairness`, see above) and preference
through `preferenceChecks`.

Both options are scored and written: Fairness Optimized to the live
`assignment` table and as a `scenario` row, Cost Optimized as a `scenario`
row. Each generation run is tracked in a `generation_job` row (progress,
status).

`runGenerationJob(jobId, scheduleId, opts?: { seed })` takes a seed
for tests. Production does not pass one: the seed then comes from the unit's
name and the schedule's dates (`baseSeedFor`, `base-seed.ts`, 1.40.0), so the
same data gives the same schedule and cards, also after a re-import (what
counts as the same data: `RULES_SPECIFICATION.md` §12.1). No tie may be settled by a record id (`byStaffName`,
`staff-order.ts`; `inFileOrder`, `rule-engine.ts`). The group runner clears
the drafts of all its members before the first one runs (`clearDrafts`,
`src/lib/schedules/clear-drafts.ts`, 1.40.1); `failureWords` then says so in the
text of a member that fails, read from the audit entry of the clearing.

Key files: `src/lib/engine/scheduler/greedy.ts`,
`src/lib/engine/scheduler/repair.ts`,
`src/lib/engine/scheduler/local-search.ts`,
`src/lib/engine/scheduler/choice.ts`, `src/lib/engine/scheduler/contract.ts`,
`src/lib/engine/scheduler/levelling.ts`, `src/lib/scenarios/variants.ts`,
`src/lib/scenarios/fairness-order.ts`, `src/lib/scenarios/variant-facts.ts`,
`src/lib/engine/scheduler/overtime-relief.ts`,
`src/lib/engine/scheduler/level-and-relieve.ts`,
`src/lib/engine/scheduler/agency.ts`,
`src/lib/engine/scheduler/weekend-limit.ts` (the one weekend-limit test for
handing an agency shift to staff, fairness only),
`src/lib/engine/scheduler/closing-phase.ts` (the last step: the closing
phase), `src/lib/engine/scheduler/quick-turnarounds.ts` (the one
quick-turnaround definition), `src/lib/engine/scheduler/weekend-runs.ts` (the
closing phase with the run goal alone), `src/lib/engine/scheduler/weekend-run-facts.ts` (the one run
measure),
`src/lib/scenarios/variant-wording.ts`,
`src/lib/scenarios/preference-misses.ts`,
`src/lib/engine/scheduler/understaffed.ts`, `src/lib/staffing/places.ts`,
`src/lib/engine/scheduler/weight-profiles.ts`,
`src/lib/engine/scheduler/runner.ts`.

## Units aware of each other (1.16.0)

Three small pieces carry this; each is the only place its job is done.

- **`isQualifiedForUnit` / `canWorkInUnit`** (`src/lib/staffing/unit-qualification.ts`,
  pure, no database). The one definition of who may work a unit: home unit
  equals the unit, or the unit is in her cross-trained list; no home unit means
  the list only; `canWorkInUnit` adds the agency exemption. Called by the
  `unit-qualification` rule (`src/lib/engine/rules/unit-qualification.ts`), by
  `passesHardRules` and `getRejectionReasons` (`eligibility.ts`, first check, the
  reason is `notTrainedReason`; the generator and the assignment dialog both call
  them), by manual assignment (`/api/schedules/[id]/assignments`), by
  `place-check.ts` (through `hardRuleBlocks`: callout and open-shift coverage)
  and by the swap check (`src/lib/swap/swap-check.ts`, which asks
  `place-check.ts`). The names it gets must already be resolved against
  the stored unit names (`resolveQualificationUnits` does that for callers that
  read rows directly; `buildContext` does it for the rule context).
  `isUnschedulable` (same file) drives the staff form, the staff API, the staff
  list "No unit" badge and the dashboard count.
- **`loadOutsideAssignments`** (`src/lib/staffing/outside-assignments.ts`).
  The one query for a schedule's outside assignments (spec §5.2): working rows
  of other units' draft or published schedules inside the dates, and of any
  schedule in the 7 days before and after. Each row carries its unit, shift name
  and a window (`before`, `inside`, `after`). Callers: `buildContext`
  (`rule-engine.ts`, appended to `priorAssignments`) and the assignment dialog
  (`/api/shifts/[id]/eligible-staff`); the same file holds the one mapper from
  outside rows to generator drafts (`outsideAssignmentDrafts`). The pure helpers
  that name the other unit's shift (`conflictBetween`, `conflictKinds`,
  `outsideConflictReasons`) are in `src/lib/staffing/outside-conflicts.ts`, which
  `getRejectionReasons` (`eligibility.ts`) calls, so the assignment dialog and the
  unfilled-place lines say `working <Unit> <Shift name>` from one place.
- **Real work** (spec §5.2, 1.34.1). `realWorkSeenFrom` in
  `src/lib/history/record-schedules.ts` is the one answer to "does this shift in another
  schedule count?", read through `loadRealWork(workingOn)`. Every query for a nurse's
  shifts across schedules filters with it: `outside-assignments.ts`, `place-data.ts`,
  `staff-history.ts`, the weekend history in `rule-engine.ts`, `overtimeHoursInWeek` and
  the staff schedule route.
- **Earlier schedules: the fairness record** (spec §5.3, 1.34.0).
  `src/lib/history/`: `record-schedules.ts` (which schedule is the record of a
  unit's date), `fairness-history.ts` (pure: per nurse the weekends worked and
  available in the 26 weeks before the start, and which schedules were read) and
  `load-fairness-history.ts` (the queries). `buildContext` loads it once and
  carries it as `fairnessHistory` beside `priorAssignments`; the runner hands
  its own to the other builds. Weekends in a row reach it by two entry points
  only: `runOutsideRows` (`weekend-run-facts.ts`: closing phase, weekend trade,
  rule, figures, export) and `SchedulerState.useHistory` (`buildStateFrom`,
  greedy and local-search seeding: `worksWeekend`, `weekendRunWith`). The fair
  number of weekends reaches it in one place, `weekendSharers`
  (`weekend-fair-number.ts`, 1.35.0): `weekendTargets` for the placement score,
  `weekendShares` for the trade, its guard, the cards and the schedule page,
  `weekendCounts` for the export and Analytics. A build without the six-month share
  has `shareOff` on the record and `recentWeekends` on the context, and ends with
  `finishWithBothTrades` (`weekend-share-step.ts`, 1.35.1). The placement term is
  the `share` part of `penaltyParts` (`scoring.ts`, 1.35.2), read only between choices
  equal on overtime and preferences. `holidays` on the same record (`holiday-history.ts`,
  1.36.0) holds twelve months of holidays; `holiday-share.ts` is their one count, for
  the last step of every build
  (`finishWithHolidayExchange`, `holiday-exchange-step.ts`), the `holiday-fairness` flag,
  the cards, the export and Analytics. The `staff_holiday_assignment` ledger is written
  and no longer read for fairness. The record is not
  in `priorAssignments`, so rest, hours and cost cannot see it. The coverage
  check and the assignment dialog build states for hard rules only and have none.
- **Where outside rows enter the generator.** `src/lib/engine/scheduler/index.ts`
  maps `ruleContext.priorAssignments` to `AssignmentDraft` rows with
  `outsideAssignmentDrafts`: `outside: true`, an `outsideWindow` and a synthetic shift id (`prior:` for the
  7 days before, `outside:` for the rest), and the greedy, repair and local-search
  phases seed `SchedulerState` with them, so overlap, rest, consecutive-days,
  weekly-hours and 60-hour checks see them. They never reach a generation
  result and are never moved or swapped. Hours against contract: `buildTargets` (`contract.ts`)
  subtracts `outsidePeriodHours` from a nurse's target; levelling ignores outside
  rows when it moves hours.
- **`recomputeOvertimeFlags(assignments, outside)`** (`local-search.ts`). The one
  place `isOvertime` is set on generated drafts. It seeds each nurse's
  Monday-to-Sunday week with the outside rows (`context.priorAssignments`) and
  uses the same `getWeekStart` and "more than 40 h" test as the `overtime-v2`
  rule, so the stored flag and the checker agree; every caller passes
  `context.priorAssignments`. The scenario apply route
  (`/api/scenarios/[id]`) calls it with the CURRENT outside rows and returns
  `complianceIssues` from `evaluateSchedule`.
- **One check for coverage after posting** (spec §7.3).
  `placeCheckFor(shiftId, originalStaffId)` (`src/lib/coverage/place-check.ts`) loads once
  (`place-data.ts`: the rows around the shift that are real work, `loadRealWork`) and answers for any
  nurse; the rules are the generator's (`hardRuleBlocks`, `eligibility.ts`, which
  `passesHardRules` also uses). `findCandidatesForShift` and
  `getEscalationOptions` only rank and word its answers. The saves
  (`PUT /api/callouts/[id]`, `PUT /api/open-shifts/[id]`) call `decidePlace`
  inside their transaction: 422 with reasons, 409 when the place is already filled.
- **One published schedule per unit and date.** Publishing in
  `PUT /api/schedules/[id]` answers HTTP 409 when another published schedule of
  the same unit overlaps the dates.
- **Publish gate.** The same route then evaluates the schedule and applies
  `publishGate` (`src/lib/schedules/publish-gate.ts`, also used by the schedule
  page; wording in `publish-wording.ts`): HTTP 422 when a rule that protects a
  person is broken, HTTP 400 when only staffing gaps remain and no reason is
  sent, otherwise it publishes and records the reason and gaps in the audit entry.

The Unit Qualification rule row is written at import (`UNIT_QUALIFICATION_RULE`,
`src/app/api/import/route.ts`) and inserted at start-up by `ensureUnitQualificationRule` (`src/lib/units/setup.ts`)
when missing; the start-up log line ends with "R rule rows added, J unfinished
generation jobs closed" (J: the generation jobs the last run left pending or
running, which start-up marks failed).
`PUT /api/rules/[id]` refuses to switch off Unit Qualification or No Overlapping
Shifts or to rewrite their `evaluator` key, and `DELETE` of either is refused
(`ALWAYS_ACTIVE_RULES`, `always-active.ts`).

## Generating all units (1.17.0)

Pointers, not logic. Units are generated in sequence, not jointly; each run is the
ordinary per-schedule job and reads the earlier ones as outside assignments.

- **The group and the order** — `src/lib/engine/scheduler/group.ts`.
  `groupForSchedule(scheduleId)`: the DRAFT schedules with exactly the same start
  and end date (empty when the schedule is not a draft); published and archived
  schedules are never members. `computeTightness` / `loadUnitTightness`: weekly
  hours the unit's grid needs at normal census divided by the weekly contract hours
  (`weeklyContractHours`, so per-diem and agency count 0) of the active staff
  qualified for the unit (`isQualifiedForUnit`); `orderTightestFirst` sorts
  descending, ties by unit name then schedule id. `runGenerationGroup` runs
  `runGenerationJob` for each member in that order; a member that fails does not
  stop the rest.
- **The lock** — `withGenerationLock` (same file): one generation at a time per
  process; every `runGenerationJob` runs inside it. The state is on `globalThis`
  under `Symbol.for("cah-scheduler.generation-lock")`, so it is one per process
  even when the bundler gives routes their own copy of the module. A job that has
  to wait reports the phase `WAITING_PHASE` ("Waiting for another generation to
  finish"). The runner pauses before every build and between the long steps of one
  (`yieldToEventLoop`, a real wait: polls and pages are answered during a run) and, when a waiting job's turn comes, re-checks its schedule and job: a
  schedule that was published, archived or deleted, or a job that was replaced,
  makes it fail with the reason instead of running.
- **Pause while generating** — `src/lib/schedules/generation-status.ts`.
  `generationBlock(scheduleId)` answers HTTP 409 with
  `GENERATION_IN_PROGRESS_MESSAGE` while a job for the schedule is pending or
  running; called by the assignments route, the callout and open-shift fill routes,
  `PUT /api/scenarios/[id]` (apply), `PUT /api/schedules/[id]` (publish,
  unpublish, archive), logging a callout (`POST /api/callouts`), leave approval
  (`generationBlockForLeave`) and swap approval (`generationBlockForSwap`).
  Renaming is not paused. `markJobQueued` / `unmarkJobQueued` keep a queued job
  from being taken for a stuck one; `isStuckJob` reclaims a job pending or
  running for over `STALE_JOB_MS` (10 minutes) that this process is not working
  on, reading the stored time through `jobTime` (UTC). The status routes report a
  stuck job as failed (`reportedJob`), and start-up closes every job left pending
  or running (`closeUnfinishedJobs`, called by `runStartupUnitChecks`): the queue
  and the lock are per process, so none can be alive at boot.
- **Routes** — `POST /api/scenarios/generate` with `allUnits: true` and a
  `scheduleId` starts the group: one member per unit (`groupDetailForSchedule`:
  the schedule it was started from for its own unit, the newest draft of those
  dates for every other unit; a unit's other drafts come back as `leftAlone` and
  are not generated). A member with no staff or no shifts gets no job and comes
  back with `skipped` and the reason, the others run (HTTP 422 only when no member
  can be generated); a member with a job pending or running is `alreadyRunning`.
  A schedule that is not a draft is refused up front (HTTP 409 "Only a draft
  schedule can be generated.", also for a single schedule).
  `GET /api/scenarios/generate/group?scheduleId=` returns the members with name,
  tightness, assignment count, `skipped`, each one's latest job (a stuck job as
  failed), the note about options made before the later units (on a unit whose
  latest job completed, except the one that completed last) and `leftAlone`.
  Screens: `src/app/scenarios/page.tsx` and `src/app/schedule/[id]/page.tsx`; the
  button looks the group up afresh and asks first (`GenerateAllDialog`) when a unit already has assignments or waiting requests (`closesRequestsLines` is the one text for these, Generate and Apply), and starts nothing when the lookup fails (`decideGenerateAll`, `src/lib/scenarios/generate-all-confirm.ts`). `closeUnfinishedJobs` leaves a job this process has marked as queued alone.
- **Creating all units' schedules** — `POST /api/schedules` with `allUnits: true`
  (`createScheduleForUnit`, `src/lib/schedules/create-for-unit.ts`): one
  transaction, a unit without an active shift stops everything (400), a unit with a
  non-archived schedule of exactly the same dates is skipped and returned in
  `skipped` (409 when all are).
- **The schedule a unit shows** — `shownSchedule`
  (`src/lib/schedules/current.ts`, pure): published covering today, else the draft
  covering today, else the next to start, else the last ended, always with which
  of the four it is (`state`) and the words for it (`shownScheduleNote`); archived
  and the PRN template are never candidates; "today" is `hospitalToday()`. The
  dashboard, the To do list and the leader summary call it and the analytics
  default reads it through `loadShownSchedule` (`current-db.ts`); the onboarding
  guide's counts just leave the PRN template out. The notices "ends soon" and
  "has ended" are `scheduleAlerts` (`ended-notice.ts`). The dashboard shows a unit
  switcher (a unit's view or "All units" with one card per unit and hospital
  totals), kept in the browser.
- **Which shifts count** — `realShifts` (`current.ts`), used by the dashboard,
  the badges, To do, the leader summary, the analytics callout trend and the
  Callouts, Open Shifts and Swaps counts. It asks `recordScheduleFor`, the rule of
  the fairness history, for the shift's unit and date: a schedule another one
  replaced there, published or draft, does not count. `counts` keeps a published,
  since archived schedule's shifts that are over (leader summary, trend); `waits` is
  what still needs the manager and holds nothing archived. Two callers put it to work:
  `swapShiftRule` (`swap/swap-shift.ts`, may this shift change hands: holder, status, real
  schedule, not started) and `actionablePlaces` (`coverage/actionable-place.ts`, can this place
  be covered; by a nurse's raised hand only before the start, `forNurses`), each for the lists and again in the transaction that saves. `swapStopRule`
  asks the first of both shifts of a waiting request; the Swaps list, both nurses' pages, To do
  and the counts read it. The second lets the record of an archived posted schedule be corrected
  (`canRecord`: over, so nothing waits, but who covered it can be saved). The schedules come from
  one loader, `loadHistorySchedules`. `src/lib/staffing/schedule-work.ts` gives the shifts, rows,
  agency and overtime counts and cost of what is left (the option cards count agency
  and overtime in `variantFacts`; a test holds the two equal); callouts are counted in
  `src/lib/callout/callout-counts.ts`. `src/__tests__/queue/readers-agree.test.ts`
  compares every reader.
- **One way of counting** — `src/lib/staffing/shift-counts.ts`: `shiftCounts`
  gives every shift of a schedule its need, coverage, open places, `noCharge`,
  `noSupervisor` and the same in words; `totalsOf`/`addTotals` add them up;
  `splitByNow` parts shifts that are over from those to come. Need and coverage are
  `needForShiftRow`/`computeCoverage`; charge and supervision are the rule
  evaluators themselves. Dashboard, analytics, To do, leader summary and the schedule
  page (`totals` of `GET /api/schedules/[id]`) count nowhere else. What waits for the manager is read once, in
  `loadManagerQueue` (`src/lib/queue/manager-queue.ts`), by the dashboard, the
  menu's badges and the To do page. `src/__tests__/queue/one-count.test.ts` holds
  the pages to equal numbers.
- **The To do page** — `/queue`, read by `GET /api/queue`. `loadManagerQueue` only
  reads. It does not call `GET /api/open-shifts`, which can reopen a request
  while it lists them; so "none of your staff could take it" is the answer stored
  at the last check. Lines link to the page where they are decided; those pages
  do not open one item from the address yet.
- **The two views of a schedule** — `schedule-views.tsx` holds the switch and mounts only
  the view in front, so Print prints that one. "By day" is `schedule-grid.tsx`; "By nurse"
  is `nurse-grid.tsx`, which draws what `buildNurseGrid` (`src/lib/schedules/nurse-grid.ts`,
  pure) returns. The route adds `nurseGrid` (`nurseGridSource`: who has a row, approved
  leave as dates only, holidays). Hours are `hoursInSchedule`, the function inside
  `hoursAgainstContract`; cover is the shift's own coverage; the outline is `shiftState`
  in both views. One table per group, so paper repeats the group's name and the dates.
  The page's order is counts, grid, then every other box
  (`schedules/nurse-grid-page.test.ts`). The guide's banner and dots on this page go
  through `guideForSchedule`: the open schedule, not the app's active one. Every broken
  rule is one line of `mustFix` (`src/lib/schedules/must-fix.ts`), split by the publish
  gate: the list under the grid, the line beside the switch, the red count and the
  Publish button cannot disagree.
- **The leader summary** — `/leader`, read by `GET /api/leader?period=<start>_<end>`
  (`loadLeaderSummary`, `src/lib/leader/leader-summary.ts`; a manager
  page, open to anyone under `AUTH_SCOPE=nurse_only`; it only reads). Per unit: the schedule the dashboard shows when the period holds
  today, else the best match by dates. Figures: `scheduleWork`, `workCounts`,
  `workCost`, `calloutCounts`, and for fairness `scheduleFairness`
  (`src/lib/scenarios/schedule-fairness.ts`), the function behind the schedule page's
  fairness lines, shown with the same `WeekendShareNote`. Printing: `data-print-page` in
  `globals.css`.

- **Old figures on an option card** — the figures are stored when the options are made
  and never worked out again. `changedSinceMade` (`src/lib/scenarios/changed-since.ts`)
  reads the change log after the generation: every entry about a shift, leave, a staff
  record or a holiday counts when the figures read it, unless it is known to move nobody;
  so does a weekend or holiday shift of the unit's nurses in another unit's schedule for the
  same dates, and any change of a rule or of the unit's settings. So a new way to change a schedule must write a log entry that
  names the shift, and nothing else. Staff, preference, unit and holiday entries hold the
  values before and after (`src/lib/staff/figure-fields.ts`,
  `src/lib/holidays/log-holiday-change.ts`). `GET /api/scenarios` returns it as
  `figuresChangedSince`.
- **Weekends in a row, decided and shown** — `decidingFigureOptions` (a later schedule that
  exists counts) is for the generator, `shownFigureOptions` (back only) for cards, page and
  export; both in `weekends-worked.ts`. The weekends of later schedules come from
  `context.laterWeekends` (`src/lib/history/later-weekends.ts`, read once by
  `buildSchedulerContext`; the rules never get it), those of earlier ones from
  `context.fairnessHistory`. `priorAssignments` holds 7 days on either side, for rest and
  hours. The runner stores the shown ones. The line about runs
  into the next schedule is `runsIntoNextOf` (`src/lib/scenarios/runs-into-next.ts`), asked
  live by the schedule route and `GET /api/scenarios`.
- **Days in rule texts** — the rules write stored dates; `evaluateSchedule` puts them
  in words once (`datesInWords`), so no page has to.

Key files: `src/lib/engine/scheduler/group.ts`, `src/lib/schedules/generation-status.ts`,
`src/lib/schedules/current.ts`, `src/lib/schedules/create-for-unit.ts`.

## Labor cost (1.18.0)

Dollars are computed in one place, `src/lib/cost/`, and only when a screen is
read; nothing is stored per schedule or option (the dollars a build was
picked on are in the audit entry only). Pointers, not logic (the rule
is `RULES_SPECIFICATION.md` §12.14):

- `rate.ts` — `parseHourlyRate`: the one parser for `staff.hourlyRate` (null for
  blank, 0 to 500, cents), used by the staff form route, the staff API and the
  import.
- `labor-cost.ts` — `laborCost(shifts, staff)`: the only place dollars are
  computed. Pure (no database). Walks each person's Monday-to-Sunday week in
  `recomputeOvertimeFlags` order, so premium hours agree with the stored
  `isOvertime` flag; sums whole cents. `shiftCostFor` is the cost of one more
  shift (candidate lists). `laborCostToJson` is the route form.
- `schedule-cost.ts` — `scheduleCost(scheduleId, rows?)` reads a schedule's
  working assignments (or a stored variant's rows) plus the outside assignments
  of other schedules (`loadOutsideAssignments`, the loader the generator uses);
  `loadCostStaff` is the one reader of rates, shared with the runner.
- `format.ts` — every cost string and number format (`formatDollars`,
  `ESTIMATE_LINE`, `missingRateNote`, `costDifferenceLine`, `estimatedCostLine`
  ("as generated"), `scheduleNowLine`, `costlierAtTodaysRatesLine`, `costFigure`,
  `overtimePremiumLine`, `candidateCostLabel`). `formatDollars` never prints
  `$NaN` or `-$0`.
- `week-bars.ts` — widths of the analytics page's stacked bar per week.
- After a hand change the nurse's week is re-flagged from the cost rule, in every
  schedule she has that week, by `reflagOvertimeForWeeks` (`src/lib/staffing/overtime-flag.ts`;
  it does not import the engine): `isOvertime` is set to "is worked and has
  premium hours in `scheduleCost`". Called by the callout log and fill, the open-shift approve and
  fill, manual assignment add and remove, and swap approval, inside the write's
  transaction, so the badges of that week agree with `laborCost`. Leave approval
  does not call it.
- Readers: the manager-only `GET /api/schedules/[id]/cost` (schedule page card,
  `src/components/cost/labor-cost-card.tsx`), `GET /api/scenarios` (each
  scenario's `estimatedCost`, as generated, `costDifferenceFromFairness` and
  `scheduleCostNow`, what the live schedule costs),
  `GET /api/dashboard` (`laborCost` per unit card and in total),
  `GET /api/analytics` (`costAnalysis`), and the candidate lists
  (`find-candidates.ts` → `estimatedCost`, `overtimeHours`; read from
  `GET /api/callouts/[id]` and `GET /api/open-shifts`).
- The generator reads rates only in the two cost builds (1.22.0): the
  runner passes `hourlyRates` (from `loadCostStaff`) to the cost own run and
  puts them on the context of the cost derived build, and `choice.ts`
  ranks by dollars beyond contract when every candidate in a choice has a
  rate. The other builds never see them, and scoring never reads them.
  Since 1.23.0 every build is measured in dollars (`draftsDollars` in
  `runner.ts`), and the picks use them (`pickFairest` breaks a full tie on
  the fairness order by cents; `pickCheapest` offers Cost Optimized when at
  least $50 cheaper than Fairness Optimized in whole cents), when every pool
  member's dollars are known. The check is made at generation, so a card
  re-states it at today's rates.
- Privacy: rates and dollars are manager-only. `GET /api/schedules/[id]` left the nurse
  allow-list in 1.23.2 but still carries no rate, and cost has its own route; `NURSE_RULES`
  (`src/lib/auth/roles.ts`) is the nurse allow-list, and
  `src/__tests__/cost/privacy.test.ts` calls every nurse-reachable handler
  against a database with rates and fails if a rate, a cost key or a seeded
  rate value appears; it also checks that every route file under
  `src/app/api/my` is in its walk. Add any new cost key name to that test's
  list. This holds only with full sign-in (`AUTH_ENABLED=true`, no
  `AUTH_SCOPE`); with sign-in off or `AUTH_SCOPE=nurse_only` the manager routes
  are open, also to a signed-in nurse, so every rate shows and the exported
  workbook carries pay rates.
- Schema: `staff.hourly_rate` (nullable real) reaches a database through
  `drizzle-kit push`, not a migration file (see KNOWN-TRAPS). So do the
  verdict columns `scenario.offered` and `scenario.not_offered_reason`
  (1.22.0) and the stored figures `scenario.fairness_figures` (1.23.0).

Key files: `src/lib/cost/*.ts`, `src/lib/engine/scheduler/runner.ts`,
`src/lib/scenarios/variants.ts`, `src/lib/coverage/find-candidates.ts`.

## Rule engine

Two tiers: hard rules block an assignment outright (eligibility filter
during generation, hard failure on swap/manual edit); soft rules are scored
penalties that shape which eligible candidate wins, and drive the
FAIR/COST weight profiles above. `src/lib/engine/rules/index.ts` registers
14 hard evaluators (min-staff, charge-nurse, patient-ratio, rest-hours,
max-consecutive, icu-competency, level1-preceptor, level2-supervision,
no-overlapping-shifts, prn-availability, staff-on-leave, on-call-limits,
max-hours-60, unit-qualification — spec §3.1–3.14) and the spec's 8 numbered soft rules
(§4.1–4.8: overtime-v2, weekend-count, consecutive-weekends,
holiday-fairness, preference-match, float-penalty, charge-clustering,
skill-mix) plus one later soft addition, weekend-exempt (v1.6.17, documented
in the spec changelog) — so the registry holds 9 soft evaluators total: 23
rules, 14 compliance and 9 fairness (since 1.16.0).
`overtime-v2` supersedes the legacy `overtime-cost`/`weekend-fairness`
evaluators, whose files were removed on 2026-12-27; they are not to come back,
to avoid double-penalizing the same hours or weekends under two rules at once.

UI copy calls these "compliance rules" (e.g. swap approval: "compliance
rules (60-hour caps, rest, competency) are checked automatically"), not
"hard/soft rules" — that split is an implementation detail.

Full spec, including per-rule parameters and the generation algorithm
narrative: `RULES_SPECIFICATION.md`.

Key files: `src/lib/engine/rules/index.ts`, `src/lib/engine/rules/*.ts`,
`RULES_SPECIFICATION.md`.

## Staffing need and coverage

How many RNs, LVNs and CNAs a shift needs, who fills which place, and who may
be charge or ICU/ER supervisor live in `src/lib/staffing/` and nowhere else
(added in 1.12.0; see KNOWN-TRAPS). Pointers, not logic:

- `need.ts` — `computeShiftNeed` / `shiftNeed`: the shift's need by role from
  the unit's census band (night numbers, unit floor, on-call and no-band
  fallbacks).
- `coverage.ts` — `computeCoverage`: filled and short places from the roles on
  a shift, with the covering order (a higher license may fill a lower place).
- `places.ts` — `nextShortPlace`, `canFillPlace`, `overRank`,
  `worsensShortfall`: which place is filled next, who may fill it, and whether
  a change makes a shift's shortfall worse. Used by the generator (1.13.0).
- `qualifications.ts` — `canBeCharge`, `canSupervise`: both RN-only.
- `load.ts` — loads bands and unit floors from the db for server-side readers
  that work from raw shift rows. `labels.ts` — `roleLabel`: stored `LPN`
  displays as LVN.

Callers: the rule context (`buildContext` in `rule-engine.ts` attaches `need`
to every shift) and the `min-staff`, `charge-nurse` and `competency-pairing`
rules; the schedule page route (`src/app/api/schedules/[id]/route.ts`) and its
export route; the dashboard and analytics routes; the audit staffing snapshot
(`src/lib/audit/staffing-context.ts`); both scorers (`runner.ts`
`scoreFromDrafts` and `src/lib/scoring/scorer.ts`); the generator's fill target
(it reads `shiftNeed` directly) and charge/supervisor guards; swap validation, manual assignment, and the
callout and open-shift candidate lists.

The generator is role-aware since 1.13.0 (see Scheduling engine): it fills
each shift's places by role and the checker names the same short shifts. Not
done: shift blocks (Stage 2); one schedule per unit, generated in sequence from one button since 1.17.0 (see "Generating all units"; units have been aware of each other since 1.16.0, see "Units aware of each other"). Hours are
aimed at contract since 1.14.0: the schedule route's `hoursAgainstContract`
(`src/lib/staffing/hours-against-contract.ts`, built on the generator's own
context, `buildTargets` and one `SchedulerState`) feeds the "Hours against
contract" list on the schedule page. Design: `docs/superpowers/specs/2026-11-14-stage1-role-and-unit-foundations-design.md`.

Key files: `src/lib/staffing/need.ts`, `src/lib/staffing/coverage.ts`,
`src/lib/staffing/qualifications.ts`, `src/lib/engine/rule-engine.ts`.

## Units

Every unit gets its shifts and staffing grid, and unit names are matched one
way (added in 1.15.0). Pointers, not logic:

- `src/lib/units/setup.ts` — `ensureUnitDefaults(unitName)`: creates "Day Shift"
  and "Night Shift" when the unit has no shift definition at all (inactive ones
  count as existing) and a default four-band grid when it has no census band at
  all; never changes an existing row. `ensureAllUnitDefaults()` does this for
  every unit in one immediate transaction. `normaliseStaffUnits()` rewrites staff
  home and cross-trained unit names that match a stored unit ignoring case and
  spaces to the stored name. `runStartupUnitChecks()` runs both and logs one
  line. Callers: the import route (after the workbook's own bands are written),
  `POST /api/units` (same transaction as the unit) and `register()` in
  `src/instrumentation.ts`.
- `src/instrumentation.ts` — Next.js `register()`, run once per server start:
  nodejs runtime only, skipped during `next build`, logs and swallows any
  error so start-up never fails; it calls `runStartupUnitChecks()` and logs
  `[startup] units checked: ...` on every start. It is why a database that
  already holds a unit without shifts is repaired on the next start.
- `src/lib/units/names.ts` — `matchUnitName`: trimmed, case-insensitive match
  against the stored unit names, returns the stored name. Used by
  `parse-excel.ts` (staff Home Unit and Cross-Trained Units, Census Bands Unit),
  by `POST /api/schedules`, `POST` and `PUT /api/units` (duplicate names) and,
  through `resolveStaffUnits` (same file), by `POST` and `PUT /api/staff`.
  Compare unit names through it, never with `===`.
- `src/lib/units/shift-hours.ts` — `shiftHours`, `validateShiftTimes`: hours
  from the two times (an earlier end means the next day; equal times refused);
  used by the Units page and the shift-definition routes.
  `src/lib/units/shift-rules.ts` — default staff counts, `isLastActiveShift`,
  `addableShiftTypes` (one active day and one active night per unit).
  `src/lib/units/shift-usage.ts` — how many schedules use a shift definition
  (a used one cannot change times or type, or be deleted).
  `src/lib/units/band-tiers.ts` — the census tiers a unit has an active band for
  (the Census page's tier list).
- The Units page (`src/app/settings/units/`: `page.tsx`, `unit-shifts.tsx`,
  `unit-grid.tsx`) shows each unit's shifts and grid. The band form is one
  shared component, `src/components/census/band-editor.tsx` (`useBandEditor`,
  `BandEditCells`, `BandViewCells`), used by the Units page and by Rules →
  Census Bands.
- `POST /api/schedules` refuses an unknown unit and a unit with no active shift
  (HTTP 400) before creating anything. `DELETE /api/units/[id]` is refused while
  staff or live schedules use the unit and otherwise removes its shifts and
  bands with it. Which rules run for a unit still depends on its name:
  `isICUUnit` in `src/lib/engine/unit-utils.ts`.

Key files: `src/lib/units/setup.ts`, `src/lib/units/names.ts`,
`src/instrumentation.ts`, `src/components/census/band-editor.tsx`.

## Onboarding guide

`src/lib/onboarding/guide.ts` is a pure function stage machine, `Stage = "S0"
| "S1" | ... | "S7"`, derived from DB state (staff/units imported, schedule
generated, published) plus a few latched flags — it does not itself read or
write storage. Stages: S0 no staff/units imported → S1 imported but staff
list unreviewed → S2 reviewed but no schedule period → S3 schedule exists,
ungenerated → S4 generated, unpublished → S5 first publish (celebration) →
S6 daily-ops "Learn" guided practice loop → S7 fallback/inconsistent state.
S6 means a schedule was published once, not that one is published now: what the
dashboard says of "live" comes from `src/lib/schedules/live-line.ts`. The ? menu
opens the Getting Started card at any stage (`src/lib/onboarding/reopen-steps.ts`).

`src/lib/onboarding/use-onboarding.tsx` is the provider/hook that reads DB
state, layers `fcg:*` localStorage flags (`fcg:staffReviewed`,
`fcg:celebrated`, `fcg:dismissed`, `fcg:learn:callouts`,
`fcg:learn:open-shifts`, `fcg:learn:census`, `fcg:learn:audit`) on top, and
re-derives on the `onboarding-refresh` window event (same-tab milestone
actions) and the `storage` event (cross-tab flag sync). `onboarding-reset`
clears all flags back to S0-eligible.

The S6 practice tutorial makes example requests on the real published schedule,
tagged with a `"[PRACTICE]"` marker in their text (no schema change), via
`POST /api/practice-examples` (`practice-start.ts`): short-notice leave when a shift
is inside the unit's callout threshold, otherwise a sick call logged through
`logCallout`, the function behind Log Callout; planned leave; a swap. A step without
a shift for it is skipped with a reason. Approving a practice leave writes the marker
on the callout or open shift that follows. `isPracticeEntry` (`practice-marker.ts`)
is the one answer to "is this a practice row": such a row sends no message and is
not shown to nurses. `DELETE` (`practice-remove.ts`) undoes the whole chain in one
`db.transaction()`, idempotently: replacements, the approved swap, overtime marks,
holiday credit.

Key files: `src/lib/onboarding/guide.ts`,
`src/lib/onboarding/use-onboarding.tsx`,
`src/app/api/practice-examples/route.ts`,
`src/lib/onboarding/practice-{start,records,remove}.ts`.

## Auth

Auth is additive, not a rewrite: a `user` table (scrypt password hashes) and
a `roles.ts` role map sit alongside the existing staff data. Sessions are a
stateless signed cookie — `SESSION_COOKIE_NAME = "ssai_session"`
(`src/lib/auth/session.ts`) — an HMAC-SHA-256 signature over the payload,
built entirely on Web Crypto (`crypto.subtle`), so it works unmodified on
the Edge middleware runtime (no Node-only crypto).

`src/middleware.ts` gates only when `process.env.AUTH_ENABLED === "true"`;
otherwise every request passes through unauthenticated
(`if (!AUTH_ENABLED) return NextResponse.next();`). In production, if
`AUTH_ENABLED` is true and `AUTH_SECRET` is unset, middleware throws at
startup rather than silently running unsigned sessions.

`AUTH_SCOPE=nurse_only` (local/demo only) narrows enforcement to just the
nurse portal (`/my*`, `/api/my*`): manager surfaces become reachable with no
login, and anonymous requests to them have any incoming `x-user-id` /
`x-user-role` / `x-staff-id` headers stripped before passing through, so a
client can't spoof identity on the open path. A signed-in nurse is treated the
same way outside the nurse portal; an API call keeps her identity only when it
is under `/api/my` or its Referer is a page under `/my` on the same host
(`isNursePortalRequest`, `src/lib/auth/roles.ts`).

`provisionAuthUsers()` (`src/lib/auth/provision-users.ts`) re-creates the
demo manager login (`SEED_MANAGER_EMAIL`/`SEED_MANAGER_PASSWORD`, defaulting
to `admin@cah.local` / `changeme-dev`) after every Excel data import, since
import can wipe/replace staff rows the user table's identities depend on.
Demo credentials for all seeded roles are documented in `DEMO-LOGINS.md`
(repo root).

Key files: `src/lib/auth/session.ts`, `src/lib/auth/roles.ts`,
`src/lib/auth/provision-users.ts`, `src/middleware.ts`, `DEMO-LOGINS.md`.

## Nurse portal

Lives entirely under `src/app/my/` (`layout.tsx`, `page.tsx`, plus
`availability/`, `leave/`, `notifications/`, `swaps/`). The whole section is
capped at `max-w-md` with a bottom tab bar — mobile-first by construction,
not a responsive breakpoint of the manager UI. Nurses only ever see
published schedules (draft/scenario data stays manager-only).

There is no client-trusted staff identity: the API routes the portal writes
to (e.g. `POST /api/prn-availability`, `POST /api/staff-leave`) authorize by
reading the `x-staff-id` and `x-user-role` request headers server-side —
when the caller's role is `nurse`, the write is forced to the caller's own
staff row, so a nurse can only submit availability or leave for themselves;
the client cannot spoof another nurse's ID by tampering with a request body.

A swap between two nurses needs both of them to agree
(`src/lib/swap/swap-agreement.ts`) and then a manager to approve — the nurse
UI is explicit that a swap request is "sent to your manager for final
approval" (`src/app/my/swaps/page.tsx`); nurses cannot approve their own or
peers' swaps.

Key files: `src/app/my/layout.tsx`, `src/app/my/page.tsx`,
`src/app/my/swaps/page.tsx`.

## PRN availability

PRN (per-diem) staff record which dates they're available against one
shared template schedule (archived, `PRN_TEMPLATE_SCHEDULE_ID`), not per real
schedule period. `ensurePrnTemplateSchedule`
(`src/lib/staffing/prn-template.ts`) creates that record when it is missing;
the import, the development seed and every save call it. `POST
/api/prn-availability` and `PUT`/`DELETE /api/prn-availability/[id]` go through
`src/lib/staffing/prn-save.ts`: one transaction that checks the person, the
dates and that no date with a working shift is dropped (409), then leaves the
nurse with exactly one row, writing an audit entry. Readers merge all of a
nurse's rows and ignore the schedule id (`loadPrnDatesByStaff`).

The dialog component `RecordAvailabilityDialog`
(`src/components/prn-availability/record-availability-dialog.tsx`) backs
only the manager's two entry points: the `/availability` page and the staff
detail dialog. Nurse self-serve at `/my/availability` does not use this
dialog — it renders its own mobile form directly from `PresetChips` and
`Calendar`. Preset weekday chips ("all Saturdays," etc.) are computed by
`togglePreset()`/`datesForWeekdays()` in `src/lib/prn-availability.ts`,
shared by both entry points so the date math can't drift between manager
and nurse forms.

Nurse self-serve lives at `/my/availability` and is gated to
`employmentType === "per_diem"` — full-time/part-time nurses get a message
that their schedule isn't availability-based instead of the form.

Key files: `src/app/api/prn-availability/route.ts`,
`src/lib/prn-availability.ts`,
`src/components/prn-availability/record-availability-dialog.tsx`,
`src/app/my/availability/page.tsx`.

## Notifications

Additive `notification` table (`src/db/schema.ts`): one row per in-app
notification delivered to a staff member, indexed on `(staffId, readAt)` and
`createdAt`. `readAt` stays null until the nurse opens the notifications
page, which marks all their unread notifications read in one mutation.

Triggers live in `src/lib/notifications/notify.ts` and are fail-safe by
design: notifications are a best-effort side effect, and callers wrap every
notify call in try/catch that logs — a failure to notify must never block or
roll back the underlying business action. Call sites: schedule publish
(`/api/schedules/[id]`), the swap lifecycle (`/api/swap-requests`,
`/api/swap-requests/[id]`), leave decisions (`/api/staff-leave/[id]`, `lib/leave/approve-leave.ts`), and
open shifts: posted from an approved leave or open swap (`open_shift_posted`),
then filled, given to agency or cancelled (`open_shift_decided`,
`/api/open-shifts/[id]` through `notifyOpenShiftDecided`).

Only the assigned nurse and the nurses with a raised hand (`open_shift_interest`)
hear how an open shift ended. For everyone the `open_shift_posted` notice stops
showing once its posting is no longer open: `withoutClosedOpenShifts` filters it
out when the notifications are read (list and unread count), from the posting's
status, so nothing is marked or deleted. The notice's `href`
(`/my?openShift=<id>`, `openShiftPostedHref`) is the only link from a
notification to its posting; keep it if the page it opens ever changes. Notices
from before 1.31.0 have the plain `/my` link and are matched on their exact text.

Nurses read their own notifications via `GET /api/my/notifications`.

Key files: `src/lib/notifications/notify.ts`,
`src/lib/notifications/open-shift-outcome.ts`, `src/db/schema.ts`
(`notification` table), `src/app/api/my/notifications/`.

## Env flags

- `AUTH_ENABLED` — `"true"` turns on session-cookie auth in
  `src/middleware.ts`; any other value (including unset) leaves every route
  open.
- `AUTH_SCOPE` — `"nurse_only"` (only meaningful when `AUTH_ENABLED=true`)
  opens manager surfaces with no login and keeps only the nurse portal
  (`/my*`, `/api/my*`) enforced; any other value (including unset) is `"all"`,
  today's fully-gated behavior. Local/demo only — see `DEMO-LOGINS.md`.
- `AUTH_SECRET` — HMAC signing key for the session cookie
  (`src/lib/auth/session.ts`); required in production when `AUTH_ENABLED`
  is true (middleware throws at startup otherwise).
- `HOSPITAL_TIME_ZONE`: the hospital's time zone (an IANA name), read by
  `src/lib/date/hospital-time.ts`; `America/Chicago` when unset or not a zone.
- `DEMO_PREFILL` — `"true"` prefills demo credentials on the login form and
  shows the "Demo sign-in" picker (`src/app/login/page.tsx`; the accounts are
  in `src/lib/auth/demo-accounts.ts`); also triggers a startup warning if true in
  production.
- `SEED_MANAGER_EMAIL` / `SEED_MANAGER_PASSWORD` — override the seeded demo
  manager identity (`src/lib/auth/demo-accounts.ts`, used by `provision-users.ts`,
  `src/db/create-users.ts`); default to `admin@cah.local` /
  `changeme-dev`.
- `DATABASE_PATH` — absolute path to the SQLite file (`src/db/index.ts`);
  unset locally (falls back to `cah-scheduler.db` in the project root), set
  in production to point at the Railway persistent volume.

Key files: `src/middleware.ts`, `src/lib/auth/session.ts`,
`src/app/login/page.tsx`, `src/db/index.ts`.

## Deploy (Railway)

`package.json` scripts: `build` is a plain `next build` — it does NOT run
tests or a DB push (that stricter path is the separate `build:checked`
script: `test && db:push && next build`, used for local/CI verification, not
the deploy build). The app is started by `scripts/start.mjs`, which runs
`drizzle-kit push` — schema migration happens once at container start,
immediately before `next start`, against whatever `DATABASE_PATH` points at —
and does not start the app if the push fails. `railpack.json` makes Railway run
it as `node scripts/start.mjs`, without npm; `npm start` runs the same file. It
passes SIGTERM and SIGINT on to the app and exits 0 after such a stop, so a
deployment that Railway replaces is not reported as crashed; any other end keeps
its own exit code.

The fonts are files in the repo (`src/app/fonts/`, loaded by `src/app/fonts.ts`
and `fonts.css`), so a build downloads none.

`next.config.ts` sets `typescript: { ignoreBuildErrors: true }` — the
production build does not fail on type errors. This is intentional: type
safety is enforced by the separate CI/pre-commit gate (`build:checked` /
lint / typecheck), not by the Railway build step, so a type regression
blocks a commit rather than blocking (or silently shipping) a deploy.

Railway's persistent volume is mounted at `/data` at **runtime only** — it
does not exist during the build. `src/db/index.ts` handles this: it
`mkdirSync`s the DB directory unconditionally (safe no-op if the real volume
is already mounted, necessary when it isn't yet), and wraps the SQLite file
open in a retry loop with a 15s busy timeout, because `next build` runs
page-data collection in multiple worker processes that can race on
creating the build-time throwaway DB file or on the DELETE→WAL journal-mode
conversion — surfacing as `SQLITE_BUSY` and killing the build if unguarded.
Neither defense fires at runtime (single server process, real volume
already mounted).

Key files: `package.json` (scripts), `scripts/start.mjs`, `railpack.json`,
`next.config.ts`, `src/db/index.ts`.

### Demo showroom

A second Railway service from this same repo (`DEMO_MODE=true`, own volume,
own secrets) serves the sales demo: seeded fictional hospital, published
schedule, amber demo banner, and a guarded `POST /api/demo/reset` that wipes
back to pristine (bearer `DEMO_RESET_SECRET` or same-origin; 60s limit;
`resetDemoData()` throws outside demo mode). Setup + operations:
`docs/DEMO-SETUP.md`. The sample workbook is built from code
(`src/lib/demo/sample-hospital.ts`, `buildSampleWorkbook(today)`): `GET
/api/import` on an empty database builds it fresh, so leave and holiday dates
follow the day of download. `public/sample-hospital-data.xlsx` is a committed
snapshot (`scripts/build-sample-workbook.ts`), frozen at the day it was made.
Both are built with `trimmed: true`: the full roster minus `DEMO_LEFT_OUT` (three
nurses) with `DEMO_CHANGES` (two rows), so that a first schedule shows two
options and Fairness Optimized puts nobody on too many weekends. Tests use the full roster.
A second sample (1.22.0), `buildSampleWorkbook(today, { shortStaffed: true })`,
leaves out `SHORT_STAFFED_VACANCIES` (two Med-Surg RNs) so the two options
differ; `GET /api/import?sample=short-staffed` serves it on an empty database
and the Setup page links it only while there are no staff
(`src/lib/import/sample-links.ts`); its snapshot is
`public/sample-hospital-short-staffed.xlsx`.
Key files: `src/lib/demo/reset-demo.ts`,
`src/app/api/demo/`, `src/components/demo-banner.tsx`, `src/db/seed-core.ts`.
