# Stage 1, Plan 1 of 5 — Truth First (staffing need and coverage by role)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every screen, score and rule computes "who is needed" and "who is
short" on a shift from one shared calculation that understands RN / LVN / CNA,
so the app can never again report a shift as covered while it is short of a
role.

**Architecture:** Two pure modules, `src/lib/staffing/need.ts` (need for one
shift) and `src/lib/staffing/coverage.ts` (who is short, given the roles
present). `buildContext` computes need once per shift and attaches it; the
`min-staff` rule, the schedule page route, dashboard, analytics, audit
snapshot and both scorers consume those two modules and nothing else. The
generator stays role-blind in this plan but fills to the same headcount the
checker demands; it becomes role-aware in Plan 2.

**Tech Stack:** TypeScript (strict), Next.js 16 App Router, Drizzle +
better-sqlite3, Vitest.

**Spec:** `docs/superpowers/specs/2026-11-14-stage1-role-and-unit-foundations-design.md`
(sections 7.1, 7.2, 7.3, 7.8 and step 1 of section 10). Read it before any
task.

**Stage 1 is five plans, one per step of the spec's section 10.** Plans 2–5
(generator by role; every unit set up; units aware of each other; generate all
units) are written after the plan before them lands, because each depends on
exact names this one produces.

## Global Constraints

- Work on branch `stage1/truth-first`, cut from `main`. Never commit to `main`.
- **Do not deploy this plan to the hosted demo on its own.** After it, the
  checker demands role mix the generator does not yet produce; it ships
  together with Plan 2.
- The pre-commit gate (`npm run verify`) runs on every commit: all tests pass,
  `tsc` errors ≤ 22 (`scripts/tsc-baseline.json`; may never rise), staged
  files prettier-clean. Never bypass it; `VERIFY_SKIP_TESTS=1` is for
  docs-only commits.
- Never run prettier repo-wide. If a file you must touch is not already
  prettier-clean, reformat it in its own formatting-only commit first.
- Shell output is filtered by the `rtk` hook. Use `rtk proxy <cmd>` whenever
  you need raw output (`git diff`, `grep`, `npx prettier`, `npx vitest`).
- Never touch `cah-scheduler.db` in the repo root from tests or scripts. Route
  tests use the scratch-database pattern in
  `src/__tests__/schedules/dashboard-schedule-coverage.test.ts`.
- Schema changes are additive columns with defaults only.
- `staff.role` keeps the stored values `RN | LPN | CNA`. "LVN" is a display
  label for `LPN`.
- Existing tests change only where this plan changes the behavior they pin;
  say why in the commit message.
- Week and weekend date math goes through `src/lib/date/week.ts`.
- New optional fields on shared types (`ShiftInfo`, `CensusBandInfo`) must be
  optional, so existing test literals keep type-checking.
- One `CHANGELOG.md` entry, `v1.12.0`, is created in Task 3 and extended by
  each later task that changes behavior. Match the style of the entries above
  it.

## Review Focus

Inputs the spec implies but that are easy to miss. Each has a pinned test in
the task named.

1. A person on the shift whose role is unknown, or who is missing from the
   staff map: counts only toward any-role places, never crashes (Task 2).
2. A staffing band with only some night numbers filled in: each role falls
   back to its own day number independently (Task 1).
3. A shift whose `censusBandId` points to a band that no longer exists: falls
   back to tier colour + unit, then patient count, then the plain headcount;
   need is never zero by accident (Task 1).
4. A shift whose unit has no unit row (no floor available): no floor is
   applied and nothing throws (Task 1).
5. A shift with more people than places but short of a role (five CNAs, no
   RN): reported short, and never shown as "excess staff" only (Tasks 2, 7).

---

### Task 1: Need for one shift

**Files:**

- Create: `src/lib/staffing/need.ts`
- Test: `src/__tests__/staffing/need.test.ts`

**Interfaces:**

- Produces:

```ts
export interface ShiftNeed {
  rn: number;
  lvn: number;
  cna: number;
  /** Places any role may fill: untyped headcount, or the unit-floor top-up. */
  anyRole: number;
  /** rn + lvn + cna + anyRole */
  total: number;
  chargeRequired: boolean;
  /** true when the numbers came from a staffing band */
  typed: boolean;
}
export interface NeedShiftInput {
  shiftType: string; // "day" | "night" | "evening" | "on_call"
  unit: string;
  requiredStaffCount: number; // raw: shift value, else shift definition value
  acuityExtraStaff: number;
  censusBandId: string | null;
  acuityLevel: string | null; // tier colour
  actualCensus: number | null;
  requiresChargeNurse: boolean;
}
export interface NeedBand {
  id: string;
  unit?: string; // absent = matches any unit (legacy callers and tests)
  color?: string;
  minPatients: number;
  maxPatients: number;
  requiredRNs: number;
  requiredLPNs: number;
  requiredCNAs: number;
  requiredRNsNight?: number | null;
  requiredLPNsNight?: number | null;
  requiredCNAsNight?: number | null;
}
export interface NeedUnitFloor {
  minStaffDay: number;
  minStaffNight: number;
}
export function computeShiftNeed(
  shift: NeedShiftInput,
  bands: readonly NeedBand[],
  floor: NeedUnitFloor | null,
): ShiftNeed;
```

Rules `computeShiftNeed` implements, in this order:

1. `shiftType === "on_call"`: `anyRole = requiredStaffCount`, all roles 0,
   `typed = false`, no floor, no band.
2. Pick the band, considering only bands whose `unit` is absent or equals
   `shift.unit`: by `censusBandId`; else by `color === acuityLevel`; else the
   band whose patient range contains `actualCensus`.
3. Band found: `rn/lvn/cna` from the band; for `shiftType === "night"` use
   each night number when it is a number, else that role's day number.
   `acuityExtraStaff` is ignored. `typed = true`.
4. No band: `anyRole = requiredStaffCount`, `rn = acuityExtraStaff`,
   `typed = false`.
5. Floor (when `floor` is not null): `min = shiftType === "day" ?
minStaffDay : minStaffNight`; if `total < min`, add the difference to
   `anyRole`.
6. `chargeRequired = requiresChargeNurse`.

- [ ] **Step 1: Write the failing tests** in
      `src/__tests__/staffing/need.test.ts`. Use this band and helper:

```ts
const green: NeedBand = {
  id: "g",
  unit: "Med-Surg",
  color: "green",
  minPatients: 6,
  maxPatients: 12,
  requiredRNs: 2,
  requiredLPNs: 1,
  requiredCNAs: 1,
};
const shift = (o: Partial<NeedShiftInput> = {}): NeedShiftInput => ({
  shiftType: "day",
  unit: "Med-Surg",
  requiredStaffCount: 4,
  acuityExtraStaff: 0,
  censusBandId: "g",
  acuityLevel: "green",
  actualCensus: null,
  requiresChargeNurse: true,
  ...o,
});
```

Tests and their assertions:

| Test name                                          | Call                                                                                                                                                                                                                          | Expect                                                                                                     |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| counts LVNs from the band                          | `computeShiftNeed(shift(), [green], null)`                                                                                                                                                                                    | `{ rn: 2, lvn: 1, cna: 1, anyRole: 0, total: 4, chargeRequired: true, typed: true }`                       |
| night uses night numbers where present             | band `{...green, requiredRNsNight: 1}`, `shift({ shiftType: "night" })`                                                                                                                                                       | `rn: 1, lvn: 1, cna: 1, total: 3`                                                                          |
| night falls back per role                          | band `{...green, requiredRNsNight: null, requiredCNAsNight: 0}`, night                                                                                                                                                        | `rn: 2, lvn: 1, cna: 0`                                                                                    |
| evening uses day numbers                           | band with `requiredRNsNight: 1`, `shift({ shiftType: "evening" })`                                                                                                                                                            | `rn: 2`                                                                                                    |
| unit floor tops up with any-role places            | ER band `{ id: "e", unit: "ER", color: "green", minPatients: 2, maxPatients: 4, requiredRNs: 1, requiredLPNs: 0, requiredCNAs: 0 }`, `shift({ unit: "ER", censusBandId: "e" })`, floor `{ minStaffDay: 2, minStaffNight: 1 }` | `{ rn: 1, anyRole: 1, total: 2 }`                                                                          |
| evening uses the night floor                       | same ER band, `shiftType: "evening"`, floor `{ minStaffDay: 3, minStaffNight: 1 }`                                                                                                                                            | `total: 1`                                                                                                 |
| never matches another unit's band                  | `shift({ unit: "ER", censusBandId: null, acuityLevel: null, actualCensus: 8, requiredStaffCount: 2 })`, `[green]`                                                                                                             | `typed: false, anyRole: 2, rn: 0`                                                                          |
| stale band id falls back to colour and unit        | `shift({ censusBandId: "deleted" })`, `[green]`                                                                                                                                                                               | `typed: true, rn: 2`                                                                                       |
| stale id and no colour falls back to patient count | `shift({ censusBandId: "deleted", acuityLevel: null, actualCensus: 7 })`                                                                                                                                                      | `typed: true, rn: 2`                                                                                       |
| nothing matches: plain headcount                   | `shift({ censusBandId: null, acuityLevel: null, requiredStaffCount: 3 })`, `[]`                                                                                                                                               | `{ rn: 0, lvn: 0, cna: 0, anyRole: 3, total: 3, typed: false }`                                            |
| acuity extras count as RN need only without a band | `shift({ censusBandId: null, acuityLevel: null, requiredStaffCount: 3, acuityExtraStaff: 1 })`, `[]`                                                                                                                          | `rn: 1, anyRole: 3, total: 4`; and with `[green]`, `censusBandId: "g"`, `acuityExtraStaff: 1` → `total: 4` |
| on-call never takes the band                       | `shift({ shiftType: "on_call", requiredStaffCount: 1 })`, `[green]`, floor `{ minStaffDay: 3, minStaffNight: 2 }`                                                                                                             | `{ rn: 0, lvn: 0, cna: 0, anyRole: 1, total: 1, typed: false }`                                            |
| band with no unit matches any unit                 | band `{...green, unit: undefined}`, `shift({ unit: "ICU" })`                                                                                                                                                                  | `typed: true`                                                                                              |
| null floor applies no floor                        | `shift({ censusBandId: null, acuityLevel: null, requiredStaffCount: 1 })`, `[]`, `null`                                                                                                                                       | `total: 1`                                                                                                 |

- [ ] **Step 2: Run to verify they fail**

Run: `rtk proxy npx vitest run src/__tests__/staffing/need.test.ts`
Expected: FAIL, cannot resolve `@/lib/staffing/need`.

- [ ] **Step 3: Implement `computeShiftNeed` in `src/lib/staffing/need.ts`**
      exactly per the six rules above. Pure: no imports from `@/db`.

- [ ] **Step 4: Run to verify they pass**

Run: `rtk proxy npx vitest run src/__tests__/staffing/need.test.ts`
Expected: 14 passed.

- [ ] **Step 5: Commit**

```bash
git add src/lib/staffing/need.ts src/__tests__/staffing/need.test.ts
git commit -m "feat(staffing): one calculation of staffing need per shift, by role"
```

---

### Task 2: Coverage by role, and the role label

**Files:**

- Create: `src/lib/staffing/labels.ts`, `src/lib/staffing/coverage.ts`
- Test: `src/__tests__/staffing/coverage.test.ts`

**Interfaces:**

- Consumes: `ShiftNeed` from Task 1.
- Produces:

```ts
// labels.ts
/** Display label for a stored role. "LPN" → "LVN" unless
 *  process.env.NEXT_PUBLIC_VOCATIONAL_NURSE_LABEL === "LPN". Others unchanged. */
export function roleLabel(role: string): string;

// coverage.ts
export interface RoleCounts {
  rn: number;
  lvn: number;
  cna: number;
  anyRole: number;
}
export interface Coverage {
  /** people present by stored role; `other` = unknown or missing role */
  have: { rn: number; lvn: number; cna: number; other: number };
  filled: RoleCounts;
  short: RoleCounts;
  shortTotal: number;
  /** places held by a higher license than the place needs */
  overQualified: number;
  /** people left over after every place is filled or cannot be filled */
  surplus: number;
}
export function computeCoverage(
  roles: readonly string[],
  need: ShiftNeed,
): Coverage;
/** "2 RN, 1 LVN, 1 CNA" — zero counts omitted; any-role as "1 any role";
 *  all zero → "none" */
export function formatCounts(c: {
  rn: number;
  lvn: number;
  cna: number;
  anyRole?: number;
}): string;
/** "RN 1/2 · LVN 1/1 · CNA 1/1" for a typed need (roles with need 0 omitted,
 *  any-role shown as "Any 1/1"); "2/3 staff" for an untyped need */
export function formatCoverageLine(need: ShiftNeed, coverage: Coverage): string;
```

Covering order (spec 7.2): RNs fill RN places. LVN places take LVNs first,
then spare RNs. CNA places take CNAs first, then spare LVNs, then spare RNs.
Any-role places take whoever is left, unknown roles included. A lower license
never fills a higher place. `overQualified` counts RN-in-LVN, RN-in-CNA and
LVN-in-CNA places only (not any-role places).

- [ ] **Step 1: Write the failing tests.** Helper:
      `const need = (rn, lvn, cna, anyRole = 0): ShiftNeed => ({ rn, lvn, cna, anyRole, total: rn + lvn + cna + anyRole, chargeRequired: false, typed: rn + lvn + cna > 0 })`.

| Test name                                   | `computeCoverage(roles, need)`                   | Expect                                                                              |
| ------------------------------------------- | ------------------------------------------------ | ----------------------------------------------------------------------------------- |
| exact mix is covered                        | `["RN","RN","LPN","CNA"]`, `need(2,1,1)`         | `shortTotal: 0, overQualified: 0, surplus: 0`                                       |
| short of an RN is short however many others | `["RN","LPN","CNA"]`, `need(2,1,1)`              | `short: { rn: 1, lvn: 0, cna: 0, anyRole: 0 }, shortTotal: 1`                       |
| an RN covers the LVN place                  | `["RN","RN","RN","CNA"]`, `need(2,1,1)`          | `shortTotal: 0, overQualified: 1`                                                   |
| RN and LVN cover CNA places                 | `["RN","LPN"]`, `need(0,0,2)`                    | `shortTotal: 0, overQualified: 2`                                                   |
| a CNA never covers an RN place              | `["RN","CNA","CNA"]`, `need(2,0,1)`              | `short.rn: 1, shortTotal: 1, surplus: 1`                                            |
| an LVN never covers an RN place             | `["LPN","LPN","CNA"]`, `need(1,1,1)`             | `short.rn: 1, surplus: 1`                                                           |
| five CNAs and no RN is short, not just over | `["CNA","CNA","CNA","CNA","CNA"]`, `need(2,0,1)` | `short.rn: 2, shortTotal: 2, surplus: 4`                                            |
| any-role places take whoever is left        | `["RN","CNA"]`, `need(1,0,0,1)`                  | `shortTotal: 0`; and `["CNA","CNA"]` → `short.rn: 1, filled.anyRole: 1, surplus: 1` |
| unknown role fills only any-role places     | `["RN","TECH"]`, `need(1,0,1)`                   | `short.cna: 1, have.other: 1, surplus: 1`                                           |
| untyped headcount                           | `["", "x"]`, `need(0,0,0,3)`                     | `short.anyRole: 1, shortTotal: 1`                                                   |
| empty shift                                 | `[]`, `need(2,1,1)`                              | `shortTotal: 4`                                                                     |

Formatting and label tests:

```ts
expect(roleLabel("LPN")).toBe("LVN");
expect(roleLabel("RN")).toBe("RN");
expect(formatCounts({ rn: 2, lvn: 1, cna: 1 })).toBe("2 RN, 1 LVN, 1 CNA");
expect(formatCounts({ rn: 1, lvn: 0, cna: 0, anyRole: 1 })).toBe(
  "1 RN, 1 any role",
);
expect(formatCounts({ rn: 0, lvn: 0, cna: 0 })).toBe("none");
const n = need(2, 1, 1);
expect(formatCoverageLine(n, computeCoverage(["RN", "LPN", "CNA"], n))).toBe(
  "RN 1/2 · LVN 1/1 · CNA 1/1",
);
const u = need(0, 0, 0, 3);
expect(formatCoverageLine(u, computeCoverage(["RN", "RN"], u))).toBe(
  "2/3 staff",
);
```

Plus one test that sets `process.env.NEXT_PUBLIC_VOCATIONAL_NURSE_LABEL = "LPN"`
(restore afterwards) and expects `roleLabel("LPN")` to be `"LPN"`.

- [ ] **Step 2: Run to verify they fail**

Run: `rtk proxy npx vitest run src/__tests__/staffing/coverage.test.ts`
Expected: FAIL, modules not found.

- [ ] **Step 3: Implement** `roleLabel`, `computeCoverage`, `formatCounts`,
      `formatCoverageLine`. Pure; `coverage.ts` may import `labels.ts` and
      the `ShiftNeed` type only. `roleLabel` must read the env var at call
      time, not at module load.

- [ ] **Step 4: Run to verify they pass**

Run: `rtk proxy npx vitest run src/__tests__/staffing/`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add src/lib/staffing/labels.ts src/lib/staffing/coverage.ts src/__tests__/staffing/coverage.test.ts
git commit -m "feat(staffing): coverage by role with covering-down, plus LVN label helper"
```

---

### Task 3: Night numbers in the schema; need attached to every shift in the rule context

**Files:**

- Modify: `src/db/schema.ts` (`censusBand`, ~line 328)
- Modify: `src/lib/engine/rules/types.ts` (`ShiftInfo`, `CensusBandInfo`)
- Modify: `src/lib/engine/rule-engine.ts` (`buildContext`: band mapping ~line
  190, the override loop ~lines 207–224)
- Modify: `src/__tests__/helpers/context.ts` (nothing required; add
  `makeNeed` helper)
- Modify: `CHANGELOG.md`, `package.json` (version `1.12.0`)
- Test: `src/__tests__/staffing/build-context-need.test.ts` (scratch-DB
  pattern)

**Interfaces:**

- Consumes: `computeShiftNeed`, `ShiftNeed`, `NeedBand` (Task 1).
- Produces:
  - `census_band` columns `required_rns_night`, `required_lpns_night`,
    `required_cnas_night`: nullable integers, no default. Drizzle fields
    `requiredRNsNight`, `requiredLPNsNight`, `requiredCNAsNight`.
  - `CensusBandInfo` gains optional `unit?: string`, `color?: string`,
    `requiredRNsNight?: number | null`, `requiredLPNsNight?: number | null`,
    `requiredCNAsNight?: number | null` (so it is assignable to `NeedBand`).
  - `ShiftInfo` gains optional `need?: ShiftNeed`.
  - `export function shiftNeed(shift: ShiftInfo, context: Pick<RuleContext,
"censusBands" | "unitConfig">): ShiftNeed` in
    `src/lib/staffing/need.ts`: returns `shift.need` when present, else
    `computeShiftNeed` from the shift's own fields, `context.censusBands` and
    `context.unitConfig` (null config → null floor). This is the only way
    rules and scorers read need. `need.ts` and `rules/types.ts` now refer to
    each other's types: use `import type` on both sides.
  - In `buildContext`, for **every** shift: compute need from the raw
    shift/definition values, the unit-filtered bands and the schedule's unit
    floor; set `need`; then set `requiredStaffCount = need.total` and
    `acuityExtraStaff = 0`. This replaces the banded-only override loop and
    is what makes the still-role-blind generator fill the checker's headcount.

- [ ] **Step 1: Write the failing test.** Scratch database, one unit
      `Med-Surg` (`minStaffDay: 3, minStaffNight: 3`), one green band
      (2 RN, 1 LPN, 1 CNA, `requiredRNsNight: 1`), Day and Night shift
      definitions with `requiredStaffCount: 9`, one On-Call definition with
      `requiredStaffCount: 1`, one schedule of one day whose three shifts all
      carry the green `censusBandId`. Call `buildContext(scheduleId)` and
      assert:

```ts
expect(day.need).toMatchObject({
  rn: 2,
  lvn: 1,
  cna: 1,
  anyRole: 0,
  total: 4,
  typed: true,
});
expect(day.requiredStaffCount).toBe(4);
expect(night.need).toMatchObject({ rn: 1, lvn: 1, cna: 1, total: 3 });
expect(onCall.need).toMatchObject({
  rn: 0,
  anyRole: 1,
  total: 1,
  typed: false,
});
expect(onCall.requiredStaffCount).toBe(1); // was 3 (band RN + CNA) before this change
expect(day.acuityExtraStaff).toBe(0);
expect(ctx.censusBands[0].unit).toBe("Med-Surg");
```

A second test: add an `ER` unit with its own green band (1 RN) and assert the
Med-Surg schedule's shifts never take the ER band when their
`censusBandId` is null and `acuityLevel` is `"green"`.

- [ ] **Step 2: Run to verify it fails**

Run: `rtk proxy npx vitest run src/__tests__/staffing/build-context-need.test.ts`
Expected: FAIL (`need` undefined; on-call `requiredStaffCount` is 3).

- [ ] **Step 3: Add the three columns** to `censusBand` in
      `src/db/schema.ts`; run `npm run db:generate` and commit the generated
      migration with this task.

- [ ] **Step 4: Extend the types and `buildContext`** as listed under
      Produces. Add `shiftNeed` to `need.ts`. Add to
      `src/__tests__/helpers/context.ts`:
      `export function makeNeed(rn: number, lvn: number, cna: number, anyRole = 0): ShiftNeed`.

- [ ] **Step 5: Run the whole suite**

Run: `rtk proxy npx vitest run`
Expected: the new tests pass. Any other failure must be a test that pinned
the old on-call or override behavior; fix the test and name it in the commit
message. If a scheduler test fails for another reason, stop and report.

- [ ] **Step 6: Changelog and version.** Add the `v1.12.0` entry to
      `CHANGELOG.md` (this task's bullet: staffing need computed once, LVNs
      counted, on-call shifts no longer inherit the grid total, bands matched
      by unit, night numbers stored). Set `"version": "1.12.0"` in
      `package.json`.

- [ ] **Step 7: Commit**

```bash
git add src/db/schema.ts drizzle src/lib/engine/rules/types.ts src/lib/engine/rule-engine.ts src/lib/staffing/need.ts src/__tests__ CHANGELOG.md package.json
git commit -m "feat(staffing): attach role-typed need to every shift; night numbers; on-call and band-unit fixes (v1.12.0)"
```

---

### Task 4: The staffing rule checks coverage by role

**Files:**

- Modify: `src/lib/engine/rules/min-staff.ts` (whole evaluator)
- Modify: `src/lib/engine/rules/patient-ratio.ts` (band lookup only)
- Modify: `src/__tests__/rules/min-staff.test.ts`,
  `src/__tests__/rules/patient-ratio.test.ts`
- Modify: `CHANGELOG.md`

**Interfaces:**

- Consumes: `shiftNeed` (Task 3), `computeCoverage`, `formatCounts` (Task 2).
- Produces: the patient-ratio rule picks its band only from bands whose
  `unit` is absent or equals the shift's unit. Nothing else about that rule
  changes.
- Produces: `min-staff` violations with these exact descriptions.
  - Typed need:
    `Shift on ${date} (${shiftType}) is short ${formatCounts(short)} — needs ${formatCounts(need)}; has ${formatCounts(have)}`
    where `have` maps `{ rn, lvn, cna }` from `coverage.have` and omits
    `other`.
  - Untyped need (unchanged wording):
    `Shift on ${date} (${shiftType}) has ${n} staff, requires ${need.total}`.
  - Rule id, name ("Minimum Staff Per Shift"), type and category unchanged.
    One violation per short shift. Shifts with
    `countsTowardStaffing === false` are skipped.

- [ ] **Step 1: Write the failing tests** (add to `min-staff.test.ts`):

```ts
it("flags a shift short of an RN even at full headcount", () => {
  const shift = makeShift({
    id: "s1",
    shiftType: "night",
    need: makeNeed(2, 1, 1),
  });
  const staffMap = new Map([
    ["rn1", makeStaff({ id: "rn1", role: "RN" })],
    ["lv1", makeStaff({ id: "lv1", role: "LPN" })],
    ["c1", makeStaff({ id: "c1", role: "CNA" })],
    ["c2", makeStaff({ id: "c2", role: "CNA" })],
  ]);
  const assignments = ["rn1", "lv1", "c1", "c2"].map((id) =>
    makeAssignment({ id: `a-${id}`, shiftId: "s1", staffId: id }),
  );
  const v = minStaffRule.evaluate(
    makeContext({ shiftMap: new Map([["s1", shift]]), staffMap, assignments }),
  );
  expect(v).toHaveLength(1);
  expect(v[0].description).toBe(
    "Shift on 2026-02-10 (night) is short 1 RN — needs 2 RN, 1 LVN, 1 CNA; has 1 RN, 1 LVN, 2 CNA",
  );
});
it("passes when an RN covers the LVN place", () => {
  /* RN,RN,RN,CNA vs makeNeed(2,1,1) → 0 violations */
});
it("counts the LVN place the old rule ignored", () => {
  /* RN,RN,CNA vs makeNeed(2,1,1) → 1 violation containing "short 1 LVN" */
});
it("skips shifts that do not count toward staffing", () => {
  /* countsTowardStaffing: false, no staff → 0 violations */
});
```

Update the existing test "uses census band count when census is set and band
matches": its staff are not in the staff map, so the new description is typed.
Give its two assignments real RN staff in `staffMap` and assert
`toContain("short 1 RN, 1 CNA")` and `toContain("needs 3 RN, 1 CNA")` instead
of `"requires 4"`. Every other existing test in the file must pass unchanged.

Add to `patient-ratio.test.ts`:

```ts
it("ignores another unit's band", () => {
  // ER shift, actualCensus 8, 1 RN assigned. Only band: Med-Surg, patients 6–12, ratio "2:1".
  // Old code matched the Med-Surg band and flagged 8:1 against 2:1.
  // shift: makeShift({ unit: "ER", actualCensus: 8 }); band: { ...defaultCensusBand, unit: "Med-Surg", minPatients: 6, maxPatients: 12, patientToNurseRatio: "2:1" }
  expect(patientRatioRule.evaluate(ctx)).toHaveLength(0);
});
```

- [ ] **Step 2: Run to verify the new tests fail**

Run: `rtk proxy npx vitest run src/__tests__/rules/min-staff.test.ts`
Expected: the four new tests and the updated one fail.

- [ ] **Step 3: Rewrite the evaluator** to call `shiftNeed` and
      `computeCoverage` (roles from `context.staffMap`, missing staff → role
      `""`). Delete its own band and floor logic. Add the unit filter to the
      band lookup in `patient-ratio.ts`.

- [ ] **Step 4: Run** `rtk proxy npx vitest run`. Expected: all pass.

- [ ] **Step 5: Changelog bullet, then commit**

```bash
git add src/lib/engine/rules/min-staff.ts src/lib/engine/rules/patient-ratio.ts src/__tests__/rules CHANGELOG.md
git commit -m "feat(rules): Minimum Staff Per Shift checks coverage by role; ratio rule matches bands by unit"
```

---

### Task 5: Charge and the ICU/ER supervisor must be RNs

**Files:**

- Modify: `src/lib/engine/rules/charge-nurse.ts`
- Modify: `src/lib/engine/rules/competency-pairing.ts` (the
  `level2-supervision` evaluator only: both the per-nurse check and the
  shift-level "no Level N+ supervisor" check)
- Modify: `src/lib/engine/scheduler/eligibility.ts` (rule 3c, and its twin in
  `getRejectionReasons`)
- Modify: `src/lib/engine/scheduler/greedy.ts` (charge pass, supervisor pass,
  charge look-ahead filters)
- Modify: `src/lib/engine/scheduler/repair.ts` (`tryDirect`, `trySwap`
  candidate filters for `asCharge` / `asLevel4`)
- Modify tests: `src/__tests__/rules/charge-nurse.test.ts`,
  `src/__tests__/rules/competency-pairing.test.ts`,
  `src/__tests__/scheduler/eligibility.test.ts`,
  `src/__tests__/scheduler/greedy.test.ts`
- Modify: `CHANGELOG.md`

**Interfaces:**

- Produces: everywhere a person is accepted as charge or as the ICU/ER
  Level 4+ supervisor, `role === "RN"` is additionally required. The Level 1
  preceptor rule and the "Level 2+ to work ICU/ER" rule are **not** changed.
  Rejection reason text for a Level 2 with only a non-RN Level 4+ present
  stays "Level 2 on ICU/ER needs a Level 4+ supervisor on the shift first".

- [ ] **Step 1: Write the failing tests**

| File                    | Test name                                                     | Setup                                                                                                                                                    | Expect                                                |
| ----------------------- | ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| charge-nurse.test       | an LVN cannot be charge                                       | shift `requiresChargeNurse: true`; one assignment `isChargeNurse: true` for staff `{ role: "LPN", icuCompetencyLevel: 5, isChargeNurseQualified: true }` | 1 violation, `ruleId: "charge-nurse"`                 |
| competency-pairing.test | an LVN at Level 4 does not supervise                          | ICU shift with RN Level 2 and LPN Level 4                                                                                                                | at least 1 `level2-supervision` violation             |
| competency-pairing.test | an RN at Level 4 still supervises                             | ICU shift with RN Level 2 and RN Level 4                                                                                                                 | 0 `level2-supervision` violations                     |
| eligibility.test        | Level 2 is not eligible with only an LVN Level 4 on the shift | ICU shift, state holds LPN Level 4                                                                                                                       | `passesHardRules` false                               |
| greedy.test             | charge goes to the RN, not the higher-level LVN               | staff: LPN Level 5 charge-qualified, RN Level 4 charge-qualified; one ICU shift `requiresChargeNurse: true`, `requiredStaffCount: 2`                     | the assignment with `isChargeNurse` belongs to the RN |

- [ ] **Step 2: Run to verify they fail**

Run: `rtk proxy npx vitest run src/__tests__/rules/charge-nurse.test.ts src/__tests__/rules/competency-pairing.test.ts src/__tests__/scheduler/eligibility.test.ts src/__tests__/scheduler/greedy.test.ts`
Expected: the five new tests fail.

- [ ] **Step 3: Add the RN condition** at each site listed under Files.

- [ ] **Step 4: Run** `rtk proxy npx vitest run`. Expected: all pass. Existing
      tests use `makeStaff` (role `"RN"` by default); a failure here means a
      test built a charge or supervisor with another role on purpose. Report
      it rather than changing its meaning.

- [ ] **Step 5: Changelog bullet** (say plainly that existing schedules with
      an LVN or CNA marked as charge will now show a charge violation, and
      that this is intended), **then commit**

```bash
git add src/lib/engine src/__tests__ CHANGELOG.md
git commit -m "feat(rules): charge nurse and ICU/ER supervisor must be RNs, in checker and generator"
```

---

### Task 6: Every server-side reader of need uses the shared calculation

**Files:**

- Create: `src/lib/staffing/load.ts`
- Delete: `src/lib/analytics/effective-required.ts`
- Modify: `src/app/api/schedules/[id]/route.ts` (remove the local
  `getEffectiveRequired`, lines ~96–165; extend the shift payload)
- Modify: `src/app/api/dashboard/route.ts` (~lines 40–115, 236–240)
- Modify: `src/app/api/analytics/route.ts` (~lines 72–151, 372–400)
- Modify: `src/lib/audit/staffing-context.ts`
- Modify: `src/lib/engine/scheduler/runner.ts` (`scoreFromDrafts` coverage,
  lines ~47–64)
- Modify: `src/lib/scoring/scorer.ts` (~lines 53–65)
- Modify: `src/app/api/schedules/[id]/export/route.ts` (per-shift role
  counts)
- Test: `src/__tests__/staffing/readers-agree.test.ts` (scratch-DB pattern);
  update `src/__tests__/audit/staffing-context.test.ts` and any test importing
  `effective-required`
- Modify: `CHANGELOG.md`

**Interfaces:**

- Consumes: Tasks 1–3.
- Produces:

```ts
// src/lib/staffing/load.ts
export interface StaffingInputs {
  bands: NeedBand[]; // active bands, every unit
  floors: Map<string, NeedUnitFloor>; // by unit name, active units
}
export function loadStaffingInputs(): StaffingInputs;
/** Need for a shift row joined to its definition. */
export function needForShiftRow(
  row: {
    shiftType: string;
    unit: string;
    requiredStaffCount: number | null;
    defRequiredStaffCount: number;
    acuityExtraStaff: number | null;
    censusBandId: string | null;
    acuityLevel: string | null;
    actualCensus: number | null;
    requiresChargeNurse: boolean | null;
    defRequiresChargeNurse: boolean;
  },
  inputs: StaffingInputs,
): ShiftNeed;
/** Statuses that count as working, shared by every reader. */
export const WORKING_STATUS_EXCLUDED = [
  "called_out",
  "cancelled",
  "swapped",
] as const;
```

- Schedule page payload, per shift: keep `requiredStaffCount` (now
  `need.total`) and add `need: ShiftNeed`, `coverage: Coverage`,
  `coverageLine: string` (`formatCoverageLine`). Coverage counts only working
  assignments.
- Dashboard: `understaffedShifts` = shifts with `coverage.shortTotal > 0`;
  `overstaffedShifts` = shifts with `shortTotal === 0` and `surplus > 0`;
  `totalSlots` = sum of `need.total`; fill rate =
  `(totalSlots − sum of shortTotal) / totalSlots`.
- Analytics: fill rate and `complianceMetrics.unfilledShifts` on the same
  definitions.
- Dashboard and analytics today count every shift, including ones whose
  definition has `countsTowardStaffing = false`. From this task every reader
  leaves those shifts out of fill rate, understaffed and overstaffed counts.
- `getStaffingSnapshot`: `required = need.total`,
  `assigned` = working people, `delta` unchanged in meaning; add
  `shortByRole: string | null` (`formatCounts(coverage.short)` or null when
  nothing is short).
- `scoreFromDrafts` and `scorer.ts`: `totalSlots += need.total`,
  `filledSlots += need.total − coverage.shortTotal`, need via `shiftNeed`.
- Export: each shift row gains the `coverageLine`.

- [ ] **Step 1: Write the failing test** `readers-agree.test.ts`: scratch
      database with unit `Med-Surg` (floors 3/3), green band 2 RN + 1 LPN +
      1 CNA, a one-day schedule, and on the Day shift exactly 1 RN + 2 CNAs
      assigned (4 places, 3 people, short 1 RN and 1 LVN; one CNA is
      surplus). Assert:

```ts
// GET /api/schedules/[id]
expect(dayShift.need).toMatchObject({ rn: 2, lvn: 1, cna: 1, total: 4 });
expect(dayShift.coverage.shortTotal).toBe(2);
expect(dayShift.coverageLine).toBe("RN 1/2 · LVN 0/1 · CNA 1/1");
// GET /api/dashboard
expect(dashboard.understaffedShifts).toBeGreaterThanOrEqual(1);
expect(dashboard.overstaffedShifts).toBe(0);
// GET /api/analytics?scheduleId=…
expect(analytics.complianceMetrics.unfilledShifts).toBeGreaterThanOrEqual(1);
// evaluateSchedule
expect(
  result.hardViolations.some(
    (v) =>
      v.ruleId === "min-staff" && v.description.includes("short 1 RN, 1 LVN"),
  ),
).toBe(true);
// getStaffingSnapshot
expect(snapshot).toMatchObject({
  required: 4,
  assigned: 3,
  shortByRole: "1 RN, 1 LVN",
});
// scoreSchedule (scorer.ts) coverage counts 2 of 4 places on that shift as filled
```

The rule row for `min-staff` must exist in the scratch database for
`evaluateSchedule` to run it; insert it in the test setup the way
`src/app/api/import/route.ts` does (~line 122).

- [ ] **Step 2: Run to verify it fails**

Run: `rtk proxy npx vitest run src/__tests__/staffing/readers-agree.test.ts`
Expected: FAIL (`need` undefined on the payload; dashboard counts headcount).

- [ ] **Step 3: Implement `load.ts`,** then convert each reader listed under
      Files. Queries that only counted assignments per shift must now also
      select `staff.role` and `assignment.status`. Delete
      `effective-required.ts` once nothing imports it.

- [ ] **Step 4: Prove nothing else computes need.**

Run: `rtk proxy grep -rnE "requiredRNs|requiredCNAs|requiredLPNs|minStaffDay|minStaffNight|acuityExtraStaff" src --include=*.ts --include=*.tsx | grep -v __tests__`
Expected: every remaining hit is one of: `src/db/`, `src/lib/staffing/`,
`src/lib/engine/rule-engine.ts` (context building), type declarations, the
band/unit editing screens and their API routes, import/export of band rows,
`src/lib/engine/rules/patient-ratio.ts`, `src/lib/engine/census-calculator.ts`,
`src/app/api/shifts/[id]/acuity/route.ts`. List every hit in the commit
message body with one word each (`storage`, `editor`, `import`, `ratio`).
Any hit that _adds, compares or floors_ those numbers outside
`src/lib/staffing/` is a missed reader: convert it.

- [ ] **Step 5: Run** `rtk proxy npx vitest run`. Expected: all pass.
- [ ] **Step 6: Changelog bullet, then commit**

```bash
git add -A src/lib src/app/api src/__tests__ CHANGELOG.md
git commit -m "feat(staffing): schedule page, dashboard, analytics, audit and scores read need and coverage from one place"
```

---

### Task 7: What the manager sees

**Files:**

- Modify: `src/components/schedule/schedule-grid.tsx` (~lines 24, 138–168,
  205, 259)
- Modify: `src/components/schedule/assignment-dialog.tsx` (~lines 30, 94, 171)
- Modify: `src/components/schedule/shift-violations-modal.tsx`
- Modify: `src/app/schedule/[id]/page.tsx` (~lines 36, 442, 592–595: Fill
  Rate card)
- Modify: `docs/09-using-the-app.md`, `CHANGELOG.md`

**Interfaces:**

- Consumes: `need`, `coverage`, `coverageLine` on each shift of the schedule
  payload (Task 6).
- Produces (screen behavior):
  - Cell and dialog header show `coverageLine` in place of
    `{n}/{required} staff`.
  - A shift is "full" only when `coverage.shortTotal === 0`. When short, the
    cell shows `Short ${formatCounts(coverage.short)}` in the existing
    warning style.
  - "Excess" badge and the flex-home panel appear only when
    `coverage.shortTotal === 0 && coverage.surplus > 0`, with
    `coverage.surplus` as the count.
  - When `coverage.overQualified > 0` and nothing is short, a muted line
    reads `${overQualified} place(s) covered by a higher license`.
  - Fill Rate card: `(sum need.total − sum shortTotal) / sum need.total`,
    caption `${filled}/${total} places filled`.

- [ ] **Step 1: Update the shift types** in the three components and the page
      to carry `need`, `coverage`, `coverageLine` (import the types from
      `@/lib/staffing/need` and `@/lib/staffing/coverage`).
- [ ] **Step 2: Apply the five behaviors** above. Formatting comes only from
      `formatCounts` / `coverageLine`; no role arithmetic in components.
- [ ] **Step 3: Verify in the running app.** Start the dev server
      (`npm run dev`), import `public/sample-hospital-data.xlsx`, create a
      6-week ICU schedule, generate. Check, and record the observed text in
      the commit message body:
  - a shift with 4 RN + 1 CNA shows `RN 4/4 · CNA 1/1`;
  - a shift the generator filled with 3 RN + 2 CNA shows `RN 3/4 · CNA 1/1`,
    `Short 1 RN`, and no excess badge;
  - Compliance Rules Broken is greater than 0 and Publish is locked;
  - the Fill Rate card is below 100%.
- [ ] **Step 4: Update `docs/09-using-the-app.md`** (Schedule section: what a
      cell shows, what "short" means, when "excess" appears).
- [ ] **Step 5: Run** `rtk proxy npx vitest run` and `npm run lint`.
      Expected: tests pass; no new lint errors in the touched files.
- [ ] **Step 6: Changelog bullet, then commit**

```bash
git add src/components/schedule "src/app/schedule/[id]/page.tsx" docs/09-using-the-app.md CHANGELOG.md
git commit -m "feat(ui): shift cells and fill rate show coverage by role"
```

---

### Task 8: LVN wording, and import accepts LVN

**Files:**

- Modify: `src/lib/import/parse-excel.ts` (`VALID_ROLES` ~line 96, role
  parsing ~line 238, template header ~lines 629–709)
- Modify: `src/components/staff/staff-form.tsx:149`,
  `src/components/staff/staff-table.tsx:107`,
  `src/components/staff/staff-detail-dialog.tsx`,
  `src/components/schedule/assignment-dialog.tsx` (role badges ~391, 468),
  `src/app/census/page.tsx:481`, `src/app/rules/page.tsx:580`,
  `src/lib/callout/escalation.ts` and `src/lib/coverage/find-candidates.ts`
  (only where a role is put into text shown to the user),
  `src/app/api/swap-requests/[id]/route.ts:697` (message text),
  `src/app/api/schedules/[id]/export/route.ts` (role column)
- Test: create `src/__tests__/import/parse-roles.test.ts` (build a one-sheet
  workbook in memory with `xlsx` and call `parseExcelFile(buffer)`);
  `src/__tests__/staffing/coverage.test.ts` already covers `roleLabel`
- Modify: `docs/03-understanding-staff.md`, `docs/10-glossary.md`,
  `CHANGELOG.md`

**Interfaces:**

- Consumes: `roleLabel` (Task 2).
- Produces: the Role column accepts `RN`, `LPN`, `LVN`, `CNA`
  (case-insensitive, trimmed); `LVN` is stored as `LPN`. The error for
  anything else reads `Invalid Role "${role}". Must be RN, LVN, or CNA`.
  Every on-screen and exported role goes through `roleLabel`. Table headers
  read "Required LVNs". The stored value, API field names
  (`requiredLPNs`) and the `StaffRole` type are unchanged.

- [ ] **Step 1: Write the failing tests** (parse tests):

```ts
// a staff row with Role "LVN" parses with no error and role === "LPN"
// a staff row with Role "lvn " parses the same way
// a staff row with Role "LPN" still parses, role === "LPN"
// a staff row with Role "Tech" yields the error: Invalid Role "Tech". Must be RN, LVN, or CNA
```

- [ ] **Step 2: Run to verify they fail.**
      Run: `rtk proxy npx vitest run src/__tests__/import`
- [ ] **Step 3: Implement** the parser change and replace the listed label
      sites with `roleLabel(...)`. The staff form's option keeps
      `value="LPN"` and shows `{roleLabel("LPN")}`.
- [ ] **Step 4: Check no bare label is left.**

Run: `rtk proxy grep -rn "LPN" src --include=*.tsx | grep -v __tests__`
Expected: only `value="LPN"`, comparisons such as `role === "LPN"`, and
field names containing `LPN`. No visible text.

- [ ] **Step 5: Run** `rtk proxy npx vitest run`. Expected: all pass.
- [ ] **Step 6: Docs and changelog, then commit**

```bash
git add src docs/03-understanding-staff.md docs/10-glossary.md CHANGELOG.md
git commit -m "feat: LVN wording throughout; import accepts LVN or LPN"
```

---

### Task 9: Rules documentation and decision log

**Files:**

- Modify: `RULES_SPECIFICATION.md` (§3.1 minimum staff, §3.2 charge nurse,
  §3.8 Level 2 supervision, census band section ~line 349; bump the document
  version and add a row to its changelog table)
- Modify: `docs/05-scheduling-rules.md`, `docs/08-configuration.md`,
  `docs/11-generating-schedules.md`
- Modify: `docs/DECISIONS.md`, `docs/KNOWN-TRAPS.md`
- Modify: `docs/superpowers/plans/2026-06-13-PROJECT-OPTIMUS-cpsat-engine.md`
  (MOSAIC section: one paragraph noting it is being delivered standalone by
  Stage 1, with a pointer to the spec)

**Interfaces:** none. Content each file must gain:

- `RULES_SPECIFICATION.md`: need comes from the staffing grid by role with
  day and night numbers; covering-down order; unit floor as any-role places;
  on-call uses its own count; charge and ICU/ER supervisor must be RNs; the
  generator still fills by headcount until Plan 2 (state this plainly, with
  the plan path).
- `docs/05` and `docs/11`, in plain language: what "short 1 RN" means, that a
  higher license can cover a lower place, that an LVN cannot be charge.
- `docs/DECISIONS.md`, one dated entry each: foundations before solver;
  coverage derived, not stored per assignment; charge and supervisor are RNs.
- `docs/KNOWN-TRAPS.md`: "Need is computed only in `src/lib/staffing/`. Any
  code that adds, compares or floors band or unit-minimum numbers elsewhere
  reopens the generator/checker disagreement"; and "`buildContext` overwrites
  `requiredStaffCount` with `need.total`; read `shift.need`, never the raw
  count, inside rules."

- [ ] **Step 1: Write the documentation changes.**
- [ ] **Step 2: Format only these files.**
      Run: `rtk proxy npx prettier --write <each file changed in this task>`
      If that reformats unrelated lines of a file, split: formatting-only
      commit first, content commit second.
- [ ] **Step 3: Commit**

```bash
git add RULES_SPECIFICATION.md docs
VERIFY_SKIP_TESTS=1 git commit -m "docs: staffing by role - rules spec, user guides, decisions, traps (v1.12.0)"
```

---

## After the last task

- [ ] Run `npm run verify` and `npm run ground-truth`; paste both outputs into
      the hand-back.
- [ ] Do not merge and do not deploy. Report: branch name, commit list, test
      count, `tsc` error count, and the four screen observations from Task 7.
      Plan 2 (generator by role) is written next and the two ship together.
