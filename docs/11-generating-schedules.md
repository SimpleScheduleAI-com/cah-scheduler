# Generating Schedules

This guide explains how to use the automatic schedule generator, understand the two options it offers (Fairness Optimized and Cost Optimized), and read the violations report so you can fix any issues.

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
- **Not changed in 1.13 (changed in 1.14, see below):** the schedules the app made were built the same way and were often identical, and the generator did not aim a nurse's hours at her contract. It still does not build shift blocks.

---

## What changed in version 1.14: who gets the shifts

Since version 1.14 the generator aims each nurse's hours at her contract. Your nurses' contracts are the only thing it needs: the hours a nurse is hired for (her FTE) and any maximum hours per week you set for her.

**Who gets a place first, and why.** For every place on a shift the generator looks at the people who are allowed to work it and chooses in this order. The first steps are the same as before: it does not use overtime if someone can do it without, and it prefers the exact role for the place. (Some of the schedules the app makes work differently for nurses beyond their contract; see "How the five schedules differ" below.) Then, among the people left:

1. On a Saturday or Sunday, nurses who are not exempt from weekends come first. Then (version 1.26) nurses still under your unit's weekend number before nurses who would go over it, and among them a nurse who already works the other day of that weekend, so a weekend is worked as a Saturday + Sunday pair. In each pick, neither of these puts a nurse ahead of another when the shift misses her shift type, a weekday day off or her wish to avoid weekends and not the other's (version 1.27), and neither comes before overtime: a nurse who stays at 40 hours comes first. Over a whole schedule pairing can still cost a little: on some schedules a few more wishes go unmet or a run of weekends goes over your limit, because pairs change who is free later (on our 72 test schedules, compared with version 1.25, unmet wishes rose on 6 and fell on 44; runs over the limit rose on 2 and fell on 33).
2. Nurses who are still **within their contract** come before nurses who are already at it. "Within contract" means the shift keeps her week at or under her contract hours (rounded up to a whole shift, never above 40 hours) and keeps her total for the schedule at or under her target.
3. Nurses who **prefer this kind of shift** (or have no preference) come before nurses who would rather not.
4. When a charge-qualified nurse is already on the shift, other nurses come before a second charge-qualified one, so charge nurses are spread over more shifts.

Each step only applies when it leaves someone to choose. **A preference never leaves a place empty**, never adds overtime and never brings in an agency nurse. Coverage always comes first. The charge place works the same way with one difference: first the order for overtime and agency of the way that schedule is made (see "How the five schedules differ" below), then within contract, then shift preference, then a Level 5 before a Level 4. So a Level 4 nurse who wants nights can be chosen for a night shift before a Level 5 nurse who wants days.

**A final pass shares the hours.** When the schedule is otherwise finished, the generator moves shifts from the nurse who has the most above her fair share to the nurse of the same role who has the most below it, as long as they differ by more than one shift and every rule still holds (rest hours, hour limits, charge and supervision, weekend exemption, no overtime, and nobody over her contract). A nurse's fair share is her contract hours for the schedule; if there is less work than contract hours, everyone falls short by the same fraction. Per-diem nurses and nurses of other units who hold shifts here give them up first.

**A last pass cleans up preferences, weekends and quick turnarounds (version 1.25; weekends added to in 1.26).** After everything else, the generator looks for swaps between nurses, in this order:

1. **Unmet preferences.** A nurse working a day she asked off, or a shift type she does not prefer, swaps that shift for another nurse's shift that suits her better. The nurse with the most unmet preferences is helped first.
2. **Weekends in a row.** If a regular nurse works more weekends in a row than your unit allows (Settings → Units → Max Consecutive Weekends, 2 by default), another nurse (staff, per-diem or agency) takes one of her weekend shifts and she takes one of that nurse's shifts instead. Weekends she works in another unit, or just before or after this schedule, count toward her run. Then (version 1.26) **weekends over the weekend number**: a regular nurse who works more weekends than your unit's number (3 per 6 weeks by default, scaled to the schedule's length: 2 in 4 weeks) gives up a weekend, both days of it; and then **single-day weekends**: a nurse who works only Saturday or only Sunday, without having asked for the other day off, gives her day to a nurse who works the other day, or takes the other day too.
3. **Quick turnarounds.** A day or evening shift that starts less than 48 hours after the end of the same nurse's night shift. Nights in another unit or just before this schedule count; agency nurses are not counted.
4. **Saturday and Sunday days off** (version 1.26). A regular nurse's wish for Saturday or Sunday off comes last: it gives way when keeping it would put another regular nurse over the weekend number or over the weekends-in-a-row limit, or leave another nurse a single-day weekend (the founder's decision of December 2026). She is never pushed over her own weekend number, her own weekends in a row, her contract hours or into overtime for it. Nurses exempt from weekends are not affected, and weekday days off, shift types and "avoid weekends" stay ordinary preferences (step 1).

A swap is between two nurses, or, when that does not work, three nurses pass shifts around. The shift a nurse takes can be on any day she is not already working. Every shift swapped is the same length, so nobody's hours change. A swap is only made when every rule still holds and nobody is worse off: nobody with more unmet preferences, a longer run of weekends, a weekend over the number (except where a Saturday or Sunday day off gives way) or more quick turnarounds; no overtime added; nobody pushed over her contract hours in a week (a week that was already over may stay as it was, but may not go higher); no weekend for a nurse exempt from weekends; and nobody with more weekends than the most any nurse of her role already had. The generator keeps going until no swap helps.

**Some misses remain.** When no swap passes all the checks, the miss stays, and the cards say so ("Unmet preferences: 2 in total", "Weekends in a row: 1 regular nurse over 2"). The app does not book an extra agency shift just to honour a preference or give a nurse a weekend off, because that would take paid hours from your regular nurses. This is the current choice while it is being tried, and it may change. If you want it, change the schedule by hand. One exception (version 1.27, Fairness Optimized only): a regular nurse still over your unit's weekend number gives a whole weekend to a per-diem nurse, then a regular nurse with room under her own number, then an agency nurse, usually in a trade for the other nurse's weekday shifts of that week so nobody's hours change, and outright only when she keeps at least her contract hours. The card then says "Weekends over the limit handed off: ..." with how many shifts went to whom.

**What this looks like.** On the demo hospital, regular nurses end up at about 83% to 94% of their contract hours, no one is on overtime, no per-diem or agency nurse is used, and shift-type preferences are met (the demo hospital is built so that every preference can be met). A nurse who is exempt from weekends has no weekend shift. Hours are only close to contract when the roster has enough people: if your regular staff cannot cover the shifts, some will be over and the generator will not leave places empty to keep them under.

**Generation takes about seven seconds or less on the demo hospital** (Med-Surg about 7 seconds, ICU under 2, one run each on an otherwise idle computer, counting the generation alone; the clean-up pass above, added in version 1.25, adds about a second). These are rough figures: they vary a little from run to run and with what else the computer is doing. The app makes five schedules each time (see "How the five schedules differ" below), and the step that moves weekend shifts between nurses stops as soon as no move helps (in the first build of version 1.14 it did not, and a run could take up to 45 seconds).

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
3. Generation starts, and you are taken to the **Schedule Variants** page to follow it. If the draft already has people on it, the app first asks **"Generate this schedule again?"**, because a new run replaces them, hand changes included (and closes any swaps, callouts and open shifts still waiting on it: the question says how many, of which kind, which nurses are told, and which nurses called out: a run does not read callouts and may put them on the same shift again, so check that shift afterwards; it is also asked when only such requests are there); **See the options already made** opens the page without starting anything. A published schedule is never generated: the button opens its options. The page shows a progress bar and two steps: **Building schedules** (the text above the bar counts "1 of 5" to "5 of 5") and **Choosing the fairest and the cheapest**. While it starts, the bar shows a moving stripe so you can see that generation has begun. Refreshing the page or going back to it does not start another run.
4. Generation typically takes a few seconds for a 6-week schedule.
5. When it is done, the schedule holds the **Fairness Optimized** option as its draft. The page shows that card and, when one was found, a **Cost Optimized** card you can apply instead (see below).

> **Note:** Generating a new schedule replaces all existing assignments. If you have manual changes you want to keep, do not regenerate. Use the assignment dialog to make individual edits instead.

> **If generation fails** for one schedule, nothing is replaced: the schedule keeps the assignments and options it had before, and the page says that generation failed. Generate again when you are ready. **Generate all units** is different: it clears the old drafts first, so a unit that fails is left empty (see "Generating every unit for the same dates" below).

---

## The Two Options: Fairness Optimized and Cost Optimized

Since version 1.23 the app offers two options. (Before, it offered three: Balanced, Fairness Optimized and Cost Optimized.)

Every time you generate, the app makes five complete schedules, each in a slightly different way (and the same five once or twice more when there are schedules before it; see "How the five schedules differ" below). It keeps only those that cover the shifts best: the fewest gaps in total, where a place left unfilled, a shift without a charge nurse, and an ICU or ER shift without an RN who can supervise each count as one gap (since version 1.25.1; before, it kept every schedule that covered as well as its usual way of scheduling, so the fairest could be one that left more places open than another). Coverage always comes first; fairness and cost only choose among the best-covered. From those it offers you two:

| Option                 | What it is                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Fairness Optimized** | The fairest of the schedules, judged in the order below. It is put on the schedule as the draft at once. It may cost more.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| **Cost Optimized**     | The cheapest of the schedules. It is shown only when it costs at least $50 less than Fairness Optimized. It is never fairer than Fairness Optimized: it is less fair on the order below, or as fair and gives a nurse extra hours that a per-diem nurse works in Fairness Optimized. It never leaves more shifts short, or more shifts without a charge nurse or supervisor, than Fairness Optimized. A cheaper schedule that gives no nurse under her contract hours fewer hours than Fairness Optimized does comes first; only when there is none is one that does shown, with those nurses named on the card, and applying it needs a reason (version 1.28). |

Both options obey exactly the same hard rules. Neither changes how many people a shift needs. Cost Optimized may give a nurse who is under her contract hours fewer hours than Fairness Optimized does, and then says so on the card (see "When Cost Optimized takes hours from a nurse" below).

### How fairness is judged

The app compares two schedules step by step. The first step on which they differ decides, and at every step the lower number is fairer:

1. **Overtime shifts worked by staff.** Agency overtime does not count.
2. **The most overtime shifts on one nurse.**
3. **The most unmet preferences on one nurse.**
4. **Unmet preferences in total.**
5. **The longest run of weekends in a row beyond your unit's limit.** A run within the limit counts as none.
6. **How many regular nurses work more weekends in a row than the limit.**
7. **The most weekends over your unit's weekend number on one regular nurse** (version 1.26).
8. **Weekends over the number in total.**
9. **The widest gap in weekends over six months** (version 1.35): how far the nurse with the most weekends beyond her fair number is from the nurse with the fewest. Only when there are schedules before this one. See "Too few weekends" in the Scheduling Rules guide.
10. **Single-day weekends:** a regular nurse working only Saturday or only Sunday of a weekend, when the other day is not one she asked off.
11. **Saturday and Sunday days off not met** of regular nurses (they give way to steps 5 to 10).

Before version 1.26 steps 7 and 8 were the most weekend shifts on one regular nurse and the weekend shifts of regular staff in total; options made before then are still read that way.

So overtime asked of staff comes first, then preferences, then weekends. For preferences and for weekends the app looks first at the nurse who is worst off, and only then at the total; for weekends it looks at weekends in a row before the number of weekend shifts. For example, a schedule in which no nurse has more than 4 unmet preferences is fairer than one in which one nurse has 11, even if the second has fewer unmet preferences in total.

Who is counted:

- **Staff overtime:** everyone who is not an agency nurse, per-diem nurses included. A shift is overtime when it takes the nurse over 40 hours in a Monday to Sunday week.
- **Unmet preferences:** every nurse on the schedule, per-diem and agency nurses included. A shift counts one unmet preference for each of these it breaks: it is not her preferred shift type, it falls on one of her preferred days off, it falls on a weekend she asked to avoid. So one shift can count up to three. A nurse with no preferences on file has none. Since version 1.26 a Saturday or Sunday day off of a regular nurse who is not exempt from weekends is counted in step 11, not here.
- **Weekends over the number and single-day weekends:** full-time, part-time and float nurses who are not exempt from weekends and work at least one weekend of this schedule. A weekend is Saturday and Sunday together: she works it when she works either day. Weekends she works in another unit's schedule in the same dates count toward her number; only weekends over it that she works in this schedule are counted here.
- **Weekends in a row:** full-time, part-time and float nurses. Saturday and Sunday of one weekend are one weekend. Weekends she works in another unit's schedule, or in the schedules before this one, count (version 1.34; until then only the 7 days before).

When two schedules are equal on all eleven steps, the cheaper one is chosen when every schedule has a dollar figure.

### Why Fairness Optimized can cost more

When a shift needs someone beyond the nurses' contract hours, the fairest schedule is usually the one that books an agency nurse before it asks a staff nurse for an overtime shift, because staff overtime is the first thing fairness is judged on. Agency costs more. There is no cost limit on Fairness Optimized, so on a roster that is short of staff it can cost thousands of dollars more than Cost Optimized. In testing, on twelve-week Med-Surg rosters with vacancies and long leave, Fairness Optimized had no staff overtime and 19 to 21 agency shifts, and Cost Optimized was $7,400 to $10,800 cheaper with 17 to 22 staff overtime shifts. If the cost matters more to you, apply Cost Optimized.

### What a card shows

Each card has its name and status, then one sentence about it ("The fairest of the schedules built: staff overtime first, then preferences, then weekends." or "The cheapest of the schedules built."), followed by "Full coverage achieved." or what is not covered (shifts short of a required role, shifts without a charge nurse, ICU or ER shifts without an RN supervisor). Lines with a long explanation show who and how many; click the question under it, for example **Why do days off give way?**, for the rest. Then:

- **Estimated cost as generated $286,890**
- **Staff overtime:** "none", or for example "17 shifts · most for one nurse 5 (Denise Walker)"
- **Unmet preferences:** "none", "1 (Marcus Reyes)", or for example "143 in total · most for one nurse 28 (Carol Ramirez)". It is always the number the fairness order compares.
- **Weekend days off that gave way** (only when it happened): for example "10 shifts, 7 nurses", right under the line above and never counted in it. A regular nurse's Saturday or Sunday day off gives way when keeping it would put another nurse over the weekend limit or the most weekends in a row, or leave another nurse a single-day weekend. The fairness order ranks these days off last (step 11), so Fairness Optimized can have more of them than Cost Optimized. The schedule page has the same two lines, and the same two rows under Fairness Flags, for the schedule as it stands now. The audit entry of Fairness Optimized says the line with its reason.
- **Weekends worked** (version 1.26): "no regular nurse over 3 of 6", or for example "2 regular nurses over 2 of 4 (most: 3, Marcus Reyes) · 4 single-day weekends not asked for; 9 more follow a nurse's own day off" (3 or 2 is your unit's weekend number for this schedule's length, 6 or 4 the weekends in it). A single-day weekend is a Saturday or a Sunday worked without the other. When the other day is one the nurse asked to have off, it follows her own wish and does not count against the schedule; both numbers together are what you see on the calendar. Options made before version 1.26 show the older line instead, for example "Weekend shifts: 4 to 11 per regular nurse (most: Raymond Patterson) · 131 by regular staff".
- **Weekend shifts handed off** (version 1.27, Fairness Optimized only, only when it happened): for example "Weekend shifts handed off so that no regular nurse works more than 2 of 4 weekends: 4 shifts to per-diem (2) and agency (2), 2 of them traded for the taker's weekday shifts of the same week" (or "4 shifts to agency" when they all went to one kind of nurse): weekend shifts of a regular nurse over your unit's weekend number that went to someone else (see "Some misses remain" above).
- **Weekend shifts kept with agency** (version 1.27, Fairness Optimized only, only when it happened): for example "3 weekend shifts stay with agency so that no regular nurse works more than 2 of 4 weekends": agency weekend shifts that a regular nurse was free to take without overtime, kept with agency because she would have gone over your weekend number (or, "more than 2 weekends in a row", over your weekends-in-a-row limit). A nurse below her contract hours is never held back by the weekend number for a shift that fits her wishes. The audit entry of Fairness Optimized carries the same line.
- **Charge nurse or supervisor added in the final check** (version 1.27.1, either option, only when it happened): for example "Charge nurse or supervisor added in the final check: 1 nurse gave up their shift (agency, per-diem, on overtime that week, or still at contract hours)" or "1 shift keeps one extra nurse, because the charge nurse or supervisor had to join and nobody on the shift could give up a place". At the very end the generator may bring a charge nurse or ICU supervisor onto a shift that already has all the nurses it needs. Someone then gives up her place only if that costs her nothing she is owed (a nurse floated in from another unit only when the shift would be overtime for her); otherwise the shift keeps one nurse more than it needs, which you can send home or move. The audit entry carries the same line.
- **Weekends in a row:** "no regular nurse over 2", or for example "1 regular nurse over 2 (longest 3: Marcus Reyes)" (how many regular nurses work more weekends in a row than your unit allows, and who has the longest run; the number is your unit's limit). When a run over the limit began in an earlier schedule, the line ends "counting the weekends before this schedule". Options made before version 1.24 do not have this line.
- **Per-diem nurses with many weekends** (version 1.41.2, only when it happens; since 1.41.3 on the schedule page too): for example "Natalie Price (per diem) works 5 weekends in a row, Jan 23 to Feb 21, earlier schedules counted, and 4 of the 4 weekends in this schedule. These are days the nurse offered; the app does not limit a per-diem nurse's weekends." The other weekend lines are about your regular nurses. A per-diem nurse works only days they offered, and the app does not limit how many of those are weekends. This line names one who works more weekends, in a row or in the schedule, than a regular nurse may. It is information, not a flag, and does not change which schedule is picked. If it is too much for that nurse, change the shifts by hand. When a schedule for later dates exists, its weekends are counted too, and the line says so, with how many of the weekends in the run are in this schedule (version 1.41.4): "5 weekends in a row, Jan 23 to Feb 21, 1 of them in this schedule, the schedule that follows ("Med-Surg Jan25") counted".
- **Looked back at** (version 1.34): which earlier schedules the weekends in a row were counted with, as they were when the option was made, for example "Looked back at: Med-Surg Jan 2027 (draft)", or "No earlier schedule found: everyone starts level." If you publish or change the earlier schedule afterwards, generate again to have it counted.
- **"Made with a later schedule in view: Med-Surg Jan25 (draft)."** (version 1.41.1, only when there was one): a schedule for later dates existed already when this one was made. When the app compared the schedules it built, it counted the weekends worked there, and so prefers one with fewer regular nurses over the limit across the two. That does not rule out a run that is too long: the card names the regular nurses who have one. The result can differ from the one you got before that schedule existed.
- **Agency:** "none", "1 shift" or "19 shifts"
- **Hours past contract** (version 1.41, Fairness Optimized only, only when it happens): for example "1 nurse works past contract hours. No per-diem nurse of the same role could take those shifts without one of these: a broken rule, or a day not offered; more than 40 hours in a week, or than that nurse's own maximum; a shift or day that nurse asked not to work; more weekends, in all or in a row, than the unit allows; a weekend shift for a weekend-exempt nurse; a night straight into a day, or into leave; a shift without its charge nurse or supervisor; a schedule less fair to the regular nurses; or a nurse left below contract hours, for the schedule or for a week. Tiffany Ross: 108 hours (contract 96)". The app gives such shifts to per-diem nurses first; this line names whoever is left.

When several nurses share the most, the line says how many instead of a name: "most for one nurse 4 (2 nurses)", or on the weekend line "(most: 2 nurses)", and on the weekends-in-a-row line "(longest 3: 2 nurses)". A nurse who has left the roster since is shown as "A nurse no longer on the roster". Names are shown to managers only, as on the schedule itself.

The **Cost Optimized** card adds, under its figures:

- **"$7,549 less than Fairness Optimized"**.
- **"Gives 1 nurse hours past contract that per-diem nurses cover in Fairness Optimized. That is cheaper: a per-diem hour costs more than the nurse's own."** (version 1.41, only when it happens; the second sentence only when the hourly rates on file say so), with one line per nurse: "Tiffany Ross: 144 hours here, 96 in Fairness Optimized (contract 96)". The app does not know whether the nurse wants those hours, so ask first. When you press **Apply**, a window shows the same lines. It asks for no reason; the lines go into the change log.
- **"Less fair because: ..."** This names every step of the fairness order on which Cost Optimized is worse, in that order, with both numbers. For example "Less fair because: 17 staff overtime shifts where Fairness Optimized has none." or "Less fair because: one nurse has 11 unmet preferences where the most in Fairness Optimized is 4." Cost Optimized can still be better on another step, for example fewer unmet preferences in total. The card shows both sets of figures, so you can see that too. What decides is the first step where they differ.
- **"Also: ..."** (version 1.38.1, only where Cost Optimized is worse): two flags of the schedule page that the fairness order does not compare, for example "Also: 13 shifts past a nurse's contract hours for a single week where Fairness Optimized has 5; 12 holiday flags where Fairness Optimized has 5." The schedule page shows the same numbers once you apply the option. The first counts shifts that take a nurse past the weekly contract in that one week, so it can be above 0 when nobody is past contract for the whole schedule. They are counted when you open the page, so when something has changed since the options were made the line starts "Also, counted today:" (version 1.38.2).
- **"Changes N of M assignments compared with Fairness Optimized."** M is how many assignments Fairness Optimized has; N is how many of Cost Optimized's assignments are not in it.
- **"See the N changes"** (folded). Open it to see each changed shift, for example **Mon, Feb 8 · Night** with "Carol Ramirez instead of Angela Torres": who works that shift in Cost Optimized instead of whom in Fairness Optimized.
- **Score details** (folded), then **Apply** and **Reject**.

Every card has **Score details** (folded): bars for Coverage, Cost, Preferences met (all wishes, weekend days off included) and Skill Mix. There is no overall percentage: it mixed in the old weekend percentage, so it could show Cost Optimized as the better schedule overall. The Cost bar counts overtime, agency and float shifts, not dollars: one overtime shift moves it only a fraction of a point on a six-week schedule, which is why the cards lead with counts and dollars. There is no weekend percentage on the cards any more: it went up when regular staff simply worked more weekend shifts, with nobody treated more evenly. The counts above do not.

**Which numbers are "as generated".** The staff overtime, unmet preference and weekend figures, and the names on the card, are saved when the schedule is generated, so a card always agrees with the choice that was made, even if you later change a nurse's preferences or employment type. The fewest weekend shifts per nurse and the agency count are read from today's staff records, and dollars are at today's hourly rates. A change made by hand since generation is in none of the counts. The card marked "active" adds what the schedule costs now, when that differs: "The schedule now costs $12,960 (it has changed since it was generated)."

### When there is only one card

When nothing at least $50 cheaper than Fairness Optimized was found, or the only cheaper schedules were not allowed, the page shows the Fairness Optimized card, and beside it a note as large as a card, **"No cheaper schedule found"** (or "No second option found" when staff have no hourly rates), with a line that starts **"Cost check:"** and says why:

- "A cheaper schedule was found, but it covers less than Fairness Optimized: more places unfilled, or more shifts without a charge nurse or supervisor." (Since version 1.25.1 a cheaper schedule is never offered if it leaves more places unfilled, more shifts without a charge nurse, or more ICU or ER shifts without a supervisor than Fairness Optimized, even when it makes up for it elsewhere: the two cards always differ in fairness and cost, never in how the shifts are covered.)
- "A cheaper schedule was found, but it gives a nurse who is below her contract hours fewer hours than Fairness Optimized does." (Only on options made with versions 1.25.1 to 1.27.1. Since version 1.28 such a schedule is shown as Cost Optimized with the nurse named; see below.)
- "No overtime or agency to remove, and no schedule at least $50 cheaper was found." (Fairness Optimized has no overtime and no agency shift.)
- "The only overtime left is on charge shifts, and no schedule at least $50 cheaper was found." (Its only overtime is on charge shifts and it has no agency shift.)
- "No schedule at least $50 cheaper was found."

Each sentence says only what was checked: another schedule can still be cheaper by less than $50. On a well-staffed roster one card is normal. Paid hours are fixed by the shifts your units must fill and by your nurses' contracts, so with no overtime and no agency there is little money to move.

### When Cost Optimized takes hours from a nurse

On a unit with more nurses than shifts, every nurse can be under her contract hours in every schedule. A cheaper schedule then often moves an agency or per-diem shift to a regular nurse and takes one shift from another regular nurse who is also under her hours. Since version 1.28 the app shows that schedule as Cost Optimized, but only when no cheaper schedule leaves every nurse with at least her Fairness Optimized hours. Its card starts with a highlighted note:

- "This schedule takes 1 nurse below contract hours." when that nurse has full contract hours in Fairness Optimized, or "This schedule gives fewer hours to 1 nurse who is already under their contract hours." when not (it says both when it does both)
- one line per nurse, most hours lost first: "Yolanda Long: 240 hours here, 252 in Fairness Optimized (contract 288)". After five nurses the note says "and 2 more"; the full list is in the apply window and in the change log.
- "Applying it needs a reason."

When you press **Apply** on that card, a window lists every such nurse with her hours and asks why you are applying it (at least 5 characters). The reason, the nurses and their hours go into the change log with the apply. Without a reason the schedule is not applied. Applying Fairness Optimized, or a Cost Optimized card without this note, never asks for a reason.

### Dollars and hourly rates

- **Cost Optimized is judged in dollars.** It is offered when it costs at least $50 less than Fairness Optimized. This needs an hourly rate for every nurse who works on the schedules being compared.
- **When some rates are missing**, dollars are not compared at all. Cost Optimized is then offered only when it uses no more agency shifts, no more overtime and agency shifts together, scores better on the Cost score, and is less fair than Fairness Optimized.
- **The check is made when the schedule is generated**, at the rates of that moment. If you type rates afterwards (the usual order when you import first), or another unit is generated, an offered Cost Optimized can turn out to cost more; its card then says "It costs more than Fairness Optimized at today's rates. Generate again to re-check."
- **Rates can change both cards.** Two of the five schedules use hourly rates when they are made, and the cheaper of two equally fair schedules goes on the Fairness card.
- Each card's dollar figure comes from each person's hourly rate (base pay plus overtime only). One line under the cards says "Estimate: base pay, with overtime at 1.5× over 40 hours in a Monday–Sunday week. Shift differentials and benefits are not included." Staff with no rate are left out and the card says how many ("N staff have no hourly rate: H h not costed.").

### How the five schedules differ

All five follow the same hard rules and the same order of choice for nurses within their contract hours. They differ in who works a shift that no nurse within contract can take, and in what each one tries to improve:

1. **The usual way:** a nurse with no overtime first (a per-diem nurse counts), then a staff nurse on one extra shift (up to 48 hours that week), then an agency nurse. Afterwards it takes the weekend exchanges that cost nothing (see below).
2. **A complete schedule made the fairness way:** an agency nurse with no overtime comes before asking a staff nurse for an extra shift.
3. **The usual schedule adjusted the fairness way:** weekend shifts shared more evenly (never by adding an unmet preference), then staff overtime that is not a charge shift handed to an agency nurse who can take it without overtime.
4. **A complete schedule made the cost way:** whoever costs least for that shift at her hourly rate (a lower-paid nurse's straight time before a higher-paid one's, a per-diem nurse before a dearer overtime shift, overtime before agency when it is cheaper). This works only when every nurse who could take the shift has an hourly rate; if one of them has none, that shift is filled the usual way. Rates are never guessed.
5. **The usual schedule adjusted the cost way:** overtime reduced and weekends rebalanced using hourly rates.

In all five, a nurse who is exempt from weekends is the last choice for a weekend shift. Whichever of them comes out fairest is Fairness Optimized and whichever is cheapest is Cost Optimized. Any of the five can end up on either card. Since version 1.34.1, when a nurse arrives with weekends in a row from an earlier schedule, or already works the first weekends of a later one, the same five are also made without counting those weekends, and all of them are compared. This way a shorter run of weekends is never paid for with an uncovered shift, more staff overtime or a missed preference. It takes about twice as long. Since version 1.35 the weekends of the last six months also decide who goes first for a weekend, so this happens whenever there are schedules before this one, and on a tight unit the five are made a third time, counting only the weekends in a row. Runs differ: which schedule is fairest can turn on one unmet preference, so two runs of the same roster can put different schedules on the cards.

**Weekend exchanges that cost nothing.** When the app makes its usual schedule, it looks once more for exchanges of a weekend shift and a weekday shift between two regular nurses that share weekends more evenly and cost nothing: everybody keeps exactly the paid hours she had, nobody gets more overtime, every shift keeps its staffing, its charge nurse and its supervisor, and no more preferences are missed in total. Only the usual schedule gets this step. So when Fairness Optimized is one of the other four, an exchange like that may still be possible on it. You can make it by hand on the schedule page.

**Extra shifts are shared out.** When every nurse who could take a shift would go over 40 hours with it, the generator picks the one who has had the fewest weeks over 40 hours so far, then the one furthest below her own contract that week. So the same part-timer is not asked week after week. The charge nurse place is the exception: it goes to whoever can lead the shift, because spreading it left a shift without a charge nurse in testing.

**Overtime that a simple move removes is removed.** After a schedule is made, the generator looks at every overtime shift. If one of that nurse's shifts that week can go to another nurse of the same role who stays at 40 hours or under, it moves it. If that nurse is not free, it also tries a two-step move: a third nurse takes one of the second nurse's shifts, so the second nurse can take the overtime nurse's shift. Every move keeps every rule (rest, leave, availability, the 60-hour limit, charge and ICU supervision). Agency nurses are never used for this, and nobody exempt from weekends is put on a weekend. This check runs again at the very end, after the hours are shared out, until nothing more can be moved. Overtime that is left is overtime no such move can remove, for example a charge shift only one or two nurses can lead.

**Agency shifts are checked again near the end.** The generator uses an agency nurse only as a last resort. Later steps move shifts between nurses, and can move an agency booking to another day, so by the end someone cheaper may be free: a staff nurse under her contract hours, or a per-diem nurse who offered that day. Before the final pass, every agency shift is looked at again and given to such a nurse when the generator would have chosen her over the agency nurse in the first place: she would not go over 48 hours that week (one extra shift at most), every rule still holds (leave, rest, availability, the 60-hour limit, charge and ICU supervision), and she is not, for example, a weekend-exempt nurse on a weekend. In the schedules made the cost way, when everyone involved has an hourly rate, the 48-hour limit does not apply and the cheaper person keeps the shift. The overtime check that runs with the final pass also looks at every agency shift: when a staff or per-diem nurse can take it without going over 40 hours, directly or after another nurse takes one of her shifts that week, the agency shift goes to her.

**The fairness way keeps an agency nurse on a weekend rather than give one nurse too many weekends in a row.** In the schedules made the fairness way, neither check above gives an agency nurse's Saturday or Sunday shift to one of your regular nurses (full-time, part-time or float) when she would then work more weekends in a row than your unit allows (Settings → Units → Max Consecutive Weekends); per-diem nurses, who offer their own days, are not held to it. In testing on a twelve-week test roster with vacancies, this cost more and the nurse with the most weekend shifts went from 20 of the 24 weekend days to 13; Fairness Optimized is usually, but not always, one of these schedules.

**Weekend balancing.** Each schedule's weekend-balancing step moves weekend shifts from nurses with a high share of weekends among their own shifts to nurses with a low one, among regular staff (full-time, part-time and float), and never gives weekend shifts to per-diem or agency nurses to do it.

All schedules also apply a **capacity-spreading preference**: when two staff members are otherwise equally suitable for a shift, the one who has worked fewer hours that week is preferred. This mirrors what a charge nurse naturally does when filling a gap ("who has the most availability this week?") and reduces the chance of one nurse building up overtime while another is underused.

### Options made before version 1.23

A schedule generated before version 1.23 has the three older options (Balanced, Fairness Optimized and Cost Optimized). They are not shown. The page says: "These options were generated by an earlier version. Generate again to compare Fairness Optimized and Cost Optimized." The schedule's own assignments are not changed; generate again when you want the two options.

**When the Cost card is offered (version 1.18.1; superseded by the two-card design, 1.23.0).** The Cost card is offered whenever its schedule removes at least one overtime, agency or float shift compared with Balanced, with every place still filled and every charge nurse still in place. Even one overtime shift saved is enough.

### On the demo hospital

Measured on 12 December 2026, two runs of each sample, six-week schedules:

- **Default sample.** It needs no overtime, per-diem or agency. On Med-Surg one run showed a Cost card at $90 less and the other showed one card ("Cost check: No overtime or agency to remove, and no schedule at least $50 cheaper was found."). On ICU both runs showed a Cost card at $60 less. These Cost cards differ only in who works which shift, and read for example "Less fair because: one nurse has 5 unmet preferences where the most in Fairness Optimized is 3."
- **Short-staffed sample.** To see the options differ more, download **"Short-staffed sample (two RN vacancies)"** on the Import / Export page (see "Import / Export" in the Using the App guide). It is the same hospital without two full-time Med-Surg RNs; per-diem nurses fill the gap without overtime. On Med-Surg the Cost card was $282 and $492 less. Fairness Optimized: no nurse with more than 4 unmet preferences, 30 to 39 in total. Cost Optimized: one nurse (Brian Sanders) with 11, 45 in total, and 6 to 7 more weekend shifts for regular staff. Its card reads "Less fair because: one nurse has 11 unmet preferences where the most in Fairness Optimized is 4." ICU is the same as on the default sample.

### Applying the Other Option

If you prefer Cost Optimized:

1. Go to the **Schedule Variants** page for your schedule.
2. Find the **Cost Optimized** card.
3. Click **Apply**. This replaces the current assignments with that option's roster. If swaps, callouts or open shifts are still waiting on the schedule, they are closed, and a window says so first. It also names the nurses who called out and says whether this option puts them back on that shift; if it does, log the callout again afterwards.
4. The schedule page refreshes automatically.

If you approved leave after the options were made, applying one does not put that nurse back on her leave days. Those places are left open, and the message says how many: "2 shifts were left open: leave was approved after this option was made." Fill them before you post the schedule, or generate again.

What you apply is the schedule its card was made from. Going to Cost Optimized and back to Fairness Optimized gives the same schedule as when it was generated, with the same flags, if nothing else changed in between. Leave you approved, a nurse's record you edited, another unit's schedule that changed (it can move overtime marks) or a rule setting you changed can make a difference. Changes you made by hand are replaced. Before version 1.41.4 the flags "Shifts outside the home unit" went missing when an option was applied.

You can switch back at any time: every option that is not active shows an **Apply** button, whether it was applied before or set aside. An option that is not on the schedule is marked **not applied**. When Cost Optimized was not offered there is only the "Cost check:" note and nothing to apply.

---

## What the Colours Mean in the Grid

The schedule page has two views, **By nurse** and **By day** (see [Using the App](09-using-the-app.md)). A small key above each explains its marks. The colours below are those of **By day**; **By nurse** uses the same outline colours for a person's box and for the Cover rows.

**The circle next to a name shows the person's role:**

- **Blue** - RN
- **Teal** - LVN
- **Purple** - CNA
- **Dark grey-blue** - Agency (a nurse from an outside agency, whatever her role)
- **Neutral grey** - a role the app does not know

A small blue shield next to a name marks the **charge nurse**.

**The coloured outline of a shift box shows how that shift stands:**

- **Red** - Rule broken
- **Yellow** - Fairness flag
- **Blue** - Extra staff
- **Green** - Fully staffed
- **Orange** - Short or no charge nurse
- **Grey** - Empty

If a shift has more than one of these, the app shows the most serious one: red first, then yellow, blue, green and orange.

---

## Reading the Violations Report

After generation (or after any manual edits), the schedule page shows how many rules are broken above the grid, and which ones in the boxes below it.

### Hard Violations — Must Fix

Shown in **red**. These represent situations that are unsafe or non-compliant — for example, a shift with too few staff, or a charge nurse requirement that could not be met. A rule that protects a nurse must be fixed before the schedule is published; open staffing gaps can be published with a recorded reason.

> **Publish is blocked while a rule that protects a nurse is broken.** If the schedule breaks one (rest between shifts, 60 hours, overlapping shifts, approved leave, competency, days in a row, per-diem availability, unit training, on-call limits), the Publish button shows a lock icon and displays how many issues must be fixed first; they are listed at "Still to fix" under the grid. An open gap beside them does not stop publishing: once the issues are fixed you can fill it, or publish with a recorded reason. If the only problems are open staffing gaps (too few staff, no charge nurse, no supervisor for a Level 2 nurse, over the patient-to-nurse ratio), the button reads "Publish with N open gaps" and asks for a reason, which is recorded in the audit trail.

- Each red entry shows the rule that was broken and how many shifts are affected.
- **Still to fix**, under the grid, lists each one with its day, shift and person. Click a line, or any **red-bordered shift** in the grid, to open the shift and fix it.

### Soft Violations — Schedule Quality

Shown in **yellow**. These are not rule breaches but indicate that the schedule is not ideal — for example, a nurse is working a shift type they prefer to avoid, or someone works more weekends than your unit's weekend number.

The Fairness Flags box shows two breakdowns:

**By rule** — which optimisation rules fired and how many times. Common ones include:

- _Unmet preferences_ — staff assigned to a shift type, day, or weekend they prefer to avoid
- _Weekend days off that gave way_ — a regular nurse works a Saturday or Sunday they asked to have off, for another nurse's weekend
- _Weekends Over the Limit_ (called _Weekend Shifts Required_ before version 1.26) — a regular nurse works more weekends than your unit's weekend number for this schedule's length; one entry per weekend over, on her first shift of that weekend
- _Overtime_ — a nurse's hours exceed their contract hours for the week

**Affected staff** — every nurse with at least one flag, the most first; the first six, and **Show all** for the rest. This tells you at a glance who is most impacted. For example:

```
Alice Smith    8 flags
  Preferences · Weekends Over the Limit

Bob Jones      3 flags
  Overtime
```

A small number of soft violations is normal and unavoidable — especially preference mismatches on ICU shifts where competency requirements limit which staff can work. If the count is high, compare the two options on the Schedule Variants page, or swap the most-affected staff members by hand.

### Viewing Violations for a Specific Shift

Click any shift cell in the grid to open the violations detail panel for that shift. Violations are grouped into two sections:

- **Hard Rule Violations (red)** — issues to resolve before publishing: a rule that protects a nurse must be fixed; an open staffing gap (too few staff, a missing charge nurse) can be published with a recorded reason.
- **Soft Rule Violations (yellow)** — preference and fairness penalties for this shift. This includes both shift-specific issues (such as a nurse assigned to a shift type they prefer to avoid) and schedule-wide patterns (such as overtime or consecutive weekends). Schedule-wide items are marked with a **Schedule-wide** badge so you know the issue spans more than just this shift.

---

## Automatic Hard-Violation Repair

After the initial schedule is built, the system runs an automatic repair pass before finalising the roster. This pass looks for any remaining hard violations — missing charge nurse, missing Level 4+ ICU supervisor, understaffed slots — and attempts to resolve each one without manager involvement.

What it tries depends on the kind of problem.

**A missing charge nurse** is first looked for among the nurses already on the shift: if one of them may be charge (an RN, charge-qualified, Level 4 or 5), she is marked as the charge nurse, a Level 5 before a Level 4 (since version 1.25.1; before, a nurse moved onto the shift could work it unmarked while the shift was reported without a charge nurse). Every schedule the app makes ends with the same check, so a shift is reported without a charge nurse only when nobody on it may be charge.

**When nobody on the shift may be charge, or for a missing ICU/ER supervisor**, two approaches are tried, in order:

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
- **If one unit fails, the others still finish.** The list on the Schedule Variants page (it is also shown when you start the run from the schedule page, even if it has already finished) shows each unit with its progress and result, says which failed and why, and has a **View ... options** link for each one that finished. A unit with no staff or no shifts is skipped and the list says why ("ICU has no staff who can work there."); the other units still run. A unit that failed is empty: the earlier schedules of all units are cleared when the run starts, so that no nurse is booked twice, and the list says "Its earlier draft was cleared when this run started." Generate that unit again. If requests were still waiting on the draft (swaps, callouts, open shifts), they were closed when it was cleared, and the list says how many. If the server was restarted during a run, the unit shows "Not finished: the server restarted during generation. Its earlier draft was cleared when this run started. Generate it again." and you can generate again.
- **An earlier unit's Cost Optimized option is older than the later units.** For each unit that finished before the last one did, the page says: "Its other options were made before the later units were generated; applying one re-checks it against them." Applying one tells you if it clashes with a later unit's shifts.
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
| **Xh this week**                  | Total hours in the same week as this shift, _including_ this shift. Shown in amber if a part-time nurse is above their contract hours.                                                                 |
| **(contract: Xh)**                | Shown for part-time staff only. If their total is at or above this number, the text turns amber — they are working extra hours above their contracted level.                                           |
| **OT** (red badge)                | This nurse is working overtime this week — their total hours for the week exceed 40h. The badge appears on every shift that falls in the overtime zone, not just the first one to cross the threshold. |
| **Preference mismatches** (amber) | Shift type conflict, preferred day off, or weekend avoidance — same indicators as for available staff.                                                                                                 |

Click **Remove** to take a nurse off the shift. If the shift was in a swap request, a callout or an open shift, the app keeps her name on it, crossed out, and she cannot be added to that shift again. Waiting swap requests for it are denied, and both nurses are told.

#### Available Staff

If the shift still has an open callout or open shift when you add someone, a note tells you. Close that request if this nurse covers it.

Each eligible staff member shows a detail line to help you make the right choice:

| Indicator                        | What it means                                                                                                                                                                      |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Xh this week**                 | Hours already worked in the same week as this shift. Lower is better — they have more capacity.                                                                                    |
| **(contract: Xh)**               | Shown for part-time staff. If their weekly hours are already at or above this number, the text turns amber — they are working above their contracted hours even before this shift. |
| **Would be overtime** (red)      | Assigning this shift would push the person above 40 hours for the week, incurring overtime pay. Choose someone without this badge when possible.                                   |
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
Yes. Each run replaces the previous assignments and creates fresh options. Previous options are deleted. A run that fails replaces nothing: the previous assignments and options stay as they were.

**Does generation affect leave, callouts, or PRN availability?**
No. Generation reads those records and respects them as constraints, but it does not modify them.

**Why are there so many preference soft violations?**
On ICU and ER shifts, competency requirements mean only a subset of staff are eligible. When the eligible pool is small, some nurses will inevitably be assigned to shifts that don't match their preferences. From version 1.14 the generator already puts nurses on the shift type they prefer whenever it can without leaving a place empty or adding overtime, so what is left is mostly what the rules force.

**Can I mix auto-generated and manual assignments?**
Yes. After generation, you can open any shift and add, remove, or change assignments individually. Those changes are preserved unless you regenerate.

**Will I get the same schedule if I generate again?**
Yes, as long as nothing it is made from has changed (version 1.40). The same file, preferences, leave, rates and rules give the same schedule and the same options, also after the same file is imported again. So if the page says no cheaper schedule was found, pressing again does not change that; changing the data can. Three things are easy to miss:

- **Your other schedules for the unit count, before and after this one.** The app looks at the weekends just before and just after. If you make January, then February, and then generate January again, January can come out differently, and a cheaper option can appear or go.
- **The other unit's schedule for the same weeks counts,** when a nurse works in both. Med-Surg, then ICU, then Med-Surg again can change Med-Surg. **Generate all units for these dates**, pressed twice, gives the same both times.
- **The order of the rows in the staff file counts.** When two nurses are equal in everything, the one higher in the file goes first. Sorting the file another way gives another schedule, made by the same rules.

The app does not try every possible schedule, so "no cheaper schedule was found" means none among the ones it made.

---

_Last Updated: December 2026, v1.40.1_
