# Stage 1 Foundations — staffing by role, and more than one unit

Status: DRAFT for founder approval (2026-11-14). Nothing in this document is
built yet. Evidence and the test runs behind it:
`~/Projects/SSAI app/PRODUCT-REVIEW-2026-11-14.md` (outside this repo).
Reviewed once by an independent builder-check agent; its findings are folded
in (sections 7 and 9).

Related, already in the repo: the parked solver plan and its MOSAIC section
(`docs/superpowers/plans/2026-06-13-PROJECT-OPTIMUS-cpsat-engine.md`) and gaps
register item 5 (`docs/scheduler-longer-horizon-findings.md`). This design
takes MOSAIC and item 5 out of the parked plan and does them first, on the
current engine.

---

## 1. Intent and why

The product is self-serve first. The buyer is a nurse manager at a Texas
critical access hospital who generates a schedule alone, with nobody fixing it
behind the scenes. Those hospitals run Med-Surg/Swing and an ER (some an ICU)
with RNs, LVNs and CNAs, and share nurses between units.

On a hospital shaped like that, the app today is wrong in ways the manager
cannot see:

| Observed on the Texas-style test run (27 staff, Med-Surg + ER, 6 weeks)                                                                          | Cause in code                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Staffing grid said 2 RN + 1 LVN + 1 CNA. Every shift got 3 people of any role; 0 of 84 matched; 29 had one RN. Screen showed 0 compliance issues | Need is one headcount. `requiredLPNs` is dropped everywhere. Nothing in `src/lib/engine/scheduler/` reads `staff.role`                                   |
| ER day shifts: generator filled 1 and reported full coverage; checker flagged all 42                                                             | Need is computed in many places that disagree (list below)                                                                                               |
| Same nurse on the same shift in both units 34 times; four nurses at 72 h every week; Med-Surg still showed 0 compliance issues                   | Each schedule sees only its own assignments plus the prior 7 days. Home unit is only a soft penalty, so candidates come from the whole hospital          |
| ER schedule created with zero shifts and no message                                                                                              | `createDefaultShiftDefinitions` and `createDefaultCensusBands` in `src/app/api/import/route.ts` use `units[0]` only; no screen creates shift definitions |
| Import rejects "LVN"                                                                                                                             | `VALID_ROLES = ["RN","LPN","CNA"]` in `src/lib/import/parse-excel.ts`                                                                                    |
| Three variants identical                                                                                                                         | Fairness and Cost are derived from Balanced by two sweeps (`runner.ts`); out of scope here except for saying so honestly on screen                       |

Places that compute need today, each differently:

- `rule-engine.ts` `buildContext`: band RN + CNA replaces the shift's count; no
  unit floor; applies to on-call shifts too; band list carries no unit.
- `rules/min-staff.ts`: band RN + CNA, with the unit floor; ignores acuity
  extras.
- `scheduler/greedy.ts` and `scheduler/repair.ts`: `requiredStaffCount +
acuityExtraStaff`, no unit floor.
- `scheduler/runner.ts` `scoreFromDrafts`: its own fill rate.
- `analytics/effective-required.ts`: a different cascade, used by dashboard,
  analytics and `audit/staffing-context.ts`.
- `src/app/api/schedules/[id]/route.ts`: its own local `getEffectiveRequired`
  with the floor and an on-call exclusion; feeds the grid and the dialog.
- `scoring/scorer.ts` and `engine/census-calculator.ts` also read need.

Role is already understood in three places, each in its own way: callout and
open-shift candidates rank by role (`callout/escalation.ts`,
`coverage/find-candidates.ts`), nurse swap options are same-role only
(`swap/swap-options.ts`), and swap approval blocks different roles in
`src/app/api/swap-requests/[id]/route.ts` (the shared `swap/validate-swap.ts`
does not check role). The generator and the checker do not understand role at
all.

Stage 1 makes the app correct about **who is needed** and **who can work**,
identically in every place that asks. Stage 2 (separate design) makes the
schedule good: hours near contract, shift blocks, real variants.

## 2. Goals

1. One staffing grid per unit says how many RNs, LVNs and CNAs each shift
   needs, by census tier, for day and night separately.
2. One shared calculation of need and one of coverage, used by the generator,
   the checker, manual edits, the dashboard, analytics and exports.
3. The generator fills by role. A higher license may cover a lower slot; never
   the reverse.
4. Every unit in the hospital can be set up and scheduled from the screens.
5. A nurse can only be scheduled in her home unit or a unit she is
   cross-trained for.
6. A nurse's shifts in any other unit's schedule count toward overlap, rest,
   60 hours, consecutive days and overtime, in the generator and the checker.
7. Texas wording: LVN.

## 3. Non-goals (deliberately later)

- Hours near contracted FTE, the charge-nurse hours shortfall, shift blocks,
  shift-type consistency, independent variants, the Level 1 orientee (Stage 2).
- A constraint solver. Stage 2 opens with a throwaway spike to decide that.
- One nurse covering two units in the same shift ("twinned" units), on-call
  activation, per-unit or per-role competency scales, seasonal staffing grids,
  a house supervisor role, budgets.
- Making the generator plan for patient ratio. The ratio rule works from the
  actual census entered on the day, which the generator cannot know six weeks
  ahead; it stays a checker-only rule.
- Making the Rules page on/off switches control the generator. Today the
  generator enforces its hard rules whether or not the rule row is active;
  that mismatch is older than this work and is not fixed here.
- The small trust fixes from the review (timestamps, audit attribution,
  analytics contradictions, the two-click Generate button). Separate batch.
- Joint optimization across units. Stage 1 generates units one after another,
  each aware of the ones before.

## 4. Anti-goals (these would make Stage 1 a failure even if it "works")

- Any screen, score or export that reports a shift as compliant or fully
  covered while it is short of a role.
- The generator calling a schedule complete while the checker reports a
  staffing problem on it, or the reverse ("staffing problem" is defined in
  section 11).
- Weakening or bypassing any existing compliance rule to make filling easier.
- New scoring terms for hours, blocks or fairness slipped in here. The June
  findings show this engine gets worse as terms are added; Stage 1 adds exactly
  one soft term (over-qualified cover) and nothing else.
- Generation of one 6-week unit taking more than about twice as long as today.

## 5. Constraints

- Follow the repo operating model in `CLAUDE.md`: verify gate on every commit,
  no repo-wide prettier, debug on a scratch copy of the database, and the
  documentation rules (`RULES_SPECIFICATION.md`, `docs/05`, `docs/08`,
  `docs/09`, `docs/11`, `CHANGELOG.md`, `docs/DECISIONS.md`,
  `docs/KNOWN-TRAPS.md` updated in the same change that alters behavior).
- Any new penalty or measurement in the engine must pass the founder's
  scheduler-logic checklist: unit, guard, arithmetic, frequency, pipeline, and
  a test that fails on the old code.
- Existing databases (the hosted demo, the founder's dev database) must keep
  working after `drizzle-kit push`: additive columns with defaults only, no
  destructive migration, no re-import required. Inserting a missing default
  row (a rule, a shift definition, a staffing grid) at startup is allowed and
  must be safe to run twice.
- `staff.role` keeps the stored value `LPN`. LVN is a label.
- All 785 existing tests keep passing, or are changed only where this design
  changes the behavior they pin, with the reason stated in the commit.
- Week and weekend date math goes through `src/lib/date/week.ts`.

## 6. Approaches considered

**For the whole problem (decided with the founder, 2026-11-14):**

1. _Patch the current engine for everything_, including hours, blocks and
   variants. Rejected: each added scoring term fights the others in this
   engine, and variants stay derived.
2. _Full solver rewrite now_ (OPTIMUS as written, MOSAIC bundled). Rejected
   for now: correctness for Texas would wait on an unproven dependency, and the
   checker, manual edits, callouts and swaps need the same role and unit rules
   regardless of which engine generates.
3. _Foundations first, then decide the solver with a spike._ **Chosen.** Most
   of this stage is needed under either engine, and it is what stops the app
   calling a wrong schedule compliant.

**Inside Stage 1 — how role is represented:**

- _Typed slots stored on each assignment_ ("this person holds the LVN slot").
  Rejected: a schema change on `assignment`, and every manual edit would force
  the manager to choose a slot.
- _Coverage derived from who is on the shift._ **Chosen.** Need is three
  numbers; coverage is computed from the roles present. No change to
  `assignment`; manual edits, swaps and callouts need no new input.

**Inside Stage 1 — how units see each other:**

- _One hospital-wide schedule._ Rejected for now: a re-model of `schedule`,
  publishing and the nurse portal.
- _Per-unit schedules that load each other's assignments._ **Chosen.** It
  extends the existing `priorAssignments` mechanism, which already seeds
  outside shifts into the generator's state without returning them.

## 7. Design

### 7.1 The staffing grid (need)

- Need lives on the census band: per unit, per tier (blue/green/yellow/red),
  RN / LVN / CNA counts, **for day and for night**. Night counts are optional;
  empty means "same as day", so every existing band keeps its meaning.
  Evening shifts, where a hospital has them, use the day numbers.
- Charge stays inside the RN count, as today.
- The unit's `minStaffDay` / `minStaffNight` stays as a floor on total
  headcount. If the grid total is below the floor, the extra places may be
  filled by any role.
- `shift.requiredStaffCount` and `shiftDefinition.requiredStaffCount` remain
  only as the fallback for a shift with no band (old data): a headcount with no
  role typing, exactly as today. Acuity extras, where they still apply (shifts
  with no band), count as RN need, and the checker counts them the same way
  the generator does.
- **On-call shifts never take their need from the grid.** Their need is the
  on-call shift definition's own count, with no role typing and no unit floor.
  (Today `buildContext` gives a banded on-call shift the full grid total; that
  is a bug this fixes.) Shift definitions with `countsTowardStaffing = false`
  are excluded from fill rate and shortfall.
- A band is only ever matched to a shift of its own unit, including the
  lookup by patient count used by old data and by the patient-ratio rule.
  (Today the band list handed to the rules carries no unit.)

One function returns the need for a shift:
`{ rn, lvn, cna, anyRole, total, chargeRequired }`. It replaces every
calculation listed in section 1. No other code may compute need.

### 7.2 Coverage

One function takes the roles of the people on a shift and the need, and
returns what is filled and what is short, by role.

Covering rule (rank RN > LVN > CNA):

- RNs fill RN places.
- LVN places are filled by LVNs first, then by spare RNs.
- CNA places are filled by CNAs first, then spare LVNs, then spare RNs.
- "Any role" places (unit floor) are filled by whoever is left.
- A lower license never fills a higher place. Being short of an RN is short,
  however many LVNs and CNAs are present.

It also reports how many places are held by someone over-qualified. That count
feeds one soft cost term and the on-screen wording; it is never a violation.

Only assignments that count as working (not called out, cancelled or swapped)
are counted, matching current behavior.

### 7.3 The checker (rule engine)

- "Minimum Staff Per Shift" (`min-staff`) is upgraded in place to check
  coverage by role using 7.1 and 7.2. It stays a compliance rule and still
  blocks publishing. Its message names the gap:
  `Short 1 RN — needs 2 RN, 1 LVN, 1 CNA; has 1 RN, 1 LVN, 1 CNA`.
- **Charge and the ICU/ER supervisor must be RNs.** The charge nurse rule and
  the "Level 4+ on every ICU/ER shift" supervision rule count only RNs. An LVN
  or CNA can no longer be designated charge or satisfy supervision, whatever
  her level or charge flag says. (Today neither rule looks at role.)
- The competency level rules otherwise keep applying to every role exactly as
  today (Level 2+ to work ICU/ER, Level 1 needs a Level 5 preceptor, Level 2
  in ICU/ER needs the supervisor). A separate scale for LVNs and CNAs is a
  non-goal.
- New compliance rule, **Unit Qualification**: a person assigned to a unit
  that is neither her home unit nor in her cross-trained list is a violation.
  Float-pool staff with no home unit qualify only for their cross-trained
  units. It is "always active" on the Rules page, like No Overlapping Shifts.
  Its rule row is inserted at startup if missing, so existing databases get it
  without a re-import.
- Overlap, rest hours, 60 hours in 7 days, consecutive days and overtime also
  count the person's **outside assignments** (7.5). `rest-hours` and
  `max-consecutive` already read `priorAssignments`; the others must too.
- Patient ratio is unchanged apart from the unit match in 7.1.

This makes 23 rules (14 compliance + 9 fairness), not 22.

### 7.4 The generator

Per shift, fill in this order: charge nurse (an RN), ICU/ER Level 4+
supervisor (an RN), remaining RN places, LVN places, CNA places, any-role
places.

- A candidate must qualify for the place by role rank and for the unit (7.3),
  and pass every existing hard rule, with outside assignments seeded into the
  scheduler state.
- For an LVN or CNA place, an exact-role candidate is preferred over a higher
  license. A higher license is used when no exact-role candidate can take the
  place without overtime. Over-qualified cover carries one new soft weight in
  `WeightProfile`.
- The generator fills to the same total the checker demands, including the
  unit floor.
- `repair.ts` works on shortfall by role, and may move a higher license out of
  a lower place to fix a higher shortfall elsewhere.
- `local-search.ts` and both sweeps may not make any shift's shortfall worse
  and may not break unit qualification. A swap between two people of the same
  role in the same unit is always role-safe.
- `runner.ts` scores Coverage through 7.2.
- Understaffed reporting says which role is short and why (existing rejection
  reasons, plus "not trained for this unit" and "working <unit> <shift>").

The existing hard tier that keeps charge-qualified nurses out of non-charge
places is left untouched in Stage 1 (it is a Stage 2 hours problem), unless it
directly causes an RN shortfall the repair pass cannot fix; if so, flag it
rather than redesign it here.

### 7.5 Units aware of each other (outside assignments)

"Outside assignments" for schedule S are every working assignment, of any
staff member, that is either:

- **In range, other unit:** in a draft or published schedule of a _different_
  unit, dated within S's dates. Archived schedules are not counted in range.
- **At the edges, any unit:** in any schedule at all (same unit or not,
  archived included, as today), dated in the 7 days before S starts or the 7
  days after S ends.

Another schedule of the _same_ unit whose dates overlap S is not a commitment
(it is an alternative draft of the same thing) and is ignored in range.
Creating a schedule that overlaps an existing non-archived schedule of the
same unit shows a warning naming it; it is not refused.

This widens today's `priorAssignments` query in `buildContext`; the same list
reaches the generator (seeded into state, never returned in results) and the
checker. Outside assignments count toward every per-nurse measure: overlap,
rest, 60 hours, consecutive days, weekly hours and overtime, and weekend
counts.

Consequences to handle:

- Regenerating one unit treats the other units' schedules as fixed.
- Applying a Fairness or Cost variant re-checks against current outside
  assignments; if another unit changed since generation, the checker shows the
  conflict in the normal way.
- The assignment dialog (`/api/shifts/[id]/eligible-staff`) uses the same
  gate, so it lists "working ER Day Shift" and "not trained for ER" under
  Unavailable.
- **Callout and open-shift candidates are matched to the place left open, not
  to the person who left.** The required rank is the highest role the shift is
  short of once the person is removed (from 7.2). If the shift is then short
  of nothing, fall back to the departed person's role. An open shift with no
  original person uses the shift's highest short role. Same role as the
  departed person is preferred among otherwise equal candidates. Candidates
  must also be qualified for the unit and free of outside assignments.
  (Today the rule is "rank at least that of the person who left", and an open
  shift with no original person accepts any role.)
- Swap approval keeps its same-role rule and additionally checks unit
  qualification and outside assignments. Pin all of this with tests.

### 7.6 Setting up every unit

- Import and "Add Unit" create Day and Night shift definitions (07:00–19:00,
  19:00–07:00, charge required) and a default staffing grid for **every**
  unit, not only the first. At startup, any existing unit with no shift
  definitions or no grid gets the same defaults.
- The Units page gains, per unit: its shifts (name, times, charge required)
  and its staffing grid (tier × day/night × RN/LVN/CNA). The existing Census
  Bands tab on the Rules page shows the same data and may link here.
- Creating a schedule for a unit with no active shift definitions is refused
  with a message that says where to add them.
- The import template's Census Bands sheet accepts "Required LVNs" as well as
  "Required LPNs", and optional night columns. The Role column accepts LVN or
  LPN. A staff row whose home or cross-trained unit matches no unit is a
  warning naming the row.
- The bundled sample workbook is replaced with a Texas-style hospital
  (Med-Surg/Swing + ER, RN/LVN/CNA, dates relative to today), so the demo shows
  the real case.

### 7.7 Generating all units together

- The New Schedule dialog offers "All units" and creates one schedule per unit
  with the same dates.
- Generate offers "all units for these dates": every draft schedule with the
  same start and end date is generated in one job, tightest unit first (highest
  ratio of weekly need to qualified weekly capacity), each seeing the ones
  before it. Published schedules for those dates are not regenerated; they are
  respected as outside assignments.
- Progress and the Schedule Variants page work per unit as today.

### 7.8 What the manager sees

Shift cell and dialog header:

```
Night Shift · Fri Dec 25                 Census: Normal
RN 1/2  ·  LVN 1/1  ·  CNA 1/1           ⚠ Short 1 RN
```

- Fill rate, "understaffed shifts", the Coverage score and the analytics fill
  numbers count places by role through 7.2.
- A place held by a higher license reads as covered, with a quiet note
  ("RN covering CNA place").
- Wherever the role is shown or typed, the label is LVN. One helper supplies
  the label; a setting switches it to LPN.
- When two or three variants have the same assignments, the Schedule Variants
  page says the schedule is fully constrained and the variants are the same,
  instead of presenting a choice.
- Schedule export shows role per person (it already carries role) and the
  per-role counts per shift.

## 8. Decisions made with the founder

- Foundations first; solver decided by a spike at the start of Stage 2.
- Each unit has its own nurse on every shift. One nurse covering two units at
  once is not modelled.
- Publishing stays blocked while any shift is short of a role, as today for
  headcount.
- Day and night have separate staffing numbers.
- Higher license covers lower at a scoring cost; never the reverse.
- Home unit or cross-trained becomes a hard rule.
- Drafts in other units count as commitments.

## 9. Calls made by the designer (founder may overrule)

Raised by the builder check and settled here:

- **Charge and the ICU/ER supervisor must be RNs.** An LVN flagged
  charge-qualified at Level 4 or 5 will stop being offered as charge.
- **Unit Qualification cannot be switched off** on the Rules page.
- **A callout is replaced by matching the place left open**, so an RN who was
  covering a CNA place can be replaced by a CNA.
- **The generator's promise excludes patient ratio.** "Complete" means staffed
  by role with charge and supervision; ratio against the day's actual census
  stays a checker-only rule.
- **On-call shifts stop inheriting the grid total** and use their own count.
- **Two schedules for the same unit and dates** are treated as alternatives:
  warned about at creation, not refused, not counted against each other.

Others:

- Coverage is derived; no slot type is stored on assignments.
- `min-staff` is upgraded in place; Unit Qualification is a new rule, so the
  count becomes 23. Sales and website copy that says "22 rules" needs updating.
- The LVN/LPN setting may ship as a deployment flag defaulting to LVN, with a
  settings screen deferred, because no hospital-level settings table exists.
- Night numbers are optional and default to the day numbers.
- The sample workbook is replaced rather than kept alongside.
- Units are generated in sequence, not jointly.

## 10. Order of work (each step ships on its own)

1. **Truth first.** Need and coverage functions; checker, grid, dialog,
   dashboard, analytics and exports use them; charge and supervisor RN-only in
   the checker; on-call and band-unit fixes; LVN wording. After this step the
   app tells the truth about today's schedules even though the generator is
   unchanged.
2. **Generator by role.** Fill order, repair, swap safety, the one soft term.
3. **Every unit set up.** Shift definitions and grids for all units, the Units
   page editors, refusal of empty schedules, import and template changes, new
   sample workbook.
4. **Units aware of each other.** Unit Qualification, outside assignments in
   generator, checker, dialog, candidates and swaps.
5. **Generate all units**, the same-variants notice, documentation.

## 11. Done means

"Staffing problem" below means a violation of any of: staffing by role
(`min-staff`), charge nurse present, ICU/ER supervisor present, Unit
Qualification. It does not include patient ratio.

A Texas-style fixture (Med-Surg/Swing + ER, RN/LVN/CNA, cross-trained nurses,
staffed so that need can be met) is added to the automated checks. On it:

- Generating both units leaves no nurse on two shifts at once, none with less
  than 10 hours' rest across units, none over 60 hours in 7 days across units.
- Every shift meets its grid by role. Where staff genuinely run out, the shift
  is reported short by role with reasons, and the count on screen matches.
- Nobody is assigned to a unit she is not qualified for.
- For every generated schedule: the generator's understaffed list is empty if
  and only if the checker reports no staffing problem.
- A shift with 1 RN + 2 CNAs against a need of 2 RN + 1 CNA is a compliance
  issue on the grid, the dashboard, analytics and the Coverage score.
- Importing a workbook with two units and "LVN" roles succeeds and both units
  can be scheduled from the screens without touching the API.
- An on-call shift's need equals its shift definition's count.
- The current ICU sample workbook (`public/sample-hospital-data.xlsx` as of
  v1.11.2, kept as a test fixture after it is replaced as the bundled sample)
  still generates with no staffing problem, and now with 4 RNs on every
  normal-census shift or a reported RN shortfall.
- `scripts/verify-schedule-periods.ts` gains a two-unit, mixed-role layout and
  its independent checker covers role coverage and cross-unit rules.

## 12. Left to the builder

Column and function names; whether night numbers are extra columns or extra
rows; where the LVN/LPN flag is stored; where the startup "insert missing
defaults" step runs; exact tier order inside candidate selection, provided
section 7.4 holds; the value of the over-qualified weight (justified with the
checklist arithmetic); screen layout of the Units page editors; how the
fixture is built; commit slicing within each step.

## 13. Risks

- **RNs spent on lower places early starve later RN places.** Mitigated by
  exact-role preference and the role-aware repair pass; measured by the
  fixture.
- **More schedules blocked from publishing** at hospitals short of LVNs or
  CNAs. Accepted by the founder; the message must make the gap and the remedy
  (higher license, per diem, agency) obvious.
- **Sequential generation gives the first unit first pick** of shared nurses.
  Mitigated by tightest-first order and the existing home-unit preference;
  joint allocation is a Stage 2 question.
- **Local search and sweeps become more constrained**, so variants may
  converge more often. Handled honestly on screen (7.8); fixed in Stage 2.
- **Another hidden calculation of need.** Before step 1 is called done, search
  for every reader of `requiredStaffCount`, `requiredRNs`, `requiredLPNs`,
  `requiredCNAs`, `minStaffDay`, `minStaffNight` and `acuityExtraStaff` and
  account for each.
- **Existing data with an LVN or CNA marked as charge.** After step 1 those
  shifts show a charge violation. That is correct, but call it out in the
  changelog so it is not read as a regression.
