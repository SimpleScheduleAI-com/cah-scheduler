# Notes for the founder

Things that need a decision or an action outside the code. Newest first.

## 2026-11-16 — Dollars: labor cost from hourly rates (v1.18.0)

Built overnight on your standing instruction ("go for dollars; whatever is
realistic"). Every call below was made without you; each is one line you can
overrule.

- **A call you can overrule: overtime is 1.5 times over 40 hours in a week**, not
  the "8 a day and 80 in two weeks" rule some hospitals use.
- **A call you can overrule: agency overtime is also 1.5 times the bill rate.**
- **A call you can overrule: no shift differentials, on-call pay or benefits in the
  estimate.** The screens say "Estimate: base pay, with overtime at 1.5× over 40
  hours in a Monday–Sunday week. Shift differentials and benefits are not
  included."
- **A call you can overrule: on-call hours count toward the 40 (as they do for the
  overtime badge), but an on-call shift itself is not costed.**
- **A call you can overrule: no default rate by role.** Staff without a rate are
  left out of the figures and counted in a note ("3 staff have no hourly rate: 108
  h not costed."); the app never guesses.
- **A call you can overrule: float-pool nurses cost more through a higher personal
  rate** (a $4 difference in the sample), not through a separate rule.
- **A call you can overrule: the generator does not optimize dollars.** It still
  picks by fair hours first, with overtime, per-diem and agency as a last resort.
  The Cost variant is only prevented from costing more dollars than Balanced.
- **A call you can overrule: a nurse never sees a rate, her own included.** This
  holds only with full sign-in. With sign-in off, or in the demo setting
  (`AUTH_SCOPE=nurse_only`), anyone who opens the site sees every rate, and the
  exported workbook carries them: no real rates in those modes.
- **A call you can overrule: costs are worked out when a screen is opened**, from
  today's assignments and rates; nothing is saved per schedule, so a figure moves
  when a rate moves.
- **A call you can overrule: on-screen spelling is American** ("labor cost"), as
  the app's other screens are.
- **Three questions for you** (answers change what the estimate means):
  1. **Which week does overtime follow?** The estimate counts overtime in a Monday
     to Sunday week. Many payrolls run Sunday to Saturday, and some hospitals use
     the "8 a day and 80 in two weeks" rule. Ask a prospect which one they pay by.
  2. **Rates are per person only.** A manager sees no dollars until she has entered
     about 40 rates. A fallback by role (an average rate used until a person's own
     is entered) is possible later; today the app never guesses.
  3. **The generator does not optimize dollars.** On the sample, no Cost variant is
     ever offered (the sample has no overtime or agency to save). Whether the
     generator should pick by dollars is your decision.
- **The sample rates are illustrative**, in the range of published Texas wage data
  (RNs from $36, LVNs from $24, CNAs from $15, agency RN $85); they are not a
  survey of critical access hospitals. Check them before a prospect with real
  numbers sees the demo.
- Not merged and not deployed: Stage 1's five plans and this one are on the branch
  `stage1/truth-first`; nothing of them is released yet.

## 2026-11-16 — Generate all units (v1.17.0)

- **A call you can overrule: the tightest unit is generated first.** When you
  press "Generate all units for these dates", the app builds the units one after
  the other, the unit with the least room first. "Least room" means the weekly
  hours its shifts need compared with the contract hours of the regular nurses
  trained for it; on the demo that is Med-Surg (about 90%), then ICU (about 78%).
  The reason: the tight unit gets the first pick of a nurse who works in two
  units, and the roomier unit fills what is left. The effect is real for a float
  nurse. In a test, Kevin Turner (Med-Surg, also trained for ICU) got 180 hours
  in Med-Surg and 12 in ICU when Med-Surg ran first, and 132 hours in ICU and 60
  in Med-Surg when ICU ran first. If you would rather the manager picks the order,
  or the biggest unit goes first, say so and it is a small change. The measure
  ignores the role mix and counts a nurse trained for two units fully in each,
  so a unit short of RNs but long on CNAs can look slack.
- Not merged and not deployed: Stage 1's five plans are all on the branch
  `stage1/truth-first`; nothing of Stage 1 is released yet.

## 2026-11-16 — Units aware of each other (v1.16.0)

- Website and sales copy that says "22 rules" should say 23 (14 compliance + 9
  fairness). The new rule is Unit Qualification: a nurse works only in her home
  unit or a unit she is cross-trained for.
- A float-pool nurse must have her units ticked under Cross-Trained Units;
  "float pool" no longer means "any unit". Tell customers who import a roster
  with float nurses: a nurse with no home unit and no cross-trained unit cannot
  be scheduled anywhere, and the import warns about her row.
