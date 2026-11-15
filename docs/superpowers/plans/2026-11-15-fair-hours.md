# Fair Hours Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The schedule generator gives each nurse hours close to her contract, shares a shortfall evenly, respects shift preference (for charge duty too), keeps weekend-exempt nurses off weekends, and offers a variant only when it is a different and better schedule.

**Architecture:** Three small pure modules beside the existing generator: `contract.ts` (what a nurse's contract and period target are), `choice.ts` (the one order in which candidates are preferred for a place) and `levelling.ts` (a last pass that moves shifts from over-scheduled to under-scheduled nurses of a role). `greedy.ts`, `repair.ts` and the overtime sweep call `choice.ts`; `index.ts` runs levelling last. `runner.ts` generates each variant in its own full run and keeps it only when it is better. No scoring weight is added or changed in value.

**Tech Stack:** Next.js 16, TypeScript strict, Vitest, Drizzle + better-sqlite3 (tests on scratch databases).

**Spec:** `docs/superpowers/specs/2026-11-15-fair-hours-design.md` (approved 2026-11-15). Section 7 is the design, section 8 the bounds, section 11 what later work relies on.

## Global Constraints

- Branch `stage1/truth-first`. Never commit to `main`; never push, merge or deploy.
- The commit gate is binding: all tests pass, `tsc` errors at most 22, prettier clean on staged files. Prettier only on files you change.
- Never read or write `cah-scheduler.db`; tests use a scratch database through `DATABASE_PATH`.
- No rule in `src/lib/engine/rules/` changes. Rule count stays 22. What counts as staffed (`src/lib/staffing/`) does not change.
- The role tiers of Plan 2 stay first: no overtime and exact role, no overtime and a higher license, overtime and exact role, overtime and a higher license. Everything in this plan orders candidates **inside** one of those tiers.
- Coverage always wins: no change in this plan may leave a place unfilled that today's generator fills, add an overtime assignment, or add an agency shift. Fairness never costs coverage.
- No new `WeightProfile` field and no change to any weight value in `weight-profiles.ts`.
- Need, coverage and qualification only through `src/lib/staffing/` (`shiftNeed`, `computeCoverage`, `canBeCharge`, `canSupervise`, `canFillPlace`, `worsensShortfall`).
- Stored roles are "RN", "LPN", "CNA"; "LVN" is display only. Employment types are "full_time", "part_time", "float", "per_diem", "agency".
- Hours are read from `SchedulerState` (which later plans extend with other units' schedules), never by summing this schedule's own list outside the state.
- Existing tests may change only where this plan changes the behaviour they pin; each is named, with the reason, in the commit body.
- Version becomes 1.14.0 in the last task. Commit messages end with `Co-Authored-By: Claude <noreply@anthropic.com>` and no other trailer.
- Before any scoring or tier change, the worker writes in the report the answers to the repo's five checklist questions (unit, guard, arithmetic, frequency, pipeline) and names the test that fails on the old code.

## Review Focus

1. A roster too small to fill every place: the new preferences must never leave a place empty that an over-contract or per-diem nurse could fill.
2. A part-time nurse at 0.6 FTE with 12-hour shifts: "within contract" must allow two shifts a week and not a third while a full-timer is short.
3. A nurse on approved leave for half the period must not be "under-scheduled" against a full target.
4. A schedule that starts mid-week (partial first and last weeks): targets and weekly checks must not over- or under-count.
5. A unit with no charge-qualified nurse who prefers nights: charge duty must still be filled (preference is a preference, not a rule).

---

### Task 0 (controller): formatting

- [ ] Format, in one formatting-only commit, the engine files this plan touches that are not prettier-clean: `src/lib/engine/scheduler/state.ts`, `validate-output.ts`, `weight-profiles.ts`, `src/__tests__/scheduler/state.test.ts`, `date-utc.test.ts`. Run the full gate.

---

### Task 1: Contract, target and "within contract"

**Files:**

- Create: `src/lib/engine/scheduler/contract.ts`
- Test: `src/__tests__/scheduler/contract.test.ts`

**Interfaces (produces):**

```ts
/** full_time, part_time and float staff. */
export function isRegularStaff(staff: StaffInfo): boolean;
/** (preferences?.maxHoursPerWeek ?? 40) * fte for regular staff; 0 for per_diem and agency.
 *  Same figure scoring.ts calls fteTargetHours. */
export function weeklyContractHours(staff: StaffInfo): number;
/** The period: first and last shift date in context.shifts, number of days, and the usual
 *  shift length (the most common durationHours among context.shifts). */
export interface PeriodInfo {
  start: string;
  end: string;
  days: number;
  shiftHours: number;
}
export function periodInfo(context: SchedulerContext): PeriodInfo;
/** Target hours for the period, per staff id. 0 for per_diem and agency. */
export function buildTargets(context: SchedulerContext): Map<string, number>;
/** Hours the nurse holds in `state` on dates inside the period (prior-period seed rows excluded). */
export function periodHours(
  staffId: string,
  state: SchedulerState,
  period: PeriodInfo,
): number;
/** True when the nurse is regular staff and, with this shift added, both hold: her hours in the
 *  shift's Monday-to-Sunday week are at most her weekly contract rounded up to a whole shift,
 *  and her period hours are at most her target. */
export function withinContract(
  staff: StaffInfo,
  shift: ShiftInfo,
  state: SchedulerState,
  targets: Map<string, number>,
  period: PeriodInfo,
): boolean;
```

**Target, exactly:** `weekly = min(weeklyContractHours, floor(40 / shiftHours) * shiftHours)`; `leaveDays` = days of the period covered by an approved leave of that nurse (`context.staffLeaves`, status "approved"); `raw = weekly * (days / 7) * (1 - leaveDays / days)`; target = `raw` rounded to the nearest multiple of `shiftHours` (half rounds up).

- [ ] **Step 1: Write the failing tests** (period of 42 days, 12-hour shifts unless stated)
  - `weeklyContractHours`: 0.9 FTE → 36; 0.6 → 24; 1.0 → 40; 0.9 with `maxHoursPerWeek: 30` → 27; per_diem at any FTE → 0; agency → 0; float 0.9 → 36.
  - `buildTargets`: 0.9 FTE → 216; 0.6 → 144; 1.0 → 216 (capped at three shifts a week); 0.75 → 180; 0.9 FTE with approved leave on 21 of the 42 days → 108; a pending leave does not reduce it; per_diem → 0.
  - `buildTargets`, period of 10 days (starts on a Thursday): 0.9 FTE → 48 (36 × 10/7 = 51.4 → nearest 12).
  - `periodHours` ignores a seeded assignment dated the day before `period.start`.
  - `withinContract`: 0.6 FTE with 12 h this week and under target → true for a second shift; with 24 h this week → false. 0.9 FTE with 24 h this week but period hours already at target → false. 0.75 FTE with 24 h this week and under target → true (weekly contract 30 rounds up to 36). per_diem → false always.
- [ ] **Step 2: Run, see them fail.** `rtk proxy npx vitest run src/__tests__/scheduler/contract.test.ts`
- [ ] **Step 3: Implement `contract.ts`** (pure; no db, no clock).
- [ ] **Step 4: Run the tests.**
- [ ] **Step 5: Commit** `feat(engine): contract hours, period target and the within-contract test`

---

### Task 2: One order of choice, used wherever a new person is picked

**Files:**

- Create: `src/lib/engine/scheduler/choice.ts`
- Modify: `src/lib/engine/scheduler/greedy.ts` (regular places and the charge pass), `repair.ts` (`tryDirectPlace` and the back-fill choice in `tryRelease`), `local-search.ts` (the overtime sweep's replacement pass only), `scoring.ts` (term 1's capacity bonus only)
- Test: `src/__tests__/scheduler/choice.test.ts`; `greedy.test.ts`, `repair.test.ts`, `local-search.test.ts`, `scoring.test.ts` where they pin the old order

**Interfaces:**

- Consumes: Task 1's `withinContract`, `buildTargets`, `periodInfo`, `weeklyContractHours`.
- Produces:

```ts
export interface ChoiceInputs {
  targets: Map<string, number>;
  period: PeriodInfo;
}
export function choiceInputs(context: SchedulerContext): ChoiceInputs;
/** Narrows `candidates` (already hard-rule eligible and already inside one role tier) by the
 *  design's four preferences, in order. Each step keeps the preferred group when it is not
 *  empty and otherwise keeps what it was given, so the result is never empty for a non-empty input. */
export function narrowForPlace(
  candidates: StaffInfo[],
  shift: ShiftInfo,
  state: SchedulerState,
  context: SchedulerContext,
  inputs: ChoiceInputs,
): StaffInfo[];
/** The same for the charge place: no overtime, within contract, shift preference fits, Level 5. */
export function narrowForCharge(
  candidates: StaffInfo[],
  shift: ShiftInfo,
  state: SchedulerState,
  context: SchedulerContext,
  inputs: ChoiceInputs,
): StaffInfo[];
/** True when the nurse prefers this shift type or has no preference ("any" or none). */
export function shiftPreferenceFits(
  staff: StaffInfo,
  shift: ShiftInfo,
): boolean;
```

**`narrowForPlace` steps, in order:** (1) on a Saturday or Sunday shift (repo helper `isWeekend`), staff with `weekendExempt` false; (2) `withinContract`; (3) `shiftPreferenceFits`; (4) when someone already on the shift is charge-qualified, staff who are not charge-qualified.

**`narrowForCharge` steps, in order:** (1) week hours + shift ≤ 40; (2) `withinContract`; (3) `shiftPreferenceFits`; (4) Level 5.

**Wiring:**

- `greedy.ts` regular places: after the four role-tier pools pick `eligible`, replace the whole "charge-distribution preference" block with `narrowForPlace(eligible, …)`, then `pickBest`. The charge-protection look-ahead above it is untouched.
- `greedy.ts` charge pass: replace `nonOTCharge` / `level5Pool` / `topTier` with `narrowForCharge(eligible, …)`, then `pickBest`.
- `repair.ts` `tryDirectPlace`: among candidates with the lowest license step above the place, apply `narrowForPlace`, then the least loaded as today. `tryRelease`'s back-fill: prefer a back-fill from `narrowForPlace` of the valid back-fills.
- `local-search.ts` replacement pass: collect the valid replacements for an overtime assignment, apply `narrowForPlace`, and evaluate only those (today it tries every staff row in list order). Its existing guards stay.
- `scoring.ts` term 1: the capacity bonus becomes `weights.overtime * 0.1 * (remaining / max(contract, 12))` with `contract = weeklyContractHours(staff)` and `remaining = max(0, contract - weekHours)`; staff with no contract get no bonus. (Arithmetic: at most 0.15 points on Balanced against 0.75 for a shift-type mismatch: a tie-breaker among equals, by design; the tiers do the ordering.)

- [ ] **Step 1: Write the failing tests** (`choice.test.ts`, hand-built contexts as in `greedy.test.ts`)
  - `narrowForPlace`: a regular RN within contract is kept over a per-diem RN; over a part-timer already at her weekly contract. With every candidate over contract, all are kept (never empty).
  - Shift preference: among within-contract candidates, a night-preferring RN is kept for a night shift over a day-preferring one; with only day-preferring candidates within contract, they are kept in preference to a night-preferring nurse who is over contract (contract before preference).
  - Charge hold-back: with a charge-qualified nurse already on the shift, a non-charge within-contract RN is kept over a charge-qualified within-contract RN; a charge-qualified within-contract RN is kept over a non-charge per-diem RN.
  - Weekend-exempt: on a Saturday, a non-exempt per-diem is kept over an exempt within-contract nurse; with only exempt candidates, they are kept.
  - `narrowForCharge`: Level 4 charge-qualified night-preferring is chosen for a night shift over Level 5 day-preferring (both within contract, no overtime); with both preferring nights, Level 5 is chosen; a nurse within contract is chosen over one who is not, whatever their levels; with one candidate, it is returned.
  - Generator level (`greedy.test.ts`): a roster with two Level 5 (one prefers days, one nights) and two Level 4 charge-qualified (one each) over two weeks: the day-preferring Level 5 gets no night charge shift. A roster of three RNs where two are charge-qualified and each shift needs 2 RN: the second charge-qualified RN works regular places and ends within one shift of the non-charge RN's hours (today she gets almost none).
  - Review Focus 1: a roster too small to fill every place fills exactly as many places as before this task (compare with a count taken from the same roster on the parent commit and written into the test as a number).
- [ ] **Step 2: Run, see them fail.**
- [ ] **Step 3: Implement `choice.ts` and the wiring.**
- [ ] **Step 4: Run** `rtk proxy npx vitest run src/__tests__/scheduler src/__tests__/integration` **and update the existing tests that pin the old order** (Level 5 first for charge whatever the preference; charge-qualified passed over whenever anyone is eligible; the capacity bonus against 40).
- [ ] **Step 5: Commit** `feat(engine): one order of choice - within contract, shift preference, charge hold-back only when needed, weekend-exempt last`

---

### Task 3: Levelling pass, last in the pipeline; two guards on swaps

**Files:**

- Create: `src/lib/engine/scheduler/levelling.ts`
- Modify: `src/lib/engine/scheduler/index.ts` (run levelling after the weekend sweep, before `describeUnderstaffed`), `local-search.ts` (`isSwapValid`)
- Test: `src/__tests__/scheduler/levelling.test.ts`, `local-search.test.ts`

**Interfaces:**

- Consumes: Tasks 1 and 2.
- Produces:

```ts
/** Share of the role's work each regular nurse should hold: target * min(1, H / T), where H is
 *  the hours now held by non-agency staff of her role and T the sum of regular targets of that role. */
export function buildShares(
  assignments: AssignmentDraft[],
  context: SchedulerContext,
  targets: Map<string, number>,
): Map<string, number>;
/** May `assignment` move from its nurse to `toStaff`? All must hold: same role; toStaff passes
 *  every hard rule for the shift with the assignment's nurse removed; toStaff stays within
 *  contract; no overtime for toStaff; a charge assignment moves only to a nurse who canBeCharge;
 *  the shift keeps an RN Level 4+ where it needs one and a Level 5 where it holds a Level 1;
 *  toStaff is not weekend-exempt on a weekend shift; the move does not add a shift-type
 *  mismatch (toStaff's preference fits, or the giver's did not). */
export function canMoveShift(
  assignment: AssignmentDraft,
  toStaff: StaffInfo,
  state: SchedulerState,
  context: SchedulerContext,
  inputs: ChoiceInputs,
): boolean;
/** Moves shifts from the nurse furthest above her share (per-diem staff count as share 0) to the
 *  regular nurse of the same role furthest below hers, while their distances differ by more than
 *  one shift, until no allowed move is left or `maxMoves` (default: number of assignments) is reached.
 *  Returns a new list; the input is not mutated. Never changes how many people a shift holds. */
export function levelHours(
  assignments: AssignmentDraft[],
  context: SchedulerContext,
  opts?: { maxMoves?: number },
): AssignmentDraft[];
```

**Swap guards (`isSwapValid`, cheap checks before the hard-rule checks):** refuse a swap that puts a weekend-exempt nurse on a weekend shift she did not already hold; refuse a swap after which the two moved assignments have more shift-type mismatches than before it.

- [ ] **Step 1: Write the failing tests**
  - `levelHours`: two RNs of 0.9 FTE, one with 6 shifts and one with 0 over two weeks, all moves legal → they end within one shift of each other; total assignments and every shift's roles unchanged.
  - A per-diem RN holds 3 shifts while a regular RN is 3 shifts under her share and can take them → the per-diem ends with 0.
  - A move that would break rest for the receiver is not made; the next legal one is.
  - A charge assignment is not moved to a nurse who cannot be charge.
  - Leave: a nurse on approved leave for the whole second week is not handed week-two shifts and is not counted as under-scheduled against a full target (Review Focus 3).
  - Roster larger than the work (three 0.9 FTE RNs, work for two): after levelling the three are within one shift of each other and none is above target.
  - `canMoveShift` returns false when the receiver would pass her weekly contract rounded up to a shift.
  - `isSwapValid`: a swap putting a weekend-exempt nurse on a Saturday is refused; a swap that turns two fitting assignments into one mismatch is refused; a swap that removes one mismatch and adds one is allowed.
  - `generateSchedule` returns the levelled list, and `understaffed` describes it.
- [ ] **Step 2: Run, see them fail.**
- [ ] **Step 3: Implement.** One `SchedulerState` for the whole pass (remove, test, add back or commit), as `tryRelease` does.
- [ ] **Step 4: Run** `rtk proxy npx vitest run src/__tests__/scheduler src/__tests__/integration`.
- [ ] **Step 5: Commit** `feat(engine): levelling pass shares hours by contract; swaps respect weekend-exempt and shift preference`

---

### Task 4: A sample sized to its grid, and the bounds as tests

**Files:**

- Modify: `src/lib/demo/sample-hospital.ts`, `public/sample-hospital-data.xlsx` (regenerate), `src/__tests__/integration/sample-workbook.test.ts`
- Create: `src/__tests__/integration/fair-hours.test.ts`
- Docs: `docs/DEMO-SETUP.md`, `docs/09-using-the-app.md`

**Roster (grid from Plan 2b: day 2 RN + 1 LVN + 2 CNA, night 2 RN + 1 LVN + 1 CNA; weekly need RN 336 h, LVN 168 h, CNA 252 h; full-time is 0.9 FTE = 36 h):**

| Role | Regular staff                                       | Contract h/week | Of need | Reserve              |
| ---- | --------------------------------------------------- | --------------- | ------- | -------------------- |
| RN   | 8 full-time + 1 float (0.9) + 2 part-time (0.6)     | 372             | 111%    | 2 per-diem, 1 agency |
| LVN  | 4 full-time + 2 part-time (0.6)                     | 192             | 114%    | 1 per-diem           |
| CNA  | 7 full-time (one of them float) + 1 part-time (0.6) | 276             | 110%    | 1 per-diem, 1 agency |

- RN charge: six charge-qualified regular RNs: Level 5 James Wilson (prefers nights) and Carol Ramirez (days); Level 4: two who prefer nights or have no preference, two who prefer days or have none. Keep one Level 2 RN or none (Med-Surg needs no supervisor); every other RN Level 3.
- Shift preference, each role: nurses who prefer nights or have no preference hold contract hours of at least the night places (RN 168 h, LVN 84 h, CNA 84 h a week); the same for days (RN 168, LVN 84, CNA 168). State the sums in a comment above the roster.
- One weekend-exempt nurse stays (a full-time RN who prefers days).
- Keep James Wilson and Olivia Bennett (per-diem RN), and the four leave rows (re-point them at nurses who still exist; the pending week-long vacation stays on a full-time LVN).
- Remove nurses from the end of each group rather than renaming; do not reuse a removed nurse's name.

**`fair-hours.test.ts`** (same harness as `sample-workbook.test.ts`: import the sample into a scratch database, `runGenerationJob` with a seed; seeds 1, 2, 3 on the first alignment and seed 1 on the two other alignments already in that file). For the Balanced schedule of every run, assert section 8 of the spec:

1. every day shift exactly 2 RN + 1 LVN + 2 CNA, every night exactly 2 RN + 1 LVN + 1 CNA; 0 hard violations from `evaluateSchedule`; 0 agency assignments; 0 overtime assignments;
2. no regular nurse's period hours above her target (`buildTargets`);
3. within each role, among regular nurses: `max(hours − share) − min(hours − share) ≤ 24` (`buildShares`);
4. no per-diem assignment that `canMoveShift` would let a regular nurse more than 12 h under her share take;
5. every nurse with preferred shift "day" or "night" has at most 25% of her shifts on the other type; assignments against shift-type preference are under 10% of all assignments;
6. no weekend-exempt nurse on a Saturday or Sunday shift;
7. on the short roster built in `mixed-roster-generation.test.ts` (export its builder or copy the roster into a shared test helper): places filled ≥ the number filled on the parent commit of Task 2 and overtime assignments ≤ the number then (both written into the test as numbers taken by running that commit; say in the report how they were taken);
8. `greedy + repair + localSearch + levelling` under 1000 ms on the sample (read the timings `generateSchedule` already logs, or time the calls directly).

Print one line per run: hours min/max per role for regular staff, per-diem shifts, mismatch percentage.

- [ ] **Step 1: Write `fair-hours.test.ts`; run it against the current sample and record which bounds fail** (expected: several).
- [ ] **Step 2: Resize the roster; regenerate the snapshot; update `sample-workbook.test.ts` counts.**
- [ ] **Step 3: Run both test files.** If a bound fails, find the cause in the roster first (counts, preferences), then in Tasks 1 to 3's code. **Do not loosen a bound.** If after honest work a bound cannot be met without breaking a Global Constraint, stop and report BLOCKED with the numbers reached for every run.
- [ ] **Step 4: Update the two docs** (staff counts, what the sample shows).
- [ ] **Step 5: Commit** `feat(demo): sample roster sized to its grid; fair-hours bounds are tests`

---

### Task 5: Variants are generated separately and offered only when different and better

**Files:**

- Modify: `src/lib/engine/scheduler/runner.ts`, `src/app/api/scenarios/route.ts` (and `[id]` routes if they shape the card), `src/app/scenarios/page.tsx`
- Test: `src/__tests__/integration/variants.test.ts` (new), existing runner tests

**Behaviour:**

1. For Fairness and for Cost, `runGenerationJob` builds two candidates: **own run** = `generateSchedule(context, <FAIR | COST_OPTIMIZED>, …)` with its own seed derived from the job's base seed, the full pipeline including levelling; **derived** = today's copy of Balanced plus sweeps, then `levelHours`. Balanced is unchanged.
2. A candidate is **acceptable** when, against Balanced: places filled (by `computeCoverage`) are not fewer, overtime assignments are not more, agency assignments are not more.
3. Among acceptable candidates the one with the better score on the variant's own goal is stored (`fairness` for Fairness, `cost` for Cost, from `scoreFromDrafts`); if none is acceptable, the derived one is stored as today.
4. `GET /api/scenarios` adds to each scenario `sameAsBalanced: boolean`: true when its set of `(shiftId, staffId)` pairs differs from Balanced's in fewer than 5% of Balanced's pairs, **or** its own-goal score is not better than Balanced's. Balanced itself is always false. Computed from the stored snapshots; no schema change.
5. Scenarios page: a card with `sameAsBalanced` shows "Same schedule as Balanced: nothing better was found for this goal." in place of its description's last sentence and has no Apply button (Reject stays). Other cards are unchanged.
6. The whole job on the sample takes no more than twice as long as before this task; say both times in the report.

- [ ] **Step 1: Failing tests** (`variants.test.ts`, sample hospital, seed 1): the stored Fairness schedule fills as many places as Balanced with no more overtime or agency, and its fairness score ≥ Balanced's; the same for Cost with the cost score; when a stored variant differs in fewer than 5% of pairs, the API marks it `sameAsBalanced` (build this case with a helper that stores a copy of Balanced as a scenario); a variant differing in 20% of pairs with a better own-goal score is not marked.
- [ ] **Step 2: Run, see them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the new file, the runner tests and `fair-hours.test.ts` (bounds 1 to 6 must also hold for a stored variant that is offered; add that assertion there).
- [ ] **Step 5: Commit** `feat(variants): each variant has its own run and is offered only when different and better`

---

### Task 6: Hours against contract on the schedule page; documentation; version 1.14.0

**Files:**

- Modify: `src/app/api/schedules/[id]/route.ts` (or the evaluate route the page already calls), `src/app/schedule/[id]/page.tsx`
- Docs: `RULES_SPECIFICATION.md` (§12: the order of choice, levelling, variants; version row), `docs/11-generating-schedules.md`, `docs/05-scheduling-rules.md`, `docs/ARCHITECTURE.md`, `docs/DECISIONS.md` (four entries: contract and preference as tiers; preference above Level 5 for charge; levelling last; variants generated separately — and note the founder's 2026-11 decision that dollars will be shown, superseding the "hours only" note in `src/lib/coverage/scoring.ts`'s header comment, which is reworded), `docs/KNOWN-TRAPS.md`, `docs/superpowers/ROADMAP-2026-11.md`, `CHANGELOG.md` (1.14.0), `package.json`, `package-lock.json` (version fields only), `CLAUDE.md`
- Test: the schedule route's existing test file

**Behaviour:** the schedule payload gains `hoursAgainstContract: { staffId, name, role, employmentType, contractHours, scheduledHours, difference }[]` for regular staff with working assignments or a non-zero target (period totals; `contractHours` is the target from `buildTargets`; computed through the same context builder the generator uses). The page shows it as a collapsed section "Hours against contract" under the fairness panel: name, role (through `roleLabel`), contract, scheduled, difference, sorted by the largest absolute difference; differences of one shift or less in muted text.

- [ ] **Step 1: Failing test:** the payload lists a 0.9 FTE nurse with 216 contract hours over six weeks and her scheduled hours; a per-diem nurse is not listed.
- [ ] **Step 2: Run, see it fail.**
- [ ] **Step 3: Implement; write the docs** (every statement true of the code at head).
- [ ] **Step 4: Run focused tests.**
- [ ] **Step 5: Commit** `feat(schedule): hours against contract; docs for fair hours (v1.14.0)`

---

## After the last task

- [ ] `npm run verify` and `npm run ground-truth`.
- [ ] Whole-branch review of this plan's commits on the most capable model, one fix wave, one scoped re-review.
- [ ] Controller walk-through on the running app: reset, download the sample, import, generate; read the hours-against-contract list, the three variant cards, a callout candidate card; publish.
- [ ] Do not merge and do not deploy.
