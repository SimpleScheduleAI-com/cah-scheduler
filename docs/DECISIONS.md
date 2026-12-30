# Decision Log

Dated, append-only. One entry per decision: what + why. New architectural
decisions get appended in the same session they are made (CLAUDE.md rule).

- **2026-02 — Heuristic engine over CP-SAT.** Greedy construction + local
  search with 3 weight profiles (Balanced/Fair/Cost). Good-enough schedules in
  seconds on a $5 container; CP-SAT (OPTIMUS) parked as a spike until quality
  demands it.
- **2026-06 — Phase-selection optimizer guard REVERTED.** It fixed violation
  counts but tanked variant fairness (Balanced 69%→31%) because FAIR/COST
  derive from the Balanced base. Do not reintroduce without re-measuring all
  three variants.
- **2026-06 — Agency ranked last, always.** Candidate cost order is
  straight-time → overtime → agency; agency premium exceeds OT premium in
  practice, and CAH managers expect it.
- **2026-06 — Stateless HMAC session cookie over DB sessions.** Edge
  middleware can verify with Web Crypto only (no node:crypto/Buffer/DB in
  middleware); 30-day rolling `ssai_session`; revocation-by-rotation is
  acceptable at demo scale.
- **2026-06 — Auth is additive and flag-gated** (`AUTH_ENABLED`), so the
  no-auth local workflow and hosted demo coexist; nurse portal lives at `/my`,
  mobile-first, published-schedules-only.
- **2026-06 — Callout vs open shift split by leave length.** Leave ≤7 days →
  callout flow; >7 days → open shift (per-unit `calloutThresholdDays`,
  default 7).
- **2026-07 — Pre-commit verify gate + ratcheted tsc baseline.** Tests must
  pass and the type-error count may never rise; baseline auto-ratchets down.
  Chosen over CI because Railway build is the de-facto CI and the founder
  works solo-local.
- **2026-07 — Post-Fable operating model.** Opus orchestrates, Sonnet workers
  (`fast-worker`/`verifier`), Opus `deep-reasoner` for second opinions. Spec:
  docs/superpowers/specs/2026-07-03-post-fable-operating-system-design.md.
- **2026-07 — AUTH_SCOPE=nurse_only demo mode.** Manager surfaces open, nurse
  portal enforced; chosen so the founder can demo the manager app without
  login while nurse logins stay real. Anonymous pass-through strips identity
  headers to prevent spoofing. Local/demo only.
  - **2026-12-22 — In this scope a nurse session is an anonymous visitor outside
    the nurse portal.** Before, a signed-in nurse was sent from every manager
    page to `/my`, so she had less access than a stranger, and the founder could
    not show the nurse page and the manager pages side by side in one browser
    (one session cookie). Now the request says which side it belongs to: its
    path (`/my*`, `/api/my*`), or, for an API call, a Referer on the same host under
    `/my` (`isNursePortalRequest`, `src/lib/auth/roles.ts`). Nurse-portal
    requests keep her identity and the nurse allow-list; everything else passes
    through with no identity, which those routes already allow to anyone. Not
    changed: full sign-in (scope "all"), manager sessions, and requests with no
    session.
- **2026-07 — Demo showroom as separate service.** Second Railway service +
  `DEMO_MODE` flag + guarded reset endpoint (bearer secret or same-origin;
  60s limit; `resetDemoData()` throws outside demo mode); becomes a `demo`
  tenant after the P2 tenancy work and the service is retired (spec §4/§7).
  Same-origin resets are allowed because demo data is disposable by
  definition. Runbook: `docs/DEMO-SETUP.md`.
- **2026-07 — Demo resets to EMPTY, not furnished.** Founder pivot: the demo's
  purpose is usability testing of the from-scratch journey, not a showroom.
  Reset wipes to blank; the bundled sample workbook
  (public/sample-hospital-data.xlsx, served by GET /api/import when the DB is
  empty) is the tester's starting file. Supersedes the furnished-showroom
  reset.
  _Updated 2026-11-15:_ GET /api/import no longer serves the static file as it
  is. On an empty DB it builds the sample workbook from code with dates
  relative to the day of download; the static file is a snapshot (see the
  2026-11-15 entry on the demo workbook below).
- **2026-07-06 — Model tier ladder replaces fixed model roles.** Roles are
  defined by capability need and resolved against whatever tiers the harness
  offers that day: judgment = judgment-child (Fable) -> deep-reasoner (Opus)
  -> main session; workers = Sonnet floor (never Haiku — more turns, broken
  contracts, net costlier here); verification = tier-independent scripts.
  Spawn-attempt-as-detection: if judgment-child fails to spawn, that tier is
  absent — fall down the ladder. Chosen the day before Fable access ends so
  Fable's return (or any new top tier) requires zero system changes. Also
  adopted from the community "routing block" pattern: escalate-up rule (a
  lower-tier main session hands calls above its tier to the highest judgment
  agent instead of grinding) and effort pinning (judgment high/xhigh
  sparingly). Gates never scale down with model quality — they are
  tier-insurance.
- **2026-12-10 — Leaner agent instructions; rules move into checks.** Per
  Anthropic's harness guidance that current models do as well with far less
  prompt structure, CLAUDE.md drops what the repo already states (tree,
  stack, commands, naming) and the tier ladder lives only in
  `~/.claude/CLAUDE.md`. The read-everything boot ritual is replaced by
  task-scoped pointers. Subagent claims are always checked with
  `npm run ground-truth` + the diff; a `verifier` agent pass is reserved for
  high-stakes work or a mismatch (an LLM review on every task roughly doubled
  cost without catching more). Destructive git commands and repo-wide
  Prettier are blocked by a global PreToolUse hook
  (`~/.claude/hooks/guard-destructive.py`) instead of prose rules. Gates still
  never scale down: the deterministic checks are the gates.

## 2026-08-15 — Reliability rating stays static; feature itself under question

The per-nurse reliability rating (imported from the roster Excel, weighted
×3 in both candidate rankers) is NOT to be wired to real callout history for
now. Founder: "leave it for now — we are not sure if we will keep this
feature." Do not build earned-reliability, and do not re-flag the staleness;
the open decision is whether the field survives at all. If it is removed,
strip it from both rankers' base scores at the same time.

## 2026-09-13 — Published schedules are amended, not unpublished

A published schedule is the version of record nurses have seen. Once seen,
"unpublishing" has no real-world meaning — a charge nurse does not take the
schedule off the wall to move one name. So a hand change to a published
schedule is an **amendment**: allowed, reason mandatory, logged against the
schedule (`post_publish_amendment`, reason as justification), and only the
affected nurse is notified. The old 409 "unpublish first" guard (v1.6.13) is
gone from the assignments route. Unpublish survives for wholesale rework
(regeneration still requires it), now with a mandatory reason and its own
`unpublished` audit action. Rejected alternative: keep the 409 and make
unpublish → re-publish cheaper — re-publish must keep alerting everyone
(that is its job), so it can never be the right tool for a one-person change.
Founder direction after the 2026-09-11 prospect demo; the CNO also asked that
every change be tracked and that nurses see only that their own shift moved.

## 2026-09-13 — Urgent callouts notify eligible nurses when ≥ 1 day out

Leave approval has two coverage paths split by the unit's callout threshold
(default 7 days): open shift (beyond) and callout (within). Only the open
shift path told nurses anything, so a night charge nurse's leave 6 days out
silently became a manager-only callout — the demo gap. Now the callout path
also posts `callout_posted` to every rule-eligible nurse when the shift is at
least one full day away. Cutoff at 1 day, not 0: with hours to go the manager
is already on the phone and a board notice is noise. The two paths remain
distinct on purpose — a callout has no open-shift row, so the nurse is told
to contact the manager rather than "raise a hand". Founder: "4-5 days before,
it makes sense; less than a day away it does not."

## 2026-10-16 — Holiday ledger is derived from the chosen schedule

`staff_holiday_assignment` rows for a schedule are rebuilt from its live
assignments (status not called_out/cancelled/swapped) whenever the
assignments are replaced wholesale (generation, scenario apply), rather than
being patched per assignment. Chosen over deleting the ledger and computing
holiday history at read time (cleaner, but changes the rule's data source
and the analytics query — left as a follow-up for the founder). Rows not
tied to any shift are left alone by the per-schedule sync; the repair
script, run by hand, removes them.

## 2026-10-16 — Unused unit setting hidden, column kept

`unit.holidayShiftsRequired` (no rule reads it) is removed from the Units
settings UI but kept in the schema and the Excel import/export, to avoid a
migration and an Excel template change. Building a real holiday quota is a
separate founder decision.

## 2026-11 — Foundations before solver

Stage 1 makes the app correct about who is needed and who can work (staffing
by role, one calculation of need, then more than one unit) on the current
greedy-plus-local-search engine, before any constraint-solver work. The
checker, manual edits, callouts, swaps and every screen need the same role
rules regardless of which engine generates, and correctness for Texas
hospitals should not wait on an unproven solver dependency. Whether a solver
(OPTIMUS) is worth it is decided by a throwaway spike at the start of Stage 2,
not assumed. MOSAIC (role-aware staffing) is taken out of the parked OPTIMUS
plan and delivered standalone. Design:
`docs/superpowers/specs/2026-11-14-stage1-role-and-unit-foundations-design.md`.

## 2026-11 — Staffing coverage is derived, not stored per assignment

Which place a person fills on a shift (RN, LVN, CNA, any role) is worked out
from who is on the shift and what role each person has
(`src/lib/staffing/coverage.ts`), every time it is asked. No slot type is
stored on `assignment`. Chosen over typed slots stored on each assignment
("this person holds the LVN slot"), which would need a schema change and make
the manager pick a slot on every manual edit; derived coverage needs no new
input for manual edits, swaps or callouts, and the covering order (a higher
license may fill a lower place, never the reverse) can change without a data
migration.

## 2026-11 — Charge and ICU/ER supervisor are RNs, one definition

A charge nurse must be an RN, charge-qualified, Level 4 or above; the ICU/ER
supervisor for a Level 2 nurse must be an RN at or above the supervisor level
(default 4). An LVN or CNA never qualifies whatever their level or flag.
Both are defined once, as `canBeCharge` and `canSupervise` in
`src/lib/staffing/qualifications.ts`, and every place that accepts a person as
charge or supervisor calls them (checker, generator, local search, swaps,
manual assignment, callout and open-shift candidates). Existing schedules
with a non-RN charge now show a violation; that is intended.

## 2026-11 — LVN is a display label; the stored value stays LPN

Texas calls the license LVN; other states call it LPN. Screens, exports,
audit descriptions and messages say LVN (`roleLabel` in
`src/lib/staffing/labels.ts`), and the import accepts either word. The stored
role value, the `requiredLPNs` API fields and the rules keep `LPN`, so no
migration or re-import is needed. `NEXT_PUBLIC_VOCATIONAL_NURSE_LABEL=LPN`
switches the label back for a deployment that wants it.

## 2026-11-15 — Role preference in the generator is a candidate tier, not a scoring weight

The design spec (7.4) described preferring the exact role with a scoring
weight. The generator instead sorts the candidates for each place into tiers
(no overtime with the exact role, no overtime with a higher license, overtime
with the exact role, overtime with a higher license) and takes the first tier
that has anyone; the existing soft scoring only picks inside the tier. A
weight could be outvoted by the other soft scores (overtime, weekends,
fairness) and would change the tuned balance of the nine fairness weights. A
tier cannot be outvoted and changes no weight. Cost: the order is fixed in
code, not tunable per variant. Code: `src/lib/engine/scheduler/greedy.ts`,
`src/lib/staffing/places.ts`.

## 2026-11-15 — Repair releases over-qualified cover only when the donor shift can be back-filled

To fill a short RN or LVN place, repair may move a person who can fill it off
another shift. It does so only when someone eligible can back-fill that other
shift in the same step, and that shift's shortfall does not get worse, keeps
its charge nurse and (ICU/ER) an RN Level 4+, and does not lose the only
preceptor of a Level 1 orientee. If there is no back-fill, the move is not
made. Repair never opens a hole to close one: a shortfall that cannot be
fixed stays in the warnings with the role named, which the manager can act on,
instead of moving the shortfall to a shift nobody was told about.

## 2026-11-15 — The demo workbook is built from code, with dates relative to today

`buildSampleWorkbook(today)` (`src/lib/demo/sample-hospital.ts`) builds the
Texas-style Med-Surg sample. `GET /api/import` on an empty database serves a
fresh build, so leave and holiday dates always follow the day of download; a
fixed-date file went stale and its leave never touched a schedule made today.
The committed `public/sample-hospital-data.xlsx` is a snapshot made by
`scripts/build-sample-workbook.ts`, and a test compares its Staff sheet with
the code row for row. The old ICU sample is kept as a test fixture
(`src/__tests__/fixtures/icu-sample-v1.11.xlsx`).

## 2026-11-15 — Any-role places carry no role preference

For a unit with no staffing grid, or the extra places a unit minimum adds, the
generator picks as it did before: no-overtime candidates first, then the soft
scoring. It does not use "lowest license first" there, which would have
staffed grid-less units with CNAs (`overRank` is 0 for an any-role place).
The unit's own grid is the place to say how many RNs, LVNs and CNAs are
wanted; a floor only says how many people.

## 2026-11-15 — Contract and shift preference are tiers in the order of choice, not a weight

Inside Plan 2's role tiers, `narrowForPlace` (`choice.ts`) keeps, step by step
and only while someone is left: not weekend-exempt on a weekend, within
contract, shift preference fits, not charge-qualified when one already is on
the shift. A new scoring weight could be outvoted by the other nine (the same
reason Plan 2 used tiers for roles), tuning it would disturb them, and the
faults were fixed rules of choice, not scores. No `WeightProfile` field was
added and no weight value changed. Coverage wins: a step that would leave no
one is skipped, so a preference never leaves a place empty or adds overtime.
The one score change is the small capacity bonus, measured against the
nurse's own contract instead of 40 hours.

## 2026-11-15 — Shift preference outranks Level 5 for the charge place

The charge place chooses: no overtime, within contract, shift preference fits,
then Level 5 before Level 4. A Level 4 charge-qualified nurse who wants nights
is chosen for a night before a Level 5 who wants days. Trade-off: Level 4
nurses run more charge shifts; Level 5 nurses keep the shift they asked for.
Approved by the founder (design section 9). Preference is still a preference,
not a rule: a unit with no charge-qualified nurse who prefers that shift still
gets its charge place filled.

## 2026-11-15 — Levelling runs last, on every schedule

`levelHours` (`levelling.ts`) runs after local search and both sweeps, on
every full run and on both derived candidates, so what the manager gets is the
levelled schedule. Swaps in local search keep each nurse's number of shifts,
so they cannot undo it; the swap guards (weekend-exempt, shift-type mismatch,
40 hours in the receiving week) keep them from undoing preference. One
function, `canMoveShift`, decides whether a shift may move, and the tests use
the same function. A move swaps one person for another of the same role, so
coverage, overtime and agency use cannot get worse.

## 2026-11-15 — Variants are generated separately and offered only when different and better

Fairness and Cost used to be a copy of Balanced with one or two sweeps, so
they came out nearly the same (9 and 8 of 336 places different). Each now has
an own full run and the old derived candidate (kept because independent runs
lost to it before); one acceptable candidate is stored (the one that is a real
alternative to Balanced, see the last entry of this log), and the scenarios API says `sameAsBalanced` when it differs in under
5% of pairs or is not better, so the card has no Apply button. Cost: a job
builds three full schedules and two adjusted copies (about 2 s on the sample
once the weekend sweep ends, see the entry below). An offered variant is
held to the section 8 bounds by tests on the sample, not by a run-time check,
because a run-time check would hide variants on rosters that cannot meet a
bound for reasons unrelated to the variant. Scores are penalties (lower is
better).

Superseded 2026-12-12, see "Two cards, Fairness Optimized and Cost Optimized, picked from one pool" (2026-12-12).

## 2026-11-15 — Bound 7 counts charge duty as coverage

Design section 8 item 7 said a short roster must fill at least as many places
and have no more overtime. Measured on the short roster (seeds 1-3): before
fair hours 105 staff places and 16 shifts with a valid charge nurse (121 in
all) with 19 overtime assignments; now 104 and 17 (121) with 18. The new charge
order fills one more charge place and one fewer staff place with one fewer
overtime shift. A shift without its charge nurse is a compliance issue of the
same weight as a missing RN place, so the bound is: staff places plus shifts
with a valid charge nurse do not fall below 121, overtime does not rise above
19, and staff places alone are at most one lower. Test:
`src/__tests__/integration/fair-hours.test.ts`.

## 2026-11-15 — A nurse counts toward a unit's hours only when it is her home unit

`isHomeStaff` (`contract.ts`): active, and home unit empty or equal to the
schedule's unit. Targets, "within contract", levelling shares and the Hours
against contract list use home staff only. A nurse of another unit, cross-trained
or not, would read as having no hours in this unit's schedule (her own unit's
hours are not in this state) and would always look "under contract", so she
would be preferred first. She has target 0 and is used here only as a last
resort, and her shifts here are given to home staff. This lasts until units
are aware of each other (Stage 1 Plan 4), which relaxes this one function. (A
nurse with an empty home unit is no longer home staff of every unit: see
2026-11-16, "A nurse with no home unit is home staff only of the units she is
trained for".)

## 2026-11 — Labour cost will be shown in dollars, with sample rates (supersedes "hours only")

The older policy, written in the header of `src/lib/coverage/scoring.ts`, was
that hourly rates are deliberately not modelled and all cost claims stay in
hours. The founder decided in 2026-11 that labour cost will be shown in
dollars, with sample rates (Stage 3 of the roadmap: an hourly rate per staff
member, cost on the dashboard, the variant cards and analytics). That
supersedes the older policy; rates are not modelled yet, so until Stage 3
every cost claim stays in hours, and the header comment now says "not yet".

Done in v1.18.0: see the 2026-11-16 entries on labor cost below. The header comment of
`src/lib/coverage/scoring.ts` still says "not modeled YET", which is true of its
scoring (the generator and the candidate ranking do not read rates) but not of
the app.

## 2026-11-15 — The weekend sweep ends; phase 1 only takes swaps that must lower the spread

The weekend sweep's estimate (`staffConsecWeekendDelta`) counted a weekend as
dropped while the nurse still worked its other day, which read as a large gain
in both directions of the same swap, so the sweep accepted a swap and then its
reverse until its 500-pass cap, on every run. Fixed: a weekend leaves a nurse's
set only with her last shift in it, and phase 1 now only takes a weekend-for-
weekday swap toward a nurse holding at least two fewer weekend shifts (the sum
of squared weekend counts must fall, so it cannot cycle); phase 2 must lower the
consecutive-weekend penalty; acceptance is a gain over 1e-9. Measured on the
sample, Monday start, seeds 1 to 3, before to after: Balanced fairness penalty
(same measure) 0.44, 0.43, 0.88 to 0.41, 0.37, 0.36; Fairness own run 0.72, 0.98,
0.91 to 0.36, 0.36, 0.42, and about half of its places now differ from Balanced;
a job 42, 36, 5 s to 2.0, 1.6, 1.7 s; the Balanced run's weekend sweep 8.5, 15.3,
0.5 s at 501 passes to 0.28, 0.32, 0.19 s at 33, 43, 36 passes. The fairness
score now leaves out weekend-exempt staff (they hold no weekend shifts by
design, which put a floor of about 0.34 under it), decides weekends with
`isWeekend`, and still counts weekend shifts, not distinct weekends, unscaled by
FTE (noted for the founder, not changed). Levelling breaks ties by last name,
first name, then id, because ids are random per import and moved the fairness
score by about 0.03 for the same seed. After the fix the Fairness
own run is no longer far behind (0.22, 0.22, 0.30 against Balanced 0.29, 0.24,
0.22 on the new measure) but, under the old rule (the better score, a tie keeps
the derived one), the derived candidate, which differs from Balanced in under 5%
of pairs, was stored and no variant was offered on the Monday start; see the
next entry.

## 2026-11-15 — Between two acceptable candidates the one that is a real alternative is kept

Between two acceptable candidates the one that is a real alternative to
Balanced is kept, even when the other is marginally better on the score,
because a schedule that differs in a handful of places is not a choice. A real
alternative is better than Balanced on the variant's own goal by at least 0.005
and differs from it in at least 5% of (shift, nurse) pairs: the two tests the
scenarios API applies for `sameAsBalanced`, through one shared function
(`isRealAlternative`), so "chosen" and "offered" cannot disagree. If both are
real alternatives the lower penalty wins and a difference under 0.005 keeps the
own run; if neither is, the lower penalty, the derived one on a tie; an
unacceptable candidate is never stored. Each candidate's audit numbers carry
`differsFromBalanced`. This supersedes the earlier "better score, a tie keeps
the derived one" in the variants entry above (design section 7.5 carries a dated
note). Measured on the sample after the change (Fairness, own run stored, 47% to
53% of pairs different): Monday start seed 1: 0.22 against Balanced 0.29, offered;
seed 2: 0.22 against 0.24 (the derived candidate was 0.19 but 1.6% different),
offered; seed 3: own 0.30 is worse than Balanced 0.22, so the derived 0.17 is
stored (1.6% different), not offered; Wednesday start 0.22 against 0.29, offered;
mid-December start 0.19 against 0.30, offered. Cost has nothing to save on the
sample and is never offered. The phase 2 weekday tests in the weekend sweep now
use the UTC-safe helpers of `lib/date/week.ts` (local-time `getDay()` read a
Saturday as Friday west of UTC).

Superseded 2026-12-12, see "Two cards, Fairness Optimized and Cost Optimized, picked from one pool" (2026-12-12).

## 2026-11-16 — The sample's second unit is an ICU, not the ER

The Stage 1 design named an ER as the second unit. The founder asked on
2026-11-15 for an ICU instead, so the ICU-specific rules (competency, Level 2
supervision with a Level 4+ RN) can be shown in a demo. The sample's ICU is 4
beds with 12 RNs of its own; it is named "ICU" because those rules switch on
by the whole word ICU, ER, ED or Emergency in the unit's name (`isICUUnit`).
Nobody in the sample is cross-trained and every nurse's home unit is one of
the two units, because units are not yet aware of each other (Plan 4 adds the
Unit Qualification rule and shared-nurse checks). The sample has no Level 1
orientee: the ICU competency rule keeps a Level 1 out of the ICU entirely, and
scheduling an orientee with her preceptor is open work (Stage 2).

## 2026-11-16 — Unit defaults are created only when a unit has none at all

`ensureUnitDefaults` creates the two default shifts only when the unit has no
shift definition, and the default grid only when it has no census band. An
inactive shift counts as existing, so a unit whose shifts a manager turned off
on purpose is not refilled at the next server start (it runs for every unit,
every start). A refused schedule ("This unit has no shifts set
up yet") tells the manager where to add shifts instead.

## 2026-11-16 — A shift definition that schedules use cannot change times or type

Hours and times live on the shift definition, not on the shift rows, so editing
a definition under a schedule already built changed that schedule's hours and
times without anyone seeing it. A definition that at least one shift row refers
to now refuses a change of start time, end time or type, and refuses deletion
(HTTP 409, with the number of schedules); name, charge-nurse flag,
counts-toward-staffing and active still change. To use new times the manager
turns the old shift off and adds a new one. Sending the stored time back is not
a change.

## 2026-11-16 — One active day shift and one active night shift per unit, for now

The schedule grid shows one day shift and one night shift per date, so a second
active shift of either type would be generated and counted but not shown. The
Units page offers only Day and Night, only for a type the unit has no active
shift of, and the shift-definition routes refuse a second active one (409).
Evening and on-call rows are created through the routes only with
`allowOtherTypes: true` (seed scripts, tests); no existing caller needed it.
Several shifts of one type per unit (a 06:00 and a 07:00 start) wait for a
grid that can show them.

## 2026-11-16 — Staff unit names are resolved on write and tidied at start-up

The staff form offered a fixed list of units, and the staff API stored a unit as
typed, so a nurse could be stored as "icu" in a unit named "ICU" and read as
another unit's nurse with a target of 0. `POST` and `PUT /api/staff` now resolve
the home unit and each cross-trained unit with `matchUnitName` and store the
unit's own name; an unknown unit is a 400 (`No unit named "X". Add it under Units
first.`), an empty home unit stores none (a float-pool nurse). The form's lists
come from `GET /api/units`. Rows already stored another way are rewritten once
per start by `normaliseStaffUnits()`; values that match no unit are left alone.
A nurse whose stored unit is not a current unit still shows it, marked, and
saving her form without changing it is refused until it is fixed.

## 2026-11-16 — Renaming a unit is not supported yet

Shifts, census bands and staff refer to a unit by its name, not by id, so
renaming the unit row alone would leave them pointing at a name that no longer
exists. The Units page therefore makes the name read-only once the unit has
shifts, bands or staff ("Renaming a unit is not supported yet.").

## 2026-11-16 — The 5% rule is gone; a variant that is not better shows Balanced's numbers

The rule that a variant differing from Balanced in under 5% of pairs is "the
same" hid a better schedule on the running app: the Fairness card showed 76%
against Balanced's 70% under "Same schedule as Balanced" with no Apply button,
because the stored candidate changed only a few assignments. A better schedule
is offered however few assignments it changes, and the card says how many
("Changes N of M assignments compared with Balanced."). A variant is offered
only when an acceptable candidate beats Balanced on its own goal by 0.005 (a candidate that does not beat Balanced never competes with one that does; of two that do, the lower penalty wins, and within 0.005 the one that changes more pairs), and
"acceptable" now also means no fewer shifts with a valid charge nurse and no
fewer ICU/ER shifts with an RN supervisor than Balanced (charge cover is
coverage, the same weight as a place). A variant that is not offered stores
BALANCED's schedule and scores under its own name, so its card shows Balanced's
numbers and "No better schedule was found for this goal."; before, it stored its
own (better or worse) numbers under a sentence that said it was the same.
Supersedes the 5% parts of the two 2026-11-15 variants entries above. Measured on
the sample after the change: Fairness offered on 4 of the 5 runs, the small
changes (6, 8 and 13 of 378) included; Cost never offered.

Superseded 2026-12-12, see "Two cards, Fairness Optimized and Cost Optimized, picked from one pool" (2026-12-12).

## 2026-11-16 — The overtime sweep's swap rule

A swap in the overtime sweep is taken only when the two nurses' combined hours
over 40, summed over the weeks it touches, are lower after it than before, as
well as the penalty going down; `isSwapValid` refuses a pair that belongs to one
nurse. The penalty estimate alone passed a nurse's own two assignments (a no-op)
and, once that was fixed, a swap and its reverse, so on a short roster over six
weeks every overtime sweep ran to its 500-pass cap and the replacement pass was
never reached. The total hours over 40 cannot fall for ever, so the sweep ends
(one pass on that roster). Coverage, charge shifts and overtime on that roster
are unchanged (314 of 336 places, 50 of 84 charge shifts, 56 overtime, measured
at 252c476 and after). One helper, `wouldAddOvertime`, is also the 40-hour check
of `isSwapValid` and the weekend sweep, same-week swaps included.

## 2026-11-16 — Home units are resolved against stored unit names when the context is built

The staff API stores a home unit as typed, so a full-time nurse stored as
"med-surg" got no target and no shifts, and one stored as "Float Pool" was
missing from "Hours against contract". `buildContext` now resolves each nurse's
home unit and cross-trained units with `matchUnitName`: a match becomes the
unit's stored name, a home unit that names no stored unit becomes none (a
float-pool nurse), unmatched cross-trained entries are dropped. Everything
downstream (`isHomeStaff`, the float flag and penalty) compares clean values
and was not changed. The charge and supervisor picks of repair and construction
now follow the order of choice (no overtime, then the preferences) like every
other place.

## 2026-11-16 — Contract hours are "max hours per week x FTE" (note for the founder)

A nurse's weekly contract is her max hours per week times her FTE
(`weeklyContractHours`). A manager who enters 24 as the max hours of a 0.6 FTE
nurse gets a contract of 14.4 hours, probably not what was meant (she meant 24).
`min(40 x FTE, max hours)` may read more naturally. Not changed here: it moves
every target, so it needs a decision first.

## 2026-11-16 — A cross-trained nurse is never "within contract" outside her home unit

Plan 4 lets a nurse work in a unit that is not her home unit when she is
qualified (Unit Qualification). `isHomeStaff` still means home staff only
(active, home unit equal to the schedule's unit; the rule for a nurse with no
home unit is in the 2026-11-16 fix-wave entry below), so a cross-trained
nurse has no target in another unit's schedule, is never preferred there as
"within contract" and never receives that unit's shifts from levelling. She is
picked there only when the unit's own staff cannot fill a place. Preferring her
as "under contract" would pull a unit's nurses into another unit just because
her hours there read as zero. This relaxes the 2026-11-15 entry on home staff
only as far as who may be picked; her contract still belongs to her home unit.

## 2026-11-16 — Drafts in other units count as commitments

For a schedule S, a nurse's working shifts in a draft or published schedule of a
different unit inside S's dates are outside assignments (spec §5.2): overlap,
10 hours' rest, consecutive days and the 60-hour window see them, in the
generator and in the checker. Any schedule at all counts in the 7 days before and
after S, so the edge of a schedule is checked in both directions. Archived
schedules inside S's dates do not count. Why drafts: the manager generates one
unit and then the other, and a nurse cannot be promised to two units because the
first is still a draft; the cost is that a draft that is never used still blocks
her until it is archived. (Replaced in part on 2026-12-23: only the real schedule of a unit and date
counts, see "Only the real schedule counts".) Another schedule of the same unit is an alternative
draft (the Scenarios page, a second try) and is ignored inside S's dates;
otherwise a manager could not compare two drafts of one unit. The generator
never moves, swaps or returns outside rows, so generating one unit leaves the
others untouched.

## 2026-11-16 — Agency staff are exempt from Unit Qualification

Agency nurses are brought in for a unit and usually carry no home unit and no
cross-trained list, so the rule would flag every one of them. They are exempt
(`canWorkInUnit`, the checker, the generator gate, the dialog, candidates and
swaps). Everything else about agency staff is unchanged.

## 2026-11-16 — A float-pool nurse qualifies only through her cross-trained list

A nurse with no home unit qualifies only for the units in her cross-trained list;
"float pool" no longer means any unit. Letting her work anywhere would make the
rule vacuous for the people it matters most for, and the generator could place a
float nurse in an ICU she was never trained for. A non-agency nurse with no home
unit and no cross-trained unit could be scheduled nowhere, so the Staff form and
the staff API refuse to save her (HTTP 400, "A float-pool nurse needs at least
one unit she is trained for. Tick her units under Cross-Trained Units."), the
import warns about her row (it cannot refuse; the rest of the file is still
loaded), the Staff list shows a "No unit" badge and the dashboard counts her. A
nurse already stored that way is not changed; she only gets the badge and the
count.

## 2026-11-16 — A unit reports only the weekend streaks it takes part in

The consecutive-weekends rule counts weekends a nurse works in other schedules,
so a streak can run across units. A streak is reported on a schedule only when it
contains at least one weekend of that schedule; otherwise ICU's check would
report a Med-Surg streak the ICU manager cannot change. The message says how many
of the weekends are in other schedules. The annual holiday count does not read
outside rows.

## 2026-11-16 — A nurse's target is reduced by her hours in other schedules

A nurse's period target for a schedule is her period target less the hours she
holds in other schedules inside the period (never below 0), so a float nurse
who already works 24 hours in the ICU is not also aimed at her whole contract in
Med-Surg. The Hours against contract list shows the reduced figure with "N h in
other units". A nurse with no home unit was home staff of every unit when this was
written (changed in the fix-wave entry below: now only of the units she is
trained for), so this is what stops her contract being counted once in each
unit she is trained for. The sample's second unit
now has three cross-trained nurses (the 2026-11-16 entry on the ICU said nobody
was cross-trained; that was true until Plan 4).

## 2026-11-16 — A nurse with no home unit is home staff only of the units she is trained for

The final review of Plan 4 found that `isHomeStaff` treated a nurse with no home
unit as home staff of EVERY unit. A float nurse trained for ICU only got a
Med-Surg contract target, appeared in Med-Surg's hours list 24 hours under, and
lowered the real Med-Surg nurses' shares in levelling. The rule is now: active
AND (home unit equals the schedule's unit, OR no home unit and her cross-trained
list includes the schedule's unit), using `isQualifiedForUnit` so the
definition of "trained for a unit" lives in one place. This replaces "home staff
in every unit" for a nurse with no home unit (and amends the 2026-11-15 entry on
home staff). The demo sample has no nurse without a home unit, so no sample
number moved. If wrong: a float nurse trained for two units whose contract
should be shared between them is counted in both, which her hours in the other
unit already reduce (a nurse's target is reduced by what she holds elsewhere).

## 2026-11-16 — One published schedule per unit and date

Publishing a schedule is refused (HTTP 409) while another PUBLISHED schedule of
the same unit covers some of the same dates, naming it ("Unpublish it first").
Two published schedules for one unit would both be the version of record for the
same nurses and days, and every reader of "the published schedule" (swaps,
callouts, the nurse portal) would have to pick one. Drafts are not affected (the
Scenarios page and second tries need two), nor are archived schedules or another
unit's schedules. If wrong: a hospital that publishes overlapping weeks of one
unit on purpose (for example a correction period) must unpublish first.

## 2026-11-16 — Always-active rules cannot be removed or rewired

Unit Qualification and No Overlapping Shifts were protected only against being
switched off. The rules route now also refuses `DELETE` of either and a `PUT`
that changes or drops the `evaluator` key of their `parameters`, because either
would switch the rule off by another door (start-up would re-add Unit
Qualification, but not before a schedule was published without it). Their other
settings, such as the weight, still save.

## 2026-11-16 — Overtime flags count hours in other units; applying a variant reports instead of preventing

The stored `isOvertime` flag is now worked out with the nurse's outside hours in
her week (`recomputeOvertimeFlags`, same week and 40-hour test as the Overtime
rule), so the overtime sweep, the variant counts, the Cost score and the grid
badge agree with the checker. A stored variant is a snapshot of one moment:
applying it after another unit changed can clash with that unit's shifts. The
apply route recomputes the flags from the current outside assignments and
returns the checker's issue count, and the page shows it; it does not refuse,
because the manager may want the variant and fix the few issues by hand, and
the compliance gate still blocks publishing.

## 2026-11-16 — Units are generated in sequence, tightest first, not jointly; published schedules are fixed

"Generate all units for these dates" runs the ordinary per-schedule generation
once per unit, one after the other, and each later unit sees the earlier ones as
outside assignments (Plan 4). It does not optimise the units together. The order
is the tightest unit first: the weekly hours its grid needs at normal census
divided by the weekly contract hours of the regular staff trained for it (ties by
unit name); on the sample Med-Surg 0.90, then ICU 0.78. The tight unit has the
least room, so it gets the first pick of a nurse who works in two units; the
slack unit then fills what is left. A joint optimisation would be a different
engine (Stage 2's solver spike); a sequence reuses everything that is tested.
Published schedules are never regenerated: they are the version of record, and
their shifts count as fixed commitments for the drafts. Only drafts with exactly
the same start and end date form a group, with one member per unit (the schedule
it was started from for its own unit, the newest draft for the others; a unit's
other drafts are left alone), and the button asks before replacing a schedule
that already has assignments. A unit with no staff or no shifts is skipped and
the others run. A job left running by a restart is closed at start-up. If wrong: a float nurse trained for two
units gets most of her hours from whichever unit runs first (on a test fixture
Med-Surg first gave her 180 h Med-Surg and 12 h ICU, ICU first 132 h ICU and 60 h
Med-Surg); a founder who wants the other order, or an order the manager picks,
changes `orderTightestFirst`. Logged in the founder notes as a call to overrule.

## 2026-11-16 — One generation at a time per server process

Generation now yields to the event loop between phases so progress polls are
answered, and a job reads the other units' schedules when it builds its context
and then clears and rewrites its own. Two jobs interleaving would each be blind to
the other. So every generation, single or group, goes through one lock
(`withGenerationLock`); a job that has to wait reads "Waiting for another
generation to finish", and re-checks its schedule when its turn comes (published,
archived or deleted meanwhile: it does not run). The lock is a promise chain on
`globalThis`, per process; two server processes on one database are not
serialised (see Known traps). A waiting job is never treated as stuck.

## 2026-11-16 — A schedule that is being generated cannot be changed

A generation clears the schedule's assignments and rewrites them, so a hand edit
made meanwhile would be lost and a publish would be undone. While a job for a
schedule is pending or running, adding or removing an assignment, filling a
callout or an open shift with a person, applying a variant, and publishing,
unpublishing or archiving answer HTTP 409 and the page says changes are paused.
Renaming is allowed (it touches nothing the job writes). Logging a new callout,
approving a shift swap and approving leave that would cancel one of its
assignments are paused too (a leave denial is not). If wrong: a manager who needs
to act at once waits a few seconds (one job takes about 2 seconds on the sample).

## 2026-11-16 — "Current schedule" is one rule in one function, per unit

The dashboard and analytics each picked "the newest non-archived schedule", so
with two units only the later one showed. `currentScheduleForUnit`
(`src/lib/schedules/current.ts`) is now the one rule: a unit's published schedule
covering today, else its most recent published one, else its most recent draft;
archived schedules and the import's "PRN Import Template" schedule are never
current. The dashboard has a unit switcher and an "All units" view with one card
per unit; its fill rate is places filled over places needed across all units, not
an average of percentages. Pending leave, swaps, open shifts and recent activity
stay hospital-wide. If wrong: a hospital that wants the draft it is working on
shown ahead of a published schedule covering today must say so; today the
published one wins.

## 2026-11-16 — Labor cost is computed when read, never stored; one rule in one module

An hourly rate is one nullable column on `staff`; every dollar figure comes from
`laborCost` (`src/lib/cost/labor-cost.ts`) applied to today's assignments at
today's rates when a screen is opened (`scheduleCost`). Storing a cost on each
schedule or variant was rejected: it is wrong the moment a rate or an assignment
changes, and the branch has been removing duplicated truth (see "coverage derived
rather than stored"). The cost is that the same variant shows a different dollar
figure after a rate changes, and that each page open runs the rule. The schedule
page, variant cards, dashboard, analytics and candidate lists share the rule, so
they agree. A variant card costs the variant's stored assignments at today's
rates, so its figure is "as generated" and says so ("Estimated cost as generated
$137,136"); when the schedule it belongs to has changed since (a call-out filled
by agency, a hand change), the active card adds a second line with what the
schedule costs now (`scheduleCostNow` in `GET /api/scenarios`). If wrong: a
hospital that wants a cost frozen at the moment a schedule was published needs a
snapshot; today none is kept.

## 2026-11-16 — Overtime in the estimate: 1.5 times over 40 hours a week, for every staff type

Hours beyond 40 in the nurse's Monday-to-Sunday week (the week the overtime flag
and rule use) cost an extra half rate, for full-time, part-time, float, per-diem
and agency staff alike (agency contracts bill overtime too). Not the "8 a day and
80 in two weeks" rule some hospitals use. Hours in other units' schedules count
toward the 40 but are costed only in their own schedule; on-call hours count as
they do for the overtime flag, but the on-call shift itself is not costed. The
premium falls on the shifts that cross 40 in the flag's order, so a shift has
premium hours exactly when its stored `isOvertime` flag is set (a test pins it).
After a hand change (a call-out logged or filled, an open shift filled, a manual
assignment added or removed) the nurse's whole Monday-to-Sunday week in that
schedule is re-flagged from the cost rule through one function
(`reflagOvertimeForStaffWeek`): each of her working shifts gets `isOvertime` exactly
when `scheduleCost` gives it premium hours. The badge therefore sits on the shift
that crosses 40 hours (a later shift than the one added, when she has later
ones), and the stored flag equals the cost by construction: the same week, the
same order, the same view of other schedules. It is never taken from how the
candidate was found. Since 1.32.2 every hand change, swaps included, does this in
every schedule she has that week (`reflagOvertimeForWeeks`). The week is Monday to Sunday, and the
estimate line on every screen says so ("Estimate: base pay, with overtime at 1.5×
over 40 hours in a Monday–Sunday week. Shift differentials and benefits are not
included."). If wrong: a hospital on the 8-and-80 rule, or one whose agency contract has no
overtime, changes `labor-cost.ts` in one place.

## 2026-11-16 — No default rate by role; unknown rates are left out and counted

A staff member with no hourly rate has her hours left out of every total, and each
screen with a dollar figure says how many staff and hours were left out ("3 staff
have no hourly rate: 108 h not costed."). When nothing is costed and something is
uncosted, a screen says to add rates, never $0. A default by role would have given
every unknown nurse a plausible number, and a figure that looks exact when rates
are missing is the failure this feature must not have. A role default can be added
later as a fallback without changing the rule. Float-pool staff cost more through
a higher personal rate (a $4 difference in the sample), not through a separate rule.

## 2026-11-16 — Rates and dollar figures are manager-only; cost has its own routes

No route a signed-in nurse can call returns a rate or a dollar figure, a nurse's
own rate included (she is not shown anyone's). `GET /api/schedules/[id]` is
nurse-reachable, so the cost has its own manager-only route
(`GET /api/schedules/[id]/cost`); the scenarios, dashboard, analytics, callout
detail and open-shift routes are manager-only already; `POST /api/callouts`
(nurse-reachable) no longer returns candidate costs, the page reads them from the
callout's detail. The audit trail records that a rate changed, never its value,
because audit entries are shown on a page other roles may read. A test
(`src/__tests__/cost/privacy.test.ts`) walks every nurse-reachable handler and
fails if a rate, a cost key or a seeded rate value appears, and it checks that
every route file under `src/app/api/my` is in its walk. This holds only when the app
runs with full sign-in (`AUTH_ENABLED=true` and no `AUTH_SCOPE`). With sign-in off,
or with `AUTH_SCOPE=nurse_only` (the demo setting), the manager routes are open to
anyone who can reach the site, so every rate and dollar figure is visible, and the
downloaded workbook (the Import / Export page) carries the pay rates: real rates
must not be entered in those modes, and an exported workbook is a pay file. If
wrong: showing a nurse her own rate is a small change, but it must not be a route
that also returns others.

## 2026-11-16 — The generator does not optimize dollars; the Cost variant is only prevented from costing more

Construction, repair, the sweeps, levelling and scoring do not read rates, so
Balanced and Fairness are identical with and without rates (a test pins it). The
Cost variant keeps its overtime, agency and float goal; its choice gains one
condition: a candidate that costs more dollars than Balanced is not acceptable,
applied only when both sides' dollars are known (nothing uncosted), so it never
offers a variant that would not have been offered and does nothing when rates are
missing. It can withhold the variant, and it can also make the choice fall to the
other candidate (`chooseCandidate` keeps only acceptable candidates). The check runs
when a schedule is generated: rates typed afterwards, or another unit regenerating,
can leave an offered Cost variant dearer than Balanced, and its card then says "It
costs more than Balanced at today's rates. Generate again to re-check." If
wrong: a dollar-aware generator is a later decision (weights, a cost term in the
score) and would change what Cost means.

Superseded 2026-12-12, see "Two cards, Fairness Optimized and Cost Optimized, picked from one pool" (2026-12-12): Cost Optimized is the cheapest build in dollars, offered when at least $50 cheaper than Fairness Optimized.

## 2026-11-16 — Demo sample rates come from one rule and are illustrative

All 43 sample staff carry a rate from `sampleHourlyRate`
(`src/lib/demo/sample-hospital.ts`), in the range of published Texas wage data and
not a survey of critical access hospitals. Years of service count to 1 January of
the build year, so the committed snapshot changes once a year, not on every build
day. If wrong: replace the rule or the figures; the snapshot is rebuilt with
`npx tsx scripts/build-sample-workbook.ts`.

## 2026-11-23 — Variant cards lead with counts and dollars; scores are detail

A Schedule Variants card leads with plain counts (overtime, agency, float shifts,
weekend shifts per nurse) and, for an offered variant, one sentence of what
changes compared with Balanced (dollars, agency, overtime, float, weekend
spread). The five score bars and the Overall percentage are in a collapsed
"Score details". Why: the Cost score divides overtime and agency by four times
every assignment (378 on a six-week Med-Surg schedule), so one overtime shift
moves it about 0.07 of a point and one agency shift about 0.26; real savings
vanished in rounding and a variant with 6 fewer overtime shifts showed the same
percentage. Nothing about generation, the choice of variant or any stored score
changed; the facts are worked out on every read. If wrong: the scores can lead
again by moving the details block back; the API fields stay.

Superseded in part 2026-12-12: the cards show counts from the stored fairness figures and no longer say "Compared with Balanced"; see "Two cards, Fairness Optimized and Cost Optimized, picked from one pool" (2026-12-12) and "The cards' fairness figures are stored at generation".

## 2026-11-23 — The Cost variant is offered when it removes overtime, agency or float use (exact counts) (superseded by the two-card design, 1.23.0)

Founder-chosen 2026-11-23 between three options (exact counts; any dollar saving;
a dollar threshold). The rounded cost score divides agency × 4 + overtime + float ×
0.2 by four times the number of assignments and keeps 2 decimals, so on a
four-week, 31-person unit one overtime shift is about 0.001, under SCORE_EPSILON:
cheaper Cost candidates were generated and dropped. Measured on the sample
hospital with extra approved leave (scratch databases, commit ae705a3): candidates
saving 8 overtime hours ($180) and 12 overtime hours ($312) were not offered; after
this change both are offered, and runs where no candidate removed anything still
fall back to Balanced. Cost is now also offered when its exact units
(`costUnits`) are lower than Balanced's; the acceptable conditions (places, charge,
supervisor, no more overtime or agency, no dearer in dollars) are unchanged, and
Fairness is unchanged. Dollars alone still never earn an offer (the 2026-11-16
entry stands): a candidate that is cheaper only by a different mix of pay rates
($6 to $96 in the runs) is not offered, because a manager would review a different
schedule for almost nothing. If wrong: a dollar threshold is the next option the
founder saw.

## 2026-11-29 — One pass looks at agency shifts again before levelling

`replaceAgencyShifts` runs after the sweeps and before levelling in every path
that builds a schedule. It re-applies construction's choice (no overtime,
`narrowForCharge` or `narrowForPlace`, the variant's soft penalty) to each
agency shift, with the agency nurse as one of the candidates unless she would
pass 40 hours. Why: a 12-week leave test showed the weekend sweep carrying an
agency booking from a short leave week onto a normal Saturday where two per-diem
RNs had offered to work, about $500 a shift more, and nothing later looked at
agency shifts. Not done: (1) refusing swaps with agency nurses: a first version
did, and a review showed it blocked the overtime sweep from taking overtime off
a staff nurse and kept the booking in the week nobody was free; it measured no
better. (2) Changing levelling's share arithmetic (agency still has share 0 and
is not a giver); running the pass before levelling offers the shift to a staff
nurse under contract first. (3) A second pass after levelling: found nothing in
16 runs. Open for the founder: whether a staff nurse on overtime (about $600 for
a 12-hour shift at the sample rates) should come before agency ($1,020);
construction and this pass still prefer agency with no overtime. If wrong: drop
the pass; nothing is stored by it.

## 2026-11-29 — Overtime before agency, up to one extra shift (founder's call)

One cost order (`costTier` / `preferByCost`, `choice.ts`) decides between
overtime and agency everywhere the generator picks someone: staff with no
overtime; staff up to 48 hours in the week (one extra 12-hour shift); agency
with no overtime; a weekend-exempt nurse on a weekend; everyone else. Asked of
the founder with two options (one extra shift, or up to the 60-hour limit); he
chose one extra shift. Why: an extra shift costs about $600 at the sample rates,
an agency RN about $1,020; one extra shift a week limits fatigue and how often
the same nurse is asked. A weekend-exempt nurse on a weekend moved behind agency
and the one-extra-shift group, which is what the weekend-exempt rule already
said ("last resort after any other nurse"). The callout and open-shift lists
were left ranking all overtime before agency (they show costs and the manager
chooses). Texas generally bars hospitals from requiring nurse overtime outside
emergencies, so overtime in a generated schedule is a proposal the manager
agrees with the nurse. If wrong: change `OVERTIME_BEFORE_AGENCY_MAX_HOURS`, or
move group 1 after group 2 to restore agency first. Settled in review without
the founder: (1) for a lower place, a higher license working an extra shift
comes after an exact-role agency nurse (an RN on overtime in a CNA place costs
more than an agency CNA and uses up RN hours); (2) a variant may trade an agency
shift for an overtime shift and still count as no worse than Balanced.

Superseded in part 2026-12-12: this rule now describes the baseline build, one of five, not a card; see "No cost limit on Fairness Optimized (founder's call)" (2026-12-12).

## 2026-11-29 — Weekend fairness is weekend share, among regular staff

The fairness score and the weekend sweep use one measure: each regular,
non-exempt nurse's weekend shifts over all her shifts in the period, and how
evenly that share is spread (coefficient of variation). The founder chose
"score and generator" over "score only". Why: the old score counted raw weekend
shifts of everyone, so per-diem and agency nurses (a handful of shifts each)
made a fair 12-week schedule read 15%, it grew with schedule length, and it
could not see part-timers working as many weekends as full-timers; the sweep
chased the same raw counts and gave weekends to per-diem and agency nurses. A
share needs no FTE, leave or length adjustment. Considered and not done:
prorating the unit's weekend quota by FTE. It would change a compliance rule,
and with the sweep on shares, part-timers' weekend share already fell from
about 40% to about 31% against full-timers' 30% on the same seed. If wrong:
`weekendShareFairness` is the one place to change the score; the sweep decides
by the same measure through `shareSpread` (a stand-in, Σ w² / t, was tried and
dropped in review: it disagrees with the score when nurses hold different
numbers of shifts).

Superseded in part 2026-12-12: the cards no longer show the weekend-fairness percentage and the picks do not use it; the generator still does. See "Two cards, Fairness Optimized and Cost Optimized, picked from one pool" (2026-12-12).

## 2026-11-30 — A short-staffed sample, on which the variants differ

The default demo sample holds about 10% more RN contract hours than Med-Surg
needs, so it never needs overtime, per-diem or agency and the three variants
come out the same. A second sample, `buildSampleWorkbook(today, { shortStaffed:
true })` (GET /api/import?sample=short-staffed on an empty hospital; snapshot
public/sample-hospital-short-staffed.xlsx), is the default one minus
`SHORT_STAFFED_VACANCIES`: Kevin Turner and Emily Cooper, the two full-time
Med-Surg RNs who are not charge-qualified (their Staff and Staff Leave rows;
nothing else changes). Shapes tried, seed 1, Med-Surg, 2026-11-23 to
2027-01-03 (Balanced / Fairness / Cost):

- Turner, Cooper: no overtime or agency in any; per-diem shifts 11 / 11 / 6;
  $138,594 / $138,594 / $138,435; weekend-share score 0.24 / 0.19 / 0.21;
  preferences not met 31 / 29 / 44. Fairness offered at $0, Cost offered at
  -$159. Chosen.
- plus Brian Sanders: Balanced $139,578, 24 per-diem shifts, weekend-share
  score 0.24, 45 preferences not met; Fairness offered at $0 difference,
  weekend-share score 0.13; Cost not offered (no premium to remove).
- plus Olivia Bennett: Balanced $139,740, 24 per-diem shifts; Fairness not
  offered; Cost not offered.

Why Fairness shows no dollar difference here: per-diem nurses absorb the gap.
Regular RNs work up to three 12-hour shifts a week without passing 40 hours,
which leaves about four places a week; the per-diem RNs still offer six to nine
days a week, and per-diem comes before overtime in every variant's order of
choice, so no overtime is ever asked. Fairness then moves weekend and preferred
shifts between nurses whose hours stay the same, at the same cost. The founder
accepted this shape on 2026-11-30 ("Fairness may cost more, it need not"). The
test (`src/__tests__/integration/short-staffed-sample.test.ts`) asserts: no
relievable overtime in Balanced; no shift short of a role and no hard-rule
violation; Fairness offered, kinder on weekend share, preferences or overtime,
at a dollar difference of 0 or more; Cost offered at least $50 cheaper; the
three stored schedules pairwise different. If wrong: a shape that forces
overtime needs fewer per-diem RN days too (Natalie Price, or Naomi Whitaker's
Med-Surg cross-training), which was not tried.

## 2026-11-30: Variants judged on their own goals (founder's decisions)

Design: `docs/superpowers/specs/2026-11-29-variant-policies-design.md`
(v1.22.0). The three variants cost the same to the dollar and Cost was almost
always a copy of Balanced, which the founder said "defeats the whole purpose of
having 3 variants". He decided, on 2026-11-29 and 30:

1. Direction: small, real trade-offs; staffing levels are not a variant's to
   change.
2. Cost stays as a third variant and shows as a one-line check when it finds
   nothing cheaper.
3. The demo gets a second, short-staffed sample; the default sample is not
   changed.
4. The names stay: Balanced, Fairness Optimized, Cost Optimized.
5. Cost never takes a nurse's contract hours; for every place beyond contracts
   it picks the cheapest dollars (2026-11-30).
6. Fairness is more than weekends: the Fairness variant is judged on overtime
   asked of staff, weekend share and preferences met (2026-11-30).
7. "Accept two vacancies" (2026-11-30): the short-staffed sample is the default
   minus Kevin Turner and Emily Cooper (see the entry above). Fairness may cost
   more; it need not.

Considered and declined: variants that change staffing levels (Cost at the
unit minimum, Fairness with a buffer). It changes patient coverage, not the
schedule. If wrong: the judging is in `variants.ts` (`isCheaper`, `isKinder`,
`COST_MIN_SAVING_DOLLARS`), the orders in `choice.ts` (`costPolicy`).

Superseded 2026-12-12, see "Two cards, Fairness Optimized and Cost Optimized, picked from one pool" (2026-12-12) and "The fairness order: staff overtime, then preferences, then weekends".

## 2026-11-30: The spread rule is not applied to the charge place (R2.1)

`spreadExtraShifts` (among staff who would all pass 40 hours, the one with the
fewest weeks over 40 so far, then the one closest to her contract) is applied
when a regular place is filled (`narrowForPlace`), not the charge place
(`narrowForCharge`). Why: applied to the charge place, at any position, it left
one place and one charge shift unfilled on the fair-hours test roster (313 of
314 places, 49 of 50 charge places); coverage wins. So extra charge shifts are
not spread between charge nurses. If wrong: spread the charge place only with
a test that the short-roster gate keeps every place.

## 2026-11-30: Dollars decide only when every candidate has a rate (R3.1, R3.2)

Under the Cost policy, dollars rank a choice only when every candidate in it
has an hourly rate on file (`dollarRatesFor`); otherwise that choice uses the
Balanced order. This replaces the design's "a candidate with no rate is ranked
after those with one". Why: ranking an unknown rate as the dearest let Cost
keep a $1,020 agency shift over a staff nurse with no overtime and no rate on
file; unknown rates are never guessed. Also (R3.2): a nurse within contract
qualifies for a place whatever her cost; dollars only rank nurses beyond
contract, in construction and in the overtime sweep alike. If wrong: a roster
with a few missing rates gets Balanced's order for those choices; the fix is to
enter the rates, not to guess them.

## 2026-11-30: Levelling and overtime relief run in turn as the last step (R4.2)

The last step is `levelAndRelieve` (`level-and-relieve.ts`): level, relieve;
if relief moved anything, level again and relieve again; stop when a relief
pass changes nothing (cap 20 rounds). Relief also still runs once before the
agency pass. Why: the agency pass and levelling can leave overtime a move
would relieve, but one relief pass after levelling could leave the relieved
nurse short of her fair share, because a relief taker may be a per-diem nurse,
a nurse of another unit or one past her target. It replaced R4.1 (one relief
pass after levelling) in review. If wrong: the loop ends because every relief
move lowers the total hours over 40 and levelling never adds overtime; the cap
warns if that ever fails.

## 2026-11-30: Schema changes reach a database by push, not migration files (R6.1)

The two new `scenario` columns (`offered`, `not_offered_reason`) reach a
database through `drizzle-kit push` (`npm run db:push`; it also runs at
`prestart` and in the test harness). No migration file is kept: the `drizzle/`
folder is stale since v1.7 and nothing runs it, and the file `db:generate` made
re-created existing tables, so it was removed. If wrong: bringing `drizzle/`
back into use needs a fresh baseline of the whole schema first.

## 2026-11-30: Final review of variant policies

The final whole-branch review of the variant policies (1.22.0) found six
things on or behind the cards that were not true; each was fixed as follows.

- **An agency booking gets the same one-step and two-step search as overtime,
  under every variant (I1).** Why: Fairness booked agency on a Sunday a
  part-timer could take once a per-diem nurse took one of her weekdays, and
  nothing searched that move for an agency booking because it is not overtime.
- **Under Cost the order among nurses with no overtime is Balanced's, right
  role first (I2).** Why: "within contract" was taken across every license
  rank, so an RN within contract took a CNA place ahead of a CNA with no
  overtime, spending RN hours on aide work at a higher cost.
- **The four reason sentences state only what was tested, with the $50 from
  `COST_MIN_SAVING_DOLLARS` (I3).** This replaces the sentences approved in
  the spec. Why: "every shift is already covered", "no cheaper schedule" and
  "no overtime can be spared" were each false on rosters the rules allow.
- **The coverage sentence names shifts without a charge nurse and ICU/ER
  shifts without an RN supervisor; the sentence and its matcher live in one
  file, `variants.ts` (I4).** Why: cards said "Full coverage achieved." on a
  schedule with ten shifts and no charge nurse, while the Coverage bar and the
  schedule page said otherwise.
- **Fairness and Cost store no lead sentence (I5).** Why: "Minimises overtime
  and float/agency use." sat above a comparison that can say "1 more overtime
  shift", and the card already prints each variant's focus line.
- **The weekday of a date is read in UTC for the preference measure (I6).**
  Why: on a server west of UTC a Saturday read as Friday, and preferences now
  decide whether Fairness is offered. The weekend, overtime-week and on-call
  evaluators still read local time and are to follow (`docs/KNOWN-TRAPS.md`).
- **The verdict compares unrounded scores (m-c).** Why: rounded first, a
  difference of 0.0002 across a rounding boundary read as 0.01 and passed the
  0.005 margin.
- **`drizzle/meta/_journal.json` keeps the final newline prettier added.**
  Why: the folder is stale and nothing reads it, and restoring the file byte
  for byte fails the commit gate's prettier check.

## 2026-11-30: A Fairness card is offered only when it misses no more preferences than Balanced, and its sentence leads with the gain

The founder saw a Fairness card that was offered while its sentence listed only
what got worse: "Compared with Balanced: $15 more; weekend spread 7–12 instead
of 7–11; 7 fewer preferences met." He decided: "Yes, fix it."

Two causes. The "worse on none" test took a preference score within 0.005 as
equal, which was 7 preferences on a 12-week schedule. And the sentence did not
say the gain that earned the offer, the weekend share (the "Weekend fairness"
bar). Now:

1. Preferences are judged by the count the card prints
   (`CandidateMeasure.preferenceMisses`), with no tolerance: one fewer is
   kinder, one more is worse (`isKinder`). The preference score is still stored
   and shown but takes no part in the test.
2. Of two Fairness candidates that pass: fewer staff overtime shifts, then
   fewer preferences not met, then the lower weekend-share score, then the own
   run.
3. The Fairness card's sentence leads with the weekend fairness percentage the
   bar shows, then preferences, overtime, agency and float, and gives the cost
   last: "Compared with Balanced: weekend fairness 90% instead of 86%; 2 more
   preferences met; $15 more." The Cost card keeps cost first and says the
   same percentage where the spread was. With equal percentages the spread
   clauses are printed as before.

If wrong: the test is `isKinder` and the order is `comparisonSentence(c, goal)`
(`variants.ts`, `variant-wording.ts`).

Superseded 2026-12-12, see "Two cards, Fairness Optimized and Cost Optimized, picked from one pool" (2026-12-12).

## 2026-11-30: The weekend sweep of the derived Fairness candidate adds no missed preference

The founder decided: "Yes, build it." Since the offer rule above, a Fairness
card is offered only when it misses no more preferences than Balanced. The
weekend sweep that builds the candidate derived from Balanced still took
exchanges that evened weekends at the price of a missed preference, so the
whole schedule was then withheld: on Med-Surg that candidate passed in only 2
of 15 measured runs. A throwaway spike in which the sweep refused such
exchanges passed in 25 of 25 runs, never with more missed preferences than
Balanced, with weekend fairness 2 to 6 points better on Med-Surg.

The sweep now skips any exchange that adds a missed preference, in both phases
(`wouldAddPreferenceMiss`, counted by `preferenceChecks`). An exchange that
keeps the count equal or lowers it is judged as before. The runner passes
`{ ...FAIR, protectPreferences: true }` to that one sweep; no profile carries
the flag.

The Fairness own run is left alone. With the guard its weekend score went from
0.15 to 0.27 on the default sample at seed 1, worse than Balanced's 0.17,
because that run's weekends are only repaired by exchanges that cost
preferences. It never wins on these samples, but the integration test that
holds it within 0.05 of Balanced would have failed.

Not decided: (1) whether weekend day-off wishes should give way to weekend
fairness (measured: about twice the gain on a short-staffed roster, at about
two more weekend shifts on a wished day off); (2) whether Balanced should take
the same free exchanges (exchanges that add no missed preference); (3) whether
the guard should be per nurse (neither nurse of an exchange may gain a missed
preference) rather than on the pair's total.

If wrong: the guard is `weights.protectPreferences` in
`weekendRedistributionSweep` (`local-search.ts`) and the weights are built in
`runner.ts` just above the derived Fairness path.

## 2026-12-02 — The sample hospital lists agency charge nurses

Founder's instruction after testing: "Shifts without a charge nurse: add agency
charge nurses in the excel for cases like these." The sample workbook now has
three agency RNs at Level 4 marked charge-qualified (two for Med-Surg, one for
the ICU).

Why data and not a rule: whether an agency nurse may be in charge is each
hospital's call, and the staff list already carries it ("Charge Nurse
Qualified"). The generator always allowed a charge-qualified agency RN in the
charge place, last in the order of choice; the sample had none, so a week with
most charge nurses on leave ended with shifts that had no charge nurse and a
schedule that could not be published.

Measured (12 weeks, four of six Med-Surg charge nurses on leave for two weeks):
9 shifts without a charge nurse before, 0 after; a fully staffed period books
no agency and is unchanged.

Not decided: (1) whether a nurse's own days-in-a-row limit (3 in the sample)
should give way, up to the hospital's 5, when the alternative is a shift with
no charge nurse (an agency charge nurse now covers the cases measured, so this
matters only for a hospital that lists none); (2) whether a schedule with a
gap that cannot be fixed may be published with a recorded reason.

If wrong: remove the three rows at the end of `ROSTER` and `ICU_ROSTER` in
`src/lib/demo/sample-hospital.ts` and rebuild the snapshots
(`npx tsx scripts/build-sample-workbook.ts`).

## 2026-12-02 — A schedule can be published with open gaps and a recorded reason

What: Publish is no longer locked when the only hard violations are open
staffing gaps. The button reads "Publish with N open gaps", the manager gives a
reason, and the schedule is posted as it is. The reason is in the audit trail
with a count of the gaps per rule. The server enforces this too (before, only
the page disabled the button, and the server published anything).

Why: the founder, in his words, "a manager has to post something". A gap that
cannot be fixed (four of six charge nurses on approved leave in the same week
leave four shifts without a charge nurse whatever anyone does) used to make the
whole schedule unpublishable, so the nurses saw nothing. This settles item (2)
of "Not decided" in the entry above.

Which rules count as gaps: `min-staff`, `charge-nurse`, `level2-supervision`
and `patient-ratio`. Each is a shift missing people the roster may not have.
No other hard rule ever does: rest, 60 hours, overlapping shifts, leave,
competency, days in a row, per-diem availability, unit qualification and
on-call limits protect a person, and each can always be fixed by removing that
assignment, so a reason is never a reason to break one. An unknown rule id
counts as blocking, so a new hard rule protects people until someone decides it
is a gap.

Also changed with it: a schedule with no assignments no longer says "56
compliance issues — fix first" (Publish stays disabled with "Nothing to publish
yet — generate the schedule first").

If wrong: `src/lib/schedules/publish-gate.ts` (`GAP_RULE_IDS`, `publishGate`).
Emptying `GAP_RULE_IDS` makes every hard violation blocking again, on the page
and on the server.

## 2026-12-02 — A nurse's own days-in-a-row limit gives way for a charge nurse or supervisor

Founder's decision ("makes sense, breaking a staff preference, not hard
rule"): when a shift would otherwise have no charge nurse, or no RN Level 4+
in the ICU/ER, the generator may take a qualified nurse past her own
days-in-a-row limit (3 in the sample), up to the hospital's limit (5 days, or the lower number stored on the Rules page) and never past it, and the schedule flags it.

Why: the stress run of 2026-12-02 found short-staffed ICU schedules with one or
two shifts that had no charge nurse and no supervisor, Christmas night among
them, while a charge nurse was free and within every hospital limit; only her
own 3-day limit stood in the way. A shift without a charge nurse breaks a hard
rule and blocks publishing; a fourth day in a row is something a manager asks
of a charge nurse.

How narrow it is: only repair's last resort (`tryPastOwnLimit`), only for the
charge place and the ICU/ER supervisor, only after every nurse who can take
the place within all limits has been tried (an agency charge nurse comes
first), the shortest run first. An ordinary RN, LVN or CNA place never uses it.
Every other hard rule holds. On a full shift she takes the place of one of the people on it (an RN leaves when an RN joins), so staffing levels and the mix of roles do not change. My call, not the founder's: among nurses past their own limit the shortest resulting run is taken, not the fewest days past her own limit. Each day past her limit shows
as a Staff Preference Match flag.

Measured (short-staffed rosters with long leave and no agency charge nurse,
12 weeks, two runs each): ICU shifts without a charge nurse or supervisor went
from 1 or 2 per schedule to 0, with one nurse flagged for a run of 4 or 5 days;
no hard rule broken by an independent check. On the sample as shipped (with
agency charge nurses) the exception is not needed and no run is flagged.

Not changed: the lists of who can take a shift by hand still show her own
limit as a reason she is unavailable, and the cards' "Preferences not met"
count does not include days in a row.

If wrong: remove the last-resort loop at the end of `repairHardViolations`
(`src/lib/engine/scheduler/repair.ts`); the flag in
`src/lib/engine/rules/preference-match.ts` can stay.

## 2026-12-06 — Balanced takes the weekend exchanges that cost nothing

Founder's decision ("Yes, build it"), after asking three times in his own
words: "what is holding the balanced variant from showing a fair schedule also
at the same cost?" and "cost optimized should save cost at the cost of
fairness". The Fairness card kept offering "weekend fairness 78% instead of
66%; same cost", and a Cost schedule could come out more even than Balanced.

What: in the generation job the finished Balanced schedule goes through
`takeFreeFairnessExchanges` (`scheduler/runner.ts`): the guarded Fairness sweep,
restricted to shifts of the same length and kind, kept all or nothing only when
it is free. Free means: everybody's paid hours and overtime premium unchanged
by the app's own cost rule; coverage, charge nurses, supervisors and preceptors
kept; overtime relief still finds nothing to do; kinder by the Fairness test
with no more overtime or agency shifts. Preferences are counted in total, as on
the card.

Consequences, measured on 28 schedules (both samples and five stress rosters,
two runs each; no hard rule broken):

- The Fairness card was offered on none of them. What it used to offer is now
  in Balanced. It can still be offered when its own run is kinder, or when
  agency replaces staff overtime at a price, but neither happened in these
  runs.
- On the short-staffed sample Balanced reads weekend fairness 81% (76% before,
  with Fairness offered at 81%), and the Cost card reads "$282 less; weekend
  fairness 79% instead of 81%".
- A Cost card can still show a higher weekend-fairness percentage than
  Balanced on a short-staffed Med-Surg roster (8 of 28 schedules, six of them Med-Surg: for example 85% against
  82%). The percentage measures evenness among regular staff; in the six
  Med-Surg runs Cost gave per-diem weekend shifts to regular staff, who worked
  10 to 18 more weekend shifts. See KNOWN-TRAPS.

An independent review before the commit found, and the commit fixes with tests:
an accepted exchange could bring back overtime that relief removes; one
exchange of shifts of different lengths made the whole batch be refused; the
"costs nothing" check summed hours instead of using the cost rule (on-call, and
hours in another unit, slipped through); a Level 1 nurse could lose her
preceptor.

Not decided (for the founder):

1. What the Fairness variant should be now that Balanced holds the free
   exchanges. Candidates already measured: weekend day-off wishes give way to
   weekend evenness (2026-11-30 spike); or retire the card.
2. Whether the Cost card should say how many more weekend shifts regular staff
   work, and whether the weekend sweep should be taken out of the Cost
   candidate derived from Balanced (the reviewer's suggestion; it is the only
   step there whose test is fairness).
3. Still open from 2026-11-30: preferences per nurse or in total. Today one
   nurse can lose a wish that another gains, in Balanced too.

If wrong: remove the call to `takeFreeFairnessExchanges` in `runGenerationJob`
(two lines); the tests that pinned the old offers are in git history
(`short-staffed-sample.test.ts`, `fair-hours.test.ts` before this commit).

Superseded in part 2026-12-12: what it says about when a Fairness card is offered no longer applies (see "Two cards, Fairness Optimized and Cost Optimized, picked from one pool" (2026-12-12)); the exchanges still run on the baseline build only (see "Only the baseline build takes the weekend exchanges that cost nothing").

## 2026-12-12 — The callout list sorts agency last, with the same function as the open-shift list

Founder's word, after the website fact audit found that the product video says
"Nurses without overtime first, agency last" and the callout list did not do
the second half. The June 2026 decision above ("agency ranked last, always")
was applied to the open-shift list only. The callout list kept its own
comparator: overtime first, then score. Agency had the lowest source bonus and
the caution "Agency — last resort", and could still be listed first, because an
agency nurse usually has no hours in the week and so is never "overtime".

Decision: one comparator, `byCostOrder` in `src/lib/coverage/scoring.ts`, used
by both lists: agency last, then no overtime before overtime, then the score.
The alternative was to change the video's wording and leave the two lists
different; refused because the product would then contradict its own caution
and the generator's order (staff overtime before agency, up to 48 hours a
week in Balanced).

What it costs: the callout list shows three eligible candidates, so when three
staff nurses can cover, all on overtime, an agency nurse who is available is
not shown. That is what "last resort" means, and the hard limits (60 hours,
rest, days in a row) already move an unsafe staff nurse to the not-eligible
group. Not built: the generator's 48-hour point, past which Balanced books
agency before more staff overtime. The callout list has no such point; a
manager who wants agency before a fourth staff shift does not see her offered.

If wrong: the comparator is one function; putting agency back among the
no-overtime group is a one-line change, and the tests that pin today's order
are `coverage/scoring.test.ts` ("byCostOrder") and
`callouts/escalation-candidates.test.ts` ("agency is always last").

Superseded in part 2026-12-27 (1.41.10): the founder wants an agency nurse who can
take the shift always shown as an option. The order stands; the window now shows the
best one under the three staff nurses (`shownCandidates`), as on Open Shifts.

## 2026-12-12 — In the callout list, a nurse already working that day is listed below those who can be assigned

Found while checking the agency-last change above in the app: Teresa Holloway
was listed second, marked "Busy" with Assign switched off, above an agency
nurse the manager could assign. A candidate with a shift on the callout's own
date is not available (`isAvailable` false) but stays eligible by this list's
show-don't-hide design; her score only loses 50 points, and the sort put
overtime (and now agency) ahead of the score. So she could take one of the
three places from somebody who can be assigned. Measured on a copy of the
stress roster: 169 of 456 lists showed a Busy nurse; with agency last, 70
lists left an assignable agency nurse off because of one.

Founder's word ("Yes, list her below"). Decision: inside the eligible group,
candidates who can be assigned come first, then the Busy ones, each part in
`byCostOrder`. Alternatives not taken: move a Busy nurse to the not-eligible
group with a reason (changes who counts as eligible on the page, a wider
change than the order), or hide her (against the list's design). The
page already called the first eligible and available candidate "Best match",
so the badge now always sits on the first row when anyone can be assigned.

Not changed: the open-shift list (it leaves out a nurse with an overlapping
shift), the not-eligible group, scores and reasons.

If wrong: `assignableFirst` in `getEscalationOptions` is the one comparator;
sorting the eligible group with `inCostOrder` again restores the old order.
Tests: `callouts/escalation-candidates.test.ts` ("already working that day").

## 2026-12-12 — Two cards, Fairness Optimized and Cost Optimized, picked from one pool

Founder's word: three cards were confusing; "Fairness Optimized should have
more equally distributed shifts, and Cost Optimized should only focus on
optimizing the cost. It should not be that Cost Optimized is also getting more
score on the fairness scale." Measured on 28 schedules at 4728e61: Fairness was
offered on none, Cost on 22, and on 10 of those the Cost card showed a higher
weekend-fairness percentage than Balanced. Causes: the percentage rewards more
weekend work by regular staff; the Cost card was a separately built schedule
whose fairness figures differed by chance; fairness was three measures with no
order, so no schedule was ever "kinder".

Decision: a run makes the same five builds as before (baseline, Fairness own
run and derived, Cost own run and derived). The builds that cover as well as
the baseline form one pool. Fairness Optimized is the pool's first on one
fairness order (`compareFairness`); Cost Optimized is the pool's cheapest,
offered when at least $50 cheaper. Both picks come from the same pool and the
same order, so "Cost is never fairer" follows from the choice and is a gate
test (`two-cards-bounds.test.ts`), not a hope. The name Balanced is gone from
the product; the weight profile keeps it in code. The draft after generating is
Fairness Optimized: the design's recommendation, built while the founder's
answer is open (design section 8, question 2). Design:
`docs/superpowers/specs/2026-12-12-two-cards-design.md`.

Considered and declined: keep three cards with new wording (the founder asked
for two); make the builds themselves fairer (separate engine work, non-goal).

If wrong: the picks are `eligiblePool`, `pickFairest` and `pickCheapest` in
`scenarios/variants.ts`, called once in `runGenerationJob`.

## 2026-12-12 — The fairness order: staff overtime, then preferences, then weekends (founder's call)

The six steps, first difference decides, lower is fairer: staff overtime
shifts; the most on one nurse; the most unmet preferences on one nurse; unmet
preferences in total; the most weekend shifts on one regular, non-exempt
nurse; their weekend shifts in total. Within preferences and within weekends
the worst-off nurse comes before the total; for overtime the total comes
first. Figures are counts a manager can check on
the schedule, not shares; they do not adjust for part-time hours (a call made
without the founder, design section 6).

The founder was shown that putting weekends second would protect one more
nurse: on the short-staffed sample, in 2 of 3 runs, the first card has Angela
Torres on 9 weekend shifts of 18 while a schedule at the same cost puts nobody
above 6, with 3 to 4 more unmet preferences in total. He kept his order
("Keep my order").

If wrong: the order lives in `compareFairness` (`scenarios/fairness-order.ts`)
only; moving a step is a change to `FAIRNESS_STEPS`, which it walks. The stored figures stay valid (they
are the six counts, not their order).

## 2026-12-12 — No cost limit on Fairness Optimized (founder's call)

With staff overtime first in the order, the fairest build on a roster that
carries staff overtime is the one that books agency before staff overtime: on
the stress rosters measured, $6,300 to $6,850 more (measured on the finished
build: $6,316 to $6,536) over twelve weeks (about 2.3%). The alternative was a limit (Fairness may not cost more than the
baseline build), which would put back the 17-overtime schedule and hide the
no-overtime one. Founder: no limit. His earlier rule that the first card uses
overtime before agency up to 48 hours (2026-11-29) now describes the baseline
build, one of five, not a card.

If wrong: a limit is a filter on the pool before `pickFairest`; the Cost pick
and its $50 test are unaffected.

## 2026-12-12 — The cards' fairness figures are stored at generation

Each option row stores its six figures as measured when the picks were made
(`scenario.fairness_figures`, JSON, nullable). The cards and the "Less fair
because" line read them. Why: the figures depend on today's staff records
(preferences, employment type, weekend exemption); recomputed on read, a card
could contradict the choice that was made (Cost shown as fairer) after a
nurse's record changed. A call made without the founder (design section 6).
What still recomputes: `variantFacts` (agency, float, the fewest weekend
shifts on the weekend line), so it can differ from the stored figures after an
edit; the weekend line caps the fewest at the stored most.

If wrong: drop the column and read `fairnessFigures` on the snapshot; the
stress harness already recounts and compares.

## 2026-12-12 — Options generated before 1.23.0 are not shown

A schedule with a row named "Balanced", no Fairness row, or a Fairness row
without stored figures shows "These options were generated by an earlier
version. Generate again to compare Fairness Optimized and Cost Optimized."
instead of cards. Its assignments are untouched. Why: the old rows have no
figures, and the old Balanced row is not either of the new options; showing
them beside new wording would mislead. A call made without the founder
(design section 6). The live demo is regenerated at release.

If wrong: `isLegacySchedule` and `withReference` (`scenarios/variants.ts`).

## 2026-12-12 — Without dollars, Cost Optimized must be strictly less fair

When some pool member has uncosted hours no total is compared, and Cost is
chosen by the earlier rule without dollars (no more agency, no more overtime
and agency together, a cost score lower by 0.005). Found in review of the
build (07aff37): a member equal to the Fairness pick on all six steps with a
lower cost score could be offered, and would then look as fair as the
Fairness card at a lower cost, which is what the founder said must not
happen. Decision: only members strictly behind the Fairness pick on the order
are candidates. With dollars the same holds without a filter, because the
Fairness pick wins a tie on all six steps by its dollars.

If wrong: the filter is one condition in `pickCheapest`.

## 2026-12-12 — Only the baseline build takes the weekend exchanges that cost nothing

The 2026-12-06 decision gave Balanced the free weekend exchanges
(`takeFreeFairnessExchanges`). The function still runs on the baseline build
only; the other four builds are measured as built. So when Fairness Optimized
is the Fairness own run or a Cost build (48 of 60 schedules in the stress
measurement of 2026-12-12), exchanges that would even weekends at no cost may
remain in it. Deliberately not changed here: this work changes which build
goes on which card, not the builds (design section 3), and running the
exchanges on every build changes the measurements the design was approved on.
Recorded as a known limit in `docs/KNOWN-TRAPS.md`.

If wrong: call `takeFreeFairnessExchanges` on each build in `runGenerationJob`
before `measureCandidate`, then re-measure on the stress harness (the pick can
change).

## 2026-12-13 — The regeneration write is one transaction

The generation job deleted the schedule's old assignments, its two option rows
and its holiday-ledger rows at about 8% progress, before the five builds; the
new ones were written near the end. A throw or a restart in between left an
empty schedule, and a regeneration that failed destroyed the manager's draft
and options (final review). Now the delete, the new assignments and holiday
ledger, the schedule's status, the two option rows and the two audit entries
are one transaction after the picks; a failure anywhere in the run leaves the
previous draft as it was. The builds were checked first: none reads this
schedule's own assignments, its option rows or the holiday ledger, so leaving
them in place does not change a build (the pinned build counts and the stress
harness's picks and dollars are identical). Foreign-key enforcement stays off
for the whole transaction, as it was for the delete (old callout and swap rows
point at the old assignments; a pragma cannot change inside a transaction), so
the transaction checks the new assignments' foreign keys itself before it
commits.

If wrong: a build that must see the old rows would need the delete back before
the builds; then the remaining writes can still be one transaction.

## 2026-12-13 — No "Overall" percentage on the cards

"Score details" ended with "Overall: N%", a composite of the five stored
scores that still weighs the weekend-share score retired from the cards in
1.23.0. Cost Optimized could therefore show the higher Overall, which reads as
"Cost is also fairer", the reading the founder ruled out ("Cost must never
score higher on fairness"). The line is removed from the cards; the four bars
(Coverage, Cost, Preferences met, Skill Mix) stay. The runner still stores
`overallScore`.

If wrong: putting a composite back needs one without the weekend-share score,
and must never rank Cost above Fairness Optimized.

## 2026-12-13 — On the Fairness builds a weekend shift stays with agency rather than give one nurse too many weekends in a row (founder)

Founder's decision: "a nurse on every weekend is less fair than an agency
nurse." On a stressed 12-week Med-Surg roster the fairness build booked 25
agency shifts; the agency part of overtime relief, which tested only the hard
rules and the 40-hour week, handed 24 of them back to staff, and one charge
nurse (Denise Walker) ended on 20 of 24 weekend days. It was not a shortage of
agency nurses: with 4 and 8 more on the roster the result was the same.

Now, under the fairness cost policy only, a regular staff nurse (full-time,
part-time, float; a per-diem nurse offers her own days) is not given an agency
nurse's Saturday or Sunday shift when she does not already work that weekend
and it would put her past the unit's `maxConsecutiveWeekends` (default 2, read
as at least 1; no new setting). One function holds the condition
(`handBackBreaksWeekendLimit`, `weekend-limit.ts`); both steps that hand an
agency shift to staff call it: the agency search of `relieveOvertime` (Y and Z
of a two-step move, Y not when she trades one day of that weekend for the
other) and `replaceAgencyShifts`. Overtime moves, and agency bookings that are
themselves overtime (in the agency pass judged by the agency nurse's hours,
not the flag), are not limited (overtime comes before weekends in the
founder's order), so the limit never gives a staff nurse overtime. The
baseline and cost builds do not change. Measured on the built code (stress
roster A, 12 weeks, Med-Surg, the Fairness card being the fairness own run):
most weekend shifts on one nurse 20 to 13 (seed 1) and 21 to 11 (seed 2), 8
and 10 more agency shifts, $4,362 and $5,256 more over 12 weeks; the demo
sample's builds unchanged.

Rejected: (1) a guard on the pick only (a build with too many weekend shifts
on one nurse cannot be shown): it hides the schedule and falls back to the
plain one, with no agency on weekends and more unmet preferences for the
worst-off nurse, which is not what the founder described; (2) the limit plus
"the nurse with the fewest weekends first": measured in the design on
throwaway copies, the ordering alone changed nothing, and with the limit it
moved one seed from 13 to 10 at 3 more agency
shifts and the other not at all, not worth a second mechanism; (3) letting the
soft scores decide the hand-back: the outcome would depend on every soft
weight against the agency weight, and "agency is last" would stop being a rule
a manager can be told.

If wrong: remove the two calls (the condition stays in one file); whether the
pick also needs a guard is still open after the stress rerun.

## 2026-12-13 — Nurses no longer read whole schedules; past time off has a one-day allowance (1.23.2)

- **Nurses do not reach `/api/schedules`.** The Phase 1 allowance (any nurse may
  GET the schedule list and a single schedule, with "published-only" left as a
  Phase 2 TODO) is withdrawn: a whole schedule shows coworkers' names and
  overtime flags. The nurse portal reads only her own published shifts from
  `/api/staff/[id]/schedule`, which checks the id. No nurse page used the
  schedule routes.
- **A nurse may not ask for time off that has already passed, with one day of
  slack.** The server compares the start date with the day before its own date.
  The server may run on UTC while the hospital is in Texas, so its "today" can
  be a day ahead of the nurse's; a nurse calling in at 8 pm for tonight must not
  be refused. Managers may still record past leave (sick calls entered after
  the fact).

## 2026-12-13 — A last step breaks runs of weekends; the fairness order compares runs (1.24.0)

The founder's Med-Surg schedule for January 2027 had Laura Peterson on four
weekends in a row, against a unit maximum of 2; seven regular staff were over
it. The weekend limit of 1.23.1 only refuses an agency hand-back, the weekend
sweep sees runs only through a soft penalty, and levelling, which runs after
the sweep, moves weekend shifts without looking at runs. Founder, 2026-12-13:
"When we are talking about fairness, only think about fairness. Cost can be
secondary."

Decided:

- **A step of its own, last in every build** (`breakWeekendRuns`,
  `weekend-runs.ts`), so what it leaves is what the manager gets. It exchanges
  or rotates shifts of the same length (so nobody's paid hours change) between
  a nurse over the maximum and any partner the hard rules allow, agency and
  per-diem included; the shift she takes may be a weekday or a day of a
  weekend she already works (fix wave, same day: weekday-only missed a legal
  move on the founder's schedule), and takes a move only when (longest run over, staff over,
  weekends over) strictly improves, which is also why it always ends. Guards
  on every policy: hard rules, charge place, supervision and preceptor, role
  mix, no hours over 40 added, no week above a nurse's contract, no nurse
  with more unmet preferences, no weekend for an exempt nurse, no partner
  pushed over (or, if already over, given a longer run or more weekends
  over), and a weekend-shift ceiling (the
  most any regular nurse of the role held before). No dollar test on the
  fairness policy; on the cost policy dollars may not rise.
- **On the baseline it runs after the free exchanges only,** in rounds with
  them (another round while the step moved something, at most 5) so the
  baseline still holds the free exchanges its own run breaking opens up; on
  14 of 26 builds measured, the exchanges took something after the first
  round. The free exchanges themselves may no longer make runs worse
  (refusal `weekend_runs`). Running it inside `generateSchedule` as well changed
  the exchanges' input; on the default sample a nurse went from 1 unmet
  preference to 3.
- **The weekends criterion of the fairness order starts with runs**: the
  longest run over the maximum, then how many staff are over it, then the two
  weekend-shift measures. It stays after staff overtime and preferences. The
  cards say "Weekends in a row: none over 2" or "1 nurse over 2 (longest 3:
  name)".
- **Not built: booking a new agency shift so a nurse can drop a weekend.** It
  would take a shift away from a regular nurse with nothing in return, leaving
  her below her contract hours (a pay and retention question for the
  manager, not a fairness swap). Runs that no move of the kinds the step tries
  (two-nurse exchanges, three-nurse rotations, both-day exchanges) can break
  therefore remain; the card shows how many.
- **Search bound 150,000** compound moves per call, a safety stop: the
  smallest round figure at which the 12-week vacancy roster finds every move
  the unbounded search finds (fairness first: no fix left on the table for
  half a second). Revisit if the founder wants agency booked for
  fairness.

Rejected: (1) a run check inside levelling (`canMoveShift`) and the weekend
sweep's phases: more places to keep coherent, and levelling's moves are about
hours; (2) a guard on the pick only: it hides a schedule instead of fixing
it.

If wrong: remove the calls (the step is one file); the figures without run
steps read as before.

## 2026-12-13 — One closing phase repairs missed preferences, runs and quick turnarounds (1.25.0)

The founder, looking at the schedules of 1.24.0: "I can still see there are a
lot of cases where preference is not matching." His standing instructions of
the same day: "When we are talking about fairness, only think about fairness.
Cost can be secondary," and "it is not only about weekends ... please do a
thorough check." The audit of 2026-12-13 (`.superpowers/trace/fairness-audit/`)
found that harmless two-nurse swaps would take the founder's Med-Surg schedule
from 13 missed days off to 3, the vacancy roster's Med-Surg from 73 to 10, and
quick night-to-day turnarounds from 10 to 0 on the founder's Med-Surg (10:
the stored draft of the snapshot, the app's `quickTurnaroundCount` gives the
same; 0: the audit's simulated swaps); the
turnarounds piled on nurses whose shift preference is "any". The misses came
from several steps (on the founder's Med-Surg: weekend sweep 6, local search
5, levelling 1, greedy 1).

Decided:

- **A repair phase at the end, not a change in each step.** The run step of
  1.24.0 becomes one closing phase (`closingPhase`, `closing-phase.ts`) with
  three goals in this order: (1) preferences (most unmet on one nurse, then the
  total), (2) weekend runs (the 1.24.0 objective), (3) quick turnarounds (a day
  or evening shift starting less than 48 hours after the end of the same
  nurse's night; other units and the days just outside the period count;
  regular and per-diem staff, not agency). Every step before it leaves misses
  behind, and a repair at the end sees the schedule the manager gets; changing
  greedy, local search, the sweep and levelling one by one would mean four
  places to keep coherent, each blind to what the later steps do.
- **One set of moves and one set of guards for all three goals.** Exchanges
  first, rotations only when no exchange helps, both-day exchanges for runs;
  every shift moved has the same length, so nobody's paid hours change. The
  guards of 1.24.0 apply to every goal, plus one: no nurse ends worse on any
  of the three measures (unmet preferences, a run over the maximum,
  quick turnarounds). So a later goal's move can never undo an earlier one,
  and every move strictly lowers the three objectives in order, which is why
  the phase ends.
- **The goals are compared in the founder's order, but the pursuit tries two
  orders when runs remain.** Pursued preferences first, a preference swap can
  use up the one shift a run needed (on the founder's Med-Surg, fairness own
  run: two nurses over instead of one, same unmet preferences). When the first
  pursuit leaves a nurse over the maximum, the phase is pursued again from the
  same input with runs first and keeps the fairer result: the founder's
  fairness order judges (staff overtime, unmet preferences, runs, weekend
  shifts), the phase's own objectives (with quick turnarounds) only break a
  tie (same-day follow-up; first committed with the phase's objectives alone,
  which ignore overtime and weekend shifts).
- **Quick turnarounds are only removed, not scored.** They are not a rule, not
  a card line and not in the fairness order: the founder has not been asked
  how they rank against the other fairness measures.
- **Agency is not booked to honour a preference: the founder's decision,
  provisional.** Asked on 2026-12-13 "Should Fairness book agency to honour a
  preference, even though staff nurses would lose paid hours?", the founder
  answered: "No, free swaps only". The reason: a new agency shift for a
  preference takes paid hours from a staff nurse at or under her contract.
  This is the current choice under test, not a settled rule; in his words,
  "we are just testing stuff. we can change it later if it doesnt work".
  Revisit once the free swaps have been measured on real schedules.

Rejected: (1) a preference check inside greedy, local search, the weekend sweep
and levelling: four places, each undone by the next; (2) one combined score
for the three goals: weights between a missed day off and a quick turnaround
are a founder question, and a lexicographic order needs none; (3) pursuing
only the founder's order: it left a run that a different order breaks at no
cost to preferences.

If wrong: `generateSchedule` and the runner call `closingPhase`; passing
`goals: ["weekendRuns"]` gives back the step of 1.24.0 under the new guards
(`breakWeekendRuns` does exactly that).

## 2026-12-13 — Two founder decisions are enforced at run time; every build ends with the charge flag (1.25.1)

_Superseded in part on 2026-12-20 (1.28.0, below): "Cost never cuts a nurse
below contract" is replaced by the founder's option B. A cheaper build that
cuts a nurse below contract is no longer refused when no build that cuts
nobody is cheaper; it is offered with those nurses named, and applying it
needs a reason. The coverage refusal and the strict reading of a cut stand.
The text below is kept as decided then._

The stress harness of 2026-12-13 found offered Cost cards that broke two of the
founder's decisions for the two options, "the options never change staffing
levels" and "Cost never cuts a nurse below contract": both were held only by
`two-cards-bounds.test.ts` on six sample schedules. It also found shifts
reported without a charge nurse while a nurse who could be charge worked them
(repair placed her unflagged).

Decided:

- **`pickCheapest` refuses a build that covers less than the Fairness pick
  or cuts a nurse below contract** (`costRefusal`, `scenarios/variants.ts`):
  more places short of any kind (RN, LVN, CNA, any role), more shifts without
  a charge nurse, or more ICU/ER shifts without an RN supervisor than the
  Fairness pick; or a nurse below contract (`belowContractHours`,
  `contract.ts`: regular home staff under their period target) who has fewer
  hours in it than in the Fairness pick (`cutBelowContract`). The cheapest
  build left is offered as before;
  when the cheapest build is refused and none is left, Cost is not offered,
  with its own reason (`cost_less_coverage`, `cost_below_contract`) and the
  refused build in the audit (`refusedCandidate`).
- **"Cuts a nurse below contract" is read strictly (ruling of 2026-12-13,
  same version).** A nurse below her period target in the Cost build must
  have at least her hours in the Fairness pick: newly below and further below
  are both cuts; at or above contract in Cost is always fine. The first form
  of this commit compared only the sets of nurses below contract (the
  definition `two-cards-bounds.test.ts` had used), so a nurse already below in
  Fairness could lose another shift in Cost (stress S1 6-week seed 2: Kevin
  Turner 204 → 192 h against 216 h). The wording was tightened on 2026-12-13
  to match the founder's words, "Cost never cuts a nurse below contract".
  One definition (`cutBelowContract`) serves the runtime guard and the bounds
  test.
- **Coverage before fairness, inside the pool (ruling of 2026-12-13, same
  version).** The pool is the builds with the fewest coverage gaps in total
  (`coverageGaps`, `compareCoverage`: places short plus shifts without a
  charge nurse plus ICU/ER shifts without an RN supervisor, each gap counting
  one), not every build that covers as well as the baseline. Builds equal on
  the total are all in whatever the mix, and the fairness order decides among
  them. The first form of the ruling compared the three in order, places
  first; it was corrected the same day to the total: a shift without its
  charge nurse is a hole of the same weight as a missing place (the
  short-roster bound of `fair-hours.test.ts` had always counted "places plus
  charge shifts"), and the order let one more place filled outweigh two more
  shifts without a charge nurse (105 and 15 picked over 104 and 17). The
  two cards a manager sees may not differ in the kind of gap, though: Cost
  is refused (`cost_less_coverage`) when it is worse than Fairness on any
  one of places short, shifts without a charge nurse, shifts without a
  supervisor, even at the same total (ruling of 2026-12-13, same version). Coverage is safety, and "the options never
  change staffing levels": before, `pickFairest` could choose a build that
  covered less than another in the pool (B3 seed 2 ICU at 1.25.0: fairness
  derived, 108 places and 52 charge shifts, over the fairness own run's 112
  and 54). The reference is now the best-covered build, not the baseline: the
  baseline is in the pool only when it is among the best-covered, so either
  card may be any build. The fairness order itself is unchanged.
- **Every build ends with `ensureChargeFlags`** (`scheduler/charge-flag.ts`),
  one function, called once per build path: on a shift that needs a charge
  nurse and has none, flag the nurse already on it who `canBeCharge`, Level 5
  first. Repair flags first too. It adds no one, so places and dollars do not
  change; it can change which build is picked, because a build that dropped
  out of the pool on charge cover can come back.

Rejected: (1) refusing a Cost build for coverage against the baseline only:
the Fairness pick can cover more than the baseline; (1a) coverage as a
filter "as well as the baseline" (the pool before the ruling): a fairer build
with more gaps beat a better-covered one; (1b) coverage compared in order,
places before charge shifts: one place outweighed any number of charge
shifts; (2) fixing the charge flag in the checker (counting a capable
nurse as charge): the manager, the nurse portal and swaps read the stored flag.

If wrong: `pickCheapest` without the filter is `pickOnPrice`; the pool rule is
`eligiblePool` alone (`coversAsWellAs` against the baseline was the rule
before); the charge step
is one call per build path in `index.ts` and `runner.ts`.

## 2026-12-19 — Weekends are counted as weekends and worked as Saturday+Sunday pairs; a Saturday or Sunday day off gives way (1.26.0)

Founder, 2026-12-19: "ideally, whoever is working the weekend should work
Saturday and Sunday together". Asked whether a nurse's preferred Saturday or
Sunday off should give way when keeping it leaves another nurse over her
weekend limit or alone on a single day: "Yes, give way".

- **A weekend is Saturday + Sunday and counts once.** The soft rule "Weekend
  Shifts Required" (it counted weekend shifts against a minimum) becomes
  "Weekends Over the Limit" (rule id `weekend-count` kept, so stored flags
  and rule settings still match): the unit's number is a ceiling of weekends
  worked, scaled to the schedule's length (`scaledWeekendLimit`, 3 per 6
  weeks is 2 in 4 weeks). One count (`weekends-worked.ts`) for the rule, the
  builder, the closing phase and the fairness figures.
- **The generator pairs, below the ordinary preferences.** Greedy keeps
  nurses with room under the limit first, then among them the nurse who
  already works the other day; the sweep never breaks a pair; the closing
  phase takes weekends off nurses over the limit and pairs single days. The
  pair never beats an ordinary preference, an overtime hour or a run over the
  maximum (the coordinator's order check of 2026-12-19): the pair bonus in
  scoring is withheld on a shift that misses an ordinary preference, takes
  her week past 40 hours or sits in a run over the maximum, and a nurse who
  asked to avoid weekends is never preferred to make a pair. Measured on the
  stress rosters, ordinary misses still rose on 11 of 72 Fairness options
  (fell on 40, 573 to 475 in all): day nurses on nights, traced to the
  weekend-room tier changing who still has hours later in the build, not to
  the pairing.
- **A Saturday/Sunday day off gives way, never the nurse's own limit.** A
  regular, non-exempt nurse's Saturday or Sunday preferred day off is kept
  unless keeping it puts another nurse over her limit or run maximum, or
  leaves another nurse a single-day weekend. She is never pushed over her own
  limit, her run maximum, a hard rule, her contract or into overtime for it.
  Weekday days off, shift types, avoid-weekends, exempt and non-regular staff
  are unchanged. These misses are counted apart (`weekendDaysOff`) and come
  last in the fairness order.
- **The fairness order** (ten steps): steps 7 to 10 are the most weekends
  over the limit on one nurse, weekends over the limit in all, single-day
  weekends, Saturday/Sunday days off not met. When either option compared was
  stored before 1.26.0 (no `weekendLimit` figures) both are compared on the
  old eight steps (`LEGACY_FAIRNESS_STEPS`, `stepsFor`), so an old option is
  never read as nobody over the limit.

**The coordinator's rulings of 2026-12-19** (on the builder's stop report,
the bounds of `fair-hours.test.ts` and `short-staffed-sample.test.ts`; the
coordinator's, not the founder's):

1. **Short roster, 2 weeks.** Pairing filled two more RN places (106 against
   104 of 112; charge shifts 17 both) and staff overtime rose 18 to 20. Every
   RN already worked three shifts a week; both added overtime shifts fill
   places open before (rn3-3's fifth shift in the week of 2 March, rn5-1's in
   the week of 9 March), none comes from pairing. Ruling: keep "places +
   charge ≥ before" and "places ≥ before − 1"; overtime may rise by at most
   the gaps filled over before.
2. **Short roster, 6 weeks.** The pool chose a build with 4 fewer places
   filled and 5 more charge duties covered (312 places and 56 charge shifts,
   against the baseline's 314 and 50 at 1.25.1). Ruling: places + charge ≥
   364, overtime ≤ 56 plus the gaps allowance, places ≥ 312 (before − 2);
   stop if places fall further on any seed. `compareCoverage` is unchanged.
3. **`relievable_overtime` on the short-staffed sample.** The baseline's free
   exchanges (Carol Ramirez and Rebecca Hall trade their charge day shifts of
   30 November and 5 December) are no fairer than the baseline, and relief on
   the batch only moves an agency day (Zachary Nolan, 11 December) to Tiffany
   Ross (agency 1 to 0, Ross 168 to 180 h): paid hours change, and
   `compareFairness` reads 0. So batch plus relief is not fairer, and the
   gate's refusal stands; the test allows `relievable_overtime` for that named
   run, with this evidence. The schedule written there is now the Fairness
   own run (no run of weekends over the maximum, 1 agency shift, $648 more
   than the baseline, whose Angela Torres works a run of 5 weekends).

Rejected: (1) counting weekend shifts with Saturday and Sunday weighed apart
(the old rule): a nurse on both days of one weekend looked worse than one on
Saturdays of two; (2) honouring every
Saturday/Sunday day off first: it left other nurses alone on single days and
over their limits, against the founder's "Yes, give way".

If wrong: the pairing tier is `preferThePair` in `choice.ts` (the pair bonus
is `PAIR_BONUS` in `scoring.ts`); the give-way is
`weekendDayOffMiss` (`preference-misses.ts`) and `limitFree` in
`closing-phase.ts`; the old order is `LEGACY_FAIRNESS_STEPS`.

## 2026-12-19 — Fairness gives a weekend over the limit to per-diem, other staff or agency (1.27.0)

Founder, 2026-12-19: "ideally fairness should have agency shifts and no
extra weekend shifts". After 1.26.0 some regular nurses were still over the
weekend limit on the Fairness option (24 nurses on 72 stress
schedules; on the default sample Denise Walker, seed 1, 6 weeks, Med-Surg): the closing phase only exchanges
shifts of the same length between nurses, so nobody outside those
exchanges, per-diem or agency, was ever asked to take the weekend.

- **Under the Fairness policy only** (the Fairness own run and the Fairness
  build derived from the baseline; the baseline and both Cost builds get
  their input back), after the closing phase: a regular nurse still over the
  limit gives one whole weekend of hers, latest first, to one nurse: a
  per-diem nurse first, then a regular nurse with room under her own limit
  and run maximum, then agency (`handOffExtraWeekends`, `agency.ts`).
- **Two kinds of move.** A trade: the taker gives her weekday shifts of that
  week, the same hours, to the nurse over; nobody's hours change. A
  hand-off: the taker simply takes the weekend, only when the nurse over
  stays at or above her period target without it.
- **Guards** (the coordinator's, 2026-12-19): every hard rule, coverage,
  charge and supervision; no regular nurse below contract because of it; the
  taker gains no overtime (40 hours a week; a per-diem nurse her own
  maximum), no ordinary unmet preference, no quick turnaround; a regular
  taker stays within her contract, her weekend limit and run maximum, works
  no Saturday/Sunday day off she asked for and is left with no single-day
  weekend; agency only when no per-diem or regular nurse can take the
  weekend so. Nothing is booked where nobody is over.
- **The hand-back limit** (`handBackBreaksWeekendLimit`, `weekend-limit.ts`;
  1.23.1 refused only a run over the maximum) now also refuses giving a
  regular nurse an agency weekend shift that puts her over the weekend
  limit, in the agency pass and in relief's agency search (`agency.ts`,
  `overtime-relief.ts`), Fairness only. Fix wave after the independent
  check: the limit never refuses a nurse below her period target, for a
  shift that misses none of her ordinary preferences (the same
  contract guard, the other way round: agency for an extra weekend must not
  leave a regular nurse short of her hours). The kinder way first: the
  agency pass gives her an agency weekday shift she can take without
  overtime, and only when there is none the weekend shift. The run maximum
  still refuses her.
- The audit entry and the card say how many weekend shifts went to
  per-diem, other staff and agency, and how many were trades, and how many
  weekend shifts stayed with agency because the limits refused every free
  regular nurse (`weekendsKeptWithAgency`).
- The weekend-room and pair tiers of the order of choice never keep a
  candidate whose ordinary preference the shift misses over one whose it
  does not (independent check: a per-diem nurse who avoids weekends was
  kept over a part-time nurse at her limit, since nurses not held to the
  limit always "have room").
- Measured: 24 → 21 nurses over on the stress schedules (three Med-Surg
  options cleared, at +$756 to +$1,656 in agency); the 21 left are charge
  nurses on rosters with no agency charge nurse, or nurses below contract
  with no trade.

Rejected: (1) handing a weekend to agency from a nurse already below her
contract: the coordinator's guard (no regular nurse below contract because
of it) wins, so such a nurse stays over (Denise Walker on the default
sample: 192 of 216 hours; nobody can take that weekend in a trade
within the guards);
(2) splitting a weekend between two takers: it leaves single days.

If wrong: the step is one call in each Fairness build path (`index.ts`
after the closing phase, `runner.ts` derived build);
`handBackBreaksWeekendLimit`'s limit check is three lines.

## 2026-12-19 — Every build ends with a final fill: no open place a person could legally take (1.27.0)

Coordinator, wave 2 on b21bd42: "when a build is finished, no staff place,
charge duty or supervisor duty is open that the engine's own repair would
fill". Second time this class appeared (B3 seed 1 ICU 2027-01-22 night;
then K seed 2 ICU 2027-01-21 night, Megan Foley free and legal for the open
night after the baseline's closing phase gave the day's charge to another
nurse). Repair runs once, right after construction; every later step
(local search, the sweeps, relief, the agency pass, levelling, the closing
phase, the free exchanges, the hand-off) moves shifts and none fills an
open place.

- **One final fill, after the last step that moves shifts, in every build
  path** (`fillOpenGaps`, `repair.ts`): `generateSchedule` after the
  hand-off (the three own runs), the baseline after its rounds of free
  exchanges and closing phase, both derived builds after theirs. Then the
  charge flag (`ensureChargeFlags`), then the measuring. Coverage comes
  before fairness.
- **It is repair, not a second repair**: repair's passes and last resort
  (`fillPasses`, `pastOwnLimitFill`) with the same candidate filter
  (`passesHardRules`, charge and supervision), the same order (the cost
  order: regular without overtime, per-diem, agency, then staff overtime up
  to the 60-hour rule; then the order of choice; the least loaded), and the
  same last resort (a nurse's own days-in-a-row limit gives way for a
  charge nurse or supervisor, never the hospital's). One difference:
  `moves` off, so no swap and no release: only a free person is added, and
  nothing a later step settled (preferences, runs, weekends) is moved
  again. Repair itself is unchanged (`moves` on). _(Corrected 1.27.1: the
  last resort could still take one nurse off a full shift for a charge
  nurse or supervisor; see 2026-12-20.)_
- **No guard in the closing phase instead.** A guard there ("never free a
  charge nurse while a gap she could take is open") would cover one step;
  the class is any step after repair, so the fill is placed after the last
  of them. None is added beside it.

Rejected: calling `repairHardViolations` again at the end: its swap and
release move people off other shifts after the closing phase and the
hand-off, which nothing would then clean up.

If wrong: one call per build path (`index.ts`, `runner.ts` three places);
`fillOpenGaps` returns its input itself when nothing open can be taken.

## 2026-12-20 — The final fill takes a place only from someone who loses nothing she is owed (1.27.1)

Founder, 2026-12-20 ("Yes, fix it"), after an outside reviewer reproduced
on a 14-day ICU roster that the final fill's last resort removed a regular
nurse's 12-hour shift after her hours were balanced. The 1.27.0 entry below
says the fill adds only a free person and moves nothing: true of the passes,
false of the last resort, which reuses repair's `pickLeaver` when a charge
nurse or supervisor joins a shift that already had everyone it needs.

- **Final fill only** (`mayGiveUpPlace`, passed to `pickLeaver` by
  `tryPastOwnLimit` when the fill gives it a `FinalFillReport`): the nurse
  who gives up her place must be agency, per-diem, over 40 hours that week
  with the shift, or regular home staff of the unit (`isHomeStaff`) whose
  period hours without the shift are still at or above her period target (`buildTargets`, `periodHours`: the
  engine's one definition of "below contract"). Exactly at target stays.
  A regular nurse of another unit leaves only on overtime: her contract is
  measured in her own unit's schedule, which this one cannot see (added
  after the independent check). `pickLeaver`'s guards and order are
  unchanged among those allowed. The
  early repair is unchanged: levelling and the closing phase still run
  after it.
- **When nobody may leave, the shift keeps one extra nurse.** A shift
  without a charge nurse breaks a hard rule; an extra nurse does not, and a
  manager can send one home.
- **Shown, not hidden**: the counts go to `figures.finalFill` and one card
  and audit sentence (`finalFillLine`), as `keptWithAgency` did.
- **The report is an out-parameter** (`fillOpenGaps(start, context, policy,
report?)`): the return type and the same-array-when-nothing-changed
  identity stay as every caller and test already reads them.

Rejected: running levelling again after the fill (it moves shifts, and the
fill exists because nothing after it may); leaving the charge place open
when no one may leave (a hard rule broken to spare a soft one).

## 2026-12-20 — Cost Optimized is offered with the under-contract nurses named and a reason required (1.28.0)

Founder, 2026-12-20 ("go for the B option"). On an overstaffed unit every
regular nurse is below contract in every build, so the rule of 2026-12-13
("Cost never cuts a nurse below contract") refused every cheaper build and
the Cost card never appeared: on the founder's Med-Surg test roster
(8 weeks, three nurses on leave) refused on 6 of 6 runs, though the refused
build was $1,742 cheaper (4 agency shifts and 1 per-diem shift moved to
regular staff) and took one shift from one LPN (252 h to 240 h of 288 h).
The founder chose to show it and let the manager decide.

Decided:

- **One decision, `decideCost` (`scenarios/variants.ts`)**, which the runner
  and the tests call: (1) today's pick first (`pickCheapest`: covers no less
  and cuts nobody); when it gives a build, the result is exactly that of
  1.27.1; (2) otherwise the same price rule and tie order (`pickOnPrice`,
  $50 floor, or the cost-score rule without dollars) over the builds that
  cover no less than the Fairness pick; such a build is offered **with
  contract cuts**; (3) otherwise not offered, with the reason worked out as
  before (`cost_less_coverage`, or the Fairness pick's own reason).
  `cost_below_contract` is no longer produced; it stays readable on stored
  options.
- **What is recorded**: per cut nurse (`cutBelowContract`) her id, period
  target, Fairness hours and Cost hours (`contractCuts`), in the Cost row's
  stored figures (`fairness_figures.contractCuts`, optional; no schema
  change: a release was about to go out). Her Fairness hours are her real
  hours, also when she is at or above target there: the measure gained
  `contractHours` (every regular home nurse with a target, hours and
  target; `belowContractHours` is its part under target).
- **Card and apply**: an amber block on the Cost card names the nurses
  (`contractCutsWarning`); Apply opens a dialog listing all of them with a
  required reason of at least 5 characters; the apply route refuses the
  apply without one (400, nothing changed) and writes the reason to the
  change log (`justification`, description) with the nurses in `newState`.
  The same pattern as publishing with open gaps (`publish-gate.ts`).
- **What does not change**: a build that covers less is never offered; the
  pool, the fairness order and `pickFairest`; the $50 floor; a cheaper build
  that cuts nobody always wins.

Rejected: keeping the refusal (the Cost card never appears on an overstaffed
unit).

If wrong: `decideCost` step 2 is one `pickOnPrice` call; removing it gives
back the rule of 1.25.1 to 1.27.1 (stored options with `contractCuts` keep
their warning and reason requirement).

## 2026-12-22 — The app is started by a launcher, not npm (1.31.1)

Railway mailed "Deployment crashed" at every deploy: it stops the old container
with SIGTERM, and npm, the parent process, reports that as an error.

Decided:

- **`scripts/start.mjs`** does what `prestart` and `start` did (schema push, then
  `next start`), forwards SIGTERM and SIGINT, and exits 0 only after a requested
  stop. A failed push still stops the start, and a real crash still exits
  non-zero, so a true alert is not hidden.
- **The start command is in `railpack.json`** (`deploy.startCommand`, the config
  file of Railway's builder; nothing else is set there). `npm start` runs the same
  launcher, so a builder that ignores the file still gets it.

Rejected: `railway.json` (deprecated; not read at all from 2027-01-01, when the
alerts would silently return); a start command typed in the dashboard (works,
but is not in the repo and has to be repeated for each service).

## 2026-12-22 — The fonts ship in the repo (1.31.1)

`next/font/google` downloads Inter and Fraunces during the build, and a failed
download failed a deploy.

Decided: six woff2 files from `@fontsource-variable/inter` and `/fraunces` 5.3.2
(SIL Open Font License, licence files beside them) in `src/app/fonts/`, loaded
with `next/font/local`; no npm dependency. The letter widths and outline sizes
were compared with the files Google served and are the same, as are the CSS
variables, the weights and the fallback while loading. Three files per typeface
(Latin, accented Latin, Vietnamese), so accented names keep the same font.
Google's Greek and Cyrillic files for Inter are not included: such letters show in
the system font.

Rejected: a dependency on the fontsource packages (their CSS replaces next/font's
preloading, for files that do not change).

## 2026-12-22 — A night that ends on leave is avoided, not forbidden (1.32.0)

Approved leave blocks a shift by the date it starts, so a nurse can work the
night before her leave and finish at 7 a.m. on her first day off. Founder: avoid
it, do not forbid it ("Build A only").

Decided:

- **The leave rule stays as it is.** Forbidding the night would leave places open
  or bring in agency nurses.
- **Only the closing phase moves it**, as its fifth and last goal, with the
  exchanges and three-nurse rotations it already had. No nurse in the move may
  end with one more unmet preference, one more worked weekend (also below the
  most in her role, stricter than the other goals), one more public-holiday
  shift or one more night before her own leave. Hours stay the same, so nobody drops below
  contract to be spared a night.
- **Between equals, the final fill picks the other nurse.** Nothing runs after
  it that would move the night.
- **What stays is flagged** under Staff Preference Match, for regular staff. No
  new rule, and no figure on the option cards counts it. On-call shifts are
  flagged but never moved, as no move of the phase touches them.

Measured on 102 schedules with leave: 108 nights to 90 in Fairness Optimized, 77
to 69 in Cost Optimized. The fairness order was better in 4 schedules and worse
in none, with no loss of cover and no more staff overtime or agency. Cost
Optimized was offered on 61 schedules instead of 63: in three its saving, $54,
just above the $50 minimum, went to $0, and in one a saving of $54 appeared. An
exhaustive search on the prototype found no legal exchange or rotation left for
any night that stays.

Rejected:

- **Preferring another nurse during construction.** It left 62 nights, but one
  ICU shift lost its charge nurse and supervisor, agency use rose in 8 schedules
  and the fairness order got worse in 40.
- **Guards in local search, levelling and the hand-off.** 77 nights, but the
  search took another path and the fairness order got worse in 12 schedules.
- **A penalty weight.** No single number stays below overtime and agency and
  above the weekend-pair bonus under all three profiles, and levelling and the
  closing phase do not read the score.
- **A 24th rule.** The founder's count stays at 23; the flag fits a rule the
  manager already knows.

If wrong: remove `nightsBeforeLeave` from `CLOSING_GOALS` and
`avoidNightBeforeLeave` from `finalFillInputs`; the flag can stay by itself.

## 2026-12-23: a swap needs both nurses to agree (1.32.11)

The founder, asked whether a swap should wait for the colleague it is aimed at or stay
approvable by the manager first: "Swap should only happen when both the staff who are
swapping shifts with each other agree."

- **Approval is refused until both agreements are on record,** by the server, not only by
  the window. The nurse who asks agrees by asking. An open request has no second nurse yet:
  whoever takes the shift agrees by raising a hand.
- **The manager can record an agreement on a nurse's behalf.** Most nurses of a small
  hospital have no login and tell the manager in person; without this no swap could ever be
  approved there. It is a separate step with a confirmation, it never approves, and the
  change log says that the manager recorded it.
- **A swap the manager enters waits for both nurses,** because neither has asked, unless the
  manager ticks that both have agreed.
- **The rules are shown before the agreement is complete,** so nobody is asked to agree to a
  swap that would be refused.
- **No new column.** The colleague's acceptance was already a line in `validation_notes`; a
  request the manager enters gets one more line until its first nurse agrees. Everything
  reads it through `src/lib/swap/swap-agreement.ts`. If agreements ever need more (who
  recorded it on the row itself, several colleagues), give them columns.

"Free swaps only" (2026-12-13, provisional) is about the generator and is unchanged.

## 2026-12-23: a nurse far below her share of weekends takes one in trade (1.33.0)

Founder, 2026-12-23: "Yes, build the trade with the guard and card line". In the
website's ICU sample Vincent Alvarez, full-time and not exempt, worked 0 weekends
while colleagues worked 2 or 3. The weekend limit is a ceiling; nothing looked at
who gets too few.

- **What it bends.** A Saturday or Sunday day off gave way only for another
  nurse's limit, run or single-day weekend (2026-12-19). It now also gives way when
  the nurse herself is a whole weekend or more below her fair number.
- **Fair number:** the role's weekends shared by FTE x weekends not on approved
  leave, one definition in `weekend-fair-number.ts`. Per-diem, agency, exempt and
  avoid-weekends nurses are left out. The threshold is a whole weekend, because
  weekends cannot be split finer.
- **One schedule at a time.** The share does not look at the schedule before. That
  waits for fairness across schedules, which is not built.
- **Not a rule, not a step of the fairness order.** The count stays at 23 rules and
  the picks compare the same ten steps.
- **Kept only when the finished build is no worse** on steps 1 to 9, cover, staff
  overtime, agency and nights before leave. Needed because the hand-off runs after
  the trade and can make different moves on a traded schedule: in the prototype and
  again in the final code it left more unmet preferences on some rosters.
- **Holiday shifts stay where they are.** The first version could trade one: on the 102
  test schedules who works a holiday changed in 30, in 7 of them less evenly. The ledger
  stays right (it is rebuilt from what is written), but the trade does not read who has
  how many holidays. Refusing those trades leaves 112 nurses clearly below, not 107, and
  the same 23 with no weekend.
- **The derived builds start from the baseline without its trades,** so each build
  is compared with exactly the build it would have been.
- **Who stays low is named** on the cards and the schedule page, with the reason.

- **Settled in 1.33.2, after an independent review.** One function gives the numbers to
  the card, the page, the trade and the guard. A weekend she worked is one she had, even
  with leave on its other day: otherwise the same person would be left out of the card's
  sums and kept in the trade's. Nobody's fair number is above the weekends she had; the
  rest is shared by the others, not dropped, because those weekends were worked by
  somebody. Half a weekend at the schedule's edge is a weekend, for worked and free
  alike. Nurses outside the share are named apart, so the range is about the nurses who
  share. The export counts all units, as the card does, and its column says so: two
  columns would ask the reader to add them.

If wrong: call `finish(closed)` directly in place of `finishWithWeekendTrade` (one
place in `index.ts`, three in `runner.ts`); the card line can stay.

## 2026-12-23 — A build reads the schedules before it; first for weekends in a row (founder)

Until 1.33.2 a schedule knew only the 7 days before it. On six of six chained tests
regular nurses got a third weekend in a row across the start, and the card said nobody
had. The founder gave the go on 2026-12-23 to build fairness across schedules in stages.
This is stage 1: weekends in a row. The share of weekends over time (stage 2) and
holidays (stage 3) will read the same record.

- **What nurses were told wins.** The newest posted schedule is the record of its unit's
  dates; a draft counts only where nothing was posted, because a manager plans February
  before January is posted. A draft that was archived was never worked.
- **Unpublishing clears the posting date.** Otherwise a withdrawn schedule, once
  archived, would count as worked. The audit trail keeps when it was published.
- **A record beside the 7-day window, not a longer window.** Rest, hours and cost must
  not change because fairness remembers more.
- **Still soft.** A place is never left open to break a run, and the run is then named
  on the card, on the page and in the flag. More weekend shifts can stay with agency in
  the first two weeks of a schedule; the changelog has the count.
- **A week without a schedule ends a run.** The app does not know who worked it; to assume
  she did would take weekends from the wrong nurse.
- **The manager is told what was read,** because a missing schedule changes the answer
  and nothing else on the screen would show it.
- **The fair number of weekends stays inside one schedule** until stage 2.

If wrong: stop passing `fairnessHistory` in `buildContext`; everything then counts from
the 7 days again.

## 2026-12-23 — Only the real schedule counts (founder)

The founder, asked whether a shift in an archived schedule should keep a nurse from cover:
"I am okay with the recommendation that you have given." A shift in another schedule is
real work only when that schedule is the record for its unit and date: posted, or the
newest draft with people in it when nothing is posted. This replaces "coverage reads every
schedule on purpose" (1.32.2) and "any schedule at all counts in the 7 days around"
(2026-11-16).

- **Why other schedules count at all:** a nurse can work in two units, and a shift in the
  other unit's schedule is a promise. An archived draft, or one a newer draft replaced, is
  not: nobody will work it.
- **The rule itself is unchanged.** Rest, overlap, the days in a row and every one of the
  seven 7-day windows are checked as before, and each day of a long run is still flagged,
  so the manager decides which day to free. Only which schedules are read changed.
- **One function** (`realWorkSeenFrom`), the one that says which schedule is the record.
  The schedule being worked on always counts its own shifts, even when a newer draft exists.
- **The reason names the schedule,** so a manager can go and look at it.
- **The screen says when a draft does not count,** because a manager may be working in the
  wrong one.
- **A posting date is trusted unless the change log contradicts it.** No entry is not a
  contradiction.

If wrong: `realWorkSeenFrom` is the only place to change.

## 2026-12-24 — A shorter run of weekends never costs cover, overtime or preferences

The founder's order is cover, then staff overtime, then preferences, then weekends. In
1.34.0 the count of earlier weekends could break it: one of two equal nurses was passed
over for one weekend, the build went another way, and a night had no charge nurse.

- **The finished schedule is compared, not the step.** Inside the steps the run already
  decided only between equals. What follows from such a choice cannot be seen there.
- **The same five builds without the count, when somebody arrives with a run.** All ten are
  measured with it and one pool decides. It costs about the same time again.
- **Cost Optimized is the cheapest of all ten (1.34.2).** 1.34.1 kept the builds without
  the count out of it. On stress roster B3 the card then cost $58,171 with 4 overtime
  shifts on one nurse, while a build at $58,132 with 2 lay in the pool. Cost gives up
  fairness for money, never for nothing.
- **Agency is the exception the founder accepted:** on Fairness a weekend shift may stay
  with agency rather than take a regular nurse over the limit.

If wrong: `makeFiveBuilds` is called twice in one place in `runner.ts`.

## 2026-12-24 — Weekends are shared over six months, in proportion to hours (founder)

The founder, asked whether a part-time nurse's share over six months should follow her
hours or equal a full-timer's: "I recommend in proportion to hours- agree" (2026-12-23).
This replaces the equal share of the design document, and "the fair number of weekends
stays inside one schedule" of 1.34.0.

- **One fair number.** The one the weekend trade already used, over the 26 weeks before
  the schedule and the schedule together. No second definition for the longer time.
- **Not in the order above weekends.** Cover, staff overtime, preferences, runs and the
  weekend limit all come first; the gap over six months is the step after them.
- **Leave and the time before a hire are nobody's debt.** A nurse back from leave takes
  her normal part. The other way round, leave would cost her weekends later.
- **Finished schedules are compared, again.** The share steers who is placed first, and
  that can send a build another way. So builds without it are made too, up to fifteen in
  all; the last five only when the best of the ten is not already free of open places,
  overtime, missed preferences, runs and weekends over the limit.
- **A nurse far above gives too.** Helping only those a whole weekend behind left
  part-timers at twice their number: nobody was a whole weekend behind, each a little.
- **It evens out over schedules, not in one.** The weekend limit and wishes hold; a unit
  whose full-timers all work as many weekends as the limit allows cannot even it out.

If wrong: return an empty map from `weekendTargets` for the placement, and set
`shareOff` on the record for everything built.

**1.35.1.** The builds without the share are now truly those of 1.34.2 (its tie-break, its
trade inside one schedule), with the six-month trade tried on top, and they are always made
when nurses arrive with a run. In 1.35.0 they were not, and two of 60 later schedules had one
and two more missed preferences. It costs time: later schedules take about half as long again
as in 1.34.2.

**1.35.2.** Two bounds that were only claimed are now built in. The placement term was said
to be below one overtime shift and any missed preference; it is not (0.495 against 0.333 for
8 hours over 40), so it is read only between choices that are equal on both, instead of being
made smaller: small enough for every sum of rows it would no longer steer anything. And a
trade kept every week's contract hours, not only the total.

**1.36.0.** The last point holds only where a nurse above her number gives a weekend away,
the trade 1.35.0 added. In every trade it also changed the one of 1.33.0, which the founder
approved as it was, and 23 of 78 schedules with no earlier one. **Open, for the founder**
(answered the same day: yes, see 1.37.5 at the end):
should the trade of 1.33.0 keep every week whole too? It would change those 23 (the totals the
options are compared on stay the same) and protect a nurse from a week with one shift less, and
so less pay in that week, made up in another. The holiday exchange, new in 1.36.0, keeps every
week whole since 1.37.0: what is new does not take a nurse below her contract in any week.

## 2026-12-24 — Holidays are shared over a rolling twelve months, from shifts worked

Founder-approved (design of 2026-12-21, stage 3). The builder never read who worked earlier
holidays, the flag counted by calendar year, and two New Year's Days could read as one.

- **Rolling, not the calendar year.** January 1 falls between Christmas and New Year's Day,
  exactly where the memory is needed. Twelve months always hold each holiday once.
- **One count, from shifts.** The generator, the flag, the cards, the export and Analytics
  read the same function. The ledger table stays and is still written, so nothing is lost if
  this is undone, but no fairness figure reads it.
- **Equal per nurse, not by hours.** The design is silent on it; our call, for the founder to
  confirm. Holidays are few, and a part-timer given two thirds of a Christmas is no plan.
- **Leave and the time before a hire are nobody's debt,** as for weekends.
- **Not a step of the fairness order.** It never was one. So the exchange at the end is held
  to "no step of the order worse" instead of being weighed against them. Making it a step is
  a question for the founder.
- **Avoids weekends is not avoids holidays.** Those nurses share the holidays.
- **"She asked to work it" is not said on the card:** the app does not record it.
- **Leave approved during a run refuses the write.** Dropping her shifts would lose cover
  without anybody asking for it; a new run takes a minute and can fill the places.

- **An exchange at the end, not a term in the penalty score.** Both were measured on 191
  schedules. The term, though below everything else, moved the search elsewhere and left 15
  schedules worse on a step that comes before holidays; without it the share is as even.
- **Every week keeps its contract hours (1.37.0).** 1.36.0 kept only the total and cut 72 weeks
  of nurses in 26 of 68 changed Fairness schedules. Guarded in the search and on the finished
  build. The price is small: mean gap 2.06 instead of 2.03 (2.45 without the exchange), Cost
  2.54 instead of 2.41 (2.89), flags 176 instead of 164 (343).
- **This is a partial fix.** The placement of holidays does not look at earlier schedules; only
  the exchange does, and it gives up when anything above it would pay. In twelve second
  schedules of the Thanksgiving, Christmas, New Year chains, 39 nurses work both Thanksgiving
  and Christmas while a colleague of the role had both free and works neither (57 without the
  exchange). The card names them; `holidays-across-schedules.test.ts` pins the number for one
  chain. Doing better needs a placement that reads the record without the losses measured
  above: not tried yet.

If wrong: return the input from `exchangeHolidays`.

## 2026-12-24 — Nobody works before her hire date, while it is still ahead

The generator could place an active nurse on a date before her hire date: managers enter a new
nurse when she signs, weeks before she starts.

- **In the one hard-rule gate,** beside approved leave, so the generator, open shifts,
  callouts, swaps and adding by hand agree. Not a rule on the Rules page: no hospital wants
  it off.
- **Only a date still ahead of today at the hospital blocks (1.36.0).** The first version
  compared the shift with the hire date alone. That refused nurses at work: one added by hand
  gets today as her date, and older imports hold the day of the import.
- **No hire date, no block.** A blank cell in the import stays blank instead of becoming the
  day of the import.
- **Her contract hours start with her.** Days before the hire date come off as leave does, or
  she would read as under her hours, and levelling would load her after she starts.
- **Schedules already made are not checked again.** The date may have been a guess.

If wrong: `notYetHired` returns false.

## 2026-12-23 — Leave, callouts, swaps and staff: what the founder decided

- **Approved leave can be cancelled, and the nurse goes back where the place is still
  empty** (item 62). Whoever covers a shift keeps it, and a rule that stands in the way
  leaves the request for cover open. Stored as `denied` with `approvedAt` kept, because
  the schema has no "cancelled" for leave and none was added.
- **ICU standby: the warning stays** (122a). The app warns when the nurse on standby is
  below Level 4 and does not stop it: supervision is judged when the nurse is called in.
  No code change.
- **Add Staff has no default competency level** (122c). Level 1 was preselected, and a
  Level 1 needs a Level 5 on every shift, so a person added by hand could stay without
  work and nobody saw why. The Excel import still reads an empty level as 3.
- **"Logged by mistake" puts the nurse back on the shift** (122d). Every other reason
  leaves the nurse called out.
- **Swaps** (131). The rule: a swap happens only when both nurses agree. The manager's
  window records an agreement made outside the app, so both nurses are now told when it
  is recorded. "Swap with" lists only colleagues who could do the swap; the dashboard
  counts only what is ready for the manager; a waiting request is withdrawn, not edited.
  Whether the manager's window should stay is open.
- **A person with records is not deleted** (129f), but marked inactive.
- **Old log entries are put in words when read, not rewritten** (129k): the log is a
  record.

## 2026-12-24 — One counting module, and a schedule is always shown with what it is

The dashboard, the menu, analytics and the schedule page each counted gaps in
their own code, and "0 understaffed shifts" could stand beside shifts with no
charge nurse. Now `src/lib/staffing/shift-counts.ts` is the one place that counts
places, charge nurses and supervisors, and `src/lib/queue/manager-queue.ts` the
one place that reads what waits for the manager. A shift needs attention when it
has an open place, no charge nurse or no supervisor; the three are shown apart,
and fill rate keeps its meaning (places only).

- The schedule page counted in a loop of its own until 1.37.0; it now prints the
  totals of `shift-counts.ts` like the others.
- Charge and supervision are answered by the rule evaluators, not written again,
  so the count equals the schedule page's flags. For the ICU and ER that includes
  the rule's wider half: a staffed shift with no RN of Level 4 or above, with or
  without a Level 2 nurse on it. One addition: a shift with nobody on it has no
  charge nurse (the rule skips empty shifts).
- Which schedule is shown changes the rule of 2026-11-16: a draft covering today
  now comes before a published schedule of the past or the future, and whatever
  is shown says which of the four cases it is.
- A badge by kind (Callouts, Leave) counts every open record of the kind, as that
  page lists them, also for shifts that are over. The To do number counts only
  what the manager can act on now. The To do page says so under its title.
- **Archived schedules** (`realShifts`, `src/lib/schedules/current.ts`): nothing
  in one ever waits. One that was published counts on the leader summary and in the callout
  trend for its shifts that are over, and in every history (weekends, holidays, hours,
  rest) on all its dates, over or not (`recordScheduleFor`); one never published counts nowhere. An open callout left in an archived one reads "closed without a
  replacement" there.
- **Two schedules over the same dates:** the screens ask the rule the fairness
  history has (`recordScheduleFor`): published last, else the newest draft with
  somebody in it. The other's shifts on those dates are neither counted nor listed as
  waiting. So after a second draft is made, callouts logged in the first no longer
  wait. A second rule for the screens would have let a nurse's work count on one page
  and not on another.
- **A withdrawn callout is not a callout** (`src/lib/callout/callout-counts.ts`):
  closed as logged by mistake, or because the leave behind it was cancelled. It is
  outside the total and shown as withdrawn.
- **A callout is filled only while somebody holds the place through it.** The lists
  and counts ask the rows on the shift (`calloutPlace`), not who was once chosen: a
  replacement who was removed is not "Filled by". The stored status stays, and nobody
  is asked again by itself; how a callout is filled or escalated did not change.

If wrong: a hospital that does not want the wider ICU/ER rule switches the rule
off, and the count follows.

## 2026-12-24 — A card's figures are not worked out again; the card says they are old

The option cards and the schedule page use the same functions, yet could disagree:
the card's figures are stored when the options are made, and a hand change, or a new
version of an earlier schedule, changes the count since. Counting afresh would make
the card contradict the choice it explains (Cost was offered because of those
figures). So the stored figures stay, and one line says when they were made, that
something changed, and that the schedule page has today's.

- It is decided from the change log, by the row number after the generation, so no
  new column was needed. Only entries that put somebody on a shift or take somebody
  off count; publishing does not. Changed staff records (a preference, FTE) do not
  either.
- Applying an option writes its own rows again, so the schedule counts as unchanged
  from there, unless places were left open because of leave approved since.
- Limit: "Remove practice examples" deletes the replacements' rows without log
  entries, so it does not bring up the line.

## 2026-12-24 — The leader summary only reads, and defines nothing of its own

A page for the CNO invites a second set of figures. `/leader` has no button that
changes anything and no definition of its own: each line comes from the function
another page already uses, and a line without such a function is left out. Dollars
show only when pay rates are set; hours without a rate are shown as such, and a
total that leaves them out says so.

It is a manager page and no more protected than the others. With full sign-in only
a manager opens it. With `AUTH_SCOPE=nurse_only`, the demo's setting (manager pages
open by the founder's choice), anyone with the link can open it, pay totals
included, and so can a signed-in nurse who types the address. A leader's own
read-only login is a separate decision (tracker item 33).

## 2026-12-24: only the nurses ask for and agree to a swap (1.37.1)

The founder, asked whether to keep the manager's swap window: "Right now, only two nurses
have the login because those are only two demo nurses. Once we take it live for the
hospital, obviously all the nurses are going to have login and all of them will be able to
do. No need for nurse manager to do it."

- **The server refuses it, not only the page.** A request or an answer needs that nurse's
  own session. A tick or a recorded yes could not be proved.
- **What it depends on:** every nurse of a live hospital has a sign-in. Only the demo nurses
  have one today; giving sign-ins to a hospital's nurses is not built. Until it is, a nurse
  without one cannot swap in the app. The manager can still change a shift by hand on the
  schedule page.
- **Requests entered before** keep their notes and are decided as before, so the lines
  `NOBODY_AGREED_NOTE` and "Accepted by requesting nurse" are still read.

## 2026-12-24: the manager's swap window stays for the demo (1.37.2)

The founder, the same evening, about the entry above: "Sorry, my mistake. Keep it for demo."
The code of 1.37.0 is back (a revert of commit 175e62c).

- **Why:** only two demo nurses have a sign-in, so without the window a swap between any other
  two nurses cannot be shown.
- **Before a real hospital:** remove it again, by the entry above. What a manager enters for a
  nurse cannot be proved. Commit 175e62c is the removal.
- **A nurse's own session is not affected.** It never records an answer for somebody else.

## 2026-12-24: one question before a swap or a fill, outside the rule check (1.37.3)

An outside review found that a swap, and a place on the nurses' board, could still change a
schedule that had been archived or replaced. The rule check (`placeCheckFor`) looks from inside
the shift's own schedule, which the generator needs and which must stay so.

- **So the question is asked beside it, not in it:** `swapShiftRule` and `actionablePlaces` ask
  `realShifts`, the rule the manager's pages already used. Nothing defines "real" a second time.
- **Nothing is deleted or closed by the app.** A request of a replaced schedule stays on record;
  the manager denies or cancels it. If the schedule becomes the real one again, so does the
  request.
- **A shift that is over is not swapped**, but a manager can still fill an open shift or a
  callout that is over: that records who covered it. Also in a posted schedule archived since,
  which stays the record; not in one that was never posted or that another one replaced.
- **A swap that cannot go ahead is shown, not closed:** the app does not deny it by itself,
  because the schedule can become the real one again. It says so on every page and is in no count.
- **Open question for the founder:** may a swap be approved while one of its shifts is running?
  Answered the same day, see the next entry.

## 2026-12-24: a swap and a raised hand stop when the shift starts (1.37.4)

The founder, asked whether a shift under way should be refused: "Yes, from start".

- **The start is the shift's start time on the hospital's clock**, to the minute, for either
  shift of a swap and at every step, and for the nurses' board and a raised hand.
- **The manager's own cover is not affected.** The question was about swaps and raised hands. A
  callout in the middle of a shift has to be covered, and who covered has to be recorded.
- **"Has started" and "is over" stay two reasons.** To do lists a swap as a record to close only
  when its shift is over; while the shift runs, the Swaps page shows it.

## 2026-12-24: no weekend trade takes a week below contract hours (1.37.5)

The founder, on the question of 1.36.0: "a nurse contracted 36 hours is working 24 in one and 48
in others, might not work because it results in extra cost in terms of overtime. So I think we
will need to handle that bit."

- **Every trade, one function** (`cutsBelowContract`), on each move and on the finished build.
  The closing goals that run again after a trade are held to it too; before any trade they are
  not, because the decision was about trades.
- **Measured before changing:** the trade cut weeks (36 hours to 24) but never made overtime or a
  week above contract. The hours it took went to a week that was short.
- **It cost nothing on first schedules:** on 78 of them as many nurses stay below their fair number
  as before. On 60 later ones a few more do: 87 to 89 from the same start, 93 when each version
  builds on its own earlier schedules.
- **Over six months it is about even, not better** (measured for 1.41.6: three schedules in a row, twelve seeds). The
  distance between the nurse furthest above the fair number and the one furthest below: 4 seeds better, 4 the same, 4
  worse; 2.72 weekends on average before, 2.69 after; at worst 3.62 before, 3.65 after (seed 6). Contract hours win, so
  the test holds seed 6 as a known exception (`weekends-over-six-months.test.ts`); the engine is not changed for it.
- **Accepted:** schedules with no history are no longer always those of 1.33.2.
- **Not settled by this:** most uneven weeks do not come from trades.

If wrong: hold `cutsContractWeek` (`closing-phase.ts`) to `goal === "holidayShare"` and drop the
check in `weekendShareRefusal`.

## 2026-12-25: weekend days off that gave way are not "unmet preferences" (1.38.2)

1.38.0 put both into one number, so that a card could not say "none" beside a schedule page with 8
flags. On real cards that made Fairness Optimized read worse on preferences (11) than Cost Optimized
(6), against its own sentence.

- **"Unmet preferences" is the fairness order's count** (steps 3 and 4), on the cards, on the schedule
  page and in "Less fair because".
- **The days off have their own line and row** ("Weekend days off that gave way", step 11), always
  shown when any did, also when Cost Optimized has fewer. "Less fair because" names them only when
  Cost Optimized has more.

If wrong: `preferencesLine` and `weekendDaysOffFolded` (`variant-wording.ts`) are the only places.

## 2026-12-25: the same data gives the same schedule (1.40.0)

The founder: when there is a schedule with a cost saving, there should not be another press where only
the fairness card shows and the page says nothing cheaper is available. A saving that differs is fine.
Measured on 1.38.2 with 20 seeds each: in 18 of 24 cases (sample, day, unit, schedule) some seeds gave a
Cost card and some did not.

- **The seed comes from the unit's name and the schedule's dates** (`baseSeedFor`), not from the clock,
  and no tie goes by a record id. Not from the roster: then every small change of data would also
  change the draw. Not from the schedule's name: renaming would change it.
- **Given up:** pressing Generate again for a different attempt.
- **"Generate all units" ignores the old drafts it is about to replace,** or the second press would differ
  from the first. (Replaced in 1.40.1, next entry.)
- **What counts as the same data** is wider than the roster: the unit's schedules before and after this one,
  the other units' drafts for the same weeks, and the order of the rows in the staff file. Pressing the
  first four weeks again once the next four existed changed 124 to 143 of 252 places, and a Cost card of
  $762 was gone. Sorting the staff file differently changes about half of the schedule.
- **Tried and left out: more draws when there is no Cost card** (up to two more rounds of the Fairness and
  Cost own runs, same pool, same picks). Mixed cases went from 18 to 14 of 24, 31 of 322 runs without a
  card gained one, and those runs took twice as long. So "no cheaper schedule was found" is still true
  only of the schedules a run makes.
- **The short-staffed sample was not changed.** Neither two more leave rows nor two part-time staff fewer
  made both cards certain on every day; unchanged it did best (48 of 56 download days).

If wrong: `baseSeedOf` in `runner.ts` is the only place that gives a run its seed.

## 2026-12-25: "Generate all units" clears the old drafts first (1.40.1)

In 1.40.0 each unit was built as if the drafts of the units after it were already gone. When a later unit
then failed, its old draft was still there: in 7 of 8 cases a nurse the two units share was booked twice.

- **The run empties every unit's draft before it builds the first one,** in one transaction. The manager
  has agreed to replace them. Whatever stops the run after that, also the server going down, what is saved
  was built from what is saved.
- **Given up:** a unit that fails in a run for all units no longer keeps its earlier draft. It is empty and
  says so. A unit generated on its own still keeps its draft when it fails.
- **Not chosen:** building every unit first and saving all at the end. A long run would lose the finished
  units when the last one fails, and each unit's build reads the ones before it from the database.
- **Not chosen:** putting the old draft back when a unit fails. It was made around another schedule of the
  first unit, so it can clash, and a server that stops cannot put anything back.

If wrong: the call of `clearDrafts` in `runGenerationGroup` (`group.ts`) is the only place.

## 2026-12-25 — A per-diem nurse goes before a regular nurse past contract, on Fairness Optimized only (1.41.0)

On the short-staffed sample the fair schedule gave a part-time nurse 144 hours on a contract of 96 while per-diem
nurses who had offered the days stayed at home. The founder was asked for the rule "a regular nurse goes past
contract only when no per-diem nurse can take the shift", for the Fairness Optimized card only. His answer: "ok
make it".

- **Why.** Hours above contract are normally picked up by choice, and the app has no record of who wants them. A
  per-diem nurse has offered the day. The fair schedule must not assume that a part-time nurse wants half as many
  hours again.
- **An order of choice, not a hard rule,** and below the fairness order: a move that makes anything in that order or
  the cover worse is not made, and the card then names the nurse who is still past contract.
- **Cost Optimized is left to use the cheaper hour, on purpose.** It may propose the extra hours, by name and with
  the numbers, on the card, in the Apply window and in the change log. No reason is asked for it.
- **It runs once, after the pick, on the schedule shown.** Put inside each build it changed which build was picked
  and brought other differences with it. The builds, the pool and the order are as before, and Cost is judged
  against the schedule shown.
- **The build as picked stays in the pool.** It can be offered as Cost Optimized: the same schedule with the cheaper
  hours. It takes no hours from a nurse under contract, so it goes before a cheaper schedule that does (the rule of
  1.28.0). On two of eight short-staffed schedules the Cost card so became a smaller saving that cuts nobody ($234
  for $684, $210 for $786; before, one nurse went from 132 to 120 hours on a contract of 144).
- **Price:** $108 to $396 more on each of the eight short-staffed Med-Surg schedules, $1,761 in all (corrected in
  1.41.1; "$192 to $396, $1,845" was written first). With the guards of 1.41.1: $108 to $396, $1,809 in all.
- **The per-diem nurse is not to pay for it (1.41.1).** The fairness order counts regular nurses only, so the first
  version could give a per-diem nurse a third weekend in a row and no card showed it. Offering a date is not agreeing
  to every weekend. The step now asks the unit's own two weekend limits of the taker, and takes no week of the giving
  nurse below contract. When that leaves nobody to take the shift, the regular nurse keeps it and the card says so.
  Single-day weekends are not judged for per-diem nurses: one who offers only Sundays can never work a pair.
- **What the builds give a per-diem nurse is left as it is, and named (1.41.2).** They do not limit per-diem weekends,
  so one who offers every weekend can work every weekend. Fairness flags are for regular staff, so the cards and the
  leader summary say it in a line, as information; nothing is counted, scored or picked by it. The founder confirmed it
  on 2026-12-26 ("No, just show it"): no limit for per-diem weekends. The schedule page has the line from 1.41.3, and a short
  note above the grid from 1.41.4, because Publish is at the top. It stays information: no dialog, no count, no color.

If wrong: the call of `asShownInFairness` in `runner.ts` is the only place.

## 2026-12-27: the sample the app hands out is smaller than the test roster

The download leaves out three nurses (`DEMO_LEFT_OUT`: Brenda Jenkins, Tamara
Hughes, Leah Hartman) and changes two (`DEMO_CHANGES`: Emily Cooper part-time,
Naomi Whitaker offering five days), so that a first schedule shows two options,
as the founder asked, and Fairness Optimized puts no regular nurse over the
weekend limit or on more than 2 weekends in a row. The pending week of vacation
is Yolanda Long's. The full roster of 46 stays the default in the code because
about 70 tests are measured on it.

A first choice the same day (Laura Peterson, Raymond Patterson, Renee Foster and
Leah Hartman left out) showed both options, but on 24 of 26 import dates the
Fairness card had a Med-Surg nurse over the limit, Rebecca Hall on 4 weekends of
4 on some: with one RN fewer, the charge nurses carry the weekends. The sample
now was run on 40 import dates, December 2026 to May 2027, first 4-week schedule
of each unit: both options, nobody over, no gap, no hard-rule violation and no
agency in Fairness Optimized on all 40. This is a property of the sample, not of
the generator: on a tighter roster a nurse at her contract hours can still be
over the limit (`handOffExtraWeekends` gives no weekend to agency when that
leaves her below contract, 1.27.0).
