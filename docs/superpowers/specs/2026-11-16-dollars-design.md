# Dollars: labour cost from hourly rates — design

Date: 2026-11-16. Roadmap: Stage 3, "Dollars". Written overnight by Claude on the founder's
standing instruction ("go for dollars; whatever is realistic"). Every call below was made
without him and is listed in section 9 so he can overrule it.

## 1. Why

A nurse manager at a critical access hospital answers to a CFO. Today the app says how many
overtime, per-diem and agency shifts a schedule has, never what they cost. The "Cost" variant
has nothing to show, the analytics page says "Coming soon: requires staff hourly rates", and a
manager covering a callout cannot see that the agency nurse costs twice the overtime option.

## 2. Goals, non-goals, anti-goals

Goals

- An hourly rate per staff member, entered in the import workbook or on the staff form.
- One estimated labour cost for any set of assignments, shown wherever a manager compares or
  reports: the schedule page, the Schedule Variants cards, the dashboard, analytics, and the
  callout and open-shift candidate lists.
- The demo workbook carries realistic sample rates so the demo shows dollars from the first
  import.

Non-goals (this version)

- Payroll. The figure is an estimate for comparing schedules, not what a payslip will say.
- Shift differentials (night, weekend, holiday), on-call pay, bonuses, benefits, meal-break
  deductions. They are left out and the screens say so.
- Budgets, targets, cost per patient day.
- Changing who the generator picks. The generator keeps choosing as it does today (fair hours
  first; overtime, per-diem and agency as a last resort). Dollars are reported, not optimised.

Anti-goals

- A dollar figure that looks exact when rates are missing. Unknown rates are never guessed.
- A nurse seeing anyone's rate, her own included, in the nurse portal.
- Two screens showing different dollars for the same schedule.
- A "Cost" variant offered as cheaper that costs more dollars than Balanced.

## 3. Approaches considered

1. **A rate per staff member, cost computed when read (chosen).** One nullable column on staff;
   one function turns assignments into dollars at today's rates. Nothing is stored per
   schedule, so there is nothing to go stale and every screen agrees by construction.
2. **Rates by role and employment type in a settings table, no per-person rate.** Less typing,
   but a CAH's pay varies by years of service and a manager already has the list; it needs a
   new settings store and screen, and gives wrong dollars for the nurses who matter most
   (senior charge nurses, per-diem). Rejected for now; a role default can be added later as a
   fallback without changing approach 1.
3. **Store the cost on each schedule and scenario when generated.** Fast to read, but wrong the
   moment a rate or an assignment changes, and it is the kind of duplicated truth this branch
   has been removing. Rejected.

## 4. The cost rule (one function, used everywhere)

`src/lib/cost/labor-cost.ts`

- **Rate.** `staff.hourlyRate`, dollars per hour, optional. For agency staff it is the hourly
  bill rate the hospital pays the agency. Allowed range 0 to 500; blank means unknown.
- **Paid hours.** The shift's hours, for every assignment that is a working shift. On-call
  shifts are not costed.
- **Overtime.** Hours beyond 40 in the nurse's week are paid at 1.5 times her rate, for every
  employment type (agency contracts bill overtime too). The week is the same week the
  overtime rule and the overtime flag use, and hours in other units' schedules count toward
  the 40, exactly as the flag counts them. The premium falls on the hours that cross 40 in
  date order, in whichever schedule they sit: a unit pays the premium only on its own shifts.
- **Split.** Total = straight time + overtime premium (the extra half). Also reported: dollars
  by pay type (regular staff, per-diem, agency), dollars by role, overtime hours.
- **Unknown rates.** Hours worked by staff with no rate are not costed. Every result carries
  how many staff and hours were left out, and every screen that shows a dollar figure shows
  that note when the number is above zero ("3 staff have no hourly rate: 108 h not costed").
- **Coherence gate (a test).** For any schedule, an assignment has overtime premium hours above
  zero exactly when its stored overtime flag is set; the cost of a schedule is the same number
  on every screen that shows it.

## 5. Where it shows

- **Staff.** "Hourly rate ($)" on the staff form and in the staff detail; the Staff sheet of
  the import workbook gets an optional "Hourly Rate" column, and the export writes it. A
  "No rate" marker on the staff list for active staff without one.
- **Schedule page.** A "Labour cost" card: total, straight time, overtime premium, per-diem,
  agency, and the total by role, with the line "Estimate: base pay, with overtime at 1.5×
  over 40 hours in a Monday–Sunday week. Shift differentials and benefits are not included."
- **Schedule Variants.** Each card shows its estimated cost as generated and, for a variant that is offered,
  the difference from Balanced ("$1,240 less than Balanced"). A Cost variant that would cost
  more dollars than Balanced is not offered (when every assigned nurse has a rate).
- **Dashboard.** The current schedule's estimated cost, per unit and, in "All units", the sum.
- **Analytics.** The two "Coming soon" placeholders become real: a total labour cost card and a
  labour cost report by week, split into straight time, overtime premium, per-diem and agency.
- **Callout and open-shift candidates.** Each candidate shows what the shift would cost with
  her ("$504", or "$756, 12 h at overtime"). The order of candidates does not change.

## 6. Privacy

Rates and dollar figures are for managers. Nothing under `/my` or `/api/my` returns a rate or
a cost, and any route a signed-in nurse can call returns staff records without the rate. A test
walks those routes and fails if the word for the field appears in a response.

## 7. Sample rates in the demo workbook

Illustrative figures in the range of published Texas wage data (statewide averages are about
$43 an hour for RNs, $27 for LVNs and $16 to $17 for nursing assistants; rural hospitals sit a
little below). They are sample values, not a survey of critical access hospitals.

| Who                        | Sample rate                                                            |
| -------------------------- | ---------------------------------------------------------------------- |
| RN, full-time or part-time | $36 to $45 by competency level and years of service; ICU about $2 more |
| LVN                        | $24 to $29                                                             |
| CNA                        | $15 to $18                                                             |
| Float pool                 | the staff rate for the role plus $4 an hour                            |
| Per-diem                   | about 15% above the staff rate (no benefits)                           |
| Agency (bill rate)         | RN $85, CNA $38                                                        |

## 8. Coherence with what is already built

- No change to construction, repair, the sweeps, levelling or the order of choice. The
  fair-hours bounds, the role-mix tests and the two-unit tests must pass unchanged.
- The one change in variant choice is an extra condition on the Cost variant (section 5); it
  never offers a variant that would not have been offered, and it does nothing when rates are
  missing. It can withhold the Cost variant, and it can also make the choice fall to the other
  candidate: `chooseCandidate` keeps only the acceptable candidates, so when the better-scoring
  one costs more dollars than Balanced and the other does not, the other is offered.
- The existing cost score (a count of overtime, agency and float shifts) stays as the Cost
  variant's goal. Making the generator dollar-aware is a later decision for the founder.
- The schema gains one nullable column; an old database works after the usual schema push.

## 9. Calls made without the founder (overrule any)

1. Overtime at 1.5 times over 40 hours in a week (not the 8-and-80 rule some hospitals use).
2. Agency overtime also at 1.5 times the bill rate.
3. No shift differentials, on-call pay or benefits in the estimate; the screens say so.
4. No default rate by role; staff without a rate are left out and counted in a note.
5. Float pool nurses cost more through a higher personal rate (a $4 differential in the
   sample), not through a separate rule.
6. The generator does not optimise dollars; the Cost variant is only prevented from costing more.
7. Rates are hidden from the nurse portal entirely, a nurse's own rate included.
8. Costs are computed at today's rates when a screen is opened; nothing is stored per schedule.

Calls made since the first build (also overrulable):

9. On-call hours follow the overtime flag: they count toward a nurse's 40 hours, as they do for
   the badge, but an on-call shift is not costed.
10. The pay week for overtime is Monday to Sunday (the week the overtime rule and the flag use);
    many payrolls run Sunday to Saturday, and the estimate's line says which week it means.
11. American spelling on screen ("labor cost"), as the app's other screens use.
12. A variant's cost is as generated: the card costs the stored snapshot at today's rates and says
    so ("Estimated cost as generated"). When the active schedule has changed since (a call-out
    filled, a hand change), its card adds what the schedule costs now. An offered Cost variant that
    is dearer than Balanced at today's rates (rates typed after generation, another unit
    regenerated) says so and asks for a new generation.
13. After a hand change (a call-out logged or filled, an open shift filled, a manual assignment
    added or removed) the nurse's whole Monday-to-Sunday week in that schedule is re-flagged from
    the cost rule: a shift's stored overtime flag is set exactly when it has premium hours in
    `scheduleCost`. So the badge is on the shift that crosses 40 hours, which can be a later one
    than the one just added, and it always agrees with the dollars. Never from how the candidate
    was found. Swap approval is not re-flagged.

## 10. Left to the builder

File layout inside `src/lib/cost/`, the exact card layouts, number formatting (whole dollars
with thousands separators), and how the analytics report draws its weekly bars.
