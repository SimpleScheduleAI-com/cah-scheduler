# Scheduling Rules

[← Back to Index](./README.md) | [← Previous: Understanding Shifts](./04-understanding-shifts.md) | [Next: Managing Requests →](./06-managing-requests.md)

---

## Why Do We Need Rules?

Without rules, scheduling would be chaotic:

- Everyone would request weekends off
- Inexperienced staff might work alone
- Nurses might work until they collapse
- Some people would get all the good shifts

**Rules create structure, safety, and fairness.**

---

## Two Types of Rules

The scheduler works with two fundamentally different types of rules:

### Hard Rules (Must NEVER Be Broken)

These are **absolute constraints**. The scheduler will not create a schedule that violates these. (One case to know about: if your roster does not have enough people of a role, for example too few RNs, a generated shift can still come out short of that role. The schedule names the role and you fix it by hand, or publish with a recorded reason. See rule 1 below.)

**Think of them as:** Laws. Non-negotiable. Safety-critical.

**Publishing:** a schedule can be published with open staffing gaps (a shift short of people, no charge nurse, no supervisor for a Level 2 nurse, over the patient-to-nurse ratio) only with a recorded reason. A rule that protects a nurse (rest, 60 hours, overlapping shifts, leave, competency, days in a row, per-diem availability, unit training, on-call limits) always has to be fixed first.

**Examples:**

- Nurses must have 10 hours rest between shifts
- Level 1 orientees must have a preceptor present
- Cannot work more than 60 hours in 7 days

### Soft Rules (Try to Honor, Can Be Violated)

These are **preferences**. The scheduler tries to satisfy them but can break them if necessary.

**Think of them as:** Guidelines. Ideals. Fairness goals.

**Examples:**

- Try to give people their preferred shift (day vs. night)
- Bring each regular nurse to within one weekend of her fair share by trading weekends, when a trade that keeps every rule exists and the finished schedule is no worse for it; the option card names anyone who still has fewer
- Minimize overtime

**The Difference:**

> **Hard Rule:** "Sarah CANNOT work Tuesday - she just worked a 12-hour shift ending at 7am Tuesday. She needs 10 hours rest."
> **Soft Rule:** "Sarah PREFERS not to work Tuesday - it's her daughter's birthday. We'll try to honor this, but if we're short-staffed, she may have to work."

---

## Hard Rules Explained

### 1. Minimum Staff Per Shift

**What it means:** Every shift must have the right number of RNs, LVNs and CNAs, not just the right number of people.

**Why it matters:** Understaffing puts patients at risk. Three people on a shift is not the same as two RNs, an LVN and a CNA.

**How it works:**

- Each unit has a staffing grid (the census tiers below) that says how many RNs, LVNs and CNAs a shift needs. Night shifts can have their own numbers (Rules → Census Bands, or the Night columns of the Excel sheet); where a night number is left blank, night shifts use the day number
- The nurse manager sets a **census tier** each day using the Census page — this directly determines the required staffing for that shift
- The unit minimum (set in unit settings) is a **floor**: if the staffing grid adds up to fewer people than the minimum, the extra places can be filled by anyone
- On-call shifts do not follow the staffing grid. They only need the number of people set for that on-call shift
- The schedule shows what is missing in plain words, for example **"Short 1 RN"**. That means the shift needs one more RN than it has. It does not matter how many other people are on the shift: five CNAs and no RN is still short an RN

**A higher license can cover a lower place.** An RN can fill a place meant for an LVN or a CNA, and an LVN can fill a place meant for a CNA. It never works the other way: a CNA cannot fill an LVN place, and an LVN cannot fill an RN place. When a higher license fills a lower place, the schedule shows a small grey note. It is not a problem, just good to know.

**Publishing:** a shift that is short in any role is an open staffing gap. You can fix it, or publish the schedule as it is with a recorded reason (the button reads "Publish with N open gaps"; the reason is kept in the audit trail). The same goes for a shift with no charge nurse, a Level 2 nurse with no supervisor and a shift over its patient-to-nurse ratio.

**Note on automatic generation:** the generator fills each shift by role. It fills the RN places first, then the LVN places, then the CNA places, and it never puts a lower license in a higher place. If it uses a higher license in a lower place, the shift shows the small grey note. If nobody on your roster can fill a place, the shift shows "Short 1 RN" (or the role that is missing) and you fix it by hand. See [Generating Schedules](./11-generating-schedules.md).

**Census tiers (set on the Daily Census page):**

| Tier      | Meaning         | Action                                            |
| --------- | --------------- | ------------------------------------------------- |
| 🔵 Blue   | Low occupancy   | Low census protocol — some staff may be sent home |
| 🟢 Green  | Normal census   | Standard staffing applies                         |
| 🟡 Yellow | Elevated census | Extra staff needed — call someone in              |
| 🔴 Red    | Critical census | All hands on deck                                 |

The patient count range and staffing requirements for each tier are configured under **Rules → Census Bands**.

### 2. Charge Nurse Required

**What it means:** Shifts that require a charge nurse must have one scheduled.

**Why it matters:** Someone needs to lead the shift and make decisions.

**How it works:**

- Shift says "requires charge nurse = yes"
- At least one assigned staff must be marked as charge, and that person must be an **RN**, charge-qualified, and at Competency Level 4 or above
- **An LVN or CNA can never be charge**, whatever their level or charge-qualified setting. Schedules made before this change that have an LVN or CNA as charge will now show a charge nurse problem. That is intended
- Level 5 is preferred; Level 4 can stand in when no Level 5 is on the shift
- **The scheduler marks the charge nurse for you.** When a shift that needs one has a nurse on it who may be charge, she is marked as the charge nurse (a Level 5 before a Level 4). A shift is shown without a charge nurse only when nobody working it may be charge (since version 1.25.1; before, a nurse who could have been charge sometimes worked the shift unmarked and the shift was counted as a gap)
- **No gap is left that someone free could take.** As its very last step the scheduler looks again at every open place, every shift without a charge nurse and every ICU or ER shift without a supervisor, and puts on it anyone who is free and allowed to work it (in the usual order: a staff nurse without overtime first, then per-diem, then agency, then a staff nurse's extra shift). Earlier steps move shifts around and can free someone who could take a gap left open before (since version 1.27; before, such a gap could stay open). A gap shown on a schedule is one nobody free could take within the rules
- **The last check never takes hours from a nurse who is owed them (version 1.27.1).** When that last step brings a charge nurse or an ICU or ER supervisor onto a shift that already has all the nurses it needs, one nurse gives up her place only if she is agency, per-diem, working overtime that week, or would still have her contract hours without the shift (a nurse floated in from another unit only when the shift is overtime for her). Otherwise the shift keeps one extra nurse, and the option card says so. (In version 1.27.0 a staff nurse could lose a shift here and end below her contract hours.)

### 3. Patient-to-RN Ratio

**What it means:** The ratio of patients to RNs cannot exceed the limit defined for that census band.

**Example:**

> If the ratio is 2:1 and there are 8 patients, you need at least 4 RNs assigned.

**Important:** Only **RNs** count toward this ratio. LVNs and CNAs are support staff — they count toward the shift's staffing numbers but cannot substitute for RNs in the patient ratio (AACN standard).

**Why it matters:** Too many patients per RN = unsafe care.

### 4. Minimum Rest Between Shifts

**What it means:** Staff must have at least 10 hours off between the end of one shift and the start of the next.

**Example:**

> Maria works until 7:00 PM on Monday.
> She cannot start another shift until 5:00 AM Tuesday (10 hours later).
> If a day shift starts at 7:00 AM, she cannot work it.

**Why it matters:** Fatigued nurses make mistakes. This is a safety rule.

### 5. Maximum Consecutive Days

**What it means:** Staff cannot work more than 5 days in a row without a day off.

**Example:**

> John works Monday, Tuesday, Wednesday, Thursday, Friday.
> He MUST have Saturday OR Sunday off.
> He cannot work both Saturday and Sunday after working Mon-Fri.

**Why it matters:** Everyone needs rest. Burnout hurts retention and safety.

**A nurse's own limit.** Each nurse can also have a lower limit of her own ("Max Consecutive Days" on the staff list; the sample uses 3). That one is a preference, not this rule. The scheduler keeps to it, with one exception: when a shift would otherwise have no charge nurse (or, in the ICU or ER, no experienced RN to supervise), it may ask a qualified nurse to work past her own limit, never past the 5 days above, and only when nobody else can take the shift, an agency charge nurse included. The schedule then shows a flag such as "Samuel Okafor works 4 days in a row (2026-12-25 to 2026-12-28); own limit is 3" under Staff Preference Match, so you can see it and agree it with the nurse.

### 6. ICU/ER Competency Requirement

**What it means:** Only staff with competency level 2 or higher can be assigned to **ICU or ER shifts**. Level 1 orientees are blocked from ICU/ER entirely.

**Which units?** This rule applies only to shifts on units named "ICU" or "ER". It does not fire for Med-Surg, Float, or other units.

**Why it matters:** ICU and ER require a baseline level of clinical competency. Level 1 orientees are still learning fundamental skills and cannot work these units safely, even with a preceptor present.

### 7. Level 1 Orientee: Preceptor Required

**What it means:** Any Level 1 staff on a **non-ICU/ER shift** must have a Level 5 (Expert/Preceptor) RN also assigned to the same shift.

**Example:**

> New hire Jenny (Level 1) is scheduled for Tuesday Day shift on Med-Surg.
> At least one Level 5 RN must also be on that shift.

**ICU/ER exception:** Level 1 staff are never placed on ICU or ER shifts (see Rule 6 above). This preceptor rule applies only to other units where orientees may work under supervision.

**Why it matters:** Orientees need direct supervision and teaching while they develop competency.

### 8. Level 2 ICU/ER Supervision

**What it means:** Level 2 staff working in ICU or ER need a Level 4+ supervisor on the same shift. The supervisor must be an **RN**: an LVN or CNA at a high level does not count. Every staffed ICU or ER shift also needs a Level 4+ RN, even when no Level 2 is working it.

**Which units does this apply to?** Only units whose name is (or contains the word) **ICU**, **ER**, **ED**, or **Emergency**. General units like Med-Surg do **not** trigger this rule — Level 2 nurses can work Med-Surg independently.

**Why it matters:** Advanced beginners are still learning critical care.

### 9. No Overlapping Shifts

**What it means:** You can't schedule someone for two shifts that overlap in time.

**Example:**

> Cannot assign Maria to both:
>
> - Day shift (7 AM - 7 PM)
> - Evening shift (3 PM - 11 PM)
>   These overlap from 3 PM to 7 PM.

**Why it matters:** A person can't be in two places at once!

### 10. PRN Availability

**What it means:** PRN staff can only be scheduled on days they marked as available.

**Example:**

> Tom (PRN) submitted availability: Feb 3, 7, 12, 15.
> He CANNOT be scheduled for Feb 5 - he didn't say he was available.

**Why it matters:** PRN staff aren't obligated to work. We can only use them when they've agreed to be available.

**In a shift swap too:** a PRN nurse can take a colleague's shift only on a date she marked as available. Otherwise the swap cannot be approved.

**Changing the days later:** a PRN nurse can add days at any time, and can take back a day as long as she is not scheduled to work on it. If she is, the app says which days, and the manager takes her off those shifts first.

### 11. Staff On Leave

**What it means:** Staff with approved leave cannot be scheduled during their leave.

**Example:**

> Maria has approved vacation from Feb 10-15.
> She CANNOT be scheduled for any shift during those dates.

**The night before leave (version 1.32).** Leave blocks every shift that _starts_ on a leave day. A night shift that starts the evening before is allowed, but it ends at 7 a.m. on her first day off. The app avoids this where it can and does not forbid it:

- When the schedule is finished, the app looks for another nurse to swap that night with (see the final clean-up pass under "Staff Preferences"). It swaps only when, for every nurse in the swap, all of this holds: no more unmet preferences, no more weekends worked than before, no more shifts on a public holiday than before, no more overtime, no week pushed above her contract hours, and no more nights before her own leave than before.
- When no such swap exists, she keeps the night and you see a yellow flag on that shift: "Maria Lopez's night shift on Mon, Feb 9 ends at 7 a.m. on the first day of approved leave (Tue, Feb 10)". You can leave it, or change the shift by hand.

The flag is only for you to see. It changes no number on the two option cards. It is shown for your regular staff (full-time, part-time, float). On the schedule page these shifts are counted in a sentence of their own, not as preference mismatches.

An on-call shift that runs past midnight into her leave is flagged too, but the app never swaps on-call shifts. If you want it changed, change it by hand.

**Why it matters:** We approved their time off. We must honor it.

**A new nurse (version 1.36):** a nurse whose hire date on the Staff page is still ahead is not scheduled, offered an open shift or swapped onto a shift before that date. Once the date has come, or when it is empty, it blocks nothing.

### 12. On-Call Limits

**What it means:**

- Maximum 1 on-call shift per week
- Maximum 1 on-call weekend per month

**Where it's enforced:** During schedule generation, swap approval, and when a callout or an open shift is covered, if the shift to cover is an on-call shift. A nurse who has already used their on-call allowance this week (or this month for weekends) is not recommended for it and cannot be assigned to it.

**Coverage warning:** If a nurse is already covering a callout this week, their name appears in coverage recommendations with a caution (a cross, not a tick) on the candidate card — "Already covering one callout this week — confirm this is acceptable" — so you can decide whether to use them as a last resort.

**Why it matters:** On-call is stressful. You're always "half working." Too much on-call leads to burnout.

### 13. Maximum 60 Hours in 7 Days

**What it means:** No one can work more than 60 hours in any rolling 7-day period.

**Example:**

> Looking at any 7 consecutive days, total hours cannot exceed 60.
> 5 twelve-hour shifts = 60 hours = the maximum.

**Why it matters:** Extreme fatigue is dangerous for nurses AND patients.

**Across units:** the 60 hours count every unit. A nurse who works 40 hours in the ICU and 21 in Med-Surg in the same week has gone over, so the scheduler will not put her there, and the rule checker flags it if someone does it by hand.

### 14. Unit Qualification

**What it means:** A nurse works only in her home unit or in a unit she is cross-trained for. You set the cross-trained units on the Staff page (see [Configuration](./08-configuration.md)).

**What you will see:** If a nurse is placed in a unit she is not trained for, the schedule shows "Ana Reyes is not trained for Med-Surg (home unit: ICU)". When the scheduler cannot fill a place for this reason, the reason line says "not trained for Med-Surg".

**Float-pool nurses:** A nurse with no home unit can work only in the units listed under her Cross-Trained Units. "Float pool" no longer means "any unit". A nurse with no home unit and no cross-trained unit cannot be scheduled anywhere, so the Staff page will not save her and shows a "No unit" badge on a nurse who is already stored that way.

**Agency nurses** are exempt. They are brought in for a unit.

**Always on:** This is the one rule (with No Overlapping Shifts) that you cannot turn off. The Rules page shows "Always active" instead of a switch.

**Why it matters:** A nurse who has never worked in the ICU should not be counted as ICU cover.

---

## Soft Rules Explained

### 1. Minimize Overtime

**What it means:** Try not to schedule people for more than 40 hours per week.

**Why it's soft:** Sometimes overtime is necessary. But we should minimize it.

**How the scheduler handles it:**

- Calculates "extra hours" (between FTE target and 40)
- Calculates "overtime" (above 40)
- Applies small penalty for extra hours
- Applies large penalty for overtime
- But if coverage requires it, overtime happens

**Overtime or agency?** When nobody can cover a shift without overtime, the app's usual way is to ask a staff nurse to work one extra shift (up to 48 hours that week) before it books an agency nurse, because the extra shift costs less. Past 48 hours, it books agency instead of asking for more. Overtime the schedule suggests still has to be agreed with the nurse: in Texas a hospital generally cannot require it.

Each time you generate, the app makes five schedules (ten to fifteen when there are schedules before it), and not all of them use that order (see "The Two Options" in the Generating Schedules guide):

- **The fairness way** books an agency nurse who would not be on overtime before it asks a staff nurse for an extra shift. Nobody is asked to stay while agency can work.
- **The cost way** keeps the usual order among nurses who would not be on overtime: the right role first, then a nurse within the hours she is hired for, and only then whoever costs least at her hourly rate (for example a part-time nurse at her own rate before a dearer per-diem nurse). When everyone who could take the shift would be on overtime or is agency, it picks whoever costs least for that shift, overtime pay included: an extra shift or agency, whichever is cheaper. It uses dollars only when every nurse who could take the shift has an hourly rate; otherwise it uses the usual order.

**Which one you get first.** Fairness is judged with overtime worked by staff first. So when a schedule that books agency instead of asking staff for overtime covers the shifts just as well, it is usually the fairest. It becomes **Fairness Optimized**, the option the app puts on the schedule as the draft, and it costs more because agency costs more. The cheapest schedule, often one that asks staff for the extra shifts, is shown beside it as **Cost Optimized** when it saves at least $50. You choose which to keep. Cost Optimized is never allowed to leave more places unfilled, more shifts without a charge nurse, or more ICU or ER shifts without a supervisor than Fairness Optimized, and when the only cheaper schedules would, the Cost card is not shown and the line under the Fairness card says why (since version 1.25.1). **A cheaper schedule that takes hours from a nurse who is already under her contract hours is shown, with the nurse named (version 1.28).** A cheaper schedule that gives every nurse at least the hours Fairness Optimized gives her always comes first. Only when there is none does the app show the cheapest one that takes hours from a nurse who is under her contract hours. Its card then names each such nurse with her hours in both schedules and her contract hours, for example "Yolanda Long: 240 hours here, 252 in Fairness Optimized (contract 288)", and applying it asks you for a reason, which is kept in the change log. From version 1.25.1 to 1.27.1 such a schedule was not shown at all; on a unit with more staff than shifts, where every nurse is under her contract hours, that meant the Cost card never appeared.

**Extra shifts are shared out.** When everyone who could take a shift would go over 40 hours (on a weekend, after nurses exempt from weekends have been set aside), the scheduler picks the nurse who has had the fewest weeks over 40 hours so far, then the one furthest below her own contract that week, so the same nurse is not asked every time. The charge nurse place is the exception: it goes to whoever can lead the shift.

**Overtime a simple move can remove is removed.** After the schedule is built, the scheduler checks every overtime shift. If one of that nurse's shifts that week can go to another nurse of the same role who stays at 40 hours or under, or can go to such a nurse after a third nurse takes one of hers, it makes the move, as long as every hard rule still holds. Agency nurses are never used for this. Overtime that is left is overtime no such move can remove. The same check then looks at every agency shift: when a staff or per-diem nurse can take it the same way without going over 40 hours, the agency shift goes to her.

**Weekends in a row before saving an agency shift (the fairness way).** When the app makes a schedule the fairness way, it does not take a weekend shift away from an agency nurse and give it to one of your regular nurses (full-time, part-time or float) if she would then work more weekends in a row than your unit allows (Settings → Units → Max Consecutive Weekends), or (version 1.27) more weekends than your unit's weekend number; the agency nurse keeps it unless someone else can take it within the limit. The weekend number does not hold back a nurse who is still below her contract hours for the schedule, for a shift that fits her wishes (shift type, days off, "avoid weekends"): she is first offered an agency weekday shift that fits her wishes and that she can take without overtime, and when there is none she takes the weekend shift (the weekends-in-a-row limit still applies to her). This can cost more, about $500 for each shift kept at the sample rates. The Fairness Optimized card says how many weekend shifts stayed with agency for this reason, for example "3 weekend shifts stay with agency so that no regular nurse works more than 2 of 4 weekends". Fairness Optimized is usually, but not always, one of the schedules made the fairness way.

**Which shifts get flagged?**

- **Actual overtime (above 40 h/week):** Only the one shift that first pushes the person over 40 hours is flagged — not every shift they worked that week. This pinpoints the single assignment that caused the problem.
- **Extra hours (above FTE target, below 40 h):** Every shift worked above the FTE target is flagged, using only the hours that _that shift alone_ adds. For example, if a 0.5 FTE nurse (20 h/week) works three 8-hour shifts (24 h total), the second and third shifts each show a separate violation for the hours they individually contributed above 20. This gives you a clear picture of which specific shifts are over-scheduling a part-time nurse.

**Agency staff are not flagged.** Agency and on-demand staff have no set weekly hours (their FTE is 0), so there is no overtime threshold to apply. They can work as many shifts as needed without triggering this warning.

**How the scheduler avoids overtime proactively:**
Part-time and extra-hours nurses are always scheduled before a full-time nurse would go into overtime. Think of it in two tiers:

1. **First**, fill the shift from staff whose total hours for the week would stay at or below 40.
2. **Only if no one in tier 1 is eligible** (on leave, on another shift, at rest, etc.) does the scheduler consider someone who would cross into overtime.

This is a firm rule, not just a preference — a 0.5 FTE nurse working 36 hours (extra hours, but no overtime pay) will always be chosen over a 1.0 FTE nurse who would go to 48 hours, regardless of other scoring factors. If overtime still appears in the final schedule, it means every eligible candidate for that slot would have caused overtime, and no move could hand it to someone else. The schedules made the cost way keep this rule too; only when everyone who could take the shift would be on overtime or is agency does the cheaper shift in dollars decide, so a staff nurse's extra shift can be chosen over an agency nurse when it costs less.

### 2. Weekends Over the Limit (version 1.26; was "Weekend Shift Target")

**What it means:** A weekend is Saturday and Sunday together. Whoever works a weekend should work both days, and no regular nurse should work more weekends than your unit's weekend number.

**The weekend number:** 3 weekends per 6-week schedule by default (configurable per unit in Settings → Units, "Weekend limit (weekends per period)", shown on the unit as "Weekend limit: 3 weekends in 6 weeks"; called "Weekend Shifts Required" before version 1.27; "Target Weekends Per Nurse Per Schedule" in the Excel import/export). For a schedule of another length the number is scaled: 2 weekends in a 4-week schedule, 1 in a 2-week schedule, never less than 1.

**What counts as one weekend:** a nurse works a weekend when she works Saturday, Sunday or both. Both days is still one weekend. A night shift belongs to the day it starts. Weekends she works in another unit's schedule in the same dates count toward her number, but only the unit where she works them flags them.

**How the schedule is built:**

- When the app fills a weekend shift, it first offers it to nurses who are still under the weekend number, before anyone who would go over it, and among them to a nurse who already works the other day of that weekend, so weekends come in Saturday + Sunday pairs. Each time it picks someone, being under the weekend number or making a pair never puts a nurse ahead of another when the shift misses one of her ordinary wishes (her shift type, a weekday off, "avoid weekends") and not the other's, never puts a nurse into overtime ahead of one who stays at 40 hours, and the second day of a weekend she already works never adds to her weekends in a row (it is the same weekend). Version 1.27; tests check the first two. A nurse who asked to avoid weekends is not picked for the second day just to make a pair. That is a rule about each single pick, not a promise about the whole schedule: filling weekends in pairs changes who is free for the shifts picked later, so on some schedules a few more ordinary wishes go unmet, or a nurse works more weekends in a row than your limit, than before pairing. On our 72 test schedules, compared with version 1.25 (before pairing), unmet ordinary wishes went up on 6 and down on 44, and runs of weekends over the limit went up on 2 and down on 33.
- The final clean-up pass (see "Staff Preferences" below) then works on weekends in this order: runs of weekends in a row over your limit first, then weekends over the number, then single-day weekends (a nurse working only Saturday or only Sunday when she did not ask for the other day off).
- None of the above ever adds overtime, puts a nurse over her contract hours or breaks a hard rule.
- **Weekends handed off (version 1.27, Fairness Optimized only).** If a regular nurse is still over the weekend number after all that, the Fairness Optimized schedule gives one of her weekends, both days, to someone else: a per-diem nurse first, then another regular nurse who has room under her own number, then an agency nurse (founder, December 2026: "ideally fairness should have agency shifts and no extra weekend shifts"). Usually it is a trade: the other nurse takes the weekend and gives her weekday shifts of that week back, so nobody's hours change. Without a trade the weekend is only handed over when the nurse keeps at least her contract hours. The other nurse never goes into overtime, never gets a shift type or a weekday she asked not to work, and a regular nurse never goes over her own weekend number, works a Saturday or Sunday she asked off, or is left with a single day of a weekend. Cost Optimized never does this. The card says how many weekend shifts were handed off and to whom, for example "Weekend shifts handed off so that no regular nurse works more than 2 of 4 weekends: 4 shifts to agency". A nurse who is already below her contract hours and whose weekend nobody can trade for stays over.

**Too few weekends (version 1.33).** The weekend number is only a maximum. The app also works out each regular nurse's fair number: the weekends worked by the regular nurses of her role, shared by how many hours each is hired for and how many weekends each could work: not on leave, and not before the day a new nurse starts. Nobody's fair number is higher than the weekends she had; the others share the rest. At the start or end of a schedule, half a weekend counts as one. Example: ten nurses work 25 weekends between them, so a full-time nurse's fair number is about 2.5; a nurse on leave for two of the six weekends has a smaller one.

- When a nurse is a whole weekend or more below her fair number, the app looks for a trade: she takes one whole weekend, Saturday and Sunday, from a nurse of her role who has more, and gives two of her weekday shifts back. Sometimes a third nurse swaps a weekday shift to make it fit. Nobody's number of shifts changes.
- The trade is made only when every rule still holds: no overtime, no one over the weekend number or the weekends-in-a-row limit, charge and supervision kept, no one else's wishes worse, and the nurse who gives the weekend is not left far below her own fair number. A shift on a public holiday is never traded.
- The app then finishes the schedule with and without the trades. If the one with them comes out worse in any of the ways that decide fairness, other than Saturday and Sunday days off, or no nurse ends up closer to her fair number, it is not used. So a nurse can stay low although a trade was found.
- Nurses exempt from weekends, nurses who asked to avoid weekends, per-diem and agency nurses are not part of this.
- The option cards and the schedule page say "Weekends worked per regular nurse: 1 to 3." for the nurses who share the weekends, and name anyone who is still low, with the reason when it is known, for example "Still low: Vincent Alvarez, 0 weekends (on leave for 2 of the 6; no trade was possible)." On a card the reason can also be "trading weekends would have made the schedule worse in another way", with the way, for example "more unmet preferences". The schedule page does not speak of trades, because you may have changed the schedule by hand.
- Regular nurses who do not share the weekends are named on a line of their own: "Not in the weekend share: Emily Cooper (weekend-exempt)." The reasons are weekend-exempt, asked to avoid weekends, on leave every weekend, or not started yet.
- **Six months, not one schedule (version 1.35).** When there are schedules before this one, the app counts the weekends each nurse worked over the last six months and in this schedule together, and works out her fair number for that whole time. A nurse who worked many weekends in January gets fewer in February, and the nurse who worked few gets more.
  - The fair number follows her hours: a nurse at 0.6 is due two thirds of the weekends of a nurse at 0.9.
  - Leave is not made up for. A nurse back from four weeks away takes her normal part, no more. A new nurse shares only the weekends since she came.
  - It never comes before a covered shift, less staff overtime, nurses' wishes, the weekend number or the weekends-in-a-row limit. So it can take more than one schedule to even out, and on some rosters it does not: in our test of three four-week schedules in a row, the nurse furthest above the fair number and the nurse furthest below were 2.7 weekends apart on average, and 3.6 in the worst of twelve tries.
  - A nurse who is a whole weekend or more above her fair number can also give one away in trade.
  - Both nurses keep their hours over the whole schedule, and no trade takes a week below a nurse's contract hours (version 1.37.5; before, a trade could move a shift from one week to another and leave a 36-hour nurse with a week of 24). When that is what kept a nurse from a trade, the card says "a trade would have left a nurse short of her contract hours in a week". Weeks can still be uneven for other reasons, for example when the schedule has fewer shifts than your nurses' contracts add up to.
  - The cards and the schedule page then say both: "Weekends worked per regular nurse in this schedule: 1 to 2. Over the last six months, this schedule included: 5 to 7." and, for example, "Still low over six months: Vincent Alvarez, 3 weekends (fair number 6; on leave for 4 of the 30)."
  - Nurses far above their number are named too, with the reason (version 1.35.1): "Still high over six months: Tamara Hughes, 9 weekends (fair number 6.2; the full-time RNs below their number already work the weekend limit, 3 of 6)." That one means there is nobody left to take a weekend from her: the full-time nurses are at the most weekends you allow.
  - When few nurses could take the weekends, the line says so (version 1.37): "Andre Castillo, 10 weekends (fair number 3.9; the only charge nurse free on all 4 weekends worked in this schedule)". It says the same for the only RN free to supervise a Level 2 nurse in the ICU or ER, and when every other nurse of the role was on leave, already working or at the weekend number. "No trade was possible" is left for when none of these is the reason.
  - The first schedule you make has nothing to look back at and is counted by itself.

**A Saturday or Sunday day off can give way (founder, December 2026).** If a regular nurse asked for Saturday or Sunday off, the app honours it unless keeping it would put another regular nurse over the weekend number or over the weekends-in-a-row limit, or leave another nurse with a single-day weekend. Since version 1.33 it also gives way when the nurse herself is a whole weekend or more below her fair number (above). Then the wish gives way and she works that day. She is never pushed over her own weekend number, her own weekends-in-a-row limit, her contract hours or into overtime because of it. Nurses exempt from weekends are not affected. Weekday days off, shift-type wishes and "avoid weekends" are ordinary preferences and do not give way. When a weekend day off gave way, the flag on that shift says so, and the option card and the schedule page show a "Weekend days off that gave way" line, apart from the unmet preferences.

**What is flagged:** one flag for each weekend over the number, on her first shift of that weekend (her latest weekends are the ones over). Staff at or below the number have no flag.

**Why it's soft:**

- With few staff some nurses may still end up one weekend over; the flag shows who, and you can swap by hand
- Weekend-exempt staff are excluded entirely
- Per-diem and agency nurses are not flagged: they choose the days they offer, so a weekend count tells you nothing about them. This flag is about your regular staff (full-time, part-time and float)

### 3. Consecutive Weekends Penalty

**What it means:** Try not to have anyone work more than 2 weekends in a row (configurable — see Settings → Units → Max Consecutive Weekends).

**What counts as one weekend?** Saturday and Sunday of the same calendar weekend count as **one weekend**, not two. Working both days of the same weekend is normal and does not make it "two consecutive weekends."

**Example:**

> John works Weekend 1 (Sat + Sun), Weekend 2 (Sat + Sun), Weekend 3 (Sat + Sun).
> That's 3 consecutive weekends - the scheduler will try to avoid this.
> But working both Saturday and Sunday of a single weekend counts as just **one** weekend.

**Escalating penalty:** The penalty gets heavier the longer the streak runs. A 3rd consecutive weekend costs more than double the penalty of the 2nd, and each additional weekend costs progressively more. This means the scheduler strongly prefers breaking a streak early rather than letting it grow — a run of 5 is treated as far worse than two separate runs of 2 or 3.

**Across units:** weekends a nurse works in another unit's schedule count toward her streak. A unit only reports a streak that includes one of its own weekends, and the message says how many of the weekends are in other schedules.

**Across schedules (version 1.34):** the count goes on from one schedule into the next. If Maria worked the last two weekends of January, the first weekend of February would be her third in a row, and the scheduler looks for somebody else. The weekend is still staffed when there is nobody else: her run is then flagged, and the message says "counting the weekends before this schedule".

A schedule's own count only looks back (version 1.37). A February schedule never changes January's count: the run is counted on February, where the third weekend is. But January does not hide it. When February already exists and somebody's weekends in a row go over the limit across the two, January's page and its option cards say so in the same line: "Weekends in a row: no regular nurse over 2 inside this schedule. With the schedule that follows ("Med-Surg Feb"), 1 regular nurse works more than 2 weekends in a row: Maria Lopez." Nothing is added when nobody does, or when no later schedule exists.

The scheduler itself does look ahead. If you generate January when February already exists, it counts the weekends each nurse already works in February and after, and avoids building a run into them where it can. (Until version 1.37.3 it saw only February's first weekend.) Where it cannot, the line above names the nurse.

**A shorter run never costs more important things.** The app first makes sure that shifts are covered, that staff do not work more overtime and that no more preferences are missed. Only between schedules that are equal on those does it choose the one with fewer weekends in a row.

**Which earlier schedules count:** for each unit and each day, the one you published. If none was published, your newest draft that has people in it. An old schedule you archived counts if it had been published, and does not count if it never was. A weekend she did not work ends the run, whether she was off, on leave, or no schedule covered that week. The app tells you which schedules it read: "Looked back at: Med-Surg Jan 2027 (draft)".

**Who is flagged:** your regular staff (full-time, part-time and float). Per-diem and agency nurses choose the days they offer, so a nurse who offered every weekend is not flagged for working them.

**A last pass breaks up runs (version 1.24; since 1.25 part of the final clean-up pass described under "Staff Preferences" below).** When a schedule is generated, the last thing the app does is look for swaps that take a nurse off one weekend of a run that is too long: another nurse (staff, per-diem or agency) takes her weekend shift and she takes one of that nurse's shifts of the same length instead, on any day she is not already working (a weekday, or a day of another weekend). It only swaps when every rule still holds and nobody ends up worse off (no overtime added, nobody pushed over her contract hours in a week; a week that was already over may stay as it was but may not go higher, nobody with more unmet preferences, nobody with more quick turnarounds from nights to days, nobody exempt from weekends put on one, nobody else given too many weekends in a row). Each option card shows how many nurses are still over the limit ("Weekends in a row: no regular nurse over 2").

**Why some runs remain:** the app tries swaps between two nurses, passes among three nurses, and two swaps at once when she works both days of a weekend. When none of those passes every check, for example because every possible partner would go over 40 hours that week, lose a preference, give up a charge shift only a charge nurse can take, or end with more weekend shifts than anyone of her role had, the run stays and is flagged. The app will not book an extra agency shift only to give a nurse a weekend off, because that takes hours away from a regular nurse. You can still fix it by hand.

**Why it's soft:** Sometimes unavoidable with small staff, but we try.

### 4. Holiday Fairness

**What it means:** Holiday shifts should be distributed evenly **over the last twelve months** (not per schedule period).

**How it works:**

- The app looks at the last twelve months, up to the last day of the schedule (version 1.36). Before, it started again every January
- It counts the holidays each nurse really worked. When a holiday shift changes hands through a swap, a callout, an open shift or approved leave, it counts for the nurse who works it. Drafts you never used do not count
- Each holiday is shared equally by the regular nurses of the unit with the same role who were here for it. Full-time or part-time makes no difference. That gives each nurse a fair number
- A holiday on her approved leave, or before her hire date, is not held against her: she does not have to make up for it
- Per-diem and agency nurses choose their days, and nurses exempt from weekends are left out too
- At the end of making a schedule, a nurse with many holidays can hand one to a nurse with few, for the same number of other shifts. The app does it only when nothing it checks gets worse: safety rules, cover (charge nurses and supervisors too), agency shifts, staff overtime, anyone's wishes, anyone's weekends, and each nurse's contract hours in every week
- **This does not make holidays come out even every time.** Until that last step the app gives out holidays without looking at earlier schedules. So a nurse can still work both Thanksgiving and Christmas while a colleague with the same role works neither. In our test schedules over Christmas this happened to about three nurses in each. The card names them, so look at that line before you publish and swap by hand if you can
- A nurse who works in the schedule is flagged when she is more than one holiday above or below her fair number. The flag names the holidays: "Ann Lee has worked or is scheduled for Thanksgiving (Thu, Nov 26) and Christmas (Fri, Dec 25); 2 of 3 possible holidays in the twelve months that end with this schedule, above a fair number of 0.9" (a holiday on approved leave or before the hire date is not possible)
- The option cards and the schedule page say how it stands, for example "Holidays worked per regular nurse over the last twelve months: 1 to 3." and name the nurses with few or many, with the reason: "Many holidays: Ann Lee, 3 holidays (fair number 1.6; the only charge nurse free on Christmas)." The line appears once an earlier schedule had a holiday in it

**Christmas Grouping:**
Christmas Eve and Christmas Day count as ONE "Christmas" holiday:

- Working Christmas Eve = "worked Christmas"
- Working Christmas Day = "worked Christmas"
- Working both still counts as just ONE holiday

**Why twelve months and not the calendar year?**

> Counted by schedule, or from January 1, a nurse who worked Thanksgiving and Christmas starts again at zero a week later and can get New Year's Day too.
> Twelve months always hold every holiday once.

### 5. Staff Preferences

**What it means:** Try to give people their preferred shifts and days.

**Preferences include:**

- Preferred shift type (day vs. night)
- Preferred days off
- Maximum consecutive days preferred (a nurse working more days in a row than her own limit is flagged here; see rule 5 of the hard rules for the one case where the scheduler does it itself)
- Preferred schedule pattern

A night shift that ends on the first morning of a nurse's approved leave is also shown under this heading (see hard rule 11).

**Why it's soft:** We can't always honor preferences, but we try.

**A final clean-up pass (version 1.25).** The steps that build a schedule each leave some preferences unmet that a simple swap could fix. So the last thing the app does is look for swaps between nurses, in this order:

1. **Unmet preferences.** A nurse working a day she asked off, or a shift type she does not prefer, swaps that shift with another nurse's shift of the same length that suits her better. The nurse with the most unmet preferences is helped first.
2. **Weekends** (version 1.26): runs of weekends in a row beyond your unit's limit first, then weekends over the weekend number, then single-day weekends (see "Weekends Over the Limit" above).
3. **Quick turnarounds from nights to days.** A day or evening shift that starts less than 48 hours after the end of the same nurse's night shift is hard on her sleep. The app swaps one of the two shifts away when it can. Nights she works in another unit, or just before this schedule, count. Agency nurses are not counted.
4. **Saturday and Sunday days off** of regular nurses (they give way to the weekend steps above).
5. **Nights before leave** (version 1.32), last: a night shift that ends on the first morning of a nurse's approved leave goes to another nurse. It never costs anyone something from the steps above, and nobody in the swap ends up with one more weekend, one more holiday shift, or one more night before her own leave, than she had.

After these steps, a nurse who is a whole weekend or more below her fair number of weekends may take one in trade (version 1.33; see "Too few weekends" above).

Two nurses swap one shift each, or, when no such swap works, three nurses pass shifts around. Every shift swapped is the same length, so nobody's hours or pay change. A swap is made only when every rule still holds and **nobody ends up worse off on an earlier step**: no nurse gets more unmet preferences, a longer run of weekends, a weekend over the number (except where a Saturday or Sunday day off gives way, above), or more quick turnarounds. The usual checks also apply: no overtime added, nobody over her contract hours in a week, no weekend for a nurse exempt from weekends, charge and supervision kept, and nobody with more weekend shifts than the most anyone of her role already had. The app keeps going until no swap helps.

**Some misses remain.** When no swap passes all the checks (for example, every nurse who could take the shift would go over 40 hours that week, or the only shift she could take instead is a charge shift she is not qualified for), the miss stays. The app does not book an extra agency nurse just to honour a preference, because that would take paid hours from your staff nurses. This is the current choice and may change after it has been tried on real schedules. You can still change the schedule by hand.

### 6. Minimize Floating

**What it means:** Try to keep people in their home unit.

**Why it's soft:** Sometimes floating is necessary for coverage, but staff prefer their home unit.

**Penalty levels:**

- Float to cross-trained unit: Small penalty
- Float to a unit she is not trained for: not allowed at all (see hard rule 14)

**After a change by hand:** the flag "Shifts outside the home unit" follows the nurse who works the shift now, also after a swap, a filled callout or open shift, or a nurse you add yourself (version 1.41.5). Shifts changed by hand in an earlier version keep the flag they had.

### 7. Distribute Charge Nurses

**What it means:** Don't put all the charge-qualified nurses on the same shift.

**Why it's soft:** We want leadership available across all shifts, but sometimes clustering happens.

### 8. Skill Mix Balance

**What it means:** Each shift should have a mix of experience levels.

**Ideal:**

- Some senior nurses (Level 4-5)
- Some mid-level nurses (Level 3)
- Maybe some newer nurses (Level 2)

**Avoid:**

- All juniors on one shift (no leadership)
- All seniors on one shift (waste of experience)

---

## Who Gets a Place First (Fair Hours)

Since version 1.14 the scheduler also tries to give each nurse the hours she is hired for. These are not new rules, only the order in which the scheduler looks at the people who are allowed to work a shift. The same order is used whenever the scheduler picks someone for a place (including when it repairs a gap):

1. **No overtime first, and the right role first.** Someone who can do the place without going over 40 hours, in the exact role, comes before a higher license, and before anyone who would be on overtime. (The schedules made the cost way keep this order and use dollars after it: see "Overtime or agency?" above.)
2. **On a weekend, nurses who are not exempt from weekends** come before those who are. Then, when everyone left would go over 40 hours, extra shifts are shared out (see above).
3. **Nurses within their contract** come before nurses who are already at it. A nurse's contract for a schedule is her FTE over the schedule's dates, less her approved leave. A 0.9 FTE nurse on a six-week schedule has 216 hours (three 12-hour shifts a week for six weeks).
4. **Nurses who prefer this shift type** (or have no preference) come before nurses who would rather not.
5. **A second charge-qualified nurse** is held back when one is already on the shift, so charge nurses are spread over more shifts.
6. The scheduler's normal scoring then picks among those left.

Each step is skipped when it would leave nobody, so a preference or a contract limit never leaves a place empty, adds overtime or brings in an agency nurse.

**Charge nurse.** The charge place follows its own order: the order for overtime and agency of the way the schedule is made (no overtime first, in the usual way), within contract, shift preference, then a Level 5 before a Level 4. So a Level 4 nurse who prefers nights can be chosen for a night shift before a Level 5 who prefers days.

**Agency charge nurses.** An agency nurse can hold the charge place only if your staff list marks her as charge-qualified (an RN at Level 4 or 5). The scheduler books her for it last, after your own charge nurses in the order above, so on a normally staffed period she is not used. She matters in a week when your own charge nurses cannot cover every shift, for example when several are on leave together: without one, those shifts are left without a charge nurse and the schedule can be published only with a recorded reason (see Publishing under Hard Rules). If your agency can send nurses you would trust in charge, list them in your Excel file with "Charge Nurse Qualified" set to Yes. The sample hospital has three (two for Med-Surg, one for the ICU).

**Sharing the hours.** When the schedule is finished, one last pass moves shifts from the nurse with the most hours above her fair share to the nurse of the same role with the most below hers, as long as all the hard rules still hold, nobody goes into overtime and nobody goes over her contract. This changes who works a shift, never how many people are on it. Then the overtime check runs again, and if it moves anything the hours are shared out again, until nothing more changes.

**A per-diem nurse before extra hours for a regular nurse (version 1.41, Fairness Optimized only).** Hours above contract are something a nurse volunteers for, and the app has no record of who wants them. A per-diem nurse has offered the day. So on the Fairness Optimized schedule a full-time or part-time nurse works more than their contract hours for the schedule only when no per-diem nurse can take the shift. The app checks this last, shift by shift. The per-diem nurse must be of the same role, must have offered that date, must stay within 40 hours that week and must pass every hard rule. That nurse gets no shift or day they asked not to work, no night straight into a day, and (version 1.41.1) no more weekends than your unit allows, in the schedule or in a row, counting the schedules before and after. A single Saturday or Sunday is allowed for a per-diem nurse, because one who offers only Sundays can never work both days. The shift is also not moved if the schedule would come out less fair to your regular nurses: their overtime, unmet preferences and weekends, and how evenly holidays are spread over all of them. A per-diem nurse of this unit goes first; then one from another unit who is trained for this one. On a weekend, the one with the fewest weekends in the schedule goes first, then the one with the fewest hours. It never goes to an agency nurse or to another regular nurse, and nobody is taken below their contract hours, for the schedule or (version 1.41.1) for a week, counting the hours in all units. This check is about the shifts moved in this last step. When the app fills the schedule before it, it does not limit a per-diem nurse's weekends: such a nurse can be given every weekend they offered, and the cards then name them (version 1.41.2). This is an order of choice, not a hard rule: you can still give a nurse extra hours by hand. Cost Optimized may use the regular nurse's cheaper hour, and then names the nurse and the hours on its card.

**Nurses who work in more than one unit.** A cross-trained nurse's contract belongs to her home unit. In another unit she is used only when that unit's own staff cannot fill a place, and the sharing pass never gives her that unit's shifts. When two units are scheduled for the same dates, each schedule works around the other: the hours a nurse already holds in another unit's schedule are taken off her contract here, and the rest, overlap and 60-hour rules look across both.

**Reading the result.** The schedule page has a collapsed section, **Hours against contract**, showing each regular nurse's contract hours, her scheduled hours and the difference (a plus sign means above contract). When a nurse also works in another unit, her contract figure is already reduced and the row says, for example, "12 h in other units". A difference of one shift or less is shown in grey. Per-diem, agency and other-unit nurses are not listed. If everyone is well under contract, the schedule needs fewer hours than your regular staff are hired for; if some are over, the roster is short for these shifts.

---

## How Rules Work Together

Here's an example of the scheduler's decision process:

**Situation:** Scheduling Tuesday Day Shift

**Step 1: Check Hard Rules**

```
✅ Need 4 staff (say 2 RNs, 1 LVN, 1 CNA)? Check if we have the right mix available.
✅ Need Charge Nurse? Check if one of the RNs is charge-qualified.
✅ Rest requirements? Ensure no one worked late Monday night.
✅ PRN available? Only schedule PRN staff who said they're available.
✅ Anyone on leave? Exclude them.
✅ Trained for this unit? Exclude anyone who is not.
✅ Already working another unit's shift at the same time? Exclude them.
```

**Step 2: Optimize Soft Rules**

```
Consider different options:
Option A: Maria, John, Sarah, Tom
  - Maria is on overtime (penalty: 10 points)
  - Good skill mix (bonus: 0 points)
  - Total: 10 points

Option B: Maria, John, Lisa, Jenny
  - No overtime (penalty: 0)
  - Jenny prefers days off Tuesday (penalty: 5 points)
  - Total: 5 points

Option C: Maria, John, Lisa, Agency Nurse
  - Agency = expensive (penalty: 15 points)
  - Total: 15 points
```

**Result:** Option B wins (lowest penalty score). Before the scores are compared, the order in "Who Gets a Place First" above has already narrowed the people considered for each place.

---

## Overriding Rules

Sometimes managers need to override rules. The system handles this carefully:

### Can Override (With Justification)

- Soft rules (preferences, fairness)
- Some hard rules with administrator approval

### Cannot Override

- Safety-critical hard rules (rest time, supervision)
- Legal requirements

### When Rules Are Overridden

1. Manager provides justification
2. Override is logged in audit trail
3. Timestamp and person recorded
4. Available for compliance review

---

## Summary

Rules are the backbone of fair, safe scheduling:

**Hard Rules (Never Break):**

- Staffing minimums
- Rest requirements
- Supervision requirements
- Only trained nurses work in a unit
- Time/availability constraints

**Soft Rules (Try to Honor):**

- Preferences
- Fairness (weekends, holidays)
- Cost optimization
- Skill distribution

The scheduler balances all these automatically, finding the best possible schedule that:

- Never violates hard rules
- Minimizes soft rule penalties
- Considers all staff and all shifts together

---

[Next: Managing Requests →](./06-managing-requests.md)
