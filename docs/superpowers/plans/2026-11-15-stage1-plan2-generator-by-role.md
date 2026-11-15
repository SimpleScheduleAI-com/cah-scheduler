# Stage 1, Plan 2 of 5 — Generator by Role (and a demo workbook that fills)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The schedule generator fills each shift by role (RN, LVN, CNA), so
that what it calls complete is what the checker calls compliant, and the
bundled demo workbook generates a fully covered schedule with relevant callout
and leave recommendations.

**Architecture:** Plan 1 gave every reader one calculation of need
(`src/lib/staffing/need.ts`) and coverage (`coverage.ts`). This plan makes the
three writers use it: `greedy.ts` fills the highest short place first with
tiered candidate pools, `repair.ts` repairs shortfall by role, and
`local-search.ts` refuses any swap or replacement that makes a shift's
shortfall worse. Role preference is expressed as candidate tiers, not as a new
scoring weight. The demo workbook is built by code from one roster definition
and served with dates relative to today.

**Tech Stack:** TypeScript (strict), Next.js 16 App Router, Drizzle +
better-sqlite3, Vitest, xlsx.

**Spec:** `docs/superpowers/specs/2026-11-14-stage1-role-and-unit-foundations-design.md`
(section 7.4, the sample-workbook bullet of 7.6 moved forward from Plan 3 at
the founder's request on 2026-11-15, and the "Done means" items about
generation in section 11). Read it and Plan 1
(`docs/superpowers/plans/2026-11-14-stage1-plan1-truth-first.md`) before any
task.

**Branch:** continue on `stage1/truth-first` (head `4078cf0` or later). Plans
1 and 2 merge together.

## Global Constraints

- Never commit to `main`. Do not merge, push or deploy; the founder decides.
- Every commit passes the gate (`npm run verify`): all tests, `tsc` errors
  ≤ 22 (may never rise), staged files prettier-clean. Task 0 makes the
  pre-commit hook executable so the gate runs by itself; until that lands, run
  it by hand after `git add`.
- Never run prettier repo-wide. A file that is not prettier-clean is
  reformatted in a formatting-only commit before its logic changes (Task 0
  does this for every file this plan names).
- Shell output is filtered by the `rtk` hook; use `rtk proxy <cmd>` for raw
  output.
- Never touch `cah-scheduler.db` in the repo root from tests or scripts; use
  the scratch-database pattern (`src/__tests__/staffing/readers-agree.test.ts`).
- Need is computed only through `shiftNeed` / `needForShiftRow`; coverage only
  through `computeCoverage`; charge and supervisor only through `canBeCharge`
  / `canSupervise`. No inline copies.
- **No new scoring weight and no change to any existing weight value.** Role
  preference is a candidate tier. (Spec 7.4 says "one new soft weight"; the
  tiers make it redundant, and the June findings show this engine degrades as
  scoring terms are added. Recorded as a decision in Task 9.)
- Nothing new inside the local-search or sweep inner loops beyond the
  role-safety check in Task 4, and that check must be skipped when the two
  people have the same role.
- The existing hard tier that keeps charge-qualified nurses out of non-charge
  places stays as it is (Stage 2 problem). If it leaves an RN place unfilled
  that the repair pass cannot fix, report it; do not redesign it here.
- Generation of one 6-week unit must take no more than about twice as long as
  on `4078cf0` (Task 5 measures it).
- Existing tests change only where this plan changes the behavior they pin;
  say why in the commit message.
- Stored roles are `RN | LPN | CNA`; "LVN" is the display label, through
  `roleLabel`.
- One `CHANGELOG.md` entry, `v1.13.0`, created in Task 2 and extended by later
  tasks.
- The demo logins depend on two staff rows: **James Wilson**
  (`james.wilson@cah.local`, full-time RN, Level 5, charge-qualified) and
  **Olivia Bennett** (`olivia.bennett@cah.local`, per-diem RN). The new sample
  roster must contain both, unchanged in those fields.

## Review Focus

Inputs the spec implies but that are easy to miss. Each has a pinned test in
the task named.

1. A roster with nobody of a needed role (no LVNs at all): spare RNs cover the
   LVN places; when no RN is spare the shift is reported short of an LVN; the
   fill loop always ends (Task 2).
2. A place nobody can fill must not stop lower places from filling: no RN
   available, but the CNA place still gets its CNA (Task 2).
3. Every exact-role candidate would go into overtime while a higher license is
   free: the higher license is used. When everyone would be in overtime, the
   exact role is used before the higher license (Task 2).
4. A swap between two different roles on shifts that are already short: it may
   leave shortfall equal, never worse (Task 4).
5. A person whose role is unknown or blank already on a shift: counted toward
   any-role places only; generator and repair do not throw (Tasks 2, 3).

---

### Task 0: Prepare the tree

**Files:**

- Modify (mode only): `.githooks/pre-commit`
- Modify (formatting only): whichever of the files named in Tasks 1–9 are not
  prettier-clean

**Interfaces:** none.

- [ ] **Step 1: Make the gate run by itself.**

```bash
git update-index --chmod=+x .githooks/pre-commit
chmod +x .githooks/pre-commit
git commit -m "fix(hooks): make pre-commit executable so the verify gate runs on macOS and Linux"
```

Expected: the commit itself now prints the gate's three steps and
`GATE PASSED`.

- [ ] **Step 2: Find files that are not prettier-clean.** Run
      `rtk proxy npx prettier --check` on every existing file named under
      "Files" in Tasks 1–9. For each one reported, run
      `rtk proxy npx prettier --write <file>`.
- [ ] **Step 3: Commit the formatting on its own** (skip if nothing changed):

```bash
git commit -am "style: prettier-format files touched by Stage 1 Plan 2 (no logic change)"
```

- [ ] **Step 4: Record the timing baseline.** Run
      `rtk proxy npx vitest run src/__tests__/integration/mixed-roster-generation.test.ts`
      and copy the `[scheduler] … total: Nms` line from its output into the
      hand-back. Task 5 compares against it.

---

### Task 1: Places — which place is next and who may fill it

**Files:**

- Create: `src/lib/staffing/places.ts`
- Test: `src/__tests__/staffing/places.test.ts`

**Interfaces:**

- Consumes: `RoleCounts`, `computeCoverage` (`coverage.ts`), `ShiftNeed`
  (`need.ts`).
- Produces:

```ts
export type PlaceKind = "rn" | "lvn" | "cna" | "anyRole";
/** RN 3, LPN 2, CNA 1, anything else 0. */
export function roleRank(role: string): number;
/** Highest short place first: rn, lvn, cna, anyRole. null when nothing is short. */
export function nextShortPlace(
  short: RoleCounts,
  skip?: ReadonlySet<PlaceKind>,
): PlaceKind | null;
/** rn: RN. lvn: RN or LPN. cna: RN, LPN or CNA. anyRole: anyone, unknown roles included. */
export function canFillPlace(role: string, place: PlaceKind): boolean;
/** License steps above what the place needs. rn/lvn/cna: roleRank(role) − rank of the place
 *  (never negative). anyRole: max(0, roleRank(role) − 1), so a CNA is the cheapest fit. */
export function overRank(role: string, place: PlaceKind): number;
/** true when shortTotal for `after` is greater than for `before`. */
export function worsensShortfall(
  before: readonly string[],
  after: readonly string[],
  need: ShiftNeed,
): boolean;
```

- [ ] **Step 1: Write the failing tests.**

| Test name                                              | Call                                                                                    | Expect                  |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------- | ----------------------- |
| role ranks                                             | `roleRank("RN")`, `("LPN")`, `("CNA")`, `("TECH")`, `("")`                              | 3, 2, 1, 0, 0           |
| highest short place first                              | `nextShortPlace({ rn: 1, lvn: 1, cna: 0, anyRole: 2 })`                                 | `"rn"`                  |
| skips places marked unfillable                         | same counts, `skip = new Set(["rn"])`                                                   | `"lvn"`                 |
| nothing short                                          | `nextShortPlace({ rn: 0, lvn: 0, cna: 0, anyRole: 0 })`                                 | `null`                  |
| everything short is skipped                            | `{ rn: 1, lvn: 0, cna: 0, anyRole: 0 }`, skip `["rn"]`                                  | `null`                  |
| only an RN fills an RN place                           | `canFillPlace` for RN, LPN, CNA on `"rn"`                                               | true, false, false      |
| RN and LVN fill an LVN place                           | on `"lvn"`                                                                              | true, true, false       |
| anyone licensed fills a CNA place, not an unknown role | RN, LPN, CNA, "TECH" on `"cna"`                                                         | true, true, true, false |
| any-role takes anyone                                  | "TECH", "" on `"anyRole"`                                                               | true, true              |
| over-rank                                              | `overRank("RN","cna")`, `("LPN","cna")`, `("CNA","cna")`, `("RN","lvn")`, `("RN","rn")` | 2, 1, 0, 1, 0           |
| any-role prefers the lowest license                    | `overRank("CNA","anyRole")`, `("LPN","anyRole")`, `("RN","anyRole")`, `("","anyRole")`  | 0, 1, 2, 0              |
| swapping an RN out for a CNA worsens a 2-RN shift      | `worsensShortfall(["RN","RN","CNA"], ["RN","CNA","CNA"], need(2,0,1))`                  | true                    |
| swapping within a role never worsens                   | `(["RN","RN","CNA"], ["RN","RN","CNA"], need(2,0,1))`                                   | false                   |
| equal shortfall is not worse                           | `(["RN","CNA"], ["CNA","RN"], need(2,0,1))`                                             | false                   |
| an RN replacing a CNA does not worsen                  | `(["RN","RN","CNA"], ["RN","RN","RN"], need(2,0,1))`                                    | false                   |

`need(rn, lvn, cna, anyRole = 0)` is the helper from
`src/__tests__/staffing/coverage.test.ts`; copy it.

- [ ] **Step 2: Run to verify they fail.**
      `rtk proxy npx vitest run src/__tests__/staffing/places.test.ts` → FAIL,
      module not found.
- [ ] **Step 3: Implement `places.ts`.** Pure; imports only from
      `./coverage` and the `ShiftNeed` type.
- [ ] **Step 4: Run to verify they pass** (15 tests).
- [ ] **Step 5: Commit**

```bash
git add src/lib/staffing/places.ts src/__tests__/staffing/places.test.ts
git commit -m "feat(staffing): places — which place is short next and who may fill it"
```

---

### Task 2: The greedy pass fills by role

**Files:**

- Modify: `src/lib/engine/scheduler/greedy.ts` (the "Pass 2: Fill remaining
  staff slots" loop and the "Record understaffing" block; Pass 1 and Pass 1.5
  are not changed)
- Modify: `src/lib/engine/scheduler/types.ts` (`UnderstaffedShift`)
- Modify: `src/__tests__/scheduler/greedy.test.ts`
- Modify: `CHANGELOG.md`, `package.json` (version `1.13.0`)

**Interfaces:**

- Consumes: `shiftNeed`, `computeCoverage`, `formatCounts`, and Task 1's
  `nextShortPlace`, `canFillPlace`, `overRank`.
- Produces:
  - `UnderstaffedShift` gains `shortByRole?: string` (for example
    `"1 RN, 1 LVN"`, from `formatCounts(coverage.short)`). `required` is
    `need.total`; `assigned` is the number of people on the shift.
  - The fill loop for one shift, after Pass 1 and Pass 1.5:

    1. `need = shiftNeed(shift, { unitConfig: context.unitConfig })`.
    2. Repeat: `coverage = computeCoverage(roles on the shift, need)`;
       `place = nextShortPlace(coverage.short, unfillable)`; stop when `null`.
    3. Candidates: active staff not on the shift, not charge-protected (the
       existing look-ahead, unchanged), passing `passesHardRules`, and
       `canFillPlace(role, place)`.
    4. No candidates: add `place` to `unfillable`, record reasons (the
       existing `collectRejectionReasonsSummary`, restricted to staff whose
       role can fill the place, each prefixed with the place label, for
       example `"RN: on approved leave"`), and continue with the next place.
    5. Choose the pool, first non-empty wins:
       a. no overtime and `overRank === 0`;
       b. no overtime, lowest `overRank` present;
       c. overtime and `overRank === 0`;
       d. overtime, lowest `overRank` present.
       "No overtime" is the existing test: weekly hours + this shift ≤ 40.
    6. Within the pool apply the existing charge-distribution preference, then
       the existing `pickBest`. Assign; the draft's `isChargeNurse` is false.
    7. Safety stop: at most `need.total + 4` assignments in this loop.

  - A shift is recorded in `understaffed` when `coverage.shortTotal > 0` or a
    required charge nurse is missing.

- [ ] **Step 1: Write the failing tests** in `greedy.test.ts` (use the file's
      existing context builders; give shifts `need` through `makeNeed`, and
      staff explicit roles):

| Test name                                                         | Setup                                                                                                                                                                                      | Expect                                                                                                                                            |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| fills the grid by role                                            | one day shift, `need` 2 RN + 1 LVN + 1 CNA, no charge; staff 3 RN, 2 LPN, 3 CNA                                                                                                            | roles on the shift are exactly 2 RN, 1 LPN, 1 CNA; `understaffed` empty                                                                           |
| an RN covers the LVN place when there is no LVN                   | same need; staff 4 RN, 0 LPN, 2 CNA                                                                                                                                                        | 3 RN + 1 CNA on the shift; `understaffed` empty                                                                                                   |
| reports the role it could not fill, and still fills the rest      | same need; staff 1 RN, 1 LPN, 2 CNA                                                                                                                                                        | 1 RN, 1 LPN, 1 CNA on the shift; one `understaffed` entry with `shortByRole: "1 RN"`, `required: 4`, `assigned: 3`, and a reason starting `"RN:"` |
| a CNA is never placed in an RN place                              | need 2 RN; staff 1 RN, 5 CNA                                                                                                                                                               | 1 person on the shift, an RN; `shortByRole: "1 RN"`                                                                                               |
| exact role in overtime loses to a higher license without overtime | need 0 RN + 0 LVN + 1 CNA; the only CNA already holds 36 h that week (seed three prior 12 h assignments in the same week through `priorAssignments` or extra shifts); one RN with no hours | the RN is assigned                                                                                                                                |
| when everyone is in overtime the exact role is used               | same, but the RN also holds 36 h                                                                                                                                                           | the CNA is assigned                                                                                                                               |
| any-role places take the lowest license                           | need 1 RN + 1 any-role; staff 2 RN, 1 CNA                                                                                                                                                  | 1 RN + 1 CNA on the shift                                                                                                                         |
| an unknown role fills only an any-role place                      | need 1 RN + 1 any-role; staff 1 RN, 1 with role `""`                                                                                                                                       | both assigned; with need 2 RN the blank-role person is not assigned                                                                               |
| no LVNs and no spare RN ends and reports                          | need 1 RN + 1 LVN; staff 1 RN                                                                                                                                                              | 1 assigned; `shortByRole: "1 LVN"`                                                                                                                |

- [ ] **Step 2: Run to verify they fail.**
      `rtk proxy npx vitest run src/__tests__/scheduler/greedy.test.ts`
- [ ] **Step 3: Rewrite the loop** as specified. Keep the charge-protection
      look-ahead code as it is, computed once per place.
- [ ] **Step 4: Run the whole suite.** `rtk proxy npx vitest run`. An existing
      scheduler test that fails must be one that pinned headcount filling;
      update it and name it in the commit. Anything else: stop and report.
- [ ] **Step 5: Changelog and version** (`v1.13.0` entry; this task's bullet).
- [ ] **Step 6: Commit**

```bash
git add src/lib/engine/scheduler/greedy.ts src/lib/engine/scheduler/types.ts src/__tests__/scheduler/greedy.test.ts CHANGELOG.md package.json
git commit -m "feat(engine): greedy pass fills each shift by role, highest short place first (v1.13.0)"
```

---

### Task 3: The repair pass works on shortfall by role

**Files:**

- Modify: `src/lib/engine/scheduler/repair.ts`
- Modify: `src/__tests__/scheduler/repair.test.ts`
- Modify: `CHANGELOG.md`

**Interfaces:**

- Consumes: Tasks 1–2.
- Produces:
  - `findViolations` reports `short: RoleCounts` (from `computeCoverage`)
    in place of the headcount `shortfall`.
  - Step 3 of each pass ("fill understaffed slots") becomes, for each short
    place, highest first:
    1. **Direct:** assign an eligible person not on the shift who
       `canFillPlace`, preferring `overRank === 0`, then the least loaded
       (`pickLeastLoaded`).
    2. **Release** (only for `rn` and `lvn` places, when Direct fails): find a
       person P on another shift Y who can fill the place, such that
       (a) P passes hard rules for the short shift once removed from Y,
       (b) Y can be back-filled by an eligible person B not on Y, and
       (c) with P removed and B added, `worsensShortfall(Y before, Y after,
need of Y)` is false, Y keeps a valid charge if it requires one, and Y
       (if ICU/ER and staffed) keeps someone who `canSupervise`.
       Commit P's move and B's back-fill together. If (b) or (c) cannot be
       met, do not move P.
  - The final `understaffed` list is rebuilt by role: an entry for every
    shift with `shortTotal > 0`, with a missing valid charge, or (ICU/ER,
    staffed) with nobody who `canSupervise`. Entries carry `shortByRole` when
    a role is short and one of these reasons:
    `"genuine shortage — no eligible staff available after repair"`,
    `"no eligible charge nurse"`, `"no RN Level 4+ supervisor"`.

- [ ] **Step 1: Write the failing tests** (in `repair.test.ts`, calling
      `repairHardViolations` on hand-built results):

| Test name                                             | Setup                                                                                         | Expect                                             |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| fills a short RN place with a free RN                 | shift A need 2 RN, has 1 RN; one free RN, one free CNA                                        | A has 2 RN; `understaffed` empty                   |
| does not fill an RN place with a CNA                  | same, but only a free CNA                                                                     | A still has 1 RN; entry with `shortByRole: "1 RN"` |
| releases an RN who is covering a CNA place elsewhere  | A (day 1) need 2 RN, has 1 RN; Y (day 3) need 1 RN + 1 CNA, has RN + RN; one free CNA         | A has 2 RN; Y has RN + CNA; `understaffed` empty   |
| does not release when the donor cannot be back-filled | same, no free CNA                                                                             | A unchanged, Y unchanged, entry for A              |
| does not release the donor's only supervisor          | Y is an ICU shift holding RN Level 4 + RN Level 3, the Level 4 is the only one who can fill A | Y unchanged                                        |
| reports a staffed ICU shift with no supervisor        | ICU shift with two RN Level 3, need 2 RN, nobody Level 4+ exists                              | entry with reason `"no RN Level 4+ supervisor"`    |
| a blank-role person on a shift does not throw         | shift need 1 RN + 1 any-role, has a person with role `""`                                     | no throw; entry `shortByRole: "1 RN"`              |

- [ ] **Step 2: Run to verify they fail.**
- [ ] **Step 3: Implement.** The charge and supervisor repair steps (1 and 2
      of each pass) keep their current behavior.
- [ ] **Step 4: Run** `rtk proxy npx vitest run`. All pass.
- [ ] **Step 5: Changelog bullet, then commit**

```bash
git add src/lib/engine/scheduler/repair.ts src/__tests__/scheduler/repair.test.ts CHANGELOG.md
git commit -m "feat(engine): repair pass fills shortfall by role and releases over-qualified cover"
```

---

### Task 4: Swaps and replacements never make a shortfall worse

**Files:**

- Modify: `src/lib/engine/scheduler/local-search.ts` (`isSwapValid`; the
  replacement pass inside `overtimeReductionSweep`)
- Modify: `src/__tests__/scheduler/local-search.test.ts`
- Modify: `CHANGELOG.md`

**Interfaces:**

- Consumes: `worsensShortfall` (Task 1), `shiftNeed`.
- Produces:
  - `isSwapValid`: when `staffA.role !== staffB.role`, the swap is invalid if
    it `worsensShortfall` on shift A (A's person leaves, B's person arrives) or
    on shift B. When the roles are equal, no coverage is computed.
  - Replacement pass: when the replacement's role differs from the replaced
    person's, skip the candidate if it `worsensShortfall` on that shift.
  - `weekendRedistributionSweep` inherits the rule through `isSwapValid`.

- [ ] **Step 1: Write the failing tests:**

| Test name                                                           | Setup                                                                                                                            | Expect                                                    |
| ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| an RN and a CNA cannot swap when it shorts the RN's shift           | shift A need 2 RN + 1 CNA holds RN, RN, CNA; shift B (another day) need 2 RN + 1 CNA holds RN, RN, CNA; swap A's RN with B's CNA | `isSwapValid` false                                       |
| different roles may swap when neither shift gets worse              | A need 1 RN + 1 CNA holds RN, RN (one covering); B need 1 RN + 1 CNA holds RN, CNA; swap A's covering RN with B's CNA            | true                                                      |
| already-short shifts may trade equal shortfall                      | A need 2 RN holds RN, CNA (short 1); B need 2 RN holds RN, CNA (short 1); swap A's CNA with B's CNA                              | true (same role) and swap A's RN with B's CNA → false     |
| same-role swap does not consult coverage                            | spy on `computeCoverage` (vi.spyOn on the module) during an RN-for-RN swap                                                       | not called                                                |
| the overtime sweep does not replace an RN with a CNA in an RN place | one RN in overtime on a shift need 2 RN holding RN, RN; only a CNA is free                                                       | after `overtimeReductionSweep` the shift still holds 2 RN |

- [ ] **Step 2: Run to verify they fail.**
- [ ] **Step 3: Implement** the two guards. Roles of the people on a shift
      come from `currentState.getShiftAssignments(shiftId)` and
      `context.staffMap`.
- [ ] **Step 4: Run** `rtk proxy npx vitest run`. All pass.
- [ ] **Step 5: Changelog bullet, then commit**

```bash
git add src/lib/engine/scheduler/local-search.ts src/__tests__/scheduler/local-search.test.ts CHANGELOG.md
git commit -m "feat(engine): swaps and overtime replacements never worsen a shift's role shortfall"
```

---

### Task 5: Generator and checker agree — end to end, with a fixed seed

**Files:**

- Modify: `src/lib/engine/scheduler/runner.ts` (`runGenerationJob` signature;
  the `warnings` it stores)
- Modify: `src/__tests__/integration/mixed-roster-generation.test.ts`
- Modify: `CHANGELOG.md`

**Interfaces:**

- Produces:
  - `runGenerationJob(jobId: string, scheduleId: string, opts?: { seed?:
number }): Promise<void>`. When `opts.seed` is given it is used as the base
    seed; otherwise today's clock-based seed. The route that calls it is not
    changed.
  - The job's `warnings` entries carry `shortByRole` when present.

- [ ] **Step 1: Add the `opts` parameter** to `runGenerationJob` and pass
      `shortByRole` through to the stored `warnings`. No behavior changes when
      `opts` is absent.
- [ ] **Step 2: Rewrite the test file** around one helper that builds the
      scratch hospital (unit Med-Surg, floors 3/3, green band 2 RN + 1 LPN +
      1 CNA, Day and Night definitions with charge required, a 14-day
      schedule, the `min-staff`, `charge-nurse` and `level2-supervision` rule
      rows) from a roster argument, runs `runGenerationJob(job, schedule, {
seed })`, and returns the job warnings, the Balanced scenario, the
      checker result and the assignments with roles. Three rosters, each run
      with seeds 1, 2 and 3:

| Roster               | Staff (all full-time 1.0, home Med-Surg)                                                                | Expect, for every seed                                                                                                                                                                                                                                                                                                     |
| -------------------- | ------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| enough of every role | 12 RN (2 Level 5 charge-qualified, 4 Level 4 charge-qualified, 6 Level 3), 6 LPN Level 3, 6 CNA Level 2 | zero `min-staff`, `charge-nurse` and `level2-supervision` violations; job warnings empty; Balanced description ends "Full coverage achieved."; every shift holds exactly 4 people and at least 2 RNs; at least 90% of shifts hold exactly 2 RN, 1 LPN, 1 CNA                                                               |
| no LVNs, spare RNs   | 17 RN (the same six charge-qualified), 0 LPN, 6 CNA                                                     | zero staffing violations; job warnings empty; at least one shift holds 3 RNs                                                                                                                                                                                                                                               |
| short of RNs         | 5 RN (2 Level 5 charge-qualified, 3 Level 3), 6 LPN, 6 CNA                                              | at least one `min-staff` violation, and every `min-staff` description contains "RN"; the set of shift ids in job warnings equals the set of shift ids with a `min-staff`, `charge-nurse` or `level2-supervision` violation; on every shift at most 2 people are not RNs (nobody without an RN license sits in an RN place) |

Keep the Plan 1 assertions that still apply (no charge flag on anyone who
fails `canBeCharge`; the card wording matches the checker's count).

- [ ] **Step 3: Run** the file, then the whole suite. Expected: all pass,
      because Tasks 2–4 are in place.
- [ ] **Step 4: Prove the test bites.** Temporarily make `canFillPlace`
      return `true` for every role, run this file, and confirm that the
      "enough of every role" and "short of RNs" rosters fail. Restore
      `canFillPlace` and re-run to green. Record both runs in the hand-back.
      Do not commit the temporary change.
- [ ] **Step 5: Timing.** From this test's output copy the
      `[scheduler] … total: Nms` line for the "enough of every role" roster,
      seed 1, into the hand-back next to Task 0's baseline. If it is more than
      twice the baseline, stop and report with both lines.
- [ ] **Step 6: Changelog bullet, then commit**

```bash
git add src/lib/engine/scheduler/runner.ts src/__tests__/integration/mixed-roster-generation.test.ts CHANGELOG.md
git commit -m "test(engine): generator and checker agree on mixed rosters with fixed seeds; seed option on the job runner"
```

---

### Task 6: Loose ends carried from Plan 1's review

**Files:**

- Modify: `src/lib/engine/scheduler/scoring.ts` (the "Level 4+ when a Level 2
  is already on an ICU/ER shift" incentive, ~line 218)
- Modify: `src/app/api/scenarios/[id]/route.ts` (the insert of
  `snap.isChargeNurse`, ~line 76)
- Modify: `src/lib/audit/staffing-context.ts` (remove the unreachable
  "N short of requirement" branch)
- Modify: `src/__tests__/helpers/context.ts` (`makeNeed`)
- Modify: `src/__tests__/scheduler/scoring.test.ts`,
  `src/__tests__/staffing/readers-agree.test.ts`,
  `src/__tests__/staffing/charge-writes.test.ts`
- Modify: `CHANGELOG.md`

**Interfaces:**

- Produces:
  - `scoring.ts`: the incentive applies only when `canSupervise(staffInfo)`
    (an RN at Level 4+), not to any staff member at Level 4+. The coefficient
    and weight are unchanged.
  - Scenario apply stores `isChargeNurse: snap.isChargeNurse &&
canBeCharge(staffRow)` (load each snapshot's staff once, before the
    transaction).
  - `makeNeed(rn, lvn, cna, anyRole = 0, typed?: boolean)`: `typed` defaults
    to `rn + lvn + cna > 0`.

- [ ] **Step 1: Write the failing tests:**
  - scoring: an LPN Level 4 candidate gets no supervisor incentive on an ICU
    shift holding an RN Level 2 (its penalty equals the same candidate's
    penalty with the Level 2 absent); an RN Level 4 still gets it (penalty
    lower by `weights.skillMix * 0.6`).
  - charge-writes: applying a saved scenario whose snapshot flags a person who
    no longer satisfies `canBeCharge` (set `isChargeNurseQualified` false
    after saving) stores `isChargeNurse = false` for that row.
  - readers-agree: on the existing fixture with the cancelled CNA, assert
    `dayShift.coverage.surplus === 1`.
  - context helper: `makeNeed(2, 1, 1, 1).typed === true`,
    `makeNeed(0, 0, 0, 3).typed === false`.
- [ ] **Step 2: Run to verify they fail** (the surplus assertion may already
      pass; say so).
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `rtk proxy npx vitest run`. All pass.
- [ ] **Step 5: Changelog bullet, then commit**

```bash
git add src/lib src/app/api/scenarios src/__tests__ CHANGELOG.md
git commit -m "fix: supervisor incentive counts RNs only; charge flag checked when a variant is applied; small cleanups"
```

---

### Task 7: What the manager sees when a role cannot be filled

**Files:**

- Modify: `src/app/scenarios/page.tsx` (the "could not be fully staffed"
  list, ~lines 392–406, and its `warnings` type ~line 47)
- Modify: `src/app/schedule/[id]/page.tsx` (the Publish lock text, ~lines
  527 and 570)
- Modify: `docs/09-using-the-app.md`, `CHANGELOG.md`

**Interfaces:**

- Consumes: `shortByRole` on job warnings (Task 5).
- Produces:
  - Each warning line reads
    `${date} ${shiftType} (${unit}): short ${shortByRole}` when `shortByRole`
    is present, followed by the reasons as today; the old
    `${assigned}/${required} filled` form stays for entries without it.
  - Under the locked Publish button, when any compliance issue is a
    "Minimum Staff Per Shift" issue, one extra line:
    `Short of a role? Assign a nurse of that role, a per-diem or agency nurse, or a higher license to cover.`
    The tooltip keeps its count.

- [ ] **Step 1: Apply both changes.** No role arithmetic in the page.
- [ ] **Step 2: Update `docs/09`** (Schedule Variants and Schedule sections).
- [ ] **Step 3: Run** `rtk proxy npx vitest run` and `npm run lint` (no new
      errors in the two pages).
- [ ] **Step 4: Changelog bullet, then commit**

```bash
git add src/app/scenarios/page.tsx "src/app/schedule/[id]/page.tsx" docs/09-using-the-app.md CHANGELOG.md
git commit -m "feat(ui): unfilled places are named by role; publish lock says what to do"
```

The controller checks both screens in the running app after this task
(generate on a roster short of RNs; confirm the two texts).

---

### Task 8: A demo workbook that fills

**Files:**

- Create: `src/lib/demo/sample-hospital.ts`
- Create: `scripts/build-sample-workbook.ts`
- Modify: `src/app/api/import/route.ts` (`GET`, the empty-database branch)
- Replace: `public/sample-hospital-data.xlsx` (regenerated snapshot)
- Move: the current `public/sample-hospital-data.xlsx` to
  `src/__tests__/fixtures/icu-sample-v1.11.xlsx` (before replacing it)
- Modify: `src/components/staff/staff-table.tsx`,
  `src/components/staff/staff-detail-dialog.tsx` (the label "ICU Level")
- Test: `src/__tests__/integration/sample-workbook.test.ts`
- Modify: `docs/DEMO-SETUP.md`, `docs/09-using-the-app.md`, `CHANGELOG.md`

**Interfaces:**

- Produces:

```ts
// src/lib/demo/sample-hospital.ts — pure: no @/db import
/** The demo hospital as an .xlsx buffer in the import template's layout, with
 *  leave and holiday dates placed relative to `today`. */
export function buildSampleWorkbook(today: Date): Buffer;
```

- `GET /api/import` with no staff in the database returns
  `buildSampleWorkbook(new Date())` (same headers and filename as today).
- `npx tsx scripts/build-sample-workbook.ts` writes
  `public/sample-hospital-data.xlsx` from `buildSampleWorkbook(new Date())`.
- The on-screen label "ICU Level" becomes "Level" in the two components (the
  tooltip text is unchanged).

The hospital (binding numbers; fictional names are the builder's choice,
except the two demo logins):

- **Units sheet:** one unit, `Med-Surg`, description "Medical-Surgical and
  Swing Bed, 21 beds", Min Staff Day 3, Min Staff Night 3, weekend target 3,
  holidays 1.
- **Census Bands sheet** (header "Required LVNs"), unit Med-Surg, ratio "6:1":

  | Name            | Color  | Patients | RNs | LVNs | CNAs |
  | --------------- | ------ | -------- | --- | ---- | ---- |
  | Low Census      | blue   | 1–5      | 1   | 1    | 1    |
  | Normal Census   | green  | 6–12     | 2   | 1    | 1    |
  | High Census     | yellow | 13–18    | 3   | 1    | 2    |
  | Critical Census | red    | 19–21    | 3   | 2    | 2    |

- **Staff sheet, 36 people, Home Unit Med-Surg for everyone** (so the import
  shows no warnings), Role column using `LVN`:

  | Role | Employment | FTE | Count | Levels and notes                                                                                                |
  | ---- | ---------- | --- | ----- | --------------------------------------------------------------------------------------------------------------- |
  | RN   | full_time  | 0.9 | 11    | 2 at Level 5 charge-qualified (one is James Wilson, prefers night), 4 at Level 4 charge-qualified, 5 at Level 3 |
  | RN   | part_time  | 0.6 | 2     | Level 3                                                                                                         |
  | RN   | float      | 0.9 | 2     | one Level 4 charge-qualified, one Level 3                                                                       |
  | RN   | per_diem   | 0   | 3     | Level 3 (one is Olivia Bennett); PRN Available Days filled                                                      |
  | RN   | agency     | 0   | 2     | Level 3                                                                                                         |
  | LVN  | full_time  | 0.9 | 5     | Level 3                                                                                                         |
  | LVN  | part_time  | 0.6 | 1     | Level 2                                                                                                         |
  | LVN  | per_diem   | 0   | 1     | Level 3; PRN Available Days filled                                                                              |
  | CNA  | full_time  | 0.9 | 5     | Level 2                                                                                                         |
  | CNA  | part_time  | 0.6 | 1     | Level 2                                                                                                         |
  | CNA  | per_diem   | 0   | 1     | Level 2; PRN Available Days filled                                                                              |
  | CNA  | agency     | 0   | 1     | Level 2                                                                                                         |
  | CNA  | float      | 0.9 | 1     | Level 2                                                                                                         |

  Preferred Shift: split each role roughly half day, half night, with a few
  "any". Preferred Days Off: varied, never the same day for more than three
  people of one role. Max Hours Per Week 40, Max Consecutive Days 3. One
  full-time RN is Weekend Exempt. No Level 1 staff. Per-diem availability:
  each per-diem lists three weekdays, and between them all seven days are
  covered.

- **Staff Leave sheet**, dates as offsets from `today`:
  approved vacation for one full-time Level 3 RN, days +9 to +13; approved
  sick leave for one full-time CNA, days +3 to +4; **pending** vacation for
  one full-time LVN, days +20 to +22; pending personal leave for one Level 4
  charge-qualified RN, day +16.
- **Holidays sheet:** every `getStandardHolidays(year)` entry for `today`'s
  year and the next
  (`src/lib/holidays/standard-holidays.ts`).

- [ ] **Step 1: Move the old sample** to
      `src/__tests__/fixtures/icu-sample-v1.11.xlsx` with `git mv`, and point
      any test that read it from `public/` at the new path.
- [ ] **Step 2: Write the failing test** `sample-workbook.test.ts` (scratch
      database; fixed `today = new Date("2026-11-16T12:00:00Z")`):
  1. `parseExcelFile(buildSampleWorkbook(today))` has no errors and no
     warnings; 36 staff; role counts 20 RN, 7 LPN, 9 CNA; James Wilson and
     Olivia Bennett present with the fields named in Global Constraints.
  2. Import it through the import route into the scratch database; create a
     6-week Med-Surg schedule starting 2026-11-23; for seeds 1, 2 and 3 run
     `runGenerationJob(job, schedule, { seed })` and assert each time: zero
     `min-staff`, `charge-nurse` and `level2-supervision` violations; job
     warnings empty; no assignment belongs to an agency staff member.
  3. On the seed-1 schedule, `getEscalationOptions(shiftId, staffId)` for a
     charge-flagged assignment on a day shift in the second week returns at
     least 3 candidates with `isEligible === true`, every one satisfying
     `canBeCharge`; and for an LPN's assignment in the second week returns at
     least 2 eligible candidates.
  4. The Staff sheet of the committed `public/sample-hospital-data.xlsx`
     equals the Staff sheet of `buildSampleWorkbook(today)` row for row (so
     the snapshot cannot drift from the code).
  5. Leave rows: the pending LVN vacation starts 20 days after `today`.
  6. The old ICU sample (`src/__tests__/fixtures/icu-sample-v1.11.xlsx`),
     imported into a fresh scratch database and generated for 6 weeks with
     seed 1: the set of shift ids in job warnings equals the set of shift ids
     with a `min-staff`, `charge-nurse` or `level2-supervision` violation, and
     every normal-census shift either holds 4 RNs or appears in the warnings
     with a `shortByRole` that names RN.
- [ ] **Step 3: Run to verify it fails** (module not found).
- [ ] **Step 4: Implement** `sample-hospital.ts`, the script, and the route
      change; run the script; change the two labels.
- [ ] **Step 5: Run the test.** If assertion 2 fails for a seed (a shortfall
      or an agency assignment), the roster is too tight for the generator as
      it stands: add full-time staff of the short role (at most 3 RN, 1 LVN,
      1 CNA above the table) and say so in the hand-back. Do not change engine
      code in this task. If it still fails, stop and report the checker's
      messages.
- [ ] **Step 6: Run** `rtk proxy npx vitest run`. All pass.
- [ ] **Step 7: Docs** (`docs/DEMO-SETUP.md`: what the sample contains, that
      dates follow today, how to regenerate the snapshot; `docs/09` import
      section), changelog bullet, then commit

```bash
git add src/lib/demo scripts/build-sample-workbook.ts src/app/api/import/route.ts public/sample-hospital-data.xlsx src/__tests__ src/components/staff docs CHANGELOG.md
git commit -m "feat(demo): Texas-style Med-Surg sample workbook, built from code, with dates relative to today"
```

The controller then walks the demo in the running app: empty database,
download the sample, import, create a schedule, generate, publish, log a
callout on a charge nurse, approve the pending LVN leave, and records what it
saw in the ledger.

---

### Task 9: Rules documentation and decision log

**Files:**

- Modify: `RULES_SPECIFICATION.md` (§12 Scheduling Algorithm: the fill order
  and candidate tiers, the repair-by-role step and release rule, the swap and
  replacement guard; §3.1 and §3.8 where they say what the generator does;
  version 1.7.0 → 1.8.0 with one changelog row)
- Modify: `docs/11-generating-schedules.md` (replace the "What changed in
  version 1.12" caveat: the generator now fills by role; explain "covered by a
  higher license" and what a named shortfall means), `docs/05-scheduling-rules.md`
- Modify: `docs/ARCHITECTURE.md` (Scheduling engine and Staffing sections),
  `docs/DECISIONS.md`, `docs/KNOWN-TRAPS.md`, `CLAUDE.md` (version line),
  `CHANGELOG.md`
- Modify: `docs/superpowers/plans/2026-06-13-PROJECT-OPTIMUS-cpsat-engine.md`
  (the MOSAIC paragraph: generator part done on the branch)

**Interfaces:** none. Each statement must be true of the code at the head of
this plan; nothing planned is described as existing.

- `docs/DECISIONS.md`, dated entries: (a) role preference in the generator is
  a candidate tier, not a scoring weight, departing from the wording of spec
  7.4, and why; (b) the repair pass only releases over-qualified cover when
  the donor shift can be back-filled; (c) the demo workbook is built from code
  and served with dates relative to today.
- `docs/KNOWN-TRAPS.md`: the role-safety check in `isSwapValid` is skipped for
  same-role swaps on purpose (hot path); `runGenerationJob` takes a seed for
  tests, production still seeds from the clock; regenerate
  `public/sample-hospital-data.xlsx` with the script after changing the
  roster, or the snapshot test fails.

- [ ] **Step 1: Write the documentation changes.**
- [ ] **Step 2: Format only these files.**
- [ ] **Step 3: Commit**

```bash
git add RULES_SPECIFICATION.md docs CLAUDE.md CHANGELOG.md
VERIFY_SKIP_TESTS=1 git commit -m "docs: generator by role - rules spec, guides, decisions, traps (v1.13.0)"
```

---

## After the last task

- [ ] Run `npm run verify` and `npm run ground-truth`; paste both outputs into
      the hand-back, with the two timing lines from Tasks 0 and 5.
- [ ] Do not merge and do not deploy. Report: commit list, test count, `tsc`
      error count, the demo walk-through observations, and any roster
      adjustment made in Task 8.
- [ ] Plans 1 and 2 are then ready to merge together, on the founder's word.
      Plan 3 (every unit set up) is written next.
