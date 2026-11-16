# Roadmap after the November 2026 product review

Agreed with the founder on 2026-11-14 and 2026-11-15. Source of the findings:
the user-perspective review of v1.11.2 (rated 6/10). Each stage gets its own
design document before any plan is written. Order within a stage is fixed;
Stage 3 does not depend on Stage 2 and may be started before it.

## Stage 1 — Foundations: who is needed, who can work (all five plans done on the branch, not merged)

Design: `docs/superpowers/specs/2026-11-14-stage1-role-and-unit-foundations-design.md`

| Plan | What                                                                                                           | Status                                                                                                                                    |
| ---- | -------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | Truth first: one calculation of staffing need and coverage by role; charge and supervisor are RNs; LVN wording | Done on branch `stage1/truth-first` (v1.12.0), not merged                                                                                 |
| 2    | Generator fills by role; demo workbook that fills                                                              | Done on branch `stage1/truth-first` (v1.13.0), not merged                                                                                 |
| 2b   | Demo readiness: fixes after the founder's check of the demo (candidate cards, weekend counts, night numbers)   | Done on branch `stage1/truth-first` (v1.13.1), not merged                                                                                 |
| 2c   | Fair hours: each nurse's hours follow her contract; variants really differ and are offered only when better    | Done on branch `stage1/truth-first` (v1.14.0), not merged                                                                                 |
| 3    | Every unit set up: shifts and staffing grid per unit (night numbers are editable and importable since 1.13.1)  | Done on branch `stage1/truth-first` (v1.15.0), not merged                                                                                 |
| 4    | Units aware of each other: Unit Qualification rule (rule count becomes 23), shared nurses never double-booked  | Done on branch `stage1/truth-first` (v1.16.0), not merged (`docs/superpowers/plans/2026-11-16-stage1-plan4-units-aware-of-each-other.md`) |
| 5    | Generate all units for a period; every unit on the dashboard (the "same variants" notice came with 2c)         | Done on branch `stage1/truth-first` (v1.17.0), not merged (`docs/superpowers/plans/2026-11-16-stage1-plan5-generate-all-units.md`)        |

Plans 1, 2, 2b, 2c, 3, 4 and 5 merge and deploy together. The demo sample is two
units (Med-Surg/Swing and ICU), each with its own staff; since Plan 4 three
nurses are cross-trained for the other unit (Tiffany Ross and Kevin Turner for
ICU, Naomi Whitaker for Med-Surg), the 23rd rule (Unit Qualification) keeps
every nurse to the units she is trained for, and each unit's schedule works
around the other's. Since Plan 5 (v1.17.0) New Schedule has an "All units" choice,
"Generate all units for these dates" generates the units in sequence, tightest
unit first (published schedules stay fixed), one generation runs at a time and a
schedule being generated cannot be changed, and the dashboard has a unit switcher
with one "current schedule" per unit.

## Stage 2 — A schedule a nurse manager would post

Not designed yet. Opens with a throwaway spike to decide between a constraint
solver and a rebuilt optimizer scored by the checker.

Taken out of this stage and done on the branch (fair hours, v1.14.0): hours
near each nurse's contract (part-timers not over, full-timers not under,
per-diem and agency after regular staff), and variants rebuilt so each has its
own run and is offered only when different and better (design:
`docs/superpowers/specs/2026-11-15-fair-hours-design.md`).

Still here:

- Shifts in blocks, and one shift type per nurse where preferred (preference
  for a shift type is respected since 1.14.0; blocks are not built).
- The Level 1 orientee scheduled with a preceptor (levelling respects it; the
  generator's own swaps do not yet).
- The solver spike, judged against the fair-hours bounds, which are tests that
  stay.

## Stage 3 — What the manager and the buyer see

Dollars is done (below); the roster and print view and the trust fixes are not
designed yet. Three independent pieces:

- **Roster and print view.** One row per nurse, one column per day, with a
  print layout a unit can post.
- **Dollars. Done on branch `stage1/truth-first` (v1.18.0), not merged.** An
  hourly rate per staff member (an optional "Hourly Rate" column in the import
  workbook and a field on the staff form; the demo workbook carries sample
  rates), and the estimated labor cost (base pay and overtime only; unknown
  rates left out and counted) on the schedule page, the Schedule Variants cards,
  the dashboard, analytics and beside each replacement candidate; manager-only;
  the Cost variant is not offered when it would cost more than Balanced; the
  generator does not optimize dollars. Design:
  `docs/superpowers/specs/2026-11-16-dollars-design.md`; plan:
  `docs/superpowers/plans/2026-11-16-stage3-dollars.md`.
- **Trust fixes.** Timestamps shown consistently; audit entries attributed to
  the person who acted; analytics numbers that agree with the schedule page;
  Generate starts from the schedule page in one click; first-run friction
  (empty-schedule alarm, delete warning on an empty database, onboarding
  banner that stays after publishing).

## Not planned now

- Email and text notifications (founder decision, 2026-11-15).
- Publish lock enforced on the server as well as in the browser: raised by
  the Plan 1 review; needs a decision.
