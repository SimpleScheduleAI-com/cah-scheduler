# Configuration

[← Back to Index](./README.md) | [← Previous: Handling Callouts](./07-handling-callouts.md) | [Next: Using the App →](./09-using-the-app.md)

---

## What Can Be Configured?

Every hospital is different. The CAH Scheduler lets you customize:

1. **Units** - Define your hospital's units and their specific rules
2. **Holidays** - Set which days count as holidays
3. **Rules** - Adjust scheduling rules and their parameters
4. **Census Bands** - Define staffing levels based on patient count
5. **Shift Definitions** - Create your shift types
6. **Hourly rates** - Optional. Enter each person's hourly rate on the Staff page, or in the **Hourly Rate** column of the Staff sheet when you import, and the app can estimate what a schedule costs. Without a rate, that person's hours are left out of the cost figures (see [Using the App](./09-using-the-app.md)). **Who can see the rates:** nurses never see a rate or a dollar figure, but only when the app runs with full sign-in (`AUTH_ENABLED=true` and no `AUTH_SCOPE`). With sign-in off, or with `AUTH_SCOPE=nurse_only` (the demo setting), anyone who can open the site sees every rate, and the workbook you download from the Import / Export page now contains the pay rates. In those modes do not enter real rates, and treat an exported workbook as a pay file.

---

## The Hospital's Time Zone

The app needs to know what time it is at your hospital, for example to tell whether a shift is already over when you approve leave. The computer it runs on may be in another time zone.

The app uses US Central time (Texas) unless the person who runs the server sets another one. The setting is an environment variable, not a page in the app:

| Setting              | Example          | When it is not set            |
| -------------------- | ---------------- | ----------------------------- |
| `HOSPITAL_TIME_ZONE` | `America/Denver` | `America/Chicago`: US Central |

Use a name from the standard time zone list, such as `America/New_York`, `America/Denver` or `America/Los_Angeles`. Summer and winter time are handled for you. If the name is not a real time zone, the app uses US Central and writes a line in the server log.

---

## Unit Configuration

### What Is a Unit?

A **unit** is a distinct area of the hospital with its own staff and patients.

**Examples:**

- ICU (Intensive Care Unit)
- ER (Emergency Room)
- Med-Surg (Medical-Surgical Floor)
- OB (Obstetrics/Labor & Delivery)

### Why Configure Units?

Each unit may have different rules:

- ICU might require more weekend coverage
- ER might have different escalation priorities
- Med-Surg might have different patient ratios

### Unit Settings Explained

| Setting                             | What It Controls                                                            | Example                                    |
| ----------------------------------- | --------------------------------------------------------------------------- | ------------------------------------------ |
| **Name**                            | Unit identifier                                                             | "ICU", "Emergency Room"                    |
| **Description**                     | Friendly description                                                        | "12-bed intensive care unit"               |
| **Weekend Rule Type**               | How weekend fairness is calculated                                          | "count_per_period" or "alternate_weekends" |
| **Weekend limit**                   | Most weekends a regular nurse works (Saturday + Sunday count as one)        | 3 (per 6-week period)                      |
| **Schedule Period Weeks**           | Length of scheduling cycle                                                  | 6 weeks                                    |
| **Escalation Sequence**             | Callout coverage order                                                      | Float → PRN → OT → Agency                  |
| **Min Staff — Day Shift**           | Minimum staff for any day shift. A floor under the census band              | 3                                          |
| **Min Staff — Night/Evening Shift** | Minimum staff for any night or evening shift. A floor under the census band | 2                                          |
| **Low Census Order**                | Who goes home first in low census                                           | Voluntary → OT → PRN → Full-Time           |
| **Callout Threshold Days**          | Days before shift to classify as callout vs open shift                      | 7 days                                     |
| **OT Approval Threshold**           | Hours requiring CNO approval                                                | 4 hours                                    |
| **Max On-Call Per Week**            | On-call shift limit                                                         | 1 per week                                 |
| **Max On-Call Weekends Per Month**  | Weekend on-call limit                                                       | 1 per month                                |
| **Max Consecutive Weekends**        | Before penalty applies                                                      | 2                                          |

### Weekend Rule Types

**Count Per Period:**

> "Everyone must work at least 3 weekend shifts in the 6-week schedule."
> Simple counting - work your share.

**Alternate Weekends:**

> "Work every other weekend."
> More structured - weekend 1 off, weekend 2 on, weekend 3 off...

### Escalation Sequence

This is the order used when someone calls out:

```
Default: Float → Per Diem → Overtime → Agency

You might change it to:
         Overtime → Float → Per Diem → Agency
         (if your OT cost is lower than float pool cost)
```

### Low Census Order

When census drops and you need to send people home:

```
Default: Voluntary → Overtime → Per Diem → Full-Time

Meaning:
1. First, send home VTO staff (they volunteered)
2. Then, staff on overtime (expensive)
3. Then, per diem staff
4. Finally, full-time staff (only if necessary)
```

**Note:** Agency is NOT in the low census order because agency contracts typically guarantee minimum hours - sending them home doesn't save money.

### Callout Threshold Days

This setting determines when leave-related coverage needs become "callouts" vs "open shifts":

```
Default: 7 days

If leave is approved and shift is within 7 days → Creates Callout (urgent)
If leave is approved and shift is beyond 7 days → Creates Open Shift (for pickup)
```

This is for posted schedules only. In a draft, approving leave takes the nurse off the shift and creates neither.

### Setting Up a Second Unit

Every unit needs its own shifts and its own staffing grid before it can be scheduled. The app creates both for you with sensible starting values, so a new unit is ready to schedule straight away. Do it all from the screens, in this order:

1. Go to **Units** and click **Add Unit**. Type the unit's name and save. The name cannot match another unit's name ignoring capital letters and extra spaces (the app says `A unit named "ICU" already exists.`).
2. The unit's card now shows its **Shifts** (a Day Shift 07:00 to 19:00 and a Night Shift 19:00 to 07:00, 12 hours each, charge nurse required) and its **Staffing grid** (four tiers, Low to Critical, with how many RNs, LVNs and CNAs a shift needs at each). These are starting values.
3. Change them to fit the unit. On a shift, click **Edit** to change the times (the hours are worked out for you; an end time earlier than the start means the shift ends the next day). On the grid, click **Edit** on a tier to change its patient range and the day and night numbers. Leave a night number blank to mean "same as day".
4. Give the unit its nurses on the **Staff** page. Click **Add Staff** (or **Edit** on a nurse who is already there) and choose the unit in **Home Unit**. The Home Unit list is your hospital's own units. If you have only one unit it is already chosen; with several you must choose one, or choose "No home unit (float pool)" for a nurse who belongs to none.
5. Go to **Schedule**, click **New Schedule**, choose the new unit and create the schedule.

**Do not use Import to add a unit.** Importing a workbook replaces everything the app holds, not just the rows in the file. It first deletes all staff and their preferences, all schedules with their shifts and assignments, scenarios, callouts, coverage requests, swap requests, leave, the audit trail, holidays, rules, and all units with their shifts and staffing grids; then it loads the file. Anything you did on the Units page (a changed shift time, an extra shift, an edited tier) or on the Staff page since the file was made is lost unless the file has it, and the app then gives every unit the standard Day Shift and Night Shift again. The **Download Template (.xlsx)** button on the **Import / Export** page downloads your current Staff, Units, Holidays, Census Bands and Staff Leave when the hospital has staff, but that file has no schedules, callouts or shift times, so importing it back loses them, and with them the record of who worked which weekends and holidays. Import is for first-time setup or starting over.

**Good to know**

- **Names are matched without regard to capital letters or extra spaces.** "icu" and " ICU " in an import file both mean the unit named "ICU". A unit name that is not on the Units sheet is kept as you typed it, and the import tells you which row. On the Staff page a nurse's unit can only be one of your units; if you ever see `No unit named "X". Add it under Units first.`, add the unit under Units first or pick another. A nurse saved before this check whose unit is not a current unit shows it marked "(not a current unit)" in her form.
- **Some safety rules go by the unit's name.** The ICU and ER rules (minimum competency level, Level 2 nurses need a Level 4 or 5 RN beside them) apply to a unit whose name contains the word ICU, ER, ED or Emergency. A unit called "Intensive Care" does not get them; call it "ICU".
- **A unit's name cannot be changed** once it has shifts, a staffing grid or staff.
- **A unit has one day shift and one night shift.** The schedule grid shows one of each per date, so **Add Shift** offers only Day or Night, and only a type the unit has no active shift of. With both active the button is off and the page says "A unit has one day shift and one night shift. To change times, turn a shift off and add a new one." Turning a shift on while another of its type is on is refused the same way.
- **A unit must keep one active shift.** The Units page does not let you turn off or delete a unit's last active shift ("A unit needs at least one active shift.").
- **A shift that schedules already use cannot be changed under them.** Its start time, end time and type are locked, and it cannot be deleted, as soon as any schedule has shifts built from it. You can still rename it, change the charge nurse and counts-toward-staffing settings, and turn it off. To use new times, turn the old shift off and add a new one.
- **A unit with people or schedules cannot be deleted.** Change its nurses' Home Unit first. The app has no screen yet to remove a schedule, so a unit that has had schedules stays. When a delete is allowed, the unit's shifts and staffing grid go with it.
- **Nothing you change on one unit changes another.** Each unit has its own shifts and grid.
- **A nurse works only in her home unit or a unit she is cross-trained for.** On the Staff page, **Cross-Trained Units** lists your other units; tick each one the nurse is trained for. The scheduler never places her in a unit that is neither her home unit nor ticked, and the rule checker shows "is not trained for" if someone does it by hand (rule 14 in [Scheduling Rules](./05-scheduling-rules.md)). Agency nurses are exempt.
- **A nurse with no home unit (float pool) works only where you tick her.** "No home unit (float pool)" no longer means "any unit". Tick at least one unit under Cross-Trained Units. A nurse with no home unit and no cross-trained unit could be scheduled nowhere, so the Staff page will not save her ("A float-pool nurse needs at least one unit she is trained for. Tick her units under Cross-Trained Units."), the import warns about her row, and the Staff list shows an amber **No unit** badge on any nurse stored that way.
- **Units now know about each other's schedules.** When you schedule a second unit for the same dates, the scheduler works around the first unit's shifts: a nurse trained for both is never on two shifts at once, always has 10 hours' rest and does not go over 60 hours in 7 days across both. Generating one unit again does not change the other unit's schedule. See [Generating Schedules](./11-generating-schedules.md).

**If the app refuses to create a schedule**

| Message                                                                                     | What it means and what to do                                                                                                                                                                         |
| ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "Choose a unit for this schedule."                                                          | The hospital has more than one unit and none was chosen. Pick a unit in the New Schedule box.                                                                                                        |
| "No unit named "X"."                                                                        | The unit typed or chosen is not one of your units. Pick one from the list, or add it under Units first.                                                                                              |
| "This unit has no shifts set up yet. Add its shifts under Units, then create the schedule." | The unit has no active shift (they were all turned off or deleted). Go to **Units**, find the unit and click **Add Shift**, or edit a shift and make it active. Then try again. Nothing was created. |

**If the Units page refuses a change**

| Message                                                                                                                             | What it means and what to do                                                                                       |
| ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| "A unit has one day shift and one night shift. To change times, turn a shift off and add a new one."                                | The unit already has an active shift of that type. Turn that one off first.                                        |
| "This shift is used by N schedule(s), so its times and type cannot be changed. Turn it off and add a new shift with the new times." | Schedules were built from this shift. Turn it off and add a new shift.                                             |
| "This shift is used by N schedule(s) and cannot be deleted. Turn it off instead."                                                   | Same reason. Use Edit and untick Active.                                                                           |
| "A unit named "X" already exists."                                                                                                  | Another unit has that name, ignoring capital letters and extra spaces.                                             |
| "This unit still has N staff and M schedule(s). Move or remove them first."                                                         | Change those nurses' Home Unit. A schedule cannot be removed from the screens yet, so a unit with schedules stays. |
| "This unit has N archived schedule(s) that still use its shifts, so it cannot be deleted."                                          | Archived schedules keep the unit's shifts for their history, so the unit stays.                                    |

---

## Holiday Configuration

### What Are Holidays?

Holidays are special days that:

- Often require extra staffing incentives
- Need fair distribution among staff
- May have premium pay
- Affect fairness calculations

### Standard US Holidays

The app can auto-populate these:

| Holiday          | Typical Date             |
| ---------------- | ------------------------ |
| New Year's Day   | January 1                |
| MLK Day          | 3rd Monday in January    |
| Presidents' Day  | 3rd Monday in February   |
| Memorial Day     | Last Monday in May       |
| Independence Day | July 4                   |
| Labor Day        | 1st Monday in September  |
| Thanksgiving     | 4th Thursday in November |
| Christmas Eve    | December 24              |
| Christmas Day    | December 25              |
| New Year's Eve   | December 31              |

### Adding Holidays

You can:

1. **Add Standard Holidays** - One click to add all US holidays for a year. Holidays like Thanksgiving and Labor Day are placed on the correct date for the year you pick (for example, Thanksgiving 2026 is November 26). If you added standard holidays before October 2026, check the floating holidays and fix any that are on the wrong day.
2. **Add Custom Holidays** - Add your own (e.g., hospital anniversary)
3. **Edit Holidays** - Change dates or names
4. **Delete Holidays** - Remove ones that don't apply

### Why Manage by Year?

Holidays shift! Thanksgiving 2025 is a different date than Thanksgiving 2026.

The app lets you manage holidays per year, so you can:

- Set up 2025 holidays
- Set up 2026 holidays
- Archive past years

---

## Rules Configuration

### What Are Rules?

Rules are the constraints and preferences that govern scheduling. (See [Scheduling Rules](./05-scheduling-rules.md) for full explanation.)

### Configuring Rules

On the Rules page, you can:

| Action                | What It Does                                        |
| --------------------- | --------------------------------------------------- |
| **View all rules**    | See every rule in the system                        |
| **Enable/Disable**    | Turn rules on or off                                |
| **Adjust parameters** | Change values (e.g., "10 hours rest" to "11 hours") |
| **Adjust weights**    | Change soft rule priorities                         |

### Rule Parameters

Each rule has configurable parameters:

**Example: Minimum Rest Between Shifts**

```
Default: 10 hours
Your setting: 11 hours (more conservative)
```

**Example: Maximum Consecutive Days**

```
Default: 5 days
Your setting: 4 days (shorter stretches)
```

### Rule Weights (Soft Rules)

Soft rules have "weights" that determine their importance:

```
Weight 1.0 = Standard importance
Weight 2.0 = Twice as important
Weight 0.5 = Half as important
```

**Example:**

- If minimizing overtime is more important than preferences, give overtime a higher weight
- If staff happiness is critical (retention issues), boost preference matching weight

---

## Census Bands

### What Are Census Bands?

Census bands define how many staff you need for each **census tier**. There are four tiers — Blue, Green, Yellow, and Red — each mapped to a patient count range and a full staffing specification.

Each band says how many **RNs, LVNs and CNAs** a shift needs. All three numbers count: the scheduler checks each shift by role, so a shift with the right number of people but no second RN is still short. (In versions before 1.12 the LVN number was ignored.)

**The unit minimum is a floor.** The Min Staff numbers in unit settings do not add to the band. If a band's RNs, LVNs and CNAs add up to fewer people than the unit minimum, the shift needs the minimum number of people, and anyone can fill the extra places. If the band already adds up to more, the band wins.

**Night numbers.** A band can have its own night numbers. Where a night number is left empty, the night shift uses the day number. Enter them under Rules → Census Bands (click Edit on a band; the Night fields are blank by default, which means the same as day), or in the Night RNs, Night LVNs and Night CNAs columns of the Census Bands sheet when you import. A night number of 0 means none, for example no CNA at night. The Band Thresholds tab on the Census page shows the day and night numbers side by side, and a night number shown in grey is the same as the day number.

**On-call shifts** do not use the band at all. They only need the number of people set on the shift itself.

### Census Tiers

| Tier       | Color | Meaning                                                      |
| ---------- | ----- | ------------------------------------------------------------ |
| **Blue**   | 🔵    | Low occupancy — low census protocol (staff may be sent home) |
| **Green**  | 🟢    | Normal census — standard staffing                            |
| **Yellow** | 🟡    | Elevated census — extra staff needed                         |
| **Red**    | 🔴    | Critical census — all hands on deck                          |

### Example Census Bands for ICU

| Tier                 | Patients | RNs | LVNs | CNAs | Charge | Ratio |
| -------------------- | -------- | --- | ---- | ---- | ------ | ----- |
| 🔵 Blue (Low Census) | 1–4      | 2   | 0    | 1    | 1      | 2:1   |
| 🟢 Green (Normal)    | 5–8      | 3   | 1    | 1    | 1      | 2:1   |
| 🟡 Yellow (High)     | 9–10     | 4   | 1    | 2    | 1      | 2:1   |
| 🔴 Red (Critical)    | 11–12    | 5   | 1    | 2    | 1      | 2:1   |

### How It Works

1. **Nurse manager opens the Daily Census page** at the start of each shift.
2. **Selects the tier** (🔵 / 🟢 / 🟡 / 🔴) for each shift that day.
3. **Staffing requirements update automatically** based on the tier's census band.

### Configuring Census Bands

**Each unit has its own bands.** A unit that has none gets four starting ones (Low 1–4 patients: 2 RNs; Normal 5–8: 4 RNs; High 9–10: 5 RNs; Critical 11–12: 6 RNs; one charge nurse). Edit them on the unit's card under **Units** (the Staffing grid), or under **Rules → Census Bands**, which lists the bands grouped by unit and links back to the Units page. Both use the same form. Editing one unit's grid never changes another's.

Go to **Units** (or **Rules → Census Bands**) to edit each tier's staffing specification:

- Patient range (min – max)
- Required RNs, LVNs, CNAs
- Required Charge Nurses
- Patient-to-nurse ratio

---

## Shift Definitions

### What Are Shift Definitions?

Templates for the types of shifts your hospital uses. Each unit has its own. A unit that has none gets a Day Shift (07:00 to 19:00) and a Night Shift (19:00 to 07:00), 12 hours each, charge nurse required. You see and change them on the unit's card under **Units**; the hours come from the start and end times.

### Example Shift Definitions

| Name          | Type    | Start | End   | Hours | Staff Needed |
| ------------- | ------- | ----- | ----- | ----- | ------------ |
| Day Shift     | day     | 07:00 | 19:00 | 12    | 4            |
| Night Shift   | night   | 19:00 | 07:00 | 12    | 3            |
| Day On-Call   | on_call | 07:00 | 19:00 | 12    | 1            |
| Night On-Call | on_call | 19:00 | 07:00 | 12    | 1            |

### Shift Properties

| Property                   | Meaning                                              |
| -------------------------- | ---------------------------------------------------- |
| **Name**                   | Display name for the shift                           |
| **Type**                   | Day, Night, Evening, On-Call                         |
| **Start/End Time**         | When it begins and ends                              |
| **Duration**               | Total hours                                          |
| **Required Staff**         | Base number of staff needed (any role)               |
| **Requires Charge**        | Does this shift need a charge nurse?                 |
| **Counts Toward Staffing** | Does this count for patient coverage? (On-call = No) |

---

## Configuration Best Practices

### Start With Defaults

The app comes with sensible defaults. Don't change everything at once:

1. Run with defaults for a few cycles
2. Note what isn't working
3. Make targeted adjustments
4. Monitor results

### Document Changes

When you change configuration:

- Note what you changed
- Note why you changed it
- Note when (date)
- Review effectiveness later

### Test Before Going Live

If possible:

1. Create a test schedule with new settings
2. Review for problems
3. Adjust if needed
4. Then apply to real schedule

### Involve Stakeholders

Before changing rules:

- Discuss with nursing leadership
- Get staff feedback (if appropriate)
- Consider union contracts (if applicable)
- Document approval

---

## Configuration Pages in the App

### Units Page (`/settings/units`)

**What you see:**

- A card for each unit with its settings
- Under each card, the unit's **Shifts** and its **Staffing grid**

**What you can do:**

- Add new units (they come with default shifts and a default staffing grid)
- Edit existing units (a unit's name is fixed once it has shifts, a grid or staff)
- Add, edit and delete the unit's shifts, and edit its staffing grid
- Delete units (careful!)

### Holidays Page (`/settings/holidays`)

**What you see:**

- Calendar of holidays by year
- Day of week for each

**What you can do:**

- Add standard US holidays (one click)
- Add custom holidays
- Edit/delete holidays
- Switch between years

### Rules Page (`/rules`)

**What you see:**

- All hard and soft rules
- Their parameters and weights
- Active/inactive status

**What you can do:**

- View rule details
- Toggle rules on/off
- Adjust parameters and weights

---

## Summary

Configuration makes the scheduler work for YOUR hospital:

**Units** - Define areas and their specific rules
**Holidays** - Set special days for fairness tracking
**Rules** - Adjust parameters and priorities
**Census Bands** - Define staffing by patient count
**Shifts** - Create your shift templates

Start with defaults, make targeted changes, and document everything!

---

[Next: Using the App →](./09-using-the-app.md)
