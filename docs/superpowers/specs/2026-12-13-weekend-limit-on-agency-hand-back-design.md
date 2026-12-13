# Weekend limit when agency shifts are handed back to staff (Fairness schedule)

Date: 2026-12-13. Status: awaiting the founder's approval. Size: a small
change (one rule, two places in schedule building, tests, documents).

## Why

On a stressed 12-week Med-Surg roster the Fairness Optimized card put one
full-time charge nurse (Denise Walker) on 20 of the 24 weekend days. The
founder's reading: a nurse on every weekend is less fair than booking an
agency nurse, so the Fairness schedule should have used agency there.

The schedule did use agency there, and a later step undid it. Measured on that
roster (seed 1), weekend shifts of the five staff charge nurses:

| After this step   | Carol | Denise | Angela | Rebecca | Marcus | Agency shifts |
| ----------------- | ----- | ------ | ------ | ------- | ------ | ------------- |
| Weekend balancing | 5     | 5      | 8      | 3       | 8      | 25            |
| Agency hand-back  | 6     | 20     | 8      | 5       | 8      | 1             |

The hand-back exists because agency is always last: when a staff nurse can
work an agency shift at regular hours, the agency booking is removed. It tests
the hard rules and the 40-hour week and nothing else, so it gave Denise 15
weekend charge shifts and moved her weekday shifts to per-diem nurses. She was
the one because she is the only charge nurse who held ordinary (not charge)
weekday shifts, which a per-diem nurse can take; the others work charge on
every shift.

It is not a shortage of agency nurses. With 4 and with 8 more agency nurses on
the roster the result was the same (21 weekend shifts, 1 agency shift).

## Goal

On the Fairness schedule, an agency shift on a weekend is not handed back to a
staff nurse when that would give her more weekends in a row than the unit
allows. The shift stays with the agency nurse unless another staff nurse can
take it inside the limit.

## Not goals

- The plain schedule and the Cost schedule do not change. Agency stays last
  there exactly as today.
- The fairness order, the pool and the two picks do not change.
- Moves that remove staff overtime are not limited. Overtime comes before
  weekends in the founder's order.
- No change to swaps, callouts or open shifts.
- No new setting. The limit is the unit's existing "maximum weekends in a row"
  (default 2), the same number the Consecutive Weekends rule already uses.

## Would be a failure

- The demo sample's schedules change. Measured: they do not (both units, two
  seeds, identical with and without the rule).
- A staff nurse works overtime because of this rule, or a place goes unfilled.
  The rule only ever leaves an existing agency booking where it is, so neither
  can happen; the tests must show it.
- The plain or Cost builds differ by a single assignment from today.

## Approaches considered

1. **A guard on the pick only** (a schedule with too many weekend shifts on one
   nurse cannot be shown). It hides this schedule and the Fairness card falls
   back to the plain one: no agency on weekends, and the worst-off nurse has 29
   unmet preferences where the fairness schedule had 22. It does not do what
   the founder described. Not chosen as the fix.
2. **A weekend limit inside the hand-back** (chosen). Fixes the cause. One
   yes/no condition built from a unit setting the manager already has.
3. **The limit, plus "the nurse with the fewest weekends first"**. Measured: on
   its own the ordering changes nothing (Denise is the only possible taker). With
   the limit it moved her from 13 to 10 weekend shifts on one seed at the cost of
   3 more agency shifts, and changed nothing on the other seed. Not worth a
   second mechanism.
4. **Let the soft scores decide the hand-back.** The outcome would then depend
   on the weights of every soft rule against the agency weight, and "agency is
   last" would stop being a rule a manager can be told. Not chosen.

## The rule

A nurse may not take a shift from an agency nurse when all of these hold:

- the build runs under the fairness cost policy (the two fairness builds);
- the shift is on a Saturday or Sunday;
- she does not already work that weekend (a second day of a weekend she already
  works adds no weekend);
- with it, she would work more weekends in a row than the unit's maximum
  (weekends before and after are both counted, Saturday and Sunday are one
  weekend, as in the Consecutive Weekends rule).

It applies in both places that hand an agency shift to staff:

- the agency part of overtime relief (`relieveOvertime`, including when it runs
  in turn with levelling). In a two-step move it applies to both nurses who
  take a shift.
- the agency pass (`replaceAgencyShifts`).

One function holds the condition and both places call it.

## What it does, measured on throwaway copies

Fairness build only, before the picks. "Most" is the most weekend shifts on one
regular nurse.

| Roster                         | Today              | With the rule             |
| ------------------------------ | ------------------ | ------------------------- |
| Stressed A, Med-Surg, seed 1   | most 20, agency 1  | most 13, agency 9         |
| Stressed A, Med-Surg, seed 2   | most 21, agency 1  | most 11, agency 11        |
| Stressed B, Med-Surg           | most 11, agency 19 | most 11, agency 20        |
| Stressed B, ICU                | unchanged          | unchanged                 |
| Short-staffed sample, Med-Surg | top two 8 and 8    | top two 8 and 6, agency 0 |
| Demo sample, both units        | unchanged          | unchanged                 |

Cost on roster A: 8 to 10 more agency shifts over 12 weeks. Each costs about
$500 more than today (an agency shift at $1,020 in place of a per-diem shift),
so about $4,000 to $5,000, under 2% of that schedule. This is an estimate from
the rates; the build measures it.

## What it does not fix

Long runs of weekends made earlier in schedule building stay. On roster A one
night charge nurse works one shift on each of 8 weekends in a row in the
fairness build, and the plain schedule has runs of 6. Those come from how few
night charge nurses there are, not from the hand-back. They show as fairness
flags today and will still show.

## Still to decide after this is built

Whether the pick also needs a guard. After the stress rerun we will know what
is left: two of the four large cases found (roster J, ICU) come from the
cost-leaning schedule and this rule does not touch them.

## How we will know it works

- Unit tests of the condition at the boundary: a run equal to the maximum is
  allowed, one more is refused, a second day of a weekend already worked is
  allowed, a weekday is never refused, the balanced and cost policies are never
  refused, an overtime move is never refused.
- A schedule-level test on a small roster where today's hand-back gives one
  nurse a third weekend in a row: with the rule the agency booking stays and no
  overtime or unfilled place appears.
- The pinned builds: plain and Cost builds identical to today; fairness builds
  identical on the demo sample.
- The stress run (60 schedules): no defects, roster A Fairness card no longer
  above 13 weekend shifts on one nurse, every other result compared line by
  line with the last run and each difference explained.

## Left to the builder

Names, where the shared function lives, and how the fairness policy reaches the
condition in overtime relief. Documents to update: RULES_SPECIFICATION (12),
CHANGELOG, docs/05 and docs/11, ARCHITECTURE, DECISIONS, KNOWN-TRAPS.

## Amended 2026-12-13 during the build

Found in the final review of the build and ruled by the controller; the rest
of this design stands as written.

- **Regular staff only (F1).** The limit applies to full-time, part-time and
  float nurses (`isRegularStaff`), as the Consecutive Weekends rule and the
  fairness figures do. A per-diem nurse offered those days herself and is never
  refused; an agency nurse is never a taker anyway. The function takes the
  nurse, not her id.
- **The same-weekend trade (F2).** In a two-step move Y is not limited when
  the shift she gives and the agency booking are both weekend days (they are in
  one Monday-to-Sunday week, so one weekend): her weekends do not change. Z is
  still limited.
- **Overtime by hours in the agency pass (F3).** `replaceAgencyShifts` decides
  "this booking is overtime" from the agency nurse's hours in the state (without
  the booking, other schedules counted: over 40 with it), not from the flag,
  which is not refreshed inside its loop. Overtime relief already recomputes
  the flags every round.
- **A maximum under 1 is read as 1 (F4).** A unit maximum of 0 would keep every
  weekend shift with agency.
