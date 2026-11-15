# Generating Schedules

This guide explains how to use the automatic schedule generator, understand the three schedule variants it produces, and read the violations report so you can fix any issues.

---

## What Is Auto-Generation?

Instead of manually assigning each nurse to each shift one by one, the scheduler can build a complete roster automatically. You click one button, wait a few seconds, and a full 6-week schedule appears — filled using the same hard rules and staff preferences the system always enforces.

Auto-generation does **not** guess or take shortcuts. Every assignment it makes passes all the same hard rules you'd apply manually: rest hours, weekly hour limits, competency requirements, leave periods, and more. If a slot genuinely cannot be filled without breaking a rule, it is left empty and flagged for your attention.

---

## What changed in version 1.13

The scheduler counts staffing **by role**, and since version 1.13 the generator fills shifts by role too. Your staffing grid says how many RNs, LVNs and CNAs each shift needs. The generator fills the RN places first, then the LVN places, then the CNA places, then any places that can be filled by anyone. A few things to know:

- **A lower license never fills a higher place.** The generator will not put a CNA in an RN place or an LVN in an RN place.
- **"Covered by a higher license" is normal.** An RN can fill an LVN or CNA place, and an LVN can fill a CNA place. The generator does this when it avoids an empty place, or when it avoids overtime. For example, a CNA place may go to an RN who has hours left, instead of a CNA who would run into overtime. The shift shows a small grey note, not a problem.
- **"Short 1 RN" means nobody could fill that place.** The warning after generating names the shift and the role, for example "2026-11-16 night (ICU): short 2 RN". It means no one on your roster who is allowed to work that shift could take the RN place without breaking a hard rule (leave, rest hours, hour limits and so on). The Schedule page shows the same shift as short.
- **What to do about a named shortfall:** assign a nurse of that role by hand, bring in a per-diem or agency nurse, or cover the place with a higher license. **Publish stays locked** until every short shift is fixed.
- **An LVN or CNA can never be the charge nurse**, and the supervisor for a Level 2 nurse in ICU or ER must be an RN. The generator follows both rules.
- **Not changed in 1.13:** the three variants are still built the same way and are often identical. The generator does not aim a nurse's hours at her contract, and it does not build shift blocks.

---

## How to Generate a Schedule

1. Open any schedule (or create one via the Excel import flow).
2. Click the **Generate Schedule** button in the top-right corner of the schedule page.
3. You will be taken to the **Scenarios** page, which shows a progress bar and a three-step tracker — **Balanced → Fairness → Cost** — highlighting each variant as it is built. During the initial "Starting…" phase, the bar shows a continuous sweeping animation so you can see that generation has begun even before the first percentage appears.
4. Generation typically takes 5–15 seconds for a 6-week schedule.
5. When complete, the schedule is immediately updated with the Balanced variant, and two alternative scenarios appear on the Scenarios page.

> **Note:** Generating a new schedule replaces all existing assignments. If you have manual changes you want to keep, do not regenerate — use the assignment dialog to make individual edits instead.

---

## The Three Variants

Every generation run produces three independent schedules, each optimised for a different priority:

| Variant                | What it optimises for                                                                                                                                                 |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Balanced**           | A reasonable mix of fairness, cost, and staff preferences. Overtime avoidance takes priority over preference matching. This is applied to the schedule automatically. |
| **Fairness-Optimized** | Redistributes weekend shifts as evenly as possible across all staff. Guaranteed to have equal or better weekend equity than the Balanced variant.                     |
| **Cost-Optimized**     | Minimises overtime and float assignments. Guaranteed to have equal or fewer overtime assignments than the Balanced variant.                                           |

All three variants obey exactly the same hard rules — only their _preferences and trade-offs_ differ.

Each variant's card says either "Full coverage achieved." or how many shifts are short of a required role, for example "5 shift(s) short of a required role." The generator fills each shift by role, so a shift is only short when nobody on the roster could fill a place. The warning and the Schedule page name the role that is short.

**How the Fairness and Cost variants are built:** Both start from the same optimised base schedule as Balanced, then apply additional improvement passes:

- **Fairness-Optimized** runs a _weekend redistribution sweep_ — it identifies nurses who are carrying significantly more weekend shifts than others (or who have long consecutive-weekend streaks) and swaps those shifts with nurses who have fewer weekends. The sweep continues until no further improvement is possible.
- **Cost-Optimized** runs an _overtime reduction sweep_ followed by a weekend redistribution sweep — it first swaps out assignments that would trigger overtime pay, then balances weekends. Both sweeps are deterministic, so the Cost variant is fully reproducible from the same Balanced output.

All variants also apply a **capacity-spreading preference**: when two staff members are otherwise equally suitable for a shift, the one who has worked fewer hours that week is preferred. This mirrors what a charge nurse naturally does when filling a gap ("who has the most availability this week?") and reduces the chance of one nurse accumulating overtime while another is underused.

### Applying an Alternative Variant

If you prefer the Fairness or Cost variant over the default Balanced one:

1. Go to the **Scenarios** page for your schedule.
2. Find the variant you want (labelled "Fair" or "Cost").
3. Click **Apply**. This replaces the current assignments with the scenario's roster.
4. The schedule page refreshes automatically.

You can switch between variants at any time — including switching back to a variant you applied earlier and then moved away from. Every non-active scenario shows an **Apply** button, regardless of whether it was previously applied or rejected.

---

## Reading the Violations Report

After generation (or after any manual edits), the schedule page shows a summary of violations above the grid.

### Hard Violations — Must Fix

Shown in **red**. These represent situations that are unsafe or non-compliant — for example, a shift with too few staff, or a charge nurse requirement that could not be met. The schedule should not be published with any hard violations outstanding.

> **Publish is blocked until violations are resolved.** If the schedule has any hard violations, the Publish button shows a lock icon and displays the violation count below it. All hard violations must be fixed before the schedule can be published.

- Each red entry shows the rule that was broken and how many shifts are affected.
- Click any **red-bordered shift** in the grid to open the assignment dialog and fix it manually.

### Soft Violations — Schedule Quality

Shown in **yellow**. These are not rule breaches but indicate that the schedule is not ideal — for example, a nurse is working a shift type they prefer to avoid, or someone has more weekend shifts than required.

The soft violations panel shows two breakdowns:

**By rule** — which optimisation rules fired and how many times. Common ones include:

- _Preference Match_ — staff assigned to a shift type, day, or weekend they prefer to avoid
- _Weekend Fairness_ — a staff member has more weekend shifts than their required count
- _Overtime_ — a nurse's hours exceed their FTE target for the week

**Affected staff** — every nurse who has at least one soft violation, sorted by how many they have. This tells you at a glance who is most impacted. For example:

```
Alice Smith    8 violations
  Preference Match · Weekend Fairness

Bob Jones      3 violations
  Overtime
```

A small number of soft violations is normal and unavoidable — especially preference mismatches on ICU shifts where competency requirements limit which staff can work. If the count is high, consider regenerating with the Fairness-Optimized variant or manually swapping the most-affected staff members.

### Viewing Violations for a Specific Shift

Click any shift cell in the grid to open the violations detail panel for that shift. Violations are grouped into two sections:

- **Hard Rule Violations (red)** — issues that must be resolved before the schedule is safe to publish, such as too few staff or a missing charge nurse.
- **Soft Rule Violations (yellow)** — preference and fairness penalties for this shift. This includes both shift-specific issues (such as a nurse assigned to a shift type they prefer to avoid) and schedule-wide patterns (such as overtime or consecutive weekends). Schedule-wide items are marked with a **Schedule-wide** badge so you know the issue spans more than just this shift.

---

## Automatic Hard-Violation Repair

After the initial schedule is built, the system runs an automatic repair pass before finalising the roster. This pass looks for any remaining hard violations — missing charge nurse, missing Level 4+ ICU supervisor, understaffed slots — and attempts to resolve each one without manager involvement.

What it tries depends on the kind of problem.

**A missing charge nurse or ICU/ER supervisor** gets two approaches, in order:

1. **Direct assignment** — find an eligible staff member not yet on the affected shift and assign them. This catches cases where the initial build was overly cautious about "saving" a nurse for a later shift that turned out not to need them.

2. **Staff swap** — move a Level 4+ nurse from a lower-priority shift to the critical slot, then back-fill the vacated slot with any eligible nurse. Moving the nurse changes their weekly hour totals, which can bring them within the 60-hour rolling limit for the critical shift even if they appeared ineligible before.

**A short place** (for example a missing RN or CNA) gets Direct assignment first. If that finds no one and the place is an RN or LVN place, it then tries a **release**, described below. A short CNA place or any-role place gets Direct assignment only.

This process runs up to three times in sequence, because fixing one violation (adding a Level 4+ supervisor) can make other staff eligible for the same shift, which the next pass then fills.

The repair pass also fixes a shortfall in one role, such as a missing RN. For each short place it first tries to add someone who is not on the shift and can fill the place, preferring someone with no higher license than the place needs. If that fails for an RN or LVN place, it can move a person off another shift, but only when someone else can take over that other shift. (A short CNA place or any-role place is not tried this way.) The repair never opens a new gap to close an old one. A place it cannot fill stays in the warnings with the role named (see "What changed in version 1.13" above).

A hard violation is only left in the final schedule if the generator found nobody eligible for that place, given the rest of the schedule — for example, every charge-qualified nurse is on approved leave or at their hour limit. In that case the shift is flagged for manager review, and the warning says why each kind of place could not be filled.

---

## What Happens If a Shift Can't Be Filled?

If no eligible staff member exists for a slot — because everyone is on leave, on another shift, or at their hour limit — the system leaves the slot empty rather than breaking a hard rule. This is called an **understaffed shift**.

A shift that is short appears with a red border in the grid and shows what is missing, for example **"RN 1/2 · CNA 0/1"** with a red **"Short 1 RN, 1 CNA"** line (a shift with no staffing grid shows a plain count such as "0/3 staff", and its message gives the number of people missing rather than a role). The hard violations panel will list them under a "Minimum Staffing" entry; for a shift with a staffing grid the message names the missing role.

### How to Read a Warning Line

After generation, each unfilled shift is listed with what is short and why. For example:

`2026-11-16 night (ICU): short 2 RN — RN: would exceed 60h in 7 days (peak window currently 60h); RN: on approved leave`

- **"short 2 RN"** is the role that is still open on the schedule you were given. It is worked out from the finished schedule, so it matches the Schedule page.
- Each reason after the dash starts with the role it is about: "RN:", "LVN:", "CNA:" or "Any role:". It is what stopped the people who could have filled that place. Reasons such as "on approved leave", "insufficient rest" or "would exceed 60h in 7 days" are the same hard rules described elsewhere in this guide.
- **"RN: no staff of this role"** means nobody active on your roster is an RN. **"RN: no more staff of this role available"** means every RN you have is already on this shift.
- **"no eligible charge nurse"** or **"no RN Level 4+ supervisor"** is listed when the shift also lacks one of those.

Use the role and the reasons to decide the fix: wait for someone to return from leave, bring in a per-diem or agency nurse of that role, or cover the place with a higher license.

To fix an understaffed shift:

1. Click the shift in the grid.
2. The assignment dialog shows you which staff are eligible and any who were excluded (with the reason).
3. Assign a staff member manually, or consider whether on-call or per-diem staff can cover the gap.

### Reading the Assignment Dialog

The assignment dialog has three sections. **Currently Assigned** and **Available Staff** both show a detail line with scheduling context so you can make an informed decision about whether to add, remove, or swap someone.

#### Currently Assigned Staff

Each nurse already on this shift shows:

| Indicator                         | What it means                                                                                                                                                                                          |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Xh this week**                  | Total hours in the same week as this shift, _including_ this shift. Shown in amber if a part-time nurse is above their FTE target.                                                                     |
| **Xh FTE target**                 | Shown for part-time staff only. If their total is at or above this number, the text turns amber — they are working extra hours above their contracted level.                                           |
| **OT** (red badge)                | This nurse is working overtime this week — their total hours for the week exceed 40h. The badge appears on every shift that falls in the overtime zone, not just the first one to cross the threshold. |
| **Preference mismatches** (amber) | Shift type conflict, preferred day off, or weekend avoidance — same indicators as for available staff.                                                                                                 |

#### Available Staff

Each eligible staff member shows a detail line to help you make the right choice:

| Indicator                        | What it means                                                                                                                                                                      |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Xh this week**                 | Hours already worked in the same week as this shift. Lower is better — they have more capacity.                                                                                    |
| **Xh FTE target**                | Shown for part-time staff. If their weekly hours are already at or above this number, the text turns amber — they are working above their contracted hours even before this shift. |
| **Would OT** (red)               | Assigning this shift would push the person above 40 hours for the week, incurring overtime pay. Choose someone without this badge when possible.                                   |
| **Prefers [shift type]** (amber) | This person prefers a different shift type (e.g., prefers nights but this is a day shift).                                                                                         |
| **Prefers [day] off** (amber)    | This person listed this day as a preferred day off.                                                                                                                                |
| **Avoids weekends** (amber)      | This person prefers not to work weekends and this is a Saturday or Sunday shift.                                                                                                   |

Amber indicators are not blocking — the assignment is still allowed — but they flag that the assignment will generate a soft violation and may affect staff satisfaction.

---

## Charge Nurse Rules

A charge nurse is the senior nurse who takes clinical and administrative responsibility for a shift. The scheduler enforces strict rules:

- **Level 5** nurses are the primary charge nurses. Whenever possible, a Level 5 is assigned to the charge role.
- **Level 4** nurses can serve as a stand-in charge nurse when no Level 5 is available.
- **Level 1, 2, or 3** nurses can **never** be assigned as charge, even if their staff record has the charge-qualified flag set. The system ignores that flag for anyone below Level 4.
- **An LVN or CNA can never be charge**, whatever their level or charge-qualified setting. The charge nurse must be an RN.

If a shift requires a charge nurse but no RN at Level 4 or Level 5 is eligible (all are on leave, at their hour limit, etc.), the charge slot will be empty and a hard violation will be raised. A schedule made before version 1.12 that has an LVN or CNA marked as charge will now show that violation.

---

## Frequently Asked Questions

**Can I run generation more than once?**
Yes. Each run replaces the previous assignments and creates fresh scenarios. Previous scenarios are deleted.

**Does generation affect leave, callouts, or PRN availability?**
No. Generation reads those records and respects them as constraints, but it does not modify them.

**Why are there so many preference soft violations?**
On ICU and ER shifts, competency requirements mean only a subset of staff are eligible. When the eligible pool is small, some nurses will inevitably be assigned to shifts that don't match their preferences. The Fairness-Optimized variant may distribute these mismatches more evenly.

**Can I mix auto-generated and manual assignments?**
Yes. After generation, you can open any shift and add, remove, or change assignments individually. Those changes are preserved unless you regenerate.

**Will I get the same schedule if I generate again?**
No. The Balanced variant uses a different random seed on each run, so the result will vary slightly even with the same staff and shift data. This is intentional — it lets you generate a few alternatives and pick the best one. The Fairness-Optimized and Cost-Optimized variants are derived from the Balanced result using deterministic sweeps, so they are fully reproducible given the same Balanced output. Every run is recorded in the audit log with its seed value, so any specific result can be reproduced exactly by the development team if needed.

---

_Last Updated: November 2026 — v1.13.0_
