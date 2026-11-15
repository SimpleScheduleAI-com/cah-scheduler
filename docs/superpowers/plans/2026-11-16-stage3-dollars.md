# Stage 3 Dollars: Labour Cost Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A nurse manager sees what a schedule costs: an hourly rate per staff member, and one estimated labour cost shown on the schedule page, the Schedule Variants cards, the dashboard, analytics, and the callout and open-shift candidate lists.

**Architecture:** One nullable `hourlyRate` on staff. One pure function in `src/lib/cost/` turns assignments plus rates into dollars (hours over 40 in a nurse's Monday-to-Sunday week at 1.5 times, counting hours in other units). Every screen calls that function when it is opened; nothing is stored per schedule. Costs are served only by routes a nurse cannot call.

**Tech Stack:** Next.js 16 App Router, TypeScript strict, Drizzle + better-sqlite3, Vitest, xlsx.

**Spec:** `docs/superpowers/specs/2026-11-16-dollars-design.md`. Requires Stage 1 Plan 5 (generate all units, v1.17.0) to have landed.

## Global Constraints

- Branch `stage1/truth-first`. Never commit to `main`; never push, merge or deploy.
- The commit gate is binding: all tests pass, `tsc` errors at most 22, prettier clean on staged files. Prettier only on files you change; an unclean file you must edit is formatted in its own formatting-only commit first.
- Never read or write `cah-scheduler.db`; tests use a scratch database through `DATABASE_PATH`. The controller, not a worker, applies the new column to the local database (`npm run db:push`).
- No change to the generator's choices: construction, repair, the sweeps, levelling and the order of choice in `src/lib/engine/scheduler/` stay as they are, and so do the rules and `src/lib/staffing/`. The fair-hours bounds, the role-mix tests, the two-unit tests and the generate-all-units tests pass unchanged. The one permitted change to variant choice is Task 3's condition on the Cost variant.
- One cost rule. Every dollar figure comes from `src/lib/cost/labor-cost.ts`; no route or page multiplies hours by a rate on its own.
- Privacy. No route a signed-in nurse may call (`NURSE_RULES` in `src/lib/auth/roles.ts`: everything under `/api/my`, `GET /api/schedules`, `GET /api/schedules/[id]`, `GET /api/staff/[id]/schedule`, `/api/staff-leave`, `/api/swap-requests`, `/api/prn-availability`, `POST /api/callouts`) returns an hourly rate or a dollar figure. Cost is served by its own routes.
- Unknown rates are never guessed: hours of staff with no rate are left out and counted (`uncosted`), and every screen that shows dollars shows the note when the count is above zero.
- Exact copy: the estimate line is `Estimate: base pay and overtime only. Shift differentials and benefits are not included.`; the missing-rate note is `N staff have no hourly rate: H h not costed.` (singular `1 staff has no hourly rate`).
- Money is shown in whole dollars with thousands separators (`$12,480`) through one helper, `formatDollars(n: number): string` in `src/lib/cost/format.ts`.
- Version becomes 1.18.0 in the last task. Commit messages end with `Co-Authored-By: Claude <noreply@anthropic.com>` and no other trailer.

## Review Focus

1. A staff member with no rate on a schedule: totals leave her hours out and the note names the count and hours; nothing shows `$NaN` or `$0` as if it were known.
2. A nurse with 36 hours in another unit and one 12-hour shift here: this unit's cost carries 8 hours of overtime premium for her, and the other unit's cost carries none.
3. A signed-in nurse opening her own schedule: no rate and no dollar figure in any response she can fetch.
4. A workbook exported before this change (no "Hourly Rate" column) imports as before, with every rate unknown.
5. A rate typed as text, negative, or above 500: refused on the form and the API with a plain message, and reported as an import warning naming the row (the row still imports, rate unknown).

---

### Task 1: An hourly rate on every staff member

**Files:**

- Modify: `src/db/schema.ts` (staff: `hourlyRate: real("hourly_rate")`, nullable), plus the generated file under `drizzle/` from `npm run db:generate`; `src/types/staff.ts`; `src/app/api/staff/route.ts`, `src/app/api/staff/[id]/route.ts`; `src/components/staff/staff-form.tsx`, `staff-detail-dialog.tsx`, `staff-table.tsx`; `src/lib/import/parse-excel.ts` (`StaffImport`, `parseStaffSheet`, the template's `staffHeaders` and rows); `src/app/api/import/route.ts` (insert, and the full-data export's headers and rows); `src/lib/demo/sample-hospital.ts`; `public/sample-hospital-data.xlsx` (regenerate with `npx tsx scripts/build-sample-workbook.ts`); `src/db/seed-core.ts` only if a test needs it
- Create: `src/lib/cost/rate.ts`, `src/lib/cost/format.ts`
- Test: `src/__tests__/cost/rate.test.ts`, the staff route tests, the import tests, `src/__tests__/integration/sample-workbook.test.ts`, `src/__tests__/cost/privacy.test.ts`

**Interfaces (produces):**

```ts
// src/lib/cost/rate.ts
export const MAX_HOURLY_RATE = 500;
/** null for blank; a number 0..500 rounded to cents; otherwise an error message. */
export function parseHourlyRate(
  value: unknown,
): { ok: true; rate: number | null } | { ok: false; error: string };
// error text: "Hourly rate must be a number between 0 and 500."

// src/lib/cost/format.ts
export function formatDollars(n: number): string; // 12480.4 -> "$12,480"
```

**Behaviour:**

1. `POST /api/staff` and `PUT /api/staff/[id]` accept `hourlyRate`; an invalid value is HTTP 400 with the error text; blank or null stores null. The audit entry for a staff change does not record the rate's value (it records that the rate changed).
2. Staff form: "Hourly rate ($)" next to FTE, optional, with the hint "For agency staff, the hourly rate the agency bills." Staff detail shows it. The staff list shows a "No rate" badge for an ACTIVE staff member without one (beside the existing "No unit" badge).
3. Import: optional column "Hourly Rate" (also `HourlyRate`, `hourly_rate`) on the Staff sheet; an invalid value gives the warning `Staff row N (First Last): hourly rate "X" is not a number between 0 and 500, so it was left blank` and the row imports with no rate. The blank template and the full-data export carry the column after "FTE".
4. Sample workbook: every one of the 43 staff has a rate, set by a rule in the code (not 43 literals): RN $36 base plus $2 per competency level above 3 plus $0.50 per full year of service to a cap of $45, ICU RNs $2 more (cap $47); LVN $24 plus $0.50 per year to a cap of $29; CNA $15 plus $0.30 per year to a cap of $18; float pool that figure plus $4; per-diem that figure times 1.15; agency RN $85, agency LVN $55, agency CNA $38. Rounded to the nearest $0.25. Years of service are counted to the workbook's build day.
5. Privacy test: with rates set, call every nurse-reachable route handler listed in Global Constraints against a scratch database and assert no response body contains `hourlyRate` or `hourly_rate`.

- [ ] **Step 1: Failing tests:** `parseHourlyRate` (blank, "42.5", 42.555 rounds to 42.56, "abc", -1, 501); the two staff routes (stores, refuses, null); import with the column, without the column (Review Focus 4), with a bad value (Review Focus 5); the sample has a rate for every row inside the ranges above and the snapshot workbook equals the code; the privacy walk.
- [ ] **Step 2: Run, see them fail. Step 3: Implement** (schema, `npm run db:generate`, then the rest). **Step 4: Run** `rtk proxy npx vitest run src/__tests__/cost src/__tests__/import src/__tests__/integration src/__tests__/units`.
- [ ] **Step 5: Commit** `feat(staff): an hourly rate per staff member, in the form, the workbook and the sample`

---

### Task 2: One cost rule, and the schedule page shows it

**Files:**

- Create: `src/lib/cost/labor-cost.ts`, `src/lib/cost/schedule-cost.ts`, `src/app/api/schedules/[id]/cost/route.ts`, `src/components/cost/labor-cost-card.tsx`
- Modify: `src/app/schedule/[id]/page.tsx`
- Test: `src/__tests__/cost/labor-cost.test.ts`, `src/__tests__/cost/schedule-cost.test.ts`

**Interfaces (produces):**

```ts
// src/lib/cost/labor-cost.ts
export type PayType = "regular" | "per_diem" | "agency"; // full_time, part_time, float -> regular
export interface CostShift {
  staffId: string;
  date: string; // YYYY-MM-DD
  startTime: string; // HH:mm
  durationHours: number;
  own: boolean; // false = hours in another schedule: counted toward 40, never costed
}
export interface CostStaff {
  hourlyRate: number | null;
  role: "RN" | "LPN" | "CNA";
  employmentType: string;
}
export interface LaborCost {
  total: number;
  straightTime: number;
  overtimePremium: number;
  overtimeHours: number;
  byPayType: Record<PayType, number>;
  byRole: Record<"RN" | "LPN" | "CNA", number>;
  byWeek: {
    weekStart: string;
    straightTime: number;
    overtimePremium: number;
    perDiem: number;
    agency: number;
    total: number;
  }[];
  costedHours: number;
  uncosted: { staffCount: number; hours: number };
  /** Premium hours per own shift, keyed `${staffId}|${date}|${startTime}`. */
  overtimeHoursByShift: Map<string, number>;
}
export const OVERTIME_MULTIPLIER = 1.5;
export const WEEKLY_OVERTIME_THRESHOLD = 40;
export function laborCost(
  shifts: CostShift[],
  staff: Map<string, CostStaff>,
): LaborCost;
/** What one more shift costs for one person: used by candidate lists. */
export function shiftCostFor(
  rate: number | null,
  durationHours: number,
  hoursAlreadyThisWeek: number,
): { cost: number; overtimeHours: number } | null; // null when the rate is unknown

// src/lib/cost/schedule-cost.ts
/** Cost of a schedule's current working assignments (or of `rows` when given, e.g. a variant
 *  snapshot), with the outside assignments Plan 4 defines counted toward the 40 hours. */
export function scheduleCost(
  scheduleId: string,
  rows?: { shiftId: string; staffId: string }[],
): LaborCost;
```

**Behaviour:**

1. Weeks are `getWeekStart` weeks (`src/lib/date/week.ts`, Monday to Sunday), the same key `recomputeOvertimeFlags` uses. Within a nurse's week the shifts are walked in the same order that function uses (date, then own before outside on the same date, then start time); hours beyond 40 are premium hours; premium on an own shift costs `0.5 × rate × premium hours` on top of straight time `rate × hours`; an outside shift only moves the running total.
2. `byWeek.perDiem` and `byWeek.agency` are those pay types' totals for the week; `straightTime` and `overtimePremium` are across all pay types. `byPayType` and `byRole` include any overtime premium of those staff.
3. On-call shifts (`shiftType === "on_call"`) and assignments that are not working statuses (`isWorkingStatus` in `src/lib/staffing/load.ts`) are not costed and do not count toward 40. Outside assignments come from `loadOutsideAssignments` (`src/lib/staffing/outside-assignments.ts`): reuse it, do not write a second loader.
4. `GET /api/schedules/[id]/cost` returns the `LaborCost` as JSON (the Map as an object). It is not in `NURSE_RULES`; a test asserts `authorize` denies it for a nurse.
5. Schedule page: a "Labour cost" card above "Hours against contract", fetched from that route: the total; rows for straight time, overtime premium (with hours), per-diem, agency; the total by role (labels through `roleLabel`); the estimate line; the missing-rate note when it applies. When no assignment is costed and none is uncosted (empty schedule) the card says "No assignments yet." The card is a shared component so the dashboard and analytics can reuse its rows.
6. Coherence gate: on the generated two-unit sample (use `src/__tests__/integration/sample-harness.ts`), for each unit, an own assignment has `overtimeHoursByShift` above zero exactly when the generator's `isOvertime` flag is true for it. A second fixture built by hand (Review Focus 2) pins the cross-unit case.

- [ ] **Step 1: Failing tests:** three 12-hour shifts at $40 → $1,440, no premium; four in one week → 48 h, premium hours 8, premium $160, total $2,080; a week boundary (Sunday and the following Monday are different weeks); Review Focus 1 and 2; per-diem and agency splits; on-call excluded; `shiftCostFor(40, 12, 36)` → `{ cost: 640, overtimeHours: 8 }`, `shiftCostFor(null, 12, 0)` → null; the coherence gate; the route's shape and the nurse denial.
- [ ] **Step 2: Run, see them fail. Step 3: Implement. Step 4: Run** `rtk proxy npx vitest run src/__tests__/cost src/__tests__/integration`.
- [ ] **Step 5: Commit** `feat(cost): one labour cost rule; the schedule page shows what the schedule costs`

---

### Task 3: Schedule Variants show dollars; a Cost variant never costs more

**Files:**

- Modify: `src/app/api/scenarios/route.ts` (GET), `src/lib/scenarios/variants.ts`, `src/lib/engine/scheduler/runner.ts` (only where the cost candidate is measured and chosen), `src/app/scenarios/page.tsx`
- Test: `src/__tests__/scenarios/` (the variants tests), `src/__tests__/cost/variant-cost.test.ts`

**Interfaces (consumes):** `scheduleCost(scheduleId, rows)` and `LaborCost` from Task 2; `formatDollars` from Task 1.

**Behaviour:**

1. The scenario list adds to each scenario `estimatedCost: { total, overtimePremium, uncosted }` computed from its stored snapshot at today's rates, and `costDifferenceFromBalanced: number | null` (null for Balanced, for a variant that is not offered, and when either side has uncosted hours).
2. Each variant card shows "Estimated cost $X" (and the missing-rate note); an offered variant shows `$N less than Balanced`, `$N more than Balanced`, or `Same cost as Balanced`.
3. The Cost variant is offered only when, in addition to today's conditions, its dollars are not above Balanced's. `CandidateMeasure` gains optional `dollars?: number | null`; `isAcceptable` gains the condition for the cost goal only, applied only when both sides' dollars are known numbers (no uncosted hours). The runner fills `dollars` for the cost candidates and for Balanced from `laborCost` over the candidate's drafts and `context.priorAssignments` as outside rows. The Fairness variant's choice is untouched. No seed's Balanced output and no Fairness output may change.

- [ ] **Step 1: Failing tests:** `isAcceptable` refuses a cost candidate that is better on the cost score and $1 dearer, accepts it at equal dollars, and ignores dollars when either side is null; the list route returns `estimatedCost` equal to `scheduleCost` for the same rows; an offered variant's difference is its total minus Balanced's; on the sample (seed 1) Balanced's and Fairness's assignments are identical before and after this task (snapshot the pairs through the harness).
- [ ] **Step 2: Run, see them fail. Step 3: Implement. Step 4: Run** `rtk proxy npx vitest run src/__tests__/cost src/__tests__/scenarios src/__tests__/integration src/__tests__/scheduler`.
- [ ] **Step 5: Commit** `feat(variants): each variant shows its estimated cost; a Cost variant never costs more than Balanced`

---

### Task 4: Dollars on the dashboard and in analytics

**Files:**

- Modify: `src/app/api/dashboard/route.ts`, `src/app/dashboard/page.tsx`, `src/app/api/analytics/route.ts`, `src/app/analytics/page.tsx`
- Test: the dashboard and analytics route tests

**Behaviour:**

1. Dashboard API: each unit card and the single-unit view gain `laborCost: { total, overtimePremium, uncosted } | null` for the unit's current schedule (null when the unit has none); "All units" adds `totals.laborCost`, the sum of the cards'. The page shows "Estimated cost" on each unit card and in the single-unit view, with the missing-rate note; a unit with no current schedule shows a dash.
2. Analytics API: `costAnalysis` becomes `{ total, straightTime, overtimePremium, perDiem, agency, overtimeHours, byRole, byWeek, uncosted }` for the selected schedule, from `scheduleCost`. The page's "Total Labor Cost" card shows the total with the overtime premium under it; the "Labor Cost Breakdown" section shows one row per week (week starting date, straight time, overtime premium, per-diem, agency, total) as a table with a stacked bar per week drawn with the page's existing chart approach (viewBox SVG, no fixed width), then the estimate line and the missing-rate note. With no rates at all, both say "Add hourly rates on the Staff page to see labour cost." in place of "Coming Soon".

- [ ] **Step 1: Failing tests:** dashboard `unit=all` with two units returns each card's cost and their sum; a unit without a schedule gives null; analytics `costAnalysis.total` equals `scheduleCost(id).total` and the weeks sum to the total; a schedule whose staff have no rates gives total 0 with `uncosted.hours` above 0.
- [ ] **Step 2: Run, see them fail. Step 3: Implement. Step 4: Run focused tests;** list screen changes with file:line for the controller's browser check.
- [ ] **Step 5: Commit** `feat(analytics): labour cost on the dashboard and in analytics`

---

### Task 5: What each replacement would cost

**Files:**

- Modify: `src/lib/coverage/find-candidates.ts` (`CandidateRecommendation`), `src/lib/callout/escalation.ts` (`ReplacementCandidate`), `src/app/callouts/page.tsx`, `src/app/open-shifts/page.tsx`
- Test: the find-candidates and escalation tests, `src/__tests__/cost/privacy.test.ts`

**Behaviour:**

1. Each candidate gains `estimatedCost: number | null` and `overtimeHours: number`, from `shiftCostFor(rate, shift hours, hoursThisWeek)`. The score and the order of candidates do not change (a test compares the order before and after on an existing fixture).
2. Callout and open-shift candidate rows show `$504` or `$756 (8 h at overtime)`; a candidate with no rate shows "No rate".
3. Nothing nurse-facing carries it: `/api/my/open-shifts` and `/api/my/open-shifts/[id]/interest` still return no candidate objects; extend the privacy test to assert no response contains `estimatedCost`.

- [ ] **Step 1: Failing tests** for the three behaviours. **Step 2: Run, see them fail. Step 3: Implement. Step 4: Run** `rtk proxy npx vitest run src/__tests__/coverage src/__tests__/callout src/__tests__/cost` (use the folders these tests really live in).
- [ ] **Step 5: Commit** `feat(coverage): each replacement candidate shows what the shift would cost`

---

### Task 6: Documentation and version 1.18.0

**Files:** `RULES_SPECIFICATION.md` (a "Labour cost estimate" section: the rule exactly as coded), `docs/08-configuration.md` and `docs/09-using-the-app.md` (entering rates, reading the cost card, what is left out), `docs/11-generating-schedules.md` (cost on variants; the Cost variant's extra condition), `docs/ARCHITECTURE.md` (`src/lib/cost/`), `docs/DECISIONS.md` (dated 2026-11-16: cost computed when read; overtime 1.5 times over 40 for all staff types; no default rates; rates hidden from nurses), `docs/KNOWN-TRAPS.md` (a new staff column needs the sample snapshot rebuilt and `db:push` on a local database; cost belongs on manager-only routes), `docs/DEMO-SETUP.md`, `docs/superpowers/ROADMAP-2026-11.md`, `docs/superpowers/FOUNDER-NOTES.md` (the calls in the design's section 9), `CHANGELOG.md` (1.18.0), `package.json`, `package-lock.json`, `CLAUDE.md`.

- [ ] **Step 1: Write the docs from the controller's facts sheet. Step 2: Format only these files. Step 3: Commit** `docs: labour cost - guides, decisions, roadmap (v1.18.0)`

---

## After the last task

- [ ] `npm run verify` and `npm run ground-truth`.
- [ ] Whole-plan review on the most capable model, one fix wave, one scoped re-review.
- [ ] Controller: `npm run db:push` on a scratch copy first, then on the local database; walk-through on the running app (reset, import the sample, generate both units; cost card, variants, dashboard, analytics, a callout's candidates; sign in as a nurse and confirm no dollars anywhere).
- [ ] Do not merge and do not deploy.
