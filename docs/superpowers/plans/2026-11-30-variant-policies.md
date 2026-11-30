# Variant Policies Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the three schedule variants tell the truth: remove relievable overtime from every schedule, give Fairness and Cost one real policy difference each and their own acceptance test, and say plainly when there is nothing to choose.

**Architecture:** The cost order in `choice.ts` (v1.20) becomes a policy carried by the weight profile and threaded through every place the generator picks a person. A new pass removes overtime that a one-step or two-step move can relieve. The runner judges each variant on its own goal and stores the verdict with the variant; the page reads it.

**Tech Stack:** TypeScript, Next.js 16, Drizzle + better-sqlite3, Vitest (node environment, no component rendering).

**Spec:** `docs/superpowers/specs/2026-11-29-variant-policies-design.md` (read it first; section numbers below refer to it).

## Global Constraints

- Branch `variant-cards` in the worktree `/Users/pandey-ji/Projects/SSAI app/cah-scheduler-variant-cards`. Never merge, push or deploy. Never touch `main` or the main checkout.
- Never read or write the live `cah-scheduler.db` of the main checkout. Experiments run on scratch copies; integration tests use `useScratchDatabase()` from `src/__tests__/integration/sample-harness.ts`.
- The commit gate is binding: `npm run verify` (all tests pass, tsc errors ≤ 22, staged files prettier-clean). Commits end with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.
- **Balanced does not change its order**: staff with no overtime, staff up to `OVERTIME_BEFORE_AGENCY_MAX_HOURS` (48), agency with no overtime, a weekend-exempt nurse on a weekend, everyone else; a higher license on an extra shift after exact-role agency. Every existing test of the Balanced order passes unchanged.
- No variant may fill fewer places, or cover fewer shifts with a valid charge nurse or fewer ICU/ER shifts with an RN supervisor, than Balanced.
- Fair hours (`contract.ts`, `levelling.ts`), the role mix, the two-unit rules, the weekend-share measure (`weekend-share.ts`) and every soft weight in `weight-profiles.ts` are unchanged. Their tests pass unchanged.
- The 60-hour rule, rest and consecutive days are unchanged in every variant.
- Cost never takes a place from a nurse who is within contract. Dollars are used only for a place no nurse within contract can take.
- Exact values: Cost is offered at a saving of at least **$50** (`COST_MIN_SAVING_DOLLARS`); Fairness margins are **0.005** (`SCORE_EPSILON`); the extra-shift limit stays **48** hours.
- The variant names stay `Balanced`, `Fairness Optimized`, `Cost Optimized` (`SCENARIO_NAMES`).
- One function per decision: a new place that picks a person calls `preferForPlace` or `preferByCost`; nothing re-implements the order.
- Doc rules of `CLAUDE.md` apply: `RULES_SPECIFICATION.md`, `CHANGELOG.md`, `docs/` guides, `docs/ARCHITECTURE.md`, `docs/DECISIONS.md`, `docs/KNOWN-TRAPS.md` (Task 9).

## Review Focus

Each line has its test in the task named.

1. **Hourly rates missing for some or all staff under Cost.** Cost must fall back to the Balanced order for a choice in which no candidate has a rate, rank rated candidates before unrated ones otherwise, and never produce `NaN`. (Task 3)
2. **A taker with hours in another unit that week.** The relief search and every "no overtime" test read weekly hours from `SchedulerState` seeded with `context.priorAssignments`; an outside row is never moved. (Task 4)
3. **Weekend-exempt nurses.** Never a relief taker on a weekend shift; last in every policy's order. (Tasks 1, 4)
4. **8-hour shifts.** 40 + 8 = 48 is "one extra shift"; a week of exactly 40 with the shift is "no overtime". (Tasks 1, 4)
5. **Variants generated before this change** (`offered` is null). The API and the page treat them exactly as today. (Tasks 6, 7)

---

### Task 1: The cost order becomes a policy; Fairness puts agency before staff overtime

**Files:**

- Modify: `src/lib/engine/scheduler/types.ts`, `weight-profiles.ts`, `choice.ts`, `greedy.ts`, `repair.ts`, `agency.ts`, `local-search.ts` (overtime sweep replacement pass), `index.ts`
- Test: `src/__tests__/scheduler/choice.test.ts`, `greedy.test.ts`, `repair.test.ts`, `agency.test.ts`

**Interfaces:**

- Produces:
  - `export type CostPolicy = "balanced" | "fairness" | "cost"` (`types.ts`); `WeightProfile.costPolicy: CostPolicy` (`BALANCED` → `"balanced"`, `FAIR` → `"fairness"`, `COST_OPTIMIZED` → `"cost"`).
  - `costTier(staff, shift, state, policy: CostPolicy = "balanced"): number`. `"fairness"`: 0 staff with no overtime; 1 agency with no overtime; 2 staff up to 48 h; 3 weekend-exempt nurse on a weekend with no overtime; 4 everyone else. `"cost"` returns the `"balanced"` tiers in this task (Task 3 replaces it).
  - `preferByCost(candidates, shift, state, policy?)`, `preferForPlace(candidates, shift, state, rankOf, policy?)`, `narrowForCharge(candidates, shift, state, context, inputs, policy?)`: same behaviour, tiers from `costTier(..., policy)`.
  - `greedyConstruct(context, weights, policy: CostPolicy = weights.costPolicy)`; `repairHardViolations(result, context, policy: CostPolicy = "balanced")`.
  - `generateSchedule` passes `weights.costPolicy` to `greedyConstruct` (also when `greedyWeights` is given: the soft weights come from `greedyWeights`, the policy from `weights`) and to `repairHardViolations`.
  - `replaceAgencyShifts` and the overtime sweep's replacement pass use `weights.costPolicy` in every `costTier` / `preferByCost` call.

- [ ] **Step 1: Write the failing tests**

`choice.test.ts`, in `describe("preferByCost")`, reusing its `fresh`, `busy` (36 h), `heavy` (48 h), `agency`, `exempt`, `state()`:

```ts
it("fairness: agency comes before a staff nurse working an extra shift", () => {
  const st = state();
  expect(costTier(fresh, shift, st, "fairness")).toBe(0);
  expect(costTier(agency, shift, st, "fairness")).toBe(1);
  expect(costTier(busy, shift, st, "fairness")).toBe(2);
  expect(costTier(exempt, saturdayShift, st, "fairness")).toBe(3);
  expect(costTier(heavy, shift, st, "fairness")).toBe(4);
  expect(ids(preferByCost([busy, agency], shift, st, "fairness"))).toEqual([
    "agency",
  ]);
});
it("balanced is the default and is unchanged", () => {
  const st = state();
  expect(costTier(busy, shift, st)).toBe(costTier(busy, shift, st, "balanced"));
  expect(ids(preferByCost([agency, busy], shift, st))).toEqual(["busy"]);
});
```

`greedy.test.ts`, in `describe("greedyConstruct: overtime before agency up to 48 hours")` (one staff RN, one agency RN, one RN place a day, Monday to Friday): `BALANCED` and `COST_OPTIMIZED` keep `d3 → ["staffRN"]` and `d4 → ["agencyRN"]`. `FAIR` now expects `d3 → ["agencyRN"]` and `d4 → ["agencyRN"]`, and the staff nurse holds exactly 3 shifts (nobody is asked to stay while agency can work).

`choice.test.ts`, 8-hour shifts: a staff nurse at 40 hours offered an 8-hour shift is tier 1 under `"balanced"` (48 is one extra shift) and tier 2 under `"fairness"`; at 32 hours she is tier 0 under both (40 is no overtime).

`repair.test.ts`, with `costSetup(true, "rn")`: `repairHardViolations({ assignments, understaffed: [] }, ctx, "fairness")` puts `"AG"` on Thursday; without the argument `"RN"` (existing test).

`agency.test.ts`: under `FAIR`, `replaceAgencyShifts` keeps the agency nurse when the only free nurse is at 36 hours (`holds("r", 0, 1, 3)`), and still hands the shift to a nurse with no overtime.

- [ ] **Step 2: Run them; expect the new cases to fail** (`npx vitest run src/__tests__/scheduler/choice.test.ts src/__tests__/scheduler/greedy.test.ts src/__tests__/scheduler/repair.test.ts src/__tests__/scheduler/agency.test.ts`)

- [ ] **Step 3: Implement the interfaces above.** `costTier` keeps one body with the two orders; no caller computes a tier itself.

- [ ] **Step 4: Run the four files, then `npx vitest run src/__tests__/scheduler src/__tests__/integration`.** Expected: pass. `integration/variants.test.ts` may now see a Fairness candidate with more agency than Balanced rejected by `isAcceptable`: that is correct until Task 6; do not change the acceptance here.

- [ ] **Step 5: Commit** (`feat(scheduler): the cost order is a policy of the profile; Fairness puts agency before staff overtime`)

---

### Task 2: Extra shifts are spread

**Files:**

- Modify: `src/lib/engine/scheduler/choice.ts`
- Test: `src/__tests__/scheduler/choice.test.ts`

**Interfaces:**

- Consumes: `weeklyContractHours(staff)` from `contract.ts`; `state.getStaffAssignments(id)`, `state.getWeeklyHours(id, date)`.
- Produces: `export function spreadExtraShifts(candidates: StaffInfo[], shift: ShiftInfo, state: SchedulerState): StaffInfo[]`. When every candidate is non-agency and would pass 40 hours in the week with this shift: keep those with the fewest weeks over 40 hours so far in the state; among them, those whose week now is furthest below, or least above, her weekly contract (`weekHours - weeklyContractHours`), smallest first. Otherwise return the list unchanged. Never returns an empty list for a non-empty input. Called first in `narrowForPlace` and, after `preferByCost`, in `narrowForCharge`.

- [ ] **Step 1: Failing tests** (`describe("spreadExtraShifts")`):

```ts
// Both at 36 h this week. pt is 0.6 FTE (contract 24 h), ft is 0.9 FTE (36 h).
it("prefers the nurse closest to her own contract", () => {
  expect(ids(spreadExtraShifts([pt, ft], thursdayShift, st))).toEqual(["ft"]);
});
it("prefers the nurse with fewer weeks over 40 hours so far", () => {
  // "tired" worked 48 h last week; "rested" did not; both at 36 h this week.
  expect(ids(spreadExtraShifts([tired, rested], thursdayShift, st2))).toEqual([
    "rested",
  ]);
});
it("leaves the list alone when someone has no overtime, and for a single candidate", () => {
  expect(ids(spreadExtraShifts([pt, fresh], thursdayShift, st))).toEqual([
    "pt",
    "fresh",
  ]);
  expect(ids(spreadExtraShifts([pt], thursdayShift, st))).toEqual(["pt"]);
});
```

Plus one `narrowForPlace` test that the 0.9 FTE nurse is picked over the 0.6 FTE one at 36 hours each.

- [ ] **Step 2: Run; expect fail.** - [ ] **Step 3: Implement.** - [ ] **Step 4: `npx vitest run src/__tests__/scheduler src/__tests__/integration`; expect pass.** - [ ] **Step 5: Commit** (`feat(scheduler): extra shifts go to the nurse with the fewest so far, closest to her contract`)

---

### Task 3: Cost picks the cheapest dollars for a place beyond contracts

**Files:**

- Modify: `src/lib/engine/scheduler/types.ts`, `choice.ts`, `index.ts`, `agency.ts`, `local-search.ts`, `runner.ts`
- Test: `src/__tests__/scheduler/choice.test.ts`, `agency.test.ts`; `src/__tests__/scheduler/cost-policy.test.ts` (new)

**Interfaces:**

- Consumes: `shiftCostFor(rate, durationHours, hoursAlreadyThisWeek): { cost; overtimeHours } | null` from `@/lib/cost/labor-cost`; `withinContract` from `contract.ts`; `loadCostStaff` in the runner.
- Produces:
  - `SchedulerContext.hourlyRates?: Map<string, number | null>` (staff id → rate; absent = the generator has no rates).
  - `generateSchedule(scheduleId, weights, iterations?, greedyWeights?, seed?, opts?: { hourlyRates?: Map<string, number | null> })` sets `context.hourlyRates`. The runner passes the rates from `loadCostStaff` for the Cost own run and sets them on the context it uses for the Cost derived candidate. Balanced and Fairness never receive rates.
  - `export function cheapestByDollars(candidates, shift, state, rates): StaffInfo[]`: the candidates whose `shiftCostFor(rate, shift.durationHours, state.getWeeklyHours(id, shift.date)).cost` is lowest (within 1 cent); candidates with no rate are dropped when at least one has a rate; when none has a rate the list is returned unchanged.
  - Under `policy === "cost"` with `context.hourlyRates` present, for a role place, the charge place and every back-fill: candidates that are not a weekend-exempt nurse on a weekend (all of them when only such are left); then those `withinContract` when there are any (for a role place, the lowest license rank among them); otherwise `cheapestByDollars`. Without rates, `"cost"` behaves as `"balanced"`. `preferForPlace` and `preferByCost` gain an optional last argument `{ context, inputs }` used only for this.
  - Overtime sweep replacement pass under `"cost"` with rates: a candidate qualifies when her shift cost is lower than the replaced nurse's cost for that shift (instead of the tier comparison).
  - `replaceAgencyShifts` under `"cost"` with rates: staff candidates need only pass the hard rules (the 48-hour filter is dropped); the pick is `cheapestByDollars` over the staff candidates and the agency nurse.

- [ ] **Step 1: Failing tests** (`cost-policy.test.ts`, fixtures as in `choice.test.ts`; rates `{ junior: 37.5, senior: 45, perDiem: 42, agency: 85 }`):

```ts
it("a nurse within contract comes first, whatever her rate", () => {
  // senior is within contract; junior is a part-timer already at her contract.
  expect(ids(pick([junior, senior], thursdayShift, st))).toEqual(["senior"]);
});
it("beyond contracts, the cheapest shift wins: straight time, then per-diem, then overtime, then agency", () => {
  // nobody within contract. juniorAtContract: 24 h this week (straight time, $450).
  expect(
    ids(pick([agency, perDiem, juniorAtContract], thursdayShift, st)),
  ).toEqual(["juniorAtContract"]);
  // juniorAt36: 36 h this week: 4 h straight + 8 h at 1.5 = $600; perDiem $504.
  expect(ids(pick([agency, juniorAt36, perDiem], thursdayShift, st))).toEqual([
    "perDiem",
  ]);
  // seniorAt48: 12 h at 1.5 × $45 = $810; agency $1,020.
  expect(ids(pick([agency, seniorAt48], thursdayShift, st))).toEqual([
    "seniorAt48",
  ]);
});
it("a candidate with no rate comes after those with one; with no rates at all the Balanced order is used", () => {
  expect(ids(pick([unrated, perDiem], thursdayShift, st))).toEqual(["perDiem"]);
  expect(ids(pick([agency, juniorAt36], thursdayShift, st, new Map()))).toEqual(
    ["juniorAt36"],
  );
});
it("a weekend-exempt nurse on a weekend stays last", () => {
  expect(ids(pick([exemptJunior, agency], saturdayShift, st))).toEqual([
    "agency",
  ]);
});
```

(`pick` calls `preferByCost(list, shift, state, "cost", { context, inputs })`.) `cheapestByDollars` gets direct tests for the tie (two nurses at the same cost both kept) and for every result being finite numbers. `agency.test.ts`: under `COST_OPTIMIZED` with rates, a staff nurse at 48 hours takes the agency shift ($810 < $1,020); without rates she does not (the 48-hour rule).

- [ ] **Step 2: Run; expect fail.** - [ ] **Step 3: Implement.** - [ ] **Step 4: `npx vitest run src/__tests__/scheduler src/__tests__/integration src/__tests__/cost`; expect pass.** - [ ] **Step 5: Commit** (`feat(scheduler): Cost keeps contract hours and picks the cheapest dollars beyond them`)

---

### Task 4: No relievable overtime

**Files:**

- Create: `src/lib/engine/scheduler/overtime-relief.ts`
- Modify: `src/lib/engine/scheduler/index.ts`, `runner.ts` (derived candidates)
- Test: `src/__tests__/scheduler/overtime-relief.test.ts` (new)

**Interfaces:**

- Consumes: `buildStateFrom` (`understaffed.ts`), `passesHardRules`, `keepsSupervision` (`levelling.ts`), `canBeCharge`, `makeDraft` (`repair.ts`), `preferByCost`, `narrowForPlace`, `narrowForCharge`, `recomputeOvertimeFlags`, `getWeekStart`.
- Produces:
  - `export function relievableOvertime(assignments: AssignmentDraft[], context: SchedulerContext): AssignmentDraft[]`: the overtime assignments (as `recomputeOvertimeFlags` flags them) for which a one-step or two-step move of spec 5.1 exists. Pure: does not mutate its input.
  - `export function relieveOvertime(assignments: AssignmentDraft[], context: SchedulerContext, weights: WeightProfile): AssignmentDraft[]`: applies such moves until `relievableOvertime` is empty; returns a new list.
  - A **taker** for shift S: an active, non-agency nurse of the same role as the nurse she replaces, not on S, whose week stays at 40 hours or under with S, who is not weekend-exempt when S is on a weekend, who can be charge when the assignment is the charge place, who passes `passesHardRules` with the replaced assignment removed, and with whom `keepsSupervision` holds.
  - **One step:** in the overtime nurse's Monday-to-Sunday week, one of her own assignments goes to a taker. **Two steps:** nurse Y takes that assignment as a taker once one of Y's own assignments in the same week has gone to a taker Z (Z's move is tested first, then Y's against the state after it).
  - A move that passes these tests is applied without the weighted penalty having to fall (spec 5.1): relieving overtime this way outranks the soft scores. Among several takers the order of choice decides (`preferByCost`, then `narrowForPlace` or `narrowForCharge`, then the least loaded).
  - Order in `generateSchedule` and in both derived candidates of the runner: local search, overtime sweep, weekend sweep, **`relieveOvertime`**, `recomputeOvertimeFlags`, agency pass, levelling.

- [ ] **Step 1: Failing tests.** Fixture: two weeks from Monday 2026-02-02, Med-Surg, day shifts (`requiresChargeNurse` true on the charge cases), built like `agency.test.ts`.

```ts
it("two steps: a per-diem nurse takes Denise's Friday, so Denise leads Sunday instead of Carol's fourth shift", () => {
  // carol (charge): Mon, Tue, Wed and Sun as charge (48 h; Sunday is overtime).
  // denise (charge): Wed, Thu, Fri ordinary (36 h). pd offered Friday only.
  const before = relievableOvertime(list, ctx);
  expect(before.map((a) => a.date)).toEqual([SUNDAY]);
  const out = relieveOvertime(list, ctx, BALANCED);
  recomputeOvertimeFlags(out, []);
  expect(out.filter((a) => a.isOvertime)).toEqual([]);
  expect(whoOn(out, FRIDAY)).toContain("pd");
  expect(out.find((a) => a.date === SUNDAY && a.isChargeNurse)?.staffId).toBe("denise");
  expect(relievableOvertime(out, ctx)).toEqual([]);
});
it("one step: a free nurse with no overtime takes one of the overtime nurse's shifts", ...);
it("leaves overtime nobody can relieve, and does not mutate its input", ...);
it("never uses an agency nurse, a weekend-exempt nurse on a weekend, or a nurse who cannot be charge on a charge place", ...);
it("counts a taker's hours in another unit that week (outside rows) and never moves an outside row", ...);
it("with 8-hour shifts, a taker at 32 hours is a taker (40) and one at 36 is not (44)", ...);
it("keeps the number of people on every shift and every shift's charge nurse", ...);
it("ends: every move lowers total hours over 40", ...); // a 6-week built roster, as in local-search.test.ts makeBuiltRoster
```

Pipeline test (pattern of `agency.test.ts` "generateSchedule runs the agency pass before levelling"): `relieveOvertime` is called after the weekend sweep and before `replaceAgencyShifts`. Extend `integration/agency-pass.test.ts` to count five `relieveOvertime` calls, each before its agency pass.

- [ ] **Step 2: Run; expect fail.** - [ ] **Step 3: Implement.** - [ ] **Step 4: `npx vitest run src/__tests__/scheduler src/__tests__/integration`; expect pass.** - [ ] **Step 5: Commit** (`feat(scheduler): remove overtime that a one- or two-step move can relieve`)

---

### Task 5: The Fairness try built from Balanced moves staff overtime to agency

**Files:**

- Modify: `src/lib/engine/scheduler/agency.ts`, `runner.ts`
- Test: `src/__tests__/scheduler/agency.test.ts`, `src/__tests__/integration/agency-pass.test.ts`

**Interfaces:**

- Produces: `export function replaceStaffOvertimeWithAgency(assignments: AssignmentDraft[], context: SchedulerContext): AssignmentDraft[]`: each overtime assignment of a non-agency nurse that is not the charge place, in date order, is given to an active agency nurse of the same role who is not on the shift, stays at 40 hours or under that week, passes the hard rules with the assignment removed, and keeps supervision (`keepsSupervision`). No penalty gate. Returns a new list; flags are for the caller.
- In the runner's derived Fairness candidate: weekend sweep (FAIR), `relieveOvertime`, **`replaceStaffOvertimeWithAgency`**, `replaceAgencyShifts(…, FAIR)`, levelling. The Cost derived candidate gets no mirror pass.

- [ ] **Step 1: Failing tests:** a staff nurse's fourth shift (36 → 48) goes to a free agency nurse; a charge place does not; an agency nurse who would pass 40 hours is not used; coverage and input unchanged. Integration: on the sample, the call order for the derived Fairness candidate.
- [ ] **Step 2–4: Run red, implement, `npx vitest run src/__tests__/scheduler src/__tests__/integration` green.** - [ ] **Step 5: Commit** (`feat(scheduler): the derived Fairness candidate hands staff overtime to agency`)

---

### Task 6: Each variant is judged on its own goal; the verdict is stored

**Files:**

- Modify: `src/lib/scenarios/variants.ts`, `src/lib/engine/scheduler/runner.ts`, `src/db/schema.ts`, `src/app/api/scenarios/route.ts`
- Test: `src/__tests__/scenarios/variants.test.ts`, `src/__tests__/integration/variants.test.ts`

**Interfaces:**

- Produces (`variants.ts`):
  - `export const COST_MIN_SAVING_DOLLARS = 50;`
  - `CandidateMeasure` gains `staffOvertime: number` (overtime shifts of non-agency staff), `weekendScore: number` and `preferenceScore: number` (the `fairness` and `preference` values of `scoreFromDrafts`), `chargeOvertime: number` (overtime shifts on a charge place).
  - `coversAsWellAs(candidate, balanced): boolean`: places filled, charge covered and supervisor covered are each no lower.
  - `isCheaper(candidate, balanced): boolean`: both carry dollars and `balanced.dollars - candidate.dollars >= COST_MIN_SAVING_DOLLARS` (whole cents); when either has no dollars: `candidate.agency <= balanced.agency && candidate.overtime + candidate.agency <= balanced.overtime + balanced.agency && isBetterScore(candidate.goalScore, balanced.goalScore)` (today's rule).
  - `isKinder(candidate, balanced): boolean`: at least one of (a) `staffOvertime` lower, (b) `weekendScore` lower by at least `SCORE_EPSILON`, (c) `preferenceScore` lower by at least `SCORE_EPSILON`; and none of: `staffOvertime` higher, `weekendScore` higher by `SCORE_EPSILON` or more, `preferenceScore` higher by `SCORE_EPSILON` or more.
  - `chooseCandidate(derived, own, balanced, goal: "fairness" | "cost"): T | null`: keeps candidates with `changedPairs > 0`, `coversAsWellAs`, and `isKinder` (fairness) or `isCheaper` (cost). Two left: fairness → fewer `staffOvertime`, then lower `weekendScore + preferenceScore`, then the own run; cost → lower dollars (or, without dollars, lower `goalScore`), then the own run.
  - `export type NotOfferedReason = "cost_no_premium" | "cost_forced_overtime" | "cost_none_cheaper" | "fairness_nothing_kinder"` and `notOfferedReason(goal, balanced: CandidateMeasure): NotOfferedReason`: cost → `cost_no_premium` when `balanced.overtime === 0 && balanced.agency === 0`; `cost_forced_overtime` when `balanced.agency === 0 && balanced.overtime > 0 && balanced.chargeOvertime === balanced.overtime`; else `cost_none_cheaper`. Fairness → `fairness_nothing_kinder`.
  - `isAcceptable` is removed; `isOffered` stays for rows without a stored verdict.
  - `withSameAsBalanced`: a row whose `offered` is `true` or `false` gets `sameAsBalanced = !offered`; a row whose `offered` is null is judged as today.
- Produces (schema): `scenario.offered` (`integer("offered", { mode: "boolean" })`, nullable) and `scenario.notOfferedReason` (`text("not_offered_reason")`, nullable). Run `npm run db:generate`; the scratch-database harness and `prestart` apply it.
- Runner: measures each candidate with the new fields; stores `offered` and `notOfferedReason` on the Fairness and Cost rows (Balanced: both null); the audit entry carries them. The Cost choice passes `"cost"`, Fairness `"fairness"`. The route returns `notOfferedReason`.

- [ ] **Step 1: Failing tests** (`variants.test.ts`; `balanced` gains `staffOvertime: 2, weekendScore: 0.2, preferenceScore: 0.03, chargeOvertime: 0, dollars: 100_000`):

```ts
it("cost: offered at $50 less, not at $49.99, never with fewer places", () => {
  expect(isCheaper(cand({ dollars: 99_950 }), balanced)).toBe(true);
  expect(isCheaper(cand({ dollars: 99_950.01 }), balanced)).toBe(false);
  expect(chooseCandidate(cand({ dollars: 99_000, placesFilled: 99 }), cand({ dollars: 100_000 }), balanced, "cost")).toBeNull();
});
it("cost may hold more overtime when it is cheaper", () => {
  expect(chooseCandidate(cand({ dollars: 99_000, overtime: 5, staffOvertime: 5 }), cand({}), balanced, "cost")).not.toBeNull();
});
it("fairness: kinder on one measure and worse on none; it may cost more or use more agency", () => {
  expect(isKinder(cand({ staffOvertime: 1 }), balanced)).toBe(true);
  expect(isKinder(cand({ weekendScore: 0.19 }), balanced)).toBe(true);
  expect(isKinder(cand({ weekendScore: 0.196 }), balanced)).toBe(false); // under the margin
  expect(isKinder(cand({ staffOvertime: 1, preferenceScore: 0.04 }), balanced)).toBe(false); // worse on preferences
  expect(chooseCandidate(cand({ staffOvertime: 0, agency: 2, dollars: 100_800 }), cand({}), balanced, "fairness")).not.toBeNull();
});
it("the reason a variant is not offered", () => {
  expect(notOfferedReason("cost", { ...balanced, overtime: 0, agency: 0 })).toBe("cost_no_premium");
  expect(notOfferedReason("cost", { ...balanced, overtime: 3, chargeOvertime: 3, agency: 0 })).toBe("cost_forced_overtime");
  expect(notOfferedReason("cost", { ...balanced, overtime: 3, chargeOvertime: 1, agency: 0 })).toBe("cost_none_cheaper");
  expect(notOfferedReason("fairness", balanced)).toBe("fairness_nothing_kinder");
});
it("a stored verdict wins at read time; a row without one is judged as before", ...); // withSameAsBalanced
```

`integration/variants.test.ts`: the sample's stored Fairness and Cost rows carry `offered` (boolean) and, when `false`, a reason and Balanced's exact pairs; the Cost row on the sample is `offered: false, notOfferedReason: "cost_no_premium"`. Rewrite the assertions that relied on "no more overtime or agency than Balanced" to the new tests.

- [ ] **Step 2–4: Run red, implement, `npx vitest run` (whole suite) green.** - [ ] **Step 5: Commit** (`feat(variants): Cost is judged on dollars, Fairness on burden; the verdict is stored`)

---

### Task 7: The cards say it

**Files:**

- Create: `src/lib/scenarios/preference-misses.ts`
- Modify: `src/lib/scenarios/variant-facts.ts`, `variant-wording.ts`, `src/lib/engine/scheduler/runner.ts` (use the shared count), `src/app/api/scenarios/route.ts`, `src/app/scenarios/page.tsx`
- Test: `src/__tests__/scenarios/variant-facts.test.ts`, `variant-wording.test.ts`, `src/__tests__/scheduler/score-fairness.test.ts` (preference part unchanged in value)

**Interfaces:**

- Produces:
  - `preferenceChecks(preferences, date, shiftType): { checks: number; misses: number }` (`preference-misses.ts`): the count `scoreFromDrafts` makes today (shift type; preferred days off; avoid weekends), moved so the score and the card share it. `scoreFromDrafts` returns the same numbers as before.
  - `VariantFacts.preferencesNotMet: number | null` (null when the caller passes no preferences); `variantFacts(rows, shiftInfo: Map<string, { date: string; shiftType: string }>, staff: Map<string, { employmentType; weekendExempt; preferences? }>)`. `VariantComparison.preferencesNotMet: number | null` (variant minus Balanced).
  - `factsLine`: adds `· Preferences not met N` when known. `comparisonSentence`: after the weekend part, `N more preferences met` / `N fewer preferences met` (singular `preference`).
  - `notOfferedSentence(reason: NotOfferedReason): string`: `cost_no_premium` → "No cheaper schedule: every shift is already covered without overtime or agency."; `cost_forced_overtime` → "No cheaper schedule: the overtime left is on charge shifts only these nurses can lead."; `cost_none_cheaper` → "No cheaper schedule was found."; `fairness_nothing_kinder` → "No kinder schedule: weekends and preferences are already as even as the rules allow, and no overtime can be spared."
  - `COST_CHECK_PREFIX = "Cost check:"`; `NOTHING_TO_CHOOSE_SENTENCE = "This roster covers the schedule one way. There is nothing cheaper or kinder to choose."`
- Page: a Cost row with `offered === false` renders as one line under the cards (`Cost check: ` + its sentence, lower-cased first letter kept as written above) instead of a card; a Fairness row with `offered === false` keeps its card with the reason sentence in place of "No better schedule was found for this goal."; when both are `false`, `NOTHING_TO_CHOOSE_SENTENCE` shows above the cards. Rows with `offered === null` render exactly as today. Score details labels: "Fairness" → "Weekend fairness", "Preference" → "Preferences met". Focus lines: Fairness Optimized → "Even weekends, preferences met, no overtime asked while per-diem or agency can work"; Cost Optimized → "Contract hours first, then the cheapest person for every extra shift".

- [ ] **Step 1: Failing tests** for each function above with the exact strings; `variant-facts` counts (a day-preferring nurse on a night shift is one miss; a preferred day off worked is one; `preferencesNotMet` null without preferences); legacy rows (`offered: null`) leave `isCopyOfBalanced` and every existing sentence unchanged.
- [ ] **Step 2–3: Run red, implement.**
- [ ] **Step 4: `npx vitest run`; then check in the browser** on the worktree's dev server (launch entry `cah-variant-cards`, port 3002, its own database; run `npm run db:push` there first): regenerate the 6-week sample schedule and read the cards with `get_page_text`: the Cost check line, the Fairness card, the two bar labels.
- [ ] **Step 5: Commit** (`feat(variants): cards name preferences, the reason nothing is offered, and Cost as a check`)

---

### Task 8: A short-staffed sample

**Files:**

- Modify: `src/lib/demo/sample-hospital.ts`, `scripts/build-sample-workbook.ts`, `src/app/api/import/route.ts`, `src/app/setup/page.tsx`
- Create: `public/sample-hospital-short-staffed.xlsx` (built by the script), `src/__tests__/integration/short-staffed-sample.test.ts`
- Test: also `src/__tests__/integration/sample-workbook.test.ts` (the snapshot check covers the second file)

**Interfaces:**

- Produces: `buildSampleWorkbook(today: Date, opts?: { shortStaffed?: boolean }): Buffer`. `shortStaffed` leaves out the staff named in `export const SHORT_STAFFED_VACANCIES: readonly string[]` (start with `["Kevin Turner", "Emily Cooper"]`, the two full-time Med-Surg RNs who are not charge-qualified); everything else is the default sample, ICU included. `GET /api/import?sample=short-staffed` serves it (filename `cah-scheduler-sample-short-staffed.xlsx`) when the hospital has no staff. The import page shows a second download link next to the sample one: "Short-staffed sample (two RN vacancies)". The default sample and its snapshot do not change.

- [ ] **Step 1: Failing test** (`short-staffed-sample.test.ts`, `useScratchDatabase()`, seed 1, Med-Surg, the harness's dates):

```ts
it("Balanced has no relievable overtime, covers every place the default sample covers, and Fairness is offered at a dollar difference", async () => {
  const g = await importAndGenerate(
    buildSampleWorkbook(TODAY, { shortStaffed: true }),
    "Med-Surg",
    1,
  );
  // (a) rebuild the context and the Balanced drafts from the scratch database
  expect(relievableOvertime(balancedDrafts, context)).toEqual([]);
  // (b) no shift short of a required role, zero hard-rule violations
  // (c) through GET /api/scenarios: the Fairness row
  expect(fair.offered).toBe(true);
  expect(Math.abs(fair.comparison.dollars)).toBeGreaterThanOrEqual(1);
  // (d) the Cost row is either offered with comparison.dollars <= -50, or carries a notOfferedReason
});
```

- [ ] **Step 2: Run; expect fail.**
- [ ] **Step 3: Implement.** If (c) fails with the two vacancies, try in this order and keep the first that passes, recording the choice in `docs/DECISIONS.md`: add `"Brian Sanders"` (part-time RN); then additionally leave out one per-diem RN (`"Olivia Bennett"`). **If none passes, stop and report to the founder with the numbers; do not weaken the test.**
- [ ] **Step 4: `npx vitest run`; check the download link in the browser on port 3002 after "Reset demo".** - [ ] **Step 5: Commit** (`feat(demo): a short-staffed Med-Surg sample next to the default one`)

---

### Task 9: Documents and version 1.22.0

**Files:** `CHANGELOG.md`, `RULES_SPECIFICATION.md` (§12.2 phases, §12.10 order of choice, §12.12 variants; document version 1.17.0 and its changelog row), `docs/05-scheduling-rules.md`, `docs/09-using-the-app.md`, `docs/11-generating-schedules.md`, `docs/ARCHITECTURE.md`, `docs/DECISIONS.md`, `docs/KNOWN-TRAPS.md`, `package.json`, `package-lock.json`, `CLAUDE.md` (version).

- [ ] **Step 1:** Write the 1.22.0 changelog entry in the style of 1.21.0: what changed, why, files, tests, a "Measured" block from a 16-run benchmark (`.superpowers/trace/bench.ts` pattern) on the 12-week leave copy and on the short-staffed sample: overtime, agency, dollars for Balanced, Fairness and Cost, before and after.
- [ ] **Step 2:** Update every statement the code now contradicts. Search for: "no more overtime or agency", "No better schedule was found", "Level 5 before Level 4" contexts that list the order, "sample" on the import guide, the pipeline step lists (add relief; note the mirror pass), "Fairness" and "Preference" bar names.
- [ ] **Step 3:** `KNOWN-TRAPS.md`: a schema push is needed on existing databases (`npm run db:push`) before the new columns exist; `DECISIONS.md`: the founder's six decisions (spec section 7) and the sample's final vacancies.
- [ ] **Step 4:** `npx prettier --check` on the staged files; `npm run verify`.
- [ ] **Step 5: Commit** (`docs: variant policies (v1.22.0)`)
