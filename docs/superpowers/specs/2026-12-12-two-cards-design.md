# Two cards: Fairness Optimized and Cost Optimized — design

Date: 2026-12-12. Branch: `variant-cards` (v1.22.0, 4728e61). Written after
the founder said three cards are confusing and asked for two: "Fairness
Optimized should have more equally distributed shifts, and Cost Optimized
should only focus on optimizing the cost. It should not be that Cost Optimized
is also getting more score on the fairness scale."

Status: for the founder's approval. Nothing is built. Of the two decisions in
section 8, the first is made (no cost limit on Fairness Optimized); the second
is open and the design follows the recommendation until he says otherwise.

_Amended 2026-12-12 during the build:_ built on branch `variant-cards`
(14e06d7..5e3a1cf, documents in v1.23.0). Where the build differs from the
text below, a dated note at that place says so (sections 5.3, 5.5, 5.9).

## 1. Why

A nurse manager is offered three schedules today: Balanced, Fairness Optimized
and Cost Optimized. Measured on 28 generated schedules at 4728e61:

- Fairness Optimized was offered on none of them. Its card always says no
  kinder schedule was found.
- Cost Optimized was offered on 22. On 10 of those its card showed a higher
  weekend-fairness percentage than Balanced.

Three things cause the second problem.

1. **The weekend percentage rewards more weekend work.** It is one minus the
   spread of weekend share divided by the average share
   (`weekend-share.ts`). When regular staff work more weekend shifts in total
   the average rises and the figure improves, with nobody treated more
   equally. One extra weekend shift for every nurse lifts a 70% schedule to
   74%. Cost uses fewer per-diem nurses on weekends, so it gets this lift.
2. **Cost is a separately built schedule.** The Cost card that is offered is
   almost always its own build, not an adjustment of Balanced. Its fairness
   figures differ from Balanced's partly by chance.
3. **Fairness is three measures with no order.** A variant is "kinder" only
   when it is better on staff overtime, weekends or preferences and worse on
   none (`isKinder`). A schedule with no staff overtime and more unmet
   preferences is neither kinder nor less kind, so it is never offered, and
   Cost can be better on one measure while worse on another.

## 2. What was measured (read-only spikes, nothing kept)

Script: `.superpowers/trace/poolspike.ts` (git-ignored). For one schedule it
builds the five schedules a generation run builds today and scores each on the
order of section 5.2. Fresh builds of each roster, seeds 1 to 3 (1 to 2 for
ICU and the stress rosters). "Today's first card" is the Balanced schedule.

| Roster                            | Today                                     | With two cards                                                                                                                                 |
| --------------------------------- | ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Default sample, Med-Surg, 6 weeks | One card                                  | All five schedules within $90 of each other on about $137,200. Fairness is today's first card in 2 of 3 runs. A Cost card at $90 less appears. |
| Default sample, ICU               | One card                                  | One card. Nothing is $50 cheaper.                                                                                                              |
| Short-staffed sample, Med-Surg    | First card, and Cost at $348–$360 less    | The same two schedules. Fairness is today's first card in 3 of 3 runs.                                                                         |
| Stress B, Med-Surg, 12 weeks      | First card, and Cost at $1,705 less       | Fairness is a different schedule: no staff overtime, $6,182–$6,770 more than today's first card. Cost is $7,887–$8,475 less than Fairness.     |
| Stress E, Med-Surg, 12 weeks      | First card, and Cost at about $3,570 less | Fairness: no staff overtime, $6,584–$6,848 more than today's first card. Cost is $10,159–$10,415 less than Fairness.                           |

Detail behind three rows:

- **Short-staffed sample.** Fairness card: most unmet preferences on one nurse
  3 to 5, 26 to 31 in total, regular staff work 100 to 101 weekend shifts.
  Cost card: 9 to 11 on one nurse (Brian Sanders), 37 to 49 in total, 105 to
  107 weekend shifts. Today's weekend percentage showed Cost at 79 to 82%
  against 81%.
- **Stress B.** Today's first card has 17 staff overtime shifts (7 on Rebecca
  Hall), 109 unmet preferences, about $280,700. A schedule with no staff
  overtime is built on every run (the Fairness build, which gives a place
  beyond contracts to agency before staff overtime). It has 19 to 20 agency
  shifts where the first card has 1, and 147 unmet preferences, so today's
  test rejects it. The Cost build has 18 staff overtime shifts, no agency
  shift and 134 unmet preferences at about $279,000.
- **Weekends last.** In 2 of 3 short-staffed runs the first card has Angela
  Torres on 9 weekend shifts of 18, and a schedule at the same cost exists
  where nobody works more than 6, with 3 to 4 more unmet preferences in
  total. With preferences ranked above weekends the Fairness card keeps the
  first. The founder saw this and kept his order.

So on the demo data the two-card design shows the same schedules as today
with honest figures. On a roster that carries staff overtime it is a real
choice: no staff overtime at about 2.3% more, or the cheapest schedule.

## 3. Goals, non-goals, anti-goals

**Goals**

- Two cards: Fairness Optimized and Cost Optimized. The name "Balanced" is
  gone from the product.
- Fairness Optimized is the fairest schedule the run built, on one stated
  order.
- Cost Optimized is the cheapest schedule the run built. It is offered only
  when it is at least $50 cheaper than Fairness Optimized.
- A Cost card that is offered is never fairer than the Fairness card on that
  order. This holds by construction and is a gate test.
- The cards show figures that do not improve when regular staff simply work
  more: counts per nurse and totals, not a percentage.

**Non-goals**

- Making the Fairness build find more even schedules than it finds today. The
  weekend step could not improve the first card on the founder's stress roster
  even with its guards removed; whether the hard rules allow more is not
  known. That is separate engine work.
- Changing the generator's own scoring, weights or sweeps, including its use
  of the weekend-share measure. This design changes which built schedule goes
  on which card and what the cards say.
- Recording which nurses want extra shifts. Until the app knows that, it
  cannot tell welcome overtime from unwanted overtime.
- Swap and callout logic. Not touched.
- The website and the video. The founder is rewriting them (two options, 23
  rules).

**Anti-goals** (failure even if it works)

- A Cost card that reads as fairer than the Fairness card.
- A variant that fills fewer places, or covers fewer shifts with a charge
  nurse or an RN supervisor, than the run's baseline build. Variants never
  change staffing levels.
- Cost cutting a nurse below contract.
- A fairness figure that a manager cannot check by counting shifts.
- Longer generation. The run builds the same five schedules as today.

## 4. Approaches considered

1. **Tune the Cost build so it cannot be fairer.** Tried: a Cost build with
   no weekend terms saved the same $450–$510 with far less even weekends, but
   missed fewer preferences than the first card (49 against 54). Cost then
   "wins" on a different fairness measure. Rejected: with three unordered
   measures and separately built schedules, no setting of one build gives the
   guarantee.
2. **Rename Balanced to Fairness Optimized and keep today's tests.** Cheap,
   but the weekend percentage still rises with weekend load, and a schedule
   with no staff overtime is still hidden. Rejected.
3. **One pool, two picks (chosen).** Every schedule a run builds is a
   candidate for both cards. One ordered fairness scale ranks them. Fairness
   Optimized is the fairest; Cost Optimized is the cheapest. The guarantee
   follows from the choice itself, not from tuning.

## 5. Design

### 5.1 The pool

A run builds what it builds today, by the same steps and in the same order:

- the baseline build (today's Balanced: `generateSchedule(BALANCED)` and the
  free fairness exchanges);
- the Fairness own run and the Fairness schedule derived from the baseline;
- the Cost own run and the Cost schedule derived from the baseline.

A build enters the pool when it covers as well as the baseline build
(`coversAsWellAs`: no fewer places filled, no fewer shifts with a valid charge
nurse, no fewer ICU/ER shifts with an RN supervisor). The baseline is always
in the pool. Builds with the same (shift, nurse) pairs count once.

The weight profiles and their names in code stay; "Balanced" remains only as
the internal name of the baseline build and its profile.

### 5.2 The fairness order

One function compares two schedules. Lower is fairer at every step; the first
step that differs decides.

1. Staff overtime shifts (overtime shifts held by staff who are not agency).
2. The most staff overtime shifts on one nurse.
3. The most unmet preferences on one nurse.
4. Unmet preferences in total.
5. The most weekend shifts on one regular nurse.
6. Weekend shifts worked by regular staff in total.

Then, for schedules equal on all six: the lower estimated cost, then the
baseline build, then the build order of 5.1.

Definitions, all already in the code:

- Staff overtime (steps 1 and 2): overtime shifts held by anyone who is not
  agency, per-diem included (the runner's `staffOvertime`). Agency overtime
  takes no part.
- Unmet preferences (steps 3 and 4): `preferenceChecks` misses (shift type,
  preferred days off, avoid weekends), over every assignment and every
  employment type, so the per-nurse figure adds up to the total the card
  already prints. A nurse with no stored preferences has none unmet.
- Regular nurse for the weekend steps: full-time, part-time or float, not
  weekend-exempt, with at least one shift in the schedule (the population of
  `variantFacts.weekendSpread`). Fairness flags are only for regular staff.
- Weekend shift: a shift on a Saturday or Sunday, read in UTC.

This function is the only place the order lives. The runner's choice, the
comparison the API returns and the sentence on the card all call it.

### 5.3 The two picks

- **Fairness Optimized** is the first schedule of the pool in the order of
  5.2. It is always shown.
- **Cost Optimized** is the pool schedule with the lowest estimated cost
  (ties: the fairer). It is offered when it costs at least $50 less than
  Fairness Optimized, in whole cents (`COST_MIN_SAVING_DOLLARS`, unchanged),
  and is not the same schedule. When any pool schedule has uncosted hours
  (a nurse without a rate), dollars are not used at all: Cost Optimized is
  the pool schedule with the lowest cost score among those that pass today's
  rule without dollars against the Fairness pick (`isCheaper`, second
  branch), and the cost step of the fairness tie rule is skipped. All five
  builds are measured with the rates and carry their cost score.
- _Amended 2026-12-12 during the build:_ without dollars, Cost Optimized is
  the member with the lowest cost score among those that pass the rule without
  dollars against the Fairness pick (`isCheaperByScore`) **and are strictly
  behind it on the order** (`compareFairness` above 0); a member as fair as the
  Fairness pick on all six steps is never offered, even when its cost score is
  lower (ties: the fairer, then pool order). So in every case an offered Cost
  Optimized is strictly behind Fairness Optimized on the order, not only
  "never ahead" (`pickCheapest`, commit 07aff37).
- _Amended 2026-12-12 during the build:_ the Fairness pick can be any of the
  five builds, the Cost own run or the Cost derived build included, when that
  build is the fairest on the order. Measured: on the default sample at 12
  weeks the Cost own run was the Fairness card on 2 of 4 schedules.
- When Cost is not offered the page shows one card and one line with the
  reason. The reasons are today's three Cost reasons, worked out from the
  Fairness pick: no overtime or agency to remove; the only overtime is on
  charge shifts; no schedule at least $50 cheaper was found.

**Why Cost can never be fairer.** Cost Optimized is a member of the pool, and
Fairness Optimized is the pool's first schedule in the order, so Cost is never
ahead of it. If the two were equal on all six steps, the cheaper one would
already be the Fairness pick (the tie rule), so an offered Cost card is
strictly behind on the order.

A single figure can still be better on the Cost card (for example the most
weekend shifts on one nurse) while an earlier step is worse. The card says
which step decided (5.5).

### 5.4 What is written to the schedule

The Fairness Optimized schedule is written to the schedule as the draft, as
Balanced is today, and its row is the selected one. Cost Optimized is applied
with its button, as today. After generating, the manager lands on the variants
page, as today, and sees both with the dollar difference. (Decision 2 in
section 8.)

### 5.5 What the page says

No percentage bar for weekend fairness. Each card shows counts. A sketch, with
the Stress B figures of one run:

```
Fairness Optimized                                   Applied
$287,478 estimated labor cost
Staff overtime       none
Unmet preferences    147 in total · most for one nurse 26 (Carol Ramirez)
Weekend shifts       4 to 11 per nurse · 129 by regular staff
Agency               20 shifts

Cost Optimized                                       [ Apply ]
$279,003 · $8,475 less than Fairness Optimized
Staff overtime       18 shifts · most for one nurse 6 (Marcus Reyes)
Unmet preferences    134 in total · most for one nurse 27 (Carol Ramirez)
Weekend shifts       5 to 12 per nurse · 157 by regular staff
Agency               none
Less fair because: 18 staff overtime shifts where Fairness Optimized has none.
```

_Amended 2026-12-12 during the build:_ the cards as built, with the figures
of the stress harness's Stress B, Med-Surg, seed 1 run:

```
Fairness Optimized                                   active
The fairest of the schedules built: staff overtime first, then preferences,
then weekends. Full coverage achieved.
Estimated cost as generated $286,890
Staff overtime: none
Unmet preferences: 143 in total · most for one nurse 28 (Carol Ramirez)
Weekend shifts: 4 to 11 per nurse (most: Raymond Patterson) · 131 by regular staff
Agency: 19 shifts
Score details (folded)
Active schedule

Cost Optimized                                       draft
The cheapest of the schedules built. Full coverage achieved.
Estimated cost as generated $279,341
Staff overtime: 17 shifts · most for one nurse 5 (Denise Walker)
Unmet preferences: 132 in total · most for one nurse 29 (Carol Ramirez)
Weekend shifts: 5 to 13 per nurse (most: Denise Walker) · 158 by regular staff
Agency: 1 shift
$7,549 less than Fairness Optimized
Less fair because: 17 staff overtime shifts where Fairness Optimized has none.
Changes 398 of 756 assignments compared with Fairness Optimized.
See the 398 changes, on 158 shifts (folded)
Score details (folded)
[ Apply ] [ Reject ]
```

- _Amended 2026-12-12 during the build (final review):_ the weekend line names
  the nurse with the most weekend shifts, as the overtime and preference lines
  name theirs: "(most: Raymond Patterson)"; a tie reads "(most: 2 nurses)", a
  nurse no longer on the roster reads "A nurse no longer on the roster", and
  a most of 0 names nobody. The sketch above shows it (it first read "4 to 11
  per nurse · 131 by regular staff"); the first sketch of this section
  predates it. Score details holds the four bars only (no "Overall"
  percentage: it still weighs the retired weekend-share score, so Cost
  Optimized could show the higher one), and the badge of an option that is
  not on the schedule reads "not applied" in the neutral style of a draft
  (the stored status stays "rejected").
- The cards have no tagline under the name: the name and the status badge,
  then the description the runner stored.
- On the Cost card "Score details" comes after the list of changes.
- When several nurses tie for the most, the line reads "most for one nurse 4
  (2 nurses)" (not "4, 2 nurses" as below).
- On the three "most" steps, a Fairness figure of 0 reads "... where Fairness
  Optimized has none." (for example "Less fair because: one nurse works 2
  overtime shifts where Fairness Optimized has none."); otherwise "... where
  the most in Fairness Optimized is 5.".

- The Cost card's last line names the first step of the order on which it is
  behind, with both figures.
- Every figure that differs is shown on both cards, including one where Cost
  is better. Nothing is hidden to make the order look tidy.
- The line "Changes N of M assignments" compares with Fairness Optimized.
- With one card: "No schedule at least $50 cheaper was found." (or the other
  two reasons), under the Fairness card.
- The page heading, the generation progress steps and the help text name two
  options.
- "Staff overtime" on a card is the figure of step 1 (agency overtime is not
  in it). When one nurse has the most, the card names her; when several tie,
  it says how many ("most for one nurse 6, 2 nurses"; _amended 2026-12-12
  during the build: it reads "most for one nurse 6 (2 nurses)"_).
- The six figures and the names come from what the runner stored (5.6), so a
  card always agrees with the choice that was made. Dollars, agency and
  per-diem counts are read from the stored schedule as today.
- The nurse-facing pages show none of this, as today. Names of nurses on a
  card are manager-only, as the staff names on the schedule are.

### 5.6 Stored rows

- A run writes two scenario rows: "Fairness Optimized" (selected; `offered`
  null) and "Cost Optimized" (`offered` true or false, with the reason; when
  not offered it holds the Fairness schedule, as a not-offered variant holds
  Balanced's today).
- Each row also stores the six figures of the order and the nurses they name,
  as the runner measured them when it chose, in one new nullable JSON column
  (`npm run db:push`, as every schema change here). The cards read them from
  there. Recomputing them on every page read would let a later edit of a
  nurse's preferences or employment type make a card disagree with the
  choice. A Fairness row with the column set is a row of this design.
- The draft assignments, the holiday ledger, the warnings and the audit
  entries follow the Fairness pick, which is no longer always the baseline
  build.
- A schedule whose stored rows include one named "Balanced" was generated
  before this change. Its cards are not shown. The page says the options were
  generated by an earlier version and offers Generate. The schedule's own
  assignments are untouched.
- The demo and its documents (DEMO-SETUP) are regenerated at release.

### 5.7 What goes away

- The name Balanced on every page, in every sentence, in the audit entries
  written from now on, and in the documents.
- `isKinder` as the test for offering a card, `fairness_nothing_kinder`, and
  `chooseCandidate` in its present form.
- The weekend-fairness percentage on the cards and in the comparison
  sentence. The stored `fairnessScore` column stays; the generator still
  writes it.
- The sentence on the schedule page that points to the Fairness-Optimized
  variant is reworded for two options.

The guards inside the build steps (the Fairness sweep's preference guard, the
free exchanges of the baseline) stay as they are: they shape the candidates,
they no longer decide what is offered.

### 5.8 What to expect (honest)

- A well-staffed roster shows one card, or a second one worth under $100.
- A roster with vacancies and no overtime shows today's two schedules, and
  the Cost card now says what its saving costs the nurses.
- A roster that carries staff overtime and has agency nurses shows a real
  choice. On the two measured, Fairness Optimized costs $6,200 to $6,850 more
  over twelve weeks than the schedule a manager gets first today, and the
  schedule she gets first today is no longer shown: it is neither the fairest
  nor the cheapest.
- Runs differ. Which build is fairest can turn on one unmet preference, so
  two runs of the same roster can put different builds on the Fairness card.
- The Fairness card is the fairest of five builds, not the fairest schedule
  that exists.

### 5.9 Coherence with what is built

- Founder's rules kept: variants never change staffing levels; Cost never
  cuts a nurse below contract; fairness flags only for regular staff; agency
  last in both candidate lists; publish with open gaps and a recorded reason.
- Founder's rule changed by this design: "Balanced keeps overtime before
  agency up to 48 hours" described the first card. The first card is now the
  fairest build, which on an overtime roster uses agency before staff
  overtime. See decision 1.
- _Amended 2026-12-12 during the build:_ a known limit. The baseline build
  takes the weekend exchanges that cost nothing (`takeFreeFairnessExchanges`);
  the other four builds do not. When the Fairness pick is not the baseline
  build, such free exchanges may remain in it. The builds were deliberately
  not changed in this work (non-goal of section 3); see `docs/DECISIONS.md`
  and `docs/KNOWN-TRAPS.md`, 2026-12-12.
- _Amended 2026-12-12 during the build:_ the two audit entries read
  "Fairness Optimized schedule auto-generated: N assignments, ..." and "Cost
  Optimized offered: N assignments" (or "Cost Optimized not offered
  (reason): it holds the Fairness Optimized schedule"). The build each came
  from is in the entry's details (`storedCandidate`), not in the sentence.
  _Amended again in the final review:_ the not-offered entry reads "Cost
  Optimized not offered: " and the reason's sentence (the one a card gives);
  the reason code is in the details (`notOfferedReason`).
- _Amended 2026-12-12 during the build (final review):_ the regeneration
  write is one transaction after the picks (delete the old assignments,
  options and holiday-ledger rows; write the new ones, the status, the two
  rows and the audit entries), so a failed run leaves the previous draft and
  its options in place. The builds read none of the old rows, so they are
  unchanged.
- Bounds as gate tests: the Fairness pick is first in the order among pool
  members; an offered Cost pick is strictly behind it and at least $50
  cheaper; both cover as well as the baseline; no hard rule is broken by
  either. They are tracked tests that run in the commit gate: unit tests of
  the order and the two picks on constructed measures, and the same bounds
  asserted on generated runs of the two demo samples in
  `src/__tests__/integration/` (the sample and short-roster harnesses there).
  The git-ignored stress harness prints the same bounds as defect lines and
  is run before release as a measurement; the Stress B and E dollar figures
  are not pinned by a test.

### 5.10 Left to the builder

- Function and type names; whether the comparison lives in `variants.ts` or a
  new file beside it.
- How the per-nurse figures reach the page (extend `variantFacts` and the list
  route, which already count weekend shifts per nurse).
- The exact wording of the card lines, in the style of `variant-wording.ts`.
- Test layout. The scheduler logic checklist (unit, guard, arithmetic,
  frequency, pipeline) is answered in the plan before any engine file is
  edited, and the selection change gets a judgment-tier review.
- Documents: RULES_SPECIFICATION §12, CHANGELOG (1.23.0), docs 05, 09 and 11,
  ARCHITECTURE, DECISIONS, KNOWN-TRAPS, DEMO-SETUP, README, FEATURES,
  CLAUDE.md.

## 6. Calls made without the founder (overrule any)

1. The worst-off figures are counts (most unmet preferences, most weekend
   shifts, most overtime shifts on one nurse), not shares of her shifts. A
   count can be checked on the schedule by hand and is already what the card
   prints. It does not adjust for part-time hours.
2. Coverage is judged against the baseline build, as today. A build that
   covers more than the baseline gets no preference for it.
3. The $50 threshold stays. On the default sample's Med-Surg schedule this
   shows a Cost card at $90 less, where today there is one card.
4. Options generated before this change are not shown; the page asks the
   manager to generate again.
5. A tie on all six steps goes to the cheaper schedule, then to the baseline
   build.
6. The generator's own weekend measure is left alone in this change.
7. Unmet preferences count for every employment type, per-diem and agency
   included; staff overtime counts for everyone who is not agency.
8. The figures of the order are stored with each option when it is generated
   (one new column), so a card cannot drift from the choice.
9. Without rates for every nurse, Cost Optimized is chosen on the cost score,
   by today's rule without dollars.

## 7. Decided by the founder

- Two cards, named Fairness Optimized and Cost Optimized (2026-12-12).
- Fairness means more equally distributed shifts; Cost only optimizes cost;
  Cost must never score higher on fairness (2026-12-12).
- The fairness order: staff overtime, then preferences, then weekends
  (2026-12-12, "Keep my order", after seeing the Angela Torres case).
- The website and the video are rewritten by him as part of a wider update.
- Earlier and still in force: small real trade-offs; Fairness may cost more;
  Cost never cuts a nurse below contract; swaps and callouts are not touched.

## 8. Decisions for the founder

1. **May Fairness Optimized cost thousands more?** With staff overtime first
   in the order, the fairest build on an overtime roster is the one that uses
   agency before staff overtime: $6,200 to $6,850 more over twelve weeks on
   the two rosters measured (about 2.3%). This follows from "Fairness may cost
   more" and from the order, and it is what makes the two cards differ. The
   alternative is a limit: Fairness Optimized may not cost more than the
   baseline build. Then it is today's first card on those rosters, with 17
   staff overtime shifts, and the no-overtime schedule stays hidden.
   **Decided 2026-12-12: no limit.** His earlier rule that the first card
   uses overtime before agency up to 48 hours no longer describes the first
   card; it describes the baseline build, which is one candidate of five.
2. **Which schedule is the draft after generating?** Recommended: Fairness
   Optimized, with the dollar difference shown on the page the manager lands
   on. The alternative is Cost Optimized when it is offered, which keeps
   agency as the last resort by default but makes the less fair schedule the
   starting point.
