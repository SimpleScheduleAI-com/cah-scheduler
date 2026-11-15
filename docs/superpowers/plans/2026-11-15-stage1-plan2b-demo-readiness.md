# Stage 1 Plan 2b: Demo-Readiness Fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the contained faults the founder found when he checked v1.13.0 on the local demo: contradictory reason lines on callout and coverage candidates, analytics that always shows zero issues and charts that spill out of their cards, stale wording, a banner that never goes away, and a staffing grid with the same numbers day and night.

**Architecture:** No engine change. The two candidate rankers keep one shared adjustment (`src/lib/coverage/scoring.ts`) and gain a separate list for cautions. Analytics reads issues from the rule engine, as the schedule page does. Night numbers already exist on `census_band`; this plan lets the Excel sheet, the import and the screens carry them, and gives the demo sample a day and a night grid.

**Tech Stack:** Next.js 16 App Router, TypeScript strict, Drizzle + better-sqlite3, Vitest, xlsx.

**Spec:** `docs/superpowers/specs/2026-11-14-stage1-role-and-unit-foundations-design.md` (sections 7.1 and 7.6 bind Task 4: one grid per unit, day and night numbers). Tasks 1 to 3 are bug fixes from the founder's check of 2026-11-15, recorded in `WORKFLOW-RECHECK-2026-11-15.md` in the session folder; where the spec is silent, the behaviour written in each task is the requirement.

## Global Constraints

- Branch `stage1/truth-first`. Never commit to `main`; never push, merge or deploy.
- The commit gate is binding: all tests pass, `tsc` errors at most 22, prettier clean on staged files. Prettier only on files you change, never repo-wide.
- Never read or write `cah-scheduler.db` in the repo root; tests use a scratch database through `DATABASE_PATH`.
- No change to the schedule generator (`src/lib/engine/scheduler/`) or to any rule in `src/lib/engine/rules/`. No new or changed generator scoring weight.
- Stored roles are "RN", "LPN", "CNA"; "LVN" is the display label through `roleLabel`.
- Need, coverage and qualification only through `src/lib/staffing/` (`shiftNeed`, `computeCoverage`, `canBeCharge`, `canSupervise`).
- Version becomes 1.13.1 (`package.json`, `CLAUDE.md`); `CHANGELOG.md` gets one 1.13.1 entry that each task adds its bullet to. Rule count stays 22.
- The demo sample must keep the rows for James Wilson and Olivia Bennett (demo logins).
- Commit messages end with `Co-Authored-By: Claude <noreply@anthropic.com>` and no other trailer.

## Review Focus

1. A stored coverage request made before this change has no `cautions` list: the pages must still render it.
2. A nurse with two shifts on one weekend counts as one weekend, not two.
3. Covering a weekday shift must never be marked down for weekend load.
4. An Excel file with no night columns must import exactly as before (night = day).
5. A window narrower than a chart's natural width must show the whole chart inside its card.

---

### Task 1: Candidate reason lines say one thing, and the weekend count means weekends

**Files:**

- Modify: `src/lib/coverage/scoring.ts`, `src/lib/coverage/staff-history.ts`, `src/lib/callout/escalation.ts`, `src/lib/coverage/find-candidates.ts`
- Modify: `src/app/callouts/page.tsx`, `src/app/open-shifts/page.tsx` (and any shared candidate type they import)
- Test: `src/__tests__/coverage/scoring.test.ts` (create or extend the existing test file for `bestPickAdjustment`), the existing escalation and find-candidates tests
- Docs: `RULES_SPECIFICATION.md` (the section on callout escalation and coverage ranking), `docs/09-using-the-app.md` where it describes candidate cards, `CHANGELOG.md`

**Behaviour:**

1. `bestPickAdjustment` keeps its signature shape `{ delta, notes }`, but every ranker puts `notes` into a new candidate field `cautions: string[]`, never into `reasons`. `reasons` holds only points in the candidate's favour or neutral facts. Both rankers (`escalation.ts`, `find-candidates.ts`) and both candidate types gain `cautions`.
2. The pages print `reasons` with the green tick and `cautions` with the amber cross. The page-side duplicates for weekend load and consecutive days are removed (the caution carries them). The page-side overtime line and the red "Not charge nurse qualified" line stay. A candidate object with no `cautions` property (a stored recommendation from before this change) renders as if it were `[]`.
3. Caution texts drop "(ranked down)"; the cross already says it:
   - `Short turnaround: ${h}h rest before this shift`
   - `${n} consecutive days already; this would be day ${n + 1}`
   - `Already scheduled on ${n} weekends this period; this would add another`
   - `Covered ${n} extra shift(s) in the last 14 days; rotating the ask`
4. Weekend load, the measure. `countWeekendsInSchedulePeriod(staffId, scheduleId, excludeShiftDate?)` returns the number of **distinct weekends** (a Saturday and the Sunday after it are one weekend, keyed by the Saturday's date) in the schedule period on which the nurse has a working assignment (not cancelled, called out or swapped), leaving out the weekend that contains `excludeShiftDate` when given. Use the repo's existing `isWeekend` helper to decide what a weekend day is.
5. Weekend load, the penalty. `AdjustmentInput` gains `shiftIsWeekend: boolean`. The weekend penalty and its caution apply only when `shiftIsWeekend` is true. Threshold and size are unchanged: `weekendsBeyond = max(0, weekendsThisPeriod - 2)`, penalty `min(weekendsBeyond * 3, 6)`.
6. Same license first, as a tie-breaker. When the place left open belongs to a role (the called-out or on-leave nurse's stored role), a candidate with that same role gets `+6` and the reason `Same license as the nurse being replaced`; a candidate with a higher license gets no bonus and the neutral reason `${roleLabel(candidateRole)} covering ${article} ${roleLabel(openRole)} place`. Put the constant `SAME_LICENSE_BONUS = 6` in `scoring.ts` next to `SOURCE_BONUS` and apply it in both rankers. Six points is below one competency level (10) and below the float-over-per-diem gap (10): it reorders comparable candidates and never lifts a per-diem above a float nurse.

- [ ] **Step 1: Write the failing tests**
  - `bestPickAdjustment({ shiftIsWeekend: false, weekendsThisPeriod: 6, … })` → `delta` has no weekend part and no note mentions weekends.
  - `bestPickAdjustment({ shiftIsWeekend: true, weekendsThisPeriod: 3, … })` → `delta === -3` (other inputs neutral) and notes equal `["Already scheduled on 3 weekends this period; this would add another"]`; with `weekendsThisPeriod: 2` → no note; with `5` → `-6` (cap).
  - `countWeekendsInSchedulePeriod`: Saturday and Sunday of one weekend → 1; two different weekends → 2; a called-out weekend shift → not counted; `excludeShiftDate` on a Sunday removes that weekend.
  - Escalation and find-candidates: for a candidate with a penalty, the text is in `cautions` and not in `reasons`; no string in `reasons` contains "ranked down".
  - Same license: for an LPN's open shift, two otherwise identical candidates (one LPN, one RN) rank LPN first, the LPN's `reasons` contains `Same license as the nurse being replaced`, the RN's contains `RN covering an LVN place`; a float RN still ranks above a per-diem LPN.
- [ ] **Step 2: Run them, see them fail.** `rtk proxy npx vitest run src/__tests__/coverage`
- [ ] **Step 3: Implement** in the files above.
- [ ] **Step 4: Run the focused tests, then update docs.**
- [ ] **Step 5: Commit** `fix(coverage): cautions are shown as cautions; weekend load counts weekends and only matters for weekend shifts; same license ranks first among equals`

---

### Task 2: Analytics shows the same issues as the schedule page, and charts stay inside their cards

**Files:**

- Modify: `src/app/api/analytics/route.ts`, `src/app/analytics/page.tsx`
- Modify: `src/components/ui/line-chart.tsx`, `src/components/ui/bar-chart.tsx` (and `doughnut-chart.tsx`, `heatmap.tsx`, `sparkline.tsx` if they have the same fault)
- Test: the existing analytics route test (extend), a new `src/__tests__/components/chart-sizing.test.tsx` only if the repo already has a way to render components in tests; otherwise state in the report that sizing was not unit-tested
- Docs: `CHANGELOG.md`

**Behaviour:**

1. Compliance and fairness counts on Analytics come from `evaluateSchedule(scheduleId)` (`src/lib/engine/rule-engine.ts`) for the selected schedule: `hardViolations.length` and `softViolations.length`, the numbers the schedule page shows. The stored `scenario.hardViolations` / `softViolations` fields are no longer read for these counts. An empty or missing schedule still returns zeros.
2. `LineChart` and `BarChart` scale with their container: the `<svg>` carries `viewBox="0 0 ${width} ${height}"`, `width="100%"`, a `max-width` of `${width}px`, height auto (aspect kept), and no `overflow-visible`. `width` and `height` props keep their meaning as the natural size. The last x-axis label and the largest value label must lie inside the viewBox (anchor the last label at its end, or widen the right padding).

- [ ] **Step 1: Failing test:** analytics for a schedule with one shift that has no staff returns `hardViolations >= 1` (today it returns 0).
- [ ] **Step 2: Run it, see it fail.**
- [ ] **Step 3: Implement both parts.**
- [ ] **Step 4: Run focused tests.**
- [ ] **Step 5: Commit** `fix(analytics): issue counts come from the rule engine; charts scale with their card`

---

### Task 3: Wording that fits the unit and the moment; the banner ends when the work is done

**Files:**

- Modify: `src/app/schedule/[id]/page.tsx`, the Staff page legend (`src/app/staff/page.tsx` or the component that holds "ICU competency levels"), `src/lib/onboarding/guide.ts` (and the banner component that reads it), `src/app/setup/page.tsx`
- Test: the existing tests for `guide.ts` (extend); others as below
- Docs: `CHANGELOG.md`

**Behaviour:**

1. Schedule page, fairness note: replace "some are unavoidable when ICU supervision requirements limit which staff can work each shift" with "some are unavoidable when charge, supervision and rest rules limit who can work each shift".
2. Schedule page, compliance card subtitle: "Must fix before publishing" while the schedule is a draft; "Needs cover or a fix" once it is published.
3. Staff page legend title: "Competency levels" (not "ICU competency levels"). The level descriptions stay.
4. The "Next step" banner: once any schedule is published, no "Next step" banner is shown on any page. Find why "Next: review your staff list." persists after publishing (the step state in `guide.ts`) and fix the cause, not only the symptom; say in the report what the cause was.
5. Import page: when the database holds no staff, the red "Warning: Data Reset … delete ALL existing data" block and the "Yes, Delete and Import" confirmation are not shown; the import goes ahead on one click. With staff present, both stay as today.

- [ ] **Step 1: Failing tests:** guide: with a published schedule the guide returns no next-step message; with staff imported and no schedule it returns the right next step (pin the existing behaviour first).
- [ ] **Step 2: Run, see the first fail.**
- [ ] **Step 3: Implement all five.**
- [ ] **Step 4: Run focused tests.**
- [ ] **Step 5: Commit** `fix(ui): wording fits the unit and the schedule's state; next-step banner ends after publishing; first import has no delete warning`

---

### Task 4: A day grid and a night grid, in the Excel sheet, the import, the screens and the demo sample

**Files:**

- Modify: `src/lib/import/parse-excel.ts`, `src/app/api/import/route.ts` (import, and the template it serves), any export of census bands
- Modify: the Band Thresholds tab (`src/app/census/page.tsx`), the Census Bands tab under Rules (`src/app/rules/page.tsx` or its component) and `src/app/api/census-bands/**`
- Modify: `src/lib/demo/sample-hospital.ts`, `public/sample-hospital-data.xlsx` (regenerate with `npx tsx scripts/build-sample-workbook.ts`), `src/__tests__/integration/sample-workbook.test.ts`
- Test: the parse-excel tests, the census-bands API tests, `sample-workbook.test.ts`
- Docs: `docs/DEMO-SETUP.md`, `docs/09-using-the-app.md`, `RULES_SPECIFICATION.md` (census bands: night numbers), `docs/KNOWN-TRAPS.md` (remove "no screen to edit night numbers" if present), `CHANGELOG.md`, `package.json` and `CLAUDE.md` version 1.13.1

**Behaviour:**

1. Census Bands sheet: three optional columns `Night RNs`, `Night LVNs`, `Night CNAs` (also accept `Night LPNs`). Blank or missing = same as day, stored as null. A value must be a whole number, zero or more; otherwise the row gets the same kind of error the day columns give. The import writes `required_rns_night`, `required_lpns_night`, `required_cnas_night`. The template and any export carry the three columns.
2. Band Thresholds tab and Rules → Census Bands show day and night for each role (for example a "Day" and a "Night" group of three columns; a blank night number is shown as the day number in muted text). Where Rules → Census Bands lets a manager edit a band, the form has the three night fields (blank = same as day) and the API accepts and stores them.
3. Demo sample, unit row: description "Medical-Surgical and Swing Bed, 21 beds, usual census 8 to 12"; Min Staff Day 3, Min Staff Night 2.
4. Demo sample, grid:

   | Band                  | Patients | Day RN / LVN / CNA | Night RN / LVN / CNA |
   | --------------------- | -------- | ------------------ | -------------------- |
   | Low Census (blue)     | 1–5      | 1 / 1 / 1          | 1 / 1 / 0            |
   | Normal Census (green) | 6–12     | 2 / 1 / 2          | 2 / 1 / 1            |
   | High Census (yellow)  | 13–18    | 3 / 1 / 2          | 3 / 1 / 1            |
   | Critical Census (red) | 19–21    | 3 / 2 / 3          | 3 / 2 / 2            |

5. Demo sample, roster: add two full-time CNAs (FTE 0.9, Level 2, home unit Med-Surg, one preferring days and one preferring nights; plausible names not already used). Change no RN or LVN row. If the fill test below does not pass on every alignment and seed already in `sample-workbook.test.ts`, add CNAs one at a time (full-time, alternating day and night preference) until it does, and report the final count.
6. `sample-workbook.test.ts`: every day shift holds exactly 2 RN + 1 LVN + 2 CNA and every night shift exactly 2 RN + 1 LVN + 1 CNA; no agency shifts; zero staffing violations; the other existing assertions (callout candidates, leave approval creates coverage requests, snapshot Staff sheet equals the code's) still hold, with staff counts updated.

- [ ] **Step 1: Failing tests:** parse-excel: a Census Bands row with `Night CNAs` = 1 parses to `requiredCnasNight: 1`; a row without the columns parses with the three night fields null; a negative night number is an error. API: creating or updating a band with night numbers stores them. Sample: the day and night mix assertions above.
- [ ] **Step 2: Run, see them fail.**
- [ ] **Step 3: Implement parts 1 to 5; regenerate the snapshot.**
- [ ] **Step 4: Run the focused tests** (`rtk proxy npx vitest run src/__tests__/integration/sample-workbook.test.ts` and the parse-excel and census-bands tests).
- [ ] **Step 5: Commit** `feat(staffing): day and night numbers in the Excel sheet, the import and the grid screens; demo sample staffs 5 by day and 4 by night`

---

## After the last task

- [ ] `npm run verify` and `npm run ground-truth`.
- [ ] Controller checks on the running app: a callout candidate card (no fact shown with both a tick and a cross), Analytics at a 900-pixel-wide window, the Band Thresholds tab, and a fresh sample generated at 5 by day and 4 by night.
- [ ] Do not merge and do not deploy.
