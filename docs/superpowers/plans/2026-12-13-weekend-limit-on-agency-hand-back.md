# Weekend Limit on Agency Hand-back Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Under the fairness cost policy, a staff nurse is not handed an agency nurse's weekend shift when that would give her more weekends in a row than the unit's maximum; the booking stays with agency unless another staff nurse can take it inside the limit.

**Architecture:** One pure yes/no function in a new module. The two steps that hand an agency booking to staff (the agency part of `relieveOvertime`, and `replaceAgencyShifts`) call it as one more taker condition. Nothing else in schedule building, the fairness order, the pool or the picks changes.

**Tech Stack:** Next.js 16, TypeScript strict, Drizzle + better-sqlite3 (sync), Vitest. `npm run verify` is the commit gate (all tests, tsc at or under 22, prettier on staged files).

**Spec:** `docs/superpowers/specs/2026-12-13-weekend-limit-on-agency-hand-back-design.md` (read it first; this plan argues from it).

## Global Constraints

- The rule applies only when `weights.costPolicy === "fairness"`. Builds under `"balanced"` and `"cost"` must be identical to today, assignment for assignment.
- The rule only ever refuses a taker. It never books agency, never moves a shift by itself, never changes coverage.
- The limit is `context.unitConfig?.maxConsecutiveWeekends ?? 2`. No new setting, no new weight, no new constant for the number.
- Saturday and Sunday of one calendar week are one weekend (`getWeekendId`, `addDays` from `src/lib/engine/scheduler/state.ts`). Weekends are read from the scheduler state (`hasWorkedDate`), which also holds the days before the period.
- An overtime move is never limited. An agency nurse's shift that is itself flagged overtime is handled as overtime: not limited, in both steps.
- Do not touch: `src/lib/scenarios/`, `runner.ts` picks and pool, `guardedFairnessSweep`, `takeFreeFairnessExchanges`, `levelling.ts`, `local-search.ts`, `scoring.ts`, `choice.ts`, swap and callout code (`src/lib/callout/`, `src/lib/coverage/`, `src/app/callouts/`, `src/app/swaps/`, `src/app/open-shifts/`).
- `PINNED_BUILDS` in `src/__tests__/integration/variants.test.ts` (default sample, Med-Surg, seed 1) must pass with no value edited. Measured: the default sample's fairness builds do not change.
- Where another test holds an exact figure of a fairness build on the short-staffed sample or the fair-hours roster and that figure moves, update it and list before and after in the report. A bound (an inequality, full coverage, no staff overtime, nothing relievable) may not be loosened: if one fails, stop and report.
- Version 1.23.1. `RULES_SPECIFICATION.md` document version one patch up, with a changelog row.
- User guides: plain words, no engine words ("pool", "baseline", "own run", "policy"), no long dashes.
- Never `git stash`; stage files by name; nothing under `.superpowers/` is committed; never read or write `cah-scheduler.db`; `--no-verify` and `VERIFY_SKIP_TESTS` are forbidden for these commits.

## Review Focus

1. A nurse who already works the Saturday is offered the Sunday of the same weekend: it adds no weekend and must not be refused, even when her run is already over the limit. Test in Task 1.
2. A run that bridges: she works the weekend before and the weekend after, and the hand-back is the one between. Both directions are counted. Test in Task 1.
3. A two-step move where the first nurse (Z) takes a weekend shift from the second (Y): Z is limited too, because the move exists only to hand back the agency booking. Test in Task 2.
4. A unit whose maximum is not 2, and a context with no unit config. Tests in Task 1.
5. The weekend before the period (held in the state as prior assignments) counts toward the run. Test in Task 2.

---

### Task 1: The condition

**Files:**

- Create: `src/lib/engine/scheduler/weekend-limit.ts`
- Test: `src/__tests__/scheduler/weekend-limit.test.ts`

**Interfaces:**

- Consumes: `CostPolicy`, `SchedulerContext` from `./types`; `SchedulerState`, `addDays`, `getWeekendId` from `./state`; `isWeekend` from `@/lib/date/week`.
- Produces:

```ts
/**
 * True when `staffId` must not be handed an agency nurse's shift on `date`:
 * the policy is "fairness", the date is a Saturday or Sunday, she does not
 * already work that weekend, and with it she would work more weekends in a
 * row than the unit's maximum.
 */
export function handBackBreaksWeekendLimit(
  policy: CostPolicy,
  staffId: string,
  date: string,
  state: Pick<SchedulerState, "hasWorkedDate">,
  context: Pick<SchedulerContext, "unitConfig">,
): boolean;
```

- [ ] **Step 1: Write the failing tests**

A fake state is enough: `{ hasWorkedDate: (id, d) => worked.has(`${id}|${d}`) }`. Calendar: 2027-01-02, 01-09, 01-16, 01-23 are Saturdays; 2027-01-03, 01-10, 01-17 are Sundays; 2027-01-06 is a Wednesday; 2026-12-26 is a Saturday. Unit config from `defaultUnitConfig` in `src/__tests__/helpers/context.ts` (maximum 2) unless stated.

```ts
it("refuses a third weekend in a row", () => {
  // worked Sat 01-02 and Sat 01-09; asked: Sat 01-16
  expect(f("fairness", "01-16", ["01-02", "01-09"])).toBe(true);
});
it("allows a run equal to the maximum", () => {
  expect(f("fairness", "01-16", ["01-09"])).toBe(false);
});
it("counts a Sunday as that weekend, and counts forward as well as back", () => {
  // worked Sun 01-03 and Sat 01-16; asked: Sat 01-09 (the one between)
  expect(f("fairness", "01-09", ["01-03", "01-16"])).toBe(true);
  // worked Sat 01-02 and Sun 01-17; asked: Sun 01-10
  expect(f("fairness", "01-10", ["01-02", "01-17"])).toBe(true);
});
it("never refuses the second day of a weekend she already works", () => {
  // worked 01-02, 01-09 and Sat 01-16; asked: Sun 01-17
  expect(f("fairness", "01-17", ["01-02", "01-09", "01-16"])).toBe(false);
});
it("never refuses a weekday", () => {
  expect(f("fairness", "01-06", ["01-02", "01-09"])).toBe(false);
});
it("never refuses under the balanced or cost policy", () => {
  expect(f("balanced", "01-16", ["01-02", "01-09"])).toBe(false);
  expect(f("cost", "01-16", ["01-02", "01-09"])).toBe(false);
});
it("uses the unit's maximum: with 3, a third weekend is allowed and a fourth is not", () => {
  expect(f("fairness", "01-16", ["01-02", "01-09"], 3)).toBe(false);
  expect(f("fairness", "01-16", ["12-26", "01-02", "01-09"], 3)).toBe(true);
});
it("defaults to 2 when the context has no unit config", () => {
  expect(
    handBackBreaksWeekendLimit(
      "fairness",
      "n1",
      "2027-01-16",
      state(["01-02", "01-09"]),
      { unitConfig: undefined },
    ),
  ).toBe(true);
});
it("another nurse's weekends do not count", () => {
  /* worked dates belong to n2; n1 asked: false */
});
```

(`f(policy, date, workedDates, max = 2)` is a local helper that fills in the year and nurse `n1`.)

- [ ] **Step 2: Run them and see them fail**

Run: `npx vitest run src/__tests__/scheduler/weekend-limit.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement `handBackBreaksWeekendLimit`**

Count back and forward from the weekend of `date` in steps of 7 days, each at most `max` steps (enough to decide), a weekend counting as worked when either of its two days is.

- [ ] **Step 4: Run them and see them pass**

Run: `npx vitest run src/__tests__/scheduler/weekend-limit.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/engine/scheduler/weekend-limit.ts src/__tests__/scheduler/weekend-limit.test.ts
git commit -m "feat(scheduler): the weekend limit for handing an agency shift to staff"
```

---

### Task 2: Both hand-back steps use it; documents; version

**Files:**

- Modify: `src/lib/engine/scheduler/overtime-relief.ts` (the agency loop in `relieveOvertime`, and `movesFor`, `oneStep`, `twoSteps`, `freeAndTake`, `takers`, `isTaker`), and its header comment
- Modify: `src/lib/engine/scheduler/agency.ts` (`replaceAgencyShifts`, the `candidates` filter), and its header comment
- Test: `src/__tests__/scheduler/overtime-relief.test.ts`, `src/__tests__/scheduler/agency.test.ts`
- Create: `src/__tests__/helpers/vacancy-roster.ts`, `src/__tests__/integration/weekend-limit.test.ts`
- Modify: `package.json`, `package-lock.json`, `CLAUDE.md` (version), `CHANGELOG.md`, `RULES_SPECIFICATION.md`, `docs/05-scheduling-rules.md`, `docs/11-generating-schedules.md`, `docs/ARCHITECTURE.md`, `docs/DECISIONS.md`, `docs/KNOWN-TRAPS.md`

**Interfaces:**

- Consumes: `handBackBreaksWeekendLimit` from Task 1.
- Produces: no new export. In `overtime-relief.ts` the taker search takes one more optional argument, a test `(s: StaffInfo, shift: ShiftInfo, state: SchedulerState) => boolean` that refuses a taker; `relieveOvertime` passes it only from its agency loop (bookings not flagged overtime), built from `weights.costPolicy`. `relievableOvertime` and the overtime loop pass none, so they behave as today.

- [ ] **Step 1: Write the failing tests for overtime relief**

New `describe("relieveOvertime: the weekend limit on an agency hand-back (fairness)")` in `overtime-relief.test.ts`, built with the file's own helpers (`makeStaff`, `makeShift`, `makeNeed`, `defaultUnitConfig`) the way the "agency booking" describe at about line 481 builds its roster. Saturdays as in Task 1.

1. An agency booking on Sat 01-16; the only possible taker works Sat 01-02 and Sat 01-09 and is under 40 hours that week. With `FAIR`: the list comes back unchanged. With `BALANCED` and with `COST_OPTIMIZED`: she takes it (today's result).
2. Same, but she works only 01-09: with `FAIR` she takes it.
3. Two possible takers, the first in staff-list order would break the limit, the second would not: with `FAIR` the second takes it.
4. Two steps: the booking is on Sat 01-16, Y can take it only after Z takes Y's Friday. Y works 01-02 and 01-09: with `FAIR` no move. And the mirror: Y is inside the limit but the shift Z must take from Y is Sun 01-17 and Z works 01-03 and 01-10: with `FAIR` no move.
5. The weekend before the period counts: her two earlier weekends are `context.priorAssignments` (outside rows), not rows of the list: with `FAIR` refused.
6. An overtime move is not limited: a staff nurse's overtime shift on Sat 01-16 whose only taker works 01-02 and 01-09: with `FAIR` the taker takes it and no overtime is left.
7. An agency booking that is itself flagged overtime, same taker: with `FAIR` she takes it.
8. In every case above the number of people on each shift and each shift's charge nurse are unchanged, and no assignment is flagged overtime that was not before.

- [ ] **Step 2: Write the failing tests for the agency pass**

New `describe("replaceAgencyShifts: the weekend limit (fairness)")` in `agency.test.ts`, with that file's helpers:

1. The only staff candidate would break the limit: with `FAIR` the booking stays; with `BALANCED` she takes it.
2. A second candidate inside the limit: with `FAIR` she takes it.
3. The booking is flagged overtime: with `FAIR` the candidate who would break the limit takes it.

- [ ] **Step 3: Run both files and see the new tests fail**

Run: `npx vitest run src/__tests__/scheduler/overtime-relief.test.ts src/__tests__/scheduler/agency.test.ts`
Expected: the `FAIR` expectations of cases 1, 3, 4, 5 (relief) and 1, 2 (agency pass) FAIL; every existing test passes.

- [ ] **Step 4: Wire the condition into `relieveOvertime`**

Thread the optional refusing test from the agency loop down to `isTaker`, where it runs after the 40-hour test and before `passesHardRules`. In `freeAndTake` both Z's test and Y's test use it. The overtime loop (`findMove`) and `relievableOvertime` pass nothing.

- [ ] **Step 5: Wire the condition into `replaceAgencyShifts`**

One more line in the `candidates` filter, skipped when `booked.isOvertime`.

- [ ] **Step 6: Run both files and see everything pass**

Run: `npx vitest run src/__tests__/scheduler/overtime-relief.test.ts src/__tests__/scheduler/agency.test.ts`
Expected: PASS.

- [ ] **Step 7: The roster-level regression test**

`src/__tests__/helpers/vacancy-roster.ts` exports `vacancyRosterWorkbook(today: string): Buffer`: the sample workbook with the eight vacancies removed and the nine reserve nurses added. Port `stressWorkbook`, `VACANCIES` and `RESERVE` from `.superpowers/trace/stress/stress.test.ts` (on disk in this worktree, git-ignored; lines 34 to 108) with `leave: []`.

`src/__tests__/integration/weekend-limit.test.ts`, written like `src/__tests__/integration/short-staffed-sample.test.ts` (same import, schedule and generation helpers; six weeks, Med-Surg, seed 1). Read the Fairness audit entry's details and take `candidates["fairness own run"]`:

```ts
expect(own.figures.mostWeekendShifts.count).toBeLessThanOrEqual(8); // measured 6; was 10 of 12 weekend days before the rule
expect(own.agency).toBeGreaterThanOrEqual(1); // measured 4; was 0: the bookings the rule keeps
expect(own.staffOvertime).toBe(0);
expect(own.placesFilled).toBe(candidates.baseline.placesFilled);
expect(candidates.baseline).toEqual(BASELINE_BEFORE); // the plain build is untouched
expect(candidates["cost own run"]).toEqual(COST_BEFORE); // so is the cost build
```

`BASELINE_BEFORE` and `COST_BEFORE` are the two summaries recorded from a run of this test on the code before Step 4 (use a temporary revert of Steps 4 and 5 by reverse-applying your own patch with `git apply -R`, record, re-apply; never `git stash`, never `git checkout --`). If the first two expectations do not hold with the measured margins, stop and report the numbers; do not change the thresholds.

- [ ] **Step 8: Run the whole gate**

Run: `npm run verify`
Expected: all tests pass, tsc at or under 22. Apply the Global Constraints rule to any figure that moved.

- [ ] **Step 9: Documents and version**

- `CHANGELOG.md`: entry 1.23.1 in the established style: what changed, why (one nurse on 20 of 24 weekend days on a stressed 12-week roster; the hand-back tested hard rules and the 40-hour week only), measured effect from the design's table, files.
- `RULES_SPECIFICATION.md` section 12 (where the Fairness build's agency handling and overtime relief are described): the rule in the four conditions of the design, the two steps, what is not limited, the limit's source. Version and changelog row.
- `docs/05-scheduling-rules.md` and `docs/11-generating-schedules.md`: two or three plain sentences where Fairness Optimized and agency are explained: on Fairness Optimized the app leaves a weekend shift with an agency nurse when the only staff nurse who could take it would be working more weekends in a row than the unit allows; this can cost more.
- `docs/ARCHITECTURE.md`: the new module in the scheduler list and one line in the pipeline description.
- `docs/DECISIONS.md`: one entry dated 2026-12-13, marked as the founder's decision ("a nurse on every weekend is less fair than an agency nurse"), with the rejected alternatives from the design.
- `docs/KNOWN-TRAPS.md`: one trap: any new step that hands an agency shift to staff must call `handBackBreaksWeekendLimit`; and the limit does not shorten runs of weekends made earlier in the build.
- `package.json`, `package-lock.json` (both occurrences), `CLAUDE.md`: 1.23.1.

- [ ] **Step 10: Commit**

```bash
git add <the files above, by name>
git commit -m "fix(scheduler): Fairness keeps agency on a weekend rather than a third weekend in a row for one nurse (1.23.1)"
```

---

## After the tasks (controller)

- Stress run, 60 schedules plus the X, Y and Z rosters, compared line by line with `stress-final.txt`: no `!! DEFECT`; roster A Med-Surg Fairness card at or under 13 weekend shifts on one nurse; every changed `SUMMARY` line explained; the C, I and T rosters (default sample) unchanged.
- Final review on the judgment tier, then a walk through the options page on roster A as a nurse manager.
- Report to the founder with the measured cost, and the open decision on the pick guard.
