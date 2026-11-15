# Notes for the founder

Things that need a decision or an action outside the code. Newest first.

## 2026-11-16 — Units aware of each other (v1.16.0)

- Website and sales copy that says "22 rules" should say 23 (14 compliance + 9
  fairness). The new rule is Unit Qualification: a nurse works only in her home
  unit or a unit she is cross-trained for.
- A float-pool nurse must have her units ticked under Cross-Trained Units;
  "float pool" no longer means "any unit". Tell customers who import a roster
  with float nurses: a nurse with no home unit and no cross-trained unit cannot
  be scheduled anywhere, and the import warns about her row.
