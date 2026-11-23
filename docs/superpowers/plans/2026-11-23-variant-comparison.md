# Variant Cards Say What Changes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Each Schedule Variants card says, in counts and dollars, what the variant contains and what changes compared with Balanced; the score bars and the Overall % move into a collapsed "Score details".

**Architecture:** One pure function turns a stored snapshot (plus shift dates and staff facts) into the variant's facts; the scenarios list route attaches the facts and the comparison with Balanced to each row; pure wording functions build the card lines. Nothing in generation or variant choice changes.

**Tech Stack:** Next.js 16 App Router, TypeScript strict, Drizzle + better-sqlite3, Vitest.

**Spec:** `docs/superpowers/specs/2026-11-23-variant-comparison-design.md`

## Global Constraints

- Built on branch `variant-cards` from `08a26f0`, in its own folder, without the uncommitted v1.18.1 Cost-choice change that sits in the main checkout (founder's decision, 2026-11-23: proceed; that session integrates later). So no snapshot row stores `isFloat` yet: the float count is shown only when a row stores it, and is null otherwise. Nothing here may depend on v1.18.1 code.
- Branch `variant-cards`. Never commit to `main` or `stage1/truth-first`; never push, merge or deploy.
- The commit gate is binding: all tests pass, `tsc` errors at most the baseline in `scripts/tsc-baseline.json`, prettier clean on staged files. An unclean file you must edit gets its own formatting-only commit first.
- Never read or write `cah-scheduler.db`; tests use a scratch database through `DATABASE_PATH`.
- No change under `src/lib/engine/`, to `chooseCandidate`, `isAcceptable`, `withSameAsBalanced`'s decision, or to any stored score. Generation output for a seed must not change.
- Money only through `src/lib/cost/` (`scheduleCost`, `formatDollars`); the dollar part of the comparison is the existing `costDifferenceFromBalanced` and appears only when it is non-null.
- The scenarios route stays manager-only (not in `NURSE_RULES`).
- Exact copy: block lead `Compared with Balanced:`; no-difference sentence `Same overtime, agency and weekend spread as Balanced.`; disclosure label `Score details`.
- Version 1.19.0 in the last task. Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` and no other trailer.

## Review Focus

1. A snapshot from before v1.18.1 (no `isFloat` on any row): float count hidden, everything else shown, nothing reads "0 float shifts" as if known.
2. A variant identical to Balanced but still offered (Fairness changes pairs but not counts): the no-difference sentence, not an empty line.
3. Rates missing for some nurses: counts and weekend spread still shown, no dollars, the existing missing-rate note unchanged.
4. A snapshot whose shift ids no longer exist (schedule regenerated since): those rows are left out of the counts and the card still renders.
5. A unit with no weekend-eligible nurse in the snapshot (all weekend-exempt): weekend spread omitted, not "0–0".

---

### Task 1: The facts of a variant, and the comparison

**Files:**

- Create: `src/lib/scenarios/variant-facts.ts`
- Modify: `src/app/api/scenarios/route.ts` (GET)
- Test: `src/__tests__/scenarios/variant-facts.test.ts`

**Interfaces (produces):**

```ts
// src/lib/scenarios/variant-facts.ts
export interface VariantFacts {
  overtimeShifts: number;
  agencyShifts: number;
  floatShifts: number | null; // null when no snapshot row stores isFloat (pre-v1.18.1)
  weekendSpread: { fewest: number; most: number } | null; // null when no eligible nurse
}
export interface SnapshotRow {
  shiftId: string;
  staffId: string;
  isOvertime: boolean;
  isFloat?: boolean;
}
/** Pure. `shiftDate` maps shift id -> YYYY-MM-DD (rows whose shift is unknown are left out). */
export function variantFacts(
  rows: SnapshotRow[],
  shiftDate: Map<string, string>,
  staff: Map<string, { employmentType: string; weekendExempt: boolean }>,
): VariantFacts;
export interface VariantComparison {
  dollars: number | null; // from costDifferenceFromBalanced; negative = cheaper
  overtimeShifts: number; // variant minus Balanced
  agencyShifts: number;
  floatShifts: number | null; // null when either side is null
  weekendSpread: {
    from: { fewest: number; most: number };
    to: { fewest: number; most: number };
  } | null; // null when unchanged or unknown
}
export function compareWithBalanced(
  variant: VariantFacts,
  balanced: VariantFacts,
  dollars: number | null,
): VariantComparison;
```

**Behaviour:**

1. Weekend = Saturday or Sunday by `isWeekend` from `src/lib/date/week.ts`. A nurse counts toward the spread when she has at least one row in the snapshot and is not weekend-exempt; nurses with no weekend shift count as 0.
2. The list route reads, once per request, the shift dates of every schedule in the result and the staff facts, then adds to each row `facts: VariantFacts` and, for an offered variant only (`!sameAsBalanced`, not Balanced), `comparison: VariantComparison` (else `null`).

- [ ] **Step 1: Failing tests:** counts on a hand-built snapshot (3 overtime, 1 agency, 2 float); `floatShifts` null when no row has `isFloat`; a row with an unknown shift id is left out; spread over 4 nurses with weekend shifts 1, 2, 2, 4 → 1–4; an exempt nurse with 0 is left out; all exempt → null; comparison signs (fewer is negative); spread null when equal; route: a Balanced row has `comparison: null`, a not-offered row `null`, an offered row the comparison; `authorize` still denies a nurse on `/api/scenarios`.
- [ ] **Step 2: Run, see them fail. Step 3: Implement. Step 4: Run** `rtk proxy npx vitest run src/__tests__/scenarios src/__tests__/cost`.
- [ ] **Step 5: Commit** `feat(variants): each variant's overtime, agency, float and weekend facts, compared with Balanced`

---

### Task 2: The card says what changes

**Files:**

- Modify: `src/lib/scenarios/variants.ts` (wording only) or create `src/lib/scenarios/variant-wording.ts`, `src/app/scenarios/page.tsx`
- Test: `src/__tests__/scenarios/variant-wording.test.ts`

**Interfaces (produces):**

```ts
export function factsLine(f: VariantFacts): string;
// "Overtime shifts 10 · Agency shifts 2 · Float shifts 0" (float part omitted when null)
export function weekendLine(f: VariantFacts): string | null;
// "Weekend shifts per nurse: 2–5" (null when spread is null; "Weekend shifts per nurse: 3" when fewest = most)
export function comparisonSentence(c: VariantComparison): string;
// "Compared with Balanced: $2,340 less; 2 fewer agency shifts; 6 fewer overtime shifts; weekend spread 2–4 instead of 1–5."
// order: dollars, agency, overtime, float, weekend spread; zero parts left out; "1 more overtime shift" for worse;
// singular/plural; nothing different -> "Same overtime, agency and weekend spread as Balanced."
```

**Behaviour:**

1. On every card, under the header: `factsLine`, then `weekendLine` when not null.
2. On an offered variant (the row has a `comparison`): `comparisonSentence`, in the card's primary text colour, above the estimated-cost block.
3. The five score bars and the Overall % move into a `<details>` with the summary `Score details`, collapsed by default; nothing about them changes. Leave the all-units result list, the confirmation dialog and the estimated-cost lines exactly as they are.

- [ ] **Step 1: Failing tests** for the three wording functions, including: dollars null → no dollar part; `$1 less` vs `$1,240 less` formatting through `formatDollars`; a worse difference; one-of each singular; the no-difference sentence; weekend line with equal fewest and most.
- [ ] **Step 2: Run, see them fail. Step 3: Implement. Step 4: Run** `rtk proxy npx vitest run src/__tests__/scenarios`; list the screen changes with file:line for the controller's browser check.
- [ ] **Step 5: Commit** `feat(variants): the card says what changes compared with Balanced; scores move into Score details`

---

### Task 3: Documentation and version 1.19.0

**Files:** `docs/11-generating-schedules.md` (how to read a variant card), `docs/09-using-the-app.md` if it describes the card, `RULES_SPECIFICATION.md` (variants section: what the card shows and how each count is defined; no rule changes), `docs/KNOWN-TRAPS.md` (the weekend spread counts this schedule only, the fairness score also counts other units), `docs/DECISIONS.md` (dated 2026-11-23: variant cards lead with counts and dollars, scores are detail), `CHANGELOG.md` (1.19.0), `package.json`, `package-lock.json`, `CLAUDE.md`.

- [ ] **Step 1: Write the docs. Step 2: Format only these files. Step 3: Commit** `docs: variant cards say what changes (v1.19.0)`

---

## After the last task

- [ ] `npm run verify` and `npm run ground-truth`.
- [ ] Whole-plan review, one fix wave, one scoped re-review.
- [ ] Controller check on the running app: a short-staffed case where the Cost variant removes overtime or agency shows the counts and the "Compared with Balanced" line; the sample shows counts of 0 and a weekend spread; Score details opens and closes.
- [ ] Do not merge and do not deploy.
