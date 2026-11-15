# Notes for the founder

Things that need a decision or an action outside the code. Newest first.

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
