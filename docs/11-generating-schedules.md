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
- **What to do about a named shortfall:** assign a nurse of that role by hand, bring in a per-diem or agency nurse, or cover the place with a higher license. Until every short shift is fixed, Publish reads **"Publish with N open gaps"** and asks for a reason; the reason is recorded in the audit trail.
- **An LVN or CNA can never be the charge nurse**, and the supervisor for a Level 2 nurse in ICU or ER must be an RN. The generator follows both rules.
- **Not changed in 1.13 (changed in 1.14, see below):** the three variants were built the same way and were often identical, and the generator did not aim a nurse's hours at her contract. It still does not build shift blocks.

---

## What changed in version 1.14: who gets the shifts

Since version 1.14 the generator aims each nurse's hours at her contract. Your nurses' contracts are the only thing it needs: the hours a nurse is hired for (her FTE) and any maximum hours per week you set for her.

**Who gets a place first, and why.** For every place on a shift the generator looks at the people who are allowed to work it and chooses in this order. The first steps are the same as before: it does not use overtime if someone can do it without, and it prefers the exact role for the place. (The Cost variant works differently for nurses beyond their contract; see "Who works beyond contract" below.) Then, among the people left:

1. On a Saturday or Sunday, nurses who are not exempt from weekends come first.
2. Nurses who are still **within their contract** come before nurses who are already at it. "Within contract" means the shift keeps her week at or under her contract hours (rounded up to a whole shift, never above 40 hours) and keeps her total for the schedule at or under her target.
3. Nurses who **prefer this kind of shift** (or have no preference) come before nurses who would rather not.
4. When a charge-qualified nurse is already on the shift, other nurses come before a second charge-qualified one, so charge nurses are spread over more shifts.

Each step only applies when it leaves someone to choose. **A preference never leaves a place empty**, never adds overtime and never brings in an agency nurse. Coverage always comes first. The charge place works the same way with one difference: first the variant's order for overtime and agency (see "Who works beyond contract" below), then within contract, then shift preference, then a Level 5 before a Level 4. So a Level 4 nurse who wants nights can be chosen for a night shift before a Level 5 nurse who wants days.

**A final pass shares the hours.** When the schedule is otherwise finished, the generator moves shifts from the nurse who has the most above her fair share to the nurse of the same role who has the most below it, as long as they differ by more than one shift and every rule still holds (rest hours, hour limits, charge and supervision, weekend exemption, no overtime, and nobody over her contract). A nurse's fair share is her contract hours for the schedule; if there is less work than contract hours, everyone falls short by the same fraction. Per-diem nurses and nurses of other units who hold shifts here give them up first.

**What this looks like.** On the demo hospital, regular nurses end up at about 83% to 94% of their contract hours, no one is on overtime, no per-diem or agency nurse is used, and shift-type preferences are met (the demo hospital is built so that every preference can be met). A nurse who is exempt from weekends has no weekend shift. Hours are only close to contract when the roster has enough people: if your regular staff cannot cover the shifts, some will be over and the generator will not leave places empty to keep them under.

**Generation takes a few seconds on the demo hospital.** Each of the two alternative schedules gets its own full run as well as the adjusted copy, and the step that moves weekend shifts between nurses stops as soon as no move helps (in the first build of version 1.14 it did not, and a run could take up to 45 seconds).

### How to read "Hours against contract"

On the schedule page, below the fairness flags, a collapsed section called **Hours against contract** lists each regular nurse of the unit with:

- **Contract**: her FTE over this schedule's dates, less approved leave, rounded to a whole shift.
- **Scheduled**: the hours she holds on this schedule (shifts cancelled, called out or swapped are not counted).
- **Difference**: scheduled minus contract, with a plus sign when she is above. A minus is a nurse working fewer hours than she is hired for.

The list is sorted with the biggest difference first. A difference of one shift or less is shown in grey: that is as close as whole shifts allow. Per-diem, agency and other-unit nurses are not listed. A large minus for everyone means the schedule needs fewer hours than your regular staff are hired for; a large plus for some nurses means your roster is short for these shifts.

---

## How to Generate a Schedule

1. Open any schedule (or create one via the Excel import flow). With several units, **New Schedule → All units** creates one for each; to generate them together see "Generating every unit for the same dates" below.
2. Click the **Generate Schedule** button at the top of the schedule page, under the schedule name.
3. You will be taken to the **Scenarios** page, which shows a progress bar and a three-step tracker — **Balanced → Fairness → Cost** — highlighting each variant as it is built. During the initial "Starting…" phase, the bar shows a continuous sweeping animation so you can see that generation has begun even before the first percentage appears.
4. Generation typically takes a few seconds for a 6-week schedule.
5. When complete, the schedule is immediately updated with the Balanced variant. The Scenarios page shows the two alternatives. Each one is either offered (with an Apply button) or says why it is not (see below).

> **Note:** Generating a new schedule replaces all existing assignments. If you have manual changes you want to keep, do not regenerate — use the assignment dialog to make individual edits instead.

---

## The Three Variants

Every generation run produces three schedules. Each one has its own goal:

| Variant                | What it aims for                                                                                                                                                                                  |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Balanced**           | A reasonable mix of fairness, cost and staff preferences. When nobody can work a shift without overtime, it asks a staff nurse for one extra shift before it books agency. Applied automatically. |
| **Fairness Optimized** | The lightest load on staff: weekends shared evenly, more preferences met, and nobody asked to work overtime while a per-diem or agency nurse can work. It may cost more.                          |
| **Cost Optimized**     | The lowest cost in dollars without cutting anyone's contract hours: every nurse first gets the hours she is hired for, then each extra shift goes to whoever costs least.                         |

The line under each card's title says the same in short: "Balances all priorities equally", "Even weekends, preferences met, no overtime asked while per-diem or agency can work", and "Contract hours first, then the cheapest person for every extra shift".

All three variants obey exactly the same hard rules. They differ only in who works a shift beyond the contracts, and in what counts as better.

### Who works beyond contract

In every variant a nurse who is still within her contract hours comes first. The variants differ only for a shift that no nurse within contract can take:

- **Balanced:** a nurse with no overtime first (a per-diem nurse counts), then a staff nurse on one extra shift (up to 48 hours that week), then an agency nurse.
- **Fairness Optimized:** an agency nurse with no overtime comes before asking a staff nurse for an extra shift.
- **Cost Optimized:** whoever costs least for that shift at her hourly rate: a lower-paid nurse's straight time before a higher-paid one's, a per-diem nurse before a dearer overtime shift, overtime before agency when it is cheaper. This works only when every nurse who could take the shift has an hourly rate; if one of them has none, that shift is filled the Balanced way. Rates are never guessed.

In all three, a nurse who is exempt from weekends is the last choice for a weekend shift.

When the Fairness Optimized schedule is built from the Balanced one, weekend exchanges that would add to the number of preferences not met are left out.

**Extra shifts are shared out.** When every nurse who could take a shift would go over 40 hours with it, the generator picks the one who has had the fewest weeks over 40 hours so far, then the one furthest below her own contract that week. So the same part-timer is not asked week after week. The charge nurse place is the exception: it goes to whoever can lead the shift, because spreading it left a shift without a charge nurse in testing.

**Overtime that a simple move removes is removed.** After the schedule is built, the generator looks at every overtime shift. If one of that nurse's shifts that week can go to another nurse of the same role who stays at 40 hours or under, it moves it. If that nurse is not free, it also tries a two-step move: a third nurse takes one of the second nurse's shifts, so the second nurse can take the overtime nurse's shift. Every move keeps every rule (rest, leave, availability, the 60-hour limit, charge and ICU supervision). Agency nurses are never used for this, and nobody exempt from weekends is put on a weekend. This check runs again at the very end, after the hours are shared out, until nothing more can be moved. Overtime that is left is overtime no such move can remove, for example a charge shift only one or two nurses can lead.

**Cost in dollars (since version 1.18).** Each variant's card shows what its schedule would cost: "Estimated cost as generated $12,480". "As generated" means the figure is for the schedule as the variant was built, worked out at today's rates (so it changes if you change a rate). If you have changed the schedule since (for example a call-out was filled by agency), the card that is marked "active" adds a second line with what the schedule costs now: "The schedule now costs $12,960 (it has changed since it was generated)." The dollar difference from Balanced is part of the "Compared with Balanced" sentence described below ("$1,240 less", "$1,240 more", or "same cost" when it rounds to $0). The figure comes from each person's hourly rate (base pay plus overtime only, with the note "Estimate: base pay, with overtime at 1.5× over 40 hours in a Monday–Sunday week. Shift differentials and benefits are not included."). Staff with no rate are left out and the card says how many ("N staff have no hourly rate: H h not costed.").

- **The Cost variant is judged in dollars.** It is offered when it costs at least $50 less than Balanced, whatever its overtime or agency (it may use more overtime when that is cheaper; the card says so). This needs an hourly rate for every nurse on both schedules; when some rates are missing it is judged as before, on overtime and agency shifts. The check is made when the schedule is generated, at the rates of that moment. If you type rates afterwards (the usual order when you import first), or another unit is generated, an offered Cost variant can turn out to cost more than Balanced; its card then says "It costs more than Balanced at today's rates. Generate again to re-check." Generate again and the check is made with the new rates.
- **Hourly rates change only the Cost schedule.** The Balanced and Fairness Optimized schedules are the same with or without rates.
- **Why Cost often has nothing to offer.** Paid hours are fixed by the places your units must fill and by your nurses' contracts. Cost never cuts a nurse's contract hours, so the money it can move is the overtime and agency premium, and who works the extra shifts beyond contracts (for example a part-time nurse at her own rate instead of a dearer per-diem nurse). On a fully staffed roster there is no premium and few extra shifts, and Cost usually has nothing cheaper to offer.

Each offered variant's card says either "Full coverage achieved." or what is not covered: how many shifts are short of a required role, how many shifts that need a charge nurse have none, and how many ICU or ER shifts have no RN who can supervise, for example "5 shift(s) short of a required role; 10 shift(s) without a charge nurse." "Full coverage achieved." means all three are complete. The generator fills each shift by role, so a shift is only short when nobody on the roster could fill a place. The warning and the Schedule page name the role that is short.

**Agency shifts are checked again near the end.** The generator uses an agency nurse only as a last resort. Later steps move shifts between nurses, and can move an agency booking to another day, so by the end someone cheaper may be free: a staff nurse under her contract hours, or a per-diem nurse who offered that day. Before the final pass, every agency shift is looked at again and given to such a nurse when the generator would have chosen her over the agency nurse in the first place: she would not go over 48 hours that week (one extra shift at most), every rule still holds (leave, rest, availability, the 60-hour limit, charge and ICU supervision), and she is not, for example, a weekend-exempt nurse on a weekend. In the Cost variant, when everyone involved has an hourly rate, the 48-hour limit does not apply and the cheaper person keeps the shift. The overtime check that runs with the final pass also looks at every agency shift: when a staff or per-diem nurse can take it without going over 40 hours, directly or after another nurse takes one of her shifts that week, the agency shift goes to her.

**What "weekend fairness" means.** The Weekend fairness bar on a variant card measures how evenly weekends are shared among your regular staff (full-time, part-time and float). For each nurse it looks at what share of her own shifts fall on a weekend, so a part-timer who works fewer shifts is expected to work fewer weekends, and a nurse who was on leave is judged on the shifts she worked. Per-diem and agency nurses are left out: they work a handful of shifts by design. 100% means every regular nurse has the same weekend share. The generator's weekend-balancing step works toward the same thing, in every variant: it moves weekend shifts from nurses with a high weekend share to nurses with a low one, and never gives weekend shifts to per-diem or agency nurses to do it.

**Balanced takes what is free.** When the Balanced schedule is built, the scheduler looks once more for exchanges of a weekend shift and a weekday shift between two regular nurses that share weekends more evenly and cost nothing: everybody keeps exactly the paid hours she had, nobody gets more overtime, every shift keeps its staffing, its charge nurse and its supervisor, and no more preferences are missed in total than before. Those it finds are part of Balanced. So Balanced is already as even on weekends as it can be without a price.

**How the Fairness and Cost variants are built:** Each one is tried two ways and the better result is kept.

- **Its own run:** a complete new schedule built with that variant's priorities (its own weights, its own order for who works beyond contract, and its own random start).
- **An adjusted copy of Balanced:** Fairness runs the weekend-balancing step on a copy of Balanced, removes overtime a move can remove, then gives any staff overtime that is not a charge shift to an agency nurse who can take it without overtime. Cost runs an overtime reduction step and the weekend step, then removes overtime a move can remove, using hourly rates. Both then get the same last steps as every schedule: the agency check and the final pass that shares hours by contract (with the overtime check in turn).

**When a variant is offered.** A try only counts when it fills at least as many places as Balanced, covers at least as many shifts with a valid charge nurse, and as many ICU or ER shifts with an RN who can supervise. Then each variant is judged on its own goal:

- **Cost Optimized** is offered when it costs at least $50 less than Balanced (see above).
- **Fairness Optimized** is offered when it is kinder to staff on at least one of three things and worse on none: fewer overtime shifts for staff (agency nurses do not count), weekends shared more evenly (by at least half a point out of a hundred), or fewer preferences not met (counted, with no margin: one fewer is kinder, one more is worse). So a Fairness card is offered only when it misses no more preferences than Balanced, and the "Preferences not met" count on its card is never higher than Balanced's. It may cost more or use more agency; the card says so. Of two schedules that qualify, Fairness keeps the one with fewer overtime shifts for staff, then fewer preferences not met, then the more even weekends.

If both tries qualify, Cost keeps the cheaper one, and Fairness the one with fewer staff overtime shifts, then the one with fewer preferences not met, then the one with the more even weekends. A small change that makes a better schedule is still a better schedule, so it is offered however few assignments it changes.

**What the page can say.**

- **An offered variant** shows its description, then **"Changes N of M assignments compared with Balanced."** and an Apply button. M is how many assignments Balanced has; N is how many of the variant's assignments are not in Balanced (a nurse on a shift she does not hold in Balanced). A small N is fine: it means the variant is Balanced with a few well-chosen changes that make it better on that goal. Under that line, **"See the N changes"** opens the list: each changed shift with who works it in the variant instead of whom in Balanced, so you can see exactly where the N changes are.
- **A Fairness variant that is not offered** is one line under the cards, not a card: **"Fairness check: No kinder schedule was found: none had less staff overtime, more even weekends or more preferences met without being worse on another."** Since Balanced takes the weekend exchanges that cost nothing itself, this is what you will usually see. (A schedule generated before this change keeps the card it had.)
- **A Cost variant that is not offered** is not a card. One line under the cards says **"Cost check:"** and why: "No overtime or agency to remove, and no schedule at least $50 cheaper was found." (Balanced has no overtime or agency premium), "The only overtime left is on charge shifts, and no schedule at least $50 cheaper was found." (the only overtime is on charge shifts), or "No schedule at least $50 cheaper was found." (there was a premium, but no schedule was $50 cheaper). Each says only what was checked: a schedule another variant shows can still be cheaper by less than $50, or cheaper with a different kind of change.
- **When neither is offered**, one line above the cards says: **"This roster covers the schedule one way. There is nothing cheaper or kinder to choose."**
- **Variants generated before version 1.22** are shown as they were: a variant that was not offered says "No better schedule was found for this goal." and stays a card. Generate again to see the new wording.
- **The coverage sentence.** An offered card ends with "Full coverage achieved." or what is not covered: shifts short of a required role, shifts without a charge nurse, ICU or ER shifts without an RN supervisor. The Fairness and Cost cards no longer repeat a first sentence of their own: the line under the title says what each one does.

**On the demo hospital.** The default sample has a little more contract time than its shifts need, so it needs no overtime, per-diem or agency. Balanced already holds the weekend exchanges that cost nothing, so in testing both other variants showed as their check line: "Fairness check: No kinder schedule was found: none had less staff overtime, more even weekends or more preferences met without being worse on another." and "Cost check: No overtime or agency to remove, and no schedule at least $50 cheaper was found." (Before version 1.22.0's change of 6 December 2026, Fairness was offered here at the same cost with weekends shared more evenly; those exchanges are now in Balanced.)

**The short-staffed sample.** To see a variant differ, start from an empty hospital and download **"Short-staffed sample (two RN vacancies)"** on the Import / Export page (see "Import / Export" in the Using the App guide). It is the same hospital without two full-time Med-Surg RNs. Per-diem nurses fill the gap without overtime. On a six-week Med-Surg schedule in testing: Balanced $138,594 with 30 preferences not met and weekend fairness 81%; Fairness shows as its check line (nothing kinder than Balanced was found); Cost is offered at $282 less, with 6 per-diem shifts instead of 11, 45 preferences not met and weekend fairness 79% instead of 81%. The differences are small because paid hours barely change; that is what to expect on a real roster too.

**What a card leads with (since version 1.19).** Each card starts with plain counts for its schedule, not percentages:

- **"Overtime shifts N · Agency shifts N · Float shifts N · Preferences not met N"**. The float part is shown only when the stored variant records float use; a variant stored before that was recorded shows no float count at all, rather than a "0" that would claim to be known. "Preferences not met" counts every shift that does not match what a nurse asked for: her preferred shift type, a preferred day off, or a weekend she asked to avoid.
- **"Weekend shifts per regular staff member: 2–5"** (the fewest and the most weekend shifts any regular staff member holds; one number when they are equal). Regular staff are full-time, part-time and float staff; per-diem and agency staff, and anyone exempt from weekends, are left out, and only this schedule is counted. The Weekend fairness percentage measures something else (each nurse's weekend share, her shifts in other units included), so the two can move differently: weekend shifts can change between nurses with the same fewest and most.
- **An offered variant adds one sentence**, **"Compared with Balanced: ..."**, with the parts that differ. The order follows the card's goal. On a Cost card: dollars, agency shifts, overtime shifts, float shifts, weekend, preferences. For example: "Compared with Balanced: $282 less; weekend fairness 81% instead of 79%; 14 fewer preferences met." On a Fairness card the sentence starts with what it was offered for: weekend, preferences, overtime shifts, agency shifts, float shifts, and the cost last. For example: "Compared with Balanced: weekend fairness 90% instead of 86%; 2 more preferences met; $15 more." The weekend part is the Weekend fairness percentage from the score bars, "weekend fairness 90% instead of 86%". When the two percentages are equal, it reads as the spread instead: "weekend spread 2–4 instead of 1–5". Float shifts appear only when both schedules record float use. Parts that did not change are left out. **Dollars** appear only when every nurse on both schedules has an hourly rate; a difference that rounds to $0 reads **"same cost"** (and only when something else differs). When the fewest and the most weekend shifts are the same but weekend shifts moved between people, the sentence says so: "weekend shifts change for 4 people (spread still 1–7)". When nothing differs at all it reads **"Same overtime, agency and weekend shifts as Balanced."** (Fairness often changes who works which shift without changing the counts.)
- **What "as generated" means.** The overtime count is the flag stored with the variant when it was generated. The agency count and who is exempt from weekends come from today's staff records (a nurse whose employment type or exemption changed since then counts by her record now). Dollars are at today's hourly rates. Nothing is re-planned: a hand change made since generation is in none of the counts.
- **The five score bars and the Overall percentage** are in a collapsed **"Score details"** below the estimated cost on each card: Coverage, Weekend fairness, Cost, Preferences met and Skill Mix. The Apply and Reject buttons stay visible. The Cost bar divides overtime and agency by four times every assignment, so on a six-week Med-Surg schedule of 378 assignments one overtime shift moves it about 0.07 of a point and one agency shift about 0.26: real savings can round to the same percentage. That is why the counts and dollars lead.

**What the Weekend fairness percentage counts.** It shows how evenly weekends are shared among regular staff, in proportion to the shifts each one works (see "What weekend fairness means" above). Per-diem and agency staff, and anyone exempt from weekends, are left out, and it counts weekend shifts, not whole weekends.

All variants also apply a **capacity-spreading preference**: when two staff members are otherwise equally suitable for a shift, the one who has worked fewer hours that week is preferred. This mirrors what a charge nurse naturally does when filling a gap ("who has the most availability this week?") and reduces the chance of one nurse accumulating overtime while another is underused.

### Applying an Alternative Variant

If you prefer the Fairness or Cost variant over the default Balanced one:

1. Go to the **Scenarios** page for your schedule.
2. Find the variant you want (titled "Fairness Optimized" or "Cost Optimized").
3. Click **Apply**. This replaces the current assignments with the scenario's roster.
4. The schedule page refreshes automatically.

You can switch between variants at any time — including switching back to a variant you applied earlier and then moved away from. Every non-active variant that is offered shows an **Apply** button, whether it was previously applied or rejected. A variant that is not offered holds Balanced's schedule and has no Apply button.

---

## Reading the Violations Report

After generation (or after any manual edits), the schedule page shows a summary of violations above the grid.

### Hard Violations — Must Fix

Shown in **red**. These represent situations that are unsafe or non-compliant — for example, a shift with too few staff, or a charge nurse requirement that could not be met. A rule that protects a nurse must be fixed before the schedule is published; open staffing gaps can be published with a recorded reason.

> **Publish is blocked while a rule that protects a nurse is broken.** If the schedule breaks one (rest between shifts, 60 hours, overlapping shifts, approved leave, competency, days in a row, per-diem availability, unit training, on-call limits), the Publish button shows a lock icon and displays how many issues must be fixed first. If the only problems are open staffing gaps (too few staff, no charge nurse, no supervisor for a Level 2 nurse, over the patient-to-nurse ratio), the button reads "Publish with N open gaps" and asks for a reason, which is recorded in the audit trail.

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

A small number of soft violations is normal and unavoidable — especially preference mismatches on ICU shifts where competency requirements limit which staff can work. If the count is high, consider applying the Fairness Optimized variant or manually swapping the most-affected staff members.

### Viewing Violations for a Specific Shift

Click any shift cell in the grid to open the violations detail panel for that shift. Violations are grouped into two sections:

- **Hard Rule Violations (red)** — issues to resolve before publishing: a rule that protects a nurse must be fixed; an open staffing gap (too few staff, a missing charge nurse) can be published with a recorded reason.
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

## Generating every unit for the same dates

The quickest way to schedule a hospital with more than one unit: on the **New Schedule** screen choose **All units** (one schedule per unit, same dates), then open one of the schedules and press **Generate all units for these dates**. The same button is on the Schedule Variants page, next to Generate Schedule. It appears only when drafts of two or more units have exactly the same start and end dates. If a unit has two drafts for those dates, the one you started from (for its own unit) or the newest (for the others) is generated, and the other draft is left as it is. If any unit already has assignments, the app first asks "Generate all units for these dates?" and lists each schedule with its assignments, because the run replaces them, hand changes and applied variants included. If it cannot find out what would be replaced it starts nothing: "Could not check what would be replaced. Try again."

- **The units are generated one after the other, the tightest first.** A unit is tight when the hours its shifts need are close to the contract hours of the regular staff trained for it. On the demo hospital Med-Surg (about 90%) goes before ICU (about 78%). Each unit is built around the nurses the earlier units already hold, so the first unit gets the first pick of a nurse who works in two units. For example, a float nurse trained for both gets most of her hours from whichever unit is generated first. The order is the app's call, not a setting.
- **Published schedules are never regenerated.** Their shifts count as fixed for the drafts. A draft with different dates is left alone.
- **If one unit fails, the others still finish.** The list on the Schedule Variants page (it is also shown when you start the run from the schedule page, even if it has already finished) shows each unit with its progress and result, says which failed and why, and has a **View ... variants** link for each one that finished. A unit with no staff or no shifts is skipped and the list says why ("ICU has no staff who can work there."); the other units still run. If the server was restarted during a run, the unit shows "Not finished: the server restarted during generation. Generate again." and you can generate again.
- **A unit's other variants are older than the later units.** For each unit that finished before the last one did, the page says: "Its other variants were made before the later units were generated; applying one re-checks it against them." Applying one tells you if it clashes with a later unit's shifts.
- **One generation at a time.** If another generation is running, yours reads "Waiting for another generation to finish" and starts when it is done. It checks again before it starts: if its schedule was published or archived while it waited, it does not run and says why ("Not generated: the schedule was published while this job was waiting."). A unit that already has a generation queued or running is not started a second time.
- **A schedule being generated is locked against changes.** Until it finishes, adding or removing a person, logging a callout, filling a callout or an open shift, approving a shift swap, approving leave that would cancel one of its shifts, applying a variant, and publishing, unpublishing or archiving are refused with "A schedule is being generated for this unit. Try again when it finishes." The schedule page says "This schedule is being generated. Changes are paused until it finishes." You can still rename it, and deny a leave request.
- On the demo hospital each unit takes a few seconds.

You can also generate one unit alone with **Generate Schedule**, as before.

## Generating a second unit

You can generate Med-Surg and ICU for the same dates, together (see above) or one at a time in either order. Each schedule works around the other:

- A nurse who works in both units is never on two shifts that overlap, always has 10 hours' rest between a shift in one unit and the next in the other, and never goes over 60 hours in 7 days across both. This also holds across the edge of the schedule: a schedule that ends on a Sunday and another that starts on the Monday are checked against each other.
- Generating one unit again does not move, swap or remove the other unit's assignments. It works around them.
- A nurse is placed only in her home unit or a unit she is cross-trained for. A cross-trained nurse is used outside her home unit only when that unit's own staff cannot fill a place.
- The **Hours against contract** list takes the hours a nurse already works in other units off her contract figure, and says so next to her name, for example "12 h in other units".
- A nurse with **no home unit** (float pool) belongs only to the units you ticked under Cross-Trained Units. In a unit she is not trained for she has no contract hours, is not in that unit's Hours against contract list and does not change what the unit's own nurses are aimed at.
- **Overtime counts the other unit's hours.** If a nurse already works 36 hours in the other unit this week, her first shift here that week is marked **OT**, and the generator can hand that shift to someone who is under 40 hours. The reason lines say where the hours are, for example "working ICU Day Shift" or "insufficient rest ... after working ICU Night Shift on 2026-03-03".
- Only draft and published schedules of the other unit count. Archive an old draft you no longer want counted. If the other unit has two drafts for the same dates, both count.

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
- **"RN: not trained for ICU"** means the nurses who could have filled the place are not trained for that unit: the unit is neither their home unit nor in their Cross-Trained Units. Tick the unit on the Staff page for a nurse who is trained, or bring in an agency nurse.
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
On ICU and ER shifts, competency requirements mean only a subset of staff are eligible. When the eligible pool is small, some nurses will inevitably be assigned to shifts that don't match their preferences. From version 1.14 the generator already puts nurses on the shift type they prefer whenever it can without leaving a place empty or adding overtime, so what is left is mostly what the rules force.

**Can I mix auto-generated and manual assignments?**
Yes. After generation, you can open any shift and add, remove, or change assignments individually. Those changes are preserved unless you regenerate.

**Will I get the same schedule if I generate again?**
No. The Balanced variant uses a different random seed on each run, so the result will vary slightly even with the same staff and shift data. This is intentional — it lets you generate a few alternatives and pick the best one. The Fairness-Optimized and Cost-Optimized variants each have their own random start (drawn after Balanced's, so Balanced for a given start does not change). Every run is recorded in the audit log with its seed value, so any specific result can be reproduced exactly by the development team if needed.

---

_Last Updated: November 2026, v1.22.0_
