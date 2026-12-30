# Using the Application

[← Back to Index](./README.md) | [← Previous: Configuration](./08-configuration.md) | [Next: Glossary →](./10-glossary.md)

---

## Application Overview

The CAH Scheduler is a web application. You access it through a browser (Chrome, Safari, Firefox, etc.).

**Main navigation:** A sidebar on the left shows all available pages, organized into groups:

| Group                | Pages                                                              |
| -------------------- | ------------------------------------------------------------------ |
| _(top)_              | Dashboard                                                          |
| **Scheduling**       | Schedule, Census, Schedule Variants                                |
| **Daily Management** | To do, Callouts, Open Shifts, Leave, Shift Swaps, PRN Availability |
| **Configuration**    | Staff, Rules, Units, Holidays                                      |
| **System**           | Import / Export, Leader summary, Analytics, Audit Trail            |

---

## Pages Reference

Here's every page in the application and what you can do on each.

---

## Import / Export (`/setup`)

**Purpose:** Import and export your hospital's data via Excel spreadsheet.

### When to Use This Page

- **First time setup** - Import all your staff, units, holidays, census bands, and leave at once
- **Starting over** - Download your current data, change it in Excel and import the file. This replaces everything (see "Importing Replaces Everything" below), so it is not the way to make small changes
- **Reset** - Upload a new Excel file to replace all existing data

### What You'll See

- **Step 1: the first download** - With no staff in the app the button reads **Download sample roster (.xlsx)**: a made-up hospital, filled in, whose layout you copy for your own staff. With staff in the app it reads **Download current data (.xlsx)** and gives you your own
- **Short-staffed sample (two RN vacancies)** - A link next to the button, always there. It downloads the same sample hospital without two Med-Surg RNs (see "First-time setup" below)
- **Upload Area** - Drag and drop your Excel file
- **Preview** - See counts of what will be imported
- **Errors/Warnings** - Issues that need fixing before import
- **Import Successful!** - After an import the page shows only this, with how many staff, units and holidays came in and what to do next. **Import Another File** brings the steps back

### Importing Replaces Everything

Importing is for first-time setup or starting over. It does not add to what you have: before it loads the file it **deletes all existing data** (the page asks you to confirm first):

- all staff and their preferences
- all schedules with their shifts and assignments, and scenarios
- all callouts, coverage requests, swap requests, leave and availability, and the audit trail
- all units with their shifts and staffing grids, the holidays and the rules

Deleting the schedules also deletes the record of who worked which weekends and holidays. The next schedule you make then starts everyone level: it cannot know who worked the last two weekends.

Then it loads the file and gives every unit the standard Day Shift and Night Shift again (and the default staffing grid, unless the file has band rows for the unit). So anything you did on the Units page (a changed shift time, an extra shift, an edited staffing tier) or on the Staff page since the file was made is lost unless the file holds it. The file you can download holds only Staff, Units, Holidays, Census Bands and Staff Leave: it does not hold schedules, callouts or your shift times.

To add a unit or a nurse once you are using the app, use the **Units** page and the **Staff** page. Do not import.

```
1. Click "Download current data (.xlsx)" (with staff in the database: your current Staff, Units, Holidays, Census Bands, Staff Leave)
        ↓
2. Edit in Excel
        ↓
3. Upload the Excel file
        ↓
4. Review the preview (fix any errors)
        ↓
5. Click "Import Data"
        ↓
6. Confirm the data reset: everything above is deleted and the file is loaded
```

**First-time setup:** If the app has no staff yet, "Download sample roster (.xlsx)" gives you a sample hospital instead of a blank file. It is a small Texas-style critical access hospital with two units and 43 staff. Med-Surg (Medical-Surgical and Swing Bed) has 31 staff: 16 RNs, 5 LVNs and 10 CNAs, including full-time, part-time, float, per-diem and agency staff. The ICU (4 beds) has 12 staff of its own, all RNs: 8 full-time, 2 part-time, 1 per-diem and 1 agency, six of its own nurses charge-qualified. Three of the agency RNs are agency charge nurses (two for Med-Surg, one for the ICU): the schedule generator books one only for a shift that none of the unit's own charge nurses can cover, for example when several of them are on leave in the same week, so the shift is not left without a charge nurse. Each nurse belongs to one unit, except three who are also trained for the other one (Tiffany Ross and Kevin Turner of Med-Surg for the ICU, Naomi Whitaker of the ICU for Med-Surg), so you can create a schedule for either unit and it is staffed from the nurses trained for that unit. To see the rule at work, open an ICU shift and click Assign: a nurse who works only in Med-Surg is listed under Unavailable as "not trained for ICU". Assign Tiffany or Kevin to an ICU shift, then open the Med-Surg shift of the same day: she or he shows there as "working ICU Day Shift" (or Night Shift). The regular staff (full-time, part-time and float) have about as much contract time as the shifts need, so a schedule generated from the sample gives each of them hours close to their contract. A few shifts are left for per-diem nurses, and agency staff are held in reserve. Those few shifts are where Fairness Optimized and Cost Optimized differ. Med-Surg has four census bands (at Normal Census a day shift needs 5 people and a night shift 4) and the ICU three (at Normal Census every shift needs 2 RNs); both units come with their Day and Night shifts, which the Units page shows next to each unit's staffing grid. The file also has the standard holidays for this year and next and five leave rows: three approved (one of them an ICU RN's) and two waiting for your approval. The leave dates are set relative to the day you download the file, so they always fall in the next few weeks. Every one of the 43 staff also has a sample hourly rate, so labor cost shows in dollars from your first schedule (the rates are illustrative, not a survey of what hospitals pay). Upload the file to try the app, or use it as a model and replace the rows with your own hospital's data.

**The short-staffed sample.** A second link next to the button, **"Short-staffed sample (two RN vacancies)"**, downloads a version of the same hospital with 44 staff, without Kevin Turner and Emily Cooper, two full-time Med-Surg RNs. Med-Surg then has fewer RN contract hours than its shifts need, and per-diem nurses fill the gap. Use it to see how the app covers two open RN jobs. It has three other nurses that the first sample leaves out, so its ICU is fully staffed and may show one option only. To see two options in both units, use the first sample (see "Schedule Variants" below).

### Excel Template Sheets

**Sheet 1: Staff**

- First Name, Last Name (required)
- Role: RN, LVN (LPN also accepted), or CNA (required)
- Employment Type: full_time, part_time, per_diem, float, agency (required)
- FTE, Home Unit, Competency Level, Charge Nurse Qualified, etc. (optional)
- **Hourly Rate** (optional, right after FTE): dollars per hour, for example 42.50, from 0 to 500. Leave it blank when you do not know it; for agency staff enter the hourly rate the agency bills. A workbook without this column (for example one downloaded before rates existed) imports as before, with every rate blank, and the import warns you once: "The Staff sheet has no "Hourly Rate" column: every hourly rate will be blank after this import." A value that is not a number from 0 to 500 is left blank and the import warns you which row it was on. Staff with no rate are left out of the labor cost figures (see "Labor Cost" under Schedule)
- **Staff Preferences** (optional):
  - Preferred Shift: day, night, or any (evening is not a valid shift type in this application)
  - Preferred Days Off: comma-separated days (e.g., "Saturday, Sunday")
  - Max Consecutive Days: 1-7 (default: 3)
  - Max Hours Per Week: 8-60 (default: 40)
  - Avoid Weekends: Yes or No

**Sheet 2: Units**

- Name (required) - e.g., ICU, ER, Med-Surg. The ICU and ER safety rules apply to a unit whose name contains the word ICU, ER, ED or Emergency
- Min Staff Day, Min Staff Night (required)

**Sheet 3: Holidays**

- Name (required) - e.g., Christmas Day
- Date (required) - e.g., 2026-12-25

**Sheet 4: Census Bands** (optional)

- Unit (required) - must match a unit name in the Units sheet (capital letters and extra spaces do not matter; a blank Unit belongs to the hospital's only unit, if it has exactly one)
- Color (required): blue, green, yellow, or red
- Min Patients, Max Patients (required) - patient count range for this tier
- Required RNs, Required LVNs, Required CNAs - staffing targets for this census level. Fill in Required RNs; if you leave a number out, RNs count as 1 and LVNs and CNAs count as 0 (a sheet headed "Required LPNs" is also accepted)
- Night RNs, Night LVNs, Night CNAs (optional) - the numbers for night shifts. Leave a cell blank, or leave the columns out, and nights use the day numbers. A night number must be a whole number, 0 or more; 0 is allowed (for example no CNA at night). A sheet headed "Night LPNs" is also accepted
- Sort Order (optional): display order (1 = lowest census)

**Sheet 5: Staff Leave** (optional)

- First Name, Last Name (required — must match a staff member in the Staff sheet)
- Leave Type (required): vacation, sick, maternity, medical, personal, bereavement, or other
- Start Date, End Date (required): YYYY-MM-DD format
- Status (required): pending, approved, or denied
- Reason (optional): free text
- Staff on **approved** leave will be blocked from scheduling during that period
- If a name does not match any imported staff member, that row is skipped silently

### Common Tasks

| Task                  | How To                                       |
| --------------------- | -------------------------------------------- |
| Download current data | Click "Download current data (.xlsx)" button |
| Upload data           | Drag file to upload area or click "Browse"   |
| Fix errors            | Read error messages, fix in Excel, re-upload |
| Import                | Click "Import Data" after preview looks good |
| Start over            | Click "Remove" on uploaded file              |

### After a Successful Import

When import completes, the page shows a success screen with:

- **"Create Your First Schedule →"** — the recommended next step
- **"Review Staff"** — verify the imported roster
- **"Import Another File"** — start over with a different file

### Important Notes

- **Data Reset**: Importing REPLACES everything with the uploaded file: all existing data, including schedules, callouts and edits made on the Units page, is deleted first
- **Validation**: System checks for errors before importing
- **Defaults**: After import, default rules are created, and every unit that has no shifts gets a Day Shift and a Night Shift and every unit that has no staffing grid gets a default one
- **Unit names**: A unit typed in the Staff sheet (Home Unit, Cross-Trained Units) or the Census Bands sheet is matched to the Units sheet without regard to capital letters or extra spaces, and saved under the Units sheet's spelling. A staff unit that is not on the Units sheet is kept as typed and the import warns you with the row; a census band row for such a unit is skipped with a warning
- **Changes after setup**: make them on the Units, Staff and Schedule pages. Re-importing a downloaded file to change a few rows deletes everything else

---

## Dashboard (`/dashboard`)

**Purpose:** Your home base. Quick overview of what's happening.

### What You'll See

- **Unit switcher** — When your hospital has more than one unit, a row of buttons at the top lets you choose a unit or **All units**. It opens on **All units**, and the app remembers your choice in this browser. With one unit there is no switcher.
- **All units view** — One card per unit: the schedule, the unit's staff, its fill rate, the shifts that need attention and the open callouts. Under them, hospital totals add the units together. The fill rate is places filled over places needed across all units, not an average of each unit's percentage. A card whose unit has no schedule yet offers **Create Schedule →**.
- **A unit's view** — Choose a unit and the page shows that unit's schedule, with the same cards and numbers for that unit alone.
- **Which schedule is shown** — For each unit, the published schedule that covers today, headed "Current schedule". If none is published for today, the draft that covers today, marked **Draft, not published**. If nothing covers today, the next one to start, with its start date, for example **No schedule covers today for ICU. Next: "ICU Feb–Mar" starts Mon, Feb 1.** If nothing follows, the last one, with the day it ended. "Today" is the date at your hospital. Archived schedules never count.
- **Getting Started checklist** — Appears on first use (amber card) until the first schedule is published. **Getting-started steps** in the **?** menu at the foot of the sidebar shows it again at any time, until you dismiss it. A step is ticked only while it is true: if no schedule is published any more, "Review and publish it" is not ticked. Dismissible once you've read it.
- **Learn daily management** — After the first publish, a card that teaches the daily tools. It starts with which schedules are live today, for example **Med-Surg is live. ICU is not live: "ICU Jan" is a draft, not published.** Live means published and covering today. Practice mode starts on any published schedule that still has shifts ahead, also one that begins next week or next month. It makes a few examples marked PRACTICE on your real schedule. When no shift is close enough for short-notice leave, the callout example is a nurse who called in sick for a coming shift. An example your schedule has no shift for is skipped, and the card says why. Your nurses get no message about the examples and are not offered them. **Remove my practice entries** puts the schedule back as it was: replacements come off, an approved practice swap is traded back, and overtime marks are right again. A message then says that your schedule is back as it was, or names what is not. If a shift of the practice swap was changed again after the swap, that swap stays and the message tells you to check it. A census you changed in the lesson stays until you change it back, and the message names the shift. The yellow line on each page says what to do there until you have done it; opening the page is not enough. On Callouts and Open Shifts you can press **Move on without filling it**. The practice swap is one that your scheduling rules allow. If a later change of yours makes it impossible, the yellow line says so, and you can deny it or continue.
- **Needs Attention** — The first lines of your **To do** list, the soonest shift first: shifts with an open place, no charge nurse or no supervisor, callouts, open shifts, agency requests, leave waiting for your answer and swaps ready for your decision. Each line says what it is, which unit and when, and has one button to the page where you decide. **Show all** opens the whole list. Shifts that are over are not listed. Under the lines, notices about:
  - Shifts with excess staff (blue): more people than the shift needs. Open the schedule to decide who can go home
  - PRN staff who offered no date for the coming schedule (dates they gave for an earlier one do not count)
  - Staff who cannot be scheduled because they have no unit
  - A unit's schedule that ends within 7 days with nothing after it, or no schedule covering today. When the published schedule has ended and the unit already has a draft for the current dates, the notice says so: for example **Med-Surg: "Med-Surg Feb/Mar" has ended. Publish "Med-Surg Apr/May" to put the current period in front of your nurses.** (one unit: without the unit name)
- **Nothing on your list** — "All Clear" is shown only when every unit shown also has a published schedule. A draft, or a unit without a schedule, gives the next step instead, for example **Next: review and publish "Med-Surg Jan"**. With a unit chosen the line names it ("Nothing on your To do list for ICU"): other units may still have something on theirs.
- With a unit chosen, Needs Attention shows that unit's lines. Recent activity always covers the whole hospital.
- **Metric cards** — Staff count, fill rate, **shifts that need attention**, excess-staff shifts and open callouts. Fill rate counts places by role, for example **372/420 places filled**: an RN place held by a CNA is not filled, and an extra CNA does not make up for a missing RN. It shows 100% only when every place is filled.
- **Shifts that need attention** — A shift is counted once when it has an open place, no charge nurse, or no supervisor, even if every place is filled. Under the number the three are shown apart: places open, shifts with no charge nurse, shifts missing a supervisor (a Level 1 nurse without a Level 5 on the shift, or an ICU or ER shift with no RN of Level 4 or above). The card also says how many of those shifts are still to come. On-call shifts are left out.
- **Estimated cost** — What the schedule shown costs in dollars, on each unit's card ("Estimated cost") and as a card of its own among the numbers; in **All units** the card is the sum of the units. Under the figure a muted line says which period it covers (the current schedule's dates, for example "Nov 16 – Dec 27"; with **All units**, "schedules shown"), and another says how much of it is overtime premium (for example "$1,240 overtime premium" or "No overtime premium"; when some staff have no rate and the premium is $0 the line is left out, because their hours may be overtime). A unit with no schedule shows a dash. When nobody on the schedule has an hourly rate it says "Add hourly rates on the Staff page" instead of a figure, and when some staff have no rate it adds the note "N staff have no hourly rate: H h not costed." One line under the numbers says "Estimate: base pay, with overtime at 1.5× over 40 hours in a Monday–Sunday week. Shift differentials and benefits are not included." See "Labor Cost" under Schedule for how the figure is worked out.

### Common Tasks

| Task                       | How To                                         |
| -------------------------- | ---------------------------------------------- |
| Open the schedule          | Click "Open Schedule →" on the schedule card   |
| Create your first schedule | Click "Create Schedule →" on the schedule card |
| Follow the setup guide     | Check the Getting Started card (amber)         |
| Act on a line              | Click its button in Needs Attention            |
| Dismiss the checklist      | Click the × on the Getting Started card        |

---

## Staff (`/staff`)

**Purpose:** Manage all staff members in the system.

### What You'll See

- **Staff List** - Everyone in the system
- **Key Info** - Name, role, employment type, competency
- **Status** - Active/inactive
- **Hourly rate** - In a person's detail ("Hourly rate", or "Not set"). An active person with no rate has a **No rate** badge in the list: her hours are left out of the labor cost figures until you enter one

### Common Tasks

| Task                    | How To                                                                                |
| ----------------------- | ------------------------------------------------------------------------------------- |
| View all staff          | Just open the page                                                                    |
| Find a specific person  | Use search/filter                                                                     |
| Add new staff           | Click "Add Staff" button                                                              |
| Edit staff info         | Click on a staff member, then "Edit"                                                  |
| Set an hourly rate      | Edit the person and fill **Hourly rate ($)**                                          |
| Deactivate staff        | Edit and untick **Active**. A person with shifts, leave or requests cannot be deleted |
| View certifications     | Click into staff detail view                                                          |
| **View staff calendar** | Click on staff member's name to see their schedule                                    |

### Adding New Staff

Required information:

1. First name, Last name
2. Role (RN, LVN, CNA)
3. Employment type (Full-time, Part-time, PRN, etc.)
4. Home unit (the list is your hospital's own units; with one unit it is already chosen, with several you choose, or pick "No home unit (float pool)"). Under **Cross-Trained Units** tick every other unit she is trained for. A nurse with no home unit must have at least one ticked, or the form will not save her.
5. Competency level, 1 to 5. Nothing is chosen for you, because the level decides who must work beside this person: a Level 1 nurse needs a Level 5 nurse on every shift. (In the Excel import an empty level becomes Level 3.)
6. FTE (for non-PRN)
7. Hourly rate (optional), in dollars, from 0 to 500 (**Hourly rate ($)**, next to FTE). For agency staff, the hourly rate the agency bills. Leave it blank if you do not know it. Only managers see rates; a nurse never sees hers or anyone else's (when the app runs with full sign-in; with sign-in off or in the demo setting anyone who can open the site sees them, see Configuration)

---

## Schedule (`/schedule`)

**Purpose:** View and edit the schedule.

### What You'll See

- **Calendar Grid** - Days across the top, shifts down the side
- **Assignments** - Who's working each shift
- **Coverage Indicators** - Green (good), Yellow (warning), Red (problem)
- **Coverage by role** - Each shift cell says how many places are filled for each kind of staff, for example **RN 3/4 · CNA 1/1** (3 of the 4 RN places filled, 1 of the 1 CNA place filled). A shift that is not set up by role shows a plain count such as **2/3 staff**
- **Short** - When any place is open, the cell adds a red line such as **Short 1 RN**. A shift only counts as full when every place is filled by the right kind of person. A shift with the right number of people but no second RN is still short. An RN can fill an LVN or CNA place, but a CNA can never fill an RN place
- **Names, roles and the charge nurse** - Each name on a shift has a small grey tag after it: **RN**, **LVN** or **CNA**. A small blue shield after a name means that person is the **charge nurse** on that shift (hold the mouse over it and it says "Charge nurse")
- **Places filled by a higher license** - If a place is filled by someone with a higher license than it needs, a small grey note says which places and who fills them, for example **1 CNA place filled by an LVN** (an LVN is working a place the staffing grid lists for a CNA) or **2 LVN places filled by RNs**. With more than one kind the note lists each, separated by semicolons. A higher license may always cover a lower place, never the reverse. Nothing is wrong; it is just worth knowing
- **Fill Rate card** - Shows places filled over places needed, for example **38/42 places filled**. The percentage is rounded down, so 100% means every place is filled. On-call shifts are left out
- **Weekends in a row** - How many regular nurses work more weekends in a row than your unit allows, with the weekends of earlier schedules counted, and under it which earlier schedules were read. It follows the schedule as it stands now, your changes by hand included. In the same box, only when it happens (version 1.41.3), a per-diem nurse who works more weekends than a regular nurse may is named, with the dates, in the words of the option cards: "Natalie Price (per diem) works 5 weekends in a row, Jan 23 to Feb 21, earlier schedules counted, and 4 of the 4 weekends in this schedule. These are days the nurse offered; the app does not limit a per-diem nurse's weekends." It is information: it is not a flag and does not stop you from publishing. So that you see it before you publish, a short line above the grid says it too (version 1.41.4): "Worth a look before you publish: Natalie Price (per diem) works 5 weekends in a row." Click **Read more** to go to the full sentence. Change the shifts by hand if it is too much for that nurse. Like the other notes under the grid, it is not printed
- **Labor cost card** - What the schedule costs in dollars, from each person's hourly rate (see "Labor Cost" below)
- **Schedule Status** - Draft or Published. A published schedule that has been changed by hand since publishing also shows an amber **Amended ×N** badge — N is how many changes were made

### Common Tasks

| Task                                  | How To                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| View a day's coverage                 | Click on the day                                                                                                                                                                                                                                                                                                                                                                                                 |
| See who's working a shift             | Click on the shift                                                                                                                                                                                                                                                                                                                                                                                               |
| Add an assignment                     | Click any shift to open the assignment dialog                                                                                                                                                                                                                                                                                                                                                                    |
| Remove an assignment                  | Open the shift dialog, click "Remove" next to the staff member                                                                                                                                                                                                                                                                                                                                                   |
| **Generate schedule automatically**   | Click **"Generate Schedule"** button in the top of the page. With several units that have drafts for the same dates, **"Generate all units for these dates"** appears beside it                                                                                                                                                                                                                                  |
| Publish schedule                      | Click **"Publish"**. With no compliance issues it publishes at once. If the only problems are open staffing gaps (see "Publishing with open gaps" below) the button reads **"Publish with N open gaps"** and asks you for a reason. If any other compliance issue remains, Publish stays locked until you fix it. A schedule with no assignments yet says "Nothing to publish yet — generate the schedule first" |
| Change a shift after publishing       | Open the shift dialog and add or remove as usual — the app asks for a short reason, records it in the audit trail, and tells the affected nurse                                                                                                                                                                                                                                                                  |
| Unpublish (rework the whole schedule) | Click **"Unpublish"** and give a reason — only for wholesale changes such as regenerating; for a one-person change, edit the shift instead                                                                                                                                                                                                                                                                       |
| **Export schedule to Excel**          | Click **"Export"** button — downloads a ready-to-distribute `.xlsx` file                                                                                                                                                                                                                                                                                                                                         |

While a schedule is being generated, the schedule page says **"This schedule is being generated. Changes are paused until it finishes."** Adding or removing someone, logging a callout, filling a callout or an open shift, approving a shift swap, approving leave that would cancel one of its shifts, applying a variant, and publishing, unpublishing or archiving are refused with "A schedule is being generated for this unit. Try again when it finishes." Renaming is still allowed, and so is denying a leave request. Wait for the generation to finish, then make the change. This is so for a single unit too: while its schedule is generated, changes to it are paused.

**Publishing with open gaps.** Sometimes a gap cannot be fixed: for example, four of your six charge nurses are on approved leave in the same week, so four shifts have no charge nurse whatever you do, and you still have to post a schedule. When every problem on the schedule is an open staffing gap, Publish is not locked. It reads **"Publish with N open gaps"**. Click it and the app lists the gaps (for example "Charge Nurse Required: 4 shifts") and asks you to say why they cannot be filled. Type the reason and click **Publish**: the schedule is posted as it is, and the reason is saved in the audit trail together with the gaps, and shown in the message that confirms the publish. The gaps are: a shift short of people or of a role, a shift with no charge nurse, an ICU or ER Level 2 nurse with no Level 4 or 5 RN supervisor, and a shift over its patient-to-nurse ratio.

A rule that protects a nurse is different, and Publish stays locked until you fix it, with or without a reason: not enough rest between shifts, more than 60 hours in 7 days, two shifts at the same time, a nurse on approved leave, a nurse without the competency level for the unit, too many days in a row, a per-diem nurse on a day she did not offer, a nurse not trained for the unit, and the on-call limits. Each can be fixed by taking that nurse off the shift. The line under the button says how many of these issues remain. The app checks this itself when you publish, so a schedule with one of these problems cannot be published by any other route either.

A unit can have only one published schedule for any date. If another published schedule of the same unit covers some of the same dates, Publish is refused and the message names that schedule: unpublish it first.

### The Assignment Dialog

When you click any shift in the grid, a dialog opens showing:

- **Coverage by role** — the same line as the shift cell (for example **RN 1/2 · CNA 1/1**), plus a red **Short …** tag when a place is open
- **Flex-Home / VTO Suggestions** _(blue panel — only appears when overstaffed)_ — it appears only when every place is filled and there are still extra people on the shift (for example after the census tier was reduced to Blue). A shift that is short a role never shows "excess", even if it has plenty of people in other roles. The panel lists which staff to offer flex-home or VTO first, in priority order, with a reason for each:
  - Staff on overtime are listed first (sending them home stops the overtime pay)
  - Agency staff next (flex before permanent staff)
  - PRN staff before full-time
  - Lower-competency staff before higher-competency (keep your most experienced nurses on the floor)
  - The charge nurse is never recommended regardless of other factors
- **Currently Assigned** — everyone on this shift, with:
  - Badges for Charge, competency level, and **OT** (red) if this nurse's total hours for the week exceed 40h — the badge appears on every overtime shift, not just the first one
  - Hours worked this week _including_ this shift — shown in amber if a part-time nurse is above their contract hours
  - Contract hours in parentheses for staff under 40 h a week (e.g., "28h this week (contract: 20h)")
  - Preference mismatches in amber — "Prefers nights", "Prefers Monday off", "Avoids weekends"
- **Available Staff** — all staff who pass hard scheduling rules for this shift, each showing:
  - Hours already worked this week — helps you pick someone with capacity
  - Contract hours for staff under 40 h a week (shown in amber if they're already above it)
  - **Would be overtime** badge (red) — assigning this person would cross 40 h/week
  - Preference mismatches in amber — "Prefers nights", "Prefers Monday off", "Avoids weekends"
- **Unavailable** — staff blocked by a hard rule, with the reason shown (e.g., "not enough rest: 0 h before this shift, 10 h needed", "on approved leave"). A nurse between two of her shifts gets one rest reason with both gaps. Two reasons come from the units: **"not trained for ICU"** means the nurse's home unit and cross-trained units do not include the shift's unit; **"working ICU Day Shift"** means she is already on a shift in another unit's schedule at the same time (a rest reason names the other unit's shift too). Nobody on this list can be assigned by hand. If something changed after you opened the window, for example the other unit published its schedule, the app refuses and says why.

If a shift requires a charge nurse, eligible charge nurses (Level 4+) show an **Assign as Charge** button instead of the plain Assign button. The app only records someone as charge nurse if they can be one (an RN who is charge-qualified at Level 4 or above); anyone else is assigned as regular staff. The same goes when a replacement fills in for a charge nurse who called out.

**On a published schedule** the dialog works the same way, with one extra step: after you click Assign or Remove, a small box asks for the reason (for example "Covering approved leave" or "Low census release"). The reason is saved in the audit trail and appears in the notification the nurse receives — only that nurse is told, not the whole unit. You do not need to unpublish and re-publish.

**Adding a nurse back.** A nurse you removed can be added to the same shift again. The app refuses a nurse who called out of the shift, gave it away in a swap, or is on approved leave that day, and says which. If her place was posted as an open shift that is still waiting, the app closes that request, so nobody else is put in the same place.

**When the shift still has an open request.** If you add a nurse by hand and a callout or an open shift is still waiting for the same shift, a note says so. If she covers it, close the request: **Close without a replacement** on the Callouts page, or the X (**Cancel request**) on the Open Shifts page. The app does not close it for you.

### Creating a New Schedule

When you click **New Schedule**, a dialog opens where you:

1. Enter a name. The field shows an example for the unit and dates you choose, such as "ICU Feb/Mar 2027"
2. Set the start and end dates
3. Select a unit from the dropdown. When the hospital has more than one unit, the first choice is **All units**

The unit dropdown shows the **staff count** for each unit. If a unit has no active staff, a red error appears and the **Create Schedule** button is disabled — add the unit's nurses on the Staff page first (for first-time setup you can import a roster; see Importing Replaces Everything). If a unit has fewer than 5 staff, a yellow caution note is shown.

If another schedule of the same unit already covers some of the same dates, the schedule is still created and the dialog shows a warning instead of closing, naming the other schedule ("Another schedule for ICU covers some of these dates: ... They are treated as alternative drafts."). Click **Open schedule** to go on. This is normal when you build a second draft to compare.

**Which draft counts.** For each unit and date only one schedule is real: the one you published, or, if none is published, your newest draft with people in it. Shifts in any other draft, or in a schedule you archived without publishing it, do not stop a nurse from working somewhere else and do not count for weekends. The schedule list and the top of the schedule's page tell you: "Not counted for cover or history: a newer draft covers these dates." You can still open and change that draft; its own shifts always count while you work in it.

The dialog defaults to the unit used in your most recent non-archived schedule, so returning users don't have to re-select it every time.

**All units.** Pick **All units** to create the period's schedule for every unit in one step: one schedule per unit, with the same dates and each unit's own shifts. Each is named with the unit in front, for example "ICU Feb/Mar" and "Med-Surg Feb/Mar", unless the name you typed already contains the unit's name as a whole word. When it is done the dialog stays open and tells you how many schedules were created. A unit that already has a schedule (not archived) with exactly these dates is skipped, and the dialog says which one and names its existing schedule. If every unit already has one, nothing is created. If a unit that needs a schedule has no shifts set up, nothing is created for any unit and the message names the units: add their shifts under Units, then try again. Picking one unit works as before.

Every unit can be scheduled once it has an active shift. If the app refuses, the dialog shows the reason:

- **"Choose a unit for this schedule."** — the hospital has more than one unit and none was chosen. Pick one from the dropdown.
- **"No unit named "X"."** — the unit is not one of your units. Pick one from the dropdown, or add it under Units first.
- **"These units have no shifts set up yet: X, Y. Add their shifts under Units, then try again."** — you chose All units and some units have no active shift. Nothing was created.
- **"Every unit already has a schedule for these dates."** — you chose All units and each unit already has a schedule with exactly these dates. Nothing was created.
- **"This unit has no shifts set up yet. Add its shifts under Units, then create the schedule."** — the unit has no active shift. Open **Units**, find the unit's card, click **Add Shift** (or edit a shift and tick Active), then create the schedule again. Nothing was created by the refused request.

### Schedule Workflow

```
1. Create new schedule (set date range and unit, or All units)
        ↓
2. Click "Generate Schedule" → system makes Fairness Optimized the draft
   and offers Cost Optimized when it is at least $50 cheaper
   (with several units: "Generate all units for these dates")
        ↓
3. You are taken to the Schedule Variants page: compare the two cards and Apply the one you prefer
        ↓
4. Return here and review the applied schedule
        ↓
5. Make manual adjustments if needed
        ↓
6. Publish (make visible to staff)
        ↓
7. Click "Export" to download the schedule as an Excel file for distribution
```

### Exporting the Schedule

Click **"Export"** in the schedule header to download a `.xlsx` file. The file contains three sheets:

| Sheet                | Contents                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Schedule Grid**    | Dates as rows, shift names as columns. Each cell lists the nurses assigned (★ = charge nurse). Easy to print or share.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| **Leave & Callouts** | All approved leave overlapping this schedule period, plus any callouts logged for shifts in this schedule. Shows leave type, dates, and status.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| **Per-Staff List**   | Every assignment sorted by staff name then date, with shift name, start/end time, charge/overtime flags, and "Weekends Worked (All Units)": how many weekends the nurse works between this schedule's first and last day, shifts in other units' schedules included, the same count as on the option cards. "Most Weekends in a Row (Earlier Schedules Counted)" is the nurse's longest run of weekends that includes one of this schedule, with the weekends just before it in earlier schedules counted. "Weekends Over Six Months (This Schedule Included)" and "Fair Number of Weekends Over Six Months" stand side by side, so you can see who is behind; the fair number is empty for nurses who do not share the weekends, and both columns are there only when an earlier schedule counts. "Holidays Over Twelve Months (This Schedule Included)" and "Fair Number of Holidays Over Twelve Months" do the same for holidays, once an earlier schedule had one. Useful for distributing individual schedules or importing into payroll. |

The export works on both draft and published schedules. Column widths are pre-set so the file is readable without manual adjustment.

### Two Views: By Nurse and By Day

The grid is directly under the three counts at the top of the page. The boxes with the flags, the weekends and holidays, the cost and the hours against contract are below it; when a compliance rule is broken, a red line beside the switch names the first ones, and **See which** jumps to the list of all of them, **Still to fix**, under the grid. The switch above the grid changes how the same schedule is shown. The app remembers your last choice in this browser.

**By nurse** is the grid that hangs on the unit's wall: staff down the side, days across.

- Staff are grouped under RN, LVN and CNA, with agency staff last. In each group, people who can be charge nurse come first, then by first name. Everyone of the unit has a row, also without a shift; agency staff and people from other units are there only when they work in this schedule. Beside the name stands what is special about a person, in the Staff page's words: "Per Diem", "Float", or the unit somebody comes from, such as "from ICU".
- **D** is a day shift, **N** a night shift, **L** approved leave. A blank box is a day off. A star marks the charge nurse of that shift.
- Weekends are shaded and start with a heavier line, a holiday has an **H** above its date, and today's date is highlighted.
- At the end of the row are the hours in this schedule against the contract hours, for example "132 of 144 h", and under them how far off that is, "12 h under" or "12 h over". The words are bold when it is more than one shift; nothing is said when the hours match. These are the numbers of the "Hours against contract" box. Per-diem and agency staff have no contract hours, so only their hours are shown.
- Under the staff, the **Cover** rows show the places filled of the places needed on each day and night, for example "4/5". A shift that is short, or has no charge nurse, has a red outline and a "!".
- Before you generate, the grid shows the names, blank days and approved leave only.
- Click a box with a shift, or a cover number, to open that shift and change who works it. Blank boxes do nothing.
- A red outline with "!" means a rule is broken for that person on that shift; a yellow outline with a small flag is a fairness flag. Point at the box to read why, or click it: the shift window has the reason under the person's name. Flags about a whole schedule (too many weekends, for example) are in the boxes below the grid.
- With the keyboard, Tab goes into the grid once, the arrow keys move from shift to shift and show the reason of each, and Enter opens one.

Four weeks fit on a normal computer screen. For a longer schedule, or on a phone, scroll the grid sideways: the names stay in place.

**By day** lists each date with everyone on its day and night shift.

**Still to fix**, under the grid in both views, has one line for every broken rule, with the day, the shift and the person, for example "Thu, Jan 14, day: short 1 LVN" or "Wed, Jan 13, day: Naomi Whitaker is not trained for Med-Surg". What must be fixed before you can publish comes first; open gaps, which you can also publish with a reason, come after. Click a line to open that shift. The list has as many lines as the red count at the top.

### Printing the Schedule

Click **"Print"** beside Export. It prints the view you are looking at, sideways on the page, with the schedule's name, unit, dates and status ("Draft, not published" or "Published") at the top.

- **By nurse** prints the whole period as a wall grid. The group's name and the dates are repeated on each page. Flags about people are left off, because the paper hangs where everyone can read it; the hours each person works are printed, without the contract hours or how far under or over.
- **By day** prints every date with the full names. The shift names are repeated on each page.

The menu, the buttons and the boxes below the grid are not printed. Any other page of the app also prints without the menu.

### Labor Cost

The schedule page shows an estimate of what the schedule costs in dollars. It is worked out from each person's hourly rate, so it is only as good as the rates you have entered.

**Entering rates.** Type each person's rate under **Hourly rate ($)** on the Staff page (Add Staff or Edit), or put it in the **Hourly Rate** column of the Staff sheet when you import. A rate is optional. For agency staff, enter the hourly rate the agency bills. Only managers see rates and costs; a nurse who opens her own schedule sees nothing about money, and that includes her own rate. (This holds when the app runs with full sign-in. With sign-in off, or in the demo setting, anyone who can open the site sees every rate, and the workbook you download from Import / Export contains the pay rates: do not enter real rates in those modes, and treat an exported workbook as a pay file.)

**Reading the card.** The **Labor cost** card sits above "Hours against contract". It shows:

- **Total**: the estimate for the whole schedule
- **of which per-diem** and **of which agency** (indented under the total): the parts of the total that per-diem and agency staff cost, their overtime premium included. They are part of the total, not added to it.
- **Straight time**: each person's rate times her hours
- **Overtime premium**, with the number of overtime hours beside it (the hours are shown only when there are some): the extra half of her rate for every hour beyond 40 in a week
- **By role**: the total split into RN, LVN and CNA

An empty schedule reads "No costed shifts yet." If none of the scheduled staff has a rate, the card says "No cost can be shown yet: none of the scheduled staff has an hourly rate."

**How it is worked out.**

- A shift costs the person's rate times the shift's hours.
- A week runs Monday to Sunday, the same week the overtime badge uses (many payrolls run Sunday to Saturday; the estimate does not). Hours beyond 40 in a week cost one and a half times her rate in all, for every kind of staff, agency included. The card shows the extra half as the overtime premium. When you fill a call-out or an open shift, or assign someone by hand, her whole week in that schedule is re-flagged from the same rule the card uses, so the overtime badge is on the shift that crosses 40 hours (which can be a later shift than the one you added) and the badge and the premium always agree. The same happens when you remove an assignment or log a call-out.
- Hours a nurse works in another unit's schedule count toward her 40, but each schedule is costed only for its own shifts. If she already has 36 hours in the ICU and works one 12-hour shift in Med-Surg, 8 of those hours are overtime and the Med-Surg schedule pays the premium for them.
- On-call shifts: the hours count toward her 40 as they do for the overtime badge, but the on-call shift itself is not costed.
- Money is added up to the cent and shown in whole dollars, so the parts always add up to the total.

**Staff with no rate.** Their hours are left out, never guessed, and the card says how many: "3 staff have no hourly rate: 108 h not costed." (with one person: "1 staff has no hourly rate: ..."). The app does not assume a rate for a role. Enter the missing rates on the Staff page to bring them in.

**What the estimate leaves out.** Shift differentials (night, weekend, holiday), on-call pay, bonuses, benefits and meal-break deductions. Every screen with a dollar figure says: "Estimate: base pay, with overtime at 1.5× over 40 hours in a Monday–Sunday week. Shift differentials and benefits are not included." It is a way to compare schedules and options, not what a payslip will say.

**The same number everywhere.** Nothing is saved: each figure is worked out from the schedule's current assignments and the current rates every time you open a page. Change a rate or an assignment and every screen follows, and the same schedule shows the same dollars on the schedule page, the dashboard and Analytics.

---

## Daily Census (`/census`)

**Purpose:** Tell the system how many patients are in the unit today and what tier of staffing is needed for each shift.

### What It Is

The nurse manager uses this page each day to set a **census tier** for every shift. The tier determines the required staffing levels for that shift — RNs, LVNs, CNAs, and charge nurse. The schedule grid reflects the correct required counts as soon as a tier is saved.

### Census Tiers

| Tier          | Meaning         | What It Means for Staffing                                                     |
| ------------- | --------------- | ------------------------------------------------------------------------------ |
| 🔵 **Blue**   | Low Census      | Fewer patients than normal — some staff may be sent home (low census protocol) |
| 🟢 **Green**  | Normal Census   | Baseline staffing applies — standard assignment for most days                  |
| 🟡 **Yellow** | Elevated Census | More patients than normal — may need to call in extra staff                    |
| 🔴 **Red**    | Critical Census | Highest patient load — all available staff needed                              |

### What You'll See

- **Tab 1 — Set Daily Tiers**: Pick a date, then set a tier for each shift using the dropdown. Unset shifts default to Green. Click **Save Changes** to apply.
- **Tab 2 — Band Thresholds**: Read-only reference showing the staffing requirements (RNs, LVNs, CNAs, charge nurses, patient ratio) for each tier on each unit.

### Common Tasks

| Task                                   | How To                                                       |
| -------------------------------------- | ------------------------------------------------------------ |
| Set today's census tier                | Open page → pick date → select tier per shift → Save Changes |
| Check staffing requirements for a tier | Click "Band Thresholds" tab                                  |
| Override a tier mid-day                | Return to the page, change the dropdown, Save Changes        |

### How It Connects to the Schedule

Once you save a census tier for a shift:

- The **Schedule grid** immediately shows the updated counts by role (e.g., "RN 3/4 · CNA 1/1"), and "Short 1 RN" in red if a place is open. A shift with no staffing grid still shows a plain count such as "2/3 staff".
- The **rule engine** evaluates staffing against the tier — if short, a hard violation badge appears
- The **auto-scheduler** (when you generate a new schedule) fills each shift to the tier's total number of people, not just the shift definition's baseline, and it fills by role (RN places first, then LVN, CNA and any role). A shift still shows "Short 1 RN" after generating only when nobody eligible of that role, or of a higher license, was available for it. In that case assign a nurse of that role by hand, bring in a per-diem or agency nurse, or cover the place with a higher license (see [Generating Schedules](./11-generating-schedules.md))
- If the tier is reduced (e.g., Green → Blue) and more staff are assigned than the tier requires, the shift cell shows a **blue border** and a **"+X excess" badge** (only when every place is filled and someone is left over) — click the shift to see ranked flex-home / VTO suggestions

### Typical Workflow

```
1. Arrive for your shift or review the day's census at the start of your shift
        ↓
2. Go to Daily Census page → pick today's date
        ↓
3. Set the tier for each shift (Day, Night) based on patient census
        ↓
4. Click Save Changes
        ↓
5. Open the Schedule grid — the required counts by role update automatically
        ↓
6. If Yellow or Red: go to Coverage page to find extra staff or call someone in
   If Blue: use the Low Census protocol (from Unit Settings) to send staff home
```

---

## Schedule Variants (`/scenarios`)

**Purpose:** Generate and compare different scheduling options, then choose the best one.

### What Is a Scenario?

Every time you click **"Generate Schedule"**, the app makes five complete schedules in slightly different ways (ten to fifteen when there are schedules before it) and offers you two of them:

| Option                 | What it is                                                                       | Put on the schedule?                                             |
| ---------------------- | -------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| **Fairness Optimized** | The fairest of the schedules, judged in a fixed order (below). It may cost more. | Yes, at once, as the draft                                       |
| **Cost Optimized**     | The cheapest of the schedules. Always less fair than Fairness Optimized.         | No: shown only when it costs at least $50 less, and you apply it |

Both cover the shifts at least as well as the app's usual way of scheduling (as many places filled, as many shifts with a charge nurse, as many ICU or ER shifts with an RN supervisor), and both obey the same hard rules.

**How fairness is judged.** Two schedules are compared step by step, and the first step where they differ decides (lower is fairer): (1) overtime shifts worked by staff (agency overtime does not count); (2) the most overtime shifts on one nurse; (3) the most unmet preferences on one nurse; (4) unmet preferences in total; (5) the most weekend shifts on one regular nurse; (6) weekend shifts worked by regular staff in total. So overtime comes first, then preferences, then weekends, and for preferences and weekends the nurse who is worst off is looked at before the total. When two schedules are equal on all six, the cheaper one is chosen when every schedule has a dollar figure. The Generating Schedules guide says who is counted at each step.

**Why Fairness Optimized can cost more.** Because staff overtime is judged first, the fairest schedule usually books an agency nurse before it asks a staff nurse for an overtime shift. Agency costs more, and there is no cost limit on Fairness Optimized. On a roster short of staff it can cost thousands of dollars more than Cost Optimized over twelve weeks. If cost matters more, apply Cost Optimized.

**"Less fair than Fairness Optimized".** The Cost Optimized card has a short list under this heading: one row for every step of the order on which it is worse, with both numbers side by side, for example "Staff overtime shifts: 17, none" or "Most unmet preferences, one nurse: 11, 4". Cost Optimized can still be better on another step (for example fewer unmet preferences in total); both cards show every figure so you can see it.

**One card.** When nothing at least $50 cheaper was found, only the Fairness Optimized card is shown, with a note beside it, "No cheaper schedule found", and a line that starts "Cost check:" and says why, for example "Cost check: No overtime or agency to remove, and no schedule at least $50 cheaper was found." On a well-staffed roster this is normal: paid hours are fixed by the shifts and the contracts, the app does not take contract hours from a nurse just to save money, and with no overtime or agency there is little to save.

**A Cost Optimized card with a warning.** Sometimes the only cheaper schedule takes a nurse below contract hours, or gives fewer hours to one who is already under them. This happens mostly on a unit with more staff than work, where a cheaper schedule moves agency shifts to your own staff and one nurse ends up with a shift less. The card is still shown, with a yellow block that names each such nurse and her hours, for example "Yolanda Long: 240 hours here, 252 in Fairness Optimized (contract 288)". Applying it opens a box that lists the nurses and asks for a reason of at least 5 characters. The reason is saved in the change log with the nurses' names. A cheaper schedule that takes hours from nobody is always chosen first, so the warning appears only when there is no such schedule. A schedule that covers fewer shifts is never offered.

**Options made before version 1.23.** A schedule generated earlier had three options (Balanced, Fairness Optimized and Cost Optimized). They are not shown. The page says "These options were generated by an earlier version. Generate again to compare Fairness Optimized and Cost Optimized." The schedule itself is not changed.

An option is saved as it was when generated: if another unit's schedule has changed since, applying it can put a nurse on a shift that now clashes with her shifts there. The app still applies it, and then shows a yellow note, for example "Applied. This schedule now has 1 compliance issue and 2 open gaps: open it to review." Fix the compliance issues before publishing; open gaps can be filled, or published with a reason.

**Requests still waiting on the schedule.** Applying an option closes them, so the app asks first, for example "This closes 3 requests still waiting on this schedule: 1 shift swap, 1 callout and 1 open shift. In the nurse app, each nurse in a swap is told that the request was closed because the schedule was changed." Nurses who raised a hand for an open shift are told too. Nobody gets a message about a callout. The window also names the nurses who called out (up to three, then "and 2 more") and says what applying does to them: "Callout of Laura Peterson (Sat, Feb 27, night): this option was made before the callout, so applying it puts Laura Peterson back on that shift. Log the callout again afterwards." When the option does not have the nurse on that shift, or the nurse is on approved leave that day, it says that the nurse is not put back. When the option has the nurse on another shift of the same date, it says which: "it has Laura Peterson on the day shift that day instead." With nothing waiting, the app does not ask. Only a draft can take another option; unpublish a published schedule first.

### What You'll See

- **Schedule dropdown** - Select which schedule to view options for (auto-filled when you arrive from the Schedule page)
- **Looked back at** - One line under the schedule picker: which earlier schedules the app reads to see who worked the weekends just before, for example "Looked back at: Med-Surg Jan 2027 (draft), ICU Jan 2027 (published)". If it says "No earlier schedule found: everyone starts level", the app does not know who worked last weekend. A missing schedule in this line is one you have not made in the app, or one you archived without publishing. Both option cards carry the same line, as it was when they were made
- **Generate all units for these dates button** - Appears beside Generate Schedule when drafts of two or more units have exactly the same start and end dates (see "Generating every unit at once" below)
- **Generate Schedule button** - Starts generation (pressing it on the schedule page starts it too, and brings you here to follow it); shows a live progress bar and two steps, **Building schedules** (the text counts "1 of 5" to "5 of 5", or up to 10 or 15 when there are schedules before it) and **Choosing the fairest and the cheapest** If leave is approved for a nurse in the new schedule while it is being made, nothing is changed and a message says for whom: generate again.
- **The cards** - One for Fairness Optimized and, when it was found, one for Cost Optimized. Each shows its name and status (the one on the schedule is "active"), one sentence about it with "Full coverage achieved." or what is not covered (for example "5 shift(s) short of a required role; 10 shift(s) without a charge nurse."), then **Estimated cost as generated $286,890**, **Staff overtime** ("none" or "17 shifts · most for one nurse 5 (Denise Walker)"), **Unmet preferences** ("143 in total · most for one nurse 28 (Carol Ramirez)"), under it, when it happened, **Weekend days off that gave way** ("10 shifts, 7 nurses"; the schedule page says the same two lines), **Weekend shifts** ("4 to 11 per nurse (most: Raymond Patterson) · 131 by regular staff") and **Agency** ("none" or "19 shifts"). When several nurses share the most, the line says how many instead of a name: "most for one nurse 4 (2 nurses)", or on the weekend line "(most: 2 nurses)". The Cost Optimized card then adds the difference ("$7,549 less than Fairness Optimized"), the "Less fair because" line and "Changes N of M assignments compared with Fairness Optimized."
- **See the N changes** - On the Cost Optimized card, a folded line **"See the 6 changes"** (**"See the 6 changes, on 5 shifts"** when two people change on one shift). Open it to see each changed shift, for example **Mon, Feb 8 · Night** with **"Carol Ramirez instead of Angela Torres"** beside it: who works that shift in Cost Optimized instead of whom in Fairness Optimized. When one side only changes it reads "Carol Ramirez added" or "Angela Torres taken off". The list shows the first 40 shifts and then "and K more shifts"
- **Score details** - Folded on each card, below the figures (on the Cost Optimized card, below the list of changes): bars for Coverage, Cost, All wishes met and Skill Mix (there is no overall percentage)
- **Status badge** - draft (available), active (currently applied), or not applied (the option you did not apply, or set aside with Reject)
- **Understaffing warnings** - If any shifts couldn't be fully staffed (shown after generation)

### Common Tasks

| Task                             | How To                                                                                                                                                             |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Generate the two options         | Select a schedule, click "Generate Schedule"                                                                                                                       |
| Watch generation progress        | The progress bar and the two steps appear automatically                                                                                                            |
| Compare the options              | Read the figures on each card and the "Less fair than Fairness Optimized" list; open "Score details" for the score bars                                            |
| Switch to the other option       | Click **"Apply"** on its card (available on any option that is not active, even one not applied, while the schedule is a draft; unpublish a posted schedule first) |
| Dismiss an option you don't want | Click **"Reject"** (only available while the option is in draft status)                                                                                            |
| See understaffed shifts          | Check the yellow warning panel after generation                                                                                                                    |

### Generating every unit at once

When drafts of two or more units have exactly the same start and end dates (for example one per unit, created with **All units**), the Schedule Variants page and the schedule page show **"Generate all units for these dates"** beside Generate. One click generates every unit's schedule:

- **One schedule per unit.** If a unit has two drafts for these dates, the one you started from is used for its unit, and for every other unit the newest draft. A unit's other draft is left as it is, and the list says so: "Another draft for these dates was left as it is: ...".
- **It asks first when it would replace work.** If any unit already has assignments, a box titled **"Generate all units for these dates?"** lists each schedule with its number of assignments and says: "This replaces the current schedule of every unit listed, including any changes made by hand and any option you applied. The current schedules are cleared first: a unit that then cannot be generated is left empty." When requests are still waiting on those schedules, it adds how many are closed, of which kind, and who is told, for example "This closes 2 requests still waiting on these schedules: 1 shift swap and 1 callout. In the nurse app, each nurse in a swap is told that the request was closed because the schedule was changed." A run does not read callouts, so the box names the nurses who called out: the new schedule may put them on that shift again, and you should check that shift afterwards. A nurse on approved leave that day is not put on it. The box before one schedule is generated again says the same. Choose **Generate all units** or **Cancel**. When nothing has been scheduled yet it starts at once. If the app cannot find out what would be replaced, it starts nothing and says "Could not check what would be replaced. Try again."; a unit the run skips shows **Skipped** and the reason, whatever an older run of it said.
- **A unit with no staff or no shifts is skipped.** The list says why (for example "ICU has no staff who can work there.") and the other units still run. Nothing runs only when no unit can be generated.

- **One after the other, the tightest unit first.** A unit is tight when its shifts need a lot of hours compared with the contract hours of the regular staff trained for it. Each later unit works around the nurses the earlier ones already hold. A nurse who works in two units gets most of her hours from the unit generated first.
- **The page lists each unit** with its progress and result, and a **View ... options** link for each one that finished. If a unit fails, the list says which and why, and the others still finish. That unit is then empty, because the earlier schedules are cleared when the run starts; the list says so. Generate it again. If requests were still waiting on the draft (swaps, callouts, open shifts), they were closed when it was cleared, and the list says how many. If the server was restarted during a run, the unit shows "Not finished: the server restarted during generation. Its earlier draft was cleared when this run started. Generate it again." and Generate works again.
- **Options made earlier.** A unit that finished before the last unit did gets the line: "Its other options were made before the later units were generated; applying one re-checks it against them."
- **Published schedules are never regenerated.** Their shifts count as fixed for the drafts. A draft with other dates is not touched.
- **Requests on a schedule you unpublished and generate again.** Swaps, callouts and open shifts that were still waiting are closed with the reason "The schedule was generated again" (or, with **Generate all units**, "The schedule was cleared to be generated again"), and the nurses of a waiting swap, and those who raised a hand for an open shift, are told. The same happens when you apply another saved option. Decided requests keep their dates and names.
- **One generation at a time.** If another generation is already running, yours reads "Waiting for another generation to finish" and starts when it is done. A unit that already has a generation queued or running is not started a second time.
- With one unit there is no extra button or list; its schedule is still paused while it is generated, as above.

### Understaffing Warnings

If any shift could not be fully staffed (because every available nurse failed a hard rule), a warning panel appears listing:

- Which shift (date, type, unit)
- Which role is short, when the generator cannot fill a place, for example `Fri, Nov 20, day (ICU): short 1 RN` or `short 1 RN, 1 LVN`. A shift that is not set up by role shows how many people were placed against how many the shift needs, for example `2/3 filled`
- Why candidates were rejected (e.g., "on approved leave", "insufficient rest time")

Review these with your team and assign the remaining slots manually from the Schedule page.

### Score Bars Explained

Each score bar shows 0–100% where **higher is better**:

- **Coverage** — How many required places were filled by the right kind of staff (an RN place needs an RN, an LVN place needs an LVN or an RN, and so on)
- **Cost** — How little overtime and float/agency use is required. This bar counts overtime, agency and float shifts; it is not dollars. The dollar figure is the **Estimated cost** line on the card
- **All wishes met**: the share of all wishes (shift type, preferred days off, weekends to avoid) met on the shifts worked, weekend days off included. The "Unmet preferences" line leaves out regular nurses' weekend days off that gave way, and says "besides weekend days off" when there are any
- **Skill Mix** — How well competency levels are balanced across shifts

### Cost on the option cards

Each card says what its schedule would cost: **Estimated cost as generated $12,480**. "As generated" means the schedule as the option was made; the figure is worked out from its assignments at today's hourly rates, the same way as the Labor cost card on the schedule page (see "Labor Cost" under Schedule), so you can compare the options in dollars. If the schedule has changed since it was generated (for example a call-out was filled by agency), the card marked "active" adds a second line: **"The schedule now costs $12,960 (it has changed since it was generated)."** A card with nothing costed shows a dash instead of $0. The Cost Optimized card gives the difference: **"$1,240 less than Fairness Optimized"** (or **"Same cost as Fairness Optimized"** when it rounds to $0). It appears only when every nurse on both schedules has a rate. When some staff have no hourly rate the card adds "N staff have no hourly rate: H h not costed.", and when nobody on the schedule has a rate it says "Estimated cost: add hourly rates on the Staff page". One line under the cards says "Estimate: base pay, with overtime at 1.5× over 40 hours in a Monday–Sunday week. Shift differentials and benefits are not included."

**Which figures are "as generated".** The staff overtime, unmet preference and weekend figures, and the names on a card, are saved when the schedule is generated, so a card always agrees with the choice that was made, even after you change a nurse's preferences or employment type. The fewest weekend shifts per nurse and the agency count come from today's staff records, and dollars are at today's hourly rates. A hand change made since generation is in none of the figures.

**When the figures are old.** The line comes up when something the figures are counted from has changed after the options were made: a shift in this schedule or an earlier one, a weekend or holiday shift that one of the unit's nurses works in another unit's schedule for the same weeks, approved leave, a nurse's record or preferences, the holiday list, or any setting of the rules or of the unit. A nurse's weekday shift in another unit does not bring it up: no figure counts it. Then a line above the cards says: "These figures are from when the options were made (Dec 24, 2026, 1:53 AM). Shifts, approved leave, a staff record, a rule or a setting has changed since; the schedule page shows today's figures." Open the schedule to see how things stand now, or generate again to choose from fresh options.

**Cost Optimized** is offered only when it costs at least $50 less than Fairness Optimized. This needs an hourly rate for every nurse who works on the schedules being compared. Without rates for everyone, dollars are not compared: it is offered only when it has no more agency shifts, no more overtime and agency shifts together, a better Cost score, and is less fair. The page and the card then say **"Savings unknown: pay rates are missing for 3 staff."** and name no dollars. If you type the missing rates later, the card says the option was **"Picked on shift counts, not on price"**; generate again to compare prices. The check is made when the schedule is generated, at the rates of that moment; if you type rates afterwards, or another unit is generated, an offered Cost Optimized can turn out dearer, and its card says **"It costs more than Fairness Optimized at today's rates. Generate again to re-check."** Hourly rates can change both cards: some of the schedules the app makes use them, and the cheaper of two equally fair schedules goes on the Fairness card.

### Staff Calendar View

When you click a staff member's **name** (not the edit button), a calendar opens showing their schedule:

**Color Coding:**

- **Dark green** - Day shift
- **Dark blue** - Night shift
- **Light green** - On approved leave
- **Called out** (words, no color) - She called out of a shift that day
- **Given away** (words, no color) - A shift given away in an approved open swap
- **Gray** - Off / not scheduled

**Features:**

- Navigate between months using arrows
- Default view: current schedule period
- Shows staff summary (role, FTE, home unit)

---

## To do (`/queue`)

**Purpose:** Everything that waits for you, on one page, the soonest shift first.

### What You'll See

- **One line for each thing** that needs you: a callout with nobody assigned, an open shift (with the nurses who raised a hand), an agency request that has nobody yet, a leave request, a swap ready for your decision, or a shift with an open place, no charge nurse or no supervisor.
- **On each line:** what it is, the unit, the shift's date and time, how soon it starts and how long it has waited. "Starts in 5 hours" is red when the shift starts within 24 hours. A red edge means the shift starts within 24 hours or has no charge nurse or supervisor; amber means within 7 days.
- **One button** that takes you to the page where you decide. This page only shows; it changes nothing.
- **Unit** and **Show** choose one unit or one kind.
- **Waiting for a nurse** — Swaps you can decide once both nurses have agreed. A swap that can no longer go ahead is not here; the Shift Swaps page says why.
- **The shift is over** — Records nobody closed. Close them on their page.

The number beside **To do** in the menu is the number of lines that wait for you. The two quiet groups at the bottom are not in it. The small **i** under the page title says what each number counts. The numbers beside Callouts, Open Shifts and Leave can be higher: they also count records of shifts that are over and were never closed. The page brings itself up to date every minute.

### Good to Know

- Shifts come from published schedules, and from a draft that covers today when nothing is published for today. A draft nobody is on yet is one line.
- When a callout or an open shift already asks for somebody for every open place, the shift is not listed a second time.
- Nothing in an archived schedule is listed or counted.
- When two things concern shifts that start at the same time, the more serious one comes first.

---

## Open Shifts (`/open-shifts`)

**Purpose:** Review and approve replacement candidates for shifts needing coverage.

### What You'll See

- **The number at the top** - "2 open shift requests still need a nurse" counts the requests on this page: places a nurse left through leave or a swap. The number beside Open Shifts in the menu is the same one. It does not count gaps in a draft schedule
- **What is not on this page** - A callout, or an open place nobody was asked to fill, has no request here. When a published schedule has such shifts, a yellow warning under the number says "1 shift in a published schedule still needs cover and is not on this page.", with the button **See To do**; an empty list repeats it. A draft with open places is named with a link to it, for example "Med-Surg Jan25 (draft) has 1 shift with an open place." When other shifts of that draft have a request here, it says "1 other shift with an open place, besides 1 shift with a request on this page"
- **The list** - Shifts that need replacements with auto-found candidates
- **Filter Tabs** - Pending, Filled, Cancelled, All
- **Recommended or Assigned** - The best nurse for a shift that is still open, checked again each time the page is read. For a closed request it says who took the shift, or that nobody was assigned
- **Status Badges** - Pending Approval, No Candidates, Agency requested, Filled, Cancelled. The first three still need a nurse: they are under Pending and in the counts
- **When nobody can take the shift** - One line says why, for example "None of your staff can take this shift. Of 12 trained for ICU who could cover an RN place: 9 past 60 hours in 7 days, 3 on approved leave." Each nurse is counted once, by the first rule that stops her. You can still click Review to ask an agency. The shift is checked again each time the page is opened, and goes back to Pending Approval when somebody can take it

- **Not counted** - The schedule of this shift was archived, or another one replaced it. Nurses no longer see it, nobody can be put on it, and it is in no number. Cancel the request to clear it. On the Callouts page such a callout can only be closed. One exception: when the shift is over and its schedule had been published before it was archived, you can still record who covered it, with **Review** or **Find Replacement**

### Common Tasks

| Task                          | How To                                     |
| ----------------------------- | ------------------------------------------ |
| See requests needing approval | Click "Pending" filter tab                 |
| Review candidates             | Click "Review"; "Show all" lists everybody |
| Approve a candidate           | Click "Approve" next to your choice        |
| Ask an agency                 | Click "Review", then "Contact Agency"      |
| Cancel a request              | Click the X button next to "Review"        |

**Agency nurses on your staff list.** Under the candidates from your own staff, the Review window names the best agency nurse on your staff list who can take the shift, with her hours this week and what the shift would cost. Click **Approve** to assign her, the same as a staff nurse. For a charge place she is listed only if she can be charge nurse. She is always shown, even when three staff nurses are listed above her. **Show all** lists everybody. Agency nurses get no message about an open shift until you approve one, and cannot raise a hand: you book them.

**Contact Agency** is for asking an outside agency. It records the request and nothing else. The message says "Nobody is assigned yet", and the shift stays under Pending until you assign somebody or cancel it. For a charge place the window says whom to ask for, for example "charge-qualified RN, ICU, Fri, Jan 8".

### Approval Workflow

1. Leave is approved for dates with existing assignments
2. System automatically finds replacement candidates: the first 3 from your own staff and the best agency nurse on your staff list
3. Manager clicks "Review" to see them with reasons, and "Show all" to see everybody
4. Manager clicks "Approve" on their choice
5. Assignment is created automatically

### The List Keeps Itself Up to Date

The Leave, Open Shifts, Swaps and Callouts pages read their list again when you come back to the page and once a minute while you look at it. The nurse pages do the same. The list does not change while you have a window open or something is being saved. If an action is refused, the app says why and reads the list again.

### Messages to Nurses

Nurses see these under the bell in the nurse app. You do not have to send anything.

| When                                              | Who gets a message                                      | What it says                                                                                                             |
| ------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| The shift opens                                   | Every nurse who could cover it                          | "Open shift you could pick up". She can raise her hand to show interest                                                  |
| You approve a nurse                               | The nurse you chose, whether or not she raised her hand | "You were picked for an open shift"                                                                                      |
| You approve a nurse (your own or an agency nurse) | The other nurses who raised a hand                      | "Open shift filled", with thanks for being available                                                                     |
| You cancel the request                            | The nurses who raised a hand                            | "Open shift request closed": you closed it, and a new request shows if cover is asked for again                          |
| You apply another option or generate again        | The nurses who raised a hand                            | "Open shift request closed": the schedule for that date was changed, and a new request shows if cover is asked for again |
| The nurse who left works the shift again          | The nurses who raised a hand                            | "Open shift no longer needs cover", with thanks for being available                                                      |

As soon as you approve a nurse or cancel, the "Open shift you could pick up" notice for that shift disappears from every nurse's list and no longer counts on her bell. The same happens when the shift starts, or when its schedule is archived or replaced: from then on nurses cannot raise a hand for it. You can still put somebody on a shift that is under way, or record who covered one that is over. Notices for other shifts that are still open stay. A nurse who did not raise a hand, or took it back, gets no further message, and neither does the nurse whose shift it was.

**Contact Agency** sends no message, because nobody is assigned yet. The notice stays, and nurses can still raise a hand. They hear how it ended when you assign somebody or cancel.

### Reading a Candidate Card

Each candidate card lists what is in their favour with a green tick and what is against them with an amber cross. Each point appears once, in one place. The crosses tell you why someone ranks lower: a short rest before the shift, several days in a row already, already working several weekends this period (this one only appears when the shift you are covering is on a weekend), or having covered extra shifts recently or already covering a callout this week (these two are said of your own staff only, never of an agency nurse). Weekends are counted as weekends: a Saturday and the Sunday after it count as one.

When the nurse being replaced is an LVN or a CNA, a candidate with the same license is listed ahead of an equal candidate with a higher one, and the card says "Same license as the nurse being replaced". An RN can still cover the place; the card then says "RN covering an LVN place". When the nurse being replaced is an RN, every candidate is an RN, so these lines are not shown. This only decides between candidates who are otherwise close: a float nurse still comes before a per diem nurse.

**A shift that loses its supervisor.** If the nurse who left was the only experienced nurse watching over a newer one, a card can say "Ann Lee (Level 2) would have no Level 4 or above RN on this shift." You can still choose that candidate. The line tells you to choose someone more experienced if you can, or to arrange supervision.

**Cost of this shift.** Each candidate's card says what covering this shift would cost with her: **Cost of this shift: $504**. It counts the hours she already has that week: when part of the shift would fall beyond 40 hours the card says so, for example **$756 (8 h at overtime)**, and when she has no hourly rate it says **No rate**. This is information to help you choose; the order of the candidates does not change. The agency line, which is a phone call rather than a person, shows no cost.

**The agency line.** It says whom to ask the agency for: the license and the unit, for example "Ask for an LVN trained for Med-Surg". When the nurse who left was the charge nurse there is no agency line. If none of your own staff can take the shift, the message on the shift tells you to ask for an RN who can be charge nurse.

**Units.** Replacement candidates for a callout or an open shift are only nurses trained for the shift's unit. Their rest, availability and hours are checked against this schedule and the other schedules that are real, including other units' schedules (see "Which draft counts" above). When a shift somewhere else stops a nurse, the reason names it: "Already working ICU Night Shift on Mon, Jan 4, in "ICU Jan"".

**The same rules when you save.** The list and the save use one check: active, trained for the unit, the right role (an RN may cover an LVN or CNA place), able to be charge when the charge nurse left, not on leave, not called out that day, a PRN nurse only on dates she offered, in the ICU and ER Level 2 or above (with a Level 4 or above RN on the shift for a Level 2 nurse), in any other unit a Level 5 nurse on the shift when she is Level 1, no overlap, 10 hours of rest, 60 hours in any 7 days, days in a row, and the on-call limits for an on-call shift. If something changed since the list was made, the app refuses and gives each reason, for example "Ann Lee is not trained for ICU." Nothing is saved.

### Candidate Sources

Candidates are found in this order (escalation ladder):

1. **Float Pool** - Staff designated for floating (highest priority)
2. **PRN** - Per diem staff who marked the date as available
3. **Overtime** - Regular staff who could work extra
4. **Agency** - External staffing (requires phone call)

---

## Callouts (`/callouts`)

**Purpose:** Log and manage staff callouts.

### What You'll See

- **Callout History** — One row per callout showing: staff name, shift date and type, reason, when it was called out, and the status with who covers the shift now or why it was closed
- **Open callouts** — Shown at the top of the count; have a "Find Replacement" button
- **Resolved callouts** — Have a "View" button to open the full detail record

### Common Tasks

| Task                                  | How To                                                |
| ------------------------------------- | ----------------------------------------------------- |
| Log a new callout                     | Click "Log Callout"                                   |
| Find replacement for an open callout  | Click "Find Replacement" on that row                  |
| Mark as filled                        | Assign replacement staff in the escalation dialog     |
| Close a callout that needs nobody     | Click "Close without a replacement" and give a reason |
| View a resolved callout's full record | Click "View" on any filled or closed row              |

### Logging a Callout

1. Click "Log Callout"
2. Select the **schedule** the staff member is on (posted schedules only)
3. Select the **staff member**: click the box and type part of the name (see "Finding a person by name" under Leave Management)
4. Select the **specific shift** from that person's assignments
5. Select the **reason** (sick, emergency, etc.)
6. Add optional details, then click **Log Callout** (a shift already called out, cancelled or swapped away is not offered)
7. The replacement candidates dialog opens automatically

Each candidate in that list shows **Cost of this shift** (for example "$504", "$756 (8 h at overtime)" or "No rate"; "Cost unavailable" when the costs could not be loaded), the same figure as on the Open Shifts page: what covering the shift would cost with her, on top of the hours she already has that week. The order of the candidates is not changed by cost.

### Finding a Replacement for an Existing Callout

If you closed the replacement dialog (for example, to check the schedule grid for rest-hour conflicts), the candidates are not lost. Each open callout row has a **Find Replacement** button that re-fetches and reopens the escalation dialog with fresh candidates.

### Closing a Callout Without a Replacement

Click **Close without a replacement** on the open callout, choose or write a reason, and click **Close callout**. The reason is shown in the list and saved in the change log. Nobody is added to the shift, and the nurse who called out stays marked as called out. The exception is the reason **Logged by mistake**: it puts the nurse back on the shift, unless somebody else has the place or a rule is in the way (the app then says so, and the callout stays open). A closed callout cannot be opened again.

### Viewing a Resolved Callout

Click **View** on any filled callout to see the complete record: shift date and type, reason and any detail notes, replacement nurse's full name, source (Float Pool, Overtime, etc.), resolved timestamp, and any escalation steps that were attempted before the slot was filled.

---

## Leave Management (`/leave`)

**Purpose:** Handle time-off requests.

### What You'll See

- **Request List** — Staff name, leave type, date range, duration in days, submission date, and status
- **Status Filters** — All, Pending, Approved, Denied
- **View button** on every row to open the full request detail

### Common Tasks

| Task                             | How To                                                   |
| -------------------------------- | -------------------------------------------------------- |
| See pending requests             | Click "Pending" filter                                   |
| Approve a request                | Click "Approve" button                                   |
| Deny a request                   | Click "Deny" — a dialog opens requiring a written reason |
| Cancel an approved leave         | Click "Cancel leave" and write the reason                |
| View full details of any request | Click "View" on the row                                  |
| Create request for staff         | Click "New Leave Request"                                |

### Finding a Person by Name

Click **Select staff** and start typing. The list gets shorter with every letter: "bri" leaves only the names with "bri" in them, such as Brian Sanders. You can type the first name, the last name or a bit of both, in any order, and capital letters do not matter. Each line also shows the role and home unit, so you can tell two people with the same name apart. Click the name, or press Enter when it is highlighted. The same box is used when you log a callout, log a shift swap or record PRN availability.

### What Happens When You Approve Leave

When you approve a leave request, the system automatically:

1. **Cancels the staff member's assignments** on every affected date, in posted and draft schedules. Her shifts in archived schedules stay
2. **Updates the Schedule grid**: the staff member's name appears with a strikethrough and an orange **"Leave"** badge on each affected shift — and the shift's coverage line shows the gap (e.g., "Short 1 RN") so you can immediately see it
3. **Creates coverage requests** for each date in a posted schedule — either a Callout (if the shift is within 7 days) or an Open Shift with replacement candidates (if more than 7 days away). A draft gets none: the place shows as open, and generating again fills it. A shift that is already over gets none either; a night shift still running after midnight is not over
4. **Works out her overtime marks again** for the weeks she loses a shift
5. **Tells you what it did**, in the message after you click Approve: how many posted shifts were cancelled and cover requested, how many were removed from which draft (fill those before you post it), and how many were already over

If something goes wrong, nothing is changed and the request stays pending, so you can click Approve again. A request that is already approved or denied cannot be decided again; an approved leave can be cancelled.

### Cancelling an Approved Leave

Click **Cancel leave** on an approved request and write the reason. The nurse is put back on every shift where nobody works in the place now. A shift somebody else works stays with that person, and a shift the nurse can no longer take (for example, too little rest) stays open for cover. The message afterwards lists each one.

### Approving/Denying

**Before approving, consider:**

- Is coverage available for those dates?
- How many others are already off?
- Is this a blackout period?

**When denying:**

- A written denial reason is **required** — the dialog will not let you confirm without one
- The reason is saved permanently to the record and the audit trail
- The nurse sees it on her Time off page and in her message
- Be specific and consistent (e.g., "Short-staffed on 3/10 — already 2 people off")

### Viewing Request Details

Click **View** on any request to see: submission timestamp, leave type and date range with day count, current status, approval timestamp and approver (if approved), or denial reason (if denied), and any notes from the original request.

---

## Shift Swaps (`/swaps`)

**Purpose:** Log and manage shift trade requests between staff.

### What You'll See

- **Swap List** - All swap requests, showing requesting staff, their shift date, target staff, target shift date, status, and notes
- **Status Badges** - "Waiting for Ann Lee to agree", "Both agreed: ready for your decision", "Ann Lee declined", "Ann Lee withdrew the request", Approved, Denied
- **Cannot go ahead** - One of the two shifts has started or is over, is no longer that nurse's, or is in a schedule that was archived or replaced. The row says which and why. It is in no count and cannot be approved; deny it to close it. The nurses read the same and have nothing to answer
- **A line at the top** - how many requests are ready for your decision and how many wait for a nurse
- **Pending count** badge on the Pending filter button

### Common Tasks

| Task                         | How To                                            |
| ---------------------------- | ------------------------------------------------- |
| Log a new swap request       | Click **"Log Swap Request"** (top-right)          |
| See requests awaiting action | Click "Pending" filter                            |
| Approve a directed swap      | Click "Approve", read who gets what, then confirm |
| Record that a nurse agreed   | Click "Review", then "Record that ... agreed"     |
| Deny a swap                  | "⋯" menu, "Deny", a reason if you like, confirm   |

### Logging a Swap Request

1. Click **"Log Swap Request"**
2. Under **Requesting Staff**: pick a staff member (type part of the name to find them), then choose one of their upcoming assignments as the shift they want to give up
3. Under **Swap with**: pick a colleague and the shift given in return, or leave it blank to create an open request. The list shows only people who could do the swap: same role, trained for the unit, and with a coming shift. A shift from a schedule that is still a draft shows the schedule's name and "draft". A swap that would break a rule for either nurse (too little rest, too many days in a row, no charge nurse) is not in the list. If there is nobody, a line says so
4. If both nurses have told you yes, tick **"Both ... have agreed to this swap"**. Both get a message that you recorded it. Without the tick both nurses are asked to confirm on their phones, and the request comes to you when both have agreed. A nurse who has no sign-in to the app cannot be asked: the window tells you so. When that nurse tells you yes, open **Review** on the request and record it; until then the request waits
5. Add optional notes, then click **Submit Request**

You can log requests to several colleagues for the same shift; approving one denies the others. An exact repeat of a waiting request is refused.

### Approving a Directed Swap

A swap needs both nurses to agree. While one of them has not, the button on the row reads **Review** instead of **Approve**, and the window starts with "Ann Lee has not agreed to this swap yet. It can be approved once Ann accepts." The rules are checked all the same, so you can tell the nurses early if the swap would not be allowed.

Ann answers on her own page. If she tells you in person instead, click **"Record that Ann Lee agreed"** and confirm. The change log shows that you recorded it. Then the window offers **Confirm Approval**.

The nurse who asked can change her mind too: **Withdraw request** on her own page closes the request, as long as you have not decided it. No shift changes, and her colleague is told.

When you click **Approve**, the app checks each nurse against the shift she would take, as if she had already given up her own:

- **Unit training**: she must be trained for the unit (agency nurses are exempt)
- **Role**: both nurses must have the same role
- **Charge nurse**: if the shift needs a charge nurse, she must be able to be one
- **ICU and ER level**: Level 2 or above, with a Level 4 or above RN on the shift for a Level 2 nurse. A Level 1 nurse cannot take an ICU or ER shift
- **Level 1 nurse**: in any other unit, a Level 5 nurse must be on the shift
- **Leave**: no approved leave on that date
- **PRN availability**: a PRN nurse can only take a shift on a date she offered
- **Overlap and rest**: no other shift at that time, and at least 10 hours of rest before and after
- **Too much work**: no more than 60 hours in 7 days, and no more than 5 days in a row
- **On-call limits**: no more on-call shifts than allowed
- **Request out of date**: both shifts must still belong to the two nurses in the request

If every rule is kept, the window says who takes which shift. If there is something to know first (a nurse would work more than 40 hours that week, or a Level 2 nurse would be left without a Level 4 or above RN), the heading says **"No rule blocks this swap, but read the note below"**. You can still approve.

If any rule is violated, a **"Swap Cannot Be Approved"** dialog appears listing each issue. The swap is **not** performed — the request stays Pending so you can deny it or investigate further.

Once a swap is approved, other waiting requests for either of its shifts are denied automatically, and the nurses in them are told. The table shows why each request was denied.

### Approving an Open Swap Request

If no colleague was chosen, nobody has taken the shift yet. The window says that the shift is one nurse short until somebody does, and has no charge nurse if she was the charge nurse. Approving the request:

1. Hides the requesting staff member's original assignment from the schedule grid
2. Automatically creates a **Coverage Request** for that shift — it appears on the Coverage page (`/open-shifts`) where you can use the normal escalation workflow to find a replacement

---

## PRN Availability (`/availability`)

**Purpose:** See when PRN staff can work.

### What You'll See

- **Staff List** - PRN staff members
- **Submission Status** - Who has/hasn't submitted
- **Availability Calendar** - Dates each person is available
- **Missing Alert** - Staff who need to submit

### Common Tasks

| Task                        | How To                           |
| --------------------------- | -------------------------------- |
| See who hasn't submitted    | Check "Missing Submissions" card |
| View someone's availability | Click on their row               |
| See availability calendar   | Scroll to calendar section       |

### Using This Information

- Only schedule PRN on dates they marked available
- Identify gaps where no PRN is available
- Follow up with staff who haven't submitted

---

## Rules (`/rules`)

**Purpose:** View and configure scheduling rules.

### What You'll See

- **Hard Rules** — Safety and legal rules that can never be violated; shown with configurable parameters
- **Soft Rules** — Fairness and preference rules with adjustable penalty weights
- **Always Active** badge — A few rules (e.g., no overlapping shifts) cannot be disabled

### Configuring Hard Rule Parameters

Hard rules have numeric thresholds and level requirements that you can adjust. Click **Edit** on any hard rule to open an inline editor:

| Rule                          | What You Can Configure                                      |
| ----------------------------- | ----------------------------------------------------------- |
| Minimum Rest Between Shifts   | Minimum hours of rest (e.g., 10h)                           |
| Maximum Consecutive Days      | Max days in a row before a day off is required              |
| Maximum Hours (7-Day Rolling) | Max hours in any 7-day window                               |
| ICU Competency Minimum        | Minimum competency level to work ICU shifts                 |
| Level 1 Must Have Preceptor   | Minimum level the preceptor must be (default: Level 5)      |
| Level 2 ICU/ER Supervision    | Minimum supervisor level (default: Level 4)                 |
| On-Call Limits                | Max on-call shifts per week; max on-call weekends per month |

Values outside the recommended clinical range show an amber warning — you can still save, but the warning flags the deviation.

### Common Tasks

| Task                            | How To                                                           |
| ------------------------------- | ---------------------------------------------------------------- |
| View all rules                  | Open the page                                                    |
| Adjust a hard rule threshold    | Click **Edit** on the rule row, change the value, click **Save** |
| Toggle a soft rule on/off       | Use the Active toggle                                            |
| Adjust soft rule penalty weight | Use the weight slider                                            |

---

## Unit Configuration (`/settings/units`)

**Purpose:** Configure each unit: its scheduling settings, its shifts and its staffing grid.

### What You'll See

- **Unit Cards** - Each unit with its settings
- **Settings Summary** - Key values at a glance
- **Shifts** - Under each card: the unit's shifts (name, type, start, end, hours, charge nurse required, active or inactive)
- **Staffing grid** - Under the shifts: the unit's four census tiers, with how many RNs, LVNs and CNAs a shift needs by day and by night (a blank night number means "same as day")

### Common Tasks

| Task                     | How To                                                                                       |
| ------------------------ | -------------------------------------------------------------------------------------------- |
| Add a unit               | Click "Add Unit". It comes with a Day Shift, a Night Shift and a default grid                |
| Edit unit settings       | Click "Edit" on the unit card                                                                |
| Change a shift's times   | Click "Edit" on the shift. The hours are worked out for you                                  |
| Add another shift        | Click "Add Shift" on the unit card. It offers Day or Night, only a type with no active shift |
| Delete a shift           | Click "Delete" on the shift (a unit's last active shift cannot be removed)                   |
| Change the staffing grid | Click "Edit" on a tier, change the numbers, click "Save"                                     |
| Delete a unit            | Click "Delete" (careful!). Refused while it has staff or schedules                           |

### Setting Up a Second Unit

1. Click **Add Unit**, type the unit's name and save.
2. Its card shows a Day Shift (07:00 to 19:00), a Night Shift (19:00 to 07:00) and a default staffing grid. Edit them to fit the unit.
3. On the **Staff** page, add or edit the unit's nurses and choose the unit as their **Home Unit**.
4. Go to **Schedule**, click **New Schedule**, choose the unit and create the schedule.

If the New Schedule box refuses, see "Creating a New Schedule" above. The ICU and ER safety rules apply to a unit whose name contains the word ICU, ER, ED or Emergency. A unit's name cannot be changed once it has shifts, a grid or staff. A unit has one day shift and one night shift, and a shift that schedules already use cannot have its times changed: turn it off and add a new one. Do not use Import to add a unit; it replaces everything (see the Configuration guide).

### What You Can Configure

- Weekend shift requirements
- Callout escalation order
- Low census order
- Acuity staffing levels
- On-call limits
- OT thresholds
- The unit's shifts and staffing grid

---

## Holidays (`/settings/holidays`)

**Purpose:** Manage public holidays.

### What You'll See

- **Year Selector** - Switch between years
- **Holiday Table** - Each holiday with date and day of week
- **Weekend Badge** - Shows if holiday falls on weekend

### Common Tasks

| Task               | How To                        |
| ------------------ | ----------------------------- |
| Add US holidays    | Click "Add Standard Holidays" |
| Add custom holiday | Click "Add Holiday"           |
| Edit a holiday     | Click "Edit"                  |
| Delete a holiday   | Click "Delete"                |
| Change year        | Click year buttons            |

---

## Leader summary (`/leader`)

**Purpose:** One page for the chief nursing officer: how a schedule period stands, every unit side by side, with the whole hospital in the last column. It only shows; nothing can be changed here.

### What You'll See

- **Period** — Opens on the period that covers today. Choose any other schedule period by its dates.
- **Under each unit's name** — When its schedule was published, or "Draft, not published", or "No schedule". If a unit's schedule has other dates than the period, they are shown.
- **Coverage** — Places needed, filled and open, the fill rate, shifts with no charge nurse, shifts missing a supervisor, and shifts that need attention. When the period holds today you also see the same numbers for the days so far and for what is still to come.
- **Callouts** — How many, and how many were filled by your own staff, filled by agency, closed without a replacement, or are still open. A callout whose replacement left again is open while the place is empty. One that was withdrawn (logged by mistake, or the leave behind it was cancelled) is not in the count and has its own line.
- **Agency and overtime** — Shifts and hours. Overtime is your own staff's; agency hours are in the agency line.
- **Labor cost** — Staff at regular pay, the extra paid for overtime, agency, and the total. If no pay rate is entered the page says "Pay rates not set" and shows hours only. Work with no rate shows its hours and "rate not set", and a total that leaves such work out says so beside it. If some people have no rate, a note says how many hours are missing from the dollars.
- **Fairness** — The same lines as on the option cards and the schedule page, for your regular nurses: weekends worked in this schedule and over six months, with who is still low or high and why; who is over the weekend limit; who works more weekends in a row than the unit allows, weekends of the schedules before counted; and holidays over the last twelve months. A per-diem nurse who works more weekends than a regular nurse may is named in a line of their own (version 1.41.2): they work the days they offered, so it is information, not a flag.

**Print** gives the page alone on paper, without the menu. Two units fit on one Letter page. On a phone each unit is shown on its own, one under the other, with the whole hospital last.

The numbers are the same as on the Dashboard and the schedule page for the same schedule. An option card can differ when the schedule changed after the options were made; the card then says so. An archived schedule counts only if it had been published, and only for the shifts that are over.

---

## Analytics (`/analytics`)

**Purpose:** Numbers for the selected schedule, including what it costs.

### What You'll See (labor cost)

- **Total Labor Cost** card: the schedule's estimated cost in whole dollars, with the overtime premium under it ("No overtime premium" when there is none and every staff member has a rate; left out when some have no rate), and the note "N staff have no hourly rate: H h not costed." when some staff have no rate. With no rates on the schedule it says "Add hourly rates on the Staff page to see labor cost."; with nothing scheduled, "No costed shifts yet."
- **Labor Cost Breakdown** (titled "Estimated cost by week"): one row for each week of the schedule ("Week of Nov 16") with straight time, overtime premium, per-diem (part of total), agency (part of total) and total, a **Total** row at the bottom, and a bar for each week showing its share of the largest week. The bar is split into regular staff, per-diem and agency. Per-diem and agency amounts include their own overtime premium. The same estimate line as everywhere else sits under it: "Estimate: base pay, with overtime at 1.5× over 40 hours in a Monday–Sunday week. Shift differentials and benefits are not included."

**Weekend Distribution** shows how many weekends each nurse works in this schedule. For regular nurses a bar is red over the unit's weekend limit, amber at it and blue under it. A gray bar is a nurse the limit is not for: per-diem nurses, who work the days they offered, agency nurses and weekend-exempt nurses (version 1.41.2).

**Weekends Over Six Months** is a table of the regular nurses who share the weekends of the unit: the weekends each works in this schedule, over the last six months with this schedule, and her fair number for that time. It appears when there is an earlier schedule to look back at.

**Holidays Over Twelve Months** is the same for holidays: how many each nurse works in this schedule, over the last twelve months with this schedule, and her fair number (see "Holiday Fairness" in the Scheduling Rules guide). It appears once an earlier schedule had a holiday in it.

The figures are the same ones the schedule page shows (see "Labor Cost" under Schedule); the page also holds charts that have nothing to do with cost.

---

## Audit Trail (`/audit`)

**Purpose:** See complete history of all changes.

### What You'll See

- **Event List** — Every action taken in the system, newest first
- **Action badge** — Color-coded (red = callout/deletion/denial, green = filled/approved, grey = routine)
- **Entity** — What was affected: assignment, callout, leave, swap, schedule, etc.
- **Description** — Human-readable summary using staff names (not IDs), also for old entries
- **Performed By** — Who took the action (or "system" for automatic actions)

### Common Tasks

| Task                                                 | How To                                                                                                    |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Find events for a specific entity type               | Use the **Entity** filter (Callouts, Leave, Swaps, etc.)                                                  |
| Find a specific action                               | Use the **Action** filter                                                                                 |
| Narrow to a date range                               | Set the **From** and **To** date pickers, then click Clear to reset                                       |
| See entries you just created without navigating away | Click **Refresh** in the top-right corner                                                                 |
| Download for a staffing committee                    | Click **Export CSV** in the top-right corner — downloads a UTF-8 Excel-compatible CSV with UTC timestamps |

### What Gets Logged

Every change is logged automatically — you do not need to do anything:

| Action                  | What you see in the trail                                                  |
| ----------------------- | -------------------------------------------------------------------------- |
| Manual assignment added | "Assigned Sarah Chen to Day Shift on Fri, Mar 6"                           |
| Assignment removed      | "Removed Sarah Chen from Day Shift on Fri, Mar 6"                          |
| Census tier changed     | "Census tier changed from green to blue for Day Shift (ICU) on Fri, Mar 6" |
| Leave approved/denied   | Staff name, dates, and decision                                            |
| Callout logged          | Staff name, shift, reason                                                  |
| Schedule generated      | Option names and job ID                                                    |
| Rule override           | Which rule was overridden and why                                          |

You can filter by **Entity** (Assignments, Shifts / Census, Leave, Callouts, etc.) or **Action** (Manual Assignment, Census Tier Changed, Leave Approved, etc.) to find specific events quickly.

When a change leaves a shift with a role missing, the note at the end of the entry says so, for example "(short 1 RN, 1 LVN)". It only says "staffing matches requirement" or "excess staff" when nothing is short.

### Why Use Audit Trail?

- **Compliance** — Prove you followed procedures; all callout, leave, and manual assignment decisions are logged automatically
- **Troubleshooting** — "What happened to Maria's shift on the 10th?"
- **Accountability** — Track who made each decision and when
- **Disputes** — "Why was my leave denied?" — the denial reason is in the trail
- **Staffing committee** — Export to CSV for meeting review

---

## Common Workflows

### Publishing a New Schedule

```
1. Go to Schedule page
2. Create new schedule (set dates and unit — dropdown shows staff count; choose All units to create one for every unit)
3. Click "Generate Schedule": the system makes the two options in the background (several units: "Generate all units for these dates" does every unit in turn)
4. Go to Schedule Variants page when generation completes
5. Compare the two cards; click "Apply" on Cost Optimized if you prefer it
6. Return to Schedule, make any manual adjustments
7. Click "Publish" — if a rule that protects a nurse is still broken, the Publish button shows a lock icon and says how many issues must be fixed first and where they are listed (open gaps beside them do not lock it); if the only problems are open staffing gaps, the button reads "Publish with N open gaps" and asks for a reason (see "Publishing with open gaps")
8. Click "Export" to download the schedule as an Excel file for distribution
```

### Changing a Schedule After It Is Published

```
1. Open the published schedule and click the shift
2. Add or remove the staff member as usual
3. Type a short reason when asked, then confirm
4. The change is recorded in the audit trail with your reason,
   the affected nurse is notified, and the header shows "Amended ×1"
```

Use **Unpublish** only when the whole schedule needs redoing (for example, regenerating after new hires start). It asks for a reason, withdraws the schedule from every nurse, and re-publishing later alerts all of them again.

### Handling a Same-Day Callout

```
1. Get the call: "I can't come in"
2. Go to Callouts page
3. Click "Log Callout"
4. Select schedule → staff member → shift → reason
5. Click "Log Callout" — replacement candidates appear automatically
6. Review candidates (source, competency, overtime risk)
7. Click "Assign" on your choice — status updates to "Filled"
   (If you close the dialog, click "Find Replacement" on the row to reopen it)
```

### Approving Leave Requests

```
1. Go to Leave page
2. Filter by "Pending"
3. For each request:
   - Check calendar for coverage
   - Consider other requests same period
   - Approve or Deny
   - Add notes if denying
```

### Handling a Swap Request

```
1. Go to Swaps page
2. Click "Log Swap Request"
3. Select requesting staff + shift they want to give up
4. Select a colleague + the shift she gives in return (leave blank for open swap)
5. Tick that both nurses have agreed, if they have, and click Submit
   - Without the tick the request waits until both agree
6. Click "Approve" to validate and perform the swap
   - If hard rules violated → dialog lists issues, swap blocked
   - If clean → assignments are swapped automatically
   - If open swap → Coverage Request created on Open Shifts page
```

---

## Tips & Best Practices

### Daily

- Check Dashboard for alerts
- Review any pending callouts
- Monitor today's coverage

### Weekly

- Process pending leave requests
- Process pending swap requests
- Review schedule for next week

### Before Each Schedule Period

- Collect PRN availability
- Process vacation requests
- Build/generate the schedule
- Review scenarios
- Publish

### Monthly

- Review callout patterns
- Check fairness metrics (weekend/holiday distribution)
- Adjust configuration if needed

---

## Summary

The application is organized around your workflow:

**Scheduling**

1. **Import / Export** - Import data from Excel (first-time setup)
2. **Dashboard** - Your starting point; follow the Getting Started checklist on first use
3. **Schedule** - The main event; use "Generate Schedule" to auto-build, click issue badges for details
4. **Census** - Set daily patient census tier (Blue/Green/Yellow/Red) per shift — drives staffing requirements
5. **Schedule Variants** - Generate, compare Fairness Optimized and Cost Optimized, Apply the one you prefer

**Daily Management** 6. **Callouts** - Handle same-day absences 7. **Open Shifts** - Review and approve replacement candidates 8. **Leave** - Time-off requests (cancels assignments and shows Leave badge in grid when approved) 9. **Shift Swaps** - Shift trades 10. **PRN Availability** - PRN scheduling

**Configuration** 11. **Staff** - Who you're scheduling (click names for calendar view) 12. **Rules** - Scheduling constraints (Census Bands tab is editable inline) 13. **Units** - Department configuration 14. **Holidays** - Special days

**System** 15. **Audit Trail** - Complete change history

Navigate using the sidebar, and you'll find what you need!

---

[Next: Glossary →](./10-glossary.md)
