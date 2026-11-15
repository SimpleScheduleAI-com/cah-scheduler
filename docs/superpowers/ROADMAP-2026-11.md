# Roadmap after the November 2026 product review

Agreed with the founder on 2026-11-14 and 2026-11-15. Source of the findings:
the user-perspective review of v1.11.2 (rated 6/10). Each stage gets its own
design document before any plan is written. Order within a stage is fixed;
Stage 3 does not depend on Stage 2 and may be started before it.

## Stage 1 — Foundations: who is needed, who can work (in progress)

Design: `docs/superpowers/specs/2026-11-14-stage1-role-and-unit-foundations-design.md`

| Plan | What                                                                                                           | Status                                                                              |
| ---- | -------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| 1    | Truth first: one calculation of staffing need and coverage by role; charge and supervisor are RNs; LVN wording | Done on branch `stage1/truth-first` (v1.12.0), not merged                           |
| 2    | Generator fills by role; demo workbook that fills                                                              | Plan written: `docs/superpowers/plans/2026-11-15-stage1-plan2-generator-by-role.md` |
| 3    | Every unit set up: shifts and staffing grid per unit (night numbers are editable and importable since 1.13.1)  | Not written                                                                         |
| 4    | Units aware of each other: Unit Qualification rule (rule count becomes 23), shared nurses never double-booked  | Not written                                                                         |
| 5    | Generate all units for a period; say so when variants are the same                                             | Not written                                                                         |

Plans 1 and 2 merge and deploy together. Until Plans 3 and 4 land, demos stay
on one unit.

## Stage 2 — A schedule a nurse manager would post

Not designed yet. Opens with a throwaway spike to decide between a constraint
solver and a rebuilt optimizer scored by the checker.

- Hours near each nurse's contract (part-timers not over, full-timers not
  under, agency last).
- Shifts in blocks, and one shift type per nurse where preferred.
- Three variants that are really different, with a view of what differs.
- The Level 1 orientee scheduled with a preceptor.

## Stage 3 — What the manager and the buyer see

Not designed yet. Three independent pieces:

- **Roster and print view.** One row per nurse, one column per day, with a
  print layout a unit can post.
- **Dollars.** An hourly rate per staff member (a column in the import
  workbook; the demo workbook carries sample rates), and labor cost on the
  dashboard, the Schedule Variants cards and analytics: straight time,
  overtime, agency.
- **Trust fixes.** Timestamps shown consistently; audit entries attributed to
  the person who acted; analytics numbers that agree with the schedule page;
  Generate starts from the schedule page in one click; first-run friction
  (empty-schedule alarm, delete warning on an empty database, onboarding
  banner that stays after publishing).

## Not planned now

- Email and text notifications (founder decision, 2026-11-15).
- Publish lock enforced on the server as well as in the browser: raised by
  the Plan 1 review; needs a decision.
