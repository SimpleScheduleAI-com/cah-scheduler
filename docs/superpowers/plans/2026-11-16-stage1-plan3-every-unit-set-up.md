# Stage 1 Plan 3: Every Unit Set Up Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every unit in the hospital, not only the first, has its shifts and its staffing grid, can be edited from the Units page and can be scheduled from the screens; the demo sample holds a Med-Surg/Swing unit and an ICU, each with its own staff.

**Architecture:** One module, `src/lib/units/setup.ts`, creates a unit's default shifts and default grid when they are missing; the import, "Add Unit" and application start-up all call it. The Units page gains two editors that use the existing shift-definition and census-band APIs. The sample workbook is built from code as today, with a second unit.

**Tech Stack:** Next.js 16 App Router, TypeScript strict, Drizzle + better-sqlite3, Vitest, xlsx.

**Spec:** `docs/superpowers/specs/2026-11-14-stage1-role-and-unit-foundations-design.md`, section 7.6 (and the parts of section 11 that concern two units being importable and schedulable from the screens). `docs/superpowers/specs/2026-11-15-fair-hours-design.md` section 11 binds too: the fair-hours bounds stay green.

## Global Constraints

- Branch `stage1/truth-first`. Never commit to `main`; never push, merge or deploy.
- The commit gate is binding: all tests pass, `tsc` errors at most 22, prettier clean on staged files. Prettier only on files you change.
- Never read or write `cah-scheduler.db`; tests use a scratch database through `DATABASE_PATH`.
- No change to the generator (`src/lib/engine/scheduler/`), to any rule (`src/lib/engine/rules/`) or to `src/lib/staffing/`. Rule count stays 22 in this plan (Unit Qualification is Plan 4).
- The fair-hours bounds (`src/__tests__/integration/fair-hours.test.ts`) and the role-mix tests keep passing; a bound is never loosened to make a roster fit.
- Stored roles are "RN", "LPN", "CNA"; "LVN" is display only, through `roleLabel`.
- Units are matched by name. Wherever a unit name typed by a person or read from a file is compared with a stored unit, the comparison ignores case and surrounding spaces, and the stored value is the unit's own name.
- Default shifts for a unit: "Day Shift" 07:00–19:00 and "Night Shift" 19:00–07:00, 12 hours, charge nurse required, counts toward staffing, active.
- The demo sample keeps James Wilson (RN, Level 5, charge, nights, Med-Surg) and Olivia Bennett (per-diem RN, Med-Surg).
- In the sample no nurse is cross-trained and each nurse's home unit is one of the two units (float and per-diem rows included), because units are not yet aware of each other (Plan 4).
- Version becomes 1.15.0 in the last task. Commit messages end with `Co-Authored-By: Claude <noreply@anthropic.com>` and no other trailer.

## Review Focus

1. An existing database with a second unit that has no shifts or grid: after start-up it has both, and nothing belonging to the first unit changed.
2. A workbook whose Staff sheet says "icu" or " ICU " for a unit named "ICU": the nurse is stored with home unit "ICU" and no warning; "Surgery" with no such unit: stored as typed, with a warning naming the row.
3. Deleting or deactivating a unit's last active shift: creating a schedule for it is refused with a message that says where to add shifts; nothing half-created is left.
4. Editing one unit's grid never changes another unit's.
5. A unit added by hand ("Add Unit") can be scheduled straight away.

---

### Task 1: Defaults for every unit; unit names matched properly; no schedule without shifts

**Files:**

- Create: `src/lib/units/setup.ts`, `src/lib/units/names.ts`
- Modify: `src/app/api/import/route.ts` (replace `createDefaultShiftDefinitions(units)` which uses `units[0]` only, and `createDefaultCensusBands(unitNames[0])`), `src/app/api/units/route.ts` (POST), `src/app/api/schedules/route.ts` (POST), `src/lib/import/parse-excel.ts` (unit matching and the warning), the application's start-up path (find the one place that runs once per server start: `src/instrumentation.ts` if it exists, else where the database is opened in `src/db/index.ts`)
- Test: `src/__tests__/units/setup.test.ts`, `src/__tests__/units/names.test.ts`, the import tests, the schedules route tests

**Interfaces (produces):**

```ts
// src/lib/units/names.ts
/** Trimmed, case-insensitive match of `typed` against `unitNames`; returns the stored name or null. */
export function matchUnitName(
  typed: string,
  unitNames: readonly string[],
): string | null;

// src/lib/units/setup.ts
/** Creates what the unit lacks: the two default shifts when it has no shift definition at all,
 *  and the default grid when it has no census band at all. Never changes existing rows.
 *  Returns what it created. Runs inside the caller's transaction when given one. */
export function ensureUnitDefaults(unitName: string): {
  shiftsCreated: number;
  bandsCreated: number;
};
/** ensureUnitDefaults for every unit in the unit table. */
export function ensureAllUnitDefaults(): {
  units: number;
  shiftsCreated: number;
  bandsCreated: number;
};
```

**Behaviour:**

1. Import: every unit on the Units sheet ends with its two default shifts; a unit with no row on the Census Bands sheet gets the default grid (the numbers `createDefaultCensusBands` uses today), a unit with rows keeps exactly its rows. The default shifts' `required_staff_count` stays what the import writes today for the first unit.
2. "Add Unit" (`POST /api/units`) calls `ensureUnitDefaults` for the new unit in the same transaction.
3. Start-up: `ensureAllUnitDefaults()` runs once per server start, after the database is ready; failures are logged and never stop the server.
4. Staff sheet: Home Unit and each Cross-Trained Unit are matched with `matchUnitName` against the workbook's Units sheet; a match stores the unit's own name; no match stores the text as typed and adds a warning `Staff row N (First Last): unit "X" is not on the Units sheet`.
5. Census Bands sheet: the Unit column is matched the same way; no match is an error for that row (as an unknown unit is today, if it is; otherwise a warning with the same wording as item 4 and the row is skipped).
6. `POST /api/schedules`: the unit in the request is matched with `matchUnitName` against stored units; when the unit has no active shift definition the request is refused with HTTP 400 and `{ error: "This unit has no shifts set up yet. Add its shifts under Units, then create the schedule." }`, and no schedule row is created.

- [ ] **Step 1: Failing tests**
  - `matchUnitName(" icu ", ["Med-Surg", "ICU"])` → "ICU"; `("Surgery", …)` → null; `("", …)` → null.
  - `ensureUnitDefaults` on a unit with nothing → 2 shifts and the default bands; called again → creates nothing; on a unit that has one shift definition and no bands → 0 shifts, default bands; another unit's rows are untouched (Review Focus 1 and 4).
  - Import of a two-unit workbook: both units have Day and Night shifts; the unit without band rows has the default grid; the unit with band rows has exactly those.
  - Import with home unit " icu " → stored "ICU", no warning; with "Surgery" → warning naming the row (Review Focus 2).
  - `POST /api/units` then `POST /api/schedules` for that unit → schedule created with shifts for every day (Review Focus 5).
  - `POST /api/schedules` for a unit whose shift definitions are all inactive → 400 with the exact message, and the schedule table is unchanged (Review Focus 3).
- [ ] **Step 2: Run, see them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the focused tests and the integration folder.**
- [ ] **Step 5: Commit** `feat(units): every unit gets its shifts and a grid; unit names are matched ignoring case; no schedule for a unit without shifts`

---

### Task 2: The Units page shows and edits each unit's shifts and grid

**Files:**

- Modify: `src/app/settings/units/page.tsx` (and small components beside it if the file would pass about 700 lines), `src/app/api/shift-definitions/**`, `src/app/api/census-bands/**` only where the page needs something they lack
- Test: the shift-definition and census-band API tests; pure helpers extracted from the page

**Behaviour:**

1. Each unit card on the Units page gains two sections below its existing settings: **Shifts** (name, start, end, hours, charge nurse required, active; Edit and Add) and **Staffing grid** (the unit's census bands: tier, patient range, day RN / LVN / CNA, night RN / LVN / CNA; Edit, with blank night = same as day shown in muted text, as on the Rules page).
2. Saving a shift or a band calls the existing API; a rejected save keeps the form open and shows the API's error (same pattern as `saveBand` on the Rules page). End time earlier than start time means the shift ends the next day; hours are computed from the two times and shown, not typed.
3. A unit's last active shift cannot be deactivated or deleted from this page: the control is disabled with the note "A unit needs at least one active shift." (The API keeps allowing it; Task 1's refusal covers that path.)
4. Rules → Census Bands lists the bands grouped by unit with the unit's name as a heading and a link "Edit on the Units page" (it keeps its own edit form).
5. The schedule list's "New Schedule" dialog lists every unit by name; choosing a unit with no active shift shows Task 1's message from the API.

- [ ] **Step 1: Failing tests** for whatever is logic: the hours-from-times helper (07:00–19:00 → 12; 19:00–07:00 → 12; 07:00–15:30 → 8.5), the "last active shift" rule as a pure function, and any API gap you had to close (for example updating a shift definition's times recomputes `durationHours`).
- [ ] **Step 2: Run, see them fail.**
- [ ] **Step 3: Implement.** Reuse the Rules page's band-form fields; do not write a second validation.
- [ ] **Step 4: Run focused tests.** List in the report the file:line of each screen change for the controller's browser check.
- [ ] **Step 5: Commit** `feat(units): the Units page shows and edits each unit's shifts and staffing grid`

---

### Task 3: The demo sample is a two-unit hospital: Med-Surg/Swing and ICU

**Files:**

- Modify: `src/lib/demo/sample-hospital.ts`, `public/sample-hospital-data.xlsx` (regenerate), `src/__tests__/integration/sample-harness.ts`, `sample-workbook.test.ts`, `fair-hours.test.ts`
- Docs: `docs/DEMO-SETUP.md`, `docs/09-using-the-app.md`

**The second unit (the Med-Surg unit and its 31 staff do not change):**

- Unit row: "ICU", description "Intensive Care, 4 beds, usual census 2 to 3", Min Staff Day 2, Min Staff Night 2, the other columns as Med-Surg's.
- Grid (day and night the same, so night columns blank):

  | Band                  | Patients | RN  | LVN | CNA |
  | --------------------- | -------- | --- | --- | --- |
  | Low Census (blue)     | 1–1      | 1   | 0   | 0   |
  | Normal Census (green) | 2–3      | 2   | 0   | 0   |
  | High Census (yellow)  | 4–4      | 3   | 0   | 0   |

  (Low census still needs two people: the unit minimum of 2 adds one any-role place.)

- Weekly need at normal census: 2 RN × 2 shifts × 7 days × 12 h = 336 h. Regular staff: 9 full-time RNs (0.9 FTE, 324 h) and 2 part-time RNs (0.6 FTE, 48 h) = 372 h, 111% of need. Reserve: 1 per-diem RN. No LVN and no CNA in the ICU. That is 12 ICU staff; the sample has 43 staff in all.
- Levels and charge: two Level 5 charge-qualified (one prefers days, one nights); four Level 4 charge-qualified (two prefer nights or have no preference, two prefer days or none); three Level 3; two Level 2 (they may work the ICU only with a Level 4+ on the shift, which the charge nurse provides). No Level 1.
- Shift preference: nurses who prefer nights or have no preference hold at least 168 contract hours; the same for days. State the sums in a comment.
- Every ICU nurse has home unit "ICU"; nobody is cross-trained. Names are new and plausible; none reuses a name already in the sample or removed from it earlier.
- One approved leave row for an ICU RN (five days, 9 to 13 days out) so the ICU schedule has leave to plan around.

**Tests:**

- `sample-workbook.test.ts`: the workbook has two units, 43 staff, both grids as written; both units import with shifts; for each seed and alignment already used, a Med-Surg schedule and an ICU schedule are created for the same dates and generated one after the other (Med-Surg first); Med-Surg's existing exact-fill assertions hold unchanged; every ICU shift holds exactly 2 RNs, has a charge nurse who `canBeCharge`, and has no Level 2 without a Level 4+ on the shift; 0 hard violations from `evaluateSchedule` for each schedule; no agency assignment; **no nurse holds an assignment in the other unit's schedule** (each unit staffed by its own people).
- `fair-hours.test.ts`: bounds 1 to 6 are asserted for the ICU schedule as well (bound 1 with the ICU's mix). Bounds 7 and 8 stay on Med-Surg.

- [ ] **Step 1: Write the failing assertions** (two units, ICU fill, ICU bounds).
- [ ] **Step 2: Run, see them fail.**
- [ ] **Step 3: Add the unit and its roster; regenerate the snapshot.**
- [ ] **Step 4: Run both files.** If an ICU bound fails, adjust the ICU roster within the rules above (preferences, who is charge-qualified, at most one regular nurse more or fewer while staying within 105–115% of need) and say what changed. Do not change the generator and do not loosen a bound; if it cannot be met, stop and report BLOCKED with the numbers for every run.
- [ ] **Step 5: Update the two docs. Commit** `feat(demo): the sample is a two-unit hospital - Med-Surg/Swing and ICU, each with its own staff`

---

### Task 4: Documentation and version 1.15.0

**Files:** `RULES_SPECIFICATION.md` (units: defaults, name matching, the ICU rules that apply by unit name), `docs/08-configuration.md`, `docs/09-using-the-app.md`, `docs/ARCHITECTURE.md`, `docs/DECISIONS.md` (the sample's second unit is an ICU, not the ER the Stage 1 design named: founder's request of 2026-11-15, so the ICU rules can be shown; nobody is cross-trained until units are aware of each other), `docs/KNOWN-TRAPS.md` (start-up creates missing defaults; a unit's nurses are "home staff" by exact stored name, which is why names are normalised at import), `docs/superpowers/ROADMAP-2026-11.md`, `CHANGELOG.md` (1.15.0), `package.json`, `package-lock.json` (two version fields), `CLAUDE.md`.

- [ ] **Step 1: Write the docs** (every statement true of the code at head). **Step 2: Format only these files.** **Step 3: Commit** `docs: every unit set up - rules spec, guides, decisions, traps (v1.15.0)`

---

## After the last task

- [ ] `npm run verify` and `npm run ground-truth`.
- [ ] Whole-plan review on the most capable model, one fix wave, one scoped re-review.
- [ ] Controller walk-through on the running app: reset, download the sample, import; Units page shows both units with shifts and grid; create and generate a Med-Surg schedule and an ICU schedule; both fill; publish both.
- [ ] Do not merge and do not deploy.
