# Variants that tell the truth: small, real trade-offs — design

Date: 2026-11-29. Branch: `variant-cards` (v1.21.0). Written after three rounds
in which the three schedule variants came out the same and the founder said it
"defeats the whole purpose of having 3 variants". He chose the direction
"honest small trade-offs" over "let the variants change staffing levels".

## 1. Why

A nurse manager is offered three schedules: Balanced, Fairness Optimized and
Cost Optimized. She expects Fairness to be fairer and to cost a little more,
and Cost to be cheaper and a little less fair. Today all three cost the same
to the dollar, and Cost is almost always a copy of Balanced.

Two things cause it.

1. **The rules do not let a variant trade.** Every variant gives every nurse
   the same hours (fair hours, v1.14), and a variant is accepted only with no
   more overtime and agency than Balanced. Fairness may not spend; Cost may
   not be less fair.
2. **There is little money to move.** Paid hours are fixed by the places a
   unit must fill and by contracts. Only the premiums can move: about $180 for
   an overtime shift and about $500 for an agency shift over a per-diem one,
   at the sample rates. That is 0.5 to 1.5% of labor cost even on a
   short-staffed roster, and nothing on a fully staffed one.

So the honest product is not "three very different schedules". It is: remove
waste from every schedule, offer a cheaper or a kinder schedule only when one
really exists, say what it changes in dollars and in burden on staff, and say
plainly when there is nothing to choose.

## 2. What was measured (throwaway experiments, nothing kept)

Scenarios, all Med-Surg on the demo sample (seed 1 for every run):

- **Leave:** 15 Feb to 9 May 2027 (12 weeks), with James Wilson, Carol Ramirez,
  Denise Walker and Angela Torres (four of the six charge-qualified RNs) on
  approved leave 8 to 21 March.
- **2 vacancies:** 4 Jan to 14 Feb 2027 (6 weeks), with Kevin Turner and Emily
  Cooper (the two full-time RNs who are not charge-qualified) inactive.
- **3 vacancies:** the same with Brian Sanders (part-time RN) inactive too.

The per-diem RNs who can work Med-Surg are Olivia Bennett and Natalie Price
(Med-Surg) and Naomi Whitaker (ICU, cross-trained).

**Three overtime policies** (agency before any staff overtime; overtime up to
48 hours first, today's rule; overtime up to 60 hours first):

| Scenario    | Agency first             | Up to 48 h         | Up to 60 h |
| ----------- | ------------------------ | ------------------ | ---------- |
| Leave       | $275,393, 1 agency shift | $275,225, 0 agency | $275,225   |
| 2 vacancies | $139,926                 | $139,926           | $139,926   |
| 3 vacancies | $141,106                 | $141,106           | $141,106   |

**Where the overtime is.** On both vacancy rosters every overtime shift is a
charge nurse's fourth shift of the week (6 and 9 shifts in six weeks), created
in construction and never changed by a later step. In the week of 4 January (2
vacancies) Denise, charge-qualified, worked three ordinary RN shifts on days
when three per-diem RNs had offered to work and were not used; on Sunday the
only charge nurse still allowed to work (rest, three days in a row) was Carol,
on her fourth shift. One per-diem shift earlier in the week would have left
Denise free to lead Sunday. On the 3-vacancy roster 6 of 9 overtime shifts
could be relieved by handing one of the overtime nurse's own ordinary shifts
to a free per-diem RN; more by a second charge nurse's.

**A simple reserve rule** in construction (keep charge nurses off ordinary
places when the week's charge places need their remaining hours under 40)
removed 1 of 9 and 0 of 6. It counts hours; the binding limits are rest and
consecutive days. A fix has to test real moves, not estimate capacity.

**Who gets the extra shift.** On the leave scenario both extra shifts went to
the same 0.6 FTE part-timer, already at 36 hours, in two weeks running, while
two 0.9 FTE nurses were also at 36.

## 3. Goals, non-goals, anti-goals

Goals

- Every variant is free of **relievable overtime** (section 5.1) and spreads
  extra shifts across nurses (5.2).
- Cost Optimized is the schedule with the **lowest estimated dollars** the
  generator can find with the same coverage. Fairness Optimized is the
  schedule with the **lightest burden on staff**, and may cost more.
- A card says what the variant changes in dollars, overtime, agency and
  weekend share, in one sentence (the sentence exists since v1.19).
- When no variant is cheaper or kinder, the page says so in one line and why.
- The demo can show a case where the three differ (5.6).

Non-goals

- Changing how many people a shift needs. Staffing levels stay the unit's.
- Large dollar differences. Expect a few hundred to about two thousand
  dollars per six-week schedule on a short roster, and none on a full one.
- A dollar-aware Balanced. Balanced keeps its rule (overtime before agency up
  to one extra shift).

Anti-goals

- A variant offered that is not better on its own goal.
- A cheaper or kinder schedule that fills fewer places, or covers fewer shifts
  with a charge nurse or an RN supervisor, than Balanced.
- Two cards that differ only by noise (a few dollars).
- Hiding that a variant is less fair or dearer than Balanced.

## 4. Approaches considered

1. **Small, real trade-offs (chosen).** Remove waste everywhere; give Cost and
   Fairness each one policy difference and their own acceptance test; say when
   nothing differs. Cheap to build: the cost order already has one number (the
   48-hour limit) that can differ by variant.
2. **Variants change staffing levels.** Cost at the unit minimum, Fairness with
   a buffer: 5 to 10% apart. Declined by the founder for now: it changes
   patient coverage, not the schedule.
3. **Three overtime policies only.** Measured above: $168 on one scenario, $0
   on two. Not enough alone; it is the policy difference inside approach 1.
4. **One schedule, no variants.** Honest on a full roster, but hides the
   choices that do exist when a unit is short.

## 5. Design

### 5.1 No relievable overtime (every variant)

An overtime shift is **relievable** when one of these moves removes it without
adding overtime or agency anywhere and without breaking a hard rule, emptying
a place, or losing a charge nurse, an ICU/ER supervisor or a Level 1's
preceptor:

- **One step:** in the overtime nurse's week, one of her shifts (the flagged
  one or another) goes to a nurse who takes it with no overtime.
- **Two steps:** another nurse Y takes that shift with no overtime once one of
  Y's shifts that week has gone to a third nurse Z with no overtime. (The
  January case: Z a per-diem RN, Y Denise, the shift Carol's Sunday.)

"With no overtime" means the taker's week stays at 40 hours or under; a
weekend-exempt nurse is not a taker for a weekend shift, and an agency nurse is
never one (as in today's overtime sweep). Candidates follow the generator's
order of choice (`preferByCost` / `preferForPlace`, then `narrowForPlace` or
`narrowForCharge`). A move that passes this test is taken without the weighted
penalty having to fall: removing overtime this way outranks the soft scores,
as the cost order does in construction. The search runs
after the weekend sweep and before the agency pass, and again as the last
step, in turn with levelling: level, relieve; if relief moved anything, level
and relieve again; stop when a relief pass changes nothing (cap 20 rounds;
amendment R4.2). Each relief pass repeats until no relievable overtime is
left. It must end: each accepted move lowers total hours over 40.

Acceptance: on fixtures built from the two vacancy rosters and the January
week, no overtime shift in the final schedule passes the one-step or two-step
test. How the search is organised is left to the builder (5.9); a construction
rule alone is known not to be enough (section 2).

### 5.2 Extra shifts are spread (every variant)

When every candidate for a regular place is staff who would pass 40 hours with
it, prefer, in order: the nurse with the fewest weeks over 40 hours so far in
the period; then the nurse whose week is closest to her own contract (a 0.9
FTE nurse at 36 hours before a 0.6 FTE nurse at 36). Coverage still wins: when
one nurse is the only candidate she is used. The rule is applied when a
regular place is filled (`narrowForPlace`), not the charge place
(`narrowForCharge`) (amendment R2.1).

### 5.3 One policy difference per variant: who takes a place beyond contracts

In every variant a nurse within her contract comes first (fair hours,
unchanged). The variants differ only in who takes a place that no nurse within
contract can take. The cost order (`costTier`, v1.20) has these groups; its
order becomes part of the profile a run uses:

| Group                                           | Fairness | Balanced (today) | Cost                            |
| ----------------------------------------------- | -------- | ---------------- | ------------------------------- |
| Staff with no overtime (per-diem included)      | 1st      | 1st              | These four are one group in     |
| Staff, one extra shift (week up to 48 h)        | 3rd      | 2nd              | Cost: the candidate whose shift |
| Staff, more overtime (up to the 60 h hard rule) | last     | last             | costs the fewest dollars is     |
| Agency with no overtime                         | 2nd      | 3rd              | picked (see below)              |
| Weekend-exempt nurse on a weekend, no overtime  | 4th      | 4th              | After all the others            |

So Fairness asks nobody to stay while agency can work; Cost compares real
dollars, which at the sample rates puts a lower-paid nurse's straight-time
shift first, then per-diem, then overtime, then agency; a weekend exemption is
respected equally in all three. The hard rules (60 hours, rest, consecutive
days) are unchanged.

- **Every step of a variant's own run uses its order:** construction, repair,
  the 5.1 search, the overtime sweep and the agency pass. (Today Cost's own run
  constructs under Balanced's soft weights; it keeps those weights and uses
  Cost's order. Repair takes the order as an argument.)
- **The try built from Balanced** applies the order with two passes, both
  without the penalty gate: the agency pass (an agency shift goes to an earlier
  group), and, for Fairness, its mirror: a staff overtime shift that is not on
  a charge place goes to an agency nurse who can take it.
- **The soft weights are unchanged.** The cost order outranks them wherever a
  candidate from an earlier group exists; they decide inside a group.
- **Cost: contract hours first, then the cheapest dollars** (founder,
  2026-11-30: "Cost should not cut nurses' working hours below her contract,
  but other than that, it should try to save the cost as much as possible").
  A nurse within her contract keeps her place in every variant: the fair-hours
  rule and levelling are unchanged, so when there is less work than contract
  hours the shortfall stays shared evenly, as in Balanced. For every place that
  no nurse within contract can take, Cost picks the candidate whose shift costs
  the fewest dollars at her rate (hours past 40 in her week at 1.5 times; an
  agency nurse at her bill rate), instead of by the soft score: a lower-paid
  part-timer above her contract before a higher-paid one, a per-diem nurse
  before a dearer overtime shift, overtime before agency when it is cheaper.
  Hard rules, the role of the place, charge and supervision still come first,
  and a weekend-exempt nurse on a weekend stays last. A nurse within contract
  qualifies for a place whatever her cost; dollars only rank nurses beyond
  contract (amendment R3.2). Dollars decide a choice only when every candidate
  in it has an hourly rate on file; otherwise that choice uses the Balanced
  order (amendment R3.1).

### 5.4 Each variant is judged on its own goal

Today one test serves both (`isAcceptable`: no more agency, no more overtime
and agency together, no fewer places, charge or supervisor shifts). It becomes:

- **Common to both:** no fewer places filled, no fewer shifts with a valid
  charge nurse, no fewer ICU/ER shifts with an RN supervisor than Balanced.
- **Cost** is offered when its estimated cost is lower than Balanced's by at
  least $50, with every nurse on both schedules carrying a rate. It may hold
  more overtime or a less even weekend share; the card says so. Without rates
  it is judged as today, on overtime, agency and float counts.
- **Fairness** is offered when it is better for staff on at least one of
  three measures and not worse on the others: (1) staff overtime shifts (a
  count); (2) the weekend-share score, by at least 0.005; (3) the preference
  score (shift type, days off and "avoid weekends" wishes not met, as the
  Preference bar counts them), by at least 0.005. Between its two tries: fewer
  overtime shifts first, then the lower sum of the two scores. It may cost more
  or use more agency; the card says so. (Preferences were already used by the
  generator in every variant and weighted more under Fairness; what was missing
  is that the Fairness test ignored them.)

Each variant still gets two tries (its own run, and Balanced adjusted), and
the better on its goal is kept. A variant that is not offered stores
Balanced's schedule, as today.

**The verdict is decided once, at generation, and stored** with the variant
(two new nullable columns on `scenario`: offered yes/no, and the reason when
not; they reach a database through `drizzle-kit push`, with no migration file,
amendment R6.1). The page reads them. A row from before this change has neither and is
judged as today, from its stored scores. A rate typed after generation never
flips a card; the existing line "It costs more than Balanced at today's rates.
Generate again to re-check." stays for that case.

The weekend sweep that builds the Fairness candidate derived from Balanced
also takes no exchange that adds a missed preference; see the amendment of
2026-11-30 in section 8 ("Yes, build it").

### 5.5 What the page says

- An offered card keeps its sentence, now able to read both ways and to name
  preferences: "Compared with Balanced: $168 more; 1 more agency shift; 2
  fewer overtime shifts; 3 more preferences met." The card's counts gain
  "Preferences not met N".
- In Score details the two bars that together are fairness to staff are
  labelled for what they measure: "Weekend fairness" (weekend share) and
  "Preferences met". The numbers are unchanged.
- A card that is not offered names the reason instead of "No better schedule
  was found for this goal" (the sentences as replaced in the final review,
  see the Wording amendment; each says only what was tested):
  - Cost: "No overtime or agency to remove, and no schedule at least $50
    cheaper was found." or "The only overtime left is on charge shifts, and
    no schedule at least $50 cheaper was found."
  - Fairness: "No kinder schedule was found: none had less staff overtime,
    more even weekends or more preferences met without being worse on
    another."
  - Cost, when there is a premium but no candidate is $50 cheaper: "No
    schedule at least $50 cheaper was found."
- **Cost as a check** (founder's choice): when Cost is not offered it is not
  a full card but one line under the cards: "Cost check: " followed by its
  reason sentence, for example "Cost check: No schedule at least $50 cheaper
  was found." When it is offered it is a full card.
- When neither is offered, one line above the cards: "This roster covers the
  schedule one way. There is nothing cheaper or kinder to choose."
- **The names stay** (founder's choice): Balanced, Fairness Optimized, Cost
  Optimized. Fairness Optimized keeps what it does today, the most even
  weekends among regular staff, and adds that nobody is asked for overtime
  while per-diem or agency can work. Its one-line description on the card
  says both.

### 5.6 A demo that shows it

The sample roster has about 10% more contract shifts than its units need, so
it never needs overtime, per-diem or agency and can never show a trade. The
founder chose to **leave the default sample as it is and add a second sample,
"short-staffed Med-Surg"** (the default with two RN vacancies), offered next to
it on the import page. Nothing a prospect has seen changes, and the ICU stays
in both.

The short-staffed sample is the default sample minus Kevin Turner and Emily
Cooper (two RN vacancies; amendment R8.1). Its test asserts: Balanced has no
relievable overtime; no short shift and no hard violation; Fairness is offered,
differs from Balanced, is kinder, and costs no less than Balanced; Cost is
offered and at least $50 cheaper; the three schedules differ pairwise.
Fairness may cost more; it need not.

### 5.7 What to expect (honest)

| Roster                   | Balanced                                       | Cost                                                         | Fairness                                                                  |
| ------------------------ | ---------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------- |
| Fully staffed (sample)   | No overtime or agency                          | Check line: every hour is a contract hour, nothing to save   | Same cost; weekends more even (88% against 82% today), preferences as met |
| Leave, charge nurses out | Overtime on charge shifts nobody else can lead | Cheapest person for each extra shift; small or no difference | About $170 more: agency instead of an extra staff shift                   |
| 2 or 3 RN vacancies      | About $1,000 less than today (5.1)             | Tens to a few hundred dollars: cheapest extra hours          | Agency or per-diem where an extra shift is not forced                     |

**Cost saves only on hours beyond contracts.** On a fully staffed roster every
hour is a contract hour and Cost shows as its check line. A quick estimate of
what moving contract hours to lower-paid nurses would save on the 6-week sample
was about $1,260 with no limit (one float RN left with 3 of her 18 shifts) and
$940 with a limit of one shift a week; the founder ruled that out.

These are estimates from the experiments in section 2. The 5.1 search itself
has not been built, so its saving is the count of relievable shifts (6 of 9
on the 3-vacancy roster) times the premium, not a measured result.

### 5.8 Coherence with what is built

- The cost order (v1.20) stays one function; only the order of its groups
  comes from the profile. `preferForPlace`'s cross-role exception and the weekend-exempt
  position are unchanged.
- The agency pass (v1.19.1) and levelling are unchanged in order. The 5.1
  search runs before the agency pass.
- Fair hours, the role mix, the two-unit rules and the weekend-share measure
  (v1.21) are untouched; their gate tests must pass unchanged.
- The fairness **score bar** stays weekend share. Staff overtime is shown by
  the counts and the sentence, not folded into the bar.
- Stored variants are compared only with variants of the same generation, as
  today.

### 5.9 Left to the builder

How the relievable-overtime search is organised (an extension of the overtime
sweep, a new pass, or both); the wording details of the reason lines; how the
second sample is built from the first.

## 6. Calls made without the founder (overrule any)

1. Dollars are not used for a place a nurse within contract can take; the
   founder confirmed it (section 7).
2. The Fairness bar is not turned into one combined number; its two parts
   are shown as two labelled bars (5.5).
3. Cost's threshold is $50; Fairness keeps today's 0.005 margin.
4. A candidate with no hourly rate is ranked after those with one in Cost.
   (Replaced by amendment R3.1: such a choice uses the Balanced order.)
5. Balanced keeps the one-extra-shift rule the founder chose on 2026-11-29.

## 7. Decided by the founder (2026-11-29 and 30)

1. Direction: small, real trade-offs; staffing levels are not a variant's to
   change.
2. Cost stays as a third variant and shows as a one-line check when it finds
   nothing cheaper.
3. The demo gets a second, short-staffed sample; the default sample is not
   changed.
4. The names stay: Balanced, Fairness Optimized, Cost Optimized.
5. Cost never takes a nurse's contract hours; for every place beyond
   contracts it picks the cheapest dollars (2026-11-30).
6. Fairness is more than weekends: the Fairness variant is judged on overtime
   asked of staff, weekend share and preferences met (2026-11-30).

## 8. Amendments after approval (2026-11-30)

Rulings made while building. The text above is amended in place; section 7 is
unchanged. Entries marked "Difference found in the code, accepted in the final
review" were not rulings of the controller: the final review found them in the
code and accepted them (they still need the founder's nod).

- **R2.1 (5.2).** The rule that spreads extra shifts (`spreadExtraShifts`:
  among nurses beyond 40 hours, the one with fewer weeks already over 40 hours,
  then the one closest to her contract) is applied when a regular place is
  filled (`narrowForPlace`), not when the charge place is filled
  (`narrowForCharge`). Reason: applied to the charge place it left one place
  unfilled on the fair-hours test roster (313 of 314 places, 49 of 50 charge
  places).
- **Weeks over 40 hours (5.2). Difference found in the code, accepted in the
  final review.** The spread rule counts the weeks a nurse is already over 40
  hours, not her overtime shifts. With 12-hour shifts the two differ only for
  a nurse with two extra shifts in one week; "weeks she was asked to stay" is
  a fair measure of the burden.
- **Spread whenever everyone would pass 40 hours (5.2). Difference found in
  the code, accepted in the final review.** The rule applies whenever every
  candidate for a regular place is staff who would pass 40 hours with it,
  heavy overtime included (it needs spreading most). Since the final review it
  runs after the step that sets weekend-exempt nurses aside on a weekend, so an
  exempt nurse with fewer weeks over 40 no longer beats a non-exempt one.
- **R3.1 (5.3, replaces call 6.4).** Dollars decide a choice only when every
  candidate in that choice has an hourly rate on file. Otherwise that choice
  uses the Balanced order. Reason: ranking an unknown rate as the dearest let
  Cost keep a $1,020 agency shift over a staff nurse with no overtime and no
  rate on file; unknown rates are never guessed.
- **R3.2 (5.3).** A nurse within contract qualifies for a place whatever her
  cost; dollars only rank nurses who are beyond contract.
- **R4.2 (5.1).** Levelling and overtime relief run in turn as the last step
  (`levelAndRelieve` in `level-and-relieve.ts`): level, relieve; if relief
  moved anything, level again, relieve again; stop when a relief pass changes
  nothing (cap 20 rounds). Reason: a single relief pass after levelling could
  leave the relieved nurse short of her fair share. Relief also still runs
  once before the agency pass.
- **R6.1 (5.4).** No migration files. The two new scenario columns (`offered`,
  `not_offered_reason`) reach a database through `drizzle-kit push`
  (`npm run db:push`; it also runs at `prestart` and in the test harness). The
  `drizzle/` folder is stale since v1.7 and nothing runs it.
- **R8.1 (5.6; founder's decision, 2026-11-30, "Accept two vacancies").** The
  short-staffed sample is the default sample minus Kevin Turner and Emily
  Cooper. "Fairness offered with a dollar difference" is replaced by: Fairness
  may cost more, it need not. Reason: on this roster the per-diem RNs offer more
  days than the places left to fill, and per-diem comes before overtime in
  every variant, so no overtime or agency is reached and Fairness is kinder at
  the same cost.
- **Wording (5.5, left to the builder by 5.9).** The Fairness reason reads "No
  kinder schedule: weekends and preferences are already as even as the rules
  allow, and no overtime can be spared." (not accepted in the final review; see
  below).
- **A further Cost reason (5.5). Difference found in the code, accepted in the
  final review.** A third Cost reason, "No cheaper schedule was found.", covers
  a roster with a premium where no candidate was $50 cheaper: the two approved
  reasons do not cover it.
- **The reason sentences (5.5), final review.** All four were replaced (I3)
  because each claimed more than its rule tests ("every shift is already
  covered" is chosen from
  no overtime and no agency alone and is false on a roster with short shifts;
  "no cheaper schedule" is false when the Fairness card is cheaper or when
  Cost saves less than $50; "no overtime can be spared" is false when a
  candidate with less overtime was refused for being worse on another
  measure). Now: "No overtime or agency to remove, and no schedule at least
  $50 cheaper was found.", "The only overtime left is on charge shifts, and no
  schedule at least $50 cheaper was found.", "No schedule at least $50 cheaper
  was found." and "No kinder schedule was found: none had less staff
  overtime, more even weekends or more preferences met without being worse on
  another."
- **The Cost order among nurses with no overtime (5.3), final review (I2).**
  The code took "within contract" across every license rank before the role of
  the place, so an RN within contract took a CNA place ahead of a CNA with no
  overtime, against this section's "the role of the place still comes first".
  Now, among staff with no overtime, the order is Balanced's (the exact role,
  then within contract, then the cheapest shift); dollars come first only
  when every candidate is overtime or agency.
- **Founder's decision, 2026-11-30 ("Yes, fix it"): the Fairness offer and its
  sentence (5.5).** A Fairness card was offered while its sentence listed only
  what got worse: "$15 more; weekend spread 7–12 instead of 7–11; 7 fewer
  preferences met." Two causes: the "worse on none" test took a preference score
  within 0.005 as equal (7 preferences on a 12-week schedule), and the sentence
  did not say the weekend share, the gain that earned the offer. Now
  preferences are judged by count with no tolerance (a Fairness card is
  offered only when it misses no more preferences than Balanced); of two
  candidates that pass, Fairness keeps fewer staff overtime shifts, then fewer
  preferences not met, then the lower weekend-share score. The Fairness
  sentence leads with "weekend fairness 90% instead of 86%", then preferences,
  overtime, agency and float, and gives the cost last; the Cost sentence keeps
  cost first and prints the percentage in the place of the spread. Equal
  percentages print the spread clauses as before.
- **Founder's decision, 2026-11-30 ("Yes, build it"): the derived Fairness
  sweep adds no missed preference (5.4, 5.5).** Since a Fairness card is offered
  only when it misses no more preferences than Balanced, the weekend sweep that
  builds the candidate derived from Balanced must not buy weekend fairness
  with a preference: on Med-Surg that candidate passed in only 2 of 15
  measured runs, and a spike with the guard passed in 25 of 25, never with more
  misses than Balanced and with weekend fairness 2 to 6 points better. The
  sweep skips any exchange that adds a missed preference, in both phases; the
  runner sets `protectPreferences` on that one sweep and no profile carries it,
  so the Fairness own run is unchanged (with the guard its weekend score went
  from 0.15 to 0.27 on the default sample at seed 1, worse than Balanced's
  0.17). Not decided: whether weekend day-off wishes should give way to weekend
  fairness (measured: about twice the gain on a short-staffed roster, at about
  two more weekend shifts on a wished day off), and whether Balanced should
  take the same free exchanges.
