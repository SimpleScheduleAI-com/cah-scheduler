# Fair hours: who gets the shifts (design)

**Date:** 2026-11-15 · **Status:** approved by the founder on 2026-11-15, with the notes in section 9 · **Branch:** `stage1/truth-first`

## 1. Why

Stage 1 made every shift hold the right mix of RN, LVN and CNA. It did not change _which_ nurse of
a role gets the shift. On the demo sample the generated schedule fills every shift and still looks
unfair to anyone who reads it by nurse:

| What the founder saw (2026-11-15, six weeks, full-time = 36 h/week) | Hours a week                          |
| ------------------------------------------------------------------- | ------------------------------------- |
| Carol Ramirez, RN Level 5, prefers days                             | 36, but 17 of 18 shifts are nights    |
| Angela Torres, RN Level 4, charge-qualified, prefers nights         | 6                                     |
| Marcus Reyes, RN Level 4, charge-qualified                          | 14                                    |
| Megan Brooks, Daniel Flores, RN                                     | 18                                    |
| Gloria Simmons, LVN, part-time (24 h contract)                      | 30                                    |
| Two per-diem RNs                                                    | 6 each, while full-time RNs are short |

A nurse manager posts a schedule to people. A schedule that gives one full-time nurse three shifts
in six weeks and another a month of nights against her wish will not be posted, however well it
fills. This was problem 2 of the first product review and is the first thing a prospect sees.

## 2. Goals

1. **Hours follow the contract.** Each full-time and part-time nurse ends the period close to her
   contracted hours (FTE × 40 a week, less approved leave).
2. **When there is not enough work for everyone, the shortfall is shared**, not dumped on a few.
3. **Regular staff first.** Per-diem staff are used after regular staff have their hours; agency
   after that; overtime only when nothing else fills the place (order unchanged from today).
4. **Shift preference is respected for charge duty too.** A nurse who prefers days is not the
   default night charge while a qualified colleague who prefers nights has hours to give.
5. **Weekend-exempt means exempt** unless nobody else can work the shift.
6. **The three variants are honest.** A variant that is the same schedule is not shown as a choice.

## 3. Not goals (later work)

- Shift blocks and day/night stability across a week (Stage 2, with the solver spike).
- Dollars (Stage 3; the Cost variant only becomes meaningful with rates).
- More than one unit in a schedule (Stage 1 Plans 3 to 5).
- Any change to the 22 rules, to what counts as staffed, or to the role tiers of Plan 2.

## 4. What must not happen

- A fairer schedule that fills fewer places, breaks a compliance rule, uses agency where today's
  does not, or adds overtime.
- A nurse scheduled above her contract to "balance" someone else.
- Generation that takes noticeably longer (today about 10 s for the Balanced run on the sample).

## 5. What causes it today (read in the code)

1. **Nights are filled before any day shift, and the charge place takes Level 5 first.** The two
   Level 5 nurses are spent on nights whatever they prefer; preference is only a tie-breaker inside
   the Level 5 pool (`greedy.ts`: `getShiftPriority`, the charge pass).
2. **Charge-qualified nurses are kept out of regular places.** Once a shift has its charge nurse,
   other charge-qualified nurses are passed over whenever anyone else is eligible. Seven of twenty
   RNs are charge-qualified; charge duty needs two thirds of their hours; the rest is never given
   (`greedy.ts`, the "charge-distribution preference" tier).
3. **Nothing aims at the contract.** The only pull toward spreading is a very small bonus for
   hours left before 40 in the week; hours above a part-timer's contract cost little; a per-diem
   nurse scores the same as a full-timer who is 20 hours short (`scoring.ts`, term 1).
4. **The sample roster is too large** (RN contract hours are about 150% of what the grid needs),
   so even a perfect engine would leave people short.

## 6. Approaches considered

**A. Fix the order of choice inside today's generator, then level hours with one more pass.**
Change who is preferred at the moment a place is filled (causes 1 to 3), and add a levelling pass
after local search that moves a shift from the most over-scheduled nurse of a role to the most
under-scheduled one when every hard rule still holds. Small, testable steps in code we know.
Cannot promise the best possible spread; can promise a stated bound, checked by tests.

**B. One scoring weight for "distance from contract".** A new weight in the soft score, tuned
against the other nine. Simple to add; but a weight can be outvoted (the same reason Plan 2 used
tiers for roles), tuning it disturbs the balance of the others, and it does nothing about causes
1 and 2, which are fixed rules, not scores.

**C. Replace the generator with a solver (the OPTIMUS plan) and state fairness as an objective.**
The strongest answer for hours, blocks and variants together. Weeks of work and a rewrite of a
tested engine; the roadmap already keeps a throwaway solver spike for the start of Stage 2.

**Chosen: A.** The faults are specific rules of choice, not a lack of search power, and they can be
fixed and measured this week. The solver spike stays where the roadmap has it, for blocks and for
variants that truly differ. If A cannot meet the bounds in section 8, that is the evidence the
spike needs.

## 7. The design

Words used below.

- **Contract hours** for a week: the engine's existing figure, FTE × the nurse's maximum hours a
  week (40 unless she has set a lower one). 0.9 FTE → 36. Per-diem and agency staff have none.
- **Target** for the period: contract hours × (days in the period ÷ 7), less the share of days on
  approved leave, rounded to the nearest whole shift, and never more than she can work without
  overtime (three 12-hour shifts a week).
- **Within contract**, for a shift: with this shift her hours in that Monday-to-Sunday week do not
  pass her weekly contract rounded up to a whole shift, **and** her hours in the period do not pass
  her target. Both must hold.
- **Regular staff**: full-time, part-time and float-pool nurses.
- **Role** always means the nurse's own role; the hours a role "needs" are the grid's places for
  exactly that role.

### 7.1 Who is preferred when a place is filled

The role tiers of Plan 2 stay first (no overtime and exact role, then no overtime and a higher
license, then overtime). Inside each tier, four preferences apply in this order, each as a tier
(first non-empty group wins), then the existing soft score picks:

1. **Weekend-exempt staff last on weekend shifts.** Today this is only a score; it becomes a tier,
   so an exempt nurse is used on a weekend only when nobody else in the role tier can work.
2. **Within contract first.** Regular staff who stay within contract with this shift come before
   everyone else. After them the order of resort is left to the existing score, which already puts
   per-diem before overtime and agency last. Coverage always wins: when nobody within contract can
   work the place, someone over contract fills it.
3. **Shift preference fits.** Among those, a nurse who prefers this shift type, or has no
   preference, comes before one who prefers the other.
4. **Charge-qualified nurses are held back only when they are needed.** Among those, prefer one
   who is not charge-qualified. This replaces today's rule, which passed over a charge-qualified
   nurse whenever anyone at all was eligible. The existing look-ahead that protects the last
   available charge nurse for an upcoming shift is unchanged.

This order is written once, as one function, and used wherever a new person is chosen for a place:
construction, repair's direct fill, and the overtime sweep's replacement pass.

### 7.2 Who is charge

Order of choice for the charge place: no overtime → within contract → shift preference fits (the
nurse prefers this shift type or has no preference) → Level 5 before Level 4 → existing soft score.
Level 5 first is kept, but below preference: a Level 4 charge-qualified nurse who wants nights is
chosen for a night before a Level 5 who wants days.

### 7.3 The pull toward contract in the score

The small "hours left before 40" bonus is measured against the nurse's own contract instead of 40,
so among equals the nurse furthest below her contract that week is chosen. No new weight; the
existing coefficient is reused and the arithmetic is written out in the plan (checklist question 3).

### 7.4 Levelling pass

Levelling runs last, after local search and both sweeps, on every variant, so its result is what
the manager gets. For each role: take the regular nurse furthest above
her share and the one furthest below, and move one shift from the first to the second if the second
passes every hard rule for it, the shift's coverage, charge, supervisor and preceptor stay valid,
and the move does not add overtime or a shift-preference mismatch. Also move shifts from per-diem
staff to regular staff who are below target on the same terms. Repeat until no move helps or a
fixed bound is reached (the per-diem moves run until none is left to make). Swaps in local
search and the weekend sweep keep each nurse's number of shifts, so they cannot undo the levelling
of hours; they gain two guards: no swap may put a weekend-exempt nurse on a weekend shift, and no
swap may add a shift-type mismatch unless it removes one. The test that decides whether a move is
allowed is one exported function, and the tests in section 8 use that same function. "Share" is the nurse's target times (hours the role needs ÷ total target
hours of the role's regular staff), capped at her target: when the roster is larger than the work,
everyone is the same fraction short.

### 7.5 Variants

Measured on the founder's schedule of 2026-11-15: Fairness differed from Balanced in 9 of 336
places and Cost in 8. That is how they are built today, not chance: both are a copy of Balanced
with one or two sweeps run over it (`runner.ts`), so they cannot move far. The founder's
expectation is right: schedules generated for different goals over four or six weeks should differ.

Each variant gets its own full run (construction, repair, local search, sweeps, levelling) under
its own weights and its own seed. The old derived version (Balanced plus sweeps) is still computed,
because the code records two past failures of independent runs (worse weekend spread for Fairness,
more overtime for Cost). For each goal the better of the two candidates on that goal's own score
is kept (2026-11-15 note: superseded; between two acceptable candidates the one that is a real
alternative to Balanced is kept, even when the other is marginally better on the score, because a
schedule that differs in a handful of places is not a choice; see `docs/DECISIONS.md`), and only if it fills at least as many places as Balanced, has no more overtime and no more
agency shifts, and meets the bounds of section 8.

A kept variant is offered as a choice when it differs from Balanced in at least 5% of places and
is better than Balanced on its own goal (2026-11-16 note: superseded. A variant is offered when it
is better than Balanced on its own goal by at least 0.005, however few assignments it changes; the
5% test is gone because it hid a better schedule on the running app. A variant that is not offered
stores Balanced's schedule and scores, and its card says "No better schedule was found for this
goal."; an offered card says "Changes N of M assignments compared with Balanced."; see
`docs/DECISIONS.md`). Otherwise its card has no Apply button and says: "Same
schedule as Balanced: nothing better was found for this goal." Whether a variant is the same is
worked out from the stored schedules when the page loads; nothing new is stored. Balanced is always
offered. On a roster with no overtime, agency or extra shifts to save, Cost will honestly say it is
the same until dollars exist (Stage 3).

### 7.6 The demo sample

The roster is sized to the approved grid (5 by day, 4 by night at normal census): regular contract
hours for each role between 105% and 115% of what the grid needs, float and per-diem on top as the
reserve. Shift preferences in the sample are made satisfiable: for each role, and separately for
charge-qualified RNs against the charge places, the contract hours of nurses who prefer a shift
type or have no preference cover that shift type's places. The plan states the counts. Demo logins
(James Wilson, Olivia Bennett) stay.

### 7.7 What the manager sees

The schedule page gains a short "Hours against contract" list: each nurse, contract, scheduled,
difference, sorted by the largest difference. No new rule; "Extra Hours Above FTE" stays as it is.

## 8. Done means (measured by tests on the demo sample, three seeds, three date alignments)

1. Every shift still holds exactly the grid's mix; 0 compliance issues; 0 agency shifts; no
   overtime that today's schedule does not have.
2. No regular nurse is above her period target (the sample has enough staff, so nothing forces it).
3. Among regular nurses of the same role, the most- and least-scheduled differ by at most two
   shifts (24 h) over the six weeks, after allowing for contract size and leave.
4. No per-diem shift while a regular nurse of that role is more than one shift below her share and
   could have taken it under the levelling pass's own conditions.
5. No nurse with a stated day or night preference works more than a quarter of her shifts on the
   other shift type, and assignments against preference are under 10% of all assignments.
6. No weekend-exempt nurse on a weekend shift (on the sample others can always work it).
7. On a deliberately short roster, staff places filled plus shifts with a valid charge nurse do not
   fall below today's number (121), overtime assignments do not rise (19), and staff places alone
   are at most one lower (104 against 105); there, nurses may go above target (fairness never costs
   coverage). (reworded 2026-11-15 after measurement: the new charge order fills one more charge
   place and one fewer staff place, with one fewer overtime shift; a shift without its charge nurse
   is a compliance issue of the same weight as a missing RN place.)
8. Construction, repair, local search and levelling together stay under one second on the sample
   (today the first three take about 0.2 s; the rest of a run is the weekend sweep, unchanged).

If a bound cannot be met without breaking section 4, the plan stops and reports the number reached
rather than loosening the bound quietly.

## 9. Decisions for the founder

All five were answered on 2026-11-15.

1. Approach A now, solver spike later (section 6). **Approved**, with one condition: what is built
   now and what comes next must work together; a later change must not break this one (section 11).
2. Shift preference outranks Level 5 for charge duty (7.2). Trade-off: a Level 4 charge nurse runs
   more shifts; Level 5 nurses keep the shift they asked for. **Approved.**
3. Float-pool nurses count as regular staff for hours (they are on the payroll at an FTE).
   **Approved.** Their pay may differ (a float differential); that belongs to the dollars work.
4. A variant that is the same schedule is not offered as a choice, and its card says it is the
   same (7.5). **Approved**, and the founder asked why they come out the same: 7.5 now answers that
   and rebuilds the variants so they are generated separately.
5. The sample roster shrinks to fit the grid (7.6); the downloadable Excel changes again.
   **Approved**: the sample may change whenever that serves its purpose.

## 10. Calls made by the designer (say if any is wrong)

- Contract hours use the engine's existing figure (FTE × maximum hours a week), so the
  "Extra Hours Above FTE" rule and this design agree.
- Shift preference becomes a tier for every place, below "within contract": a nurse gets her hours
  first and her preferred shift second.
- Weekend-exempt becomes a tier above "within contract" and a guard on swaps.
- The bounds hold on the final schedule of every variant, because levelling runs last.
- Leave reduces the target in proportion to days on approved leave.
- Per-diem before a part-timer's extra shift: left to the existing score (no rule either way).
- The two-shift and 10% bounds in section 8 are first values, chosen to be clearly better than
  today (6 h against 36 h) and reachable by approach A; they are not industry figures.

## 11. Working with what comes next

The founder's condition: nothing built later may quietly undo this.

- **The bounds of section 8 are tests that stay.** They run in the commit gate with every later
  change, next to Plan 2's tests (every shift holds the grid's mix; generator and checker agree).
  A later plan that cannot keep them green has to say so and change the bound in the open.
- **One place decides who is preferred** (7.1) and one place decides whether a shift may move
  (7.4). Later work changes those functions, not copies of them.
- **Hours are read from the scheduler's state**, not from this schedule's own list. When units
  become aware of each other (Stage 1 Plan 4), a nurse's hours in another unit's schedule enter
  the same state, and "within contract" then counts them without a change here.
- **Every unit set up (Plan 3)** adds an ICU to the sample. The order of choice is the same for
  every unit; the ICU rules (Level 2 needs a Level 4+, Level 1 needs a Level 5 preceptor) stay
  hard rules and are checked before any preference in this design.
- **Dollars (Stage 3)** give the Cost variant a real goal and let a float differential and
  per-diem rates count; the order of resort in 7.1 already matches the usual order of cost.
- **The solver spike (Stage 2)** will be judged against these same bounds, so a new engine has to
  be at least this fair before it replaces this one.
