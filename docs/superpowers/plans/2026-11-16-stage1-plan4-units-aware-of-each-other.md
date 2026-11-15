# Stage 1 Plan 4: Units Aware of Each Other Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A nurse can work only in her home unit or a unit she is cross-trained for, and what she is already scheduled for in another unit counts everywhere: in the generator, the checker, the assignment dialog, replacement candidates and swaps. No nurse is ever on two shifts at once, short of rest, or over 60 hours because two units were scheduled separately.

**Architecture:** One new compliance rule (Unit Qualification) backed by one helper, used by the checker and by the generator's hard-rule gate. `buildContext` widens the list it already loads for the week before a schedule ("prior assignments") into "outside assignments": the same nurse's working assignments in other units' schedules inside the period, and in any schedule in the 7 days before and after. They are seeded into the scheduler's state, marked as outside, never returned, never moved. Hours against contract subtract them.

**Tech Stack:** Next.js 16 App Router, TypeScript strict, Drizzle + better-sqlite3, Vitest.

**Spec:** `docs/superpowers/specs/2026-11-14-stage1-role-and-unit-foundations-design.md`, sections 7.3 (Unit Qualification; outside assignments in the checker), 7.5 and the cross-unit items of section 11. `docs/superpowers/specs/2026-11-15-fair-hours-design.md` section 11 binds: the fair-hours bounds stay green and hours are read from the scheduler's state.

## Global Constraints

- Branch `stage1/truth-first`. Never commit to `main`; never push, merge or deploy.
- The commit gate is binding: all tests pass, `tsc` errors at most 22, prettier clean on staged files. Prettier only on files you change.
- Never read or write `cah-scheduler.db`; tests use a scratch database through `DATABASE_PATH`.
- Rule count becomes 23: 14 compliance + 9 fairness. Unit Qualification is a compliance rule that cannot be switched off. No other rule is added or removed; no fairness weight changes.
- Qualified for a unit means: the unit is her home unit, or it is in her cross-trained list. A nurse with no home unit (float pool) qualifies only for the units in her cross-trained list. Unit names are compared as stored (the import already stores each unit's own name).
- Outside assignments for a schedule S: every WORKING assignment (not cancelled, called out or swapped) of any staff member that is (a) in a draft or published schedule of a different unit, dated within S's dates (archived schedules are not counted), or (b) in any schedule at all, dated in the 7 days before S starts or the 7 days after S ends. Another schedule of the same unit overlapping S is an alternative draft and is ignored inside S's dates.
- Outside assignments are never returned in a generation result, never moved, swapped or replaced by the generator, and never shown as part of S.
- "Home staff" for hours against contract stays as fair hours defined it (active, home unit empty or equal to the schedule's unit). A cross-trained nurse from another unit may be picked when qualified, but she is never preferred as "within contract" in a unit that is not her home, and levelling never gives her another unit's shifts.
- The fair-hours bounds, the role-mix tests and Plan 3's two-unit sample tests keep passing; no bound is loosened.
- Version becomes 1.16.0 in the last task. Commit messages end with `Co-Authored-By: Claude <noreply@anthropic.com>` and no other trailer.

## Review Focus

1. A nurse cross-trained for two units, both scheduled for the same dates: she is never on two shifts that overlap, never with less than 10 hours' rest between a shift in one unit and the next in the other, never over 60 hours in 7 days across both.
2. A float-pool nurse with no home unit and no cross-training: she can be scheduled nowhere, and the import warns about it instead of silently producing an unusable nurse.
3. Regenerating unit A after unit B was generated: B's assignments are untouched and A works around them.
4. An existing database (22 rule rows) started on the new code: the Unit Qualification row appears once, and existing schedules that broke the rule show the violation in the normal way.
5. A schedule that ends on a Sunday and another unit's schedule that starts the next Monday: rest and the 60-hour window are checked across the boundary in both directions.

---

### Task 1: Unit Qualification — one helper, one rule, the generator's gate

**Files:**

- Create: `src/lib/staffing/unit-qualification.ts`, `src/lib/engine/rules/unit-qualification.ts`
- Modify: `src/lib/engine/rules/index.ts` (register), `src/lib/engine/scheduler/eligibility.ts` (`passesHardRules` and its rejection-reason twin), the place default rule rows are written (`src/app/api/import/route.ts` `createDefaultRules`) and `src/lib/units/setup.ts` or a sibling for the start-up insert (called from `src/instrumentation.ts`), `src/app/rules/page.tsx` (shown as "Always active", no Disable), any place that states "22 rules" in the app's own screens or tests
- Test: `src/__tests__/staffing/unit-qualification.test.ts`, the rule's test file, `src/__tests__/scheduler/eligibility.test.ts`, a start-up test

**Interfaces (produces):**

```ts
// src/lib/staffing/unit-qualification.ts
/** Home unit equals `unitName`, or `unitName` is in the cross-trained list. A nurse with no
 *  home unit qualifies only through her cross-trained list. */
export function isQualifiedForUnit(
  staff: { homeUnit: string | null; crossTrainedUnits: string[] },
  unitName: string,
): boolean;
```

**Behaviour:**

1. Rule "Unit Qualification" (id `unit-qualification`, category staffing, compliance): one violation per working assignment whose nurse is not qualified for the shift's unit, message `<First Last> is not trained for <Unit> (home unit: <Home or "none">)`. Agency staff are exempt (they are brought in for a unit).
2. `passesHardRules` refuses an unqualified nurse; the reason text is `not trained for <Unit>`. Agency staff exempt as in the rule.
3. The rule row exists in every database: written with the other defaults at import, and inserted at start-up when missing (same hook as unit defaults, same never-throw behaviour). It cannot be disabled: the Rules page shows "Always active" as it does for No Overlapping Shifts, and the rules API refuses to deactivate it.
4. Import: a staff row with no home unit and an empty cross-trained list gets the warning `Staff row N (First Last): no home unit and no cross-trained unit, so she cannot be scheduled anywhere`.

- [ ] **Step 1: Failing tests** — helper: home match → true; cross-trained match → true; neither → false; float (home null) with a cross-trained list → true only for those units; float with none → false. Rule: an ICU nurse on a Med-Surg shift is flagged with the exact message; a cross-trained one is not; an agency nurse is not. Generator: with one qualified and one unqualified candidate for a place, only the qualified one is ever placed; with only unqualified candidates the place stays unfilled and the reason line says `not trained for …`. Start-up: a database with 22 rule rows gains exactly one more, and running again adds none. Import warning for Review Focus 2.
- [ ] **Step 2: Run, see them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `rtk proxy npx vitest run src/__tests__/scheduler src/__tests__/integration src/__tests__/staffing` — the two-unit sample (nobody cross-trained) must generate exactly as before.
- [ ] **Step 5: Commit** `feat(rules): Unit Qualification - a nurse works only in her home unit or one she is cross-trained for (23 rules)`

---

### Task 2: Outside assignments reach the generator, the checker and hours against contract

**Files:**

- Modify: `src/lib/engine/rule-engine.ts` (`buildContext`: the query that fills `priorAssignments`), `src/lib/engine/rules/types.ts` and `src/lib/engine/scheduler/types.ts` (mark outside rows), `src/lib/engine/scheduler/state.ts` only if a query needs to tell outside rows apart, `src/lib/engine/scheduler/contract.ts`, `levelling.ts`, the rule evaluators that do not yet read `priorAssignments` (`no-overlapping-shifts.ts`, the 60-hour rule, `overtime-v2.ts` / `overtime-cost.ts`, `weekend-fairness.ts`, `weekend-holiday-fairness.ts` where they count per nurse), `src/lib/staffing/hours-against-contract.ts`
- Test: `src/__tests__/engine/outside-assignments.test.ts` (new), rule tests, `contract.test.ts`, `levelling.test.ts`

**Interfaces:**

- The context's list keeps its name `priorAssignments` if renaming would touch more than a dozen files; each row gains `outside: true` and its real unit and shift name (`unit: string`, `shiftName: string`) for messages. Say in the report which you did.
- `src/lib/engine/scheduler/contract.ts` gains:

```ts
/** Hours this nurse holds in OTHER schedules on dates inside the period (outside assignments). */
export function outsidePeriodHours(
  staffId: string,
  context: SchedulerContext,
  period: PeriodInfo,
): number;
```

**Behaviour:**

1. `buildContext(scheduleId)` loads outside assignments exactly as the Global Constraints define them.
2. Generator: outside rows are seeded into the state as prior rows are today, so overlap, rest, consecutive days, the 60-hour window and weekly hours see them through the existing state queries. They are never in the returned assignments and never chosen as a swap, replacement, release or levelling candidate.
3. Hours against contract: a nurse's target for THIS schedule is her period target less her outside period hours (never below 0); `periodHours` counts only this schedule's own assignments; "within contract" for the week still counts every hour in the state (outside included), so overtime across units is seen. Levelling's H, T and distances use this schedule's own hours and the reduced targets.
4. Checker: every per-nurse compliance rule counts outside assignments: overlapping shifts (message names the other unit and shift: `also working <Unit> <Shift name> on <date>`), rest hours, consecutive days, 60 hours in 7 days. Overtime and weekend counts count them too. Violations are reported only for assignments of the schedule being checked (an outside assignment is context, never itself flagged).
5. `hours-against-contract` on the schedule page shows the reduced contract figure and, when a nurse has outside hours in the period, a note in her row: `N h in other units`.

- [ ] **Step 1: Failing tests** (scratch database, two units, hand-built schedules)
  - Context: a nurse's Tuesday day shift in a draft ICU schedule appears as an outside assignment of the Med-Surg schedule for the same dates; the same in an archived ICU schedule does not; a same-unit overlapping draft does not; an ICU shift on the day after the Med-Surg schedule ends does (Review Focus 5); a cancelled one does not.
  - Generator: with that outside Tuesday day shift, the nurse is never placed on Med-Surg's Tuesday day or Tuesday night (rest), and Med-Surg's result does not contain the ICU assignment.
  - Sixty hours: four outside 12-hour shifts in a week leave room for exactly one more.
  - Contract: target 216, outside 36 → this schedule's target 180; `periodHours` ignores the outside rows; `withinContract` is false for a third shift in a week that already holds two outside shifts of a 0.6 FTE nurse.
  - Levelling never moves an outside row and never hands a shift to a nurse whose reduced target is met.
  - Checker: overlap across units is flagged on the checked schedule's assignment with the exact message; rest across units (Review Focus 1 and 5); nothing is flagged on the outside assignment itself.
  - Regenerate A after B (Review Focus 3): B's rows byte-for-byte unchanged.
- [ ] **Step 2: Run, see them fail.**
- [ ] **Step 3: Implement.** Answer the five checklist questions in the report for the contract arithmetic (unit: hours; where each figure is compared; frequency of `outsidePeriodHours` — compute once per nurse per run, not per candidate).
- [ ] **Step 4: Run** `rtk proxy npx vitest run src/__tests__/scheduler src/__tests__/integration src/__tests__/engine` — fair-hours bounds and the two-unit sample unchanged.
- [ ] **Step 5: Commit** `feat(engine): what a nurse works in other units counts - overlap, rest, 60 hours, contract and overtime across units`

---

### Task 3: The same gate in daily operations

**Files:**

- Modify: `src/app/api/shifts/[id]/eligible-staff/route.ts` (the assignment dialog's list), `src/lib/callout/escalation.ts`, `src/lib/coverage/find-candidates.ts`, the swap approval path (`src/app/api/swap-requests/**`), `src/app/api/schedules/route.ts` (warning on overlap), the dialog and pages that show the new reasons
- Test: the eligible-staff tests, escalation and find-candidates tests, swap tests, schedules route tests

**Behaviour:**

1. Assignment dialog: a nurse not qualified for the shift's unit is listed under Unavailable with `not trained for <Unit>`; a nurse with an overlapping or rest-breaking outside assignment is listed there with `working <Unit> <Shift name>` (or the existing rest wording naming the other unit). Assigning by hand through the API is refused for an unqualified nurse (HTTP 400, same text) unless she is agency.
2. Callout and open-shift candidates: only staff qualified for the unit; outside assignments count for availability, rest, hours this week and overtime. An unqualified nurse does not appear at all, eligible or not.
3. Swap approval: refused (with the reason shown to the manager) when either nurse is not qualified for the unit she would move into, or the swap breaks overlap or rest against her outside assignments; the same-role rule stays.
4. Creating a schedule whose dates overlap a non-archived schedule of the same unit succeeds and returns a `warning` field `Another schedule for <Unit> covers some of these dates: "<name>" (<start> to <end>). They are treated as alternative drafts.`; the create dialog shows it.

- [ ] **Step 1: Failing tests** for each of the four behaviours (exact texts).
- [ ] **Step 2: Run, see them fail.**
- [ ] **Step 3: Implement,** reusing `isQualifiedForUnit` and one shared loader of a nurse's outside assignments around a date (do not write a second query shape; extend the one `buildContext` uses or a helper beside it).
- [ ] **Step 4: Run focused tests;** list screen changes with file:line for the controller's browser check.
- [ ] **Step 5: Commit** `feat(ops): assignment dialog, replacement candidates and swaps respect unit training and other units' shifts`

---

### Task 4: Cross-trained nurses in the sample; the two units checked together

**Files:**

- Modify: `src/lib/demo/sample-hospital.ts`, `public/sample-hospital-data.xlsx` (regenerate), `src/__tests__/integration/sample-harness.ts`, `sample-workbook.test.ts`, `fair-hours.test.ts`
- Create: `src/__tests__/integration/two-units.test.ts`
- Docs: `docs/DEMO-SETUP.md`, `docs/09-using-the-app.md`

**Sample changes (no nurse added or removed):** two Med-Surg RNs (Level 3 or above, one prefers days, one nights, neither charge-qualified) gain "ICU" in their cross-trained list; one ICU RN (Level 3, no preference) gains "Med-Surg". Everyone else stays untrained for the other unit.

**`two-units.test.ts`** (seeds 1 to 3 on the first alignment; Med-Surg generated first, then ICU; then a second pass in the other order on seed 1): across both schedules together —

- no nurse holds two assignments that overlap in time;
- no nurse has less than 10 hours between the end of one assignment and the start of the next, across units;
- no nurse exceeds 60 hours in any 7 days across units; no nurse is over 40 hours in a week (the sample needs no overtime);
- every assignment's nurse is qualified for its unit;
- each schedule's `evaluateSchedule` has 0 compliance issues and each unit's exact mix holds (Plan 3's assertions);
- the generator's unfilled list is empty for a schedule if and only if the checker reports no staffing problem for it;
- regenerating Med-Surg after both exist leaves the ICU assignments unchanged and still meets everything above;
- fair-hours bounds 1 to 6 hold for each unit with targets reduced by outside hours.

- [ ] **Step 1: Write the failing tests.** **Step 2: Run, see them fail** (cross-trained nurses not yet in the sample).
- [ ] **Step 3: Change the three rows; regenerate the snapshot.**
- [ ] **Step 4: Run** the integration folder. If a bound fails, adjust which nurses are cross-trained (within the rule above) and say so; do not change the generator or loosen a bound; if it cannot be met, stop and report BLOCKED with every run's numbers.
- [ ] **Step 5: Update the two docs. Commit** `feat(demo): three cross-trained nurses; both units are checked together`

---

### Task 5: Documentation and version 1.16.0

**Files:** `RULES_SPECIFICATION.md` (the new rule as its own numbered section; outside assignments; counts updated to 23 = 14 + 9 wherever stated), `docs/05-scheduling-rules.md`, `docs/08-configuration.md`, `docs/09-using-the-app.md`, `docs/11-generating-schedules.md`, `docs/ARCHITECTURE.md`, `docs/DECISIONS.md` (cross-trained nurses are never "within contract" outside their home unit; drafts in other units count as commitments; agency exempt from Unit Qualification), `docs/KNOWN-TRAPS.md`, `docs/superpowers/ROADMAP-2026-11.md`, `CHANGELOG.md` (1.16.0), `package.json`, `package-lock.json`, `CLAUDE.md`. Add to the hand-over notes file `docs/superpowers/FOUNDER-NOTES.md` (create if missing): "Website and sales copy that says 22 rules should say 23."

- [ ] **Step 1: Write the docs. Step 2: Format only these files. Step 3: Commit** `docs: units aware of each other - rules spec (23 rules), guides, decisions, traps (v1.16.0)`

---

## After the last task

- [ ] `npm run verify` and `npm run ground-truth`.
- [ ] Whole-plan review on the most capable model, one fix wave, one scoped re-review.
- [ ] Controller walk-through on the running app: both units generated; the Rules page shows 23 rules with Unit Qualification always active; the assignment dialog on an ICU shift lists a Med-Surg-only nurse as not trained; a cross-trained nurse working ICU that day shows as working ICU on the Med-Surg shift's dialog.
- [ ] Do not merge and do not deploy.
