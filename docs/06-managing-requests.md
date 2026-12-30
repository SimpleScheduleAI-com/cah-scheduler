# Managing Requests

[← Back to Index](./README.md) | [← Previous: Scheduling Rules](./05-scheduling-rules.md) | [Next: Handling Callouts →](./07-handling-callouts.md)

---

## Types of Requests

Staff regularly submit requests that affect scheduling. There are three main types:

1. **Leave Requests** - "I need time off"
2. **Shift Swap Requests** - "I want to trade shifts with someone"
3. **PRN Availability** - "Here's when I can work" (PRN staff only)

---

## Leave Requests

### What Is a Leave Request?

A leave request is when staff asks for time off from work.

**Common scenarios:**

- "I want to take vacation February 10-15"
- "I need to be out for surgery next month"
- "I have a family emergency tomorrow"

### Types of Leave

| Leave Type              | Description                      | Typical Notice              |
| ----------------------- | -------------------------------- | --------------------------- |
| **Vacation**            | Planned time off for rest/travel | Weeks/months in advance     |
| **Sick**                | Illness, can't work              | Day of or day before        |
| **Maternity/Paternity** | New baby                         | Months in advance (usually) |
| **Medical**             | Surgery, treatment, recovery     | Weeks in advance            |
| **Personal**            | Personal matters (moving, etc.)  | Varies                      |
| **Bereavement**         | Death in family                  | Immediate                   |
| **Other**               | Anything else                    | Varies                      |

### The Leave Request Workflow

```
Staff Submits Request
        ↓
   Request is "Pending"
        ↓
Manager Reviews
        ↓
   ┌────┴────┐
   ↓         ↓
Approved   Denied
   ↓         ↓
Cannot be  Staff must
scheduled  work (or
those days resubmit)
```

Time off cannot be requested for dates that have already passed (a manager can
still record past leave), and a nurse cannot send a second request over dates
she already has a pending or approved request for.

### What Happens When Leave Is Approved?

When a manager approves leave, the system **automatically handles affected shifts**. What it does depends on the schedule the shift is in:

| Schedule     | What happens to her shifts on the leave days                                                                                                            |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Posted**   | She is taken off, and the app asks for a replacement as described below. If the shift is already over, she is taken off and no replacement is asked for |
| **Draft**    | She is taken off and the place shows as open. Nobody is told, because nobody has seen the draft. Generate again to fill the place                       |
| **Archived** | Her shifts stay as they were. Only an overtime mark can change                                                                                          |

A shift is over when it ends, not at midnight: for a night shift that is still running at 1 am, the app still asks for a replacement.

After you approve, a message says what was done, for example: "2 posted shifts were cancelled and cover requested; 1 shift was removed from the draft "ICU April" (fill it before posting)." When a published schedule or a newer draft covers those dates, the draft is not the real one, and the message says so instead: "...removed from the draft "ICU April", which is not counted on that date (a published schedule covers these dates), so there is nothing to fill."

Either all of this happens or none of it. If something goes wrong, the app says that nothing was changed, the request stays pending, and you can click Approve again.

If the leave takes a shift out of a week in which she was on overtime, the overtime marks on her other shifts are worked out again.

#### If Leave is Far in Advance (> 7 days)

The system finds replacement candidates automatically:

```
Leave Approved
      ↓
Find all shifts during leave dates
      ↓
For each shift:
  1. Search Float Pool staff
  2. Search PRN staff (who marked date as available)
  3. Search Regular staff for overtime
  4. Search the agency nurses on your staff list
  5. Offer to contact an outside agency (it says whom to ask for)
      ↓
Rank candidates by suitability
      ↓
Present the best candidates with reasons
      ↓
Manager approves one → Assignment created!
```

**What the manager sees:**

- Go to Coverage page (`/open-shifts`)
- See "Pending Approval" requests
- Click "Review" to see the first 3 candidates from your own staff. Under them, **Agency nurses on your staff list** shows the best agency nurse who can take the shift, if there is one. For a charge place she must be able to be charge nurse. **Show all** lists everybody, staff and agency nurses
- Each candidate card shows a **Pros / Cons** breakdown:
  - **Pros (green ✓):** float pool source, competency level, home unit match, reliability rating, charge-qualified (when the original nurse held the charge role)
  - **Cons (amber ✗):** overtime cost, weekend burden (≥ 3 weekends already worked this period), consecutive-day fatigue (≥ 4 consecutive days before this shift)
  - **Cons (red ✗):** "Not charge nurse qualified — will create hard rule violation" when the original nurse was charge and this candidate is not
- A **charge nurse warning banner** appears at the top of the dialog when the original nurse held the charge role and none of the candidates are charge-qualified (Level 4+)
- Click "Approve" on chosen candidate
- If none of them fits, click **Contact Agency**. This records that you asked an outside agency; nobody is assigned yet. The request stays in the Pending list as "Agency requested" until you assign somebody or cancel it
- Assignment is created automatically
- The rules are checked again when you click Approve. If the nurse can no longer take the shift, nothing is changed and the app gives the reason. If a colleague has already filled it, the app says who was assigned

**What the nurses are told:** every nurse who could cover the shift gets a message in the nurse app when it opens, and the nurse you choose and those who raised a hand get another when you decide. See [Messages to nurses](./09-using-the-app.md#messages-to-nurses).

#### If Leave is Last-Minute (≤ 7 days)

This is treated as a **callout** situation:

```
Leave Approved
      ↓
Find all shifts during leave dates
      ↓
Create callout records (urgent)
      ↓
Manager follows escalation sequence manually
```

The 7-day threshold can be configured per unit.

#### Summary

| Timing       | What Happens                          | Manager Action             |
| ------------ | ------------------------------------- | -------------------------- |
| > 7 days out | Auto-finds candidates, presents top 3 | Review & approve one       |
| ≤ 7 days out | Creates callout                       | Follow escalation manually |

### What Happens When Leave Is Denied?

1. **Denial reason required** — A written reason must be entered before the denial can be saved. This is not optional.
2. **Record is permanent** — The reason is stored on the leave record and written to the audit trail. It cannot be removed later.
3. **The nurse sees the reason** — It is on her Time off page under the denied request, and in the message she gets. Write it so that she can read it.
4. **Staff can resubmit** — If the denial was date-specific (e.g., "Too many people off that week"), staff may resubmit for different dates.

### Can a Decision Be Changed?

A denied request stays denied: for different dates, make a new request. An approved leave can be **cancelled**, for example when the nurse's plans change:

1. On the Leave page, open the **⋯** menu of the approved request, choose **Cancel leave** and write the reason. The nurse sees it.
2. The app looks at each shift the leave took the nurse off:
   - Nobody works in the place now: the nurse is back on the shift, and every open request for the place is closed. This is also so when somebody covered it earlier but was removed, called out or gave the shift away.
   - Somebody works in the place now: that person keeps it. The message names them.
   - The nurse took other work meanwhile, so a rule stands in the way: the nurse stays off, and the place stays on your list as a request for cover. If the person who covered it has left, that request opens again.
   - The shift is over: nothing changes.
3. A message tells you which shifts came back and which did not, and why. The nurse gets a message too.

The request then shows as "Cancelled". A decided request is kept as a record and cannot be deleted; an approved leave can only be cancelled. Swap requests that were denied because of the leave are not opened again.

### Who Can Approve Leave?

Typically:

- **Nurse Manager** - Day-to-day approvals
- **Director/CNO** - Extended leave, special circumstances

### Why Would Leave Be Denied?

- Too many people already off on those dates
- Critical coverage period (e.g., holiday season)
- Not enough notice given
- Leave balance insufficient

---

## Shift Swap Requests

### What Is a Shift Swap?

A shift swap is when two staff members trade shifts with each other.

**Example:**

> Maria is scheduled for Tuesday Day. She wants to go to her kid's school event.
> John is scheduled for Thursday Day. He'd rather work Tuesday.
> They swap: Maria works Thursday, John works Tuesday.

### Why Allow Swaps?

- **Flexibility** - Staff can handle unexpected life events
- **Retention** - Feeling of control over schedule
- **Coverage** - Hospital still has the shifts covered
- **Morale** - Employees help each other

### Both Nurses Must Agree

A swap between two nurses happens only when **both** agree. You cannot approve it before that.

- The nurse who asks agrees by asking.
- Her colleague gets a message and chooses **Accept** or **Decline** on her own page.
- If the colleague has no login and tells you in person, open the request with **Review** and click **"Record that Ann Lee agreed"**. The app asks once more: "Only do this if Ann Lee told you so." The change log shows that you recorded it. This does not approve the swap; you do that next.
- If you log a swap for two nurses yourself, tick **"Both Ann Lee and Bea Hill have agreed to this swap"** if they have. Without the tick the request waits, and both nurses are asked on their pages. Tick it only when both have really told you so: each nurse gets a message that you recorded it.
- If either nurse declines, the request is closed with the reason "Ann Lee declined the swap", and the other nurse is told. A nurse can still decline after saying yes, until you decide.
- The nurse who asked can take her request back with **Withdraw request** on her own page, until you decide. No shift changes, her colleague is told, and your table shows "Ann Lee withdrew the request". A request that is waiting cannot be edited: withdraw it and ask again.

An **open request** is different: nobody else is in it yet, so the nurse's own request is enough. When you log one in a nurse's name, she gets a message at once: "Your manager logged a request to give away your shift on Mon, Mar 1 (Day Shift, ICU). If you did not ask for this, tell your manager."

### The Swap Request Workflow

A swap request must name a shift that belongs to the person asking and is still assigned; a nurse cannot ask to swap another nurse's shift. Neither shift may have started, by the hospital's clock: a 7:00 shift can be swapped until 6:59. If a nurse cannot finish a shift that is under way, log a callout.

A nurse may ask several colleagues about the same shift, and may also have an open request for it. When you approve one, the app denies the others. Only an exact repeat is refused while the first is waiting: the same two shifts, or a second open request for the same shift. The app then says "This swap request is already waiting for a decision."

```
Manager logs swap request (Log Swap Request button)
        ↓
Specifies: Requesting staff + their shift
           Target staff + their shift (optional)
        ↓
Request waits until both nurses agree
        ↓
"Both agreed: ready for your decision"
        ↓
Manager Reviews → clicks "Approve"
        ↓
The app checks the safety rules and shows
who gets which shift
        ↓
   ┌─────────┴──────────┐
   ↓                    ↓
Rules pass          Rules violated
   ↓                    ↓
Shifts swapped      "Swap Cannot Be Approved"
automatically       dialog lists each issue —
                    swap is NOT performed
```

### What Does the System Check Automatically?

The same check runs four times: when the lists of colleagues and shifts are shown, when the request is sent, when a nurse says yes, and when you approve. So nurses are not offered a swap that you could not approve. If something changed after the request was made, the nurse who says yes is told why it is no longer possible, and both nurses get a message. You can then deny the request.

When you click "Approve" on a swap between two nurses, the app checks each nurse against the shift she would take, as if she had already given up her own. These are the same rules the app uses to fill a callout or an open shift:

| Check                    | What It Catches                                                                                           |
| ------------------------ | --------------------------------------------------------------------------------------------------------- |
| **Unit training**        | She is not trained for that unit                                                                          |
| **Role**                 | The two nurses have different roles (an RN shift needs an RN)                                             |
| **Charge nurse**         | The shift needs a charge nurse and she cannot be one                                                      |
| **ICU and ER level**     | In the ICU or ER: a Level 1 nurse (always), or a Level 2 nurse without a Level 4 or above RN              |
| **Level 1 nurse**        | In any other unit: she needs a Level 5 nurse on the shift                                                 |
| **Approved leave**       | She has approved leave on that date                                                                       |
| **PRN availability**     | She is PRN and did not offer that date                                                                    |
| **Overlap and rest**     | She works another shift at that time, or would have fewer than 10 hours of rest before or after           |
| **Too much work**        | She would pass 60 hours in 7 days, or work more than 5 days in a row                                      |
| **On-call limits**       | She would have more on-call shifts than allowed                                                           |
| **Already off or on it** | She called out that day, or she already has a record on that shift                                        |
| **Request out of date**  | One of the shifts now belongs to someone else, or was called out or cancelled, since the request was made |
| **Schedule replaced**    | One of the shifts is in a schedule you archived, or that another schedule replaced                        |
| **Shift has started**    | One of the shifts is under way. A swap is possible until the minute a shift starts                        |
| **Shift is over**        | One of the shifts has already ended. The schedule keeps who worked it                                     |

Shifts in other schedules count too, for example in another unit, and the reason names that schedule: "already working ICU Night Shift on Mon, Jan 4, in "ICU Jan"". Only real schedules count: the published one, or your newest draft with people in it. A shift in an archived draft, or in a draft you replaced, stops nobody. The same holds for callouts, open shifts and cover after a leave.

If any check fails, the window lists every reason. The swap is **not** made and the request stays Pending, so you can deny it or look into it.

If every check passes, the window says who takes which shift before you confirm. It may also show a note that does not stop you, for example that a nurse would work 48 hours that week, 8 of them overtime.

If the request is **out of date**, its schedule was replaced, or a shift has started or is over, deny it. The nurses can ask again with the shifts they have now.

When you approve a swap, the app denies every other waiting request for either of those two shifts, because the shifts have changed hands. The nurse who asked sees the reason on her swaps page: "Another swap for this shift was approved." Both nurses get a message that the request can no longer go ahead. The same happens when approved leave cancels one of the shifts, or when you remove a nurse from it. The reason is also in the swaps table, under the Denied status.

A request that was already approved or denied cannot be changed. Log a new one instead.

> **Note on overtime after a swap:** Overtime is not a hard block — a swap will still be approved even if one staff member ends up over 40 hours for the week. However, after approval the system recalculates the weekly hours of each staff member in the swap and updates the **OT** badge (red) on their assignments that week, in every unit's schedule they work in. If the swap pushes someone over 40 hours, the badge will appear so you can see it at a glance; if it brings someone back to 40 hours or less that week, the badge goes away. A trade of equal shifts in the same week changes nobody's hours, so it adds no badge.

### Example: Valid Swap

> **Before:**
>
> - Tuesday Day: Maria (RN, Level 4), John (RN, Level 3), others...
> - Thursday Day: Lisa (RN, Level 4), Tom (RN, Level 3), others...
>
> **Swap Request:** Maria ↔ Lisa
>
> **After:**
>
> - Tuesday Day: Lisa (RN, Level 4), John (RN, Level 3), others...
> - Thursday Day: Maria (RN, Level 4), Tom (RN, Level 3), others...
>
> **Result:** Both shifts still have a Level 4 nurse. System approves automatically!

### Example: Invalid Swap (Blocked)

> **Before:**
>
> - Tuesday Day: Maria (RN, Level 5, Charge), John (RN, Level 2), others...
> - Thursday Day: Sam (RN, Level 3), others...
>
> **Swap Request:** Maria ↔ Sam
>
> **What happens when you click Approve:**
>
> - System detects: Sam is Level 3 — charge nurse role requires Level 4+
> - System detects: John is Level 2 and would be left with no Level 4+ supervisor
> - "Swap Cannot Be Approved" dialog appears with both violations listed
> - Assignments are **unchanged**
>
> **Resolution:** Deny the request and explain why, or find a different swap partner.

### If the Schedule Is Generated Again

When you unpublish a schedule and generate it again, or put another saved option in its place, the shifts change. Swap requests that were still waiting are denied with the reason "The schedule was generated again" (or "Another option was applied to the schedule"), and both nurses are told. Requests you had already decided stay in the list with their dates and names.

### Open Requests

Sometimes staff cannot find a specific trade partner:

> "I need to give up my Tuesday shift. Can someone else cover it?"

Log this as an **open swap request** (leave the colleague blank). If you choose a colleague, you must also choose the shift she gives in return.

Nobody has taken the shift yet when you approve an open request. The window says so: the shift is one nurse short, and has no charge nurse if she was the charge nurse, until somebody takes it. When you approve it:

1. The shift is no longer theirs: it leaves the grid and their hours, and their calendar says "Given away"
2. A **Coverage Request** is automatically created for that shift — it appears on the Coverage page exactly like a leave or callout replacement request
3. Use the Coverage page to find a replacement through the normal escalation workflow
4. Nurses who could cover it are told that it is open. When you fill or cancel it, that notice goes away, and the nurse you chose and those who raised a hand are told

---

## PRN Availability

### What Is PRN Availability?

PRN (per diem) staff aren't scheduled automatically. They must tell us when they're available to work.

**Think of it as:** "Here are the days I'm willing and able to work."

### Why Is This Required?

PRN staff have no obligation to work. They work "as needed" when it suits them. But we can only count on them if we know when they're available.

**Without availability submission:**

- We can't schedule them
- They might miss out on shifts
- We might be understaffed

### The Availability Workflow

```
New Schedule Period Opens
(e.g., March 1 - April 15)
        ↓
PRN Staff Notified
"Submit your availability by Feb 15"
        ↓
PRN Staff Submit
"I can work March 3, 5, 10, 12, 15..."
        ↓
Manager Creates Schedule
Only assigns PRN to dates they marked available
        ↓
Schedule Published
PRN staff see their assignments
```

### What PRN Staff Submit

For each schedule period:

- **List of available dates** - "I can work March 3, 5, 10..."
- **Notes (optional)** - "Prefer day shifts" or "Available after 3pm only"

### Viewing Availability (Manager Side)

Managers can see:

- Which PRN staff have submitted availability
- Which PRN staff have NOT submitted (need a reminder?)
- A calendar view of who's available when

### Changing Availability Later

- A PRN nurse changes her days on her own **Availability** page. A manager can do it for her with **Record availability**.
- Saving replaces the days she had marked before.
- **A day she is already scheduled to work cannot be removed.** The app names the days and saves nothing. This counts draft schedules too. Take her off those shifts first, then change the days.
- After such a message the scheduled days are marked again in the calendar and the other changes are kept, so saving once more goes through.

### Example Scenario

> **Schedule Period:** March 1 - April 15 (6 weeks)
>
> **PRN Staff:**
>
> - Tom: Available 12 days
> - Sarah: Available 8 days
> - Mike: Has not submitted!
>
> **Manager Action:**
>
> 1. Remind Mike to submit
> 2. Build schedule using Tom and Sarah's availability
> 3. If Mike never submits, he gets no shifts

---

## Managing Requests in the App

### Leave Management Page (`/leave`)

**What you see:**

- List of all leave requests, filtered by All / Pending / Approved / Denied
- Staff name and role, leave type, dates with the number of days, reason, submission date (on wide screens), and status
- One button on every row, and a **⋯** menu with the other things you can do and the **History** of the request
- A reason longer than three lines is cut: click it to read it all

**What you can do:**

- **Create** a new leave request on behalf of staff
- **Approve** pending requests — coverage workflow triggers automatically
- **Cancel** an approved leave (**⋯** menu), with a reason: the nurse goes back on the shifts that are still empty
- **Deny** pending requests (**⋯** menu) — a dialog opens requiring a written denial reason before the denial can be confirmed; the reason is saved to the record and the audit trail
- **View** any request (pending, approved, or denied) to see the complete detail: submission time, approval/denial timestamp, approver name, denial reason, and full notes

**Why denial reasons are required:**
A written reason protects the hospital from fairness disputes. Staff have a right to know why their request was turned down, and the reason becomes part of the permanent audit trail.

### Shift Swaps Page (`/swaps`)

**What you see:**

- List of all swap requests with requesting staff, their shift, target staff, and target shift
- Where each request stands: "Waiting for Ann Lee to agree", "Both agreed: ready for your decision", "Ann Lee declined", "Ann Lee withdrew the request", Approved or Denied, and why it was denied. The line at the top counts how many are ready for you and how many wait for a nurse

**What you can do:**

- **Log Swap Request** — click the button in the top-right to open the creation dialog:
  1. Select the requesting staff member and the shift they want to give up
  2. Select a colleague and the shift given in return (the list shows only people with the same role who are trained for the unit, and only shifts that can be swapped without breaking a rule), or leave the colleague blank for an open request
  3. Tick that both nurses have agreed, if they have. If not, both are asked on their phones and the request comes to you when both have agreed. For a nurse with no sign-in, record the yes yourself with **Review**
  4. Add optional notes and click **Submit Request**. If the app refuses it, the window stays open and says why
- **Approve** pending swaps: the app checks the safety rules, then shows who gets which shift, or why the swap cannot be made. It works once both nurses have agreed
- **"Cannot go ahead"**: a shift of the swap has started or is over, is no longer that nurse's, or is in a schedule that was archived or replaced. The row says why, and you can only deny it; the nurse who asked can withdraw it. It is in no count
- **Review** a swap that waits for a nurse: see whose answer is missing and whether the rules allow the swap, and record that a nurse agreed if she told you so
- **Deny** pending swaps (**⋯** menu): a window asks you to confirm, and you can give a reason. Both nurses are told in the app, with your reason; the window names a nurse who has no sign-in, whom you have to tell yourself. The request stays on file with Denied status
- Filter by status (All / Pending / Approved / Denied)

### PRN Availability Page (`/availability`)

**What you see:**

- List of PRN staff
- Who has submitted availability
- Who is missing (hasn't submitted)
- Available dates for each person

**What you can do:**

- View the availability calendar
- Identify who needs reminders
- Plan coverage based on availability

---

## Best Practices

### For Leave Requests

1. **Set clear deadlines** - "Vacation requests due 2 weeks in advance"
2. **First-come, first-served** - Encourages early planning
3. **Holiday blackout periods** - Communicate when leave is restricted
4. **Approval timeframes** - "You'll hear back within 48 hours"

### For Shift Swaps

1. **Allow reasonable swaps** - Don't be too restrictive
2. **Check all rules** - Use the system's validation
3. **Document denials** - Explain why so staff understands
4. **Encourage direct swaps** - Staff should find their own trades first

### For PRN Availability

1. **Send reminders** - "Availability due in 3 days!"
2. **Set deadlines** - "Submit by the 15th of the prior month"
3. **Reward reliability** - PRN who submit on time get first pick
4. **Follow up** - Contact staff who don't submit

---

## Summary

Request management is a key part of scheduling:

**Leave Requests:**

- Staff request time off
- Manager approves or denies
- Approved leave blocks scheduling

**Shift Swaps:**

- Staff trade shifts with each other
- Manager ensures swap is safe
- Both nurses must agree

**PRN Availability:**

- PRN staff submit when they can work
- Scheduler only uses available dates
- No submission = no shifts

The application provides dedicated pages for managing all three types of requests, keeping everything organized and auditable.

---

[Next: Handling Callouts →](./07-handling-callouts.md)

---

_Last Updated: March 2026 — v1.7.21_
