# Changelog

All notable changes to the CAH Scheduler project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).

---

## [1.41.10] - 2026-12-27

What the founder's own check of 1.41.9 found, and a clean-up of unused code. No rule, weight, threshold or order of
choice in the schedule builder changed: the same data gives the same schedule (same result in six runs before and
after). No database change. The sample hospital is different (43 staff), so a fresh import gives other schedules than
before.

### Fixed

- **Generate on a long schedule looked stuck, and the bar never showed.** The run gave the server no time to answer
  anything else, so the move to Schedule Variants and its progress requests waited until the run was over. The run now
  pauses for real between its steps. One press of Generate opens Schedule Variants first; the bar reads "Building
  schedule 3 of 15" with the seconds so far, comes back after a reload, and shows when the page is opened from the
  sidebar during a run. Options from the last run are marked and cannot be applied while new ones are built, and a
  message says when the new ones are ready.
- **Too much text on the two option cards.** Each card has six lines. The rest is under "More detail" with headings
  (weekends in this schedule, weekends over six months, holidays, per-diem nurses, what was looked back at) and the
  nurses under each. The Cost card's reasons are a short list with one figure for each option.
- **No agency nurse was offered for an open shift.** The agency nurses on the staff list who pass the place check are
  named on Open Shifts, for a charge place those who can be charge, below staff. The Callouts window always shows the
  best agency nurse under the staff who can take the shift. An agency nurse no longer gets the "rotating the ask" note
  or its penalty.
- **Practice mode would not start on a schedule beginning more than 6 days ahead.** It starts on any published schedule
  with shifts ahead; when no shift is inside the callout threshold, the callout example is a nurse who called in sick.
  The swap it offers passes the same check as Approve. Each banner says what to do until that step is done. "Remove my
  practice entries" puts back the nurses, charge marks, overtime marks, holiday credit and the approved swap, and says
  so; it names what it could not put back, such as a census tier left raised. Practice entries send nurses no messages
  and are not offered to them.
- **The schedule's Excel file could not be read:** columns are now as wide as their text.
- **The grid's scroll bar covered the Night cover row,** and the Hours column was cut off on a narrower window. The
  Hours column now stays in view.
- Text cut off in the Audit, Census and other lists; dates in another year now show the year.

### Changed

- **The sample hospital has 43 staff** (was 46). A first 4-week schedule shows both options in Med-Surg and in ICU, and
  Fairness Optimized has no regular nurse over the weekend limit. The test roster and the short-staffed sample are as
  before.
- **Leave list:** column headings sort.
- **Cards:** a "Per-diem nurses" list with shifts and days offered; "Unmet preferences: none besides weekend days off".
- New Schedule: the example name follows today's date.

### Removed

- 14 unused screen parts and type files, the stale `drizzle/` folder with the `db:generate` and `db:migrate` commands,
  `FEATURES.md`, five starter images, a one-off script, and five unused packages.
- The two superseded rule files (`overtime-cost`, `weekend-fairness`), which nothing registered or used.
- Import and demo reset clear the tables through one function, with a test over every table; a test holds the import's
  and the sample data's default rules together.

### Known

- While a run goes, other requests are answered. An edit to staff or census made during a run can reach its later
  builds.
- During practice the real schedule is changed until the entries are removed.

### Files

- New: `lib/scenarios/replace-confirmed.ts`, `per-diem-use.ts`, `components/scenarios/option-detail.tsx`,
  `lib/leave/leave-order.ts`, `lib/callout/log-callout.ts`, `lib/onboarding/practice-start.ts`, `practice-records.ts`,
  `practice-remove.ts`, `lib/schedules/example-name.ts`, `lib/db/clear-all-data.ts`
- `engine/scheduler/group.ts`, `runner.ts` (pauses only), `coverage/find-candidates.ts`, `visible-candidates.ts`,
  `scoring.ts`, `scenarios/variant-wording.ts`, `demo/sample-hospital.ts`, `api/practice-examples`, `api/import`,
  `api/schedules/[id]/export`, `api/scenarios/generate/status`. Pages: Schedule, Schedule Variants, Open Shifts,
  Callouts, Leave, Swaps, Dashboard, Audit, Census
- Tests: 12 new files, among them `integration/run-is-visible`, `integration/demo-sample-two-options`,
  `onboarding/practice-round-trip`, `coverage/agency-candidates`, `rules/default-rules-agree`
- Documents: `RULES_SPECIFICATION.md` (1.32.8), `docs/06`, `07`, `09`, `11`, `ARCHITECTURE`, `DECISIONS`,
  `KNOWN-TRAPS`, `DEMO-SETUP`

---

## [1.41.9] - 2026-12-27

What a second browser walk found in the windows of 1.41.8. No rule, weight, threshold or order of choice changed, every
generated or applied schedule comes out the same, and no database change.

### Fixed

- **"Generate this schedule again?" was cut off at the right:** the ends of its lines and of the button "Generate again".
  Its three buttons need more width than the window had, since they were added in 1.38.0. The window is wider, and in
  every window the text now keeps to the window's width and buttons that do not fit go to a second line.
- **The windows before Generate, "Generate all units" and Apply** showed the requests they close as the end of one long
  paragraph. The requests now have their own paragraph, and so has each sentence about nurses who called out.
- **Apply: a nurse who called out and is on another shift the same day.** The window said only that the option does not
  put the nurse back on that shift. It now adds, for example, "it has Laura Peterson on the day shift that day instead."

### Files

- New: `src/components/schedule/closes-requests.tsx`
- `ui/dialog.tsx`, `replace-draft-dialog.tsx`, `generate-all-dialog.tsx`, `apply-extra-hours-dialog.tsx`,
  `generate-all-confirm.ts`, `waiting-requests.ts`. Page: Schedule Variants
- Tests: `scenarios/generate-all-confirm`, `replace-keeps-history`, `variants-page-run`, `schedules/one-press-generate`
- Documents: `docs/09`, `docs/ARCHITECTURE.md`

---

## [1.41.8] - 2026-12-26

What a browser walk of 1.41.7 found, made true. No rule, weight, threshold or order of choice changed, every generated or
applied schedule comes out the same, what is closed and who is told is as before, and no database change.

### Fixed

- **Open Shifts: a published shift that needs cover was easy to miss.** It was a line of small text under "0 open shift
  requests still need a nurse". It is now a yellow warning straight under the number: "1 shift in a published schedule
  still needs cover and is not on this page.", with the button "See To do". The empty list says so too. The number counts
  what it counted.
- **The line for a draft** left out the shifts that have a request on the page, so it said 1 where the schedule showed 2.
  It now says "1 other shift with an open place, besides 1 shift with a request on this page".
- **A nurse who raised a hand was told "no longer needs cover" about a shift that was still short.** When the schedule is
  written again (option applied, generated again, all units), or the manager cancels the request, the message is now
  "Open shift request closed" with that reason. "No longer needs cover" is kept for a nurse who works the shift again. The
  windows before Apply and Generate say the same.
- **Apply can put a nurse who called out back on the shift, and now says so first.** The window names up to three nurses
  who called out and says for each whether this option puts them back. The windows before a run say that the new schedule
  does not know about the callout. What Apply and a run do is unchanged.
- **Dashboard, one unit chosen:** "Nothing on your To do list for ICU", since other units may have something on theirs.
- **"You can reopen this anytime from the ? button"** did nothing after the first publish, or for a dismissed card from
  another page (both also before 1.41.7). The steps now show, with true ticks, until they are dismissed.

### Files

- New: `src/lib/onboarding/reopen-steps.ts`
- `not-listed.ts`, `not-listed-load.ts`, `notify.ts`, `waiting-requests.ts`, `generate-all-confirm.ts`,
  `replace-assignments.ts`, `cancel-leave.ts`, `cancel-open-shifts.ts`, `sidebar.tsx`. Routes: `callouts/[id]`,
  `open-shifts/[id]`, `schedules/[id]/assignments`. Pages: Dashboard, Open Shifts, Schedule Variants
- Tests: new `integration/generate-after-callout`; `queue/open-shifts-number`, `schedules/live-line`,
  `schedules/one-press-generate`, `scenarios/generate-all-confirm`, `replace-keeps-history`, `variants-page-run`,
  `notifications/composers`, `open-shift-outcome`, `integration/all-units-stopped`
- Documents: `docs/09`, `11`, `docs/ARCHITECTURE.md`

---

## [1.41.7] - 2026-12-26

Three lines the founder asked to correct: the Dashboard said "Your schedule is live." with only drafts left, Open Shifts
said no shift was without a nurse when some were, and applying an option closed waiting requests without a word. No rule,
weight, threshold or order of choice changed, every generated or applied schedule comes out the same, what is closed and
who is told is as before, and no database change.

### Fixed

- **Dashboard: "Your schedule is live."** It was shown for good after the first publish. Now the line goes by the
  schedules on screen, for the unit chosen: "Med-Surg is live. ICU is not live: "ICU Jan" is a draft, not published."
  Live means published and covering today.
- **The same on the rest of the Dashboard.** "All Clear" is not shown while a unit has only a draft or no schedule: the
  next step is ("Next: review and publish "Med-Surg Jan""). The last steps of "Getting Started" are ticked only while a
  schedule is generated, and published. A draft that ends soon is no longer called the current schedule. Practice mode
  cannot be started while nothing is published (it was refused after the press). The window after the first publish says
  "published", since the schedule may start later.
- **Open Shifts: "0 shifts still without a nurse".** The number counts open shift requests, and now says so: "0 open
  shift requests still need a nurse", with "Counts only the requests on this page, not gaps in a draft schedule." A line
  names what has no request here: shifts in published schedules with a callout or an open place, with a link to To do, and
  each draft with open places, with a link to it. While the list is loading, or could not be read, no zero is shown.
- **Applying an option closes the requests waiting on the schedule, and now says so first:** how many, of which kind, and
  which nurses are told. The windows that ask for a reason, or name nurses past contract hours, have the same line. With
  nothing waiting there is no extra window. When the app cannot find out, it applies nothing and says so.
- **One sentence for Generate, "Generate all units" and Apply.** It said "Any nurse waiting for an answer is told" even
  when nobody was. A message goes to the nurses in a waiting swap and to those who raised a hand; nobody gets one about a
  callout. A draft with nobody on it but a request waiting on it is now asked about too.
- **"Applied. This schedule now has N compliance issues"** counted open gaps. They are now said apart: "1 compliance
  issue and 2 open gaps".

### Files

- New: `src/lib/schedules/live-line.ts`, `src/lib/coverage/not-listed.ts`, `not-listed-load.ts`,
  `src/app/api/open-shifts/not-listed/route.ts` (only reads)
- `waiting-requests.ts`, `generate-all-confirm.ts`, `variants.ts`, `ended-notice.ts`, `guide.ts`, `text/count.ts`,
  `replace-draft-dialog.tsx`, `apply-extra-hours-dialog.tsx`, `celebration-modal.tsx`. Routes: `scenarios/[id]`,
  `scenarios/generate/group`, `schedules/[id]`. Pages: Dashboard, Open Shifts, Schedule Variants, Schedule
- Tests: new `schedules/live-line` (each state, and the page) and `queue/open-shifts-number` (against the To do list, that
  it writes nothing, and the page); `scenarios/generate-all-confirm`, `replace-keeps-history`, `variants-page-run`,
  `variants`, `apply-respects-leave`, `apply-recheck-error`, `onboarding/guide`, `schedules/one-press-generate`,
  `integration/all-units-stopped`
- Documents: `docs/09`, `11`, `docs/ARCHITECTURE.md`

---

## [1.41.6] - 2026-12-26

Two points from an outside review of 1.41.5: words beside a locked Publish button, and a test that looked at too few
cases. No rule, weight, threshold or order of choice changed, what may be published is as before, every generated
schedule comes out the same, and no database change.

### Fixed

- **Under a locked Publish button the page gave advice about the wrong problem.** With one nurse not trained for the unit
  and one shift short, it said "1 issue must be fixed first" and then how to cover the short shift. Covering it does not
  open the lock. Now it says: "1 issue must be fixed first: see "Still to fix" under the grid" and "The open gap does not
  stop publishing: fill it too, or publish with a recorded reason once the issue is fixed." How to cover a shift is said
  only when open gaps are all there is.
- **The window of a shift** says the same. It also offered "Fill it, or publish with a recorded reason" while an issue on
  another shift locked Publish; now it says that issue comes first.

### Tests

- **Weekends over six months is checked on twelve seeds, not three.** Eleven keep the limit of 2.75 weekends on the third
  schedule. Seed 6 does not: 3.65, since 1.37.5. It is written down as the one known exception and may not get worse. The
  average (at most 2.70) and the worst case are held too. No limit for seeds 1 to 3 changed.

### Corrected

- In the entry of 1.37.5 below: what the decision did to the weekends over six months.

### Files

- `src/lib/schedules/publish-wording.ts`, `src/components/schedule/shift-violations-modal.tsx`. Page: Schedule
- Tests: `schedules/publish-wording` (a table of every combination; and that no rule about a shift short of people locks
  Publish), `schedules/must-fix`, `integration/weekends-over-six-months`
- Documents: `RULES_SPECIFICATION.md` (1.32.6), `docs/05`, `09`, `11`, `docs/DECISIONS.md`, `docs/KNOWN-TRAPS.md` (the
  order of the staff rows in the database)

---

## [1.41.5] - 2026-12-26

Version 1.41.4 gave an applied option its flags "Shifts outside the home unit" back. A review found the same mark still
wrong on shifts changed by hand: an ICU nurse put on a Med-Surg shift through an open shift or the shift window was stored
as working at home, and after a swap the nurse who took the shift was shown as "floated from ICU" when it was the other
nurse who had been. Now the mark is worked out for the nurse who holds the shift, each time a shift gets a nurse. So the
flag and the "Float" label can appear, or go away, after a change by hand. It is a fairness flag: no dollar figure, no
hard rule and no question at Publish depends on it. No rule, weight, threshold or order of choice changed, who may take
which shift is as before, every generated schedule comes out the same, and no database change.

### Fixed

- **An open shift approved or filled, a nurse added in the shift window, and a swap** store whether the shift is outside
  the home unit of the nurse who now works it. For a swap, that is worked out for both nurses.
- **A callout filled by a nurse whose home unit is typed differently from the unit's name** ("icu", or a name that is no
  unit) is marked as Generate and Apply would mark it.
- **The line on a per-diem nurse with many weekends** says how many weekends of the run are in this schedule whenever
  the other number in the sentence is not the run's: "3 weekends in a row, Feb 21 to Mar 8, 1 of them in this schedule,
  earlier schedules counted, and 3 of the 4 weekends in this schedule." Before, the 3 of 4 could be read as the run's.

### What stays as it was

- Shifts changed by hand before this version keep the mark they have. Nothing repairs them. Taking the nurse off the
  shift and adding the same nurse again sets it; Generate and Apply set it for the whole schedule, but they replace the
  changes made by hand and need a draft.

### Corrected

- In the entry of 1.41.4 below: which schedules get their flags back, what the test compares, and when the line on a
  per-diem nurse says how many weekends of a run are in this schedule. The same in `docs/11` and `docs/KNOWN-TRAPS.md`.

### Files

- New: `src/lib/staffing/home-mark.ts` (`homeMark`). `replaced-record.ts` (`putOnShift`, `putOnShiftAgain`, `handOver`),
  `replace-assignments.ts`, `runner.ts`, `unit-qualification.ts` (comment), `variant-wording.ts`, `seed-core.ts` (the same
  data). Routes: `scenarios/[id]`, `callouts/[id]`, `schedules/[id]/assignments`
- Tests: new `staffing/outside-home-unit-mark` (each way a nurse is put on a shift) and `staffing/outside-home-unit-guard`
  (fails when new code writes who holds a shift without the mark); `history/per-diem-weekends`,
  `integration/apply-gives-same-schedule` (also the source, the times and the empty fields of each row)
- Documents: `RULES_SPECIFICATION.md` (1.32.5), `docs/05`, `11`, `docs/KNOWN-TRAPS.md`

---

## [1.41.4] - 2026-12-26

Applying an option lost some fairness flags. On the short-staffed sample the schedule page said 15 flags after Generate,
2 of them "Shifts outside the home unit"; after applying Cost Optimized and then Fairness Optimized again, the same
schedule said 13 and that row was gone. An option stores who works which shift, not who is outside the home unit, and
Apply did not work that out, so every nurse was written as working at home. It has been so since options could be applied
(February 2026). Who works when, the dollars, overtime, hours and every hard rule were right all along. No rule, weight,
threshold or order of choice changed, every generated schedule comes out the same, and no database change.

### Fixed

- **An applied option has all its flags.** Generate, Apply and filling a callout now ask one function whether a shift is
  outside the nurse's home unit. Applied Cost Optimized schedules can show more flags than before for the same reason: the
  flags were missing there too. The "float" label on the nurse's own page and in the staff calendar is back as well.
  A draft applied with an earlier version gets its flags back when it is generated again, or when an option is applied:
  the option in use has no Apply button, so apply the other one and then this one again. A published schedule keeps the
  missing flags, because Generate and Apply are refused unless it is unpublished first. (Corrected in 1.41.5: this said
  only "when an option is applied again".)

### Added

- **A short line above the grid, seen before Publish:** "Worth a look before you publish: Natalie Price (per diem) works 5
  weekends in a row. Read more". It leads to the full sentence, which is far down the page. It is information: not a flag,
  not counted, and publishing does not ask about it. Not printed.

### Changed

- **A per-diem nurse's run that goes on into the next schedule** says how many of its weekends are in this one: "5 weekends
  in a row, Jan 23 to Feb 21, 1 of them in this schedule, the schedule that follows ("Med-Surg Jan25") counted." The same
  words on the cards and the schedule page. (Corrected in 1.41.5: in this version it was left out when the nurse was also
  over the number of weekends for the period; the sentence then gave only all the weekends worked in the schedule.)

### Files

- `unit-qualification.ts` (`floatMark`), `greedy.ts`, `repair.ts`, `local-search.ts`; routes: `scenarios/[id]`,
  `callouts/[id]`, `schedules/[id]`
- `worth-a-look.ts`, `worth-a-look-notes.tsx`, `variant-wording.ts`, `per-diem-weekends.ts`. Page: Schedule
- Tests: `integration/apply-gives-same-schedule` (the stored rows without ids, times and source, and what the pages get,
  as generated and as applied again; corrected in 1.41.5, it said "every stored field and page"),
  `schedules/worth-a-look`, `history/per-diem-weekends`, `integration/demo-weekend-lines` (its record of the demo path's
  schedules is unchanged)
- Documents: `RULES_SPECIFICATION.md` (1.32.4), `docs/09`, `11`, `docs/DECISIONS.md`, `docs/KNOWN-TRAPS.md`

---

## [1.41.3] - 2026-12-26

A per-diem nurse who works many weekends was named on the cards and the Leader page, but not on the schedule page,
where the manager publishes, and the line read like a general note. The founder decided that the app does not limit a
per-diem nurse's weekends, only shows them. So the line is now on the schedule page and starts with the nurse's name.
Wording and display only: no rule, weight, threshold or order of choice changed, every schedule comes out the same, and
no database change.

### Added

- **The schedule page names a per-diem nurse with many weekends,** in the box "Weekends in a row" under the grid. It
  counts as the cards do: earlier schedules, and a later one when it exists. It is information, not a flag, and does
  not stop publishing. Like the other notes under the grid, it is not printed.

### Changed

- **The words of that line, the same on the cards, the schedule page and the Leader page:** "Natalie Price (per diem)
  works 5 weekends in a row, Jan 23 to Feb 21, earlier schedules counted, and 4 of the 4 weekends in this schedule.
  These are days the nurse offered; the app does not limit a per-diem nurse's weekends." One sentence per nurse; the
  last sentence comes once.
- **"Holidays worked per regular nurse"** on the cards, the schedule page and the Leader page. It said "per nurse", but
  only regular nurses are counted.

### Files

- `variant-wording.ts`, `per-diem-weekends.ts` (the dates of the run), `runs-into-next.ts`, `schedule-fairness.ts`,
  `leader-table.tsx`
- Page: Schedule. Route: `schedules/[id]`
- Tests: `history/per-diem-weekends`, `integration/demo-weekend-lines` (its record of the demo path's schedules is
  unchanged), `scenarios/runs-into-next-pages`, `leader/leader-table`, `scheduler/holidays-twelve-months`
- Documents: `RULES_SPECIFICATION.md` (1.32.3), `docs/05`, `09`, `11`, `docs/DECISIONS.md`

---

## [1.41.2] - 2026-12-25

Lines about weekends read as if nobody worked too many, while on the short-staffed sample a per-diem nurse, Natalie
Price, works five weekends in a row. Per-diem nurses work only days they offered, the generator does not limit their
weekends, and those lines count regular nurses only. Now they say so, and such a per-diem nurse is named. Wording only:
no rule, weight, threshold or order of choice changed, every schedule comes out the same, and no database change.

### Added

- **A line that names per-diem nurses with many weekends,** on both cards and the Leader page: "Per-diem nurses work
  the days they offered: Natalie Price works 5 weekends in a row, earlier schedules counted, and 4 of the 4 weekends in
  this period." It appears when one works more weekends, in a row or in the period, than the unit allows a regular
  nurse. Earlier schedules count as they do for regular nurses; the cards also count a schedule that follows. It is
  information, not a flag: no score, count, order or pick reads it.

### Changed

- **Lines that count weekends say "regular nurse":** "Weekends worked per regular nurse: 1 to 2", the two rows of the
  Leader page and its printout, "Less fair because", and "so that no regular nurse works more than 2 of 4 weekends".
- **Analytics, Weekend Distribution:** a nurse the limit is not for (per-diem, agency, weekend-exempt) has a gray bar,
  and the legend says what each colour means, with the limit. Before, such a bar was blue at and over the limit, against
  the legend.
- **The reasons a shift past contract stays with the regular nurse** list the one that was missing: a weekend shift for
  a weekend-exempt nurse.
- **"Made with a later schedule in view"** now says that the options were compared with its weekends counted. "Its
  weekends were counted" was not true of a schedule from a build made without them.

### Corrected

- Sentences the review of 1.41.1 found false or overstated, in the entries of 1.41.0 and 1.41.1 below, in
  `RULES_SPECIFICATION.md` and in `docs/11`: that nobody gets too many weekends in a row, that a schedule beside a
  changed one moves only "a little", and what the weekend check of a per-diem nurse judges.
- A test in `later-weekends-counted` was named for more than it guards.

### Files

- New: `src/lib/scenarios/per-diem-weekends.ts`, `src/lib/scenarios/weekend-bars.ts`
- `variant-wording.ts`, `runs-into-next.ts`, `schedule-fairness.ts`, `leader-summary.ts`, `leader-table.tsx`
- Pages: Schedule Variants, Analytics. Routes: `scenarios`, `analytics`
- Tests: new `history/per-diem-weekends`, `integration/demo-weekend-lines` (the schedules of the demo path are those of
  1.41.1); `cost/dashboard-analytics-cost`, `leader/leader-table`, `scenarios/runs-into-next-pages`; changed wording:
  `scenarios/variant-wording`, `scenarios/past-contract-wording`, `schedules/weekend-share-note`,
  `scheduler/weekend-six-months`, `integration/later-schedule-exists`, `integration/later-weekends-counted`,
  `integration/weekends-over-six-months`
- Documents: `RULES_SPECIFICATION.md` (1.32.2), `docs/05`, `09`, `11`, `docs/DECISIONS.md`, `KNOWN-TRAPS.md`

---

## [1.41.1] - 2026-12-25

The step of 1.41.0, which gives shifts past contract to per-diem nurses, looked only at regular nurses. It gave
per-diem nurses long runs of weekends, on the short-staffed sample too: Natalie Price worked three weekends in a row
on a unit that allows two, and no card said so. It could also take a week of the giving nurse below contract. The
step now does neither, and card lines that misled are reworded. (Corrected in 1.41.2: "Both are fixed" was true of the
shifts this step moves only. The builds still schedule a per-diem nurse on every weekend offered; the screens name
that nurse from 1.41.2.) No rule, weight, threshold or step of the fairness order changed,
and no database change.

### Fixed

- **A per-diem nurse gets no weekend too many by this step** ("by this step" added in 1.41.2). A shift past contract is not given to a per-diem nurse when that
  makes more weekends than the unit allows, in the schedule or in a row, counting the schedules before and after. A
  single Saturday or Sunday is still allowed for them: one who offers only Sundays can never work both days.
- **No week below contract.** A shift is not taken from a nurse whose week would then hold fewer hours than the
  weekly contract. It is the check every trade has made since 1.37.5.
- **Whose turn it is.** A per-diem nurse of this unit goes before one from another unit who is trained for this one;
  for a weekend shift the one with the fewest weekends goes first; then the one with the fewest hours.
- **When nobody can take the shift,** the regular nurse keeps it, and the card names that nurse and lists every
  reason that can apply, among them too many weekends and a night straight into a day.

### Changed

- **"Weekends in a row" and "Weekends worked"** say "no regular nurse over 2", because only regular nurses are counted.
- **"Also: 6 shifts past a nurse's contract hours for a single week where Fairness Optimized has 2"** says what it
  counts; before, "with extra hours above contract", beside a line saying nobody is past contract. The schedule page's
  flag is now "Hours above contract in a single week".
- **Cost Optimized says why it is cheaper** when it gives a nurse such hours: "a per-diem hour costs more than the
  nurse's own". Only when the rates on file say so, and no rate is shown. "When is Cost Optimized offered?" names the case.
- **A later schedule that was counted is named on the cards:** "Made with a later schedule in view: Med-Surg Jan25
  (draft)." It is why the same dates can come out different once a later schedule exists.

### Measured

- Short-staffed sample (Med-Surg, eight schedules), against 1.40.2: hours past contract 420, now 0; per-diem hours 708,
  now 1,128; $108 to $396 more each, $1,809 in all. The normal sample is unchanged.
- 128 schedules, 627 shifts moved: no regular nurse has a longer run of weekends by the step, no per-diem nurse goes
  past the unit's limits by it, and no week is taken below contract. With 1.41.0 one of these happened in 60 of the 128.

### Known limits

- On crowded rosters more hours stay past contract than in 1.41.0, for the reasons above; the card names the nurses.
- A schedule made beside a changed one can come out fairer or less fair than in 1.40.2, on the sample too: of the
  128, 34 fairer, 73 the same, 21 less fair (one of the 48 of the short-staffed sample). The largest changes the
  review looked at: a regular nurse's run of weekends from 3 to 6 on a crowded test roster, and a per-diem nurse's
  from 2 to 5 on the sample (corrected in 1.41.2; "a little" was written first).

### Files

- `past-contract.ts`, `weekend-limit.ts` (`newWeekendOver`, shared), `runner.ts`, `weekends-worked.ts`,
  `later-weekends.ts`, `fairness-order.ts` (two stored fields), `variant-wording.ts`, `flag-names.ts`
- Page: Schedule Variants
- Tests: new helper `integration/per-diem-load`; `scheduler/past-contract`, `integration/per-diem-before-past-contract`,
  `integration/later-weekends-counted`, `integration/icu-chain-harness`, `integration/later-schedule-exists`,
  `scenarios/past-contract-wording`, `scenarios/variant-wording`; changed wording: `scenarios/runs-into-next-pages`,
  `history/look-back-only`, `leader/leader-summary`, `schedules/flag-names`, `integration/short-staffed-sample`,
  `integration/history-across-schedules`
- Documents: `RULES_SPECIFICATION.md` (1.32.1), `docs/05`, `11`, `docs/DECISIONS.md`, `KNOWN-TRAPS.md`

---

## [1.41.0] - 2026-12-25

On Fairness Optimized a full-time or part-time nurse works past contract hours only where no per-diem nurse can
take the shift. Before, the short-staffed sample gave a part-time nurse 144 hours on a contract of 96 while
per-diem nurses had offered those days. Hours above contract are a nurse's to volunteer for, and the app has no
record of who wants them (the founder's decision). An order of choice, not a hard rule: no rule, weight, threshold
or step of the fairness order changed, and no database change.

### Added

- **A per-diem nurse goes first.** After the fairest schedule is picked, each shift a per-diem nurse can take from
  a regular nurse past contract is given to one: same role, a date that nurse offered, every hard rule, at most 40
  hours that week. A move that makes cover, a regular nurse's overtime, preferences or weekends, or the spread of
  holidays worse is not made (corrected in 1.41.1: the per-diem nurse's weekends were not looked at). Never to agency or another regular nurse, and nobody goes below contract, counting the hours in all units.
- **Fairness Optimized names who is still past contract,** and says that no per-diem nurse could take the shifts.
- **Cost Optimized names whom it gives more hours past contract,** with the hours on both cards. The Apply window
  and the change log say it too. No reason is asked for it.

### Changed

- **The saving on Cost Optimized** is counted against Fairness Optimized as shown, after these moves. So a Cost card
  can appear where there was none, and it can be the very schedule that was picked, before its shifts moved: at
  most as fair, with the extra hours. That one takes no
  hours from a nurse under contract, so it goes before a cheaper one that does.
- On the short-staffed sample (Med-Surg, eight schedules): 420 hours past contract before, 0 now; per-diem hours
  708, now 1,128; $108 to $396 more each, $1,761 in all (corrected in 1.41.1). The normal sample is unchanged.

### Known limits

- One shift moves at a time. A shift no per-diem nurse can take as it stands stays, and the card names the nurse.
- A schedule made beside a changed one can come out fairer or less fair, on the sample too: of 103
  schedules checked, 20 fairer, 67 the same, 16 less fair (`docs/KNOWN-TRAPS.md`; corrected in 1.41.1, and in 1.41.2, where the range is given).

### Files

- New: `src/lib/engine/scheduler/past-contract.ts`, `src/components/schedule/apply-extra-hours-dialog.tsx`
- `runner.ts`, `contract.ts` (`periodContractHours`), `holiday-exchange-step.ts` (`lessFairRefusal`),
  `fairness-order.ts` (two stored lists), `variant-wording.ts`, `variants.ts` (comment)
- Page: Schedule Variants. Routes: `scenarios`, `scenarios/[id]`
- Tests: new `scheduler/past-contract`, `scenarios/past-contract-wording`,
  `integration/per-diem-before-past-contract`; `scenarios/apply-contract-cuts`, `scenarios/variants-page-run`,
  `integration/seen-schedule`; changed: `integration/two-cards-bounds`, `integration/later-weekends-counted`
- Documents: `RULES_SPECIFICATION.md` (1.32.0), `CLAUDE.md`, `docs/05`, `11`, `docs/DECISIONS.md`,
  `KNOWN-TRAPS.md`

---

## [1.40.2] - 2026-12-25

Lines on screen that were false, or that contradicted the line beside them, now say what is true. Wording
only: no rule, weight, threshold or order of choice changed, every schedule comes out the same, and no
database change.

### Fixed

- **The contract warning on Cost Optimized** said "already under their contract hours" also of a nurse whom
  that very schedule takes below them. It now says "This schedule takes 1 nurse below contract hours.", and
  keeps the old sentence for a nurse who is under them in Fairness Optimized too. The card, the apply window,
  the refusal and the change log use the same words.
- **An open gap is no longer called "must fix".** The red tile, the line above the grid, the lower box, the
  shift window and Analytics count "Rules Broken and Open Gaps", and split them the same way: "1 to fix
  before publishing, 3 open gaps". A count of 0 says "Nothing to fix". The hint about a shift short of a role
  names the shifts it is about when something else locks Publish.
- **The next-step line** says "review and publish it" only after the check behind the Publish button found
  nothing that locks it. Otherwise it says how many issues must be fixed first, and on which schedule.
- **Weekends in a row** are one statement: "none over 2 inside this schedule. With the schedule that follows
  ("Jan25"), 1 nurse works more than 2 weekends in a row". "Less fair because" lists it when Cost Optimized
  has more such nurses.
- **"Less fair because"** gives the six-month weekend gap in plain words, and calls weekend days off that gave
  way by that name, not "not met".
- **While a schedule is generated** its page says "Being generated now" and no longer asks for it to be
  generated. On Schedule Variants a unit that waits its turn says so.
- **The change log names the nurse** who sent a leave request from the phone page. It named the nurse manager.
  Entries already written stay as they are.
- **Requests closed by a new run are announced.** Generating a schedule again closes the swaps, callouts and
  open shifts still waiting on it. The box before the run, for one unit or all, now says how many, and a unit
  left empty by a run for all units says how many were closed. What is closed, and who is told, did not change.

### Changed

- The guides no longer say that nothing is replaced when a run for all units fails, and give the texts and the
  close reason such a run uses.

### Files

- New: `src/lib/schedules/waiting-requests.ts`
- `publish-gate.ts`, `publish-wording.ts`, `must-fix.ts`, `failure-words.ts`, `clear-drafts.ts`, `variants.ts`,
  `variant-wording.ts`, `variant-facts.ts`, `group-view.ts`, `generate-all-confirm.ts`, `onboarding/guide.ts`,
  `runner.ts` (the words of a change log entry)
- Pages and parts: schedule, Schedule Variants, Analytics, `shift-violations-modal`, `change-reason-dialog`,
  `generate-all-dialog`, `replace-draft-dialog`, `guide-nudge`
- Routes: `scenarios`, `scenarios/[id]`, `scenarios/generate/group`, `schedules/[id]`, `staff-leave`
- Tests: new `onboarding/guide-nudge-check`; the wording tests of each part, `integration/all-units-stopped`
- Documents: `RULES_SPECIFICATION.md` (1.31.2), `CLAUDE.md`, `docs/05`, `09`, `11`

---

## [1.40.1] - 2026-12-25

"Generate all units" could leave a nurse booked twice when a later unit failed. It now clears the old
drafts first. The documents say exactly what "the same data" means. No rule, weight or order of choice
changed, and no database change.

### Fixed

- **A run for all units that stops part-way leaves no double booking.** In 1.40.0 the first unit was built as
  if the later units' old drafts were gone. When a later unit then failed, or the server stopped, its old
  draft was still there, and nurses who work in both units were booked twice (7 of 8 cases tried, now 0).
  The run now empties the drafts of all its units before it builds the first one, all together or not at all.
- **A unit that then fails says so:** "The schedule could not be saved. Its earlier draft was cleared when
  this run started. Generate it again." "Nothing was changed" is said only where nothing was. The box before
  the run says that a unit that cannot be generated is left empty.
- **"Done" is written together with the schedule,** so a server that stops right after a save no longer calls a
  saved schedule "Not finished".
- **The holiday record links the same shift every time** when a nurse works two shifts of one holiday: the
  earlier one. It went by a random record id. Who is credited did not change.

### Changed

- **Headings:** "No cheaper schedule to offer" is now "No cheaper schedule found", and "No second option to
  offer" is "No second option found". The line with the reason is the same.
- **What "the same data" means** is written out in the user guide and the rules: also the unit's schedules
  before and after this one, the other units' drafts, and the order of the rows in the staff file.

### Files

- New: `src/lib/schedules/clear-drafts.ts`, `failure-words.ts`
- `group.ts`, `runner.ts`, `index.ts`, `rule-engine.ts`, `outside-assignments.ts`, `generation-status.ts`,
  `replace-reasons.ts`, `changed-since.ts`, `holiday-tracking.ts`, `generate-all-confirm.ts`, `variant-wording.ts`
- Tests: new `integration/all-units-stopped`; `integration/same-data-same-schedule` (all units pressed twice
  with borrowed nurses; the clock moved by weeks), `holidays/holiday-ledger`, `scenarios/stale-figures`. Changed:
  `integration/generate-all-units` (a unit whose job is taken away during the run was cleared) and wording tests
- Documents: `RULES_SPECIFICATION.md` (1.31.1), `CLAUDE.md`, `docs/09`, `11`, `docs/ARCHITECTURE.md`,
  `DECISIONS.md`, `KNOWN-TRAPS.md`

## [1.40.0] - 2026-12-25

The same data gives the same schedule and the same cards when Generate is pressed again. "The same data"
includes the unit's schedules before and after this one, the other units' drafts for the same weeks, and
the order of the rows in the staff file. Before, one press
could offer a cheaper schedule and the next say there was none. No rule, weight or order of choice
changed, and no database change. Every hospital gets other schedules than before from its next
generation on, as it did on every press until now.

### Changed

- **Same data, same schedule (the founder's decision).** The seed of a run comes from the unit's name
  and the schedule's dates, no longer from the clock. Importing the same file into a fresh database
  gives the same schedule too.
- **No tie in the schedule is settled by a record id.** Ids are random per import. Ties now go by last name, first name
  and the order of the file (levelling, agency weekends), by the shift's start (closing phase), or by
  the schedule's name (two drafts made in the same second).
- **"Generate all units" pressed again gives every unit the same schedule.** The unit built first used to
  work around the other units' old drafts, which the same press was about to replace.
- **Wording:** "No cheaper schedule to offer this time" is now "No cheaper schedule to offer", and "No
  second option to offer this time" is "No second option to offer": pressing again changes neither.

### Known limits

- A unit generated on its own works around the other units' drafts, so it can change when one of those
  was made or changed in between. The same goes for the unit's own schedule after this one: pressing the
  first four weeks again once the next four existed changed about half of it.
- "Generate all units": if a later unit fails, its old draft stays and may clash with the new schedule of
  a unit before it. The schedule page shows the clash; press again. (Fixed in 1.40.1.)
- A run does not try every schedule. On some data another seed would find one $50 cheaper; drawing more
  schedules when there is no Cost card was measured and left out (`docs/DECISIONS.md`).
- The short-staffed sample is unchanged. It shows both Med-Surg cards on most days it is downloaded, not
  on all.

### Files

- New: `src/lib/engine/scheduler/base-seed.ts`, `staff-order.ts`
- `runner.ts`, `group.ts`, `index.ts`, `levelling.ts`, `agency.ts`, `closing-phase.ts`,
  `src/lib/engine/rule-engine.ts`, `src/lib/staffing/outside-assignments.ts`,
  `src/lib/history/record-schedules.ts`, `src/lib/scenarios/variant-wording.ts`
- Tests: new `integration/same-data-same-schedule`, `scheduler/base-seed`; `history/record-schedules` and
  `scenarios/variant-wording` follow the changes above
- Documents: `RULES_SPECIFICATION.md` (1.31.0), `CLAUDE.md`, `docs/09`, `11`, `docs/ARCHITECTURE.md`,
  `DECISIONS.md`, `KNOWN-TRAPS.md`, `DEMO-SETUP.md`

## [1.39.3] - 2026-12-25

The red count's subline is true on a draft with both kinds of problem. No database change.

### Fixed

- **"Compliance Rules Broken" no longer says all of them lock Publish.** It said "Must fix before
  publishing" under the whole count, although open gaps publish with a recorded reason. It now says, for
  example, "6 to fix before publishing, 4 open gaps", by the same gate as the Publish button and the
  "Still to fix" list. Files: `src/lib/schedules/publish-wording.ts` and its test.

## [1.39.2] - 2026-12-25

Corrections after a second walk through the "By nurse" view: what must be fixed was hard to find, the
keyboard could take a nurse off a shift by accident, and some "Next step" lines were not true. The
schedules made and the rules are the same. No database change.

### Added

- **"Still to fix" lists every broken rule,** not only shortages, with the day, the shift and the
  person, under the grid in both views. It has as many lines as the red count; what locks Publish comes
  first, under its own count. A line opens the shift.
- A red line beside the "By nurse | By day" switch names the first two. It takes no height from the
  grid. "See which" goes to the list.

### Fixed

- **The shift window opens with the keyboard on its heading,** not on "Remove", and closing it goes
  back to the box or line that opened it. The same for the "Shift Issues" window.
- **"Next step" is true for the page it is on:** with Publish locked it leads to what must be fixed;
  with open gaps it says so; Schedule Variants speaks of the schedule chosen there; the schedule list
  names the empty schedule and leaves the generated ones alone.
- "Getting Started" on the dashboard ticks "Generate" once a schedule is generated, and names an empty
  one beside it as its own step. "Review units & rules", ticked by the import, reads "Set up units &
  rules".
- The shift window says "Per Diem", "Full Time" and "Part Time" like the Staff page, and "Hours against
  contract" no longer says "FTE". On a phone "Per Diem" stands under the name instead of being cut.

### Files

- New: `src/lib/schedules/must-fix.ts`, `src/components/schedule/must-fix-list.tsx`,
  `use-harmless-focus.ts`
- `src/lib/onboarding/guide.ts` (`gettingStartedSteps`, `NudgePage`), `guide-nudge.tsx`, the schedule
  page, the schedule list and its route (`hasAssignments`), the variants page, the dashboard
- `src/components/schedule/nurse-grid.tsx`, `schedule-views.tsx`, `assignment-dialog.tsx`,
  `shift-violations-modal.tsx`, `src/lib/schedules/nurse-grid.ts`
- Tests: new `schedules/must-fix`; `onboarding/guide`, `schedules/nurse-grid`,
  `schedules/nurse-grid-page`
- Documents: `CLAUDE.md`, `docs/09`, `11`, `docs/ARCHITECTURE.md`

## [1.39.1] - 2026-12-25

Corrections after a walk through the "By nurse" view in a browser: the grid was right, but two
screens down the page, and its reasons could be read only with a mouse. The schedules made and the
rules are the same. No database change.

### Added

- **What is short, in words,** under the grid: "Thu, Jan 14, day: short 1 LVN". A line opens the shift.
- The shift window shows the reason of a flag or a broken rule under the person's name.
- Beside a name: "Per Diem", "Float" and the unit somebody comes from ("from ICU").
- **The grid by keyboard:** Tab goes into it once, the arrow keys move between the shifts, and the
  reason shows and is read out as it does under the mouse.

### Changed

- **The grid is directly under the three counts,** in both views, and the counts are lower. Flags,
  weekends and holidays, cost and hours against contract follow below it. "See which" in the red count
  jumps to the broken rules.
- The end of a row says "84 of 108 h" and "24 h under" instead of "−24 84 / 108 h".
- On paper each person has the hours worked alone, without under or over.
- The key's sample of a short shift looks like one in the grid; weekends are darker and start with a
  heavier line; the flag is larger.
- The flags read "Extra hours above contract" and "Shifts outside the home unit" where they said
  "FTE" and "Minimize Float Assignments".

### Fixed

- **"Next step" speaks of the schedule that is open.** While another schedule was empty, the page of a
  finished one asked to click Generate Schedule, which would have replaced it.
- A schedule with nothing generated showed every shift as short and every nurse far under contract. It
  now says that nothing is generated yet and shows the names and blank days.
- On a phone the menu button covered the start of the heading.

### Files

- `src/lib/onboarding/guide.ts` (`guideForSchedule`), `src/components/ui/guide-nudge.tsx`
- `src/lib/schedules/nurse-grid.ts`, `nurse-grid-source.ts`, new `flag-names.ts`;
  `src/lib/staffing/labels.ts` (`EMPLOYMENT_LABELS`, one list for the Staff page and the grid)
- `src/components/schedule/nurse-grid.tsx`, `schedule-views.tsx`, `assignment-dialog.tsx`,
  `shift-violations-modal.tsx`, the schedule page, the staff table and window
- Tests: `onboarding/guide`, `schedules/nurse-grid`, `schedules/nurse-grid-page`, new
  `schedules/flag-names`
- Documents: `CLAUDE.md`, `docs/09`, `11`, `docs/ARCHITECTURE.md`

## [1.39.0] - 2026-12-25

The schedule page shows the grid that hangs on the unit's wall. The schedules made and the rules are
the same. No database change.

### Added

- **"By nurse", a second view of a schedule:** staff down the side, days across. A walk through the
  demo found that the page listed shifts day by day and nowhere showed a nurse's own run of shifts.
  Rows are grouped RN, LVN, CNA, agency last; boxes hold D, N or L (approved leave), with a star for
  the charge nurse; weekends, holidays and today are marked. Each row ends with the hours against
  contract, and two rows under the grid show the cover of each day and night.
- **A switch, "By nurse | By day",** above the grid. "By nurse" comes first; the last choice is kept
  in the browser. "By day" is the view there was, unchanged.
- A box with a shift, or a cover number, opens the same shift window as "By day".

### Changed

- **Print prints the view in front.** "By nurse" is a wall grid on landscape paper, with the group's
  name and the dates on every page and without flags about people.

### Files

- New: `src/components/schedule/nurse-grid.tsx`, `schedule-views.tsx`,
  `src/lib/schedules/nurse-grid.ts`, `nurse-grid-source.ts`, `shift-state.ts` (the outline of a shift,
  taken out of `schedule-grid.tsx` so both views ask one function)
- `src/lib/staffing/hours-against-contract.ts` (`hoursInSchedule`, taken out of the same function),
  the schedule page and its route, `grid-colors.ts`
- Tests: new `schedules/nurse-grid`, `schedules/nurse-grid-page`
- Documents: `CLAUDE.md`, `docs/09`, `11`, `docs/ARCHITECTURE.md`

## [1.38.2] - 2026-12-25

Corrections after a second walk in a browser. The schedules made and the rules are the same. No
database change.

### Changed

- **"Unmet preferences" is the number the fairness order compares, everywhere.** 1.38.0 added the
  regular nurses' Saturday and Sunday days off that gave way, so Fairness Optimized could read "11 in
  total" beside "6" on Cost Optimized: as if the cheaper schedule were the fairer one. The order
  ranks those days off apart, after weekends. They now have a line of their own under it, on both
  cards and the schedule page: "Weekend days off that gave way: 10 shifts, 7 nurses". Fairness Flags
  has a row for each. The answer to "Why do days off give way?" can be read by itself, and Score
  details says that "Preferences met" counts all wishes, weekend days off included.
- **Replacement lists say what somebody works,** then the rest it leaves: "Works the night shift that
  day; only 0h rest after this shift".
- **Dashboard:** Recent Activity leaves out the long reason about weekend days off; the audit trail
  has it.
- **Smaller:** "option" instead of "variant" but in the page's own name; the audit entry of an
  applied option says "the schedule had 251 before" instead of a bare "(251 before)".

### Fixed

- **One unit's own run opened the list of all units,** with another unit's old "Done" in it. The list
  is for a run of all units: jobs made in one go. Older rule, seen since one press on the schedule
  page starts the run (1.38.0).
- **The variants page opened from the menu** said "No schedule options yet" and asked to generate while
  options existed. It chooses the only schedule that has options; otherwise it asks which.
- **"These figures are from when the options were made"** was on the page three times; it is there
  once, above the cards. The "Also:" line is counted when the page is opened and now says so
  ("Also, counted today: ...") when the other figures are older.

### Files

- `src/lib/scenarios/variant-wording.ts`, `group-view.ts`, `generate-all-confirm.ts`,
  `src/lib/schedules/preference-flags.ts`, `src/lib/coverage/place-check.ts`,
  `src/lib/callout/escalation.ts`, the variants and schedule pages,
  `src/components/schedule/folded-line.tsx`; the routes of the dashboard, schedules, options and the
  group; in the engine one sentence (`scheduler/group.ts`)
- Tests: new `integration/card-and-page-preferences`; more cases in `scenarios/variant-wording`,
  `variants-page-run`, `schedules/preference-flags`, `callouts/escalation-candidates`,
  `integration/generate-all-units`
- Documents: `RULES_SPECIFICATION.md` (§12.12), `CLAUDE.md`, `docs/05`, `07`, `09`, `11`,
  `docs/ARCHITECTURE.md`, `docs/DECISIONS.md`

## [1.38.1] - 2026-12-24

Corrections to 1.38.0 after a walk through it in a browser. The schedules made and the rules are
the same. No database change.

### Fixed

- **Generate Schedule stayed greyed after a run** on the variants page. The page had read the
  schedule's run while it was under way and never read it again. It is free now when the run ends,
  fails or is gone, and a run already under way is followed without its address.
- **Generate on the variants page replaced a filled draft without asking.** It asks what the
  schedule page asks, and starts nothing when it cannot read what the draft holds.
- **The Cost card understated its price.** After "Less fair because" it now says what the order of
  the options does not compare, only where Cost Optimized is worse: "Also: 13 shifts with extra
  hours above contract where Fairness Optimized has 5; 12 holiday flags where Fairness Optimized
  has 5." They are counted by the schedule page's own rules, so the page shows the same numbers
  after applying. The order and the choice are unchanged.
- **The Help menu** closes on Escape, on a click outside it and when the page changes.
- **"Your schedule is generated"** no longer stands over "No schedule options yet".

### Changed

- **No text calls a person she or he:** the app does not know. A test reads every text in the app.
- **Fairness Flags** says the holidays and their days once, over the list; each nurse's row says how
  many of how many, and the fair number.
- **The option cards say things once:** one nurse over the weekend limit is not also "1 weekend over
  the limit". Each "Why?" says what it answers. (Its one line for unmet preferences and weekend
  days off is taken back in 1.38.2.)
- **Applying an option:** the audit says "Option ... applied to the schedule: 98 of 252 assignments
  changed", and the schedule page says under its name which option it holds, and "changed since"
  when it is not exactly that any more.
- **Smaller:** a unit without a schedule says "No schedule yet" instead of "0% (0/0 places)"; no
  "(contract: 0h)" for agency and per-diem; the replacement lists say what somebody is busy with and
  mark what the manager may decide with a warning, not a cross; the title of Analytics prints and
  the Staff buttons do not.

### Files

- New: `src/lib/scenarios/option-flags.ts`, `option-applied.ts`, `src/lib/schedules/holiday-flags.ts`,
  `src/components/layout/help-menu.tsx`
- `src/app/scenarios/page.tsx`, the schedule, dashboard, analytics, staff, callouts, open-shifts and
  audit pages, `src/lib/scenarios/variant-wording.ts`, `variants.ts`, `src/lib/onboarding/guide.ts`,
  `src/lib/callout/escalation.ts`, `src/app/api/scenarios/route.ts`, `scenarios/[id]/route.ts`,
  `schedules/[id]/route.ts`; in the engine only words and the facts beside them
  (`rules/weekend-holiday-fairness.ts`, `preference-match.ts`, `types.ts`)
- Tests: new `scenarios/variants-page-run`, `layout/help-menu`, `schedules/holiday-flags`,
  `wording/no-gendered-words`; more cases in `scenarios/variant-wording`, `apply-contract-cuts`,
  `integration/short-staffed-sample`; `integration/weekends-over-six-months` holds the third schedule
  to one fixed limit
- Documents: `RULES_SPECIFICATION.md` (§4.4), `CLAUDE.md`, `docs/05`, `07`, `11`, `docs/DECISIONS.md`

## [1.38.0] - 2026-12-24

What a first-time viewer noticed on a walk through the product: printing, numbers that seemed to
disagree, a second Generate press, long card text, and small spots. The schedules made, the rules
and the sample hospital are the same. No database change.

### Added

- **Print** beside Export on the schedule page: name, unit, dates and status, then the whole grid
  sideways, full names, the shift names repeated on each page and no day split where it fits. The
  menu is left out when any page is printed (before, only on the leader summary).

### Changed

- **One press of Generate Schedule on the schedule page starts the run** and opens the variants
  page to follow it. A draft with people on it asks first, because a run replaces them. A
  published schedule only opens its options. Opening, refreshing or going back to the variants
  page never starts a run. The guide no longer promises "about a minute".
- **Unmet preferences are one number everywhere** (reversed in 1.38.2, see there). The card left out a regular nurse's Saturday or
  Sunday day off, which gives way to other nurses' weekends, so it could say "none" beside a
  schedule page with 8. Card and schedule page now say the same line: "Unmet preferences: 8, all
  Saturday or Sunday days off". The fairness order and scores count as before.
- **Shorter option cards.** One sentence over the page; the reasons for each nurse and the long
  explanations are behind "Why?". The audit entry and the export keep them in full. With no
  cheaper option, a note as large as a card says so and why, where the card would be. The cards
  say which unit they are for.
- **Fairness Flags** says "flags", not "violations", and shows whole rows with "Show all".
- **The holiday flag** reads "has worked or is scheduled for none of the 3 holidays she could work
  in the twelve months that end with this schedule": it said "worked" of holidays still to come.
- **Import page:** a success stands alone at the top with its counts. The first download is named
  for what it is, "Download sample roster" or, with staff, "Download current data". Files are
  named simplescheduleai-*.xlsx. The short-staffed sample can be downloaded at any time; with
  staff in the app the same address used to give the hospital's own data.
- **Shift window:** one rest reason with both gaps, "Would be overtime", "(contract: 36h)". The page
  keeps its place after a change.
- **Dashboard:** no "All Clear" before there are shifts, "Fill Rate" once, and today's items above
  the "Learn daily management" card.
- **Smaller:** Units page in words instead of codes, and "1 patient"; Holidays opens on the year of
  the next holiday, each year once; the Open Shifts page has the menu's name; the line over a
  schedule's name says draft, coming, current or past; "Low flex hours YTD" in plain words; the
  note on the To do page is behind an "i"; the Help menu is no longer cut off.

### Fixed

- **Analytics showed no overtime beside a dollar figure for it.** The chart compared a nurse's
  hours over the whole schedule with 40 times its weeks, so one long week was hidden by a short
  one. It now counts hours over 40 in each week, as the cost and the leader summary do.

### Files

- New: `src/lib/cost/overtime-by-person.ts`, `src/lib/schedules/heading.ts`, `rest-words.ts`,
  `src/lib/units/words.ts`, `src/lib/holidays/holiday-years.ts`,
  `src/components/schedule/folded-line.tsx`, `replace-draft-dialog.tsx`
- `src/app/globals.css`, the schedule, variants, analytics, setup, dashboard, units, holidays,
  queue, census and open-shifts pages, `schedule-grid.tsx`, `assignment-dialog.tsx`,
  `weekend-share-note.tsx`, `sidebar.tsx`, `src/lib/scenarios/variant-wording.ts`,
  `schedule-fairness.ts`, `generate-all-confirm.ts`, `src/lib/schedules/preference-flags.ts`,
  `add-window.ts`, `src/lib/import/sample-links.ts`, `src/lib/coverage/find-candidates.ts`,
  `src/app/api/analytics/route.ts`, `import/route.ts`, `schedules/[id]/route.ts`; in the engine
  only the words of the holiday flag (`rules/weekend-holiday-fairness.ts`)
- Tests: new `schedules/one-press-generate`, `heading`, `rest-words`, `units/words`,
  `holidays/holiday-years`; more cases in `cost/dashboard-analytics-cost`,
  `scenarios/variant-wording`, `schedules/preference-flags`, `import/sample-links`,
  `integration/sample-workbook`
- Documents: `RULES_SPECIFICATION.md` (§4.4, §7.2), `CLAUDE.md`, `docs/05`, `08`, `09`, `11`,
  `docs/DEMO-SETUP.md`

---

## [1.37.5] - 2026-12-24

No weekend trade takes a week below a nurse's contract hours. The founder's decision of
2026-12-24 on the question 1.36.0 left open: "a nurse contracted 36 hours is working 24 in one
and 48 in others, might not work because it results in extra cost in terms of overtime. So I
think we will need to handle that bit." No database change.

### Changed

- **The weekend trade of 1.33.0** (a nurse a whole weekend or more below her fair number takes
  one from a colleague) is held to the same guard as the two later exchanges: no week of any
  nurse in it goes below her contract hours, or further below. One function answers for every
  trade, on each move and again on the finished schedule.
- **The card says when that is why a nurse stays low or high:** "a trade would have left a nurse
  short of her contract hours in a week".

### Measured on 78 schedules with none before them

- Before, trades cut 61 nurse-weeks in 24 Fairness schedules and 12 in 4 Cost ones, mostly from
  36 hours to 24, each made up in a week that was short. Now none.
- **The trade never caused overtime:** it put no week above 40 hours, nor above contract, before
  or after.
- 24 Fairness and 4 Cost schedules change. Places filled, charge nurses, supervisors, staff
  overtime, unmet preferences, agency shifts, weekends in a row and over the limit are the same
  in each, and as many nurses stay below their fair number as before (73 and 41): another trade
  was found.
- **Weekends over six months did not get more even on every roster** (added in 1.41.6). Three four-week schedules in a row,
  twelve seeds, the distance between the nurse furthest above the fair number and the one furthest below after the third:
  better on 4 seeds, the same on 4, worse on 4. On average 2.72 weekends before and 2.69 after; the worst 3.62 before
  (seed 4, now 2.62) and 3.65 after (seed 6, before 2.95).
- **So a schedule with no history is no longer always the one 1.33.2 made.** That was a rule of
  the outside review; these schedules differ from it by this decision. The review's own six
  first schedules, its five in a row made forward and backward, and 24 more such chains in
  other orders are unchanged.
- **60 later schedules, made from the same starting point by both versions:** 17 Fairness and 7
  Cost schedules change. None is worse on cover, overtime, preferences, agency, weekends in a row
  or single weekend days. Two more nurses stay below their fair number (87 to 89, of 60
  schedules; 87 to 93 when each version builds on its own earlier schedules), and two nurses read the new reason on the card.

### Not changed

- **Weeks can still be uneven.** The trades caused very few of the short weeks. Most come from
  how shifts are placed, and from schedules with fewer shifts than the contracts add up to.

### Files

- `src/lib/engine/scheduler/contract.ts` (`cutsBelowContract`), `closing-phase.ts`,
  `weekend-share-step.ts`, `src/lib/scenarios/variant-wording.ts`
- Tests: more cases in `scheduler/weekend-share.trade.test.ts`,
  `scenarios/variant-wording.test.ts`; `scheduler/weekend-six-months.test.ts` turned round for
  the decision; four fixtures in the first moved so that this guard is not what stops the trade;
  the recorded figures in `integration/variants.test.ts` (the same as in 1.35.2); in
  `integration/weekends-over-six-months.test.ts` the growth of the gap is counted from 2.1
  weekends when the second schedule is more even than that. Its fixed limits are as they were
- Documents: `RULES_SPECIFICATION.md` (§4.2, §4.4), `CLAUDE.md`, `docs/05-scheduling-rules.md`,
  `docs/ARCHITECTURE.md`, `docs/DECISIONS.md`, `docs/KNOWN-TRAPS.md`

---

## [1.37.4] - 2026-12-24

A swap and a raised hand stop when the shift starts, not when it is over. The founder's
decision of 2026-12-24 on the question 1.37.3 left open: "Yes, from start". No database change.

### Changed

- **A swap is refused once either of its shifts has started**, by its start time on the
  hospital's clock: a 7:00 shift can be swapped until 6:59. The same at every step: both lists,
  the request, each nurse's yes, the manager's record of a yes and "both have agreed", the
  manager's window, and the approval, asked again in its transaction. A waiting request whose
  shift has started says "Cannot go ahead" and "The shift on Tue, Mar 3 has already started.",
  for the manager and both nurses, and is in no count.
- **A nurse can raise a hand for an open shift only before it starts.** From then on the shift
  is not on the nurses' board, its message leaves the bell, and a hand from a page that is out of
  date gets "This shift is not open any more: it has already started."
- **Practice mode** no longer picks a shift that has started for its example swap.

### Not changed

- **The manager can still cover a shift under way or already worked**, from Open Shifts and
  Callouts, also with a nurse whose hand went up before the start. Covering a callout in the
  middle of a shift, and recording who covered, are real work. The decision was about swaps and
  raised hands only.
- Leave approved for a shift under way still opens a callout.

### Files

- `src/lib/date/hospital-time.ts` (`shiftHasStarted`), `src/lib/swap/swap-shift.ts`,
  `src/lib/coverage/actionable-place.ts`, `src/app/api/practice-examples/route.ts`; comments in
  `src/app/api/my/open-shifts/route.ts`, `src/lib/notifications/open-shift-outcome.ts`
- Tests: new `swap/started-shift.test.ts`; more cases in `coverage/nurse-board-real-work.test.ts`,
  `swap/same-answer-everywhere.test.ts`, `swap/cannot-go-ahead.test.ts`,
  `date/hospital-time.test.ts`, `onboarding/practice-examples-route.test.ts`; moved to the new
  cut-off: `swap/finished-shift.test.ts`, `date/hospital-today-routes.test.ts`
- Documents: `RULES_SPECIFICATION.md` (§7.2, §10.1), `docs/06-managing-requests.md`,
  `docs/09-using-the-app.md`, `docs/ARCHITECTURE.md`, `docs/DECISIONS.md`, `docs/KNOWN-TRAPS.md`

---

## [1.37.3] - 2026-12-24

A swap or an open shift no longer outlives its schedule, and a shift that is over is not swapped.
A schedule made before one that already exists counts the weekends in it. Found by an outside
review of 1.37.0. No database change.

### Fixed

- **A swap changed a schedule that was no longer the real one.** A request made before its
  schedule was archived or replaced could still be agreed to and approved: the check looks from
  inside the shift's own schedule and never saw that another one had taken its place. Refused now
  at every step: the lists, the request, each nurse's yes, the manager's window and the approval,
  asked again in the transaction that moves the shifts. "This swap can no longer be approved: the
  shift on Tue, Mar 3 is in a schedule that was archived or replaced by another one."
- **A shift that was over could still be swapped**, which rewrote who had worked it, with the
  hours and overtime. Refused at the same steps, from the shift's real end on the hospital's
  clock: a night shift ends the next morning.
- **A swap that can no longer go ahead looked live.** It still said "ready for your decision"
  with Approve, the nurses had Accept, and To do counted it when only the second nurse's shift
  was replaced. Now the manager's row and both nurses' pages say "Cannot go ahead" and
  why, from one answer about both shifts. Nobody can approve or accept it; the manager can deny
  it, or the nurse who asked withdraw it. It counts neither as ready nor as waiting for a nurse,
  and To do lists it only as a record to close when a shift is over.
- **The nurses' board listed open shifts the manager's page no longer counted**, took a raised
  hand for them, and the manager could put somebody on them. Now a nurse sees an open shift, and
  can raise a hand, only while its schedule is the real one and the shift is not over; the bell
  drops the message about it. Nobody can be put on a place in a schedule that was archived or
  replaced, from Open Shifts or Callouts, no agency is asked for it, it is not opened again, and
  no new open shift is posted for it. The row stays, says "Not counted" and why, and can be
  cancelled. Leave approved in a schedule another one replaced calls nobody to its shifts.
  Who covered a shift that is over can still be recorded, also in a posted schedule that was
  archived since.
- **A hand refused on a board that is out of date:** the message says why ("This shift is not
  open any more: the schedule changed.") and the card goes away at once.
- **After approving leave** the app asked the manager to fill a draft another schedule had
  replaced. It now says the draft is not counted on those dates, why, and that there is nothing
  to fill. After cancelling leave, two shifts of one date are told apart by shift and schedule.
- **A nurse's swap page** marks a shift of a draft as "draft, not yet posted", and reads "You
  withdrew the request" and "You declined" for what the nurse did.
- **A schedule made before one that already exists no longer runs weekends into it unseen.** The
  generator saw only the first week of the next schedule. A nurse on the last weekend of one and
  the first two of the next worked three in a row, and it counted two. It now counts the later
  weekends as far as the run goes, up to 26 weeks, in every unit's real schedule. In the
  review's five ICU schedules made last to first, the five such runs are gone, with every shift
  still covered and no overtime.
  - **What stays:** the limit is a soft rule, a run can remain, and the page still names it. Over
    24 other test chains such runs went from 52 to 4. The generator counted those 4 and did not
    break them; they are not proved unavoidable.
  - A Cost Optimized card can still carry a run, because Cost is picked on price.
  - Generating in front of an existing schedule takes about twice as long. With nothing later,
    schedules and times are as before.
  - The change log says what the comparison builds left out: "earlier runs", "later runs" or
    "earlier and later runs not counted".
- **The manager's swap window offered confirmed shifts**, and answered for shifts already called
  out or cancelled, which the request then refused. The lists and the request ask one function
  now. Which statuses can be swapped is unchanged: only "assigned".

### Limits

- A shift under way was still offered and accepted, in a swap and on the nurses' board.
  _(Closed by 1.37.4: both stop at the start.)_
- When leave empties a draft (its only nurse leaves), her place can still be filled, unless a
  posted schedule or an older draft with people in it covers the date: then that one is the real
  schedule.

### Documents

- The 1.37.0 entry below and the rules said archived schedules count only on the leader summary.
  A schedule that was posted and later archived counts in every history, on all its dates; the
  leader summary and the callout trend count only its shifts that are over. That is what the
  code does.

### Files

- New: `src/lib/swap/swap-shift.ts` (can this shift change hands),
  `src/lib/coverage/actionable-place.ts` (can this place be covered)
- Swaps: `src/lib/swap/swap-request-state.ts`, `src/lib/swap/swap-colleagues.ts`,
  `src/app/api/swap-requests/route.ts`, `src/app/api/assignments/route.ts`,
  `src/app/api/staff/[id]/schedule/route.ts`, `src/app/my/swaps/page.tsx`,
  `src/lib/nurse/schedule-helpers.ts`, `src/lib/swap/swap-agreement.ts`,
  `src/components/swaps/swap-table.tsx`, `src/app/swaps/page.tsx`,
  `src/lib/queue/manager-queue.ts`, `src/lib/schedules/current.ts`
- Leave messages: `src/lib/leave/leave-outcome.ts`, `src/lib/leave/approve-leave.ts`,
  `src/lib/leave/cancel-leave.ts`, `src/lib/history/record-schedules.ts`
- Open shifts and callouts: `src/app/api/open-shifts/route.ts`,
  `src/app/api/open-shifts/[id]/route.ts`, `src/app/api/my/open-shifts/route.ts`,
  `src/app/api/my/open-shifts/[id]/interest/route.ts`, `src/app/api/callouts/[id]/route.ts`,
  `src/lib/notifications/open-shift-outcome.ts`, `src/app/api/callouts/route.ts`,
  `src/components/nurse/open-shift-board.tsx`, `src/lib/coverage/request-view.ts`, `src/lib/coverage/open-shift-status.ts`,
  `src/components/open-shifts/open-shift-table.tsx`, `src/components/callouts/callout-table.tsx`
- Generator: new `src/lib/history/later-weekends.ts`, `src/lib/history/load-later-weekends.ts`;
  changed in `src/lib/engine/scheduler/`: `closing-phase.ts`, `index.ts`, `local-search.ts`,
  `runner.ts`, `state.ts`, `types.ts`, `understaffed.ts`, `weekend-run-facts.ts`,
  `weekend-runs.ts`, `weekends-worked.ts`; and `src/lib/scenarios/variants.ts` (the labels)
- Generator tests: new `src/__tests__/integration/later-weekends-counted.test.ts`,
  `src/__tests__/integration/icu-chain-harness.ts`,
  `src/__tests__/scheduler/later-weekend-runs.test.ts`; changed
  `integration/later-schedule-exists.test.ts`, `scheduler/weekend-runs.test.ts`,
  `history/look-back-only.test.ts`, `history/load-fairness-history.test.ts`,
  `scenarios/variants.test.ts`
- Tests: `src/__tests__/swap/real-schedule-only.test.ts`, `finished-shift.test.ts`,
  `same-answer-everywhere.test.ts`, `nurse-consent.test.ts` (same folder),
  `src/__tests__/coverage/nurse-board-real-work.test.ts`, `src/__tests__/helpers/swap-flow.ts`,
  `src/__tests__/swap/cannot-go-ahead.test.ts`, `src/__tests__/leave/draft-not-counted.test.ts`,
  `src/__tests__/nurse/open-shift-board-refused.test.ts`
- Documents: `package.json`, `package-lock.json`, `CLAUDE.md`, `RULES_SPECIFICATION.md` (1.30.3),
  `docs/05-scheduling-rules.md`, `docs/06-managing-requests.md`, `docs/09-using-the-app.md`,
  `docs/11-generating-schedules.md`, `docs/ARCHITECTURE.md`, `docs/DECISIONS.md`,
  `docs/KNOWN-TRAPS.md`

## [1.37.2] - 2026-12-24

The manager's swap window is back, for the demo. No database change.

Founder, 2026-12-24, about 1.37.1: "Sorry, my mistake. Keep it for demo." In the demo only two
nurses have a sign-in, so without the window a swap between any other two cannot be shown.

**Before a real hospital uses the app the window is to be removed again:** a tick or a yes that
the manager enters cannot be proved. The removal is commit 175e62c (1.37.1).

### Changed

- **Everything 1.37.1 took away works as in 1.37.0:** "Log Swap Request" on the Shift Swaps page,
  with or without the "both have agreed" tick; an open request in a nurse's name, which tells the
  nurse at once; "Record that ... agreed" in the Review window; the sentences that say what
  happens next; and the messages the nurses get. A nurse's own page and the approval are the same
  in all three versions.

### Files

- The code and tests of commit 175e62c are reverted: `src/` is the same as in 1.37.0.
- Documents: `package.json`, `package-lock.json`, `CLAUDE.md`, `RULES_SPECIFICATION.md` (1.30.2,
  §10.1), `docs/06-managing-requests.md`, `docs/09-using-the-app.md`, `docs/ARCHITECTURE.md`,
  `docs/DECISIONS.md`, `docs/KNOWN-TRAPS.md`, `DEMO-LOGINS.md`

## [1.37.1] - 2026-12-24

Nurses ask for and agree to swaps themselves; the manager decides. No database change.

Founder, 2026-12-24: "Once we take it live for the hospital, obviously all the nurses are going
to have login and all of them will be able to do. No need for nurse manager to do it." It
follows the rule of 2026-12-23 that a swap happens only when both nurses agree: a tick or a yes
the manager entered could not be proved.

**A nurse needs a sign-in of her own to ask for a swap or to agree to one.** Today only the demo nurses have one. Sign-ins for the nurses of a real hospital are not built yet. Until they are, a nurse without
one cannot swap in the app.

### Removed

- **"Log Swap Request"** on the Shift Swaps page, with its "both have agreed" tick and the open
  request in a nurse's name. In its place: "Nurses ask for and agree to swaps on their own pages.
  A swap comes here when both have agreed."
- **"Record that ... agreed"** in the Review window. The window still says whose yes is missing
  and whether a rule is in the way.
- The messages a nurse got when the manager did one of these.

### Changed

- **The server refuses it too.** A swap request is accepted only from the signed-in nurse whose
  shift it is, and an answer only from the nurse who gives it. A manager's session, the open
  manager pages, and anybody when sign-in is switched off get "Only the nurse can ask for a swap,
  signed in on their own page." or "Only the nurse can answer a swap request, signed in on their
  own page." (HTTP 403), and nothing is saved.

Not changed: approving (refused while a yes is missing or a rule is broken), denying with a
reason, deleting, what a nurse is offered and can do on her own page. A swap a manager logged
earlier stays valid: a nurse who has not agreed answers on her own page, and the manager can
approve it then, or deny it at any time.

### Files

- Changed: `src/app/swaps/page.tsx`, `src/app/api/swap-requests/route.ts`,
  `src/app/api/swap-requests/[id]/route.ts`, `src/lib/auth/nurse-scope.ts`,
  `src/lib/swap/record-agreement.ts`, `src/lib/swap/window-words.ts`,
  `src/lib/swap/swap-agreement.ts` (comments), `src/lib/swap/swap-colleagues.ts` (comment),
  `src/app/api/swap-colleagues/route.ts` (comment; no page reads it now),
  `src/lib/notifications/notify.ts`, `package.json`, `package-lock.json`, `CLAUDE.md`,
  `RULES_SPECIFICATION.md` (1.30.1, §10.1), `docs/06-managing-requests.md`,
  `docs/09-using-the-app.md`, `docs/ARCHITECTURE.md`, `docs/DECISIONS.md`,
  `docs/KNOWN-TRAPS.md`, `DEMO-LOGINS.md`
- Removed: `src/components/swaps/agreement-panel.tsx`
- Tests: `src/__tests__/swap/` (`swaps-page`, `both-agree`, `create-ownership`,
  `manager-window`, `only-possible-swaps`, `swap-ownership`, `swap-check`, `window-words`,
  `agreement-words`), `src/__tests__/notifications/composers.test.ts`

## [1.37.0] - 2026-12-24

Screens for the person in charge, one way of counting behind them, and decisions that can be
undone. No database change.

### Added

- **"To do"**: one page with everything that waits for the manager, the soonest shift first:
  callouts, open shifts, agency requests, leave, swaps ready to decide, and shifts with an open
  place, no charge nurse or no supervisor. Each line has one button to the page where it is
  decided. The menu shows how many lines wait.
- **"Leader summary"**: one page for the chief nursing officer. One schedule period, every unit
  side by side with the hospital's total: coverage, callouts, agency, overtime, labor cost and
  fairness (weekends over six months and in a row, holidays over twelve months, in the words
  and with the figures of the option cards). It changes nothing, prints on one Letter page for
  two units, and on a phone shows one unit under the other.
  Work with no pay rate shows its hours and "rate not set", and a total says what it leaves out.
- **Cancel an approved leave**, with a reason. The nurse goes back on every shift whose place is
  still empty; whoever works a shift now keeps it; a shift a rule keeps the nurse off stays open
  for cover. The message lists each one.
- **"Given away"** on the nurse's calendar and on the manager's calendar of the nurse.
- **A charge place says whom to ask an agency for:** "charge-qualified RN, ICU, Fri, Jan 8".
- **A nurse is told at once** when the manager logs an open swap request in the nurse's name.
- **An option card says when its figures are no longer today's:** "These figures are from when
  the options were made (Dec 24, 2026, 1:53 AM). Shifts, approved leave, a staff record, a rule
  or a setting has changed since; the schedule page shows today's figures." It comes up after a
  change of a shift in this schedule or an earlier one it looked back at, of a weekend or holiday
  shift that a nurse of the unit works in another unit's schedule for the same weeks, of approved
  leave, a staff record, preferences, the holiday list, and any rule or setting of the unit. It
  does not see another unit's schedule being generated again so that a nurse no longer works a
  weekend there. The stored figures are not worked out again: they are why the option was made.
  Changes of preferences, unit settings and holidays, rules added or removed, and what changed in
  a staff record, are now in the change log.
- **A run of weekends into the next schedule is named.** When the next schedule exists already,
  the earlier one's page and cards add: "Counting the schedule that follows ("Med-Surg Feb"), 2
  nurses work more than 2 weekends in a row: Ann Lee, Bea Cruz." No line when there are none.

### Changed

- **The dashboard shows the schedule that covers today**, by the hospital's clock: published
  first, then a draft, marked as a draft. If none covers today it says so and names the next one.
- **A full shift without a charge nurse is no longer "fully staffed".** Open places, shifts with
  no charge nurse and shifts missing a supervisor are shown separately.
- **"Logged by mistake" puts the nurse back on the shift.** Refused, with the reason, when
  somebody else has the place, a rule is in the way or the schedule is archived. When the shift
  is already over, the window and the change log say so.
- **Every page asks the same rule which schedule is real,** the one the fairness history uses:
  for a unit and a date the schedule published last, else the newest draft with somebody in it.
  A draft that a newer draft or a published schedule replaced has nothing waiting on the
  dashboard, the menu, To do, Callouts, Open Shifts or Shift Swaps, and is not in the callout
  trend.
- **A schedule archived without being posted counts nowhere.** One that was posted and archived
  later is a record of what was worked: its shifts that are over count on the leader summary, in
  the callout trend, and all its shifts in each nurse's weekends, holidays, hours and own
  calendar, on dates no other posted schedule took over. Nothing in an archived schedule waits for anybody.
  _(Corrected in 1.37.3: this said "only on the leader summary".)_
- **A withdrawn callout** (logged by mistake, or its leave cancelled) is in no total and reads
  "Withdrawn".
- **A callout or open shift is filled only while the replacement holds the place.** If that
  person was removed, called out or gave the shift away, it reads "Replacement left" and, while
  the place is empty, the callout counts as open on every page, the leader summary included.
  Cancelling the leave behind it closes it as withdrawn.
- **To do says who was added by hand** to a shift with an open callout or open shift, and how to
  close the request, instead of "Nobody is assigned yet".
- **Denying a swap asks first** and takes a reason if you want to give one. Both nurses read it
  in the app; the window names a nurse with no sign-in, whom you have to tell yourself.
- **The nurse's swap form says how far ahead it looks:** colleagues' shifts in the next 35 days.
- **The flag panel of the schedule page names the holidays** behind a Holiday Fairness flag, with
  their days, in the words of the shift's own window.
- **"Log Swap Request" says what happens next:** both nurses are asked on their phones and the
  request comes to you when both have agreed. For a nurse with no sign-in it says that you have to
  record the yes yourself. A shift of a draft shows the schedule's name and "draft".
- **Leave, Callouts, Open Shifts, Swaps and Staff are tables that fit the screen** from 768 px:
  no sideways scroll and no button over a name or a status. Each row has one main button and a
  "⋯" menu with the rest (Deny, Cancel leave, Close without a replacement, History). A long
  reason is on one line; click it to read it all. On a phone each row is a short card.
- **Dates read one way**, in messages and the change log too: "Sat, Jan 16", "Mon, Jan 4 –
  Wed, Jan 6", "Dec 21, 2026 – Jan 17, 2027". The rule problems, the notes under a generated schedule and
  the schedule's header do too. One day of leave is no longer written as a range.
- **Add Staff asks for a competency level.** Nothing is preselected.
- **The holiday exchange keeps every week's contract hours.** In 1.36.0 it could leave a nurse
  one shift short in a week and make it up in another. The figures under 1.36.0 are measured
  with this in place.
- **The Holiday Fairness flag names the holidays and their days:** "Ann Lee worked Thanksgiving
  (Thu, Nov 26) and Christmas (Fri, Dec 25); 2 of the 3 holidays she could work in the last
  twelve months, above her fair number of 0.9".
- **"Still high over six months" gives the real reason** when few nurses could take the weekends:
  "the only charge nurse free on all 4 weekends worked in this schedule", the only RN free to
  supervise a Level 2 nurse, or every other RN on leave, already working or at the weekend limit.
  It used to say only "no trade was possible". The schedule page says it too. How schedules are
  made is unchanged.
- **"Swap with" lists only swaps you could approve,** on the nurse's phone too. The check behind
  Approve is now asked for the lists, when a request is sent and when a nurse says yes. If things
  changed in between, the yes is refused with the reason and both nurses are told. Before, two
  nurses could agree to a swap that broke a rest or charge nurse rule. Also, both nurses are told when the
  manager records that they agreed. Only swaps ready for the manager are counted.
- **A decided leave request cannot be deleted,** and neither can a staff member with shifts,
  leave, requests or history: mark the person inactive.
- **PRN availability** counts dates in the coming period, not any date a nurse ever sent.

### Fixed

- **A schedule's page counted weekends in a row into a later schedule.** January's page could say
  "2 nurses over 2 weekends in a row" because of a February draft, while January's card said
  "none". The figure on pages and cards, the flag and the export now look back only; February
  shows the run. How schedules are made did not change: the generator still counts a later
  schedule that exists, so that it builds no run into it (same shifts as before, on both cards,
  in 12 of 12 runs of two rosters, half of them made before an existing schedule).
- "Log a Callout" kept the nurse chosen last. It now opens empty.
- "started on Feb 4, 2027" for a nurse who has not started yet reads "starts on".
- The dashboard's "Open Schedule" buttons were cut off on a tablet (768 px).
- Manager pages open without a sign-in no longer fill the browser's console with 401 errors.
- The dashboard, the menu badges, the analytics page and the schedule page each counted for
  themselves and could disagree. They now share one count.
- **Add Staff filled in yesterday's date** when the page had been open since the day before.
  The hire date is now today at the hospital at the moment the window opens.
- The small trend lines on the dashboard were made-up numbers. They are gone.
- Old entries in the change log show names, plain words and dates instead of record numbers and
  codes. The stored entries are not changed.
- A failed Excel import and a failed generation show a sentence, not the raw error.
- The first-steps guide no longer counts a schedule that holds only cancelled records.
- A denied swap's reason no longer reads "(10 needed).;".

### Files

- New: `src/lib/staffing/shift-counts.ts`, `src/lib/staffing/schedule-work.ts`,
  `src/lib/staffing/prn-readiness.ts`, `src/lib/callout/callout-counts.ts`,
  `src/lib/schedules/place-now.ts`, `src/lib/queue/`, `src/lib/leader/`, `src/app/queue/`,
  `src/app/leader/`, `src/app/api/queue/`, `src/app/api/leader/`,
  `src/app/api/prn-availability/missing/`, `src/components/queue/`, `src/components/leader/`,
  `src/components/ui/list-table.tsx`, `src/components/ui/row-actions.tsx`,
  `src/components/leave/leave-table.tsx`, `src/components/callouts/callout-table.tsx`,
  `src/components/open-shifts/`, `src/components/swaps/swap-table.tsx`,
  `src/lib/coverage/replacement-left.ts`, `src/lib/scenarios/schedule-fairness.ts`,
  `src/lib/scenarios/changed-since.ts`, `src/components/schedule/stale-figures-note.tsx`,
  `src/lib/staff/figure-fields.ts`, `src/lib/holidays/log-holiday-change.ts`,
  `src/lib/engine/scheduler/weekend-reasons.ts`, `src/lib/swap/window-words.ts`,
  `src/lib/auth/can-sign-in.ts`, `src/components/swaps/deny-swap-dialog.tsx`,
  `src/lib/scenarios/runs-into-next.ts`, `src/lib/rules/logged-rule.ts`
- Changed: `src/lib/schedules/`, `src/lib/leave/`, `src/lib/callout/`, `src/lib/swap/`,
  `src/lib/notifications/`, `src/lib/date/display.ts`, `src/lib/audit/words.ts`,
  `src/components/staff/staff-table.tsx`, `src/components/ui/entity-history-dialog.tsx`, the
  dashboard, notifications, analytics, callouts, open-shifts, leave and swap routes and pages,
  the menu, the command palette, `src/app/globals.css`; the schedule and scenarios pages and
  routes; `src/lib/engine/rule-engine.ts` (dates in rule texts) and `scheduler/runner.ts`,
  `group.ts` (the stored text of a failed run); `closing-phase.ts`, `holiday-exchange-step.ts`,
  `contract.ts`, `holiday-share.ts`, `rules/weekend-holiday-fairness.ts`, `holiday-history.ts`
  (holiday exchange and flag). Only a schedule with a holiday and an earlier schedule can come
  out differently from 1.36.0.
- Removed: `src/components/ui/sparkline.tsx`

## [1.36.0] - 2026-12-24

Holidays are counted over the last twelve months, not from January 1, and shared more evenly
over them. This is a partial fix: a nurse can still work both Thanksgiving and Christmas while
a colleague works neither. No database change.

### Added

- **The last step of every schedule: a holiday exchange.** A nurse ahead of the others over
  twelve months hands a whole holiday (Christmas with both its days) to a nurse of her role
  who is behind, for the same number of other shifts. It is kept only when nothing the app
  checks gets worse: the hard rules, places filled, charge nurses and supervisors, agency
  shifts, staff overtime, missed wishes, every weekend figure the options are compared on, and
  (since 1.37.0) each nurse's contract hours in every week.
- **What it cannot do.** Holidays are still given out without a look at earlier schedules; only
  this last step reads them. In twelve schedules over Christmas, each made after one over
  Thanksgiving, 39 times a nurse works both while a colleague of her role had both free and
  works neither (57 without the exchange). The card names each of these nurses.
- **A line on the option cards and the schedule page:** "Holidays worked per nurse over the
  last twelve months: 1 to 3.", with the nurses who have few or many, their fair number and
  why. It appears once an earlier schedule had a holiday in it. The export has two new
  columns and Analytics a table, "Holidays Over Twelve Months", from the same count.

### Changed

- **One count of holidays everywhere, from shifts really worked.** The generator, the Holiday
  Fairness flag, the cards, the export and Analytics read it. A holiday on approved leave or
  before the hire date is not held against a nurse. Every regular nurse of the unit has an
  equal share within her role, full-time or part-time. Christmas Eve and Christmas Day are
  still one holiday.
- **The Holiday Fairness flag** compares a nurse with her own fair number over the twelve
  months, no longer with the average of the calendar year.
- The holiday ledger in the database is still written, but no fairness figure reads it.

### Fixed

- **Leave approved while a schedule was being made could be ignored.** The schedule was
  written with the nurse on it. Now leave is read again at the moment of saving: if she would
  work on a day of it, nothing is saved, the earlier draft stays, and the page says for whom
  and to generate again.
- **First schedules are as in 1.34.2 again.** 1.35.2 kept every week's contract hours in every
  weekend trade, and so changed 23 of 78 schedules that had no earlier one. The rule now holds
  only where a nurse with too many weekends gives one away, the trade 1.35.0 added.
- **"Not yet hired" could stop nurses who are at work.** A nurse added by hand gets today as
  her hire date, and in the evening in Texas the form filled in tomorrow; older imports hold
  the day of the import. All of them were refused for earlier shifts. Now a hire date blocks
  only while it is still ahead of today at the hospital, and the form starts with today there.
- **A fairer schedule could be left out of the comparison.** After earlier schedules the app
  compares up to fifteen, but made only thirteen when the best so far had nothing left to
  improve above the six-month weekends. In one measured schedule that cost a single-day
  weekend for nothing. Now all fifteen are always made.
- **A missed wish could move from one nurse to another who already had more of them** to even
  out weekends over six months. That is no longer counted as equal.

### Measured

174 schedules (first ones, and rosters in chains of two or three, some over Thanksgiving,
Christmas and New Year), each also made by 1.34.2 from a copy of the same database:

- All 90 first schedules are the same, Fairness and Cost. All 786 schedules 1.34.2 built and
  compared are built and compared again, so nothing it could choose is lost.
- Fairness Optimized: in every schedule that differs, the first step of the fairness order
  that differs is better. Later steps can be worse: in 6 of 84 later schedules a nurse has a
  shorter run of weekends, or fewer missed wishes, and others have more weekends over the
  limit or more single days; in 4 more a smaller gap over six months costs one to five
  single-day weekends. In all, missed wishes 497 (500), weekends over the limit 47 (57),
  single-day weekends 418 (445); places filled and staff overtime the same.
- Cost Optimized, 75 schedules: 3 are less fair and $136 to $340 cheaper, 5 are fairer on an
  early step and less fair on a later one. One is less fair and $762 dearer: the old one took a
  nurse below her contract hours, and now there is one that does not.
- The holiday exchange alone, against the same version without it, 132 schedules: none is worse
  on any step, Fairness or Cost. The widest gap in holidays between two nurses of a role is on
  average 2.06 instead of 2.45 (Cost 2.54 instead of 2.89), and flags for holidays in later
  schedules 176 instead of 343. Measured on 1.37.0; before the exchange kept every week's
  contract hours it was 2.03, Cost 2.41 and 164 flags, with 72 weeks of nurses cut below
  contract in 26 Fairness schedules. Now it cuts none.
- **Worse than 1.35.2 with nothing better on an earlier step,** from the corrections below and
  not from the exchange. Four schedules: Fairness, a gap of 3 weekends over six months instead
  of 2 (one schedule), one more single-day weekend (two schedules: 5 for 4, 2 for 1). Cost, one
  schedule: $93,024 instead of $92,202, two nurses over the limit of weekends in a row instead
  of one, a gap of 3 instead of 2, and one agency shift instead of none. There the $92,202
  schedule is still built, but it now gives a nurse fewer contract hours than the new Fairness
  schedule does, and one that cuts nobody goes first; the cheaper offer, which named Raymond
  Patterson (132 to 120 hours), is gone. Five more schedules have one more weekend day off not
  met.
- It does not come out even everywhere. On rosters that are short of nurses, or where a nurse
  arrives with many holidays, some still have three or four when others have one. The line
  names them.
- **Making a schedule after earlier ones takes longer than in 1.34.2,** about 1.8 times on
  average: an eight-week Med-Surg schedule of the sample hospital 41 seconds (28), a six-week
  one of a short roster 13 (7), measured on 1.35.2. No build can be left out without risking
  a fairer choice. First schedules take as long as before.

### Files

- New: `src/lib/holidays/holiday-groups.ts`, `src/lib/history/holiday-history.ts`,
  `src/lib/engine/scheduler/holiday-share.ts`, `holiday-exchange-step.ts`
- `src/lib/engine/scheduler/`: `closing-phase.ts`, `weekend-share-step.ts`, `runner.ts`,
  `contract.ts`; `src/lib/history/`: `fairness-history.ts`, `load-fairness-history.ts`
- `src/lib/engine/rule-engine.ts`, `rules/weekend-holiday-fairness.ts`;
  `src/lib/scenarios/`: `fairness-order.ts`, `variant-wording.ts`;
  `src/lib/holidays/holiday-tracking.ts`, `src/lib/staffing/hours-against-contract.ts`
- `src/lib/staffing/hire-date.ts`, `staff-form.tsx`, `scoring.ts`, `local-search.ts`
- `weekend-share-note.tsx`; the scenarios, schedule and Analytics pages and routes; the export
- Tests: `holidays-twelve-months.test.ts`, `holidays-across-schedules.test.ts`,
  `regeneration-write.test.ts`, `fairness-regular-staff.test.ts`,
  `never-worse-than-1342.test.ts`, `hire-date-import.test.ts`, `hire-date.test.ts`

## [1.35.2] - 2026-12-24

Fixes after an independent check of 1.35.0. What was only said about the six-month share of
weekends is now true by construction. No database change.

### Fixed

- **Being owed a weekend can no longer outweigh overtime or a wish.** 1.35.0 said it weighed
  less than an overtime shift and any missed wish. Against 8 hours of overtime, or a Saturday
  or Sunday off when two shifts were swapped, it did not. Now it is only looked at between
  nurses, or swaps, that are equal on overtime and on missed wishes.
- **A weekend trade never takes a week below a nurse's contract hours.** Her hours over the
  whole schedule already stayed the same, but the trade could move them from one week to
  another. This holds for both nurses and for a third one in between.
- **Only a nurse who is behind may get more weekends than anybody of her role worked before
  the trade.** Any nurse with an earlier schedule could, up to the weekend limit.
- **Export:** the two columns about six months are left out when there is no earlier schedule,
  as the line on the cards is.

### Measured

138 schedules, each also made by 1.34.2 from a copy of the same database:

- Every one of the 633 schedules 1.34.2 built and compared is built and compared again, but
  for 20 that were left out because the fairest found could not be improved, and those where a
  trade would have taken a week below contract hours.
- In Fairness Optimized the first step of the fairness order on which a schedule differs from
  1.34.2 is better in all but two. _Corrected in 1.36.0:_ one had a wider gap over six months
  for $42 more, one a single-day weekend more for nothing. 1.36.0 fixed both. Missed wishes
  496 (500), weekends over the limit 48 (53); places filled and staff overtime the same.
- No Cost Optimized schedule is less fair on any step unless it is cheaper, or fairer on an
  earlier step. All together, staff overtime is the same, missed wishes are 537 (540), and
  weekends over the limit are 87 (85), each time in a cheaper schedule.
- The gap over six months is on average 3.2 weekends, 3.8 with 1.34.2.
- First schedules differ from 1.34.2 in 23 of 78, only through the contract-hours rule, with
  the same totals of everything the options are compared on.

The app's cost estimate has no extra pay for weekends, so a trade never changes the cost.

### Files

- `src/lib/engine/scheduler/`: `scoring.ts`, `greedy.ts`, `agency.ts`, `local-search.ts`,
  `closing-phase.ts`, `weekend-fair-number.ts`; the export route; tests; docs.

## [1.35.1] - 2026-12-24

Fixes after the review of 1.35.0: sharing weekends over six months never costs a wish or a
dollar for nothing, and nobody is scheduled before her hire date. No database change.

### Fixed

- **Two Fairness schedules had one and two more missed wishes than version 1.34.2 made from
  the same start.** 1.35.0 also made schedules without the six-month share, to fall back on,
  but they were not the old ones: a small rule that settled ties was gone, and their weekend
  trade already worked on six months. Now they are made exactly as in 1.34.2, and the
  six-month trade is tried on top and kept only when nothing above it gets worse. So
  Fairness Optimized is never worse than without the share on cover, overtime, wishes,
  weekends in a row or the weekend limit.
- **Two Cost Optimized schedules were a little less fair at the same price, or for two
  dollars more.** Same cause. The schedules without the share are now always made when
  nurses arrive with weekends in a row, so the cheap ones of 1.34.2 are always there to
  choose from.
- **Nobody is scheduled before her hire date.** A nurse entered ahead of her first day could
  get shifts before it. Generating, open shifts, callouts, swaps and adding by hand now all
  refuse it with the same words: "not yet hired: starts Mon, Feb 1". Her contract hours
  count from that day too. Without a hire date nothing changes.
- **A blank hire date in the Excel import stays blank.** It was stored as the day of the
  import, which would now block her before that day. A value that is not a date is left
  blank, with a warning that names the row.

### Added

- **The cards and the schedule page name nurses far above their fair number of weekends,
  with the reason,** for example "Still high over six months: Ann Lee, 9 weekends (fair number
  3.4; the full-time RNs below their number already work the weekend limit, 3 of 4)". Before, only the nurses far below were named. A nurse below who works the limit now
  reads so, instead of "no trade was possible".

### Measured

The 14 rosters of 1.35.0 with three seeds each, 138 schedules, each also made by 1.34.2 from a
copy of the same database, so the two never compare different histories:

- 89 of 138 Fairness schedules are the same. In every other one the first step of the
  fairness order on which the two differ is better. Missed wishes 496 (500 before), weekends
  over the limit 49 (54), nurses with too many weekends in a row 28 (31); places filled and
  staff overtime the same.
- Of 66 Cost Optimized schedules made by both, 46 are the same; the others are cheaper, or
  cost the same and are fairer. The Cost option is now offered on three schedules where it
  was not, and no longer on one, where it would save nothing.
- The gap over six months is on average 3.2 weekends, 3.8 with 1.34.2. It is wider in 3 of 60
  schedules, each time because of a step that comes first: a missed wish less, or one weekend
  in a row less.
- No schedule changed because of the hire date: no roster here has one inside its dates.
- Later schedules take about half as long again as with 1.34.2: up to fifteen are made, not
  ten. First schedules take the same time.

### Files

- `src/lib/engine/scheduler/`: `weekend-share-step.ts`, `weekend-fair-number.ts`,
  `runner.ts`, `index.ts`, `scoring.ts`, `types.ts`, `greedy.ts`, `local-search.ts`,
  `agency.ts`, `eligibility.ts`, `contract.ts`, `validate-output.ts`;
  `src/lib/staffing/hire-date.ts` (new); `src/lib/coverage/place-check.ts`;
  `src/lib/swap/swap-check.ts`; `src/lib/history/fairness-history.ts`;
  `src/lib/import/parse-excel.ts`; `src/lib/scenarios/fairness-order.ts`,
  `variant-wording.ts`; `src/components/schedule/weekend-share-note.tsx`; the `scenarios` and
  `schedules/[id]` routes; tests; docs.

## [1.35.0] - 2026-12-24

Weekends are shared over six months, not one schedule at a time. Founder decision of
2026-12-23: a part-time nurse's share is in proportion to her hours. No database change.

### Added

- **The fair number of weekends looks back six months.** The app counts the weekends each
  regular nurse worked in the 26 weeks before the schedule and in the schedule itself, and
  works out her fair number for that whole time from her hours and the weekends she was
  here. Approved leave and the time before her hire date are not held against her, so
  nobody makes up for leave and a new nurse is not loaded with weekends.
- **It decides who goes first for a weekend.** Among nurses who are otherwise equal, the
  one furthest behind her number. It weighs less than an overtime shift, a missed wish, the
  weekend limit and weekends in a row; in the Fairness schedules it weighs more than cost.
- **A nurse a whole weekend or more above her number can give one away.** Before, the
  weekend trade only helped nurses clearly below. That left part-time nurses with too many:
  nobody was a whole weekend behind, but everybody a little.
- **The fairness order has one more step,** the widest gap in weekends over six months,
  after "total weekends over the limit". Single-day weekends and weekend days off are now
  steps 10 and 11.
- **The cards and the schedule page say both figures:** "Weekends worked per nurse in this
  schedule: 1 to 2. Over the last six months, this schedule included: 5 to 7." and "Still
  low over six months: ..." with the reason. Options made before this version keep their
  words.
- **Export:** two columns in the Per-Staff List, the weekends over six months and the fair
  number. **Analytics:** a table with the same numbers.

### Changed

- **Up to fifteen schedules are made and compared** when there are schedules before this
  one: five that use the record, five that do not use it to choose who goes first, and,
  when the best of those still has an open place, overtime, a missed wish, or too many
  weekends, five that count only weekends in a row.
- The older count of past weekends in the score is gone; the six-month number replaces it.

### Measured

14 rosters with three seeds each, up to three schedules in a row, 138 schedules, against
1.34.2:

- The first schedule of every roster is exactly the same, both options.
- Every schedule fills as many places as before. The number of overtime shifts of staff
  nurses is the same.
- In Fairness Optimized, the distance between the nurse furthest above her fair number and
  the one furthest below is on average 3.1 weekends after the second schedule (3.7 before)
  and 3.3 after the third (4.8 before). Nurses a whole weekend or more below: 50 and 31,
  before 103 and 78.
- Weekends over the limit 48 (51 before), nurses with too many weekends in a row 27 (31).
  Missed wishes 505 (504): in two schedules that started the same, one and two more.
- _Corrected in 1.35.2:_ this list was about Fairness Optimized. In Cost Optimized one
  schedule had one more overtime shift, weekends over the limit went from 83 to 85, and 18
  schedules were less fair on some step, several of them at the same or a higher price.
  1.35.1 fixed that.
- Not every schedule is better: on the rosters that are short of nurses (D and K) the gap
  over six months grew in some, because cover, overtime, wishes and the limit come first.
- Time, measured side by side: the sample hospital takes as long as before (52 seconds for
  the second and third schedule of both units, 56 before). A unit short of nurses takes
  longer, 14 seconds instead of 9, for the third five.

### Files

- `src/lib/engine/scheduler/`: `weekend-fair-number.ts`, `weekend-share-step.ts`,
  `closing-phase.ts`, `scoring.ts`, `runner.ts`, `index.ts`, `types.ts`, `greedy.ts`,
  `local-search.ts`, `agency.ts`; `src/lib/engine/rule-engine.ts`, `rules/types.ts`;
  `src/lib/history/fairness-history.ts`; `src/lib/scenarios/`: `variants.ts`,
  `fairness-order.ts`, `variant-wording.ts`; the export and `analytics` routes; the
  Analytics page; tests; docs.

## [1.34.2] - 2026-12-24

Fixes from the review of 1.34.1, and faster generating. No rule, threshold or weight
changed. No database change.

### Fixed

- **A shift could be left without anybody who can be charge.** The step that gives a staff
  nurse's overtime to agency looked only at the charge mark, which is set at the end. A
  nurse who was the only one able to be charge, not yet marked, could be replaced by an
  agency nurse who cannot. Every agency hand-over now checks this. No measured schedule
  had it.
- **Adding a nurse by hand could save an overlap.** The window lists her as unavailable,
  but the save itself checked only her unit training, so a window opened before the other
  unit published could still save her. Saving now asks the same rules as the window and
  gives the same reasons.
- **Cost Optimized was not always the cheapest.** Since 1.34.1 it left out the schedules
  made without counting earlier weekends. It is again the cheapest of all that were made.
- **Analytics counted weekends in archived and replaced drafts.** So did the list of shifts
  when a manager logs a swap, and the check on the dates a per-diem nurse takes back. All
  three now count the real schedule only.
- **A posting date survived one more way of withdrawing:** published, archived, made a
  draft, archived again. The repair at start now clears it.
- A step of "Generate all units" that failed is also written to the server log.
- The measured figures of 1.34.1 below: "over the weekend limit" was wrong. They are
  nurses with more weekends in a row than allowed.

### Changed

- **Generating is faster.** The app worked out the same dates again and again; it now
  remembers them. The schedules are exactly the same.

### Measured

14 rosters with three seeds each, up to three schedules in a row, 138 schedules:

- Fairness Optimized: every schedule the same as in 1.34.1.
- Cost Optimized: 8 of 138 differ, because it may again be any of the schedules made. In
  the case that showed it (stress roster B3, ICU) $58,132 instead of $58,171, with 2
  overtime shifts on one nurse instead of 4. Against 1.33.2, every Cost schedule that is
  less fair is now cheaper, or grew out of a different schedule before it.
- Remembering the dates changed no schedule. The three sample schedules of both units took
  105 seconds instead of 145, measured side by side; 1.33.2 took 91.

### Files

- `src/lib/engine/scheduler/`: `agency.ts`, `charge-flag.ts`, `runner.ts`, `group.ts`,
  `state.ts`; `src/lib/scenarios/variants.ts`; `src/lib/date/week.ts`;
  `src/lib/schedules/add-window.ts` (new); `src/lib/staffing/prn-save.ts`;
  `src/lib/history/repair-posting-dates.ts`; the routes `analytics`, `assignments`,
  `schedules/[id]/assignments`, `shifts/[id]/eligible-staff`; tests; docs.

## [1.34.1] - 2026-12-24

Only the real schedule counts, and a shorter run of weekends never costs anything more
important. Founder decision of 2026-12-23 on archived and duplicate drafts. No database
change.

### Fixed

- **A night lost its charge nurse to a shorter run of weekends (1.34.0).** On the roster
  that is short of nurses, one of two equal nurses was passed over for one weekend, and the
  rest of the schedule went another way. Now, when a nurse arrives with weekends in a row,
  the app also makes its five schedules without counting them, and compares all ten: cover
  first, then staff overtime, then preferences, then weekends in a row.
- **A staff nurse worked overtime while an agency nurse was free.** The last step of a
  Fairness schedule now gives such a shift to agency, also when it is the charge place.
- **A shift in an archived or replaced draft no longer keeps a nurse from cover.** A shift
  in another schedule counts only when that schedule is the real one for its unit and date:
  the published one, or the newest draft with people in it. The callout and open-shift
  lists, saving a replacement, swaps, leave approval, adding by hand, the generator, the
  rules, overtime and cost all ask the same question now. Another unit's real schedule
  counts in full, as before.
- **An empty new draft no longer hides the schedule nurses worked.**
- **Schedules withdrawn before 1.34.0 kept their posting date.** It is cleared once at
  start, where the change log shows that the schedule was withdrawn.
- The "Looked back at" line of one schedule could show for a moment under another one.

### Added

- **Reasons name the schedule:** "Already working ICU Night Shift on Mon, Jan 4, in
  "ICU Jan"", in the lists, the refusals and the rule messages.
- **"Not counted for cover or history: a newer draft covers these dates."** on the schedule
  list and at the top of the schedule's page, with the dates when only some are covered.
  "Looked back at" ends with the drafts that were passed over.

### Unchanged

- The rules: 10 hours of rest, no overlap, days in a row, and 60 hours in every 7 days.
  Every day of a long run is still flagged, so the manager can choose which one to free.
- Without archived, duplicate or overlapping drafts every schedule is the same as with the
  first two fixes alone.

### Measured

18 chains of schedules, 60 later schedules, against 1.33.2, Fairness Optimized:

- Shifts without a charge nurse or an ICU supervisor: 4 before, none now. No schedule is
  worse than before.
- Staff overtime: 79 shifts before, 81 now. Two schedules have one more (roster K, seeds 2
  and 3): each closes a night that had no charge nurse and no supervisor.
- Unmet preferences: 184 before, 175 now. Regular nurses with more weekends in a row than
  allowed: 55 before, 18 now (in a run that began in an earlier schedule: 49 before, 13
  now; version 1.34.0 had 6, and gave cover and overtime for it). Weekends over the
  weekend limit: 32 before, 30 now.
- Agency shifts: 190 before, 194 now; weekend agency shifts in a schedule's first two weeks
  21 before, 31 now. On Fairness a weekend shift may stay with agency rather than take a
  regular nurse over the limit.
- Schedules with none before them: 75 of 78 as in 1.33.2; three (roster G) have one nurse
  fewer with too many weekends in a row (her longest run is 2, not 3), from the last
  overtime step.
- Generating takes about twice as long when a nurse arrives with weekends in a row.

### Files

- `src/lib/history/`: `record-schedules.ts`, `load-real-work.ts` (new),
  `repair-posting-dates.ts` (new), `fairness-history.ts`, `load-fairness-history.ts`;
  `src/lib/engine/scheduler/`: `runner.ts`, `index.ts`, `agency.ts`, `eligibility.ts`;
  `src/lib/scenarios/variants.ts`; `src/lib/engine/rule-engine.ts` and six rules;
  `src/lib/staffing/`: `outside-assignments.ts`, `outside-conflicts.ts`,
  `overtime-flag.ts`; `src/lib/coverage/`: `place-data.ts`, `place-check.ts`,
  `staff-history.ts`, `find-candidates.ts`; `src/lib/callout/escalation.ts`;
  `src/instrumentation.ts`; the schedule, staff, callout and open-shift routes; the
  schedule and scenarios pages.

## [1.34.0] - 2026-12-23

Fairness across schedules, stage 1: weekends in a row. A schedule now knows who worked the
weekends before it. The founder gave the go on 2026-12-23. No database change.

### Fixed

- **A third weekend in a row across two schedules.** A build could see only the 7 days
  before its first day. So a nurse who worked the last two weekends of January could get
  the first weekend of February too, and the card said "none over 2". In 6 of 6 chained
  tests this happened to regular nurses. The run is now counted from the schedules before,
  over every unit the nurse works in, at every step of the generator, in the rule, on the
  cards, on the schedule page and in the export.
- **Unpublishing clears the posting date.** A schedule that was withdrawn and then archived
  looked like one that had been worked. Archiving a draft clears a date left from before.

### Added

- **"Looked back at: Med-Surg Jan 2027 (draft), ICU Jan 2027 (published)"** on the page
  where schedules are generated, on both option cards and on the schedule page: which
  earlier schedules were read. Without any: "No earlier schedule found: everyone starts
  level." Options made before this version show nothing new.
- **Which schedule counts.** For each unit and day: the newest published one (also when it
  was archived later), else the newest draft. A schedule archived without ever being
  published does not count. Cancelled records are not work.
- **"counting the weekends before this schedule"** on the card, the schedule page and the
  flag, when a nurse's run began in an earlier schedule.
- **The schedule page shows weekends in a row** as the schedule stands now, changes by hand
  included.
- **Export:** a last column, "Most Weekends in a Row (Earlier Schedules Counted)".
- **Import and demo reset say** that the record of weekends and holidays worked goes too.

### Unchanged

- Rest, days in a row, 60 hours, overtime, contract hours and cost read the same 7 days as
  before; a test compares every other rule with and without the earlier schedules.
- The limit stays a wish, not a rule: a place is never left open for it.
- The fair number of weekends is still about one schedule. Weekends and holidays over
  several schedules are the next two stages.

### Measured

18 chains of two or three schedules, six kinds of roster, 60 later schedules, against
1.33.2, Fairness Optimized unless said:

- Nurses over the limit across a join: 49 before, 6 now; 5 of the 6 are on the roster that
  is short of nurses. Cost Optimized: 31 before, 12 now. The cards now count every one of
  them; before, 49 cards of the 205 checked were wrong.
- Places filled: the same, all of them. Shifts without a charge nurse: 2 before, 1 now, all
  on the short roster (one chain gained one, two chains lost one).
- Staff overtime: 79 shifts before, 82 now. Unmet preferences: 184 before, 175 now.
- Agency shifts: 190 before, 192 now. More of them are at a schedule's start: weekend
  agency shifts in the first two weeks went from 21 to 31.
- A schedule with none before it is the same as in 1.33.2, all 78 of them.
- Cost Optimized never beat Fairness Optimized on the fairness order.

### Files

- `src/lib/history/record-schedules.ts`, `fairness-history.ts`, `load-fairness-history.ts`
  (new), `src/lib/engine/rule-engine.ts`, `src/lib/engine/rules/weekend-holiday-fairness.ts`,
  `src/lib/engine/scheduler/`: `state.ts`, `understaffed.ts`, `weekend-run-facts.ts`,
  `weekend-runs.ts`, `weekends-worked.ts`, `weekend-limit.ts`, `closing-phase.ts`,
  `choice.ts`, `scoring.ts`, `greedy.ts`, `local-search.ts`, `repair.ts`, `agency.ts`,
  `levelling.ts`, `overtime-relief.ts`, `index.ts`, `runner.ts`;
  `src/lib/scenarios/fairness-order.ts`, `variant-wording.ts`; the schedule, schedule
  history (new) and export routes; the scenarios, schedule and import pages and the demo
  banner.

## [1.33.2] - 2026-12-23

The weekend share says the same thing everywhere, and gives the real reason. From an
independent review of 1.33.0 and a browser test of 1.33.1. The database is unchanged.

### Fixed

- **One fair number.** The option cards, the schedule page, the weekend trade and the
  check on the finished schedule now use one function. Before, a nurse with leave on one
  day of every weekend was left out of the card's sums and kept in the trade's. A weekend
  a nurse worked is one she had, even with leave on its other day.
- **Nobody is measured against weekends she could not work.** A fair number is never above
  the weekends the nurse had; the rest is shared by the others of her role. Weekends
  before her hire date are not held against her ("started on Jan 17, 2027").
- **Leave outside the schedule no longer counts.** At a schedule that starts on a Sunday or
  ends on a Saturday, the one day inside stands for the weekend, for worked and free alike.
- **The reason a nurse stays low is the real one.** "Trading weekends would have made the
  schedule worse in another way" is said only then, only for a nurse a trade would have
  helped, and with the way ("more unmet preferences"). When the trades helped nobody, the
  card says "no trade was possible".
- **The schedule page no longer says "(no reason known)"**: it gives the count alone.
- **"Less fair because" names every step on which Cost is worse,** not only the first. A
  card with a longer run of weekends in a row mentioned only its overtime.
- **"Fill Rate 100%" means every place is filled.** 251 of 252 read 100%; now 99%. The same
  on the dashboard, Analytics and the score bars.
- **No pronoun guessed from a name:** "James Wilson can no longer take this shift." The
  same in the swap check and one import warning.
- **Plain words for codes** in Recent Activity, the change log and its download, and the
  history windows: "Open shift", "by the nurse manager".

### Changed

- **Nurses outside the weekend share have their own line:** "Not in the weekend share:
  Emily Cooper (weekend-exempt)." The range and "Still low" cover only nurses who share,
  so one exempt nurse no longer makes every range start at 0.
- **Single-day weekends say what they count:** "1 single-day weekend not asked for; 9 more
  follow a nurse's own day off", so the numbers add up to what the calendar shows.
- **The export's column is "Weekends Worked (All Units)"** and counts shifts in other
  units' schedules, as the cards do.
- **The check on the finished schedule also compares who works the public holidays.**

### Measured

On the same 102 test schedules, every generated schedule is identical to 1.33.0, both
options: none of the test rosters has a case the new fair number treats differently in
the trade. On all 181 option cards the names under "Still low" match the trade's own view
and a separate recount.

### Files

- `src/lib/engine/scheduler/weekend-fair-number.ts`, `weekend-share-step.ts`,
  `closing-phase.ts`, `runner.ts`, `src/lib/engine/rule-engine.ts`,
  `src/lib/engine/rules/types.ts`, `src/lib/scenarios/fairness-order.ts`,
  `variant-wording.ts`, `variant-facts.ts`, `src/components/schedule/weekend-share-note.tsx`,
  `src/lib/staffing/percent.ts`, `src/lib/audit/words.ts` (new), the export, schedule,
  scenarios, dashboard and analytics routes, and the audit, dashboard, schedule, analytics,
  open shifts and swaps pages.

## [1.33.1] - 2026-12-23

Three fixes from the browser re-test of 1.32.11. The schedules the generator makes and the
database are unchanged.

### Added

- **A nurse can withdraw her own swap request** until the manager decides it, also after
  her colleague agreed. A swap needs both nurses to agree (founder, 2026-12-23), but she had
  no way to say that she no longer does. "Withdraw request" on her Swaps page asks once
  more; the request is stored as cancelled with "Ann Lee withdrew the request", the manager
  sees that in the table, and the colleague is told once. No shift moves. It works for open
  requests too. A decided request is refused (409), another nurse's too (403).

### Fixed

- **The Open Shifts page says one thing about who can take a shift.** The window showed
  "replacement candidates found", saved when the request was made, above "None of your
  staff can take this shift". Now the best nurse or the reason nobody can take it is shown,
  both from the check made when the list is read. If that check fails, the page says so
  instead of showing the saved list.
- **A closed request says what happened:** "Filled by Bea Hill" or "Nobody was assigned". It
  still recommended a nurse, even one on leave that day. The column is now "Recommended or
  Assigned".
- **A raised hand that no longer fits** reads "She can no longer take this shift." and has
  no working Approve button.
- **One is singular:** "1 open callout", "1 request in total", and the same on the leave,
  setup, audit, availability, staff, dashboard and Schedule Variants pages.
- **Smaller wording:** the nurse's swap cards say Day or Night; a swap the manager entered
  no longer reads as if the other nurse had asked; the history windows say "Agency
  Requested" instead of "agency called"; the entry for a new coverage request says how many
  of your staff could take it at that time.

### Files

- `src/lib/swap/withdraw-request.ts`, `src/components/swaps/withdraw-request.tsx`,
  `src/lib/coverage/request-view.ts` (new), `src/lib/swap/swap-agreement.ts`,
  `src/app/api/swap-requests/route.ts`, `src/app/api/swap-requests/[id]/route.ts`,
  `src/app/my/swaps/page.tsx`, `src/app/swaps/page.tsx`, `src/app/api/open-shifts/route.ts`,
  `src/app/open-shifts/page.tsx`, `src/lib/coverage/reopen-open-shift.ts`,
  `src/lib/leave/approve-leave.ts`, `src/lib/notifications/notify.ts`,
  `src/components/ui/entity-history-dialog.tsx`, `src/components/staff/staff-detail-dialog.tsx`,
  and the audit, availability, callouts, dashboard, leave, options and setup pages.

## [1.33.0] - 2026-12-23

A nurse far below her share of weekends takes one in trade, and the option cards name
anyone who stays low. The database is unchanged.

### Added

- **The weekend trade.** The weekend limit is only a maximum, so a full-time nurse could
  end a six-week schedule with no weekend while colleagues worked two or three. The app
  now works out each regular nurse's fair number: the weekends worked by the regular
  nurses of her role, shared by FTE and by the weekends each is not on approved leave.
  A nurse a whole weekend or more below it takes one whole weekend, Saturday and Sunday,
  from a colleague of her role who has more, and gives two of her weekday shifts back. A
  third nurse may swap a weekday shift to make it fit. Nobody's number of shifts changes.
  Weekend-exempt nurses, nurses who asked to avoid weekends, per-diem and agency nurses
  have no share. A trade never moves a shift on a public holiday: who works a holiday
  is decided by the holiday score (`weekend-fair-number.ts`, `tradeWeekends` in
  `closing-phase.ts`).
- **A check on the finished schedule.** Each build is finished with and without the
  trades. The one with them is used only when it fills as many places, covers as many
  charge nurses and supervisors, adds no staff overtime, agency shift or night before
  leave, and is no worse on steps 1 to 9 of the fairness order
  (`weekend-share-step.ts`).
- **Weekends per nurse on both option cards and the schedule page:** "Weekends worked per
  nurse: 1 to 3." and, by name, anyone still a whole weekend or more below her share, with
  the reason when it is known. The schedule page shows it whether or not there are
  fairness flags. Options generated before this version show nothing new.
- **"Weekends Worked" in the Excel export,** on the Per-Staff List sheet.

### Changed

- **A Saturday or Sunday day off also gives way** when the nurse herself is a whole
  weekend or more below her fair number (founder, 2026-12-23). Before, it gave way only
  for another nurse's sake.

### Measured

On 102 test schedules, Fairness Optimized: nurses a whole weekend or more below their
share 235 to 112, nurses with no weekend 64 to 23, with the same places filled, staff
overtime and agency shifts. The trades were rejected by the check in 6 schedules, and in
no build did they change who works a holiday. One Fairness schedule came out worse on
single-day weekends, because the schedule generated before it had changed. Generation
took up to about a third longer.

### Files

`closing-phase.ts`, `weekend-fair-number.ts`, `weekend-share-step.ts`, `index.ts`,
`runner.ts`, `types.ts` (`src/lib/engine/scheduler/`); `fairness-order.ts`,
`variant-wording.ts` (`src/lib/scenarios/`); the scenarios, schedule and export routes;
the options and schedule pages (`weekend-share-note.tsx`).

## [1.32.11] - 2026-12-23

A swap between two nurses needs both of them to agree (founder, 2026-12-23). The schedules
the generator makes and the database tables are unchanged.

### Changed

- **A swap can be approved only when both nurses have agreed.** Before, a manager could
  approve a swap aimed at a colleague who had not answered, and both shifts moved. The
  nurse who asks agrees by asking; her colleague agrees on her own page. Until then the
  window does not offer Approve, and the server refuses (409): "Bea Hill has not agreed to
  this swap yet. It can be approved once Bea accepts." The window still checks the rules,
  so the manager can tell the nurses early that a swap would not be allowed.
- **A swap the manager logs for two nurses waits for both,** unless "Both Ann Lee and Bea
  Hill have agreed to this swap" is ticked. Without the tick both nurses are asked on their
  pages.
- **The Swaps table says where a request stands:** "Waiting for Bea Hill to agree", "Both
  agreed: ready for your decision", "Bea Hill declined". The line at the top counts what is
  ready and what waits for a nurse, and the button on a waiting row reads Review.
- **Open requests are unchanged:** they need only the nurse's own request.

### Added

- **"Record that Bea Hill agreed"** in the window, for a nurse who has no login and says so in
  person. It asks once more, stores what her own answer would, and the change log says that
  the manager recorded it. It does not approve the swap.
- **"You agreed"** on the nurse's page, with where the swap stands and "Decline after all"
  until the manager decides. Accept stayed on the page after she had pressed it.

### Fixed

- **A second tap on Accept** no longer sends the message or writes the log entry again.
- **An edit of a waiting request cannot name other shifts** (409) or change who has agreed.
- **The change log names the nurse** who asked for a swap on her own page, not the manager.
- The reason for a declined swap reads "Bea Hill declined the swap".

From the review of 1.32.10:

- **A saved option is applied only to a draft.** On a posted or archived schedule Apply
  replaced every shift, without a reason and without telling the nurses. The server refuses
  (409, "Only a draft schedule can take another option. Unpublish it first."), and the card
  says so instead of showing the button. Generate has refused this since it was built.
- **"Contact Agency" no longer tells volunteers "Open shift filled".** Nobody is assigned at
  that moment. Those who raised a hand are told once, when somebody is assigned or the
  request is cancelled, and the notice about the open shift stays until then.
- **A nurse put back on her own shift closes the open shift posted for her place,** with the
  reason, and the volunteers are told. It stayed open, and filling it left two nurses in one
  place.
- **"Generate all units" counts only shifts that are worked** when it says how many it
  replaces; records kept as history were included.

### Files

- `src/lib/swap/swap-agreement.ts`, `src/lib/swap/record-agreement.ts`,
  `src/lib/swap/approval-window.ts`, `src/components/swaps/agreement-panel.tsx` (new),
  `src/lib/swap/swap-request-state.ts`, `src/components/swaps/approval-preview.tsx`,
  `src/lib/notifications/notify.ts`, `src/app/api/swap-requests/route.ts`,
  `src/app/api/swap-requests/[id]/route.ts`,
  `src/app/api/swap-requests/[id]/validate/route.ts`,
  `src/app/api/practice-examples/route.ts` (the practice swap is agreed),
  `src/app/swaps/page.tsx`, `src/app/my/swaps/page.tsx`.
- Review fixes: `src/lib/coverage/cancel-open-shifts.ts` (new),
  `src/lib/schedules/replace-reasons.ts`, `src/lib/schedules/replace-assignments.ts`,
  `src/lib/schedules/hand-change.ts`, `src/lib/coverage/open-shift-status.ts`,
  `src/lib/notifications/open-shift-outcome.ts`, `src/lib/notifications/notify.ts`,
  `src/app/api/schedules/[id]/assignments/route.ts`, `src/app/api/open-shifts/[id]/route.ts`,
  `src/app/api/scenarios/[id]/route.ts`, `src/app/api/scenarios/generate/group/route.ts`,
  `src/app/scenarios/page.tsx`.

---

## [1.32.10] - 2026-12-23

Fixes from a full browser test of everything after posting. The schedules the generator
makes and the database tables are unchanged.

### Fixed

- **Applying a saved option no longer fails with a database error.** On a draft with a
  filled open shift, a callout or a swap request, Apply answered "FOREIGN KEY constraint
  failed" and nothing happened. Generating again did go through, but the old requests then
  named shifts that were gone, and their dates turned into dashes. Both now replace the
  schedule in one way: a shift that a request names is kept as history, so decided swaps
  and filled callouts keep their dates, shifts and names.
- **Requests still waiting are closed when the schedule is written again,** with the reason
  "The schedule was generated again" (or "Another option was applied to the schedule"):
  waiting swaps, open callouts, open shifts and agency requests. The nurses of a closed
  swap, and those who raised a hand, are told once.
- **A failed Apply or Generate is told in plain words,** not in the database's.
- **The change log says how many overtime hours a fill adds.** It said "(no overtime)" for a
  Friday fill that took a nurse to 48 hours, because the overtime mark sat on her Sunday.
  It now reads "(8 hours of overtime that week)", for callouts and open shifts.
- **"Contact Agency" does not say the shift is covered.** The message is "Agency request
  recorded for RN, ICU, Jan 4, 2027. Nobody is assigned yet." The shift stays under Pending
  as "Agency requested", and in the dashboard and sidebar counts, until somebody is assigned
  or it is cancelled.
- **Filling a shift leaves the record of the nurse who left as it was.** A nurse on approved
  leave read "Called out" on her page once her shift was filled.
- **The calendars draw only shifts that are worked.** A leave day still had a red "Night" on
  the nurse's calendar, and the manager's staff calendar drew cancelled shifts as normal
  ones. A call-out reads "Called out"; a shift the manager took a nurse off reads "Taken
  off" on her own calendar.
- **A shift nobody can take always reads "No Candidates"** and can always be opened with
  Review, to ask an agency. Some such rows had a dead button.
- **The reasons nobody can take a shift add up.** Each nurse is counted once, by the first
  rule that stops her.
- **A refusal shown to a nurse speaks to her:** "You are per diem and did not offer this date."
- **Log a Callout offers posted schedules only,** not drafts.
- **The Excel "Leave & Callouts" sheet has the role** on callout rows.
- **Nurse pages no longer ask for the demo status,** which left a 403 in the browser's log.
- "(1 day)" and "1 staff member has no hourly rate" instead of "(1 days)" and "1 staff has".

### Added

- **The swap window says "Ann Lee has not accepted this swap yet."** when it is so. A
  manager can still approve.
- **"Show all"** in the replacement lists for callouts and open shifts. The heading says
  "Recommendations" when nobody is left out.
- **A nurse's open-shift cards show the role,** and one card stands for two places open on
  the same shift ("2 places open").

### Files

- `src/lib/schedules/replace-assignments.ts`, `replaced-record.ts`, `replace-reasons.ts`
  (new), `src/lib/engine/scheduler/runner.ts` (the write only),
  `src/app/api/scenarios/[id]/route.ts`, `src/lib/schedules/hand-change.ts`,
  `src/app/api/schedules/[id]/route.ts`, `src/app/api/schedules/[id]/assignments/route.ts`,
  `src/app/api/staff/[id]/schedule/route.ts`, `src/app/api/practice-examples/route.ts`.
- `src/lib/coverage/open-shift-status.ts`, `visible-candidates.ts` (new), `fill-text.ts`,
  `place-check.ts`, `place-data.ts`, `src/lib/staffing/overtime-flag.ts`,
  `src/lib/callout/escalation.ts`, `src/lib/callout/posted-schedules.ts` (new),
  `src/app/api/open-shifts/route.ts`, `src/app/api/open-shifts/[id]/route.ts`,
  `src/app/api/callouts/route.ts`, `src/app/api/callouts/[id]/route.ts`,
  `src/app/api/dashboard/route.ts`, `src/app/api/notifications/route.ts`,
  `src/app/open-shifts/page.tsx`, `src/app/callouts/page.tsx`.
- `src/lib/nurse/schedule-helpers.ts`, `src/lib/nurse/board-shifts.ts` (new),
  `src/components/nurse/nurse-month-calendar.tsx`, `src/components/nurse/open-shift-board.tsx`,
  `src/components/staff/staff-calendar.tsx`, `src/app/api/my/open-shifts/route.ts`,
  `src/app/api/my/open-shifts/[id]/interest/route.ts`, `src/components/demo-banner.tsx`,
  `src/lib/layout/chrome.ts`.
- `src/lib/swap/swap-request-state.ts`, `src/lib/swap/shift-gone.ts` (new),
  `src/app/api/swap-requests/[id]/route.ts`,
  `src/app/api/swap-requests/[id]/validate/route.ts`,
  `src/components/swaps/approval-preview.tsx`, `src/app/swaps/page.tsx`,
  `src/app/my/swaps/page.tsx`, `src/app/api/schedules/[id]/export/route.ts`,
  `src/lib/text/count.ts` (new), `src/lib/cost/format.ts`, `src/app/leave/page.tsx`,
  `src/app/staff/page.tsx`.

---

## [1.32.9] - 2026-12-23

Fixes from a review of 1.32.6 and 1.32.7: messages that were not true in every case. The
schedules the generator makes and the database tables are unchanged.

### Fixed

- **A nurse her manager took off a shift is no longer told she is on leave.** When her
  record was kept, My Shifts said "your approved time off covers this date". It now says
  "Your manager took you off this shift." with the reason her notification gave. For a
  leave it says so, and when the cause is not known it claims none.
- **The schedule grid says "Leave" only for an approved leave.** Any other cancelled
  shift says "Taken off".
- **The swap window does not reassure over a warning.** With something to read below, the
  heading is "No rule blocks this swap, but read the note below" in amber, not "No safety
  rule is broken" in green.
- **Cost Optimized is not called the cheapest when nobody compared prices.** Options made
  while a pay rate was missing are picked on shift counts. Once the rates were typed in,
  the card said "The cheapest of the schedules built." How the choice was made is now
  stored with the option, and the card, the "Cost check" line and the page say it. An
  option from before this version that costs more at today's rates is not called the
  cheapest either.
- **A colleague's "accepted" note has the hospital's date.** In the evening it showed
  tomorrow's.
- **Cancelled records are not counted as nurses on the schedule.** A schedule with only
  such records cannot be published, and a nurse's rule notes are not shown on a shift she
  was taken off.
- **One message per nurse** when several of her swap requests are closed together, with
  the shifts of each. She got one for every request.
- **The guides and the 1.32.6 notes on a Level 1 nurse in a swap** said the wrong thing.
  She is always refused in the ICU and ER; in other units she needs a Level 5 nurse on
  the shift.

### Added

- Swap tests that were lost in 1.32.6: a shift at the same time, rest after the shift
  taken, an LVN as the only senior nurse, and agency nurses and unit training.

### Files

- `src/lib/schedules/hand-change.ts` (`cancelCauses`), `src/lib/nurse/schedule-helpers.ts`
  (`cancelledShiftText`), `src/app/api/staff/[id]/schedule/route.ts`,
  `src/app/api/schedules/[id]/route.ts`, `src/app/my/page.tsx`,
  `src/components/nurse/nurse-month-calendar.tsx`,
  `src/components/schedule/schedule-grid.tsx`, `src/app/schedule/[id]/page.tsx`,
  `src/lib/schedules/publish-wording.ts`.
- `src/components/swaps/approval-preview.tsx`, `src/app/api/swap-requests/[id]/route.ts`,
  `src/lib/swap/voided-swap-notices.ts`, `src/lib/notifications/notify.ts`.
- `src/lib/scenarios/fairness-order.ts` (`pickedOn`),
  `src/lib/engine/scheduler/runner.ts` (stores it), `src/lib/scenarios/variant-wording.ts`,
  `src/app/scenarios/page.tsx`, `src/app/api/scenarios/route.ts`.

---

## [1.32.8] - 2026-12-23

Per-diem days that save on every database, a way to close a callout that needs nobody,
and adding a nurse back after Remove. The schedule generator and the database are
unchanged.

### Added

- **Close without a replacement,** for an open callout. It asks for a reason ("Covered
  by a nurse added by hand", "The shift runs short", "Logged by mistake", or your own
  words), says what closing does, and shows the reason in the list and in the change
  log. Before, the Callouts page had no way to close one without choosing somebody. The
  server refuses a close without a reason (400).
- **Cancel request works after an agency was chosen.** Such an open shift, listed under
  "All", had no button at all.

### Fixed

- **A nurse taken off a shift by hand can be added back.** When a swap request, a
  callout or an open shift named her shift, Remove kept her record and Assign then
  refused her (409). Her record now works again, with overtime and holiday credit
  worked out as for any added nurse. A shift she called out of, gave away, or that an
  approved leave cancelled is still refused, and so is a day she is on approved leave.
- **A nurse taken off by hand no longer shows as "Leave"** on the schedule when her
  record was kept (since 1.32.6).
- **The note after Assign names the button:** "If this nurse covers it, choose "Close
  without a replacement" on the Callouts page."
- **A per-diem nurse's days can be saved on every database.** Availability rows are
  tied to one shared schedule record, which only the Excel import created. On a
  seeded database, or one imported without per-diem days, saving from the nurse's
  page or the manager's Record availability window failed with "Please try again."
  The record is now created when it is missing (`ensurePrnTemplateSchedule`), by the
  import, the seed and every save.
- **A day she is scheduled to work cannot be taken back.** Saving a list without it
  left her on a shift she "did not offer", and later checks blocked her. The save is
  now refused as a whole (HTTP 409) with the days named: "You are scheduled to work
  on Sat Jul 4 and Sun Jul 12. Ask your manager to take you off those shifts first."
  Posted and draft schedules count, archived ones do not. The message stays on the
  screen, those days are marked again, and the other changes are kept.
- **One row per nurse.** The app reads all of a nurse's rows together, so an older
  row brought back days she had removed. A save now leaves one.
- **The by-id route checks what the form checks** (`/api/prn-availability/[id]`):
  whose row it is, real dates listed once, an active per-diem nurse. Deleting no
  longer counts a shift that was swapped away.
- **Saving availability is in the audit log.** Only deleting was.
- **A nurse's save keeps the manager's note.** It was cleared every time she changed
  her days. Only a manager can clear it.
- **Days that could not be loaded cannot be overwritten.** When the saved days failed
  to load, the calendar opened empty and one tap on Save dropped every day she had
  offered. The nurse's page and the Record availability window now say so, offer Try
  again, and keep Save disabled until the days are on the screen.

### Files

- `src/lib/callout/close-callout.ts`,
  `src/components/callouts/close-callout-dialog.tsx` (new),
  `src/lib/schedules/hand-change.ts`, `src/app/api/callouts/[id]/route.ts`,
  `src/app/api/schedules/[id]/assignments/route.ts`,
  `src/app/api/schedules/[id]/route.ts`, `src/app/callouts/page.tsx`,
  `src/app/open-shifts/page.tsx`.
- `src/lib/staffing/prn-template.ts`, `src/lib/staffing/prn-save.ts`,
  `src/components/prn-availability/save-refused-note.tsx` (new),
  `src/lib/prn-availability.ts`, `src/app/api/prn-availability/route.ts`,
  `src/app/api/prn-availability/[id]/route.ts`, `src/app/api/import/route.ts`,
  `src/app/my/availability/page.tsx`,
  `src/components/prn-availability/record-availability-dialog.tsx`,
  `src/db/seed-core.ts`,
  `src/lib/prn-availability-load.ts`,
  `src/components/prn-availability/load-failed-note.tsx` (new).

---

## [1.32.7] - 2026-12-23

Lists that keep themselves up to date, the hospital's own date on the nurse pages, and
plainer words about cost and agency. The schedule generator, its choice of options and
the database are unchanged.

### Added

- **Lists read themselves again** when the tab comes back into view and every minute
  while it is in view: Leave, Open Shifts, Swaps, Callouts, and the nurse's schedule
  (with its open-shift list), time off, swaps and notifications. Never while a window
  or a drop-down list is open or something is being saved, and an answer from before a
  save is dropped. Filters and the place on the page stay (`lib/use-auto-refresh.ts`).
- **The agency line says whom to ask for:** "Ask for an LVN trained for Med-Surg". When
  the nurse who left was charge nurse and none of the hospital's own staff can take the
  place, the shift says to ask for an RN who can be charge nurse.

### Fixed

- **Tonight's shifts stay on the nurses' lists until midnight at the hospital.** The
  open-shift list and the swap choices used the UTC date, so from about 6 pm in Texas
  tonight's shifts were gone. The same for the manager's swap window, which also no
  longer offers a shift the nurse gave away, and for the "start date is in the past"
  check on a nurse's leave request.
- **No dollars are claimed when pay rates are missing.** Without every rate the options
  are compared by overtime and agency shifts, but the page still said "at least $50
  cheaper" and the card "the cheapest". They now say "Savings unknown: pay rates are
  missing for 3 staff." and, when it is so, "Fewer overtime and agency shifts." The
  "Cost check" line does the same. Which option is offered has not changed.
- **After a refused or failed action the reason is shown and the list is read again**
  on Callouts and Leave in every case. A failed "Find Replacement" says why instead
  of opening an empty list, and a leave request that is refused keeps its window open
  with what was entered. Error messages stay for 10 seconds instead of 3.

### Files

- `src/lib/use-auto-refresh.ts` (new), `src/app/leave/page.tsx`,
  `src/app/open-shifts/page.tsx`, `src/app/swaps/page.tsx`,
  `src/app/callouts/page.tsx`, `src/app/my/page.tsx`, `src/app/my/leave/page.tsx`,
  `src/app/my/swaps/page.tsx`, `src/app/my/notifications/page.tsx`,
  `src/components/nurse/open-shift-board.tsx`, `src/components/ui/toast.tsx`,
  `src/app/api/my/open-shifts/route.ts`, `src/app/api/my/swap-options/route.ts`,
  `src/app/api/assignments/route.ts`, `src/app/api/staff-leave/route.ts`,
  `src/app/api/scenarios/route.ts`, `src/app/scenarios/page.tsx`,
  `src/lib/scenarios/variant-wording.ts`, `src/lib/scenarios/variants.ts`,
  `src/lib/engine/scheduler/runner.ts` (a sentence moved to a constant),
  `src/lib/coverage/place-check.ts`, `src/lib/coverage/find-candidates.ts`.

---

## [1.32.6] - 2026-12-23

Shift swaps, and two dead ends in the schedule's shift window. The approval window
and the approval had different ideas of what a swap may do. The schedule generator
and the database are unchanged.

### Fixed

- **The approval window and the approval ask the same check** (new
  `lib/swap/swap-check.ts`). The window did not look at the 60 hours in 7 days, the
  days in a row or the roles, so it could say "No violations found" for a swap the
  approval then refused. Both now ask, for each nurse, the check that fills after
  posting use (the generator's hard rules, the role, the charge duty, the per-diem
  dates), with the shift she gives up already gone. The approval asks it inside the
  transaction that moves the shifts.
- **More swaps are refused, for rules the generator has always kept:** the on-call limits, a nurse called out that day, a
  deactivated nurse, a nurse who already has a record on that shift. **Fewer are
  refused by mistake:** a shift she has already given away no longer counts against
  her, and the ICU level and Level 2 supervision are asked in the ICU and ER only. The rule for
  a Level 1 nurse was loosened: every swap by one used to be refused, in every unit. Now
  she may take a shift outside the ICU and ER that has a Level 5 nurse on it, and is
  still refused in the ICU and ER. (Corrected in 1.32.9.)
- **A request that names a colleague needs one of the colleague's shifts.** Without it
  the request was saved, and approving it treated it as an open one. The window asks
  for the shift, and the server refuses the request (400).
- **A refused swap request keeps its window open**, with what was entered and the
  reason, for example that the same request is already waiting. The same for a
  refused approval.
- **Remove works for a shift named in a swap request.** The database keeps what a
  request points to, so Remove failed with no message. The record now stays as
  "cancelled" when a swap request, a callout or an open shift names it, and waiting
  requests for it are denied. A failure shows its reason in the shift window.
- **Assign says why it cannot add a nurse who already has a record on the shift**
  (called out, taken off, given away) instead of failing (409, was 500).
- **A shift given away in an open swap no longer shows the nurse as working it** on the
  schedule page.

### Added

- **The approval window says what will happen:** who takes which shift, and who becomes
  charge nurse. When a nurse ends the week above 40 hours it says so, with the hours,
  as a note. For an open request it says that the shift is posted as an open shift and
  is one nurse short until somebody takes it, and when it has no charge nurse.
- **The reason a request was denied is in the swaps table**, automatic denials included.
- **Both nurses are told when the app denies their request by itself:** another swap was
  approved, a leave cancelled the shift, or the shift was removed.
- **A note after Assign when the shift still has an open request:** "There is still an
  open request for this shift. Close it on the Callouts page if this nurse covers it."
  The app does not close it by itself.

### Files

- `src/lib/swap/swap-check.ts`, `src/lib/swap/voided-swap-notices.ts`,
  `src/lib/schedules/hand-change.ts`, `src/components/swaps/approval-preview.tsx`
  (new), `src/lib/swap/validate-swap.ts`, `src/lib/swap/swap-qualification.ts`
  (removed), `src/lib/swap/swap-request-state.ts`, `src/lib/leave/approve-leave.ts`,
  `src/lib/notifications/notify.ts`, `src/app/api/swap-requests/route.ts`,
  `src/app/api/swap-requests/[id]/route.ts`,
  `src/app/api/swap-requests/[id]/validate/route.ts`,
  `src/app/api/schedules/[id]/route.ts`,
  `src/app/api/schedules/[id]/assignments/route.ts`, `src/app/swaps/page.tsx`,
  `src/app/schedule/[id]/page.tsx`, `src/components/schedule/assignment-dialog.tsx`.

---

## [1.32.5] - 2026-12-23

Follow-ups to 1.32.3 (approving leave), from an independent review of it. The
schedule generator, swaps and the database are unchanged.

### Fixed

- **Applying a saved option no longer puts a nurse back on her leave days**
  (`PUT /api/scenarios/[id]`). An option holds the nurses as they were when it was
  made. With a leave approved since, applying it placed her on her leave again, and
  the schedule was then refused at posting ("Staff On Leave"). Those places are now
  left open and the message says so: "2 shifts were left open: leave was approved
  after this option was made." The history entry has the same sentence, and the
  overtime marks are worked out without those shifts.
- **A shift is over when it ends, on the hospital's clock** (new
  `lib/date/hospital-time.ts`). 1.32.3 went by the date, so a night shift still
  running at 1 am counted as over and got no callout. It now goes by the shift's
  start plus its length, in the hospital's time zone. The days until a shift are
  counted from the hospital's date too.
- **A nurse whose own leave was approved at the same moment is not recommended.**
  The candidates are looked up first and the leave is saved after that; each one is
  now checked again while saving. One who can no longer take the shift is not
  recommended and not told. If nobody is left, the open shift says No Candidates.
- **The Leave Management page reloads its list when a decision is refused**, so a
  request someone else has decided does not keep its Approve button.

### Added

- **The message after approving leave says what happened to her shifts**, for example
  "2 posted shifts were cancelled and cover requested; 1 shift was removed from the
  draft "ICU April" (fill it before posting)." The answer of the approve call has the
  numbers in `outcome`. A schedule that was posted and moved back to draft counts as a
  draft: no cover is requested, and the message names it.
- **`HOSPITAL_TIME_ZONE`**, an optional server setting: the hospital's time zone, for
  example `America/Denver`. Without it the app uses US Central (`America/Chicago`).

### Files

- `src/lib/date/hospital-time.ts`, `src/lib/leave/leave-outcome.ts`,
  `src/lib/leave/approved-leave.ts` (new), `src/lib/leave/approve-leave.ts`,
  `src/app/api/scenarios/[id]/route.ts`, `src/lib/scenarios/variants.ts`,
  `src/lib/coverage/reopen-open-shift.ts`, `src/app/leave/page.tsx`,
  `src/app/scenarios/page.tsx`.

---

## [1.32.4] - 2026-12-23

Follow-ups to 1.32.2 (who may take a shift after posting), from an independent
review of it. The rules themselves are unchanged, and so are the schedule
generator and the database.

### Added

- **A caution when a shift loses its supervisor.** When the nurse who leaves was the
  only Level 4 or above RN on an ICU or ER shift with a Level 2 nurse on it, or the
  only Level 5 on a shift with a Level 1 nurse, a replacement who does not solve that
  carries a caution on the Callouts and Open Shifts pages: "Ann Lee (Level 2) would
  have no Level 4 or above RN on this shift." She can still be assigned; the message
  after the save repeats it. Between candidates with the same score, one who restores
  the supervision comes first; agency stays last
  (`lib/coverage/place-check.ts`, `scoring.ts`).
- **An empty list says why.** When none of the hospital's own staff can take an open
  shift, the Open Shifts page shows one line, for example "None of your staff can take
  this shift. Of 12 trained for ICU who could cover an RN place: 9 past 60 hours in 7
  days, 3 on approved leave." The agency line may still be there.

### Fixed

- **An open shift nobody could take comes back when somebody can** (new
  `lib/coverage/reopen-open-shift.ts`). "No Candidates" was final and hidden from the
  nurses' board. It is now checked again each time a manager opens the Open Shifts page
  or a nurse opens her board, and goes back to Pending Approval, with an entry in its
  history. Nurses are not sent a second round of messages. A shift whose date has
  passed stays as it is.
- **An open shift cannot be posted for a place that has a callout**, open or filled, or
  that an open shift already filled (`POST /api/open-shifts`, HTTP 409), or for a nurse
  who was never on the shift (HTTP 400). No screen sends this.
- **A nurse whose raised hand is refused reads the real reasons**, for example "You
  can't take this shift. Ann Lee would work more than 60 hours in 7 days." It always
  said "rest hours, weekly hours, or competency".

---

## [1.32.3] - 2026-12-23

Fixes to what approving leave does to schedules. Found by an outside review of
1.32.0 and confirmed in the code. Approving leave treated a draft nobody had
posted, and an old archived schedule, like the posted one: it opened callouts and
open shifts for them and messaged nurses. The schedule generator, swaps and the
rules for who may take a shift are unchanged, and so is the database.

### Fixed

- **Approving leave looks at the schedule's status** (new
  `lib/leave/approve-leave.ts`). Posted: the shift is cancelled and a callout or an
  open shift is opened, and nurses who could cover it are told, as before. Draft:
  the shift is only cancelled, with an audit entry; the draft shows the place as
  open and generating again fills it. Archived: her shifts stay; only the overtime
  marks of those weeks can change (see below). Shifts with the status "confirmed"
  are now included; they were skipped.
- **A shift whose date has passed opens no coverage.** It is still cancelled. The
  date must be over in Texas (US Central) as well as on the server's clock, so a
  nurse calling in at 7 pm for tonight still gets a callout when the server runs
  on UTC. (A night shift still running after midnight got none either; corrected
  in 1.32.5.)
- **All or nothing.** The leave was saved as approved first and each shift was
  handled afterwards on its own. An error half way left the leave approved with
  some shifts untouched, and approving again did nothing. Now the leave and every
  change that follows from it are one transaction, and messages go out after it.
  After an error the manager reads "The leave could not be saved. Nothing was
  changed. Please try again."
- **Leave recorded as already approved is handled the same way**
  (`POST /api/staff-leave` with `status: "approved"`). It left her on her shifts.
  No screen sends this. It now also stores when it was approved and tells the
  nurse.
- **A decision is final** (`PUT /api/staff-leave/[id]`). Only a pending request can
  be approved, denied or edited (HTTP 409 otherwise: "This leave request was
  already approved, so it cannot be changed."). An approved leave could be turned
  into a denied one with her shifts still cancelled. A status the app does not know
  is refused (HTTP 400).
- **The overtime mark is right after leave.** When leave takes a shift out of a
  nurse's week, her other shifts that week are marked again in every schedule she
  has, archived ones included, as callouts and swaps already did. Removing the practice examples does this
  too.
- **The nurse sees why her leave was denied.** The manager's reason is on her Time
  off page ("Why it was denied: ...") and in her message, after the dates ("Denied:
  ...").

### Files

- `src/lib/leave/approve-leave.ts`, `src/lib/leave/leave-decision.ts` (new),
  `src/app/api/staff-leave/route.ts`, `src/app/api/staff-leave/[id]/route.ts`,
  `src/lib/schedules/generation-status.ts`, `src/lib/notifications/notify.ts`,
  `src/app/api/practice-examples/route.ts`, `src/app/my/leave/page.tsx`,
  `src/components/nurse/leave-request-card.tsx` (new).

---

## [1.32.2] - 2026-12-23

Fixes to what happens after a schedule is posted: callouts and open shifts. Found
by an outside review of 1.32.0 and confirmed in the code. The lists of
replacements and the buttons that save one each had their own copy of the safety
rules, and the copies had drifted apart. The schedule generator gives the same
results as before, and swaps and the database are unchanged. Approving leave works as
before, but the candidates it finds and the nurses it tells now follow the new check
too, so an open shift can start with fewer candidates or none.

### Fixed

- **One check decides who may take a shift after posting**
  (new `lib/coverage/place-check.ts`, `place-data.ts`). The Callouts list, the
  open-shift list, the nurses' open-shift board, assigning a replacement to a
  callout, approving or filling an open shift and approving a raised hand all ask
  it, and it asks the schedule generator's own rules (`hardRuleBlocks` in
  `lib/engine/scheduler/eligibility.ts`). New at this point: the 60-hour limit in
  every 7-day window (it was counted on the calendar week), the hospital's limit on
  days in a row, a PRN nurse's offered dates, ICU and ER competency and
  supervision, the role of the place, and the charge duty of the nurse who left.
  As before, her shifts are read from every schedule.
- **A refused save says why.** The answer is HTTP 422 with one sentence for each
  reason, for example "Ann Lee would work more than 60 hours in 7 days." Both pages
  show it. A nurse not trained for the unit now also answers 422 (it was 400).
- **A callout or an open shift is filled once.** The check and every change are
  one transaction, so two managers cannot both fill it: the second reads "This
  callout was already filled by Ann Lee." (HTTP 409). An error while saving changes
  nothing; before, a callout could be marked filled with nobody added.
- **A shift can be called out once.** Logging a callout for a shift that is
  already called out, cancelled or swapped away is refused (HTTP 409), and the Log
  Callout window no longer offers such shifts. Its buttons are off while saving.
- **An open shift cannot be posted for a nurse who still works the shift**, or
  twice for one place (`POST /api/open-shifts`, HTTP 409). A filled or cancelled
  open shift cannot be cancelled, reopened or filled again.
- **The overtime mark is right in every schedule.** After a callout is logged or
  filled, an open shift is filled, or an assignment is added or removed by hand,
  the nurse's week is marked again in every schedule she has that week, as swaps
  already did (`reflagOvertimeForWeeks`, renamed from `reflagOvertimeForSwap`).
- **The change log says what happened.** A filled callout read "assigned via
  overtime" for any regular nurse, on overtime or not. It now reads "Callout filled:
  Priya Nair assigned as an extra shift (no overtime)"; the last words come from the
  overtime mark. Approved and hand-filled open shifts read the same way.

### Changed

- In the Callouts list a nurse who works another shift that day is "Busy" only
  when the two shifts overlap or leave less than 10 hours of rest.

---

## [1.32.1] - 2026-12-23

Shift swap fixes, found by an outside review of 1.32.0 and confirmed in the code.
A nurse could have two swap requests waiting for the same shift; approving both
took the shift from the colleague who had just received it and gave it to the
second one, and nothing said so. Leave approval, callouts, open shifts and the
schedule generator are unchanged.

### Fixed

- **A swap is approved only while both shifts still belong to the nurses it
  names** (`app/api/swap-requests/[id]/route.ts`, new
  `lib/swap/swap-request-state.ts`). The check runs again inside the transaction
  that moves the shifts, for swaps with a colleague and for open swaps. When it
  fails nothing changes, nobody is notified, and the manager reads why: "This swap
  can no longer be approved: the shift on 2026-03-02 is no longer assigned to Ana
  Lopez. Deny this request." (HTTP 409; a shift that was called out or cancelled
  now also answers 409, it was 422.) The request's own status is saved in the same
  transaction as the shifts.
- **A decided request is final.** Only a pending request can be approved, denied
  or edited; a denied one could be approved by a hand-made call.
- **Approving a swap denies the other waiting requests for either shift**, with
  the reason "Another swap for this shift was approved." and an audit entry. Leave
  approval already did this for the shifts it cancels; both now use one function
  (`voidPendingSwaps`).
- **The same swap request cannot wait twice** (`app/api/swap-requests/route.ts`),
  from the manager's dialog or the nurse page: the same two shifts, or a second
  open request for one shift, answers "This swap request is already waiting for a
  decision." (HTTP 409). A nurse may still ask several colleagues about one shift;
  approving one of the requests denies the others.
- **The check before approval shows an out-of-date request**
  (`app/api/swap-requests/[id]/validate/route.ts`) instead of "No violations
  found".
- **A PRN nurse takes a shift in a swap only on a date she offered**
  (`lib/swap/validate-swap.ts`). The generator and the rule already required it;
  swaps did not. The three read the dates from one loader (new
  `lib/staffing/prn-dates.ts`). Agency staff are not subject to it.
- **A swap no longer marks overtime that is not there**
  (`lib/staffing/overtime-flag.ts`). Approval counted the shift a nurse was giving
  away as well as the one she took, so two nurses at 36 hours trading equal
  shifts were both marked. The mark shows in the schedule, on the nurse's page, in
  Analytics and in the Excel export's Overtime column. It is now recomputed after
  the shifts have moved, for each nurse in the swap and each week it touches, in
  every schedule she has that week (a Med-Surg swap can end the overtime of an ICU
  shift).
- **A shift a nurse no longer works does not stay marked as overtime.** The
  re-check after a swap, a call-out, a fill or a manual add or remove skipped
  called-out, cancelled and swapped-away shifts, so an old mark stayed on them.
- **The Excel export no longer lists a swapped-away shift** under the nurse who
  gave it up, in the grid or in the list by staff member
  (`app/api/schedules/[id]/export/route.ts`). Called-out and cancelled shifts were
  already left out.
- **Overtime marks that can still be out of date:** approving leave does not
  re-check them, and a call-out, a fill or a manual add or remove re-checks only
  its own schedule. Marks stored by earlier versions stay until the next such
  change in that nurse's week and schedule, or the next generation. The labor cost
  figures are worked out fresh and are not affected.
- **A nurse sign-in with no staff record is refused** by her notifications and by
  the list of colleagues for a swap (`app/api/my/notifications/route.ts`,
  `app/api/my/swap-options/route.ts`), as the other nurse routes do since 1.23.2.
  With a staff id in the address she could read another nurse's notifications,
  mark them read, or list swap options for another nurse's shift. Managers and
  sign-in off are unchanged.
- **A refused denial is shown** (`app/swaps/page.tsx`): the page said "Swap
  denied" whatever the server answered.
- Docs: `RULES_SPECIFICATION.md` (1.24.1: §3.10, §10.1, labor cost),
  `docs/05-scheduling-rules.md`, `docs/06-managing-requests.md`,
  `docs/09-using-the-app.md`, `docs/ARCHITECTURE.md`, `docs/KNOWN-TRAPS.md`.
- Tests: new `swap/swap-ownership.test.ts`, `swap/swap-overtime.test.ts` and
  `nurse/own-data-only.test.ts` (the real routes on a scratch database);
  `cost/schedule-cost.test.ts` extended; `swap/approve-stale-assignment.test.ts`
  and `swap/create-ownership.test.ts` adjusted.

---

## [1.32.0] - 2026-12-22

The night before a nurse's leave. Approved leave blocks every shift that starts
on a leave day, but a night shift that starts the evening before ends at 7 a.m.
on her first day off, and nothing noticed. The founder's decision is to avoid
such a night, not to forbid it: the app now swaps it away when nobody else pays
for it, and shows the manager the ones that stay. Leave approval, the hard
rules, staffing levels, swaps, callouts and open shifts are unchanged, and there
are still 23 rules.

### Added

- **A last step in the final clean-up pass** (`closing-phase.ts`, goal
  `nightsBeforeLeave`): a night that ends on the first day of approved leave goes
  to another nurse by a two-nurse exchange, or a three-nurse rotation when no
  exchange works. It comes after preferences, weekends, quick turnarounds and
  weekend days off, and can make none of them worse for the schedule. No nurse in
  the swap, the one going on leave included, ends with more unmet preferences,
  more worked weekends, more shifts on a public holiday, more overtime, a week
  pushed above contract, or more nights before her own leave than she had. The
  last goal alone refuses any gained weekend or holiday; the other goals still
  refuse a weekend only above the most in the role and do not look at holidays.
- **A flag on a night that stays** (`rules/preference-match.ts`), under Staff
  Preference Match, for full-time, part-time and float staff: "Kevin Turner's
  night shift on 2026-11-24 ends at 7 a.m. on the first day of approved leave
  (2026-11-25)". It shows on the shift in the schedule, in the shift's list of
  flags and in the Fairness Flags card. It also appears when leave is approved
  after the schedule was made. It changes no number on the two option cards and
  not which option is offered. An on-call shift that runs past midnight into leave
  is flagged too, but never swapped.
- **The Fairness Flags card counts these shifts by themselves**
  (`schedules/preference-flags.ts`, `schedule/[id]/page.tsx`): in one sentence of
  their own, not among the preference mismatches. The flag carries a marker for
  this (`kind: "night-before-leave"`).
- One definition of such a night, `endsOnLeave`
  (`scheduler/night-before-leave.ts`), used by all of these.

### Changed

- **The final check for open places** (`fillOpenGaps`): between nurses who are
  otherwise equal, one whose leave does not start that morning is chosen first.
  When only she can take the shift, she still does, and before an agency nurse
  (`finalFillInputs`, `choice.ts`).
- **Leave that starts the day after a schedule ends is read** (`rule-engine.ts`),
  so the schedule's last night is recognised.

Measured on 102 generated schedules with leave (24 rosters, two seeds), before
and after: 108 such nights to 90 in Fairness Optimized and 77 to 69 in Cost
Optimized. No schedule has less cover, more staff overtime or more agency. The
fairness order is better in 4, the same in 98 and worse in none. Cost Optimized
is offered on 61 schedules instead of 63, because a saving just above the $50
minimum disappeared.

- Docs: `RULES_SPECIFICATION.md` (1.24.0: §3.11, §4.5, §12.2),
  `docs/05-scheduling-rules.md`, `docs/DECISIONS.md`, `docs/KNOWN-TRAPS.md`.
- Tests: new `scheduler/night-before-leave.test.ts` (the definition, and that it
  is the only one), `rules/night-before-leave-flag.test.ts`,
  `schedules/preference-flags.test.ts` and `integration/night-before-leave.test.ts` (the option cards are identical with
  and without the flag); `scheduler/closing-phase.test.ts` and
  `scheduler/fill-open-gaps.test.ts` extended.

---

## [1.31.1] - 2026-12-22

Two deploy fixes; nothing changes on screen. Railway emailed "Deployment crashed"
at every deploy although the app was fine: it stops the old version when the new
one is ready, and npm, which had started the app, reported that stop as an error.
And one build failed on 2026-12-22 because the two fonts could not be downloaded
from Google.

### Fixed

- **A replaced deployment ends as a normal stop, not a crash** (new
  `scripts/start.mjs`): the app is started by a small launcher instead of npm. It
  updates the database schema and then starts the app, as before, passes a stop
  request on to the app, and ends with "success" when the stop was asked for. A
  failed schema update still stops the start, and a real crash still counts as
  one.
- **Railway runs the launcher directly** (new `railpack.json`, which sets only the
  start command). `npm start` runs the same launcher (`package.json`; the separate
  `prestart` step is gone).
- **A build needs nothing from Google** (`app/layout.tsx`, new `app/fonts.ts`,
  `app/fonts.css` and `app/fonts/`): Inter and Fraunces are files in the repo, with
  their licences. Same letter shapes, weights and fallback fonts. Greek and
  Cyrillic letters now show in the system font.
- Docs: `docs/KNOWN-TRAPS.md`, `docs/DECISIONS.md`, `docs/ARCHITECTURE.md`,
  `docs/DEMO-SETUP.md`, `README.md`.
- Tests: new `deploy/start-launcher.test.ts` (schema first, exit codes for a
  requested stop, a crash and a kill, the start commands in the repo, and no font
  loaded from Google).

---

## [1.31.0] - 2026-12-22

Nurses are told how an open shift ended. Approving leave (or an open swap)
already told every nurse who could cover the shift that it was open, but when
the manager filled or cancelled it nobody heard: the nurse who was picked got no
message, and the ones who had raised a hand only saw it disappear from their
page. Only nurses with a stake in the shift get a message; for the rest the
founder asked that the old notice "should go away". Who is offered, who is
assigned, and the checks, statuses and audit entries are unchanged.

### Added

- **Messages when the manager decides an open shift**
  (`composeOpenShiftDecided` in `lib/notifications/notify.ts`, sent by the new
  `lib/notifications/open-shift-outcome.ts` from
  `app/api/open-shifts/[id]/route.ts`):
  - the nurse assigned to it, whether or not she raised a hand: "You were picked
    for an open shift";
  - the other nurses whose hand is raised at that moment: "Open shift filled"
    (also when the agency is chosen; nobody is "picked" then), or "Open shift no
    longer needs cover" when it is cancelled, both with thanks for being
    available.
- Nurses who were only told about the shift, or took their hand back, the nurse
  whose shift it was, inactive staff and the agency line get no message. A shift
  decided twice (agency first and a nurse found later, or the same request sent
  again) does not repeat one: only a newly assigned nurse, and anyone who raised a
  hand since the agency choice, is told then.
- A failed notification is logged and never fails the fill or the cancel.

### Changed

- **"Open shift you could pick up" goes away once that shift is decided**
  (`withoutClosedOpenShifts`, used by `app/api/my/notifications/route.ts`): when it
  is filled, given to the agency or cancelled, the notice leaves every nurse's
  list and the number on her bell. Notices for shifts that are still open stay.
  The app checks this each time a nurse's notifications load; nothing is deleted.
  It works for notices sent before this version too.
- **The notice now carries the posting it is about** in its link
  (`/my?openShift=<id>`, set in `app/api/staff-leave/[id]/route.ts` and
  `app/api/swap-requests/[id]/route.ts`); it opens the same page. Older notices are
  matched on their text. No database change.
- Docs: `docs/06-managing-requests.md`, `docs/09-using-the-app.md`,
  `docs/10-glossary.md`, `docs/ARCHITECTURE.md`.
- Tests: `notifications/composers.test.ts` (who gets which message); new
  `notifications/open-shift-outcome.test.ts` (the real routes on a scratch
  database: approve, fill, cancel, agency, a hand withdrawn, sent twice, a second
  open posting, notices from before, open swap, a failing notification).

---

## [1.30.0] - 2026-12-22

A manager can find a person by typing her name. In "New Leave Request" the
founder had to scroll a list of 44 staff and read it to find Brian, and asked to
"maybe type his names and the drop down gets filtered". Every place where a
manager picks a person from a list now works that way. Who is listed, what is
saved and the nurse portal are unchanged.

Also, a table's buttons stay in view. On Open Shifts the founder had to scroll
the table all the way to the right to reach "Review", and asked for the same to
be fixed on the other pages. On Rules a long description pushed "Edit" and
"Disable" off an ordinary laptop screen.

### Added

- **A searchable staff picker** (new `components/staff/staff-picker.tsx`): a
  button that opens a text box, ready to type in, with the list under it. Each
  row shows the name, role and home unit ("Brian Sanders · RN · Med-Surg"), so
  two people with the same name can be told apart. Up and Down move, Enter
  chooses, Escape closes, and "No staff found" shows when nobody matches.
- **How a name is matched** (`searchStaff`, new `lib/staff/search.ts`): every
  typed word must be in the name, in any order; capital letters, accents, extra
  spaces, commas and apostrophes do not matter ("san b" and "sanders, brian"
  both find Brian Sanders). Names with a word that starts with the text come
  before names that only contain it; otherwise the list keeps its order. Before
  anything is typed Enter chooses nobody new, so a stray key cannot pick the
  first person on the list.

### Changed

- **The picker replaces the drop-down in five places**: New Leave Request
  (`app/leave/page.tsx`), Requesting Staff and Target Staff in Log Swap Request
  (`app/swaps/page.tsx`; the target list still leaves out the requesting nurse
  and still offers "Open request"), Log a Callout (`app/callouts/page.tsx`) and
  Record availability
  (`components/prn-availability/record-availability-dialog.tsx`, opened from
  `app/availability/page.tsx` and `components/staff/staff-detail-dialog.tsx`).
- **A row's buttons are pinned to the right edge of the table**
  (`TableActionsHead` and `TableActionsCell` in `components/ui/table.tsx`): the
  other columns scroll under them, and the pinned cell keeps the row's own color.
  Used in every table with row buttons: Open Shifts, Leave, Shift Swaps,
  Callouts, Staff, Rules (both rule tables and Census Bands), Units (staffing
  grid and shifts), Holidays, and the "Set Tier" column of Census.
- **Tables fit an ordinary laptop** (a window 1280 wide) without sideways
  scrolling, except when a row holds unusually long names; the buttons are in
  view then too. Rule names and descriptions, recommendation reasons, callout
  reasons and notes wrap instead of staying on one line; swap and availability
  notes are shown in full, no longer cut off. The number boxes for editing a
  census band are narrower (`components/census/band-editor.tsx`).
- **Open Shifts**: "Cancel" on a row is now an X button named "Cancel request".
  It asks for confirmation as before.
- **Callouts**: the buttons have their own Actions column, next to Status.
- **Rules, Census Bands**: "Edit on the Units page" sits beside the unit's name.
- Docs: `docs/09-using-the-app.md` (choosing a person by typing; the X button).
- Tests: `lib/staff-search.test.ts`; `ui/table-actions.test.ts`, which also fails
  when a table row's button is put in a cell that is not pinned.

---

## [1.29.0] - 2026-12-22

The demo sign-in page offers a drop-down of the demo logins. The founder
shows the app from his phone and, 2026-12-22, asked to "just select from the
drop down which user I want to access" instead of typing an email and a
password; only James Wilson was filled in, so Olivia Bennett and the manager
had to be typed. Demo only: it shows when `DEMO_PREFILL` is `"true"`, and with
it off the login page is as before.

Also, on the demo a signed-in nurse can open the manager pages in another tab.
The founder wants to put in a leave request as a nurse and watch it appear on
the manager's Leave page, side by side; before, signing in as a nurse sent every
manager page back to `/my`, so a signed-in nurse had less access than a visitor
with no login. Only with `AUTH_SCOPE=nurse_only`; full sign-in is unchanged.

### Added

- **"Demo sign-in" on `/login`** (`components/auth/login-form.tsx`,
  `app/login/page.tsx`): a native drop-down above the email field with the
  nurse manager, James Wilson (full-time RN) and Olivia Bennett (per-diem RN).
  Choosing one fills in the email and password; "Log in" is pressed as before
  and signs in the same way. James is still filled in when the page opens. The
  drop-down and the caption under the password follow the fields: typing over
  them, or "Log in as manager" (which still empties both fields), sets the
  drop-down back to "Choose a demo user".
- **Who is listed** (`demoSignInAccounts`, new `lib/auth/demo-accounts.ts`):
  only accounts that exist and are active. The manager is left out whenever
  `SEED_MANAGER_PASSWORD` is set, so a password a hospital chose never reaches
  the page; with only `SEED_MANAGER_EMAIL` set the manager is listed under that email.
  After a demo reset the nurse logins do not exist until the sample roster is
  imported again, so only the manager is listed and filled in. With
  nobody to list there is no drop-down and the fields are empty (before, James
  was filled in though his login did not exist and was refused).
- **"Manager view (no sign-in needed)" on `/login`**
  (`components/auth/login-form.tsx`, `app/login/page.tsx`): a link to
  `/dashboard` under the form, only with sign-in on and `AUTH_SCOPE=nurse_only`.

### Changed

- **A nurse session is an anonymous visitor outside the nurse portal, on the
  demo only** (`middleware.ts`, `isNursePortalRequest` in `lib/auth/roles.ts`):
  the manager pages and their API calls pass through without her identity,
  where before they redirected to `/my` or answered 403. She gains nothing a
  visitor with no login lacks. `/my`, `/api/my` and any API call made from a
  page under `/my` (told by the Referer header) keep her identity and limits,
  so approving leave from the nurse portal is still 403. The Referer is compared
  with the public host (`x-forwarded-host`, then `host`), because behind
  Railway the app's own idea of its address is the container's. Only the host
  is compared, not http or https, so it does not depend on the proxy's protocol
  header.
- **The sidebar's Log out button shows only for a signed-in manager**
  (`components/layout/sidebar.tsx`, `showsManagerLogout` in
  `lib/layout/chrome.ts`), so it cannot end the nurse's session in the other
  tab.
- **One list of demo accounts** (`lib/auth/demo-accounts.ts`): the nurse
  logins and the manager's defaults moved there from
  `lib/auth/provision-users.ts`; `provisionAuthUsers`, `db/create-users.ts`
  and the login page all read it, so what is created and what is offered
  cannot differ. The login form imports only its types, so no demo password is
  in the browser script. The accounts created are the same.
- Docs: `DEMO-LOGINS.md` (the drop-down; corrected: a demo reset removes the
  nurse accounts, and they come back only after the sample roster is imported
  again), `docs/DEMO-SETUP.md`, `docs/ARCHITECTURE.md`,
  `docs/nurse-auth-phase1-spec.md`; for the nurse session on the demo also
  `docs/DECISIONS.md` and `docs/KNOWN-TRAPS.md`.

### Tests

- New `auth/demo-accounts.test.ts`: the list with the flag on and off, with
  the manager's password or only the email overridden, and with accounts
  missing; the entry filled in on load; the login form imports only types from
  the accounts file.
- New `auth/login-page.test.ts` (scratch database, the page rendered as the
  server renders it): with the flag off no demo email or password in the props
  or the HTML; with it on the labelled drop-down with James filled in; with
  the manager's own password set, neither the manager nor the password on the page; before the
  roster is imported; inactive accounts. The manager-view link is on the page
  only with `AUTH_SCOPE=nurse_only`.
- `auth/roles.test.ts`, `auth/middleware.test.ts`, `lib/chrome.test.ts`: which
  requests belong to the nurse portal; what a nurse session gets on each side,
  also behind a proxy; full sign-in still redirects and answers 403; who gets
  the Log out button.

## [1.28.0] - 2026-12-20

Cost Optimized is offered when it cuts a nurse who is under contract, with
those nurses named on the card, and applying it needs a recorded reason.
Founder, 2026-12-20: "go for the B option". On an overstaffed unit every
regular nurse is below contract in every schedule, so the rule of 1.25.1
("Cost never cuts a nurse below contract") refused every cheaper schedule
and the Cost card never appeared: on the founder's Med-Surg test roster
(8 weeks, three nurses on leave) refused on 6 of 6 runs, though the refused
schedule was $1,742 cheaper (4 agency shifts and 1 per-diem shift moved to
regular staff) and took one shift from one LPN (252 h to 240 h of 288 h).
The founder chose to show it and let the manager decide. The reasons are
in `docs/DECISIONS.md` (2026-12-20); the 2026-12-13 decision is marked
superseded in part.

### Changed

- **One Cost decision, `decideCost`** (`scenarios/variants.ts`), which the
  runner and the tests call: today's pick first (`pickCheapest`: covers no
  less than Fairness Optimized and cuts nobody below contract); when it
  gives a schedule, the result is exactly that of 1.27.1 (same build, same
  card, no warning, no reason asked). Only when it gives none: the same
  price rule and tie order (`pickOnPrice`: at least $50 cheaper in whole
  cents, or the cost-score rule without dollars) over the schedules that
  cover no less than Fairness Optimized, and that schedule is offered with
  its contract cuts. A schedule that covers less is still never offered;
  the pool, the fairness order, `pickFairest` and the $50 floor are
  unchanged. `cost_below_contract` is no longer produced; it still reads on
  options stored from 1.25.1 to 1.27.1.
- **What is recorded** (`contractCuts`): per nurse `cutBelowContract` names,
  her id, period target, hours in Fairness Optimized and hours in Cost
  Optimized, stored as the optional `contractCuts` of the Cost row's figures
  (`scenario.fairness_figures`; no schema change). Her Fairness hours are her
  real hours also when she is at or above target there: the measure gained
  `contractHours` (`scheduler/contract.ts`: every regular home nurse with a
  target, hours and target; `belowContractHours` is now its part under
  target, `belowContractOf`). Options stored before have no field and read
  as before.
- **The card** (`contractCutsWarning`, `contractCutLine`,
  `sortedContractCuts`, `variant-wording.ts`; `scenarios/page.tsx`): an
  amber block at the top of such a Cost card: "This schedule gives fewer
  hours to 1 nurse who is already under her contract hours.", one line per
  nurse ("Yolanda Long: 240 hours here, 252 in Fairness Optimized (contract
  288)", most hours lost first, then name; at most 5, then "and N more"),
  and "Applying it needs a reason." Everything else on the card stays. The
  scenarios API adds the cut nurses to `figureNames`. The page's lead
  sentence says the new rule.
- **Applying** (`PUT /api/scenarios/[id]`, `applyReasonRefusal`;
  `change-reason-dialog.tsx` mode `apply_contract_cuts`): Apply on such a
  card opens a dialog listing every cut nurse with her hours and a required
  reason (at least 5 characters, `APPLY_REASON_MIN_CHARS`). The route
  refuses an apply of an option with cuts without a valid reason (400, a
  plain message, nothing changed); with one it applies as before and the
  `scenario_applied` entry carries the nurses' lines and "Reason: ..." in
  its description, the reason in `justification` and the cuts with names
  and the reason in `newState`. Applying an option without cuts, or
  Fairness Optimized back, is unchanged.
- **Change log of a generation**: the Cost entry reads "Cost Optimized
  offered with contract cuts: N assignments. This schedule gives fewer
  hours to ..." with every nurse, and `newState.contractCuts` lists them
  with names, and `cutsBySource` gives, for each pool build, the nurses it
  cuts against the Fairness pick (ids; in the Cost entry, not with the
  builds of the Fairness entry, since it depends on the Fairness pick);
  `refusedCandidate` now names only a build that covers less.
- Docs: `RULES_SPECIFICATION.md` (1.23.0, §12.12), `docs/05-scheduling-rules.md`,
  `docs/11-generating-schedules.md` (new "When Cost Optimized takes hours
  from a nurse"), `docs/DECISIONS.md`, `docs/ARCHITECTURE.md`.

### Measured

How often the new path fires (Cost offered with cuts, where 1.27.1 refused
it): the default sample (Med-Surg and ICU, six weeks, seeds 1 and 2) never
(Cost not offered, nothing to save); the short-staffed sample (seeds 1 and 2) never (a cheaper schedule that cuts nobody is offered, $948 and $990);
the leave sample of the bounds (four weeks) on seed 1 (Denise Walker,
144 h to 132 h of 144 h; $618 cheaper; before: not offered,
`cost_below_contract`), not on seed 2 (the clean baseline, as before). The
founder's roster rebuilt in code (January generated first for both units,
then eight weeks of Med-Surg): on seeds 2 and 311759993 (Yolanda Long,
252 h to 240 h of 288 h; Cost $3,746 and $3,686 cheaper), not on seed 1
(a cheaper schedule that cuts nobody, offered as before); all 25 regular
nurses below their target in Fairness Optimized on all three. Without the
January schedules first, all three seeds offer a schedule that cuts nobody.

### Tests

- `scenarios/variants.test.ts`: `decideCost` (a) a clean and a cutting
  cheaper build: the clean one, no cuts, the same as `pickCheapest`;
  (b) only a cutting build: offered, cuts exact, real Fairness hours for a
  nurse at or above target there, cheaper then fairer among cutting builds;
  (c) the cutting build covers less: not offered, `cost_less_coverage`, the
  refused build; (d) under $50 cheaper: not offered ($50.00 exactly is);
  (e) the same without dollars; (f) 500 random pools: the clean pick
  whenever there is one, otherwise strictly behind Fairness, cuts equal to
  `cutBelowContract` with the hours of `contractHours`, never
  `cost_below_contract` when not offered. `applyReasonRefusal`.
- `scenarios/variant-wording.test.ts`: the warning (singular, plural,
  order, more than 5, decimals, a nurse no longer on the roster, no field).
- New `scenarios/apply-contract-cuts.test.ts` (scratch database): without a
  reason or with one under 5 characters, 400 and nothing changed; with one,
  applied, the change log holds the reason and the nurses; an option
  without cuts, or stored before, applies without one; Fairness back too.
- `integration/two-cards-bounds.test.ts`: new bounds (an offered Cost row
  records exactly the cuts recomputed from the stored rows, or none and no
  field; a cutting row only when no clean pool build at least $50 cheaper
  covered as well; the runtime rule allows `cost_below_contract` only with
  recorded cuts; a row with recorded cuts makes no others; a cutting row is
  refused without a reason and applied with one). Changed expectation: the
  leave sample seed 1 was "not offered, `cost_below_contract`" and is now
  offered with Denise Walker recorded. `cost_below_contract` left the list
  of reasons a new run may store (here and in `integration/variants.test.ts`).
- New `integration/cost-contract-cuts.test.ts`: the founder's roster rebuilt
  in code, seed 2, end to end (offered with Yolanda Long, every regular
  nurse below target, the card's warning from the API, apply refused
  without a reason and applied with one).
- `docs/09-using-the-app.md`: the "One card" paragraph no longer says the app
  never cuts contract hours; a new paragraph, "A Cost Optimized card with a
  warning", explains the yellow block and the reason box.

## [1.27.1] - 2026-12-20

The final fill takes a place only from agency, per-diem, overtime or a nurse
who stays at contract. Founder, 2026-12-20: "Yes, fix it", after an outside
reviewer reproduced on a 14-day ICU roster that the final fill removed an
existing 12-hour assignment to add a charge nurse. The 1.27.0 text said the
final fill moved nobody; its last resort reuses repair's `pickLeaver`, which
takes one nurse off a shift that already had everyone it needs so the
charge nurse or supervisor can join. In the early repair levelling and the
closing phase run afterwards; in the final fill nothing does, so her
contract hours were never checked again. The reasons are in
`docs/DECISIONS.md` (2026-12-20).

### Fixed

- **Who may give up a place in the final fill** (`mayGiveUpPlace`,
  `scheduler/repair.ts`): an agency nurse, a per-diem nurse, a nurse whose
  hours that Monday-to-Sunday week with this shift are over 40, or a
  regular nurse of this unit (`isHomeStaff`) whose own period hours without
  this shift are still at or above her period target (`buildTargets`,
  `periodHours`; exactly at target stays). A regular nurse floated from
  another unit has her contract in her own unit's schedule, which this one
  cannot see (her target here is 0), so she gives up her place only when
  the shift is overtime for her that week (added after the independent
  check). `pickLeaver`'s guards (never the charge nurse, no role place left
  short, no Level 1 left without her Level 5) and its order stay, among
  those allowed. When nobody may leave, the charge nurse or supervisor
  still joins and the shift keeps one extra nurse. The early repair
  (`repairHardViolations`) is unchanged.
- **The option says so.** `fillOpenGaps` takes an optional
  `FinalFillReport` (`gaveUpPlace`, `keptExtra`; its return value and the
  same-array identity are unchanged). The own runs return it as
  `GenerationResult.finalFill`; the runner passes the baseline's and both
  derived builds' own; `measureCandidate` stores it as `figures.finalFill`
  when not zero (all five builds; not a step of the fairness order). The
  card shows "Charge nurse or supervisor added in the final check: 1 nurse
  gave up her shift (agency, per-diem, on overtime that week, or still at
  contract hours)" and/or "1 shift keeps one extra nurse, because the
  charge nurse or supervisor had to join and nobody on the shift could give
  up a place" (`finalFillLine`; true whatever kept them: contract hours, a
  role place, a Level 1's preceptor); the Fairness audit entry, and the Cost
  entry when Cost is offered, end with it. Options stored before read as
  before (no figure, no line).
- The docstrings of `fillOpenGaps`, `fillPasses` and `tryPastOwnLimit`, the
  1.27.0 entry above, `RULES_SPECIFICATION.md` (1.22.1), `docs/ARCHITECTURE.md`
  and `docs/DECISIONS.md` no longer say the final fill removes nobody.

### Measured

The leaver path in the final fill (a scratch probe recording every final
fill of every build): on the default sample (both units, six weeks, seeds
1 to 3; 30 final fills) and the fillable-gap bound's rosters (stress roster
K, both units, two periods, seed 2; the short ICU and short Med-Surg over
four weeks, seeds 1 to 3; 50 final fills) it never fires, under this rule
or 1.27.0's, and the default sample's stored options are identical pair by
pair; over 14-day periods (seeds 1 to 4, three periods, both units; 120
final fills each) it never fires on the default sample (1.27.0's rule) or
roster K (this rule). On a four-week ICU whose charge nurses keep to three days in a row (three
RNs and a charge nurse per shift, no agency; seeds 1 to 4) it fires in
three of the five builds (the baseline and the two own runs, on the night
of 2026-03-26): with 8 RNs the nurse who leaves is on overtime that week
(48 hours) under both rules; with 12 RNs 1.27.0 took the shift from a
nurse at 108 of 144 period hours, and 1.27.1 keeps her and the night holds
one nurse more than its three.

### Tests

- `scheduler/fill-open-gaps.test.ts`: five new cases on a full Med-Surg
  shift whose only charge nurse can join past her own two days in a row:
  (a) regular nurses who would drop below target, nobody leaves and the
  extra is counted (failed on 1.27.0: rnA lost the shift); (b) agency
  leaves; (c) a 0.5 FTE nurse 12 hours above her target leaves and stays at
  it; (d) one exactly at target stays (failed on 1.27.0); (e) a nurse at 48
  hours that week leaves though below her period target; (f) a regular
  nurse of another unit at 40 hours or fewer stays beside a home nurse below
  target, the shift keeps one extra (failed on the first 1.27.1 commit,
  which let her leave on her target of 0); (g) the same nurse on overtime
  that week leaves. The case "does not
  move a nurse off another shift" is renamed "fills a short place only with
  a person who is free: no swap or release takes a nurse off another
  shift" (assertions unchanged).
- New `integration/final-fill-leavers.test.ts`: every final fill of every
  build is recorded (`fillOpenGaps` wrapped), and each nurse taken off must
  be agency, per-diem, over 40 hours that week with the shift, or regular
  home staff at or above her period target, computed in the test (no
  `pickLeaver`); on the fillable-gap bound's rosters and on the new
  own-limit ICU (8 and 12 RNs), where the stored options' `finalFill` must
  equal the report of the build they hold. On 1.27.0's fill the 12-RN case
  fails with three nurses below target taken off.
- The bound's rosters moved unchanged from `fillable-gaps-bound.test.ts`
  to `integration/fillable-rosters.ts`, with the new `generateOwnLimitIcu`.
- `finalFillLine` in `scenarios/variant-wording.test.ts`.

Files: `src/lib/engine/scheduler/repair.ts`, `index.ts`, `runner.ts`,
`types.ts`, `src/lib/scenarios/fairness-order.ts`, `variant-wording.ts`,
`src/app/scenarios/page.tsx`, the tests above, `RULES_SPECIFICATION.md`
(1.22.1), `docs/05`, `docs/11`, `docs/ARCHITECTURE.md`,
`docs/KNOWN-TRAPS.md`, `docs/DECISIONS.md`, `package.json`,
`package-lock.json`, `CLAUDE.md`.

---

## [1.27.0] - 2026-12-19

Fairness gives a weekend over the limit to per-diem, other staff or agency.
Founder, 2026-12-19: "ideally fairness should have agency shifts and no
extra weekend shifts". After 1.26.0 the closing phase could only exchange
shifts of the same length between nurses, so a regular nurse whose weekend
nobody could swap stayed over the weekend limit while per-diem or agency
could have worked it. The coordinator's guards and the reasons are in
`docs/DECISIONS.md` (2026-12-19).

### Changed

- **The Fairness builds hand off extra weekends** (`handOffExtraWeekends`,
  `scheduler/agency.ts`): after the closing phase and before the charge
  flag, in the Fairness own run (`generateSchedule` under FAIR) and the
  Fairness build derived from the baseline (`runner.ts`), a regular nurse
  still over the weekend limit gives a whole weekend of hers, latest first,
  to one nurse: per-diem first, then a regular nurse with room under her own
  limit and run maximum, then agency. A trade (the taker gives her weekday
  shifts of that week, the same hours, to the nurse over: nobody's hours
  change) is tried before a hand-off (the taker simply takes the weekend,
  only when the nurse over stays at or above her period target). Guards:
  every hard rule, coverage, charge and supervision; no regular nurse below
  contract because of it; no overtime for the taker (40 hours a week, a
  per-diem nurse's own maximum); no ordinary unmet preference and no quick
  turnaround for anyone who takes a shift; a regular taker within her
  contract, weekend limit and run maximum, on no Saturday/Sunday she asked
  off, with no single-day weekend; agency only when no per-diem or regular
  nurse can take the weekend. Nobody over: nothing moves. The baseline and
  the Cost builds are untouched (the call returns its input under any other
  cost policy).
- **The hand-back limit counts weekends too** (`handBackBreaksWeekendLimit`,
  `weekend-limit.ts`): on the Fairness builds a regular nurse is not handed
  an agency nurse's weekend shift that would put her over the weekend limit
  (as well as over the weekends-in-a-row maximum, since 1.23.1), in the
  agency pass (`agency.ts`) and in relief's agency search
  (`overtime-relief.ts`). The weekend limit never refuses a nurse below her
  period target (`belowContractOn`, the same definition as the hand-off's
  contract guard) for a shift that misses none of her ordinary preferences;
  in the agency pass she is first given an agency weekday shift she can
  take at 40 hours or under, missing no ordinary preference and adding no
  quick turnaround, and takes the weekend shift only when there is none.
  The run maximum still refuses her. (Found by the independent check: the
  limit kept weekend shifts with agency while the nurse it protected was
  below her contract.)
- **The weekend-room and pair tiers respect preferences** (`choice.ts`,
  `noOrdinaryMiss`): both keep only candidates for whom the shift misses no
  ordinary preference, so neither keeps a nurse with an ordinary miss over
  one without. Before, a per-diem or agency nurse always "had room" (she is
  not held to the limit), so a per-diem nurse who avoids weekends was kept
  over a part-time nurse at her limit. Applies to every build.
- **Wording.** The Fairness card has a line "Weekend shifts handed off so
  that no nurse works more than 2 of 4 weekends: 4 shifts to per-diem (2)
  and agency (2), 2 of them traded for the taker's weekday shifts of the
  same week" (one kind of taker: "4 shifts to agency"; `weekendHandOffLine`,
  `variant-wording.ts`) and a line "3 weekend shifts stay with agency so
  that no nurse works more than 2 of 4 weekends" (then "or more than 2
  weekends in a row" when the run maximum kept any;
  `weekendKeptWithAgencyLine`), counted on the finished Fairness build by
  `weekendsKeptWithAgency` (`agency.ts`): agency weekend shifts a regular
  nurse was free to take without overtime but the limits refused to every
  such nurse. The Fairness audit entry ends with the same sentences. The
  figures carry `weekendLimit.handedOff` and `weekendLimit.keptWithAgency`
  (not steps of the fairness order).
- **Weekends, not weekend shifts, in Settings and Analytics.** Settings →
  Units shows "Weekend limit: 3 weekends in 6 weeks" and labels the field
  "Weekend limit (weekends per period)" (no schema change). The Analytics
  weekend chart counts weekends worked (Saturday + Sunday one, other units'
  shifts inside the dates counted) and colours them against the unit's
  limit scaled to the schedule (`scaledWeekendLimit`), red over, amber at
  it, instead of weekend shifts against a fixed 2 and 4.
- **Every build ends with a final fill** (`fillOpenGaps`, `scheduler/repair.ts`;
  coordinator, wave 2): after its last step that moves shifts and before the
  charge flag and the measuring, in every build path (`generateSchedule`
  after the hand-off, the baseline after its rounds of free exchanges and
  closing phase, both derived builds), a staff place, charge duty or ICU/ER
  supervisor duty that a free person can legally take is filled. Repair runs
  once, early; every later step moves shifts and can free a person for a
  place repair left open, and none filled it (K seed 2, ICU night of
  2027-01-21: the baseline's closing phase gave the day's charge to Vincent
  Alvarez, which left Megan Foley free and legal for the open night). The
  fill is repair's own passes and last resort (`fillPasses`,
  `pastOwnLimitFill`, split out of `repairHardViolations`, which is
  unchanged) with the same candidate filter and cost order, without swap or
  release: only a free person is added, nobody already placed moves.
  _Correction (1.27.1): not quite. The last resort can still take one
  nurse off a full shift when a charge nurse or supervisor joins it; on
  1.27.0 that could be a regular nurse below her contract. See 1.27.1._
- **Test-database guard** (`src/db/test-guard.ts`): the path is compared
  after symlinks are followed (`fs.realpathSync`, a dangling link by its
  target) and lower-cased, so a symlink with another name or a case variant
  of `cah-scheduler.db` or `.superpowers/check/` is refused too.

### Measured

Stress harness (72 Fairness options; 1.26.0 → 1.27.0, totals): nurses over
the weekend limit 24 → 21, weekends over it 31 → 28, ordinary unmet
preferences 475 → 449, staff overtime 144 → 144, nurses over the
weekends-in-a-row maximum 27 → 26, single-day weekends 1,378 → 1,381. Three
Med-Surg options lose their last nurse over (X seed 2, Denise Walker: agency
7 → 10 shifts, +$1,656; S seed 1, Marcus Reyes: agency 1 → 3, +$1,104; E seed
2, Lamar Butler: agency 24 → 26, per-diem 110 → 108, +$756, ordinary misses
29 → 24). The 21 left over cannot give a weekend within the guards: on the
rosters with no agency charge nurse (J, K) their weekend shifts are charge
places nobody free can take; the others are below their contract and nobody
can trade (Denise Walker on the default sample and its 12-week control, 192
of 216 hours). ICU options generated after a changed Med-Surg option differ
only because the Med-Surg schedule they see changed; every first-generated
baseline and Cost build is identical to 1.26.0. Generation time 1,322 s for
the 72 schedules (1,352 s before).

Fix wave after the independent check (the contract exception, the
preference condition on the weekend tiers, the kept-with-agency count),
measured against the commit before it (72 Fairness options): agency shifts
537 → 526 (Med-Surg on A, X, Y, Z: 6–13 → 3–11, a below-contract nurse now
takes the weekend; E ICU 24–25 → 30–31, not traced), Fairness dollars $13,260,714 → $13,256,426; nurses over
the weekend limit 21 → 27 and weekends over it 28 → 36 (rose in 7 of 72,
fell in 1: five on the J and K rosters with no agency charge nurse, where
the written build changed; S seed 1, Marcus Reyes 4 of 3; H seed 2, Rebecca
Hall 7 of 6; not traced further); ordinary unmet
preferences 449 → 453 (rose in 14 of 72, fell in 14); nurses over the
weekends-in-a-row maximum 26 → 24 (rose in 4, fell in 5); staff overtime
144 → 143; single-day weekends 1,381 → 1,383. Weekend shifts kept with
agency for the limits: 0 in all 72 options (once a nurse below contract may
take one, no free regular nurse is refused). Against 1.25.1 (before
pairing): ordinary unmet 573 → 453 (rose in 6 of 72, fell in 44), runs
over 87 → 24 (rose in 2, fell in 33). Per-diem shifts 2,616 → 2,649.
Hard violations: 68 of 72 options clean (same); the four K charge-roster ICU options had 1 charge-nurse and 1
supervision gap each, one of them now 2 and 2; the new charge gap was one a
qualified nurse could legally take (K seed 2, second schedule, ICU, 01-21
night, Megan Foley): repair left the night open while she was the day's
charge nurse, and the baseline's closing phase later moved her day to
another nurse (a knock-on of the room tier change; fixed by the final fill
below).

Final fill, measured against the fix wave (72 Fairness options; only the
two K second-period ICU options change, every other option, the default
sample and the founder snapshot are identical): fillable gaps (an
independent oracle, not the fill: places, charge and supervision a free
person passes the hard rules for) 0 on all 72 written schedules and every
stored option (was 1, the K night); gaps in total 10 → 6 (the J ICU
options 2 and 2, K seed 2 ICU 2, K seed 1 ICU 0; places short 0 throughout);
hard violations 68 → 69 of 72 clean; staff overtime 143 → 145; agency 526
→ 526; Fairness dollars $13,256,426 → $13,257,938; ordinary unmet 453 →
460; nurses over the weekend limit 27 → 26, weekends over it 36 → 37;
runs over 24 → 24; single-day weekends 1,383 → 1,385. K seed 2: Megan
Foley takes the 01-21 night as charge at 48 hours that week (one overtime
shift; Thursday is her preferred day off), $87,290 → $87,978. K seed 1: the
baseline's fill closes its charge and supervision gap with one staff
overtime shift, so only the baseline and the Fairness derived build are
best covered and the Fairness pick changes from the Cost own run (1 gap)
to the Fairness derived build: $87,320 → $88,144, ordinary unmet 3 → 9,
Samuel Okafor 6 weekends of 3 (was Megan Foley and Samuel Okafor 4 each);
coverage comes before fairness. Generation time 1,269 s → 1,290 s for the
72 schedules (12-week Med-Surg 37.1–59.8 s → 37.7–61.1 s, about +1%).
Stress roster B3 (the 01-22 night) cannot be re-run: its snapshot is gone
and the founder snapshot no longer holds its staff.

Founder snapshot (fix wave): Med-Surg Jan, agency 5 → 4, $94,746 →
$94,332, ordinary misses 1 → 2; Med-Surg Feb-Mar, agency 11 → 12, per-diem
82 → 80, $144,876 → $145,236, ordinary misses 9 → 8, nurses over the run
maximum 1 → 2; nobody over the weekend limit on either; ICU unchanged.
Default sample (8 schedules): unchanged.

Founder snapshot: Med-Surg Feb-Mar, Rebecca Hall's weekend over the limit
handed off (nobody over), agency 11 → 11, per-diem 81 → 82, $144,780 →
$144,876, ordinary misses 10 → 9, nurses over the run maximum 2 → 1;
Med-Surg Jan, agency 4 → 5 (a weekend shift kept with agency by the
hand-back limit), $94,236 → $94,746, ordinary misses 2 → 1. ICU unchanged.
Default sample: unchanged (Denise Walker, seed 1, 6 weeks, Med-Surg, stays
over: she is below her contract and no trade exists).

### Tests and pins moved

- New: `scheduler/weekend-hand-off.test.ts` (per-diem first then agency; a
  regular nurse with room before agency; a nurse at her target gives
  nothing; nobody over books nothing; a trade first, nobody's hours change;
  no overtime for agency, no unmet preference in a trade, a weekend whole or
  not at all; Cost and plain untouched); the weekend-limit cases in
  `scheduler/weekend-limit.test.ts`; `weekendHandOffLine` in
  `scenarios/variant-wording.test.ts`.
- Pins, old → new: `integration/closing-phase.test.ts` with the phase switched off (the
  hand-off still runs: it is not part of the phase): the written build
  baseline → fairness derived; weekends over the limit 11 → 5, single-day
  weekends 26 → 18, quick turnarounds 5 → 4 (most 3 → 2), weekend days off 9
  → 8 (most 4 → 3). With all four goals: unchanged. Every other pin is
  unchanged.
- `integration/weekend-limit-bound.test.ts`: Denise Walker's reason gains
  "below contract, no trade for the hand-off".
- Fix wave: new `scheduler/weekend-room-tier.test.ts` (the independent
  check's repro: a per-diem nurse who avoids weekends is not kept over a
  regular nurse at her limit or with room; the pair tier never wins over
  overtime); the contract exception, the weekday shift first, the
  preference condition and `weekendsKeptWithAgency` in
  `scheduler/agency.test.ts` and `scheduler/weekend-limit.test.ts`; the new
  wording in `scenarios/variant-wording.test.ts`; symlinks and case variants
  in `db/test-guard.test.ts`; the Analytics weekend chart in
  `cost/dashboard-analytics-cost.test.ts`.
- `integration/weekend-limit.test.ts`, re-pinned (the room tier changes
  every build): plain build $138,324 → $138,534, nobody over the limit or
  the run maximum (were Denise Walker and Rebecca Hall), single-day weekends
  10 → 7; Cost build $137,886 → $137,874, Denise Walker over the limit (4 of 6) and Rebecca Hall over the run maximum (were nobody and Denise Walker).
- `integration/closing-phase.test.ts`: the hours and dollars checks behind
  `if (on.picked === off.picked)` could not run (the two settings write
  different builds); now every one of the five builds is compared with
  itself, phase on and off (dollars, assignments, staff overtime, agency).
  The per-nurse hours check is removed: the audit entry does not hold one
  build's hours by nurse, and `scheduler/closing-phase.test.ts` proves it
  move by move.
- `scheduler/weekend-runs.test.ts`: the exact pins are back, measured: 14
  moves refused, every one by the weekend ceiling.
- Final fill: new `scheduler/fill-open-gaps.test.ts` (the K shape: the
  night stays open while the one charge nurse holds the day, and is filled
  once a later step frees her; the input returned itself and never
  changed; the cost order; no swap or release) and
  `integration/fillable-gaps-bound.test.ts` with its oracle
  `integration/fillable-oracle.ts` (not the fill: the hard-rule gate,
  coverage, charge and supervision read directly): no fillable gap on the
  written schedule or either stored option, on stress roster K itself
  (both units, two six-week periods, seed 2; failed before the fill with
  the 01-21 night), the short ICU and the short Med-Surg roster over four
  weeks, seeds 1 to 3. `scheduler/levelling.test.ts`: the case "returns
  the levelled list" runs with the fill switched off for that call, and a
  new case shows the fill refilling the shift levelling emptied.
  `holidays/holiday-ledger.test.ts` and
  `integration/regeneration-write.test.ts` stub `fillOpenGaps` with the
  other steps (their builds return fixed drafts). No other pin moved.

Files: `src/lib/engine/scheduler/agency.ts`, `weekend-limit.ts`,
`choice.ts`, `overtime-relief.ts`, `repair.ts`, `index.ts`, `runner.ts`, `types.ts`,
`src/lib/scenarios/fairness-order.ts`, `variant-wording.ts`,
`src/app/scenarios/page.tsx`, `src/app/settings/units/page.tsx`,
`src/app/api/analytics/route.ts`, `src/app/analytics/page.tsx`,
`src/db/test-guard.ts`, the tests above, `docs/08`, `docs/KNOWN-TRAPS.md`,
`RULES_SPECIFICATION.md` (1.22.0), `docs/05`, `docs/11`,
`docs/ARCHITECTURE.md`, `docs/DECISIONS.md`, `package.json`,
`package-lock.json`, `CLAUDE.md`.

---

## [1.26.0] - 2026-12-19

Weekends are counted as weekends and worked as Saturday+Sunday pairs. Founder,
2026-12-19: "ideally, whoever is working the weekend should work Saturday and
Sunday together"; asked whether a preferred Saturday or Sunday off should give
way when keeping it leaves another nurse over her weekend limit or alone on a
single day: "Yes, give way". The coordinator's rulings of the same day on the
short-roster bounds and the `relievable_overtime` gate are in
`docs/DECISIONS.md`.

### Changed

- **"Weekend Shifts Required" becomes "Weekends Over the Limit"** (rule id
  `weekend-count` kept; `weekend-holiday-fairness.ts`, the name and
  description in `rules/rule-names.ts`, used by the Rules page, `seed-core.ts`
  and the import route). A weekend is Saturday + Sunday and counts once when
  she works either day; the unit's number is a ceiling of weekends worked,
  scaled to the schedule's length (`scaledWeekendLimit`: 3 per 6 weeks is 2
  in 4 weeks), the period being the schedule's dates. One flag per weekend
  over, on her latest weekends: "Denise Walker works 4 of the 6 weekends in
  this schedule; the unit's limit is 3 for 6 weeks. Extra weekend: Mar 13-14."
  Weekends in other units inside the dates count but are flagged there. One
  count for the rule, the builder, the closing phase and the figures
  (`scheduler/weekends-worked.ts`, new).
- **The generator pairs.** After the cost group, contract and shift-type
  tiers, greedy keeps nurses with room under the limit (`hasWeekendRoom`),
  then among them the nurse who already works the other day of the weekend on
  the same shift type (`preferThePair`), each tier narrowing only when it
  leaves someone; a nurse who asked to avoid weekends is never preferred for
  the pair. Scoring counts weekends, not shifts, and gives a pair bonus
  (`PAIR_BONUS`, 1.5 × the weekend weight) only when the shift misses none of
  her ordinary preferences, keeps her week at 40 hours or under and is not in
  a run over the weekends-in-a-row maximum: the pair never beats an ordinary
  preference, an overtime hour or a run over the maximum. A regular nurse's
  Saturday/Sunday day-off miss costs 0.3 × the weekend weight. The weekend
  sweep never takes a shift from a nurse who works the other day and adds no
  single-day weekend.
- **The closing phase has four goals** (`closing-phase.ts`): preferences
  (ordinary misses); weekends: runs over the maximum, then weekends over the
  limit (`tryLimitNurse`), then single-day weekends (`tryPairNurse`); quick
  turnarounds; weekend days off (`tryDayOffNurse`). Its weekend ceiling counts
  weekends (counted in shifts it refused the move that makes a pair). The
  preferences goal and the run part may put a partner over the limit (they
  rank before it); the limit and single-day parts may not: a nurse within her
  limit is never pushed over it (`limitFree(goal, weekendPart)`).
- **A regular nurse's Saturday or Sunday day off gives way** when keeping it
  would put another nurse over her weekend limit or her most weekends in a
  row, or leave another nurse a single-day weekend (`weekendDayOffMiss`,
  `splitMisses`, `preference-misses.ts`). Never past her own limit, run
  maximum, contract, a hard rule or into overtime. Weekday days off, shift
  types, avoid-weekends, exempt and non-regular staff unchanged. The flag on
  such a shift ends "(a Saturday or Sunday day off gives way when keeping it
  would put another nurse over her weekend limit or her most weekends in a
  row, or leave another nurse a single-day weekend)"; the Fairness audit entry
  ends "Weekend days off: N nurses worked a preferred Saturday or Sunday off
  (M shifts); such a day off gives way ..."; the card has its own line.
- **The fairness order has ten steps** (`fairness-order.ts`): 7 most weekends
  over the limit on one nurse, 8 weekends over the limit in all, 9
  single-day weekends, 10 Saturday/Sunday days off not met (replacing most
  weekend shifts and regular weekend shifts). `unmetPreferences` counts
  ordinary misses. Two options of which one was stored before 1.26.0 are
  compared on the old eight steps (`LEGACY_FAIRNESS_STEPS`, `stepsFor`).

### Measured

Stress harness (`.superpowers/trace/stress`, 36 rosters × 2 seeds, 72
Fairness options; 1.25.1 → 1.26.0, totals; "rose/fell" count schedules):

| Fairness option                           | 1.25.1 | 1.26.0 | rose in | fell in |
| ----------------------------------------- | ------ | ------ | ------- | ------- |
| Nurses over the weekend limit             | 560    | 24     | 0       | 72      |
| Weekends over the limit                   | 705    | 31     | 0       | 72      |
| Single-day weekends                       | 4,144  | 1,378  | 0       | 72      |
| Nurse-weekends (regular staff)            | 5,820  | 4,424  | 0       | 71      |
| Ordinary unmet preferences                | 573    | 475    | 11      | 40      |
| Staff overtime shifts                     | 147    | 144    | 0       | 3       |
| Nurses over the weekends-in-a-row maximum | 87     | 27     | 3       | 35      |
| Saturday/Sunday days off that gave way    | 150    | 595    | 65      | 2       |

Ordinary misses rose on 11 Fairness options (Med-Surg vacancy rosters
A, X, Y by 1 to 5, D, E and K by 1 to 3); every one of them is a nurse
who prefers days working a night (or the reverse). They are not from the
pairing: with the pair tier removed the X roster (seed 1) still has 7, with
the weekend-room tier removed it has 2 on Med-Surg but its ICU goes from 8
to 12 and two nurses go over the limit. The room tier changes who still has
hours later in the build; it never puts a nurse on a shift type she does
not want when one who wants it is in the same cost group. The pairing
itself never beats an ordinary preference, an overtime hour or a run over
the maximum (scoring and `makesWeekendPair` above). Generation time: 1,352 s
for the 72 schedules (1,300 s before), slowest 68 s (70 s before).

Default sample (Fairness option; weekends over the limit, single-day
weekends, nurse-weekends; and the Saturday/Sunday days off that gave way):

| Schedule                  | Over the limit         | Single days | Nurse-weekends | Days off that gave way                                                                                        |
| ------------------------- | ---------------------- | ----------- | -------------- | ------------------------------------------------------------------------------------------------------------- |
| Seed 1, 4 weeks, Med-Surg | 9 → 0                  | 38 → 8      | 55 → 40        | 1 → 10 (Tamara Hughes, James Wilson, Dana Coleman, Tiffany Ross, Hector Morales, Gloria Simmons)              |
| Seed 1, 4 weeks, ICU      | 2 → 0                  | 16 → 2      | 24 → 17        | 1 → 3 (Dominic Rhodes, Shannon Pruitt)                                                                        |
| Seed 1, 6 weeks, Med-Surg | 13 → 1 (Denise Walker) | 58 → 8      | 83 → 58        | 2 → 11 (Brian Sanders, Tamara Hughes, James Wilson, Kevin Turner, Dana Coleman, Tiffany Ross, Gloria Simmons) |
| Seed 1, 6 weeks, ICU      | 6 → 0                  | 28 → 0      | 38 → 24        | 2 → 8 (Shannon Pruitt, Dominic Rhodes, Carlos Mendez, Vincent Alvarez)                                        |
| Seed 2, 4 weeks, Med-Surg | 10 → 0                 | 40 → 2      | 56 → 37        | 0 → 15 (8 nurses)                                                                                             |
| Seed 2, 4 weeks, ICU      | 3 → 0                  | 18 → 2      | 25 → 17        | 0 → 4 (2 nurses)                                                                                              |
| Seed 2, 6 weeks, Med-Surg | 13 → 0                 | 54 → 6      | 81 → 57        | 0 → 17 (8 nurses)                                                                                             |
| Seed 2, 6 weeks, ICU      | 4 → 0                  | 20 → 0      | 34 → 24        | 1 → 8 (4 nurses)                                                                                              |

No ordinary preference is unmet on any of them, before or after, and no
staff overtime. What the days off bought: every other nurse's weekends
within the limit but Denise Walker's one (blocked by charge shifts, James
Wilson's nights preference and two nurses' overtime), and single days down
by 80 to 100 percent.

Founder snapshot, Feb-Mar: ICU, same build, ordinary unmet 5 → 6 (Vincent
Alvarez 3 → 4; the helping moves left are refused by his own preferences,
overtime, hard rules and quick turnarounds), weekends over the limit 3 → 0;
Med-Surg, same build, nurses over the weekends-in-a-row maximum 1 → 2
(longest 3), agency 10 → 11 (+$642, from construction), weekends over the
limit 6 → 1 (Rebecca Hall).

### Tests and pins moved

- New: `scheduler/closing-phase.test.ts` (the Hector shape: prefers Sundays
  off, works both days rather than leave another nurse a lone Sunday; a day
  off that costs nobody is kept; the James shape: prefers both days off,
  works one weekend up to his limit while another nurse is over, no second;
  nobody over, his days off kept; own limit: a nurse at her limit is never
  given a weekend over it, reason "weekend limit");
  `integration/weekend-limit-bound.test.ts` (default sample, seeds 1 and 2,
  4 and 6 weeks, Med-Surg and ICU: no regular nurse over the scaled limit but
  Denise Walker on seed 1, 6 weeks, Med-Surg, named with what blocks her; the
  rule's flags equal the builder's count, nurse by nurse); weekend-count rule
  tests in `rules/soft-rules.test.ts`; fairness-order steps and the legacy
  order in `scenarios/fairness-order.test.ts`.
- Pins, old → new:
  - `integration/variants.test.ts` (default sample, Med-Surg, seed 1):
    dollars 137,226 → 137,190 (baseline, both Cost builds); preferenceMisses
    (ordinary plus weekend days off) Fairness own run 4 → 11, fairness
    derived 2 → 10, Cost own run 2 → 15, cost derived 3 → 10; weekend score
    0.221 → 0.338, 0.214 → 0.405, 0.232 → 0.347, 0.181 → 0.405; the
    Fairness pick baseline → fairness own run; Cost `cost_below_contract`
    (refused fairness own run) → `cost_no_premium` (the others are $36
    cheaper, under $50); the own run's weekend-score gap 0.0076 → −0.0674.
  - `integration/closing-phase.test.ts` (Med-Surg, seed 1): objectives gain
    the weekend limit, single days and weekend days off; off: ordinary unmet
    20 → 9, run nurses over 6 → 4, quick turnarounds 12 → 5; all goals: 2 → 0
    unmet, 1 → 0 quick turnarounds, 1 weekend over the limit, 3 single days,
    11 weekend days off; the build written with the phase is now the own run.
  - `integration/weekend-limit.test.ts` (vacancy roster): plain build dollars
    138,474 → 138,324, Cost 137,874 → 137,886; figures as in the test's
    comment; the own run keeps 3 agency shifts (was 4).
  - `integration/two-cards-bounds.test.ts`, leave sample seed 2: Cost not
    offered (`cost_below_contract`) → offered, the baseline $624 cheaper,
    cutting nobody (the Fairness pick books one agency shift so that no nurse
    works 3 of 4 weekends).
  - `integration/fair-hours.test.ts`, short roster: 2 weeks 104 / 17 / 18 →
    106 / 17 / 20 (places, charge, overtime); 6 weeks 314 / 50 / 56 → 312 /
    56 / 54; bounds restated by the coordinator's rulings 1 and 2.
  - `integration/short-staffed-sample.test.ts`: the written build baseline →
    fairness own run; the free-exchange refusal may be `relievable_overtime`
    (ruling 3).
  - Unit tests restated for weekends: `state`, `weekday-utc`,
    `overtime-relief`, `weekend-runs`, `runner-measure`, `texas-time`,
    `outside-assignments-rules`.

Files: `src/lib/engine/scheduler/weekends-worked.ts` (new),
`src/lib/engine/rules/rule-names.ts` (new), `choice.ts`, `scoring.ts`,
`local-search.ts`, `closing-phase.ts`, `state.ts`, `index.ts`, `runner.ts`,
`rules/weekend-holiday-fairness.ts`, `rules/preference-match.ts`,
`scenarios/fairness-order.ts`, `preference-misses.ts`, `variant-wording.ts`,
`app/rules/page.tsx`, `app/scenarios/page.tsx`, `app/api/scenarios/route.ts`,
`app/api/import/route.ts`, `db/seed-core.ts`, the tests above,
`RULES_SPECIFICATION.md` (1.21.0), `docs/05`, `docs/11`,
`docs/ARCHITECTURE.md`, `docs/DECISIONS.md`, `docs/KNOWN-TRAPS.md`,
`package.json`, `package-lock.json`, `CLAUDE.md`.

---

## [1.25.1] - 2026-12-13

A stress run of the two cards (2026-12-13; stress harness, git-ignored)
found three defects. (1) Shifts were reported without a charge nurse while a
nurse who could be charge worked them (B3 ICU: 3 and 4 such shifts on seeds 1
and 2). (2) An offered Cost card put nurses below their contract hours who
were at them in Fairness Optimized (S1 seed 2: two nurses 144 → 132 h for
$162), against the founder's decision "Cost never cuts a nurse below
contract". (3) An offered Cost card left more places short and more shifts
without a charge nurse than Fairness Optimized (B3 seed 1 ICU: 4 and 4
against 1 and 3), against "the options never change staffing levels". Both
decisions were held only by a test on six sample schedules. Two rulings of
the same day, in this version: "cuts a nurse below contract" includes a
nurse already below it who loses more hours, and coverage comes before
fairness inside the pool.

### Fixed

- **A charge-capable nurse on the shift is flagged as charge.** Repair's
  Release and Direct place people unflagged, and its charge step looked only
  at people not on the shift (`repair.ts`), so a Level 4 charge-qualified RN
  moved onto a charge shift to fill an RN place worked it unflagged. Repair
  now flags a nurse already on the shift first (`flagChargeOnShift`), and
  every build ends with one invariant, `ensureChargeFlags`
  (`src/lib/engine/scheduler/charge-flag.ts`): on a shift that needs a charge
  nurse and has none, flag the nurse on it who `canBeCharge`, Level 5 before
  Level 4, staff before agency. It is called once per build path
  (`generateSchedule` after its closing phase; the runner's baseline and both
  derived builds after theirs). It adds no one, so places, hours and dollars
  do not change. The counts on the cards, in the audit text and in the
  warnings are read after it.
- **Cost may not cut a nurse below contract, or cover less than Fairness.**
  `pickCheapest` (`scenarios/variants.ts`) now drops every build that
  `costRefusal` refuses before it compares prices: worse than the Fairness
  pick on any one of places short in total, shifts without a charge nurse
  and ICU/ER shifts without an RN supervisor, or more gaps in total
  (`cost_less_coverage`; pool members have the same total but may differ in
  the kind of gap, and the two cards may not, so this can refuse a pool
  member); or a nurse below her period target in it who has
  fewer hours there than in the Fairness pick (`cost_below_contract`,
  `cutBelowContract`; hours from `belowContractHours`, `contract.ts`). Newly
  below and further below are both cuts; a nurse at or above contract in
  Cost is always fine. (The first form of this fix refused only a nurse
  newly below; the ruling of 2026-12-13 read the founder's words strictly.)
  When the cheapest build is refused and nothing else is at least $50
  cheaper, Cost is not offered, with one of two new sentences: "A cheaper
  schedule was found, but it covers less than Fairness Optimized: more
  places unfilled, or more shifts without a charge nurse or supervisor." or
  "A cheaper schedule was found, but it gives a nurse who is below her
  contract hours fewer hours than Fairness Optimized does." The
  Cost audit entry records the refused build (`refusedCandidate`).
  `measureCandidate` stores places short by kind, shifts without a charge
  nurse or supervisor, and the hours of the nurses below contract for every
  build.
- **The pool keeps only the best-covered builds** (`eligiblePool`,
  `compareCoverage`, `coverageGaps`; ruling of 2026-12-13, coverage before
  fairness): a build is in the pool only when its total coverage gaps (places
  short plus shifts without a charge nurse plus ICU/ER shifts without an RN
  supervisor, each counting one) equal the smallest total of the five
  builds. Builds equal on the total are all in whatever the mix, and the
  fairness order decides among them. (A first form compared the three in
  order, places first; corrected the same day to the total, which is what the
  short-roster bound "places plus charge shifts" already meant.) Before, every build that covered as
  well as the baseline was in, so Fairness Optimized could cover less than
  another build (B3 seed 2 ICU at 1.25.0: 108 places and 52 charge shifts
  picked over 112 and 54). The baseline is no longer always in the pool; the
  pool is never empty. The Fairness audit entry lists each build's
  `placesShort`, `chargeMissing` and `supervisorMissing`. `coversAsWellAs`
  remains the guard of the baseline's free exchanges.
- Unchanged: the fairness order, swaps and callouts.

### Measured (2026-12-13, stress harness, 1.25.0 → 1.25.1; no hard violation at generation anywhere)

| Schedule             | Shifts without charge (a capable nurse on it) | Pool                           | Cost Optimized                                                                 | Fairness dollars  |
| -------------------- | --------------------------------------------- | ------------------------------ | ------------------------------------------------------------------------------ | ----------------- |
| B3 seed 1, ICU       | 3 (3) → 0 (0)                                 | five builds → fairness own run | offered $4,320 less, 4 short / 4 no charge → not offered, `cost_none_cheaper`  | $67,819 → $68,151 |
| B3 seed 2, ICU       | 4 (4) → 0 (0)                                 | four → fairness own run        | offered $1,942 less → not offered, `cost_none_cheaper`                         | $65,432 → $68,695 |
| B3 seed 2, Med-Surg  | 0 → 0                                         | unchanged                      | cost derived $1,424 less → cost own run $1,534 less (back in the pool)         | unchanged         |
| S1 seed 2, Med-Surg  | 0 → 0                                         | unchanged                      | offered $162 less, two nurses 144 → 132 h → not offered, `cost_below_contract` | $91,587           |
| X1 seed 1, Med-Surg  | 0 → 0                                         | unchanged                      | offered $391 less, three nurses below → not offered, `cost_below_contract`     | unchanged         |
| X1 seed 2, Med-Surg  | 0 → 0                                         | unchanged                      | offered $406 less, one nurse below → $358 less (baseline), nobody cut          | unchanged         |
| S1 6 weeks seed 2    | 0 → 0                                         | unchanged                      | offered $108 less, Kevin Turner 204 → 192 h → not offered                      | unchanged         |
| Founder ICU (logged) | 0 → 0                                         | unchanged                      | offered $60 less, Teresa Holloway 132 → 120 h (target 144) → not offered       | unchanged         |
| Default sample       | 0 → 0                                         | unchanged                      | Med-Surg seeds 1, 2 and ICU seed 2: offered $90, $90, $60 less → not offered   | unchanged         |

Every refused saving on the default sample and the founder's ICU came from
one or two nurses (0.9 FTE), already below target in Fairness Optimized,
losing a 12-hour shift each (James Wilson 204 → 192 h, Vincent Alvarez and Leah Hartman
204 → 192 h, Teresa Holloway 132 → 120 h). On B3 ICU the pool is now the one
best-covered build, so there is nothing else to offer. No offered Cost option
cuts a nurse below contract or covers less than Fairness. The founder's two
schedules at their logged seeds keep their written drafts byte-identical to
1.25.0; the ICU's Cost row is not offered any more (above).

Timings in the 1.25.0 entry and in `RULES_SPECIFICATION.md` §12.11 are now
stated as what they are: about, one run each, the generation job alone (the
founder's Med-Surg is about 1.4 s for the job and about 1.7 s with the
database copy and the evaluation).

### Tests and pins moved

- New: `scheduler/charge-flag.test.ts` (5: flagged, Level 5 preferred,
  nobody eligible stays a gap, a nurse who cannot be charge never flagged,
  and repair's Release case, which failed before the fix);
  `integration/charge-flag-invariant.test.ts` (a two-week ICU roster of three
  charge-capable RNs and two Level 3 agency RNs, seeds 1 and 2: no shift
  reported without a charge nurse while a nurse on it can be charge; the
  audit count and the rule checker agree; at 1.25.0 the nights of 03-05 and
  03-12 failed on every seed tried); `scenarios/variants.test.ts` (each
  refusal, the B3 and S1 cases, a refused build skipped for the next, the
  rule without dollars, the old reasons kept, 500 random pools; the Kevin
  Turner shape refused, above target in both and more hours in Cost
  allowed; the pool: total gaps decide and nothing else, the short roster's
  shape (104 places and 17 charge shifts, 19 gaps, beats 105 and 15, 20
  gaps), equal totals with a different mix both in the pool, a build
  covering more than the baseline drops it, all equal leaves the pool as
  before, the B3 seed 2 ICU shape, 200 random pools never empty and never
  worse than their best; a Cost build worse on any one measure is refused
  even with the same total, inside a pool too; equal on all three, or better
  on one and equal on the others, is allowed).
- `units/daily-operations.test.ts`: a swap that hands a flagged charge
  assignment to a nurse who cannot be charge is refused with 422 at the
  route and nothing moves (test only; swap logic unchanged).
- `integration/two-cards-bounds.test.ts`: a third sample, the default with
  the stress S1 leave over four weeks (Med-Surg, seeds 1 and 2; at 1.25.0
  Cost was offered $183 and $168 less with a nurse below contract; now not
  offered, `cost_below_contract`), and the runtime rule asserted on every run
  (`costRefusal` on the stored rows; the bound's below-contract list equals
  `belowContractHours`'s; `cutBelowContract` empty), every pool member asserted
  to have the smallest total of gaps of the audit entry's five builds,
  neither row more gaps than any of the five (was: as well as the
  baseline), and an offered Cost row not worse than the Fairness row on
  each of the three measures. Runs 6 → 8. The reason lists there and in `integration/variants.test.ts` include
  the two new codes.
- `integration/closing-phase.test.ts`: the three runs share one import (the
  schedule generated again), so nurses are compared by staff id, not by name.
- `holidays/holiday-ledger.test.ts`: the swap fixture picks charge-qualified
  nurses; the job now flags one of them as charge, and a swap moves the flag
  with the assignment, so a nurse who cannot be charge may not take it.
- Pins moved by the rulings:
  - `integration/variants.test.ts` (default sample, Med-Surg, seed 1): Cost
    offered ($90 less, fairness own run) → not offered, `cost_below_contract`
    (it gives James Wilson 192 h where Fairness gives 204 h of 216).
  - `integration/fair-hours.test.ts`, short roster seeds 1 to 3: unchanged.
    The bound "places plus charge shifts do not fall" holds (121: 104 places,
    17 charge shifts, the baseline build; 19 gaps against the fairness own
    run's 20).
  - `integration/weekend-limit.test.ts`: the pinned build summaries carry
    the three new coverage fields (all 0).
  - `cost/variant-cost.test.ts`: the pool is built from the builds alone.

Files: `src/lib/engine/scheduler/charge-flag.ts` (new), `repair.ts`,
`index.ts`, `runner.ts`, `contract.ts`, `closing-phase.ts` (a comment on the
misses cache), `src/lib/scenarios/variants.ts`, the tests above,
`RULES_SPECIFICATION.md` (1.20.1), `docs/05`, `docs/11`, `docs/ARCHITECTURE.md`,
`docs/DECISIONS.md`, `docs/KNOWN-TRAPS.md`, `package.json`, `package-lock.json`, `CLAUDE.md`.

---

## [1.25.0] - 2026-12-13

The founder, after 1.24.0: "I can still see there are a lot of cases where
preference is not matching." With his standing instructions ("When we are
talking about fairness, only think about fairness. Cost can be secondary," and
"it is not only about weekends ... please do a thorough check"), an audit of
the schedules found that harmless two-nurse swaps would take the founder's
Med-Surg schedule from 13 missed days off to 3 and the vacancy roster's
Med-Surg from 73 to 10, and that quick night-to-day turnarounds piled on the
nurses whose shift preference is "any". The misses came from several steps
(founder's Med-Surg: weekend sweep 6, local search 5, levelling 1, greedy 1),
and no step repaired them.

### Added

- **One closing phase ends every build** (`closingPhase`,
  `src/lib/engine/scheduler/closing-phase.ts`), in the place of the run step
  of 1.24.0: the three full runs, both derived builds, and the baseline after
  the free exchanges, in rounds with them as before. Three goals, in this
  order: (1) **missed preferences** (the most on one nurse, then the total,
  counted by `preferenceChecks` as in the fairness figures; moves start from a
  regular nurse's missed shift, the nurse with the most first); (2) **weekend
  runs** (the 1.24.0 objective, unchanged); (3) **quick turnarounds** (a day or
  evening shift that starts less than 48 hours after the end of the same
  nurse's night shift; exactly 48 hours is not quick; nights in other units'
  schedules and in the 7 days around the period count; regular and per-diem
  staff, not agency; the most on one nurse, then the total; starting from
  either shift, the day shift first).
- **Same moves for all three:** exchanges first, three-nurse rotations only
  when no exchange helps, both-day exchanges for runs; every shift moved has
  the same length and none is on call, so nobody's paid hours change.
- **One set of guards for all three**, those of 1.24.0 plus: no nurse ends
  worse on any of the three measures (more unmet preferences, a run over the
  maximum or longer, more quick turnarounds), and no earlier goal's objective
  may rise. Every move strictly lowers the three objectives compared in order,
  so the phase ends; the goals run in rounds until none moves, at most 10.
- **A second pursuit when runs remain:** preferences pursued first can use up
  the one shift a run needed. When the first pursuit leaves a nurse over the
  weekend maximum, the phase runs again from the same input with runs first
  and keeps the fairer result: judged by the founder's fairness order
  (`compareFairness` on the measured figures: staff overtime, unmet
  preferences, weekend runs, weekend shifts), the phase's three objectives
  (preferences, runs, turnarounds) only breaking a tie
  (`compareClosingResults`). On the founder's Med-Surg (fairness own run) it
  keeps one nurse over instead of two, with the same unmet preferences.
- **Quick turnarounds** have one definition
  (`src/lib/engine/scheduler/quick-turnarounds.ts`). They are not a rule, not a
  card line and not in the fairness order; the phase only removes them.
- **Not built:** booking agency to honour a preference. The founder's
  decision of 2026-12-13, provisional: "No, free swaps only" (it would take
  paid hours from staff at or under contract); "we are just testing stuff. we
  can change it later if it doesnt work".

### Changed

- `breakWeekendRuns` (`weekend-runs.ts`) is now the closing phase with the
  run goal alone; the pipeline no longer calls it. `generateSchedule`'s
  `callerBreaksWeekendRuns` is renamed `callerRunsClosingPhase`; the runner's
  `afterWeekendRuns` is `afterClosingPhase`.
- The rotation search is pruned: a rotation is formed only when both partners
  keep their week hours, and, when partner 1 cannot take the shift as she
  stands, only from her shifts within 7 days of it. Every move is still checked
  with all its legs applied. Without it the 12-week vacancy job took 45
  seconds.
- Documents say what the code does: the shift a nurse takes may be on any day
  she does not already work, a day of any weekend except the one she gives up
  (1.24.0 said "a day of a weekend she already works"); the free exchanges'
  run gate (`weekend_runs`) is lexicographic: a batch that shortens the
  longest run may leave more weekends over in all.
- Unchanged: greedy, local search, the weekend sweep, levelling, relief, the
  rules, the cards and the fairness order; no dollar test under the fairness
  and balanced policies (dollars cannot rise: equal lengths, no hours over 40
  added); under cost, dollars may not rise.

### Measured (2026-12-13, the Fairness pick, 1.24.0 → 1.25.0; seed 1 unless stated; times are about, one run each on an idle machine, the generation job alone, after the follow-up below)

| Schedule                       | Unmet (most on one) | Day-off / shift-type misses | Quick turnarounds (most) | Nurses over / longest run | Dollars             | Job           |
| ------------------------------ | ------------------- | --------------------------- | ------------------------ | ------------------------- | ------------------- | ------------- |
| Founder Med-Surg (logged seed) | 15 (3) → 1 (1)      | 12/3 → 1/0                  | 6 (2) → 0                | 1 / 3 → 1 / 3             | $91,434 → $91,428   | 1.1 → 1.4 s   |
| Founder ICU (logged seed)      | 11 (2) → 1 (1)      | 11/0 → 1/0                  | 1 → 0                    | 0 → 0                     | $56,988 → $56,988   | 0.3 → 0.4 s   |
| Default sample Med-Surg        | 18 (3) → 2 (1)      | 14/4 → 2/0                  | 9 (2) → 1 (1)            | 0 → 0                     | $137,226 → $137,226 | 5.8 → 6.7 s   |
| Default sample ICU             | 21 (4) → 2 (1)      | 21/0 → 2/0                  | 1 → 0                    | 1 / 3 → 0 / 2             | $85,554 → $85,494   | 1.3 → 1.5 s   |
| Vacancy 12-week Med-Surg       | 141 (28) → 20 (10)  | 69/72 → 1/19                | 29 (6) → 1 (1)           | 1 / 3 → 0 / 2             | $287,424 → $287,424 | 23.8 → 23.8 s |
| Vacancy 12-week ICU            | 89 (21) → 11 (6)    | 48/41 → 1/10                | 10 (5) → 2 (2)           | 0 → 0                     | $180,732 → $181,206 | 7.7 → 9.9 s   |

Quick turnarounds in the table are the app's own count
(`quickTurnaroundCount`: regular and per-diem staff, nights in other units'
schedules and in the 7 days around the period counted) on the written
Fairness pick of 1.24.0 (74b0082) and of 1.25.0. The founder's Med-Surg has
other figures by other definitions: 10 (most 2) on the draft stored in the
founder's database, the one the audit of 2026-12-13 read; 7 on the build
the phase is given in 1.25.0 (the fairness own run before the phase); 6 on the
1.24.0 pick, as in the table. All go to 0. The 12-week control roster (not in
the table): job 52.6 s at 1.24.0, 60.7 s now (Med-Surg; ICU 6.3 → 8.6 s).

No hard violations, no staff overtime anywhere. Dollars of each build are
unchanged by the phase; where they differ above, the pick is another build
(founder Med-Surg: fairness own run instead of the baseline; default ICU:
fairness own run instead of the baseline; vacancy ICU: its Med-Surg schedule,
read as outside rows, changed).

### Tests and pins moved

- New: `src/__tests__/scheduler/closing-phase.test.ts` (16: the
  quick-turnaround definition, 48 hours exactly not quick, other-unit nights;
  a day-off miss, a shift-type miss and a turnaround removed; a rotation; the
  worst-off nurse first; one test per coherence guard; the triple falls on
  every move; the input returned when nothing can improve; the runs-first
  pursuit kept when preferences first leave a run), a weekend-runs test (a
  weekend-exempt nurse never receives a partner's weekend shift in the
  weekend-for-weekend offer), and `src/__tests__/integration/closing-phase.test.ts`
  (renamed from `weekend-runs.test.ts`; default sample, Med-Surg, seed 1,
  phase off / run goal alone / all three: unmet (most, total) 3/20 → 1/2,
  quick turnarounds 3/12 → 1/1, runs 0 over with the run goal alone and with
  all three; hard violations 0, staff overtime not higher, every nurse's hours,
  the pick and its dollars identical).
- `integration/variants.test.ts` PINNED_BUILDS: unmet preferences, Fairness
  own run 35 → 4, fairness derived 18 → 2, Cost own run 26 → 2, cost derived
  18 → 3; weekend score 0.205 → 0.221, 0.147 → 0.214, 0.195 → 0.232, 0.147 →
  0.181 (swaps for preferences move weekend shifts within the weekend-shift
  ceiling). The weekend-score gap between the Fairness own run and the
  baseline 0.0582 → 0.0076. Counts, places and dollars unchanged.
- `integration/weekend-limit.test.ts` (vacancy roster): plain build unmet
  43 → 8 (most 14 → 5), nurses over 4 → 1 (longest 5 → 4), weekend score
  0.226 → 0.213; Cost own run unmet 56 → 8 (most 14 → 3), runs unchanged,
  regular weekend shifts 86 → 84, weekend score 0.272 → 0.286. Dollars
  unchanged.
- `fair-hours.test.ts` bound 9, `two-cards-bounds.test.ts` (Cost never
  fairer, the $50 floor): unchanged, passing.
- `agency-pass.test.ts`: every path's final list goes into `closingPhase`.

### Follow-up (same day)

- **Faster, same output.** Profiling the 12-week control job showed the
  phase spending its time on date arithmetic (`getWeekStart`, `getWeekendId`,
  `isWeekend` each build a `Date` per call) and on recounting a nurse's
  misses. The phase now remembers them (`memo`, misses per preferences object,
  date and shift type), reads a nurse's week hours from her own rows, and
  `quick-turnarounds.ts` remembers a date's midnight. Written drafts are the
  same byte for byte as before the follow-up on all eight measured schedules
  (default sample, 12-week control and vacancy rosters, both units; the
  founder's two at their logged seeds). Whole job on an idle machine, seed 1:
  12-week control Med-Surg 103.8 → 60.7 s (52.6 s at 1.24.0), vacancy
  Med-Surg 33.0 → 23.8 s (23.8 s), default sample Med-Surg 11.0 → 6.7 s
  (5.8 s).
- **The second pursuit is judged by the fairness order** (`compareFairness`
  on the measured figures), the three closing objectives only breaking a tie
  (`compareClosingResults`); before, the three objectives alone decided,
  which ignore overtime and weekend shifts. No measured pick moved.
- **Tests:** `scheduler/closing-phase.test.ts` 16 → 17 (two results that
  differ on most weekend shifts: the fairness order decides against the
  closing objectives; on a fairness tie the objectives decide);
  `integration/closing-phase.test.ts` checks per nurse, phase on against off,
  that no nurse has more unmet preferences, more quick turnarounds or more
  weekends over the maximum.
- **Figures corrected:** the quick-turnaround figures above now say which
  count each is; generation times are the idle-machine figures.

### Files

`src/lib/engine/scheduler/closing-phase.ts` (new),
`src/lib/engine/scheduler/quick-turnarounds.ts` (new),
`src/lib/engine/scheduler/weekend-runs.ts`, `src/lib/engine/scheduler/index.ts`,
`src/lib/engine/scheduler/runner.ts`,
`src/lib/engine/scheduler/weekend-run-facts.ts` (comment),
`src/lib/scenarios/fairness-order.ts` (comment),
`src/__tests__/scheduler/closing-phase.test.ts` (new),
`src/__tests__/scheduler/weekend-runs.test.ts`,
`src/__tests__/integration/closing-phase.test.ts` (renamed),
`src/__tests__/integration/agency-pass.test.ts`,
`src/__tests__/integration/variants.test.ts`,
`src/__tests__/integration/weekend-limit.test.ts`, `RULES_SPECIFICATION.md`
(1.20.0), `docs/05-scheduling-rules.md`, `docs/11-generating-schedules.md`,
`docs/ARCHITECTURE.md`, `docs/DECISIONS.md`, `docs/KNOWN-TRAPS.md`,
`CLAUDE.md`, `package.json`, `package-lock.json`.

---

## [1.24.0] - 2026-12-13

The founder's Med-Surg schedule for January 2027 had Laura Peterson on four
weekends in a row against a unit maximum of 2, and seven regular nurses over
it. Nothing in the generator broke a run once it was made: the weekend limit of
1.23.1 only refuses an agency hand-back, the weekend sweep sees runs only
through a soft penalty, and levelling, which runs after the sweep, moves
weekend shifts without looking at runs. The Fairness pick did not look at runs
either. Founder, 2026-12-13: "When we are talking about fairness, only think
about fairness. Cost can be secondary." (This entry describes the version as
finally committed, after a same-day review: two commits.)

### Added

- **A last step breaks runs of weekends** (`breakWeekendRuns`,
  `src/lib/engine/scheduler/weekend-runs.ts`). It ends every build: the three
  full runs, both derived builds, and the baseline, where it runs after the
  free exchanges, in rounds with them (another round while the step moved
  something, at most 5; on 14 of 26 builds measured the exchanges took
  something after the first round). For a regular nurse (full-time,
  part-time, float) whose run of weekends in a row is longer than the unit's
  Max Consecutive Weekends (weekends in other units and in the 7 days around
  the period counted), it tries to give one weekend of the run to a partner:
  an exchange (the partner takes her weekend shift, she takes one of the
  partner's shifts, on a weekday or on a day of a weekend she already works),
  a three-nurse rotation, or, when she works both days, two exchanges
  together. All shifts in a move have the same length and none is on call,
  so nobody's paid hours change. Partners may be agency or per-diem nurses.
  A move is taken only when (longest run over the maximum, nurses over,
  weekends over) strictly improves, so the step always ends. Nurses over are
  taken in passes, worst first, each tried again while a move for her is
  taken.
- **Guards on every move:** every hard rule; the charge place only to a nurse
  who can be charge; ICU/ER supervision and a Level 1's Level 5 kept; no role
  shortfall added; nobody's hours over 40 in a week rise; no week pushed
  above a nurse's contract week (or max-hours preference), a week already
  above may stay but not rise; no nurse with more unmet preferences; a
  weekend-exempt nurse never takes a weekend; no partner pushed over the
  maximum, and a partner already over gets neither a longer run nor more
  weekends over it; no nurse above the most weekend shifts any nurse of her
  role held before the step. No dollar test on the fairness policy; on the
  cost policy dollars may not rise.
- **Search bound** 150,000 rotations and both-day exchanges per call, a
  safety stop: the smallest round figure at which the 12-week vacancy roster
  finds every move the unbounded search finds.
- **Not built:** booking a new agency shift so a nurse can drop a weekend (it
  takes hours from a regular nurse). Runs that no move of the kinds above can
  break within the guards remain.
- **The fairness order sees runs.** The weekends criterion (still third, after
  staff overtime and preferences) now starts with the longest run over the
  maximum, then how many regular nurses are over it, then the most weekend
  shifts on one nurse and the total, as before. Eight steps instead of six.
  The figures are stored as `weekendRuns` (`max`, `longest`, `over`); options
  stored before 1.24.0 have none and read as nobody over.
- **The cards say it:** "Weekends in a row: none over 2" or "Weekends in a
  row: 1 nurse over 2 (longest 3: Marcus Reyes)"; a tie reads "(longest 3: 2
  nurses)"; names follow the weekend line's rule; no line for older options.
  "Less fair because" names the two new steps ("one nurse works 4 weekends in
  a row (the unit allows 2) where the longest in Fairness Optimized is 2.").

### Changed

- **The free exchanges may not make runs worse.** `takeFreeFairnessExchanges`
  refuses a batch whose run objective is worse (new refusal `weekend_runs`).
  Judged on weekend share alone, a batch could give a nurse a longer run.
- `generateSchedule` takes `callerBreaksWeekendRuns`; the runner's baseline
  sets it (run before the exchanges, the step changed them and a nurse on the
  default sample went from 1 unmet preference to 3).
- One run measure for the step, the figures and the cards
  (`src/lib/engine/scheduler/weekend-run-facts.ts`). Ties follow roster order,
  never staff ids (ids are made at import, and an order by id changed the
  result from one import to the next).
- `onRefused` reports each refused move once by key, with whether it would
  have helped, so a measurement of what blocks a run counts moves, not
  refusals (a raw count named overtime where the weekend-shift ceiling
  blocked the move). A refusal for shifts of different lengths is now
  "unequal length", not "contract week".
- Unchanged: levelling (`levelAndRelieve`, `canMoveShift`), the weekend
  sweep's phases, the Weekend Shifts Required figures and local search.

### Measured (2026-12-13, seed 1 unless stated; the Fairness pick)

Founder Med-Surg (logged seed): nurses over 7 to 1, longest run 4 to 3.
Founder ICU: 1 to 0. Default sample Med-Surg: 6 to 0. Vacancy 12-week roster
Med-Surg: 9 to 1, longest 6 to 3. Dollars of the Fairness pick unchanged in
every case. The whole job on the 12-week roster: 14 to about 24 seconds.

### Tests and pins moved

- New: `src/__tests__/scheduler/weekend-runs.test.ts` (moves, including a
  weekend for a weekend in an exchange and in a rotation; each guard with its
  refusal reason, including a partner already over who would get more
  weekends over; what blocks a run counted by move; strict improvement; the
  cost policy), `src/__tests__/integration/weekend-runs.test.ts` (default
  sample, Med-Surg, seed 1, with and without the step: nurses over 6 without,
  0 with; no nurse with more unmet preferences, no more staff overtime, same
  pick, same dollars), a free-exchange test (`weekend_runs`), and new cases
  in `fairness-order.test.ts`, `variant-wording.test.ts` and
  `scenarios/variants.test.ts` (the 500-pool tests now draw run figures).
- `integration/variants.test.ts` PINNED_BUILDS: Fairness own run unmet 36 to
  35, weekend score 0.153 to 0.205; Cost own run unmet 30 to 26, weekend
  score 0.159 to 0.195; derived builds unmet 20 to 18, weekend score 0.144 to
  0.147. The bound "Fairness own run within 0.05 of the baseline's weekend
  score" is now a pin of the gap, 0.0582 (what it guards: the weekend sweep
  ends; it was 0.28 or more while it did not).
- `weekend-limit.test.ts` pins (vacancy roster): plain build unmet 46 to 43
  (most 15 to 14), weekend score 0.262 to 0.226; Cost own run unmet 61 to 56
  (most 15 to 14), weekend shifts 87 to 86, weekend score 0.191 to 0.272; run
  figures added. Dollars unchanged.
- `fair-hours.test.ts` bound 9 unchanged ("nothing_found"): the rounds end
  with nothing free left on the sample.
- `agency-pass.test.ts`: every path's final list goes into
  `breakWeekendRuns`; the baseline makes one guarded free sweep per round
  (exactly as many as its run-step calls) and at most one relief check per
  round.

### Files

`src/lib/engine/scheduler/weekend-runs.ts` (new),
`src/lib/engine/scheduler/weekend-run-facts.ts` (new),
`src/lib/engine/scheduler/index.ts`, `src/lib/engine/scheduler/runner.ts`,
`src/lib/scenarios/fairness-order.ts`, `src/lib/scenarios/variant-wording.ts`,
`src/app/scenarios/page.tsx`, `src/app/api/scenarios/route.ts`,
`src/__tests__/scheduler/weekend-runs.test.ts` (new),
`src/__tests__/integration/weekend-runs.test.ts` (new),
`src/__tests__/scheduler/free-exchanges.test.ts`,
`src/__tests__/scenarios/fairness-order.test.ts`,
`src/__tests__/scenarios/variant-wording.test.ts`,
`src/__tests__/scenarios/variants.test.ts`,
`src/__tests__/integration/variants.test.ts`,
`src/__tests__/integration/weekend-limit.test.ts`,
`src/__tests__/integration/fair-hours.test.ts`,
`src/__tests__/integration/agency-pass.test.ts`, `RULES_SPECIFICATION.md`,
`docs/05-scheduling-rules.md`, `docs/11-generating-schedules.md`,
`docs/ARCHITECTURE.md`, `docs/DECISIONS.md`, `docs/KNOWN-TRAPS.md`,
`CHANGELOG.md`, `CLAUDE.md`, `package.json`, `package-lock.json`.

---

## [1.23.3] - 2026-12-13

The founder looked at the schedule grid and said the coloured circles next to
the nurses' names "don't mean anything", and that the point values in the Shift
Issues dialog mean nothing to a nurse manager. Both were true: the circle colour
came from a hash of the name, and "-3.5 pts" is an engine penalty, not a number
a manager can act on.

### Changed

- **The circle shows the role.** RN is blue, LVN (or LPN) is teal, CNA is
  purple, agency is dark slate whatever the role, and any other or unknown role
  is one neutral stone grey. The name-hash colours are gone, so a colour never
  appears without a meaning. `avatarColorClass(role, isAgency)` is the one
  definition. Agency nurses show the slate circle in the grid: the schedule
  payload (`GET /api/schedules/[id]`) now carries `staffEmploymentType` on each
  assignment row.
- **A key above the schedule grid.** One compact row that wraps on a phone:
  the four circle colours (RN, LVN, CNA, Agency), the charge-nurse shield, and
  six outlined squares in the grid's own border colours: Rule broken (red),
  Fairness flag (yellow), Extra staff (blue), Fully staffed (green), Short or no
  charge nurse (orange), Empty (grey). The grid and the key read the border
  colours from one shared constant, so they cannot drift.
- **No point values in Shift Issues.** The "-3.5 pts" chips are removed from
  every item. The yellow box now says "These do not break a rule. They are
  fairness and preference points worth a look." The "Schedule-wide" and
  "Preferences" badges stay. The Score details of the option cards, the
  database rule names and the option facts are unchanged.

### Files

`src/components/ui/avatar.tsx`, `src/components/schedule/grid-colors.ts` (new),
`src/components/schedule/grid-legend.tsx` (new),
`src/components/schedule/schedule-grid.tsx`,
`src/components/schedule/shift-violations-modal.tsx`,
`src/app/schedule/[id]/page.tsx`, `src/app/api/schedules/[id]/route.ts`,
`src/__tests__/ui/avatar-color.test.ts` (new),
`src/__tests__/schedules/hours-against-contract.test.ts`,
`docs/11-generating-schedules.md`, `CHANGELOG.md`, `CLAUDE.md`, `package.json`,
`package-lock.json`.

---

## [1.23.2] - 2026-12-13

Seven faults in the nurse phone portal (`/my`), all found by signing in as a
nurse and trying them. Two layers decide what a nurse can do: the allow-list in
`roles.ts` (is the route reachable) and each handler (is this row hers). Some
handlers were right but unreachable; others were reachable but trusted what the
phone sent.

### Fixed

- **A nurse can withdraw her own pending time-off request.** The Withdraw
  button always failed: the handler already checked "her own" and "still
  pending", but `roles.ts` did not let `DELETE /api/staff-leave/[id]` through.
  It does now. Approving or denying (PUT) stays closed to nurses.
- **A nurse's time-off request is always filed as pending.** A request that
  said `status: "approved"` used to be stored as approved. Managers recording
  leave may still set a status.
- **No time off for dates that have passed, and the end date cannot be before
  the start.** Everyone: both dates must be real `YYYY-MM-DD` dates and the end
  on or after the start. A nurse's start date may not be earlier than the day
  before the server's date; managers may still record past leave. The one-day
  allowance is deliberate: the server may run on UTC while the hospital is in
  Texas, and a nurse calling in at 8 pm for tonight must not be refused. The
  Start box on `/my/leave` now stops at today.
- **No second request over the same dates.** A pending or approved request of
  the same nurse that overlaps the new dates answers 409 "There is already a
  time-off request for these dates (Jun 19 to Jun 20, pending)." A denied
  request does not block; a request starting the day after another ends is
  fine.
- **A swap request must name the requester's own, still assigned shift.** A
  nurse could name another nurse's shift as hers. Now the shift must exist
  (404), be hers (403) and be assigned (409); a colleague's shift must belong
  to the colleague named (400), be assigned (409), and the colleague cannot be
  herself (400). The same checks apply when a manager logs a swap. The
  manager's Log Swap Request dialog now shows the error instead of a bare
  "Failed".
- **A nurse reads only her own availability.** `GET /api/prn-availability`
  returned every per-diem nurse's availability to any signed-in nurse. It is
  now scoped to the caller's own row whatever the query says; a nurse with no
  staff id gets nothing.
- **A nurse can no longer read a whole schedule.** `GET /api/schedules` and
  `GET /api/schedules/[id]` showed coworkers' names and overtime flags. Both
  are off the nurse allow-list (the Phase 1 allowance is withdrawn). No nurse
  page used them; her own published shifts come from
  `/api/staff/[id]/schedule`.

- **A nurse sign-in with no staff record is refused.** A nurse session with no
  `x-staff-id` fell back to the staff id in the request body or query, so she
  could file leave, request swaps, submit availability or list requests as any
  other nurse. `GET` and `POST /api/staff-leave`, `GET` and `POST
/api/swap-requests` and `POST /api/prn-availability` now answer 403 "Your
  sign-in is not linked to a staff record." (`nurseWithoutStaff` in
  `src/lib/auth/nurse-scope.ts`). `GET /api/prn-availability` already returned
  nothing. Checked and unchanged: `DELETE /api/staff-leave/[id]` (her id is
  missing, so it is not the row's owner: 403) and `PUT /api/swap-requests/[id]`
  (refuses a nurse with no id: 403). Managers and sign-in off are unchanged.
- **Tests now pin the caller's own id.** The leave and swap tests used a body
  id equal to the header id, so a dropped or forged filter would have passed.
  They now send nurse A's header with nurse B in the body and assert the
  overlap lookup, the stored row and the 403 use A.
- **The manager's leave form says why a request failed** (for example "There is
  already a time-off request for these dates"), as the nurse page does.
- **Toasts on the nurse pages sit above the bottom tab bar.** `ToastContainer`
  (`src/components/ui/toast.tsx`) lifts itself to 5rem from the bottom on `/my*`
  (1rem elsewhere).

### Files

`src/lib/auth/nurse-scope.ts`, `src/app/leave/page.tsx`,
`src/components/ui/toast.tsx`,
`src/__tests__/auth/nurse-without-staff.test.ts`, and, for the 1.23.2 fixes:
`src/lib/auth/roles.ts`, `src/app/api/staff-leave/route.ts`,
`src/app/api/swap-requests/route.ts`, `src/app/api/prn-availability/route.ts`,
`src/app/my/leave/page.tsx`, `src/app/my/page.tsx` (comment),
`src/app/swaps/page.tsx`; tests `src/__tests__/auth/roles.test.ts`,
`src/__tests__/leave/create-guards.test.ts`,
`src/__tests__/swap/create-ownership.test.ts`,
`src/__tests__/prn-availability/get-scoping.test.ts`; `docs/KNOWN-TRAPS.md`,
`docs/DECISIONS.md`, `docs/ARCHITECTURE.md`, `docs/06-managing-requests.md`.

---

## [1.23.1] - 2026-12-13

On the fairness builds a weekend shift now stays with agency rather than give
one regular nurse more weekends in a row than the unit allows. Found on a
stressed 12-week Med-Surg roster (seed 1): the fairness build booked 25 agency
shifts and, after the weekend sweep, its five staff charge nurses held 5, 5, 8,
3 and 8 weekend shifts. The agency part of overtime relief then handed 24 of
the 25 back to staff, testing only the hard rules and the 40-hour week, and one
charge nurse (Denise Walker) ended on 20 of the 24 weekend days. It was not a
shortage of agency nurses: with 4 and 8 more on the roster the result was the
same. The founder's decision: a nurse on every weekend is less fair than an
agency nurse. Design (with its build amendments of 2026-12-13):
`docs/superpowers/specs/2026-12-13-weekend-limit-on-agency-hand-back-design.md`.

### Fixed

- **The weekend limit (founder, 2026-12-13).** `handBackBreaksWeekendLimit`
  (`scheduler/weekend-limit.ts`) is the one place the condition lives. A nurse
  may not take an agency nurse's shift when the build runs under the fairness
  cost policy (the Fairness own run and derived builds), she is regular staff
  (full-time, part-time or float, `isRegularStaff`: a per-diem nurse offered
  her days herself and is never refused), the shift is on a Saturday or
  Sunday, she does not already work that weekend, and with it she would work
  more weekends in a row than the unit's Max Consecutive Weekends
  (`maxConsecutiveWeekends`, default 2, read as at least 1; no new setting).
  Saturday and Sunday of one calendar week are one weekend; weekends before
  and after count, her rows in other schedules included.
- **Both steps that hand an agency shift to staff use it.** In overtime relief
  (`relieveOvertime`) the agency search passes it down the taker search as an
  optional refusing test, so it applies to the one-step taker and to both
  nurses of a two-step move (Z on the schedule as it is, Y after Z's move),
  except to Y when the shift she gives and the booking are the two days of one
  weekend (her weekends do not change); the overtime search and
  `relievableOvertime` pass none. In the agency pass (`replaceAgencyShifts`) it
  is one more condition on a staff candidate, skipped when the booking is
  overtime for the agency nurse, judged by her hours in the state (the pass
  does not refresh the `isOvertime` flags between hand-overs, and a stale flag
  once left the limit on for an agency nurse in overtime: a staff nurse already
  working that weekend then took the shift as her fourth of the week, on
  stress roster D). So the limit applies only where agency comes before any
  staff extra shift, and it never gives a staff nurse overtime. The rule only
  refuses a taker: it never books agency, moves a shift or changes coverage.
  Inside one unit the limit never adds staff overtime. Across units it can change a later unit's schedules, because nurses who work in both units are placed differently: on stress roster D (seed 2) the second-period ICU Fairness schedule kept one staff overtime shift it did not have before the rule. That shift is on a charge place, and a charge place in staff overtime is not handed to agency (unchanged behaviour). Open question for the founder.
  (`scheduler/overtime-relief.ts`, `scheduler/agency.ts`)

### Not changed

- The baseline and both Cost builds of a unit: identical, assignment for
  assignment (`PINNED_BUILDS` unchanged; on the vacancy roster below their
  summaries are identical before and after). In a run of several units, a
  unit generated after another sees that unit's new Fairness schedule through
  the nurses who work in both, so its builds can differ (stress roster A, ICU).
- Overtime moves and an agency booking that is itself overtime are not limited:
  overtime comes before weekends in the founder's order.
- The fairness order, the pool, the two picks, swaps, callouts and open shifts.
- Runs of weekends made earlier in the build (construction, the sweeps) are not
  shortened; they still show as fairness flags.
- The demo sample and the short-staffed sample: every existing test figure is
  unchanged (the default sample's five builds, the short-staffed sample's
  options).

### Measured

Stress harness (git-ignored), 12 weeks, Med-Surg, on the built code against
the run before the rule. The Fairness Optimized card is the Fairness own run
in every row below. "Most" is the most weekend shifts on one regular nurse.

| Roster, seed | Before                               | With the rule                         |
| ------------ | ------------------------------------ | ------------------------------------- |
| A, seed 1    | most 20 (Denise), agency 1, $276,756 | most 13 (Denise), agency 9, $281,118  |
| A, seed 2    | most 21 (Denise), agency 1, $277,098 | most 11 (Denise), agency 11, $282,354 |
| B, seed 1    | most 11, agency 19, $286,890         | most 11, agency 20, $287,424          |
| B, seed 2    | most 10, agency 20, $287,262         | most 10, agency 20, $287,298          |

Roster A costs $4,362 (seed 1) and $5,256 (seed 2) more over 12 weeks, under
2%, with no staff overtime and every place filled. Cost Optimized on roster A
is unchanged ($275,748 and $275,754) and now $5,370 and $6,600 cheaper. On
roster A's ICU, generated after Med-Surg, the Fairness card is now a different
build (the baseline on seed 1, $170,568; the Cost own run on seed 2, $170,172),
because Med-Surg's new schedule changes the hours of the nurses who work in
both units; Cost Optimized is not offered there. Roster B's ICU: seed 1
unchanged, seed 2 one more agency shift ($180,576). No defect line on A or B.
On the six-week vacancy roster of the new integration test, the Fairness own
run went from 10 weekend shifts on one nurse (Denise Walker) and no agency to
6 and 4 agency shifts, $138,528 to $140,616, all 378 places filled, no staff
overtime.

### Tests

- `scheduler/weekend-limit.test.ts`: the weekends after alone reach the limit;
  a unit maximum of 1; a maximum of 0 read as 1; per-diem and agency nurses
  never refused; part-time and float refused like full-time.
- `scheduler/overtime-relief.test.ts`: under FAIR the agency booking (a charge
  place) on a third weekend in a row stays (BALANCED and COST hand it over); a
  second weekend in a row is allowed; a per-diem taker past the limit still
  takes it; the second taker in staff-list order takes it when the first would
  break the limit (BALANCED: the first); two-step moves refused for Y and for
  a part-time Z; Y trading one day of a weekend for the other is not limited,
  Z still is; the weekend before the period (an outside row) counts; an
  overtime move and an agency booking in overtime are not limited; every case
  keeps the people on each shift and its charge nurse and adds no overtime.
- `scheduler/agency.test.ts`: the agency pass keeps the booking under FAIR and
  hands it over under BALANCED; a second candidate inside the limit takes it
  (BALANCED: the regular nurse); a per-diem candidate past the limit takes it;
  overtime judged by the agency nurse's hours (a stale flag does not lift the
  limit, a missing one does not keep it); the limit never hands the shift to a
  staff nurse who would go over 40 hours.
- `integration/weekend-limit.test.ts` (new) with
  `helpers/vacancy-roster.ts` (new; the demo workbook with eight vacancies and
  nine reserve nurses): Med-Surg, seed 1, through the real import and
  generation job: the Fairness own run at or under 8 weekend shifts on one
  nurse, at least one agency shift, no staff overtime, as many places filled
  as the baseline; the baseline and Cost own run pinned to their summaries
  before the rule.

## [1.23.0] - 2026-12-12

Two cards: Fairness Optimized and Cost Optimized. The founder said three cards
were confusing and asked for two: "Fairness Optimized should have more equally
distributed shifts, and Cost Optimized should only focus on optimizing the
cost. It should not be that Cost Optimized is also getting more score on the
fairness scale." Measured on 28 schedules at 4728e61, Fairness was offered on
none, and Cost on 22, ten of them with a higher weekend-fairness percentage
than Balanced. Three causes: the weekend percentage rises when regular staff
simply work more weekends; the Cost card was a separately built schedule whose
fairness figures differed by chance; and fairness was three measures with no
order, so a schedule with no staff overtime and more unmet preferences was
never "kinder". Now one pool, one fairness order, two picks: the guarantee that
Cost is never fairer follows from the choice itself. Design:
`docs/superpowers/specs/2026-12-12-two-cards-design.md` (with its amendments of
2026-12-12); plan: `docs/superpowers/plans/2026-12-12-two-cards.md`.

### Changed

- **One fairness order (founder, 2026-12-12).** `compareFairness`
  (`scenarios/fairness-order.ts`) is the only place it lives; the first step
  that differs decides and lower is fairer: (1) staff overtime shifts (everyone
  but agency, per-diem included); (2) the most staff overtime shifts on one
  nurse; (3) the most unmet preferences on one nurse; (4) unmet preferences in
  total (every row, every employment type; `preferenceChecks`); (5) the most
  weekend shifts on one regular, non-exempt nurse; (6) weekend shifts of those
  nurses in total. `fairnessFigures` counts the six from a schedule's rows;
  each "most" keeps every nurse tied at it. The founder was shown that putting
  weekends before preferences would protect one more nurse on the
  short-staffed sample (Angela Torres, 9 weekend shifts of 18) and kept his
  order: overtime, preferences, weekends.
- **One pool, two picks.** A run makes the same five builds as before, by the
  same steps, seeds and order (baseline, Fairness own run and derived, Cost
  own run and derived), and measures every one of them, dollars included
  (`measureCandidate`). The builds that cover as well as the baseline form the
  pool, one per set of (shift, nurse) pairs (`eligiblePool`). **Fairness
  Optimized** is the pool's fairest (`pickFairest`; ties: fewer whole cents
  when every member has dollars, then the baseline, then pool order); it can
  be any of the five builds. It is written to the schedule as the draft and its
  row is selected. **There is no cost limit on it (founder, 2026-12-12):** on a
  roster that carries staff overtime it is usually the build that books agency
  before staff overtime. **Cost Optimized** is the pool's cheapest in whole
  cents (`pickCheapest`; ties: the fairer, then pool order), offered when it
  costs at least $50 less than Fairness Optimized. Without dollars for every
  member it is the lowest cost score among the members that pass the rule
  without dollars (`isCheaperByScore`) and are strictly behind on the order
  (07aff37). So an offered Cost Optimized is always strictly behind Fairness
  Optimized on the order. (`scenarios/variants.ts`, `scheduler/runner.ts`)
- **Two stored rows, with their figures.** "Fairness Optimized" (selected) and
  "Cost Optimized" (offered or not, with the reason; when not offered it holds
  the Fairness schedule). Each row stores the six figures as measured when the
  picks were made, in a new nullable JSON column `scenario.fairness_figures`,
  and the cards read them, so a card always agrees with the choice even after
  a nurse's preferences or employment type change. The not-offered reasons are
  the three Cost reasons, worked out from the Fairness pick (`notOfferedReason`).
  The audit entries read "Fairness Optimized schedule auto-generated: N
  assignments, ..." (its details list every build, its figures, dollars and
  whether it was in the pool) and "Cost Optimized offered: N assignments" or
  "Cost Optimized not offered: " and the reason's sentence (for example "No
  schedule at least $50 cheaper was found."); the build each came from and
  the reason code are in the details (`storedCandidate`, `notOfferedReason`).
  (`db/schema.ts`, `scheduler/runner.ts`)
- **A failed regeneration keeps the previous draft (final review,
  2026-12-13).** The job used to delete the schedule's assignments, its two
  options and its holiday-ledger rows at about 8% progress, before the five
  builds, so a throw or a restart in between left an empty schedule. Now the
  delete, the new assignments and holiday-ledger rows, the schedule's status,
  the two option rows and the two audit entries are one transaction, written
  after the picks; a failure anywhere in the run leaves the previous draft and
  its options exactly as they were, and the job is marked failed. No build
  reads the old rows (the context drops this schedule's own assignments, the
  outside rows skip it, the weekend history ends seven days before the
  period, and nothing in the builds reads the options or the holiday ledger),
  so the builds are unchanged: the pinned build counts and the stress
  harness's per-schedule picks and dollars are identical. Foreign-key
  enforcement is off for the whole transaction (old callout and swap records
  point at the old assignments); the transaction checks that every new
  assignment names a nurse, shift and schedule that exist before it commits.
  (`scheduler/runner.ts`)
- **The cards show counts, not a percentage.** Each card: name and status (no
  line under the name), the stored description, "Estimated cost as generated
  $X", "Staff overtime: none" or "17 shifts · most for one nurse 5 (Denise
  Walker)", "Unmet preferences: 143 in total · most for one nurse 28 (Carol
  Ramirez)", "Weekend shifts: 4 to 11 per nurse (most: Raymond Patterson) ·
  131 by regular staff", "Agency: 19 shifts". A tie reads "most for one nurse
  4 (2 nurses)" (on the weekend line "(most: 2 nurses)"; no name when the most
  is 0). The Cost
  card adds "$7,549 less than Fairness Optimized", "Less fair because: ..."
  (the deciding step with both figures; on the three "most" steps a Fairness 0
  reads "where Fairness Optimized has none."), "Changes N of M assignments
  compared with Fairness Optimized.", the list of changes, then "Score
  details" (Coverage, Cost, Preferences met, Skill Mix). When Cost is not
  offered the page shows one card and "Cost check: ..." under it. The status
  badge of an option that is not on the schedule reads "not applied", in the
  neutral style of a draft (it used to read "rejected", in red, on the
  Fairness card after the manager applied Cost; the stored status is still
  "rejected"; `statusBadge`). There is no "Overall" percentage on the cards:
  it is a composite that still weighs the retired weekend-share score, so
  Cost Optimized could show the higher one (the stored `overallScore` is
  unchanged). The weekend-fairness bar and the "Compared with Balanced"
  sentence are gone. The page heading, the progress steps ("Building
  schedules", "Choosing the fairest and the cheapest") and the schedule page's
  preference note name two options. (`scenarios/variant-wording.ts`,
  `scenarios/variant-facts.ts`, `scenarios/variant-changes.ts`,
  `cost/format.ts`, `app/api/scenarios/route.ts`, `app/scenarios/page.tsx`,
  `app/schedule/[id]/page.tsx`)
- **Options generated before this version are not shown.** A schedule with a
  row named "Balanced", or no Fairness row with stored figures, shows "These
  options were generated by an earlier version. Generate again to compare
  Fairness Optimized and Cost Optimized." Its assignments are untouched.
  (`withReference`, `isLegacySchedule`)
- Gone: `isKinder` as the offer test (it remains only as the guard of the
  baseline's free exchanges), `isCheaper`, `chooseCandidate`,
  `fairness_nothing_kinder`, `sameAsBalanced`, `costDifferenceFromBalanced`,
  the "Fairness check" line and the "nothing to choose" line.

### Not changed

- The five builds: their steps, weights, cost policies, seeds and order. The
  generator's own scoring and its weekend-share measure (`fairnessScore` is
  still stored). Swap and callout logic.
- Staffing levels: both options cover at least as well as the baseline build;
  neither cuts a nurse below contract.

### Known limits

- Only the baseline build takes the weekend exchanges that cost nothing
  (`takeFreeFairnessExchanges`); the other four do not. When Fairness
  Optimized is another build, such free exchanges may remain in it. The builds
  were deliberately not changed in this work (`docs/KNOWN-TRAPS.md`).
- Fairness Optimized is the fairest of five builds, not the fairest schedule
  that exists, and which build wins can turn on one unmet preference, so two
  runs of the same roster can put different builds on the cards.
- The worst-off figures are counts, not shares: they do not adjust for
  part-time hours.

### Upgrading

- An existing database needs `npm run db:push` for `scenario.fairness_figures`;
  production runs it at `prestart`. Schedules generated before 1.23.0 show the
  notice above until generated again; the live demo's schedules are
  regenerated at release.

### Measured

Stress harness (git-ignored), 2026-12-12, seeds 1 and 2, 60 schedules: the
default and short-staffed samples at 6 weeks, the default sample and nine
stress rosters at 12 weeks or two 6-week periods, both units. No defect line:
no hard rule broken, every offered Cost card strictly behind on the order, at
least $50 cheaper and covering as well as the Fairness card, every stored
figure equal to a recount on the snapshot, and the written schedule equal to
the Fairness row's snapshot.

- Default sample, 6 weeks: Med-Surg Cost at $90 less (seed 1) or one card
  (seed 2: the Fairness pick, $137,136, is the cheapest); ICU Cost at $60 less
  on both seeds; deciding step the most unmet preferences on one nurse.
- Short-staffed sample, Med-Surg: Cost at $282 and $492 less; Fairness most
  unmet on one nurse 4 (30 in total on seed 1; 39 on seed 2); Cost 11 (Brian
  Sanders), 45.
- Stress B (12 weeks, vacancies and long leave): Fairness with no staff
  overtime and 19 to 21 agency shifts; Cost $7,549 and $7,921 cheaper on
  Med-Surg, $6,985 and $6,261 on ICU, 17 to 18 staff overtime shifts. Stress E
  (no extra reserve): Cost $10,809 and $10,487 cheaper on Med-Surg, $10,153 and
  $9,537 on ICU, 21 to 24 staff overtime shifts.
- The Fairness pick was the baseline build on 12 of 60 schedules, the Fairness
  own run on 35 and the Cost own run on 13; Cost Optimized was offered on 40.
- Rerun after the one-transaction write (2026-12-13), with a new defect line:
  no offered Cost option puts a nurse below contract who is at or above it in
  Fairness Optimized (the definition of `two-cards-bounds.test.ts`). No defect
  line on any of the 60 schedules; the picks and dollar differences are
  identical to the first run.

### Tests

- `scenarios/fairness-order.test.ts` (new): the six figures and their
  populations, ties in a worst-off, the order step by step, `decidingStep`.
- `scenarios/variants.test.ts`: the pool (coverage, duplicates, baseline
  first), `pickFairest` and its tie rules, `pickCheapest` with and without
  dollars (never as fair as the Fairness pick), the reasons, `withReference`
  and legacy schedules.
- `scenarios/variant-wording.test.ts`, `scenarios/variant-facts.test.ts`,
  `cost/variant-cost.test.ts`: the card lines, the "Less fair because" line on
  every step, the Cost check line, the dollar difference with Fairness.
- `integration/two-cards-bounds.test.ts` (new): on the default sample (both
  units) and the short-staffed sample, seeds 1 and 2, through the real import
  and generation job: two rows, the Fairness snapshot is the schedule, it is
  first on the order among the pool, an offered Cost row is strictly behind and
  at least $50 cheaper, both cover as well as the baseline, neither breaks a
  hard rule (the Cost row applied through the route).
- `integration/variants.test.ts`, `fair-hours.test.ts`,
  `short-staffed-sample.test.ts`, `generate-all-units.test.ts`,
  `mixed-roster-generation.test.ts`, `scheduler/runner-measure.test.ts`,
  `holidays/holiday-ledger.test.ts`: moved to the two rows.
- `integration/regeneration-write.test.ts` (new, final review): a failure
  inside the write (the holiday-ledger rebuild throws after the new
  assignments are in) and a failure in the last build each leave the
  schedule's assignments, option rows, holiday ledger, schedule row and audit
  entries exactly as the previous run left them, mark the job failed and leave
  foreign-key enforcement on; a new assignment naming a nurse who does not
  exist rolls the write back; the Cost audit entry gives the reason's
  sentence, not its code. `integration/variants.test.ts` also rejects the
  three reason codes in an audit description.
- `scenarios/variant-facts.test.ts`: the list route reads stored figures that
  no snapshot row supports (it fails if the route recounts them).
  `scenarios/variant-wording.test.ts`: the weekend line's name, tie, gone
  nurse and no-name cases; `statusBadge`.

## [1.22.0] - 2026-11-30

Variants judged on their own goals. The three variants cost the same to the
dollar, and Cost was almost always a copy of Balanced. Two things caused it:
every variant had to have no more overtime and agency than Balanced, so
Fairness could not spend and Cost could not be less fair; and on a fully
staffed roster there is little money to move, because paid hours are fixed by
the places a unit must fill and by contracts. Now each variant has its own
order for who takes a place beyond contract, every schedule is cleared of
overtime that a one- or two-step move can remove, and a variant is offered only
when it is better on its own goal. When nothing is cheaper or kinder the page
says so and why. Design: `docs/superpowers/specs/2026-11-29-variant-policies-design.md`
(with its amendments of 2026-11-30).

### Changed

- **Balanced takes the weekend exchanges that cost nothing (founder,
  2026-12-06).** The Fairness card kept offering "weekend fairness 78% instead
  of 66%; same cost", and a Cost schedule could come out more even on weekends
  than Balanced; the founder asked what kept Balanced from being that schedule.
  Nothing a manager can see did: Balanced's weekend step accepts an exchange
  only when its weighted penalty falls, and weekend evenness counts for little
  there. Now, when the Balanced schedule is finished, the generation job looks
  for exchanges of a weekend and a weekday shift between regular nurses (same
  length, both paid or both on call) and keeps them, all or nothing, only when
  they are free: everybody has the paid hours and overtime premium she had, by
  the app's own cost rule; staffing, charge nurses, supervisors and preceptors
  are kept; overtime relief still finds nothing to do; and the schedule is
  kinder (weekends more even or fewer preferences missed in total, nothing
  worse). Both variants start from, and are compared with, that schedule.
  Consequence: the Fairness card is offered only when it is kinder than this at
  a price; when it is not, it is one line under the cards ("Fairness check: No
  kinder schedule was found: ..."), like the Cost check, instead of a second
  card that repeats Balanced (`scenarios/variant-wording.ts`,
  `scenarios/page.tsx`). Measured on 28 schedules (both samples and five stress rosters, two
  runs each): no hard rule broken; Fairness offered on none; Cost on 18. On the
  short-staffed sample Balanced reads weekend fairness 81% (76% before, with
  Fairness offered at 81%) and Cost "$282 less; weekend fairness 79% instead of
  81%". On the default sample both variants are check lines. An independent
  review found four defects before the commit, each fixed with a test (an
  exchange could bring back relievable overtime; one unequal exchange lost the
  whole batch; the cost check summed hours and missed on-call and other-unit
  hours; a Level 1 nurse could lose her preceptor). Known limit: a Cost card
  can still read a higher weekend-fairness percentage on a short-staffed
  roster, because the percentage is evenness among regular staff; in those
  runs regular staff worked 10 to 18 more weekend shifts (see
  `docs/KNOWN-TRAPS.md`). (`scheduler/runner.ts`, `scheduler/local-search.ts`,
  `scheduler/types.ts`)
- **Each variant has its own cost order.** The weight profile carries a
  `costPolicy` (`"balanced"`, `"fairness"`, `"cost"`); `choice.ts` is the one
  place it is read. Balanced is unchanged: staff with no overtime, staff on one
  extra shift (week up to 48 hours), agency with no overtime, a weekend-exempt
  nurse on a weekend, the rest. Fairness puts agency with no overtime before a
  staff nurse's extra shift. Cost, when it has hourly rates: among staff with
  no overtime it keeps Balanced's shape (the exact role, then a nurse within
  contract whatever her rate, then the cheapest shift); when every candidate
  is overtime or agency, the candidate whose shift costs the fewest dollars
  wins (`cheapestByDollars`, through the one cost rule `shiftCostFor`); a
  weekend-exempt nurse on a weekend stays last. Dollars decide a choice only
  when every candidate in it has a rate (`dollarRatesFor`); otherwise that
  choice uses the Balanced order, so an unknown rate is never treated as the
  dearest. Only the Cost candidates get rates. Every step of a run uses its
  own order: construction, repair, the overtime sweep's replacement pass,
  overtime relief and the agency pass. The cross-role exception (a higher
  license on an extra shift comes after exact-role agency) applies under the
  Balanced order only. (`types.ts`, `weight-profiles.ts`, `choice.ts`,
  `greedy.ts`, `repair.ts`, `local-search.ts`, `agency.ts`, `index.ts`)
- **Cost in the overtime sweep and the agency pass.** Under Cost with rates the
  sweep's replacement pass takes a nurse within contract whatever her shift
  costs, and a nurse beyond contract only when her shift costs less than the
  overtime shift; it tries them in the cost order's own groups. The agency pass
  drops its 48-hour filter when the agency nurse and every staff candidate have
  a rate, so a nurse at 48 hours ($810 at the sample rates) can take an agency
  shift ($1,020). (`local-search.ts`, `agency.ts`)
- **Extra shifts are spread.** When every candidate for a regular place is staff
  who would pass 40 hours with it (on a weekend, after weekend-exempt nurses
  are set aside), the generator keeps those with the fewest
  weeks over 40 hours so far, then the one whose week is furthest below (or
  least above) her own weekly contract (`spreadExtraShifts`, called by
  `narrowForPlace`). The charge place is not spread: there it left one place
  and one charge shift unfilled on the fair-hours test roster (313 of 314
  places, 49 of 50 charge places). Why: on the 12-week leave test both extra
  shifts went to the same 0.6 FTE part-timer in two weeks running.
- **Overtime relief.** New pass `relieveOvertime` (`overtime-relief.ts`). An
  overtime shift is removed when one of that nurse's shifts in the week can go
  to a same-role nurse who stays at 40 hours or under with it (one step), or to
  a nurse Y who can take it once one of Y's shifts that week has gone to such a
  nurse Z (two steps). Every move is tested with the real hard rules and
  `keepsSupervision`, and is taken without a soft-penalty test. Once no
  overtime shift has a move, each agency booking gets the same search with the
  same takers, so a booking a per-diem nurse could free is removed. Agency
  nurses and weekend-exempt nurses on a weekend are never takers; a charge
  place goes only to a nurse who can be charge. It runs after the weekend
  sweep and before the agency pass, and again as the last step, in turn with
  levelling (`levelAndRelieve`, `level-and-relieve.ts`): level, relieve; if
  relief moved anything, level and relieve again; stop when relief changes
  nothing (cap 20 rounds). Why: on short rosters every overtime shift was a charge nurse's
  fourth shift of the week, made in construction and never changed, while
  per-diem RNs who had offered earlier days went unused. Relief once after
  levelling was not enough: its taker can be a per-diem nurse or a nurse past
  her target, which reopened the gaps levelling closed.
- **The Fairness candidate built from Balanced hands staff overtime to agency**
  (`replaceStaffOvertimeWithAgency`, `agency.ts`): each overtime shift of a
  staff nurse that is not a charge place goes to the first agency nurse of the
  same role who can take it at 40 hours or under and passes the hard rules and
  supervision checks, without a soft-penalty test. It runs between relief and
  the agency pass, on that candidate only. Fairness asks nobody to stay while
  agency can work.
- **Each variant is judged on its own goal.** `isAcceptable` is gone
  (`src/lib/scenarios/variants.ts`). Both variants must cover as well as
  Balanced (`coversAsWellAs`: no fewer places filled, no fewer shifts with a
  valid charge nurse, no fewer ICU/ER shifts with an RN supervisor) and change
  at least one pair. **Cost** is offered when it is at least $50 cheaper than
  Balanced (`isCheaper`, `COST_MIN_SAVING_DOLLARS`), whatever its overtime or
  agency; without dollars on both sides it is judged by the old rule (no more
  agency, no more overtime and agency together, a cost score better by 0.005).
  **Fairness** is offered when it is kinder to staff on one measure and worse
  on none (`isKinder`): fewer overtime shifts for staff, a weekend-share score
  lower by 0.005, fewer preferences not met (by count, see the next item). It
  may cost more or use more agency. Of two candidates, Cost keeps the lower
  dollars; Fairness the one with fewer staff overtime shifts, then fewer
  preferences not met, then the lower weekend-share score.
- **Fairness is judged on the preferences the card shows, and its sentence
  leads with the gain.** A Fairness card was offered while its sentence listed
  only what got worse ("$15 more; weekend spread 7–12 instead of 7–11; 7 fewer
  preferences met"). Two causes. The "worse on none" test took a preference
  score within 0.005 as equal, which was 7 preferences on a 12-week schedule;
  and the sentence did not say the gain that earned the offer, the weekend
  share (the "Weekend fairness" bar). Now preferences are judged by the count
  the card prints, with no tolerance: a Fairness card is offered only when it
  misses no more preferences than Balanced (`preferenceMisses` on
  `CandidateMeasure`, carried out of `rawScoreFromDrafts` and written in the
  audit entry; the preference score is still stored and shown). The sentence
  for a Fairness card leads with "weekend fairness 90% instead of 86%", then
  preferences, overtime, agency and float, and gives the cost last; the Cost
  card keeps its order (cost first) and says the same percentage in the place
  of the spread. When the two percentages are equal, the spread clauses are
  printed as before. The percentage is the bar's: one function
  (`scorePercent`, `variant-facts.ts`) serves the bars and the sentence.
  Founder's decision, 2026-11-30: "Yes, fix it". (`variants.ts`, `runner.ts`,
  `variant-facts.ts`, `variant-wording.ts`, `src/app/api/scenarios/route.ts`,
  `src/app/scenarios/page.tsx`)
- **The Fairness candidate built from Balanced no longer trades a preference
  for weekend fairness.** Since the offer rule above, a Fairness card is offered
  only when it misses no more preferences than Balanced. The weekend sweep that
  builds that candidate still took exchanges that evened weekends at the price
  of a missed preference, so the whole schedule was then withheld: on Med-Surg
  the candidate derived from Balanced passed in only 2 of 15 runs (measured
  before this change, on five schedules, five runs each). Now the sweep of that
  candidate, and only that one, takes no exchange that adds a missed
  preference, in either phase (`wouldAddPreferenceMiss`, counted by
  `preferenceChecks`, the count behind the card and the stored score). An
  exchange that keeps the count equal or lowers it is judged as before. The
  runner gives that one sweep the weights
  `{ ...FAIR, protectPreferences: true }`; no profile carries the flag, so Balanced, Cost and the Fairness own run
  are unchanged. A throwaway spike in which the sweep refused such exchanges
  passed in 25 of 25 runs, never with more missed preferences than Balanced,
  with weekend fairness 2 to 6 points better on Med-Surg. The own run is left
  alone: with the guard its weekend score went from 0.15 to 0.27 on the default
  sample at seed 1, worse than Balanced's 0.17. Relief and levelling run after
  the sweep and do not look at preferences, so the guard does not promise the
  offer. Founder's decision, 2026-11-30: "Yes, build it". (`types.ts`,
  `local-search.ts`, `runner.ts`)
- **The verdict is stored.** Two new nullable columns on `scenario`: `offered`
  and `not_offered_reason` (`cost_no_premium`, `cost_forced_overtime`,
  `cost_none_cheaper`, `fairness_nothing_kinder`), written at generation and
  in the audit entry. A row with a verdict is "same as Balanced" exactly when
  it is not offered. Rows stored before 1.22.0 have none and are judged as
  before, from their stored scores. (`schema.ts`, `runner.ts`,
  `src/app/api/scenarios/route.ts`)
- **What the page says.** A Cost variant that is not offered is one line under
  the cards instead of a card: "Cost check: " and its reason. When neither
  variant is offered, one line above the cards: "This roster covers the
  schedule one way. There is nothing cheaper or kinder to choose." A card that
  is not offered ends with its reason instead of "No better schedule was found
  for this goal." The reasons, each saying only what was tested: "No overtime
  or agency to remove, and no schedule at least $50 cheaper was found.", "The
  only overtime left is on charge shifts, and no schedule at least $50
  cheaper was found.", "No schedule at least $50 cheaper was found.", and "No
  kinder schedule was found: none had less staff overtime, more even weekends
  or more preferences met without being worse on another." The counts line adds
  "Preferences not met N", and the comparison sentence ends with "N more
  preferences met" or "N fewer preferences met". The counts and the preference
  score share one function (`preferenceChecks`, `preference-misses.ts`); the
  score is unchanged. In Score details the bars "Fairness" and "Preference" are
  now "Weekend fairness" and "Preferences met". The line under each title says
  what the variant does: "Even weekends, preferences met, no overtime asked
  while per-diem or agency can work" and "Contract hours first, then the
  cheapest person for every extra shift". (`variant-wording.ts`,
  `variant-facts.ts`, `src/app/scenarios/page.tsx`)
- **A short-staffed sample.** The Setup page offers a second download,
  "Short-staffed sample (two RN vacancies)", while the hospital has no staff:
  the default sample without Kevin Turner and Emily Cooper, the two full-time
  Med-Surg RNs who are not charge-qualified (`SHORT_STAFFED_VACANCIES`,
  `buildSampleWorkbook(today, { shortStaffed: true })`,
  `GET /api/import?sample=short-staffed`, snapshot
  `public/sample-hospital-short-staffed.xlsx`). The default sample is not
  changed. On it the three variants differ (see Measured). Founder's decision,
  2026-11-30: "Accept two vacancies". (`sample-hospital.ts`,
  `src/app/api/import/route.ts`, `src/app/setup/page.tsx`,
  `src/lib/import/sample-links.ts`, `scripts/build-sample-workbook.ts`)
- **Fixes after the final review.** (1) Cost's order among nurses with no
  overtime is Balanced's: before, "within contract" was taken across every
  license rank, so an RN within contract took a CNA place ahead of a CNA with
  no overtime (`choice.ts`, `dollarChoice`). (2) The spread rule runs after the
  weekend-exempt step: past 48 hours on a weekend, an exempt nurse with fewer
  weeks over 40 no longer beats a non-exempt one (`narrowForPlace`). (3)
  Overtime relief also searches agency bookings (above): on the 12-week leave
  test Fairness had booked an agency RN on a Sunday that a part-timer could
  take once a per-diem nurse took one of her weekdays (`overtime-relief.ts`).
  (4) The verdict compares the scores unrounded; only what is stored is
  rounded, so 0.1251 against 0.1249 is no longer read as 0.13 against 0.12
  (`rawScoreFromDrafts`, `measureCandidate`, `runner.ts`). (5) The four
  reasons say only what was tested (above); a stored reason the code does not
  know gets the `cost_none_cheaper` sentence (`variants.ts`). (6) The coverage
  sentence names what is missing: "Full coverage achieved." only when no role
  place is short, every shift that needs a charge nurse has one and every
  ICU/ER shift with staff has an RN supervisor; otherwise, for example, "10
  shift(s) without a charge nurse." (`coverageSentence`, next to its matcher in
  `variants.ts`; `countCoverFlags` also returns the two missing counts; the
  Balanced audit entry carries them). (7) Fairness and Cost store no lead
  sentence ("Maximises weekend equity ..." and "Minimises overtime and
  float/agency use." are gone: the line under the title says what each does);
  Balanced keeps its own. The progress tiles read "Weekends and preferences"
  and "Lowest cost". (8) The preference measure reads the weekday in UTC
  (`weekdayName` in `date/week.ts`, used by `preference-misses.ts`,
  `softPenalty`, the preference-match rule and the older scorer): on a server
  west of UTC a Saturday read as Friday. Other rule evaluators still read
  local time (see `docs/KNOWN-TRAPS.md`).

- **Publishing with open gaps (founder, 2026-12-02).** Publish used to be
  locked whenever the schedule broke any hard rule, with no way round: when a
  gap cannot be fixed (four of six charge nurses on approved leave in the same
  week leave four shifts without a charge nurse whatever anyone does) the manager
  could post no schedule at all, and "a manager has to post something". Now a
  schedule whose only hard violations are open staffing gaps can be published
  with a recorded reason. The four gap rules are `min-staff`, `charge-nurse`,
  `level2-supervision` and `patient-ratio` (`GAP_RULE_IDS`). Every other hard
  rule still blocks, because it protects a person (rest, 60 hours, overlapping
  shifts, leave, competency, days in a row, per-diem availability, unit
  qualification, on-call limits) and can always be fixed by removing that
  assignment; a reason does not help. One pure function, `publishGate`
  (`src/lib/schedules/publish-gate.ts`), answers `clear`, `needs_reason` or
  `blocked`, and `summariseGaps` counts the gaps by rule. The server now
  enforces it (before, only the page did): on draft to published,
  `PUT /api/schedules/[id]` evaluates the schedule and answers 422 naming the
  broken rules when blocked, 400 when there are gaps and no reason, and
  otherwise publishes. The reason is in the audit trail: the `published` entry
  carries it as its justification, with `openGaps` (count per rule) and
  `openGapCount` in its new state. A schedule with no gaps publishes as before.
  The schedule page shows "Publish with N open gaps" and asks for the reason in
  the same dialog used for unpublishing (`ChangeReasonDialog`, new mode
  `publish_with_gaps`), listing the gaps by rule; the helper line reads "N open
  staffing gaps — fix them, or publish with a recorded reason" or, when a rule
  that protects a nurse is broken, "N issues must be fixed first" (blocking
  violations only). The success toast adds "N open gaps recorded with your
  reason." A schedule with no assignments yet no longer shouts "56 compliance
  issues — fix first": Publish stays disabled with "Nothing to publish yet —
  generate the schedule first", and the "Compliance Rules Broken" card shows
  a dash with "Generate the schedule to check the rules" and the red list is not
  shown. With gaps the card says "Fix, or publish with a recorded reason" and
  the red list says "(fix, or publish with a reason)". The wording lives in
  `src/lib/schedules/publish-wording.ts`. (`publish-gate.ts`,
  `publish-wording.ts`, `schedules/[id]/route.ts`, `schedule/[id]/page.tsx`,
  `change-reason-dialog.tsx`)

- **A nurse's own days-in-a-row limit gives way for a charge nurse or
  supervisor (founder, 2026-12-02).** The hospital's limit (5 days in a row) is
  the hard rule; a nurse's own, lower limit (3 in the sample) is her preference.
  The generator treated her own limit as absolute, so a short-staffed ICU could
  end with a shift that had no charge nurse and no supervisor (Christmas night
  in one run) while a charge nurse was free and inside every hospital limit.
  Now repair has a last resort, after everything else: such a shift may take a
  qualified nurse past her own limit, never past the hospital's (5 days, or the
  lower number stored on the Rules page), and only when nobody can take the
  place within every limit (an agency charge nurse comes first). The nurse
  whose run of days would be shortest is taken. If the shift already had
  everyone it needs she takes the place of one of them: an RN leaves when an RN
  joins, so the mix of roles stays (then an agency nurse first, one on
  overtime, per-diem, floated, the most hours), and no shift gains an extra
  person. Ordinary RN, LVN and CNA places never use it. Each day past her limit
  shows on the schedule as a Staff Preference Match flag, for example "Samuel
  Okafor works 4 days in a row (2027-01-20 to 2027-01-23); own limit is 3"; it
  is never a compliance issue. Measured on short-staffed rosters with long
  leave and no agency charge nurse (12 weeks, two runs each): ICU shifts
  without a charge nurse or supervisor 1 or 2 per schedule before, 0 after, one
  nurse flagged for a run of 4 or 5 days, no hard rule broken. With the
  sample's agency charge nurses the exception is not needed. The lists of who
  can take a shift by hand are unchanged. An independent review of this change
  found three defects before it was committed, each fixed and tested: the last
  resort could pass over a nurse it had itself just freed and who was within
  every limit; it ignored a hospital limit set below 5; and it could take the
  CNA off a shift so that an RN held her place. (`scheduler/repair.ts`,
  `scheduler/eligibility.ts`, `scheduler/state.ts`, `scheduler/types.ts`,
  `scheduler/index.ts`, `rule-engine.ts`, `rules/types.ts`,
  `rules/preference-match.ts`, `rules/consecutive-runs.ts` (new),
  `rules/max-consecutive.ts`)
- **Fairness flags are about regular staff (founder, 2026-12-06).** Weekend
  Shifts Required, Consecutive Weekends Penalty and Holiday Fairness (Annual)
  flagged every active person, per-diem and agency nurses included. A per-diem
  nurse who offered every weekend was shown as "scheduled for 5 consecutive
  weekends, exceeding max of 2" and "already has 3 required weekend shifts —
  this is extra weekend shift 5 of 5", though she chose those days. Now the
  first two flags are raised for regular staff only (full-time, part-time,
  float: the one `isRegularStaff` the weekend share already uses). Holiday
  Fairness flags only a regular nurse who has at least one assignment in the
  schedule being checked (on the ICU schedule it used to list six Med-Surg
  nurses, shown on the page as a raw staff ID), and its yearly average is taken
  over active regular staff: per-diem and agency nurses are neither flagged nor
  counted, so they no longer pull the average down and make a regular nurse
  look above it. Weekend-exempt staff, the annual tracking and the thresholds
  are unchanged. The unregistered Weekend Fairness rule is left as it is (it is
  not run). The generator's own scoring is unchanged: it still applies its
  weekend terms to per-diem and agency nurses (`docs/KNOWN-TRAPS.md`).
  (`rules/weekend-holiday-fairness.ts`, `RULES_SPECIFICATION.md` 1.17.6,
  `docs/05-scheduling-rules.md`)

- **The variant cards list their changes (founder, 2026-12-06).** A card said
  "Changes 6 of 378 assignments compared with Balanced" and the founder asked
  where the 6 were. Under that line an offered Fairness or Cost card now has a
  folded "See the 6 changes" (singular "See the 1 change"): one row per changed
  shift, with the date and shift ("Mon, Feb 8 · Night") and who works it
  instead of whom ("Carol Ramirez instead of Angela Torres"; "added" or "taken
  off" when only one side changes). It lists the first 40 shifts and then says
  "and K more shifts". The list is `variantChanges` over the stored snapshots;
  the number of people who join adds up to the number the card prints
  (`comparePairs`), and a shift that no longer exists is left out. The scenarios
  route sends `changes` on each row (null for Balanced and a variant that is not
  offered). (`lib/scenarios/variant-changes.ts`, `api/scenarios/route.ts`,
  `scenarios/page.tsx`)
- **The shift card names roles and the charge nurse (founder, 2026-12-06).** On
  the schedule grid each name now has a small role tag (RN, LVN, CNA); the
  shield beside a name says "Charge nurse" on hover and to a screen reader; and
  the line "1 place covered by a higher license" now names the places and who
  fills them: "1 CNA place filled by an LVN", "2 LVN places filled by RNs",
  several kinds joined with "; ". `computeCoverage` gains `overQualifiedBy`
  (which place, which license, how many; the counts add up to `overQualified`,
  which is unchanged); `overQualifiedLine` writes the sentence and falls back to
  the old one when a payload has no detail. The assignment dialog says the same.
  (`lib/staffing/coverage.ts`, `schedule-grid.tsx`, `assignment-dialog.tsx`)

### Sample hospital

- **Agency charge nurses (founder, 2026-12-02).** The sample workbook gains
  three agency RNs at Level 4 who are charge-qualified: Yvonne Marsh and Zachary
  Nolan (Med-Surg) and Abigail Owens (ICU). Why: with four of the six Med-Surg
  charge nurses on approved leave in the same weeks, the two who remain can hold
  at most ten of a week's fourteen charge places (60 hours in 7 days), so the
  generator had to leave shifts without a charge nurse, and such a schedule
  cannot be published. No rule changed: an agency nurse marked charge-qualified
  could always hold the charge place, last in the order of choice; the sample
  simply had none. Measured on that case (default sample, 12 weeks, the four on
  leave for two of them, seed 1): 9 shifts without a charge nurse before, 0
  after, with 12 agency shifts in Balanced; on three short-staffed rosters
  with long leave (8 vacancies, 12 weeks, two runs each) the ICU had 1 or 2
  shifts without a charge nurse or supervisor before, 0 after. A fully staffed
  period is unchanged (no agency shift in the 12-week control run of either
  unit). The sample now has 46 staff (Med-Surg 33, ICU 13); they are last on
  each unit's rows, so nobody else's row moved. The two committed snapshot
  workbooks in `public/` are rebuilt. (`demo/sample-hospital.ts`,
  `docs/DEMO-SETUP.md`, `docs/05-scheduling-rules.md`, `docs/09-using-the-app.md`)

### Fixed

- **A nurse already working that day no longer takes a place on the callout
  list (founder, 2026-12-12).** A nurse with a shift on the callout's date is
  shown as "Busy" with Assign switched off, and she counts as eligible. She was
  sorted with everybody else, so she could sit above a nurse the manager can
  assign and push her off the list of three. On a copy of the stress roster,
  169 of 456 callout lists showed a Busy nurse, and in 70 of them an agency
  nurse who could be assigned was left off because of it. Now everybody who
  can be assigned is listed first, in cost order, and a Busy nurse is listed
  only when fewer than three can be assigned. After the change no list in that
  measurement shows a Busy nurse, and 133 lists include an agency nurse (63
  before). The not-eligible group and the open-shift list are unchanged.
  (`callout/escalation.ts`, `__tests__/callouts/escalation-candidates.test.ts`,
  `RULES_SPECIFICATION.md`, `docs/07-handling-callouts.md`, `docs/DECISIONS.md`)
- **The callout list puts agency last, as the open-shift list does (founder,
  2026-12-12).** The product video says "Nurses without overtime first, agency
  last". The callout list did the first half only: it sorted on "would this be
  overtime", then on score, with its own comparator. An agency nurse with no
  hours this week was therefore listed above every staff nurse who would go
  into overtime, and a Level 5 agency nurse could be listed above a Level 3
  staff nurse with no overtime, while her own card said "Agency — last resort".
  The decision log has said "agency ranked last, always" since June 2026, and
  the open-shift list has followed it since then. Both lists now sort with one
  function, `byCostOrder`: agency last, then no overtime before overtime, then
  the score. Agency costs two to three times base pay and overtime 1.5 times,
  so a manager calls her own staff first. The callout list shows three eligible
  candidates, so an agency nurse appears only when fewer than three staff
  nurses can cover. Scores, reasons, cautions and who is eligible are
  unchanged. (`coverage/scoring.ts`, `callout/escalation.ts`,
  `coverage/find-candidates.ts`, `__tests__/coverage/scoring.test.ts`,
  `__tests__/callouts/escalation-candidates.test.ts`, `RULES_SPECIFICATION.md`,
  `docs/07-handling-callouts.md`, `docs/DECISIONS.md`, `docs/KNOWN-TRAPS.md`)
- **The changes list uses the card's own number.** Its summary reads "See the
  6 changes" for a card that says "Changes 6 of 378 assignments", and "See the 6
  changes, on 5 shifts" when two people change on one shift, so the two lines
  never disagree. On a phone the schedule picker and the Generate buttons of
  the Schedule Variants page now wrap onto a second line instead of running off
  the screen. (`scenarios/variant-changes.ts`, `scenarios/page.tsx`)
- **A schedule period must end after it starts.** In "New Schedule Period" the
  End Date calendar now greys out every day up to and including the start date,
  changing the start date to a day on or after the chosen end date clears the
  end date, and Create Schedule stays off (with a plain message) while the end
  is not after the start. The server refuses the same dates with "The end date
  must be after the start date." The same lock is on the leave forms (end on or
  after start, since a leave can be one day) and the Audit Trail date filter.
  (`schedule/page.tsx`, `leave/page.tsx`, `my/leave/page.tsx`, `audit/page.tsx`,
  `api/schedules/route.ts`, `date/period.ts`)
- **Guidance pointed to the wrong place.** The yellow "Next step" banners said
  Generate Schedule and Publish are at the top right; both buttons are at the
  top of the schedule page, under the schedule name. They now say "at the top of
  this page", and `docs/11-generating-schedules.md` matches.
- **Weekdays and dates no longer depend on the time zone.** A date is stored as
  `YYYY-MM-DD`; reading it through `new Date("2027-01-02")` and then asking for
  the weekday or the day to print gives the evening before in Texas: Saturday
  2 January 2027 read as Friday 1 January. Everything that reads a weekday of a
  stored date now goes through `date/week.ts` (UTC), and every date-only string
  shown on a page goes through `date/display.ts`, so a Saturday is a Saturday on
  a Texas server and in a Texas browser. Fixed: the Weekend Shifts Required and
  Consecutive Weekends rules (a Saturday was not a weekend, a weekend's id was
  off), the overtime week (`overtime-cost`, not registered), the unregistered
  Weekend Fairness rule, the rest-between-shifts rule's next-day date, the
  generator's on-call weekend limit and the order of weekend ICU/ER charge
  shifts, the weekend shading of a shift on the schedule page, the Analytics
  weekly fill-rate and callout trend (week starts and labels), the Callouts page
  shift date, the PRN Availability page (weekend badges and day names), and the
  day-by-day staff schedule (a day skipped and another repeated across a clock
  change). The Excel import expanded each per-diem nurse's available days with a
  local weekday test and a UTC date, so an import run in the evening in Texas
  stored every day one day late (a nurse who offered Mondays got Tuesdays); it
  now walks the days in UTC from the manager's own date. (`rules/weekend-holiday-fairness.ts`,
  `rules/overtime-cost.ts`, `rules/weekend-fairness.ts`, `rules/rest-hours.ts`,
  `scheduler/eligibility.ts`, `scheduler/greedy.ts` (two lines), `prn-availability.ts`,
  `api/import/route.ts`, `api/analytics/route.ts`, `api/staff/[id]/schedule/route.ts`,
  `schedule/[id]/page.tsx`, `availability/page.tsx`, `callouts/page.tsx`,
  `date/display.ts`)

- **A raw staff id is never shown (founder, 2026-12-06).** The "Affected staff"
  list on the schedule page printed a nurse's id when the flag named someone
  with no assignment on that schedule. It now says "A nurse not on this
  schedule". (`lib/schedules/staff-names.ts`, `schedule/[id]/page.tsx`)
- **The demo banner on a phone.** On a narrow screen the round menu button sat
  over the first words of the yellow demo banner. The banner now leaves room for
  it below the `md` width; desktop is unchanged. (`demo-banner.tsx`)
- **The first-schedule pop-up on the nurse login.** "Your first schedule is
  live." appeared on `/login` and covered the Log in button when a schedule had
  just been published in the same browser. It no longer shows on `/login` or
  under `/my`; it waits for a manager page. The one rule for which routes get
  the manager chrome is now `hasManagerChrome`, used by the app shell, the
  pop-up and the banner. (`lib/layout/chrome.ts`, `app-shell.tsx`,
  `celebration-modal.tsx`)

### Not changed

- The preference guard touches only the sweep of the Fairness candidate built
  from Balanced: no weight, no profile, not the Fairness own run, Balanced,
  Cost, the overtime sweep, relief, levelling or the agency pass.
- Balanced's own order (one extra shift before agency), every weight value,
  fair hours, levelling's rules and the weekend-share measure.
- Cost never takes a nurse's contract hours. On a fully staffed roster every
  hour is a contract hour and only overtime and agency premiums, and who works
  the few extra shifts, can move, so Cost usually has nothing cheaper to offer
  and shows as its check line.
- Scores and verdicts stored with a variant keep the rules they were stored
  under until the schedule is generated again.

### Known limits

- The guard compares the two nurses of an exchange together, so one nurse can
  lose a preference while another gains one; and on a fully staffed roster the
  gain it leaves is small (about one point).

### Upgrading

- An existing database needs `npm run db:push` before the two new `scenario`
  columns exist; the Schedule Variants page fails until then. Production runs
  it at `prestart`. There is no migration file: `drizzle/` is stale since v1.7
  and nothing runs it (see `docs/KNOWN-TRAPS.md`).

### Measured

Default sample, Med-Surg, 6 weeks, seed 1 (integration test): Balanced
$137,226, 0 overtime, 0 agency. Fairness offered at the same cost, weekend-share
score 0.17 to 0.14 (lower is fairer; 0.11 before the preference guard below). Cost not offered: "No overtime or agency to
remove, and no schedule at least $50 cheaper was found." In the app (the
worktree's test database, a different date range): Balanced $137,142, weekend
fairness 82%, preferences met 97%; Fairness 86%, "same cost; weekend spread 3–6
instead of 2–6; 1 fewer preference met."

Short-staffed sample, seed 1 (integration test), after the final review
fixes. No overtime and no agency in any of the three. There is no "before":
the sample is new. Cost moved with the first two review fixes (the Cost order
and the spread order): before them it was $138,435 ($159 less), 44
preferences not met. The default sample's numbers did not move.

| Variant  | Offered     | Cost                 | Per-diem shifts | Weekend-share score | Preferences not met      |
| -------- | ----------- | -------------------- | --------------- | ------------------- | ------------------------ |
| Balanced | (reference) | $138,594             | 11              | 0.24                | 31                       |
| Fairness | yes         | $138,594 (same)      | not recorded    | 0.19                | 28 (29 before the guard) |
| Cost     | yes         | $138,312 ($282 less) | 6               | 0.21                | 45                       |

12-week Med-Surg leave test (four of six charge-qualified RNs on leave 8–21
March 2027), in the app, one generation each. Percentages are the "Weekend
fairness" bar.

| Variant  | 1.21.0                               | 1.22.0                                                                |
| -------- | ------------------------------------ | --------------------------------------------------------------------- |
| Balanced | $275,156, 7 overtime, 0 agency, 86%  | $274,949, 6 overtime, 0 agency, 87%, 70 preferences not met           |
| Fairness | same cost, 92%                       | offered, same cost, 6 overtime, 91%, 70 preferences not met           |
| Cost     | a copy of Balanced (nothing offered) | offered, $66 less ($274,883), 6 overtime, 79 preferences not met, 89% |

The six overtime shifts that remain are charge places only two RNs could fill
in the leave weeks; no move relieves them and agency cannot be charge.
12-week ICU, same dates, 1.22.0: Balanced $170,910, 0 overtime, 0 agency, 86%,
42 preferences not met; Fairness offered at the same cost, 94%, 39 preferences
not met; Cost not offered (no premium to remove).

12-week Med-Surg leave test, each variant generated in full under its own
weights (not the candidate derived from Balanced), 8 seeds each, on a scratch
copy of the same database (1.22.0):

| Variant  | Overtime shifts | Agency shifts | Per-diem shifts | Estimated cost                                   | Weekend fairness |
| -------- | --------------- | ------------- | --------------- | ------------------------------------------------ | ---------------- |
| Balanced | 6 on every run  | 0             | 8               | $274,949 on seven runs, $274,955 on one          | 87–91%           |
| Fairness | 6 on every run  | 0             | 8–10            | $274,880 to $274,964 (from $69 less to $15 more) | 90–92%           |
| Cost     | 6 on every run  | 0             | 8               | $274,883 on every run ($66 less than Balanced)   | 88–90%           |

Before (1.20.0, 8 seeds, Balanced and Cost): 8 overtime shifts (7 on one run),
0 agency, $275,171. Ten day shifts between 8 and 21 March have no charge nurse
in every variant on every run (two charge-qualified RNs cannot cover 28 charge
places in two weeks). What this shows: on this roster the whole difference
between the three variants is under $100 in about $275,000.

Measured before the review fixes; re-measured numbers follow.

After the review fixes, 12-week Med-Surg leave test, 8 seeds, each variant's
own full run, on the same scratch copy: Balanced $274,949 on seven runs and
$274,955 on one, 6 overtime shifts, 0 agency; Fairness $274,880 to $274,964, 6
overtime, 0 agency; Cost $274,883 on every run, 6 overtime, 0 agency.
Unchanged by the fixes. On the older scratch copy of the same schedule, where
Fairness's own run had booked one agency shift on every seed ($275,399 to
$275,483): 0 agency shifts on 3 seeds after the fix, $274,889 to $274,973.

In the app, the same schedule generated once after the fixes: Balanced
$274,949, 6 overtime, 0 agency, 75 preferences not met, and its description
now ends "10 shift(s) without a charge nurse."; Fairness offered, $15 more
($274,964), weekend fairness 90% against 86%, 82 preferences not met; Cost
offered, $66 less ($274,883), 78 preferences not met. ICU, same dates:
Balanced $170,910; Fairness offered at the same cost, weekend fairness 96%
against 86%, 40 preferences not met against 39; Cost not offered ("No overtime
or agency to remove, and no schedule at least $50 cheaper was found.").
That Fairness card (82 preferences not met against Balanced's 75) was the case
that led to the offer rule above: it is no longer offered on those numbers. The
leave test was generated again after that rule (below).

In the app after this change (the 12-week leave test generated once more):
Med-Surg Balanced $274,949, 6 overtime, 0 agency, 74 preferences not met,
weekend fairness 89%; Fairness not offered ('No kinder schedule was found:
none had less staff overtime, more even weekends or more preferences met
without being worse on another.'): the candidate derived from Balanced had
weekend fairness 93% but 79 preferences not met, the own run 91% and 93; Cost
offered, $66 less, weekend fairness 90%, 76 preferences not met. ICU: Balanced
$170,910, 29 preferences not met, weekend fairness 89%; Fairness offered at the
same cost, 96%, 29 preferences not met ('Compared with Balanced: weekend
fairness 96% instead of 89%; same cost.'); Cost not offered.

After the preference guard (integration tests, seed 1, Med-Surg; the candidate
derived from Balanced is the one stored, before and after). Default sample:
Balanced weekend fairness 83%, 23 preferences not met; Fairness offered, 86% and
20 not met (before the guard: 89% and 22). Short-staffed sample: Balanced 76%
and 31 not met; Fairness offered, 81% and 28 not met (before: 81% and 29). The
Fairness own run is unchanged: weekend score 0.15 and 33 not met on the default
sample, 0.27 and 41 on the short-staffed one. The guard buys 1 to 2 more
preferences met against 3 points of weekend fairness on the default sample.
Measured again with the guard in place, on the same five schedules, five runs
each (the candidate derived from Balanced): it passes the offer rule in 25 of
25 runs (before: Med-Surg 2 of 15, ICU 10 of 10). It never misses more
preferences than Balanced (0 to 4 fewer). Weekend fairness gain over Balanced
on Med-Surg: fully staffed 6-week sample +0.7 to +2.0 points (average +1.2);
12-week leave test +0.6 to +3.4 (average +1.9); short-staffed sample +3.4 to
+7.9 (average +5.7). ICU is unchanged (+4 to +13 points). Without the guard the
gains were larger (averages +3.2, +2.8 and +10.0 on the same three) but the
schedule was withheld for its missed preferences.

In the app (the 12-week leave test generated once more): Med-Surg Balanced
$274,877, 6 overtime, 0 agency, 71 preferences not met, weekend fairness 87%;
Fairness offered: 'Compared with Balanced: weekend fairness 90% instead of 87%;
2 more preferences met; same cost.'; Cost not offered ('The only overtime left
is on charge shifts, and no schedule at least $50 cheaper was found.').

### Tests

- `scenarios/variant-wording.test.ts` (+2): a Fairness variant not offered is
  a check line and gets no card; `checkLine` for both variants.
- `scheduler/free-exchanges.test.ts` (new, 13): an exchange that evens
  weekends and costs nothing is taken; nothing found, a lost preference,
  changed hours, more overtime premium, a lost charge nurse, overtime pay moved
  from another unit's hours, relievable overtime brought back, and a Level 1
  without her Level 5 are each refused with their reason; shifts of different
  lengths and on-call for paid are never exchanged, and do not cost Balanced
  the free ones; the real sweep shares a nurse's Saturdays.
  `integration/short-staffed-sample.test.ts`: Balanced holds every free
  exchange (the sweep finds nothing more); a Fairness card, if offered, changes
  somebody's hours; the offered Cost variant is applied through the route and
  breaks no hard rule. `integration/fair-hours.test.ts`: bound 9, on every
  sample run the free sweep finds nothing more in Balanced and Balanced has no
  relievable overtime. `integration/agency-pass.test.ts`: the preference guard
  is on two sweeps, and one relief check follows Balanced's path.
- `scheduler/cost-policy.test.ts` (new, 20): within contract first whatever
  the rate; beyond contract the cheapest shift (straight time, per-diem,
  overtime, agency); among nurses with no overtime the exact role first (a CNA
  place goes to a CNA, not to an RN within contract); an unrated candidate
  makes the choice Balanced's; weekend-exempt last; the cross-role exception
  only under Balanced; the overtime sweep under dollars; construction gets the
  run's policy and rates.
- `scheduler/overtime-relief.test.ts` (new, 21): the January two-step case
  (a per-diem nurse takes Denise's Friday, so Denise leads Sunday instead of
  Carol's fourth shift); one step; who is never a taker; other units' hours;
  8-hour shifts; coverage and charge kept; termination; ICU supervision;
  `levelAndRelieve` levels again after relief and ends with nothing to
  relieve; the pipeline order in `generateSchedule`; an agency booking removed
  by a two-step move under each policy, left alone when no move exists or when
  the move would break supervision or a hard rule, and each agency move
  removing one row.
- `scheduler/choice.test.ts` (+13): the Fairness order, `spreadExtraShifts`,
  the charge place not spread, the spread after the weekend-exempt step.
  `scheduler/agency.test.ts` (+14): the agency pass under each policy and
  under dollars; `replaceStaffOvertimeWithAgency`, including its supervision
  guard.
  `greedy.test.ts`, `repair.test.ts`: the policy reaches construction and repair.
- `scenarios/variants.test.ts` (+23): `coversAsWellAs`, `isCheaper`, `isKinder`,
  `chooseCandidate` per goal, the reasons, rows with and without a verdict, an
  unknown reason, the coverage sentence and its matcher (round trip), a
  description stored without a lead.
  `scenarios/variant-wording.test.ts` (+26) and `variant-facts.test.ts` (+16):
  the Cost check line, the nothing-to-choose line, the reason sentences,
  preferences not met, the date's own weekday, the weekend fairness percentage
  and the order of the sentence per goal, the offer rule by preference count.
  `scheduler/score-preference.test.ts` (new, 5): the preference score is
  unchanged. `scheduler/runner-measure.test.ts` (new, 1): the verdict compares
  unrounded scores. `scheduler/weekday-utc.test.ts` (new, 5): under
  `TZ=America/Chicago` a Saturday is a Saturday for the preference count, the
  soft penalty and the preference-match rule. `scheduler/understaffed.test.ts`
  (+1): `countCoverFlags` counts the missing charge nurses and supervisors.
  Counts are tests as the test runner reports them (an `it.each` case counts
  once per case).
- `scheduler/weekend-sweep-share.test.ts` (+7, to 10): `wouldAddPreferenceMiss`
  (a preferred day off, an exchange that removes as many misses as it adds, no
  preferences, the shift type); the sweep with the guard takes no exchange that
  puts a nurse on a preferred day off in Phase 1 and none in Phase 2 (streak
  repair), and takes it under plain `FAIR`; with two partners it takes the one
  whose exchange adds no miss and ends with no more misses than it began with.
- `integration/variants.test.ts` (+1, to 2): on the default sample at seed 1,
  the Fairness candidate derived from Balanced misses no more preferences than
  Balanced (a check on that sample, not a guarantee).
- `integration/variants.test.ts`: on the default sample each variant carries its
  verdict; an offered one covers as well as Balanced (places, charge, supervisor)
  and passes its own goal's test (a Fairness card never says "N fewer
  preferences met"); one not offered has a known reason and
  Balanced's schedule and scores, and a Fairness or Cost row stores no lead
  sentence. `integration/mixed-roster-generation.test.ts`: "Full coverage
  achieved." only with no short role place, no missing charge nurse and no
  missing supervisor, and each count printed as the checker finds it.
  `integration/agency-pass.test.ts`: the agency
  pass runs once per path, after a relief pass and before levelling and relief
  in turn, and the final schedule has no relievable overtime. `integration/short-staffed-sample.test.ts` (new, 2): the
  vacancies; Balanced has no relievable overtime, no short shift and no hard
  violation; Fairness offered, different, kinder, misses no more preferences and no cheaper; Cost offered
  and at least $50 cheaper; the three schedules differ pairwise.
  `import/sample-links.test.ts` (new, 4), `integration/sample-workbook.test.ts`
  (the sample's size and make-up, now with the three agency charge RNs).
- `scheduler/personal-consecutive.test.ts` (new, 18): the option on
  `passesHardRules` (kept by default; a fourth and fifth day pass when asked; a
  sixth never; rest still refuses); `consecutiveRunWith`; repair's last resort
  (the only charge nurse works a fourth day and replaces the nurse on a full
  shift; fills an open place without taking anyone off; an agency charge nurse
  comes first; never past 5 days; not for an ordinary place; the shorter run
  wins over the usual pick; the ICU supervisor case; a nurse within every limit
  before one past hers; the stored hospital limit as the ceiling; an RN leaves,
  not the CNA; a supervisor alone when no charge nurse can come; a Level 1 with
  no Level 5 already there does not stop someone leaving).
- `rules/personal-consecutive-flag.test.ts` (new, 8): no flag at her limit;
  the fourth day flagged on its shift; the fourth and fifth both; a day off
  resets; no preferences or a limit of 5, no flag; days in another schedule
  extend the run; never a compliance issue; the hard rule never flags the first
  day of a run whatever limit is stored.
- `integration/agency-charge.test.ts` (new, 2): four Med-Surg charge nurses on
  leave for the same two weeks; without the agency charge nurses at least 8
  shifts have no charge nurse; with them every shift has one, the agency charge
  nurses hold charge places only in those two weeks, and no hard rule is
  broken.
- `schedules/publish-gate.test.ts` (new, 9): the four gap rules, each mode,
  gaps and blocking violations mixed (blocked, both lists filled), an unknown
  rule id is blocking, `summariseGaps` counts and order.
  `schedules/publish-wording.test.ts` (new, 9): the button, helper line and card
  wording for no assignments, clear, not yet evaluated, one and four gaps, two
  blocking with three gaps, one blocking, a published schedule, and the toast
  sentence. `schedules/publish-gate-route.test.ts` (new, 8, scratch database):
  only gaps without a reason is 400 and stays a draft (also a blank reason);
  with a reason it publishes and the audit row holds the reason and the gap
  summary; a nurse on approved leave and two overlapping shifts are 422 even
  with a reason; several blocking violations are counted and each rule named
  once; no violation publishes without a reason and ignores one; unpublish and
  rename skip the gate. `schedules/publish-empty-guard.test.ts`: mocks the rule
  engine (that file runs on a mocked database); no test changed otherwise.
- `date/texas-time.test.ts` (new, 16; runs under `America/Chicago`): Saturday
  2027-01-02 is a weekend and Monday 2027-01-04 is not, in Weekend Shifts
  Required, Consecutive Weekends (also Saturday with its Sunday as one weekend,
  and two Saturdays across New Year as two in a row), the unregistered Weekend
  Fairness rule, the overtime week key (Saturday and Sunday belong to the Monday
  before), the on-call weekend limit in `passesHardRules`, and the weekend ICU
  charge order; a per-diem "Monday" gives only Mondays when it is 8 pm on a
  Monday in Texas; `formatDateAs` shows a date-only string as the day it holds.
  Before the fix `TZ=America/Chicago npx vitest run src/__tests__/rules` failed 7
  tests (two files); after it, all 181 pass.
- `rules/fairness-regular-staff.test.ts` (new, 13; `@/db` mocked): Weekend
  Shifts Required (a full-time, part-time or float nurse with five weekend
  shifts is flagged twice; per-diem and agency not at all), Consecutive Weekends
  (five in a row flags a full-time nurse, not a per-diem or agency nurse),
  Holiday Fairness (a full-time nurse above the average is still flagged, with
  "above average of 1.0"; per-diem and agency who worked every holiday are not;
  two regular nurses with three holidays and two per-diem nurses with none are
  no longer flagged, the average being 3.0 over regular staff and not 1.5 over
  everybody; yearly history counts for regular staff only; a regular nurse with
  no assignment in the schedule is not flagged and one with an assignment still
  is; a weekend-exempt nurse is still skipped). No existing test changed.
- `scenarios/variant-changes.test.ts` (new, 15): one entry per differing shift,
  names sorted, order by date and shift type, a shift missing from the shift
  info left out, joins only, the joins total equal to `comparePairs(...).changed`,
  the sentences (one for one, two for two, three names, added, taken off), the
  row label, the summary's singular and plural, and the cut at 40.
  `scenarios/variant-facts.test.ts` (+1, to 35): the route carries `changes` on
  an offered variant (joins add up to `changedAssignments`) and null on Balanced
  and on a variant that is not offered.
- `staffing/coverage.test.ts` (+12, to 27): `overQualifiedBy` (none, an RN on an
  LVN place, an LVN on a CNA place, two kinds, several places; the counts add up
  to `overQualified`) and `overQualifiedLine` (singular and plural, "an LVN" and
  "an RN", several kinds, an any-role place, the fallback to the old sentence
  for a payload without the detail, nothing when none).
- `schedules/staff-names.test.ts` (new, 3): a person on the schedule gets her
  name, anyone else gets "A nurse not on this schedule", never the id.
  `lib/chrome.test.ts` (new, 5): `hasManagerChrome` is false on `/login` and
  `/my` and below them, true elsewhere, and does not take `/myth` for `/my`.

## [1.21.0] - 2026-11-29

A fairness score that means something, and a weekend step that chases it. The
old score was the spread of raw weekend shifts across everyone on the schedule,
per-diem and agency nurses included, divided by 3. A 12-week Med-Surg schedule
whose regular nurses worked 7 to 11 weekend shifts each read as 15% fair, and
"Fairness Optimized" could come out less fair than Balanced. It also could not
see that 0.6 FTE part-timers worked as many weekends as full-timers.

### Changed

- **The fairness score is weekend share.** Each regular nurse's share of her
  own shifts that fall on a weekend (full-time, part-time and float; per-diem,
  agency and weekend-exempt staff left out; her shifts in other units inside the
  period counted), and how evenly that share is spread: the coefficient of
  variation (standard deviation over the mean), capped at 1. The bar shows 1
  minus it. Being a share, it does not depend on FTE, leave or the length of the
  schedule. One function (`weekendTallies`, `weekendShareFairness` in
  `src/lib/engine/scheduler/weekend-share.ts`) serves the variant score
  (`runner.ts`) and the older scorer (`src/lib/scoring/scorer.ts`). The
  Fairness variant is offered when it beats Balanced on this score.
- **The weekend step evens out weekend share among regular staff.** Per-diem
  and agency nurses are neither givers nor takers. A nurse above the average
  share gives a weekend shift to one below it, for one of her weekday shifts,
  only when the fairness score itself falls (`shareSpread`, the same measure
  uncapped). So a part-timer's weekend can go to a full-timer with as many
  weekend shifts, which the old "at least two fewer" rule never allowed. Streak
  repair (no more than two weekends in a row) now looks at every nurse who
  counts, may pair her with any other nurse who counts, and never raises the
  score. It runs in Balanced too, so Balanced schedules change.
  (`local-search.ts`, `weekend-share.ts`)

### Not changed

- The weekend quota rule ("Weekend Shifts Required", one number per unit, the
  same for every FTE) and its compliance flag. With the step above, part-timers'
  weekend share fell close to full-timers' without changing it (see Measured).
- The variant card's "Weekend shifts per regular staff member" line still
  counts shifts.
- A swap must still lower the variant's weighted penalty, whose weekend term
  counts weekends against the unit's quota, the same for every FTE. A swap that
  evens shares but is neutral to that penalty is not taken; on the sample other
  terms usually tip it (part-timers' share still fell from about 40% to 31%).
- Per-diem and agency nurses are no longer partners for streak repair, so a
  regular nurse's streak that only they could take over is not repaired by
  the sweep. Scores already stored with a variant keep the old formula until
  the schedule is generated again.

### Measured (same seed, weekend share before and after; Med-Surg)

| Schedule | Variant  | Before                                  | After           |
| -------- | -------- | --------------------------------------- | --------------- |
| 6-week   | Balanced | 79%, part-timers 40% vs full-timers 28% | 85%, 32% vs 30% |
| 6-week   | Fairness | 77% (less fair than Balanced)           | 87%, 30% vs 30% |
| 12-week  | Balanced | 79%, part-timers 39% vs 28%             | 90%, 31% vs 30% |
| 12-week  | Fairness | 86%                                     | 91%             |

Overtime unchanged (0 on the 6-week sample; 8 and 7 on the 12-week leave test).

### Tests

- `weekend-share.test.ts` (6): who counts; perfect when shares are equal
  whatever the FTE; a part-timer with a full-timer's weekends reads as unfair;
  the same for 6 and 12 weeks; capped and zero cases.
- `score-fairness.test.ts`: per-diem and agency left out; unknown staff now
  left out (was counted); the part-timer case.
- `local-search.test.ts`: the sweep never raises the fairness score (was: raw
  squared counts); the five-weekend streak is still repaired.
- `weekend-sweep-share.test.ts`: the review's case (a nurse with two shifts;
  a stand-in formula took the score from 0.43 to 1.0) never gets worse under
  any weights or quota; a part-timer's middle Saturday goes to a full-timer
  with as many weekend shifts; with two regular nurses in play, agency and
  per-diem nurses never get a weekend. `weekend-share.test.ts`: `shareSpread`
  matches the score before and after a move.
- Reviewed independently before commit: the review found the stand-in formula
  bug above, stale user-guide text and weak tests; all fixed.
- `agency.test.ts`: weekend balancing never hands a weekend to an agency or
  per-diem nurse.

## [1.20.0] - 2026-11-29

Overtime before agency, up to one extra shift. When a shift is short, a staff
nurse working one extra 12-hour shift (her week up to 48 hours) now comes
before an agency nurse; past 48 hours, agency comes first. Founder's call
(2026-11-29): an extra shift costs about $600 at the sample rates, an agency RN
about $1,020, and one extra shift a week limits fatigue and how often the same
nurse is asked. Texas generally bars hospitals from requiring nurses to work
overtime outside emergencies, so overtime the schedule proposes still has to be
agreed with the nurse.

### Changed

- **One cost order, used everywhere the generator picks someone.**
  `preferByCost` and `costTier` (`src/lib/engine/scheduler/choice.ts`) replace
  `preferNoOvertime`: (0) staff with no overtime; (1) staff whose week stays at
  `OVERTIME_BEFORE_AGENCY_MAX_HOURS` (48) or under; (2) an agency nurse with no
  overtime; (3) a weekend-exempt nurse on a weekend shift with no overtime;
  (4) everyone else (staff past 48 hours, agency in overtime). "Staff" is
  anyone who is not agency, per-diem included. Before, agency with no overtime
  sat in the same group as staff with no overtime and came before any overtime.
- **Construction** (every place, the charge place and the ICU/ER supervisor)
  and **repair** (direct fill, release back-fill, the older swap's back-fill,
  charge and supervisor) use it. A role place uses `preferForPlace`: the cost
  group first, the exact role second, with one exception: a higher license
  working an extra shift comes after an exact-role agency nurse with no
  overtime (an RN on overtime in a CNA place costs more than an agency CNA and
  uses up RN hours). So a higher license with no overtime is still used before
  the exact role on overtime, and an RN staff nurse with no overtime now comes
  before an agency LVN or CNA. Repair's direct fill used to take the exact role
  first, then cost; it now matches construction. (`choice.ts`, `greedy.ts`,
  `repair.ts`)
- **The agency pass** offers an agency shift to staff up to 48 hours, cheapest
  group first. (`agency.ts`)
- **The overtime sweep's replacement pass** only replaces an overtime shift with
  someone earlier in the cost order, so a staff nurse's one extra shift is no
  longer handed to agency (it was, under the Cost weights) or to a
  weekend-exempt nurse on a weekend, and it tries the cheapest group first (a
  per-diem nurse before agency, whatever the staff-list order). A nurse past 48
  hours is still relieved only by someone who stays at 40 or under.
  (`local-search.ts`)
- **Variant acceptance.** A Fairness or Cost candidate may hold more overtime
  than Balanced when each extra overtime shift replaces an agency shift: it
  needs no more agency, and no more overtime and agency together. Before, it
  needed no more of each, so the trade the cost order makes was read as worse.
  (`src/lib/scenarios/variants.ts`)
- **Weekend-exempt nurses on weekends** now come after agency and after a staff
  nurse working one extra shift, as the weekend-exempt rule already said ("the
  last resort after any other nurse"); they still come before heavier overtime.
  This includes a weekend charge or supervisor place: a weekend-exempt charge
  nurse with no overtime now comes after a charge nurse working an extra shift
  and after charge-qualified agency.

### Not changed

- No weight, hard rule or score changed. The 60-hour limit still applies. On
  the demo sample, which needs no overtime or agency, schedules are unchanged.
- The callout and open-shift candidate lists still rank straight time, then
  overtime of any length, then agency.

### Known

- Inside the "one extra shift" group the generator does not yet prefer the nurse
  closest to her own contract or spread extra shifts across people. On the
  12-week leave test both extra shifts went to the same 0.6 FTE part-timer (36
  to 48 hours, two weeks running) while two 0.9 FTE nurses were also at 36.

### Measured

- 12-week Med-Surg leave test, Balanced and Cost, 8 seeds each: agency shifts 2
  before, 0 after on every run; overtime shifts 6 before, 8 after (7 on one
  run); estimated cost $275,993 before, $275,171 after (one run $275,069).
  Only the forced charge weeks pass 48 hours.

### Tests

- `choice.test.ts`: the five groups of `costTier`, and `preferByCost` keeping
  the lowest group present. `greedy.test.ts`: under each of the three weight
  profiles the staff nurse takes Thursday as one extra shift and agency takes
  Friday (60 hours). `agency.test.ts`: the agency pass hands a shift to a staff
  nurse at 36 hours, keeps agency when she is at 48, prefers no overtime to an
  extra shift; the overtime sweep does not hand an extra shift to agency and
  tries a per-diem nurse before agency under all three weights.
  `repair.test.ts`: a direct fill gives an RN place to a staff RN on an extra
  shift before agency, a CNA place to a staff RN with no overtime before an
  agency CNA, and to an agency CNA before a staff RN on an extra shift.
  `variants.test.ts`: one agency shift traded for one overtime shift is
  acceptable; two for one, or more agency, is not. Reviewed independently
  before commit; its findings are fixed above.

## [1.19.1] - 2026-11-29

Agency shifts are no longer left in place when a cheaper nurse is free. Found by
a leave test on a 12-week Med-Surg schedule (four RNs on leave for two weeks):
an agency nurse booked for the short leave week was moved by the weekend sweep
onto a normal Saturday where two per-diem RNs had offered to work, and no later
step looked at agency shifts again. Each such shift cost about $500 more than a
per-diem one ($1,020 against $504 to $546 at the sample rates).

### Fixed

- **A new agency pass before levelling.** `replaceAgencyShifts` looks at each
  agency shift again, in date order, and gives it to a free nurse when the
  generator's own order of choice prefers her to the agency nurse. Candidates:
  every active nurse of the same role who takes the shift with no overtime,
  passes every hard rule with the booking removed (leave, per-diem
  availability, rest, 60 hours, consecutive days), can be charge when the place
  is the charge place, and keeps ICU/ER supervision and a Level 1's preceptor
  (`keepsSupervision`, now exported from levelling). The agency nurse is a
  candidate too, unless the shift puts her own week over 40 hours. The charge
  place is narrowed with `narrowForCharge` (Level 5 before Level 4), any other
  with `narrowForPlace`; the variant's `softPenalty` picks. It runs in every
  path that builds a schedule: `generateSchedule` (after the weekend sweep,
  before levelling) and the Fairness and Cost candidates derived from Balanced
  in the runner. Before levelling, so a staff nurse under contract is offered
  the shift first. Coverage never changes.
  (`src/lib/engine/scheduler/agency.ts`, `index.ts`, `runner.ts`,
  `levelling.ts`)
- **Swaps may still move an agency booking.** A first version also refused
  every swap with an agency nurse. An independent review showed that this
  stopped the overtime sweep from moving a staff nurse's overtime shift into a
  week where she is under 40, and stopped the original case from resolving
  (the weekend sweep moves the booking to the normal Saturday, then the pass
  hands it over). On the 12-week leave test it changed nothing in 16 runs, so it
  was left out.

### Not changed

- Construction still prefers an agency nurse with no overtime to a staff nurse
  who would go into overtime. In the same test, the two agency shifts left could
  each have gone to a staff RN as overtime for about $600 instead of $1,020;
  whether overtime should come before agency is a question for the founder
  (the callout candidate list already ranks straight time, then overtime, then
  agency).
- No weight, rule or score changed. On the demo sample, which has no agency
  shifts, schedules are the same as before.

### Tests

- `src/__tests__/scheduler/agency.test.ts` (17): the weekend sweep moves an
  agency booking to a normal Saturday and the pass then hands it to a free
  staff nurse, or to the per-diem nurse who offered the day; the overtime sweep
  swaps a staff nurse's overtime shift with an agency shift in another week;
  the pass prefers a staff nurse under contract, then a per-diem nurse who
  offered the day; keeps the agency nurse when the only free nurse is on
  leave, has not offered the day, would go over 40 hours, is of another role,
  is weekend-exempt on a weekend, or cannot be charge on a charge place;
  replaces an agency nurse whose own week would pass 40 hours; gives a charge
  place to a Level 5 before a Level 4; counts one hand-over toward the next in
  the same week; keeps the only ICU supervisor; keeps coverage and its input;
  runs before levelling in the pipeline.
- `src/__tests__/integration/agency-pass.test.ts`: a real generation job calls
  the agency pass before each of its five levellings, under each variant's own
  weights. The demo sample has no agency shifts, so this proves the wiring, not
  the saving.

### Measured

- 12-week Med-Surg schedule, four of six charge-qualified RNs on leave for two
  weeks, Balanced and Cost, 8 seeds each: agency shifts 3 before, 2 after, on
  every run; overtime 6 throughout (all charge places only two RNs could fill);
  estimated cost $276,509 before, $275,993 after.

## [1.19.0] - 2026-11-23

Variant cards say what changes: each Schedule Variants card leads with plain
counts and, for an offered variant, what it changes compared with Balanced. The
score bars move into a collapsed "Score details". Nothing about generation,
variant choice or stored scores changed. (Version 1.18.1 is being prepared on
another branch and is not part of this entry.)

### Added

- **Counts on every card.** "Overtime shifts N · Agency shifts N", plus
  "· Float shifts N" only when the stored variant records float use (on this
  branch none do, so the part is left out rather than shown as 0), and "Weekend
  shifts per regular staff member: fewest–most" (full-time, part-time and float
  staff only; weekend-exempt staff left out; this schedule only).
  (`src/lib/scenarios/variant-facts.ts`, `src/lib/scenarios/variant-wording.ts`,
  `src/app/scenarios/page.tsx`)
- **"Compared with Balanced: ..." on an offered variant.** Parts in this order:
  dollars, agency shifts, overtime shifts, float shifts, weekend spread; parts that
  did not change are left out, and with nothing different it reads "Same overtime,
  agency and weekend shifts as Balanced." Dollars appear only under the existing
  conditions (offered, rates for everyone on both sides), and once on the card.
- **"Same schedule as Balanced." on a copy.** A variant that was not offered and
  holds Balanced's exact schedule (what the generator stores when no better
  schedule was found) shows that one line instead of counts, cost and Score
  details, which were Balanced's numbers again and read as a third option at the
  same price. A variant not offered whose stored schedule still differs (stored
  by an older generator) keeps its numbers. (`isCopyOfBalanced`,
  `COPY_OF_BALANCED_SENTENCE` in `src/lib/scenarios/variant-wording.ts`)
- **`facts` and `comparison` on each row of `GET /api/scenarios`**, worked out on
  every read from the stored snapshot (nothing new is stored). The route stays
  manager-only. (`src/app/api/scenarios/route.ts`)
- **Fix wave on the same version.** The weekend spread covers regular staff only
  (per-diem and agency staff left out, as fair hours does); when weekend shifts
  moved between people without changing the fewest or the most, the sentence says
  "weekend shifts change for N people (spread still a–b)"; dollars that round to
  $0 read "same cost" when something else differs; dollars round on the absolute
  value (a difference of -1.5 dollars reads "$2 less"); the dollar difference appears once on a card, in
  the sentence; the no-difference sentence is "Same overtime, agency and weekend
  shifts as Balanced." (`src/lib/scenarios/variant-facts.ts`,
  `src/lib/scenarios/variant-wording.ts`, `src/app/scenarios/page.tsx`)

### Changed

- **The five score bars and the Overall percentage are in a collapsed "Score
  details".** Their values are unchanged; Apply, Reject and "Active schedule" stay
  visible. Why: the Cost score divides overtime and agency by four times every
  assignment, so on a six-week Med-Surg schedule (378 assignments) one overtime
  shift moves it about 0.07 of a point and one agency shift about 0.26, and real
  savings vanished in rounding.

### Documentation

- `docs/11-generating-schedules.md`, `docs/09-using-the-app.md`,
  `RULES_SPECIFICATION.md` (version 1.14.0, §12.12), `docs/KNOWN-TRAPS.md` (the
  weekend spread counts this schedule only; the fairness score also counts other
  units), `docs/DECISIONS.md`.

---

## [1.18.1] - 2026-11-30

The Cost variant is offered whenever its schedule removes overtime, agency or float
use compared with Balanced, however small the saving.

### Fixed

- **A cheaper Cost schedule was generated and then hidden.** The cost score divides
  agency × 4 + overtime + float × 0.2 by four times the number of assignments and
  keeps 2 decimals. On a four-week, 31-person unit, one overtime shift moves it by
  about 0.001, under the 0.005 needed to count as better, so Cost candidates that
  saved 8 overtime hours ($180) and 12 overtime hours ($312) on the sample
  hospital were dropped and the card said "No better schedule was found for this
  goal." A Cost candidate is now also offered when it has fewer exact cost units
  than Balanced (`costUnits`: the same weights, not rounded and not divided). The
  acceptable conditions (every place filled, charge nurse and supervisor kept, no
  more overtime or agency, no dearer in dollars) are unchanged, and Fairness is
  unchanged. A candidate cheaper only by a different mix of pay rates is still not
  offered.
- **The "same as Balanced" label on a stored Cost card uses the same exact count.**
  The scenarios API re-checks each stored Cost variant against Balanced on every
  read, counting overtime and float from the stored schedules and agency from the
  current staff list, so cards stored before this change follow the same rule.

### Changed

- Variant snapshots store each assignment's float flag (`isFloat`, optional, so
  older snapshots still load).

Superseded by the two-card design in 1.23.0.

---

## [1.18.0] - 2026-11-16

Labor cost in dollars: an hourly rate per staff member, and an estimate of what a
schedule costs (base pay and overtime only), shown on the schedule page, the
Schedule Variants cards, the dashboard, analytics and beside each replacement
candidate. For managers only; the generator does not optimize dollars.

### Added

- **An hourly rate per staff member.** Each staff member has an optional hourly
  rate in dollars (0 to 500, kept to the cent); blank means unknown. The Add and
  Edit Staff form has "Hourly rate ($)" next to FTE, with the hint "For agency
  staff, the hourly rate the agency bills."; a rate that is text, negative or
  above 500 is refused with "Hourly rate must be a number between 0 and 500."
  (the staff API answers 400 with the same text). The staff detail shows the rate
  (or "Not set"), and the staff list shows a "No rate" badge beside the "No unit"
  badge for an active staff member without one. A staff update changes the rate
  only when the request sends it. The audit entry for a staff change records
  that the rate changed (`hourlyRateChanged`), never its value, because audit
  entries are shown on a page other roles may read. The rate is never returned by
  any route a signed-in nurse may call; a test walks each of them against a
  database with rates.
  (`src/db/schema.ts`, `src/lib/cost/rate.ts`, `src/lib/cost/format.ts`,
  `src/types/staff.ts`, `src/app/api/staff/route.ts`,
  `src/app/api/staff/[id]/route.ts`, `src/components/staff/staff-form.tsx`,
  `src/components/staff/staff-detail-dialog.tsx`,
  `src/components/staff/staff-table.tsx`, `src/app/staff/page.tsx`)
- **"Hourly Rate" in the import workbook.** The Staff sheet takes an optional
  "Hourly Rate" column (also `HourlyRate` or `hourly_rate`). A value that is not a
  number between 0 and 500 gives the warning `Staff row N (First Last): hourly
rate "X" is not a number between 0 and 500, so it was left blank`, and the row
  still imports with no rate. A workbook exported before this change (no such
  column) imports as before, with every rate unknown. The blank template (with
  plausible example rates) and the full-data export carry the column right after
  "FTE". The import warns once when the Staff sheet has no such column at all:
  `The Staff sheet has no "Hourly Rate" column: every hourly rate will be blank
after this import.` (`src/lib/import/parse-excel.ts`,
  `src/app/api/import/route.ts`)
- **Sample rates in the demo workbook.** Every one of the 43 demo staff has a
  rate, set by one rule in the code: RN $36 plus $2 per competency level above 3
  plus $0.50 per full year of service, capped at $45 (ICU RNs $2 more, capped at
  $47); LVN $24 plus $0.50 a year, capped at $29; CNA $15 plus $0.30 a year,
  capped at $18; float pool $4 more; per diem 15% more; agency at its bill rate
  (RN $85, LVN $55, CNA $38); rounded to the nearest $0.25. Years of service
  count to 1 January of the build day's year, so the rates change only once a
  year. (`src/lib/demo/sample-hospital.ts`, `public/sample-hospital-data.xlsx`)
- **One labor cost rule.** `laborCost` (`src/lib/cost/labor-cost.ts`, no
  database) turns a person's assignments and rates into an estimate: straight
  time is rate times hours; weeks are Monday to Sunday, the same weeks the
  overtime flag uses; hours beyond 40 in a week are premium hours and each costs
  an extra half rate. It follows the overtime flag exactly: a shift has premium
  hours exactly when its stored `isOvertime` flag is set. Hours a person holds
  in other schedules count toward the 40 (they come from the same loader the
  generator uses, filtered as the flag filters them) but are never costed in this
  schedule. On-call shifts of the schedule walk the week and count toward the 40
  like any other, but cost nothing. Staff with no rate are left out of the totals
  and counted. Each shift's amounts are rounded to whole cents and added as
  cents, so the parts always add up to the total. Pay type is regular (full
  time, part time, float), per diem or agency. `shiftCostFor` gives what one more
  shift costs for one person. `scheduleCost` (`src/lib/cost/schedule-cost.ts`)
  reads a schedule's working assignments, or a stored variant's rows, and
  applies it.
- **`GET /api/schedules/[id]/cost`** returns that estimate (404 for an unknown
  schedule). It is manager-only: it is not on the nurse allow-list, a test checks
  that a nurse is refused, and the privacy test now also checks that no
  nurse-reachable response carries a cost key.
- **A "Labor cost" card on the schedule page**, above "Hours against contract":
  total; straight time; overtime premium with its hours; "of which per-diem" and
  "of which agency" (indented parts of the total); the total by role; the line
  "Estimate: base pay, with overtime at 1.5× over 40 hours in a Monday–Sunday
  week. Shift differentials and benefits are not included."; and, when some staff have no
  rate, "N staff have no hourly rate: H h not costed." A nurse who opens the page
  sees no card; an empty schedule reads "No costed shifts yet." (an answer to an
  older cost request never replaces a newer one).
  (`src/components/cost/labor-cost-card.tsx`,
  `src/app/schedule/[id]/page.tsx`)
- **Each Schedule Variants card shows its estimated cost.** `GET /api/scenarios`
  (manager-only: a test checks that a nurse is refused) adds to each scenario
  `estimatedCost` (total, overtime premium, uncosted staff and hours), worked out
  from the stored snapshot at today's rates by `scheduleCost`, and
  `costDifferenceFromBalanced` (this total minus Balanced's, rounded to cents;
  null for Balanced, for a variant that is not offered, and when either side has
  uncosted hours). A card reads "Estimated cost as generated $12,480" (a dash for an empty
  snapshot); an offered variant adds
  "$1,240 less than Balanced", "$1,240 more than Balanced" or "Same cost as
  Balanced" (whole dollars; a difference that rounds to $0 reads as the same
  cost); the missing-rate note follows, and the estimate line appears once
  under the row of cards, when a card shows dollars; when nothing is
  costed and something is uncosted it reads "Estimated cost: add hourly rates on
  the Staff page". (`src/app/api/scenarios/route.ts`,
  `src/app/scenarios/page.tsx`, `src/lib/cost/format.ts`)
- **Estimated cost on the dashboard.** `GET /api/dashboard` (manager-only, as
  before) adds `laborCost` (total, overtime premium, uncosted staff and hours) to
  each unit card, to a unit's own view and to a one-unit hospital's view, each
  from `scheduleCost` of the unit's current schedule (null when it has none); for
  "All units" the top level is the sum of the cards (null only when no card has a
  cost; the uncosted staff count is summed over cards, so a nurse without a rate
  who works in two units can be counted twice, the hours are exact). Each unit
  card has an "Estimated cost" row, and every view has an "Estimated cost" stat
  card with the period it covers ("Nov 16 – Dec 27", or "current schedules" with
  all units) and "$1,240 overtime premium" or "No overtime premium" (left out
  when some hours are uncosted) under the figure
  and the missing-rate note when some staff have no rate; the estimate line
  appears once, as one muted line under the stat row, when a dollar figure is on
  screen. A unit with no current schedule shows a dash (as does a response
  without the field); when nothing is costed and something is uncosted the
  figure is replaced by "Add hourly rates on the Staff page"; a total under $0.50
  reads "under $1" (never `$0` as if it were known). (`src/app/api/dashboard/route.ts`,
  `src/app/dashboard/page.tsx`, `src/lib/cost/format.ts`)
- **Labor cost in analytics.** `costAnalysis` in `GET /api/analytics` is now
  `{ total, straightTime, overtimePremium, perDiem, agency, overtimeHours,
byRole, byWeek, uncosted }` for the selected schedule, from `scheduleCost`
  (the old `overtime`, `regular` and `agency` placeholders and the two "Coming soon: requires staff hourly rates" cards are gone). The "Total
  Labor Cost" card shows the total with the overtime premium under it, and the
  "Labor Cost Breakdown" section shows a table with one row per week ("Week of
  Nov 16": straight time, overtime premium, per-diem (part of total), agency
  (part of total), total) and a total
  row, a stacked bar per week (regular staff, per-diem, agency, each including
  its own overtime premium so the segments add up exactly to the week's total,
  scaled to the largest week, percentage widths in the card), a legend, the
  line "Per-diem and agency amounts include their own overtime premium.", the
  estimate line and the missing-rate note. With no rates on the schedule both
  read "Add hourly rates on the Staff page to see labor cost."; with an empty
  schedule, "No costed shifts yet." (`src/app/api/analytics/route.ts`,
  `src/app/analytics/page.tsx`, `src/lib/cost/week-bars.ts`)
- **Each replacement candidate shows what the shift would cost with her.** When a
  manager covers a callout or an open shift, every candidate row carries
  `estimatedCost` and `overtimeHours` from `shiftCostFor`: this shift, on top of
  the hours she already has this week (each builder's own weekly hours, as
  before). With no rate the cost is null and the overtime hours 0. The callouts
  dialog and the open-shifts cards show "Cost of this shift: $504", "$756 (8 h
  at overtime)" or "No rate" (`candidateCostLabel`); a recommendation stored
  before this change has neither field and shows no cost line, and the "Request
  Agency Staff" placeholder shows none either (it is a phone call, not a
  person). Scores, reasons, cautions and the order of candidates are unchanged
  (tests compare them with every rate null and with rates that invert the cost
  order). The figures are on the manager-only routes `GET /api/callouts/[id]`
  and `GET /api/open-shifts` (and stored inside `openShift.recommendations`);
  `POST /api/callouts`, which is on the nurse allow-list, no longer returns them
  (the page reads the candidates from the callout's own GET), and the privacy
  test checks that no nurse-reachable response carries them, with stored
  recommendations in the data. (`src/lib/coverage/find-candidates.ts`,
  `src/lib/callout/escalation.ts`, `src/lib/cost/format.ts`,
  `src/db/schema.ts`, `src/app/api/callouts/route.ts`,
  `src/app/callouts/page.tsx`, `src/app/open-shifts/page.tsx`)

### Changed

- **The Cost variant is never offered when it costs more than Balanced.** A Cost
  candidate whose estimated dollars are above Balanced's (compared in whole
  cents) is not acceptable, so the variant falls back to the other candidate when that one is acceptable,
  else to Balanced's own schedule ("No better schedule was found for this
  goal."). The condition applies only
  when both sides' dollars are known (no uncosted hours): with rates missing the
  choice is what it was. The runner measures dollars only for the two Cost
  candidates and for Balanced's cost measure, with the one cost rule and the
  same outside rows `scheduleCost` reads; the Fairness choice, Balanced, and the
  generator's construction, repair, sweeps, levelling and scoring are untouched
  (a test pins that Balanced's and Fairness's assignments are identical with
  every rate present and with every rate removed). The Cost audit entry records
  `balancedDollars` and each candidate's `dollars`. `loadCostStaff`
  (`src/lib/cost/schedule-cost.ts`) is the one reader of rates for both
  `scheduleCost` and the runner. (`src/lib/scenarios/variants.ts`,
  `src/lib/engine/scheduler/runner.ts`)

### Fixed

Final review of the labor cost work (nine items; the code and tests are in one
commit, the documents in the next):

- **The overtime badge agrees with the overtime dollars after a hand change.** A
  filled call-out stored `isOvertime` from the replacement's source, so a
  nurse with 24 hours got an overtime badge (and an analytics "overtime
  instance") while the cost card showed no premium, and a per-diem at 36 hours
  got none while carrying premium. Setting the flag of the shift that was added is
  not enough either (a nurse with Wed, Thu, Fri who is given Monday has her
  overtime on Friday). After every hand change (a call-out logged or filled, an
  open shift approved or filled, a manual assignment added or removed) the nurse's
  whole Monday-to-Sunday week in that schedule is now re-flagged from the cost
  rule by one function (`reflagOvertimeForStaffWeek`,
  `src/lib/staffing/overtime-flag.ts`): a shift's `isOvertime` is set exactly when
  it has premium hours in `scheduleCost`, in the write's transaction. Swap approval
  is not re-flagged, and a change in another unit's schedule does not re-flag this
  one until the next change here. Analytics counts overtime instances on working
  assignments only. Tests (scratch database) cover the Monday case, removing it, a
  logged call-out, a same-date fill, a cross-unit fill, other nurses and weeks
  untouched, and check stored flag equals "has premium hours" after each.
  (`src/app/api/callouts/route.ts`, `src/app/api/callouts/[id]/route.ts`,
  `src/app/api/open-shifts/[id]/route.ts`,
  `src/app/api/schedules/[id]/assignments/route.ts`,
  `src/app/api/analytics/route.ts`)
- **A variant's cost says what it is.** The card reads "Estimated cost as
  generated $137,136"; `GET /api/scenarios` adds `scheduleCostNow` (once per
  schedule per request), and the active card adds "The schedule now costs
  $137,616 (it has changed since it was generated)." when the schedule differs
  by $1 or more. An empty snapshot shows a dash, not $0.
  (`src/app/scenarios/page.tsx`, `src/lib/cost/format.ts`)
- **A Cost variant that is dearer at today's rates says so.** An offered Cost
  variant whose difference is above zero adds "It costs more than Balanced at
  today's rates. Generate again to re-check." (the dollar check is made when
  the schedule is generated).
- **The estimate line names the overtime rule and the week.** "Estimate: base
  pay, with overtime at 1.5× over 40 hours in a Monday–Sunday week. Shift
  differentials and benefits are not included."
- **Wording and small display items.** Per-diem and agency are shown as parts of
  the total ("of which", "(part of total)"), right under the Total row on the card,
  and the card shows overtime hours only when there are some; no "No overtime
  premium" while some hours are uncosted; `formatDollars` never prints `$NaN` or
  `-$0`; the dashboard stat names its period; `parseHourlyRate` accepts `$42.50`
  and `1,042.50` style text; the Callouts rows say "Cost unavailable" when the
  costs cannot be loaded. (`src/lib/cost/format.ts`, `src/lib/cost/rate.ts`,
  `src/components/cost/labor-cost-card.tsx`, `src/app/analytics/page.tsx`,
  `src/app/dashboard/page.tsx`, `src/app/callouts/page.tsx`)
- **Schedule dates on the dashboard no longer show a day early in US time zones.**
  `new Date("2026-11-16")` is UTC midnight; the dashboard's three date ranges now
  use `formatDateOnly` (`src/lib/date/display.ts`, date-fns `parseISO`).
- **The privacy test also catches a rate printed with a trailing zero** ("$263.50"):
  seeded rates are 137.25, 263.75 and 418.25 and the matcher accepts trailing
  zeros after the value.
- **Importing a workbook with no "Hourly Rate" column says what it does.** One
  warning, not one per row. (`src/lib/import/parse-excel.ts`)
- **Tests.** Dollars decide which Cost candidate is offered (real generated
  schedules, rates swapped); the Balanced dollars check compares like with like
  (the unit generated last); every route under `src/app/api/my` is in the
  privacy walk.
- **A nurse who has just logged in sees her page.** `/my` said "You're not signed
  in" until the page was reloaded, because the session provider read the user once
  on mount. It now has `refresh()`, and the login form awaits it before
  navigating. (`src/lib/auth/use-session.tsx`, `src/lib/auth/fetch-session.ts`,
  `src/components/auth/login-form.tsx`)
- **The privacy test no longer depends on the clock.** It matched seeded rate
  values as substrings, and a timestamp such as `...T01:01:51.853Z` contained
  "51.85"; rates are now matched as whole JSON numbers and the seeded rates have
  three digits before the point. The stale cost note in `src/lib/coverage/scoring.ts`
  is corrected (rates exist; the candidate score still does not use them).

### Database

- New nullable column `staff.hourly_rate` (real). It reaches existing databases
  through `drizzle-kit push`, as for earlier additive columns.

### Documentation

- **Labor cost: rules specification, guides, decisions, traps, roadmap and
  founder notes.** `RULES_SPECIFICATION.md` (version 1.13.0; one section, §12.14,
  states the cost rule as coded: rate, week, 1.5 times over 40 hours for every
  staff type, hours in other units, on-call, unknown rates, what is left out,
  cents, computed when read, the Cost variant's extra condition and the
  candidates' "cost of this shift"; §1.4 lists the Hourly Rate attribute and its
  import column; the variants note in §12.12 points to it), the guides
  `docs/08-configuration.md`, `docs/09-using-the-app.md` (entering rates, the
  cost card, the variants cards, the dashboard, a new Analytics section, the
  cost beside each candidate, what the estimate leaves out, what a nurse sees),
  `docs/11-generating-schedules.md` and `docs/DEMO-SETUP.md` (the sample rates and
  what to show), `docs/ARCHITECTURE.md` (a "Labor cost" section on
  `src/lib/cost/`), `docs/DECISIONS.md` (cost computed when read; overtime 1.5
  times over 40 for every staff type; no default rate; manager-only; the
  generator does not optimize dollars; sample rates), `docs/KNOWN-TRAPS.md` (six
  traps), `docs/superpowers/ROADMAP-2026-11.md` (Stage 3 Dollars done on the
  branch, not merged) and `docs/superpowers/FOUNDER-NOTES.md` (the calls made
  without the founder). `CLAUDE.md` has the version and `src/lib/cost/` in the
  structure tree. The final fix wave brings every statement in line (the
  estimate sentence, "as generated" variant costs, the overtime flag of hand
  fills, the import warning); says that rates and dollars are hidden from nurses
  only with full sign-in (with sign-in off or `AUTH_SCOPE=nurse_only` anyone sees
  them and the exported workbook carries them: `docs/08-configuration.md`,
  `docs/DEMO-SETUP.md`, `docs/DECISIONS.md`); and adds known traps (candidate
  lists count hours in every schedule; a cross-unit fill's cost is split; the
  flag of later shifts can lag after a hand change; variant costs are as
  generated) and three questions for the founder (pay week, role-average rates,
  the generator and dollars). `scripts/build-sample-workbook.ts` has a comment (no code
  change) saying that rebuilding the snapshot in a later calendar year changes
  the sample rates, so `TODAY` in the integration tests must move with it.

---

## [1.17.0] - 2026-11-16

Generate all units.

### Changed

- **Create the period's schedules for all units in one step.** The New Schedule
  dialog offers "All units" as its first choice when the hospital has more than
  one unit. It creates one schedule per unit, named "ICU Feb/Mar" unless the
  name already contains the unit's name as a whole word ("ER" is not found in
  "Summer"), with the same dates and each unit's own shifts, all in one step: if
  a unit that would get a schedule has no shifts set up, nothing is created and
  the message names the units ("These units have no shifts set up yet: X, Y. Add
  their shifts under Units, then try again."). A unit that already has a
  schedule (not archived) with exactly these dates is skipped (and not checked
  for shifts), and the confirmation says which one and names its existing
  schedule; when every unit is skipped nothing is created. A hospital with no
  units is told to add one, and a schedule without a name is refused. Creating a
  schedule for a single unit works as before, including the overlap warning.
  (`src/lib/schedules/create-for-unit.ts`, `src/app/api/schedules/route.ts`,
  `src/app/schedule/page.tsx`)
- **Generate all units for these dates.** When the hospital has more than one
  draft schedule with exactly the same start and end dates, the Schedule
  Variants page and the schedule page offer "Generate all units for these
  dates" next to Generate. It generates each unit's schedule one after the
  other, not jointly, the tightest unit first (the unit whose grid needs the
  most weekly hours compared with the weekly contract hours of the regular staff
  trained for it; ties by unit name), so each later unit works around the nurses
  the earlier ones already hold. A nurse who works in two units therefore gets
  most of her hours from the unit generated first. The page lists each unit with
  its progress and outcome, links to each unit's variants, says which unit
  failed and why while the others still finish, and notes that a unit's other
  variants were made before the later units were generated (applying one
  re-checks it against them). A unit that already has a generation running is
  skipped, a unit with no staff or no shifts is skipped too (the others run), and a
  published schedule is never regenerated (its shifts count for the drafts).
  Only drafts with exactly the same dates are touched, one per unit. With one
  unit there is no extra button. (`src/lib/engine/scheduler/group.ts`,
  `src/app/api/scenarios/generate/route.ts`,
  `src/app/api/scenarios/generate/group/route.ts`, `src/app/scenarios/page.tsx`,
  `src/app/schedule/[id]/page.tsx`)
- **One generation at a time.** Every generation (one schedule or all units)
  now waits for any other generation to finish, and its status reads "Waiting
  for another generation to finish" meanwhile, so two schedules can no longer be
  generated blind to each other. The lock is per server process. A generation
  yields between phases, so status checks are answered while it runs. What a
  generation produces is unchanged. (`src/lib/engine/scheduler/group.ts`,
  `src/lib/engine/scheduler/runner.ts`)
- **A schedule being generated is protected.** A generation that has waited for
  its turn checks again before it starts: if its schedule was published,
  archived or deleted meanwhile, or the job was replaced, it does not run and
  says why ("Not generated: the schedule was published while this job was
  waiting."). While a generation is queued or running for a schedule, hand
  changes to it (adding or removing someone, filling a call-out or an open
  shift, logging a call-out, approving a shift swap, approving leave that would
  cancel one of its shifts, applying a variant, publishing, unpublishing or
  archiving) are refused with "A schedule is being generated for this unit. Try
  again when it finishes.", and the schedule page shows "This schedule is being
  generated. Changes are paused until it finishes." until it is done. Renaming
  and denying a leave request are not paused. A job this process knows about is
  never mistaken for a stuck one, however long it waits or runs.
  (`src/lib/schedules/generation-status.ts`, `src/app/api/schedules/[id]/route.ts`,
  `src/app/api/schedules/[id]/assignments/route.ts`,
  `src/app/api/callouts/route.ts`, `src/app/api/callouts/[id]/route.ts`,
  `src/app/api/open-shifts/[id]/route.ts`, `src/app/api/scenarios/[id]/route.ts`,
  `src/app/api/staff-leave/[id]/route.ts`,
  `src/app/api/swap-requests/[id]/route.ts`)
- **A failed all-units run cannot leave schedules locked; the run's result is
  shown even when it finishes fast.** A group's job rows are created in one
  step (all or none); if the run ends early or cannot start, every unit still
  waiting is marked "Not generated: the run for all units stopped before this
  unit's turn." and its schedule is free again at once. A unit's own failure,
  or a failure in the bookkeeping around it, no longer stops the units after it.
  The waiting text is no longer written over a job that was already failed. The
  Leave, Call-outs and Swaps pages show the reason when the app refuses. When
  "Generate all units for these dates" is started from the schedule page, the
  Schedule Variants page now opens with the list of each unit's outcome and
  links, even if the run has already finished, and keeps it until another
  schedule is picked or a new generation is started.
  (`src/lib/engine/scheduler/group.ts`, `src/lib/engine/scheduler/runner.ts`,
  `src/lib/scenarios/group-view.ts`, `src/app/scenarios/page.tsx`)
- **Every unit on the dashboard; "current schedule" is per unit.** With more
  than one unit the dashboard has a unit switcher at the top (each unit, plus
  "All units"; the choice is remembered in the browser). "All units" shows one
  card per unit (its current schedule, staff whose home unit it is, fill rate,
  understaffed shifts, open callouts) and hospital totals summed over each
  unit's current schedule; the fill rate is places filled of places needed over
  all units, not an average of percentages. A unit's view shows that unit's
  current schedule. A unit's current schedule is its published schedule
  covering today, else its most recent published one, else its most recent
  draft; archived schedules and the import's "PRN Import Template" schedule are
  never current. Pending leave, swaps, open shifts and recent activity stay
  hospital-wide in every view, and a unit's open-callout count covers callouts
  on any of that unit's schedules. The "schedule ending soon" and "no schedule
  covers today" notices are per unit and name the unit (a later schedule of
  another unit no longer hides them). The onboarding guide no longer counts the
  PRN template as a schedule created, and with several units it follows the
  unit furthest from done; the Analytics default schedule is a unit's current
  schedule (and takes `?unit=`). A hospital with one unit sees no switcher; its
  dashboard is as before, except that "current" now prefers a published schedule
  covering today over a later draft. (`src/lib/schedules/current.ts`,
  `src/lib/schedules/current-db.ts`, `src/app/api/dashboard/route.ts`,
  `src/app/api/analytics/route.ts`, `src/app/dashboard/page.tsx`)
- **A restart during a generation no longer disables Generate.** At start-up every
  generation job left pending or running is marked failed with "Not finished: the
  server restarted during generation. Generate again." (counted in the start-up
  log line as "N unfinished generation jobs closed"), and the group status and
  the job status report a pending or running job nobody is working on (older than
  ten minutes) as failed, so the Variants page never waits on it for ever.
  (`src/lib/schedules/generation-status.ts`, `src/lib/units/setup.ts`,
  `src/app/api/scenarios/generate/status/route.ts`,
  `src/app/api/scenarios/generate/group/route.ts`)
- **"Generate all units" asks before it replaces work.** When any unit it would
  generate already has assignments, a box titled "Generate all units for these
  dates?" lists each schedule with its number of assignments and says "This
  replaces the current schedule of every unit listed, including any changes made
  by hand and any variant you applied." with Generate all units and Cancel;
  with nothing scheduled yet it starts at once. On the schedule page and the
  Variants page. (`src/components/schedule/generate-all-dialog.tsx`,
  `src/lib/scenarios/generate-all-confirm.ts`)
- **One member per unit.** A unit with two drafts of the same dates is no longer
  taken for two units: the schedule the manager started from is its unit's
  member, the newest draft is every other unit's, and the other drafts are left
  as they are ("Another draft for these dates was left as it is: ..."). The
  button shows only when two or more units have drafts for the dates.
  (`src/lib/engine/scheduler/group.ts`)
- **A unit with no staff or no shifts no longer stops the others.** It gets no
  job and the list says why ("ICU has no staff who can work there."); the other
  units run. The answer is HTTP 422 only when no unit can be generated.
- **A schedule that is not a draft is refused up front.** Generating a published
  or archived schedule, one unit or all units, answers HTTP 409 "Only a draft
  schedule can be generated." before any job exists.
- **The "made earlier" note follows what happened.** It is on each unit whose
  latest job completed, except the one that completed last; none on a unit never
  generated or whose latest job failed.
- **Dashboard.** When a unit's published schedule has ended and the unit has a
  draft covering today, the notice says "<Unit>: "<published>" has ended. Publish
  "<draft>" to put the current period in front of your nurses." (one unit: no
  prefix) instead of asking for a new period; quick clicks on the unit switcher
  can no longer show an older unit's numbers. (`src/app/api/dashboard/route.ts`,
  `src/app/dashboard/page.tsx`, `src/lib/schedules/ended-notice.ts`)
- **Schedule page header at narrow widths.** The title takes its own line and the
  buttons wrap below it, so Publish is no longer cut off at 800 px.
  (`src/app/schedule/[id]/page.tsx`)
- **Applying a variant survives a checker error.** The variant is applied before
  the schedule is re-checked; if the check itself throws, the apply still
  succeeds and the page says "Applied. The schedule could not be re-checked:
  open it and press Re-evaluate." (`src/app/api/scenarios/[id]/route.ts`)
- **"Generate all units" never starts without checking what it replaces; start-up
  leaves live jobs alone.** On the schedule page and the Variants page the click
  looks up what the run would replace; if the lookup fails nothing is started and
  the page says "Could not check what would be replaced. Try again." (before, a
  failed lookup started the run with no question). Start-up no longer closes a
  job this process has marked as queued (a second `register()` in the same
  process would have failed a live job), and a job that completes clears any old
  failure text from its row. A unit the run skips reads "Skipped" with its reason
  in the result list, not the older run's "Done". Generating a published schedule
  says "Only a draft schedule can be generated. Unpublish it first."; an archived
  one says "Only a draft schedule can be generated." The unused per-member note
  on the group run's result was removed; the note comes only from the group
  status. (`src/lib/scenarios/generate-all-confirm.ts`,
  `src/lib/scenarios/group-view.ts`, `src/lib/schedules/generation-status.ts`,
  `src/lib/engine/scheduler/runner.ts`, `src/lib/engine/scheduler/group.ts`,
  `src/app/api/scenarios/generate/route.ts`)
- **A fresh generation job is no longer reclaimed as stuck east of UTC.** A
  generation that has been pending or running for over ten minutes is recognised
  as stuck by its real age; the age of a job that had not started was read in
  the server's time zone instead of UTC, so east of UTC a fresh job could be
  reclaimed at once. (`src/lib/schedules/generation-status.ts`, `jobTime`)

---

## [1.16.0] - 2026-11-16

Units aware of each other.

### Changed

- **New rule, Unit Qualification: a nurse works only in her home unit or a unit
  she is cross-trained for (23 rules: 14 compliance and 9 fairness).** Until now
  nothing stopped a nurse being scheduled in a unit she is not trained for. Now
  the rule checker flags every working assignment in a unit that is neither the
  nurse's home unit nor in her cross-trained list ("Ana Reyes is not trained for
  Med-Surg (home unit: ICU)"), and the schedule generator never places such a
  nurse (the "why a place could not be filled" line says "not trained for
  Med-Surg"). A nurse with no home unit qualifies only for her cross-trained
  units; agency staff are exempt. The rule is always active: the Rules page
  shows "Always active" and the rules route refuses to turn it off (it now does
  the same for No Overlapping Shifts, which was only hidden on the page). The
  rule row is written at import and added once at server start when a database
  lacks it; the start-up line now ends with the number of rule rows added. The
  import warns for a staff row with no home unit and no cross-trained unit,
  since she cannot be scheduled anywhere. Carried in from the units fix wave:
  a unit name that equals a stored name exactly now wins over a case-insensitive
  match (units "ICU" and "icu" no longer merge), and saving a nurse whose stored
  unit no longer exists is allowed when the value is unchanged, so a phone-number
  edit is not blocked. The demo sample is unaffected (every nurse works in her
  home unit). (`src/lib/staffing/unit-qualification.ts`,
  `src/lib/engine/rules/unit-qualification.ts`,
  `src/lib/engine/rules/always-active.ts`,
  `src/lib/engine/scheduler/eligibility.ts`, `src/lib/units/`,
  `src/app/api/rules/[id]/route.ts`, `src/app/api/staff/[id]/route.ts`,
  `src/app/api/import/route.ts`, `src/lib/import/parse-excel.ts`,
  `src/app/rules/page.tsx`, `src/db/seed-core.ts`, `src/instrumentation.ts`)
- **What a nurse already works in other units now counts: overlap, rest, 60
  hours, consecutive days, overtime, weekend counts and hours against
  contract.** Each unit's schedule used to know only its own assignments plus
  the week before it, so a nurse who can work two units could be put on two
  shifts at once, with no rest between them or over 60 hours across both.
  "Outside assignments" are now loaded in one query: every working assignment
  of any nurse in a draft or published schedule of a different unit dated
  inside this schedule's dates, and in any schedule at all (archived
  included) dated in the 7 days before it starts or the 7 days after it ends;
  another schedule of the same unit overlapping it is an alternative draft and
  is ignored. The generator seeds them into its state (never returned, moved,
  swapped or levelled), so it never double-books her, keeps 10 hours' rest,
  5 days in a row and 60 hours in 7 days across both units; regenerating one
  unit leaves the others' assignments untouched. The checker counts them in
  the overlap, rest, consecutive-day, 60-hour, overtime and weekend rules and
  reports only against this schedule's own assignments (overlap says "also
  working ICU Day Shift on 2026-03-03"). A nurse's contract for this schedule
  is her period target less the hours she holds in other units in the period
  (never below 0), her own period hours count this schedule's shifts only, and
  the weekly test still counts every hour, so overtime across units is seen;
  "Hours against contract" on the schedule page shows the reduced contract and
  "N h in other units". A weekend streak is reported only when it contains a
  weekend of this schedule (one that mixes this schedule's weekends with another
  unit's says how many are elsewhere), the generator's weekend count takes in
  weekends worked in other units inside the dates but never the 7 days after,
  and a variant's fairness score counts them too. The demo sample is unchanged
  (nobody works outside her home unit). (`src/lib/engine/rule-engine.ts`,
  `src/lib/engine/rules/{types,no-overlapping-shifts,rest-hours,max-consecutive,on-call-limits,overtime-v2,weekend-holiday-fairness}.ts`,
  `src/lib/engine/scheduler/{types,index,state,contract,levelling,scoring,local-search,runner}.ts`,
  `src/lib/staffing/hours-against-contract.ts`, `src/app/schedule/[id]/page.tsx`)
- **Daily operations respect unit training and other units' shifts.** The
  assignment dialog lists a nurse who is not trained for the shift's unit under
  Unavailable with "not trained for ICU", and one who works another unit at
  that time as "working ICU Day Shift" (or the rest wording naming the other
  unit's shift); her hours in other units count toward the week and overtime.
  Assigning by hand through the API is refused (HTTP 400, "not trained for
  ICU") for an unqualified nurse unless she is agency. Callout and open-shift
  candidates are only staff qualified for the unit, so an unqualified nurse no
  longer appears at all, and the open-shift finder now resolves a nurse's home
  and cross-trained units the way the rule context does (a home unit stored as
  "icu" is at home in "ICU"). Approving a swap is refused, with the reason
  shown to the manager, when either nurse is not trained for the unit she would
  move into (the same-role rule and the overlap, rest and 60-hour checks
  against her other schedules stay). Creating a schedule whose dates overlap a
  non-archived schedule of the same unit succeeds and returns a `warning`
  ("Another schedule for ICU covers some of these dates: ... They are treated
  as alternative drafts."), which the create dialog shows. The outside
  assignments query now lives in one function, `loadOutsideAssignments`, used
  by the rule context and the assignment dialog. Two guards close the traps
  Unit Qualification opened: a nurse with no home unit and no cross-trained unit
  (agency excepted) can no longer be saved from the staff form or the staff API
  (HTTP 400, "A float-pool nurse needs at least one unit she is trained for.
  Tick her units under Cross-Trained Units."), the Staff list marks existing
  ones with a "No unit" badge, and the dashboard's Needs Attention list counts
  them ("N staff cannot be scheduled (no unit)"); and a shift's unit is stored
  under the unit's own name ("icu" for a unit named "ICU" is stored "ICU"; a
  name that matches no unit is refused). The demo sample is unchanged.
  (`src/lib/staffing/{outside-assignments,unit-qualification}.ts`,
  `src/lib/engine/rule-engine.ts`, `src/lib/callout/escalation.ts`,
  `src/lib/coverage/find-candidates.ts`, `src/lib/swap/`,
  `src/app/api/{shifts/[id]/eligible-staff,schedules,swap-requests/[id],staff,shift-definitions,dashboard}/`,
  `src/components/staff/`, `src/app/{schedule,dashboard}/page.tsx`)
- **Three nurses of the demo sample are cross-trained, and the two units'
  schedules are checked together.** Tiffany Ross and Kevin Turner (Med-Surg RNs,
  Level 3, one preferring days and one nights, neither charge-qualified) are
  also trained for the ICU, and Naomi Whitaker (ICU per-diem RN, Level 3) for
  Med-Surg; nobody is added or removed and everyone else stays in her home unit.
  A new test, `two-units.test.ts`, generates both units for the same dates (seeds
  1 to 3 with Med-Surg first, seed 1 with the ICU first, and Med-Surg
  regenerated after both exist) and checks them together: no nurse on two
  overlapping shifts, never under 10 hours' rest, never over 60 hours in 7 days
  or 40 in a week across both units; every assignment's nurse qualified for its
  unit; no compliance issue and each unit's exact mix; the generator's unfilled
  list empty exactly when the checker finds no staffing problem; fair-hours
  bounds 1 to 6 for each unit with targets reduced by outside hours; and the
  ICU's assignments untouched by regenerating Med-Surg. One focused case puts
  two cross-trained Med-Surg RNs on ICU shifts by hand (the assignment route)
  and checks that Med-Surg works around them: no overlap, 10 hours' rest, and
  their Med-Surg targets reduced by the ICU hours. On the sample the generator
  does not need to float anyone (each unit can fill its own shifts), which is
  a legitimate outcome and not required by the tests. Two existing assertions
  in `sample-workbook.test.ts` that pinned "nobody is cross-trained" and "no
  nurse holds an assignment in the other unit's schedule" are replaced by
  "exactly these three nurses are cross-trained" and "every assignment's nurse
  is qualified for its unit". The fair-hours bound checks moved into
  `fair-bounds.ts` so both test files share them. The demo docs name the
  three nurses and what to show with them. (`src/lib/demo/sample-hospital.ts`,
  `public/sample-hospital-data.xlsx`, `src/__tests__/integration/`,
  `docs/DEMO-SETUP.md`, `docs/09-using-the-app.md`)
- **Documentation and version for "units aware of each other".** The rules
  specification (version 1.11.1) has Unit Qualification as its own rule (3.14)
  and a section on outside assignments (5.2), every rule count says 23 (14
  compliance and 9 fairness), and the sentence in 5.1 that said a nurse counts
  toward a unit only when her home unit is stored exactly as the unit's name
  now agrees with the home-unit resolution described in 12.9. The user guides
  explain cross-trained units, the "No unit" badge, the assignment dialog
  reasons, swaps, generating a second unit and "N h in other units"; the
  architecture note, the decision log and the known-traps list cover the helper,
  the loader, where outside rows enter the generator and the limits found in
  review; the roadmap marks Plan 4 done. The package version is 1.16.0.
  (`RULES_SPECIFICATION.md`, `docs/`, `docs/superpowers/ROADMAP-2026-11.md`,
  `docs/superpowers/FOUNDER-NOTES.md`, `CLAUDE.md`, `package.json`,
  `package-lock.json`)
- **Final review fixes, engine: overtime across units is flagged, a float
  nurse belongs only to the units she is trained for, and messages name the
  other unit.** The stored overtime flag used to count only this schedule's
  shifts, so a nurse with 36 hours in the other unit plus one shift here was
  stored as not overtime while the checker reported 8 hours of it; the overtime
  sweep, the variant overtime count and Cost score, the grid badge and the export
  undercounted. The flag now seeds each nurse's Monday-to-Sunday week with her
  hours in other schedules (the same week and 40-hour test as the Overtime rule),
  and applying a stored variant recomputes the flags from the current outside
  assignments. A nurse with no home unit used to count as home staff of every
  unit: one trained for ICU only got a Med-Surg target, showed in Med-Surg's
  hours list 24 hours under and lowered the Med-Surg nurses' shares. She is now
  home staff only of the units she is cross-trained for (the demo sample has
  no such nurse, so its numbers did not move). The rest, overtime and
  consecutive-day messages say when the hours are in other schedules ("after
  working ICU Night Shift on 2026-03-01", "(36 h of the week in other
  schedules)", "(2 of them in other schedules)"), and the generator's unfilled-place
  reasons and the assignment dialog both say "working ICU Day Shift" from one
  function (the dialog's wrapper is gone); one mapper builds the outside rows
  for the generator and the dialog. (`src/lib/engine/scheduler/{local-search,index,runner,contract,eligibility,types}.ts`,
  `src/lib/engine/rules/{rest-hours,overtime-v2,max-consecutive}.ts`,
  `src/lib/staffing/{outside-assignments,outside-conflicts}.ts`,
  `src/app/api/scenarios/[id]/route.ts`, `src/app/api/shifts/[id]/eligible-staff/route.ts`)
- **Final review fixes, routes and screens: fills check unit training, the
  always-active rules stay, applying a variant reports issues, and a unit has
  one published schedule per date.** The callout fill and both open-shift fills
  now refuse a nurse who is not trained for the shift's unit (HTTP 400, "not
  trained for ICU"; agency exempt). Unit Qualification and No Overlapping Shifts
  can no longer be deleted or have their evaluator rewritten through the rules
  route. A nurse who can be scheduled nowhere can be deactivated; a home unit
  that names no current unit counts as no home unit; the "No unit" badge shows
  for active nurses only. Applying a variant returns the number of compliance
  issues, and the Schedule Variants page says "Applied. This schedule now has N
  compliance issue(s): open it to review." when there are any. Publishing a
  schedule is refused (HTTP 409) while another published schedule of the same
  unit covers some of the same dates, naming it; the schedule page shows the
  message. (`src/lib/coverage/find-candidates.ts`,
  `src/app/api/{callouts,open-shifts,rules,scenarios,schedules,staff,dashboard}/`,
  `src/lib/staffing/unit-qualification.ts`, `src/lib/scenarios/variants.ts`,
  `src/app/{scenarios,schedule/[id],staff}/page.tsx`, `src/components/staff/`)
- **Documentation for the final review fixes.** The rules specification
  (version 1.11.1), the guides on using the app and generating schedules, the
  architecture note, the decision log and the known-traps list describe the
  float-nurse rule, overtime across units, the publishing rule and the rule
  guards; two traps are closed (callout and open-shift fills trusting the page's
  staff id) and one is added (applying an older variant after another unit
  changed is reported, not prevented).

---

## [1.15.0] - 2026-11-16

Every unit set up.

### Changed

- **Every unit gets its shifts and a grid; unit names are matched ignoring
  case; no schedule for a unit without shifts.** The import used to give shift
  definitions and the default staffing grid to the first unit only, so a second
  unit could not be scheduled. Now every unit gets "Day Shift" 07:00-19:00 and
  "Night Shift" 19:00-07:00 (12 hours, charge nurse required) when it has no
  shift definition, and the default grid when it has no census band, whether it
  comes from an import, from "Add Unit", or from a database that already holds
  such a unit (checked once at server start, in `src/instrumentation.ts`;
  existing rows are never changed). Home Unit, Cross-Trained Units and the
  census bands' Unit column are matched to the Units sheet ignoring case and
  surrounding spaces and stored under the unit's own name; a staff unit that is
  not on the sheet is kept as typed with a warning naming the row, and a census
  band row for such a unit is skipped with a warning. Creating a schedule for a
  unit with no active shifts is refused with a message that says where to add
  them, instead of producing an empty schedule; a request that names no unit
  uses the hospital's only unit or is refused. No unit named "ICU" is invented
  any more. (`src/lib/units/`, import, units and schedules routes)
- **The Units page shows and edits each unit's shifts and staffing grid.** Each
  unit card now has a Shifts section (name, start, end, hours, charge nurse,
  active; Edit, Delete and Add Shift, with type and "counts toward staffing")
  and a Staffing grid section (the unit's census bands, with the day and night
  RN / LVN / CNA numbers; blank night = same as day). Hours are worked out from
  the two start and end times (an end earlier than the start means the next
  day) and are never typed; the shift-definition API does the same and refuses
  equal start and end. A unit's last active shift cannot be deactivated or
  deleted from this page ("A unit needs at least one active shift."). A
  rejected save keeps the form open and shows the reason. Rules -> Census Bands
  now groups the bands by unit, with a link to the Units page; both pages use
  one shared band edit form. The New Schedule dialog now shows the server's
  reason (for example a unit with no shifts) instead of a generic message.
  Renaming a unit is not supported yet, so the name is read-only when the unit
  has shifts, bands or staff. (`src/app/settings/units/`,
  `src/components/census/`, `src/lib/units/`, shift-definitions route)
- **The demo sample is a two-unit hospital.** Besides Med-Surg/Swing (31
  staff, unchanged) it now has an ICU: 4 beds, unit minimum 2 by day and by
  night, a three-band grid (Normal Census 2 to 3 patients needs 2 RNs, the same
  by day and night) and 12 RNs of its own (9 full-time, 2 part-time, 1
  per-diem; 2 at Level 5 and 4 at Level 4, all six charge-qualified, 4 at
  Level 3 counting the per-diem, 2 at Level 2), 372 contract hours a week against a need of 336 (111%), one
  approved leave row. 43 staff in all; nobody is cross-trained and each nurse's
  home unit is her own unit. The integration tests generate a Med-Surg schedule
  and an ICU schedule for the same dates, one after the other: every ICU shift
  holds exactly 2 RNs with a charge nurse and a Level 4+ beside any Level 2,
  no hard violations, no agency, no nurse in the other unit's schedule, and the
  fair-hours bounds 1 to 6 hold for the ICU as they do for Med-Surg.
  (`src/lib/demo/sample-hospital.ts`, `public/sample-hospital-data.xlsx`,
  `docs/DEMO-SETUP.md`)
- **Documentation for every unit set up.** `RULES_SPECIFICATION.md` (version
  1.10.0) gets section 5.1: unit defaults, name matching, the schedule
  refusals, and the ICU/ER rules applying by whole word in the unit's name
  (rule count stays 22); the configuration and app guides say how to set up a
  second unit from the screens and what the two refusal messages mean; the
  architecture map, decision log, known traps and roadmap are brought up to
  date; the demo guide's ICU Level 3 count is corrected. Version 1.15.0.
  (`RULES_SPECIFICATION.md`, `docs/08-configuration.md`,
  `docs/09-using-the-app.md`, `docs/ARCHITECTURE.md`, `docs/DECISIONS.md`,
  `docs/KNOWN-TRAPS.md`, `docs/DEMO-SETUP.md`,
  `docs/superpowers/ROADMAP-2026-11.md`, `CLAUDE.md`, `package.json`)
- **Units fix wave: staff units come from the hospital's units; a shift in use
  is protected; no duplicate or orphaned units.** The Staff form's Home Unit and
  Cross-Trained Units are now the hospital's own units (one unit is
  preselected, several make the manager choose, "No home unit (float pool)"
  stores none), and the staff routes store a matching unit under its own name
  and refuse an unknown one; the start-up check also tidies older rows and logs
  one line every start (`[startup] units checked: ...`). The Units page's Add
  Shift offers Day or Night only, one active of each per unit, and the schedule
  grid's headings take their times from the schedule's own shifts. A shift
  definition that schedules use cannot change times or type or be deleted. A
  unit name that matches another ignoring case is refused; a unit with staff or
  live schedules cannot be deleted; a schedule for an unknown unit is refused.
  The census tier list shows only the tiers a unit has a band for, a float-pool
  replacement is no longer marked "floated", and the guides now say plainly that
  importing a workbook replaces everything, schedules and Units-page edits
  included, and give the second-unit steps without a re-import. (`src/lib/units/`,
  staff, units, shift-definitions and schedules routes, `src/components/staff/`,
  `src/app/settings/units/`, `src/app/census/`, `docs/08-configuration.md`,
  `docs/09-using-the-app.md`, `RULES_SPECIFICATION.md` 1.10.2)

---

## [1.14.0] - 2026-11-15

Fair hours: who gets the shifts.

### Added

- **Contract hours, period target and "within contract".** A small pure module
  says what a nurse's weekly contract is (the same figure scoring calls
  `fteTargetHours`; 0 for per-diem and agency), what her target is for the
  schedule period (weekly contract capped at what fits in 40 hours, scaled to
  the period's length, reduced by her approved leave, rounded to the nearest
  whole shift with half rounding up) and whether one more shift keeps her
  within contract (her Monday-to-Sunday week at most her contract rounded up to
  a whole shift and never more than 40 hours, and her period hours at most her
  target). The one order of
  choice below is the first thing to use it. (`src/lib/engine/scheduler/contract.ts`)
- **One order of choice for every new person.** Wherever the generator picks
  someone for a place (construction, repair's direct fill and back-fill, and
  the overtime sweep's replacement pass) the candidates inside a role tier are
  narrowed the same way: weekend-exempt staff last on weekend shifts, then
  nurses within contract (never past 40 hours in the week), then those whose
  shift preference fits, then non-charge-qualified nurses when a
  charge-qualified nurse is already on the shift (a charge-qualified nurse is
  now held back only while another one is there, and only if a non-charge
  nurse is as good on the earlier steps). Each step falls back to the group it
  was given, so no place is left empty for a preference. Repair prefers
  nurses who stay at or under 40 hours before this order applies, and the
  overtime sweep tries the preferred replacements first and then every other
  valid one, so a preference never keeps an overtime assignment the sweep
  could remove. The charge place takes no overtime, then within contract, then
  shift preference, then Level 5, so a night-preferring Level 4 is chosen for a
  night before a day-preferring Level 5. (`src/lib/engine/scheduler/choice.ts`,
  `greedy.ts`, `repair.ts`, `local-search.ts`)

- **A levelling pass runs last and shares the hours by contract.** After local
  search and both sweeps, `levelHours` moves shifts from the nurse furthest
  above her share of the role's work to the regular nurse of the same role
  furthest below hers, while they differ by more than one shift. A nurse's
  share is her target times the smaller of 1 and (hours the role holds) /
  (sum of the role's regular targets); per-diem staff count as share 0, so their
  shifts go to regular nurses below their share. One exported test, `canMoveShift`,
  decides every move: same role; the receiver passes every hard rule with the
  giver removed, stays within contract and has no overtime that week; a charge
  assignment goes only to a charge-qualified nurse; the shift keeps its RN
  Level 4+ and a Level 5 where it holds a Level 1 (a move is refused for this
  only if it makes either worse); a weekend-exempt nurse is not put on a
  weekend; no new shift-type mismatch. A move swaps one person for another of
  the same role, so no place is emptied and no overtime or agency shift is
  added. Receivers are the unit's own active regular staff; a giver holding
  weekend shifts above the receiver's count gives a weekend shift first, so
  levelling does not undo the weekend sweep. Targets, shares and "within
  contract" are for the unit's own active staff only (`isHomeStaff`: active
  and home unit equal to the schedule's unit, or none): an other-unit or
  inactive nurse has target 0, so she is not preferred as "within contract"
  with 0 hours and her shifts here move to home staff.
  (`src/lib/engine/scheduler/levelling.ts`, `contract.ts`, `index.ts`)

- **"Hours against contract" on the schedule page.** The schedule payload
  (`GET /api/schedules/[id]`) gains `hoursAgainstContract`: regular home staff
  with a target above 0 or any hours in the period, each with her period target
  (`buildTargets`, FTE over the schedule's dates less approved leave), the hours
  of her working assignments (not cancelled, called out or swapped) and the
  difference. It is built through the generator's own context and one
  `SchedulerState`, so it agrees with what the generator measured; per-diem,
  agency and other-unit nurses are not listed. The page shows it as a collapsed
  section under the fairness panel (name, role, contract, scheduled, difference
  with a plus sign above contract), largest absolute difference first, a
  difference of one shift or less in grey. (`src/lib/staffing/hours-against-contract.ts`,
  `src/app/api/schedules/[id]/route.ts`, `src/app/schedule/[id]/page.tsx`)

### Changed

- **The capacity-spreading bonus is measured against the nurse's own
  contract.** The small bonus in the overtime term of the soft score was hours
  left before 40; it is now hours left before her weekly contract, divided by
  the larger of that contract and 12 (per-diem and agency staff get none). The
  coefficient is unchanged: at most 0.15 points on Balanced, against 0.75 for a
  shift-type mismatch, so it only breaks ties; the tiers do the ordering.
  (`src/lib/engine/scheduler/scoring.ts`)
- **Swaps respect weekend-exempt staff and shift preference.** `isSwapValid`
  (used by local search and both sweeps) refuses a swap that puts a
  weekend-exempt nurse on a weekend shift she did not already hold, and a swap
  after which the two moved assignments have more shift-type mismatches than
  before it. The overtime sweep's swap phase switches both guards off,
  because removing overtime outranks them. (`src/lib/engine/scheduler/local-search.ts`)

- **A swap between weeks never adds hours to a week past 40.** A third guard
  in `isSwapValid`: when the two shifts are in different Monday-to-Sunday
  weeks, the swap is refused if either nurse would end the week she receives a
  shift in with more than 40 hours. The score local search follows cannot see
  every effect of a move (a nurse's weekend count changes the penalty of her
  other weekend shifts, which the move's delta leaves out), so on a roster with
  little slack a swap that looked better could turn a 36-hour week into an
  overtime one; on the sized demo sample this gave 13 to 19 overtime
  assignments from a construction with none. Like the other two guards it is
  switched off for the overtime sweep's swap phase. (`src/lib/engine/scheduler/local-search.ts`)

- **Each variant has its own run, and a variant is offered only when it is
  different and better.** Fairness and Cost used to be a copy of Balanced with
  one or two sweeps over it, so they came out nearly the same (9 and 8 of 336
  places different on the founder's schedule). Now each gets two candidates:
  its own full run (construction, repair, local search, sweeps and levelling,
  under its own weights and its own seed, drawn after Balanced's so Balanced
  for a given seed does not change) and the old derived one (Balanced plus the
  variant's sweeps, then levelling, kept because independent runs have lost to
  it before). A candidate is stored only if it fills no fewer places than
  Balanced and has no more overtime or agency assignments; of the acceptable
  ones the one that is a real alternative to Balanced (better on the variant's
  own score by at least 0.005 and at least 5% of pairs different, the same two
  tests as below) wins, even when the other scores marginally better; if both
  are, the lower penalty (a difference under 0.005 keeps the own run); if
  neither is, the lower penalty, the derived one on a tie; if neither is
  acceptable the derived one is stored. The
  scenarios API adds `sameAsBalanced`, worked out from the stored schedules
  (nothing new is stored): true when the variant differs from Balanced in
  fewer than 5% of its (shift, nurse) pairs or is not better on its own goal.
  The page then shows "Same schedule as Balanced: nothing better was found for
  this goal." in place of the coverage sentence and no Apply button (Reject
  stays). The audit entry of each variant records its own seed and which
  candidate was stored, with each candidate's `differsFromBalanced` share.
  (`src/lib/engine/scheduler/runner.ts`, `src/lib/scenarios/variants.ts`,
  `src/app/api/scenarios/route.ts`, `src/app/scenarios/page.tsx`)

- **The weekend sweep ends; the fairness score leaves out weekend-exempt
  staff; levelling breaks ties by name.** `weekendRedistributionSweep` never
  converged: its estimate of the consecutive-weekend change dropped a weekend
  from a nurse's set even when she still worked its other day, which read as
  a large gain in both directions of the same swap, so it took a swap and then
  its reverse until its 500-pass cap, on every run (up to 15 s each; a job on
  the sample took 5 to 45 s, and a "fairness" run came out less even than
  Balanced, with Balanced itself swinging by seed). A weekend now leaves a
  nurse's set only with her last shift in it; phase 1 takes only a swap that
  gives a weekend shift to a nurse holding at least two fewer, for one of her
  weekday shifts; phase 2 must lower the consecutive-weekend penalty; a swap
  must lower the estimate by more than 1e-9. On the sample the sweep ends in
  30 to 50 passes, a job takes about 2 s, and on the same measure the fairness
  penalty of Balanced went from 0.44, 0.43, 0.88 to 0.41, 0.37, 0.36 and of the
  Fairness own run from 0.72, 0.98, 0.91 to 0.36, 0.36, 0.42 (seeds 1 to 3).
  The fairness score (the page shows 1 − score) no longer counts
  weekend-exempt staff, who hold no weekend shifts by design and had put a
  floor of about 0.34 under it, and decides a weekend with `isWeekend`
  instead of the server's local day. Levelling breaks ties between equally
  distant nurses by last name, first name, then id, so a re-imported hospital
  gives the same schedule for the same seed. The streak-repair phase of the
  sweep reads weekdays through the UTC-safe helpers of `lib/date/week.ts`
  (local-time `getDay()` read a Saturday as Friday west of UTC). On the sample,
  Fairness is offered on the Monday start for seeds 1 and 2 (0.22 against 0.29
  and 0.24) and on both other start dates tested; Cost is never offered because
  it has nothing to save. (`src/lib/engine/scheduler/local-search.ts`,
  `runner.ts`, `levelling.ts`, `src/lib/scenarios/variants.ts`)

### Fixed

- **The overtime sweep ends; one 40-hour check for swaps; home units are
  resolved once; charge and supervisor picks follow the order of choice.** On a
  short roster over six weeks every overtime sweep ran to its 500-pass cap: a
  nurse's own two assignments "swapped" into the same schedule and read as a
  gain (so the replacement pass was never reached), and, with that fixed, a swap
  and its reverse both passed the penalty test. `isSwapValid` now refuses a
  pair of one nurse's assignments, and the sweep's swap phase takes a swap only
  when the two nurses' combined hours over 40 fall (one pass on that roster;
  314 of 336 places, 50 of 84 charge shifts and 56 overtime assignments before
  and after). One function, `wouldAddOvertime`, is the 40-hour check of
  `isSwapValid` and of the weekend sweep, and it judges a same-week swap of
  shifts of different length too. `buildContext` resolves each nurse's home unit
  and cross-trained units against the stored unit names, so a nurse stored as
  "med-surg" is home staff of "Med-Surg" with a target, and one whose home unit
  names no stored unit (such as "Float Pool") is float-pool staff. The charge
  and supervisor picks of repair and of construction now take nobody in
  overtime first and then the preferences, like every other place. The
  fair-hours speed bound times its four phases three times and counts the
  fastest. (`src/lib/engine/scheduler/local-search.ts`, `repair.ts`, `greedy.ts`,
  `src/lib/engine/rule-engine.ts`)
- **A better variant is offered however few assignments it changes; one that
  is not better shows Balanced's numbers; charge cover counts as coverage.** The
  5% rule hid a better Fairness schedule on the running app (76% against
  Balanced's 70% under "Same schedule as Balanced", no Apply button). A variant
  is now offered when it is better than Balanced on its own goal by at least
  0.005, and its card says "Changes N of M assignments compared with Balanced.".
  A candidate must also keep at least as many shifts with a valid charge nurse
  and as many ICU/ER shifts with an RN supervisor as Balanced. A variant that is
  not offered stores Balanced's schedule and scores ("No better schedule was
  found for this goal."), so its card shows Balanced's numbers. Rows stored
  before this change go through the same read-time test. Only candidates that
  beat Balanced compete: one that does not never takes the place of one that
  does, even when it changes more pairs. The generate preflight matches unit
  names too, so a nurse stored with home unit "med-surg" counts for a
  "Med-Surg" schedule (`src/app/api/scenarios/generate/route.ts`).
  (`src/lib/scenarios/variants.ts`,
  `src/lib/engine/scheduler/runner.ts`, `understaffed.ts`, `src/app/scenarios/page.tsx`)
- **The audit trail is sorted by time.** The audit API sorted `created_at` as
  text, so an ISO value with a "T" listed above a "YYYY-MM-DD HH:MM:SS" value of
  the same day ("Published" above a later "Generated"). It now sorts by the
  parsed instant, newest first. (`src/app/api/audit/route.ts`)

### Demo

- **The demo sample is sized to its shifts.** 31 staff instead of 39: regular
  contract hours are 110% to 114% of what the grid needs for each role (RN 372
  of 336 hours a week, LVN 192 of 168, CNA 276 of 252), per-diem and agency staff
  are the reserve, and shift preferences and charge-qualified nurses are
  spread so every preference can be met. The sample workbook, its snapshot and
  the demo docs follow. `src/__tests__/integration/fair-hours.test.ts` holds
  the sample to the bounds of the fair-hours design: the grid's mix with no
  violation, agency or overtime; nobody above target; hours within two shifts
  of each other's share inside a role; no per-diem shift a short regular nurse
  could take; shift-type preference; no weekend for the weekend-exempt nurse;
  the short roster fills what it did and no more overtime; and the generator's
  main phases under a second. (`src/lib/demo/sample-hospital.ts`,
  `public/sample-hospital-data.xlsx`)

### Documentation

- **Fair hours: rules specification, guides, decisions, traps and roadmap.**
  `RULES_SPECIFICATION.md` (version 1.9.0; §12 gains the contract definitions,
  the order of choice, the levelling phase, the swap guards and the variants
  rule; the rule count stays 22), `docs/11-generating-schedules.md` and
  `docs/05-scheduling-rules.md` (who gets a place first, what "Same schedule as
  Balanced" means, how to read Hours against contract, generation taking about
  2 seconds, what the Fairness percentage counts), `docs/ARCHITECTURE.md`, `docs/DECISIONS.md` (contract and
  preference as tiers; preference above Level 5 for charge; levelling last;
  variants generated separately; bound 7 counts charge duty as coverage; hours
  count only for a nurse's home unit; dollars will be shown, superseding "hours
  only"), `docs/KNOWN-TRAPS.md` and the roadmap. The fair-hours design's bound 7
  is reworded to the measured, ruled bound. The header comment of
  `src/lib/coverage/scoring.ts` now says hourly rates are not modelled yet.

## [1.13.1] - 2026-11-15

Fixes after the founder's check of the demo.

### Fixed

- **Candidate cards say each thing once, and the weekend number means
  weekends.** On the callout and coverage-request candidate cards a penalty
  note was printed with a green tick (it sat in `reasons`) and then again with
  a cross (the page built its own list). Both rankers now return a second list,
  `cautions`: the shared adjustment's notes go there and `reasons` holds only
  points in the candidate's favour or neutral facts. The pages print `reasons`
  with the tick and `cautions` with the amber cross, and the page-side copies
  of the weekend and consecutive-day lines are gone. The overtime line and the
  red "Not charge nurse qualified" line stay. A coverage request stored before
  this change has no `cautions`; the pages read a missing list as empty. The
  texts drop "(ranked down)" ("Short turnaround: 11h rest before this shift",
  "4 consecutive days already; this would be day 5", "Already scheduled on 3
  weekends this period; this would add another", "Covered 2 extra shifts in the
  last 14 days; rotating the ask"). (`src/lib/coverage/scoring.ts`,
  `src/lib/callout/escalation.ts`, `src/lib/coverage/find-candidates.ts`,
  `src/app/callouts/page.tsx`, `src/app/open-shifts/page.tsx`)
- **"Weekends already worked" counts weekends.** `countWeekendsInSchedulePeriod`
  returned the number of weekend shifts, so one weekend worked on both days
  read as two. It now returns the number of distinct weekends (a Saturday and
  the Sunday after it are one weekend, keyed by the Saturday) on which the
  nurse has a working assignment (not cancelled, called out or swapped), and
  leaves out the weekend that holds the shift being covered. The weekend
  penalty applies only when the shift being covered is itself on a weekend
  (`shiftIsWeekend`); covering a weekday shift is never marked down for weekend
  load. Threshold and size are unchanged (3rd weekend onward, 3 points each,
  capped at 6). (`src/lib/coverage/staff-history.ts`,
  `src/lib/coverage/scoring.ts`)
- **Every warning is a caution, and a fact is shown once.** The coverage-request
  list put "Already covering one callout this week — confirm this is
  acceptable" and the agency placeholder's "Higher cost option" in `reasons`
  (green tick). Both are cautions now; the callout warning is left out when
  "Covered N extra shift(s) in the last 14 days; rotating the ask" is already
  there. In the callout list, "Level N/5 — below called-out nurse (Level M)" and
  "Agency — last resort" are cautions too. (`src/lib/coverage/find-candidates.ts`,
  `src/lib/callout/escalation.ts`)
- **The on-call weekend check reads the day of week in UTC.**
  `checkStaffAvailability` used `parseISO(...).getUTCDay()`, so on a server east
  of UTC a Saturday read as Friday and the monthly on-call weekend limit was
  skipped. It now uses the shared `isWeekend`, `parseUTC` and `addDays` helpers
  from `src/lib/date/week.ts`, including for the month bounds and the
  neighbouring days. (`src/lib/coverage/find-candidates.ts`)
- **Wording fits the unit and the schedule's state; the next-step banner ends
  after publishing; the first import has no delete warning.** The fairness note
  now reads "some are unavoidable when charge, supervision and rest rules limit
  who can work each shift" (it said ICU supervision). The compliance card on the
  schedule page says "Must fix before publishing" for a draft and "Needs cover or
  a fix" once published. The Staff page legend is titled "Competency levels"
  (not "ICU competency levels"). The sidebar footer said "ICU - CAH Texas" for
  every hospital; it now says "Critical Access Hospital". The analytics
  compliance subtitle says "+ N fairness flag(s)" instead of "+ N soft". The
  "Next: review your staff list." banner stayed on every page after publishing
  because `deriveGuide` stayed at the staff-review stage until the manager
  pressed "Staff look good — continue", the only thing that sets that flag, and
  nothing later moved it on. A schedule that exists, was generated or was
  published (or the celebration latch) now counts as staff reviewed, so a
  published schedule reaches the stages with no banner; a manager who really is
  at the staff-review step sees the same banner as before. The opt-in practice
  tutorial keeps its own banners. The import page asks `GET /api/staff` whether
  the database holds any staff; with none, the red "Data Reset" warning and the
  "Yes, Delete and Import" confirmation are not shown and import runs on one
  click (unknown or failed lookup keeps them; helper `shouldWarnDataReset` in
  `src/lib/import/reset-warning.ts`). (`src/lib/onboarding/guide.ts`,
  `src/app/setup/page.tsx`, `src/app/schedule/[id]/page.tsx`,
  `src/components/ui/info-tip.tsx`, `src/components/layout/sidebar.tsx`,
  `src/app/analytics/page.tsx`)
- **Checklist tick, rejected band edits, alias columns, stored times.** The
  dashboard's "Review your staff" step ticked from the Staff page button only;
  it now uses the same test as the guide (`isPastStaffReview`, exported from
  `src/lib/onboarding/guide.ts`), so a schedule that exists, was generated or
  was published counts. Rules -> Census Bands ignored a rejected save (for
  example a fraction in a night field): the form closed and the edit was lost.
  It now stays open and shows the API's error above the table, and the six
  staffing fields take whole numbers (`step=1`, `min=0`). In the Excel import a
  blank `Night LVNs` cell hid a filled `Night LPNs` column (the sheet is read
  with blank cells as ""); the first filled alias now wins, for the night and
  the day staffing columns. SQLite's `CURRENT_TIMESTAMP` default stores UTC text
  with no zone, and `new Date()` read it as local time, so Callouts, the Audit
  Trail, the dashboard's recent activity, entity history, Leave and the
  availability list showed times hours off. `parseDbTime`
  (`src/lib/date/db-time.ts`) reads a zone-less `YYYY-MM-DD HH:MM:SS` as UTC and
  passes anything else to `new Date` unchanged; those pages use it. Stored values
  are unchanged. (`src/app/dashboard/page.tsx`, `src/app/rules/page.tsx`,
  `src/lib/import/parse-excel.ts`, `src/app/callouts/page.tsx`,
  `src/app/audit/page.tsx`, `src/app/leave/page.tsx`,
  `src/app/my/leave/page.tsx`, `src/app/availability/page.tsx`,
  `src/components/ui/entity-history-dialog.tsx`)

### Changed

- **Same license ranks first among equals.** When the place left open belongs
  to a role (the called-out or on-leave nurse's stored role), a candidate with
  that same role gets +6 (`SAME_LICENSE_BONUS`) and the reason "Same license as
  the nurse being replaced"; a candidate with a higher license gets no bonus
  and the neutral reason "RN covering an LVN place". The two reason lines
  appear only when the open place is an LVN or CNA place; for an RN place every
  candidate is an RN and the lines would say nothing (the +6 is unchanged). Six points is below one
  competency level (10) and below the float-over-per-diem gap (10): it
  reorders comparable candidates and never lifts a per-diem above a float
  nurse. A plain unfilled shift has no nurse to replace, so it gets no bonus
  and no reason. Both rankers apply it. This changes coverage-candidate
  ranking only; the schedule generator is untouched.
  (`src/lib/coverage/scoring.ts`, `src/lib/callout/escalation.ts`,
  `src/lib/coverage/find-candidates.ts`)
- **Analytics shows the same issue counts as the schedule page, and its charts
  stay inside their cards.** The "Compliance Rules Broken" and "Fairness Flags"
  numbers were read from the `hardViolations` / `softViolations` lists stored on
  the latest scenario row, which generation never fills, so they were always 0.
  They now come from `evaluateSchedule(scheduleId)` for the selected schedule
  (`hardViolations.length`, `softViolations.length`), the numbers the schedule
  page shows. `LineChart` and `BarChart` were drawn at a fixed pixel width and
  spilled out of a narrow card; the svg now has a `viewBox`, `width="100%"` and
  a `max-width` of its natural width, so it scales down with its card. Nothing
  is drawn outside the viewBox: the line chart's right padding is 40 so the last
  x-axis label fits, and the bar chart shortens names over 14 characters
  (full name on hover) and grows its bottom padding to hold the rotated labels.
  (`src/app/api/analytics/route.ts`, `src/components/ui/line-chart.tsx`,
  `src/components/ui/bar-chart.tsx`)
- **Day and night numbers in the Excel sheet, the import and the grid screens;
  the demo sample staffs 5 by day and 4 by night.** The Census Bands sheet takes
  three optional columns, `Night RNs`, `Night LVNs` (or `Night LPNs`) and
  `Night CNAs`. Blank or missing means the same as day and is stored as null
  (a file with no night columns imports exactly as before); a value must be a
  whole number, 0 or more, or the row gets an error. 0 is kept as 0 (no CNA at
  night). The import writes `required_rns_night`, `required_lpns_night`,
  `required_cnas_night`; the template and the data export carry the three
  columns. Rules → Census Bands shows Day and Night groups of three columns and
  the edit row has three Night fields (blank = same as day); `POST` and `PUT
/api/census-bands` accept `requiredRNsNight`, `requiredLPNsNight`,
  `requiredCNAsNight` (null or "" clears, a missing key keeps the stored value,
  a negative or fractional number is a 400). The Band Thresholds tab on the
  Census page shows day and night side by side; a blank night number shows the
  day number in grey. The demo sample: unit described as "usual census 8 to 12",
  Min Staff Day 3, Min Staff Night 2, and a day grid and a night grid (Normal
  Census: day 2 RN + 1 LVN + 2 CNA, night 2 RN + 1 LVN + 1 CNA; Low Census night
  has no CNA). Three full-time CNAs were added (Renee Foster, Marcus Dunn, Tonya
  Pierce; 39 staff, 12 CNAs) so the generator still fills every shift of a 6-week
  schedule with no agency staff. Need, coverage, the generator and the rules are
  unchanged. (`src/lib/import/parse-excel.ts`, `src/app/api/import/route.ts`,
  `src/app/api/census-bands/route.ts`, `src/app/census/page.tsx`,
  `src/app/rules/page.tsx`, `src/lib/demo/sample-hospital.ts`,
  `public/sample-hospital-data.xlsx`)
- Tests: the weekend-count expectations in `escalation-candidates.test.ts` and
  `find-candidates-fields.test.ts` now count weekends (a Saturday and Sunday are
  1, not 2); `scoring.test.ts` passes `shiftIsWeekend`; new tests cover
  cautions versus reasons, weekday shifts, the distinct-weekend count (also
  against a scratch database) and same-license ranking.
  `sample-workbook.test.ts` now asserts every day shift holds exactly 2 RN +
  1 LVN + 2 CNA and every night shift 2 RN + 1 LVN + 1 CNA (staff counts 39 /
  20 RN / 7 LVN / 12 CNA); new `census-night.test.ts` and `census-bands-api.test.ts`
  cover the night columns and the API.

---

## [1.13.0] - 2026-11-15

Stage 1, part 2: the schedule generator fills shifts by role.

### Changed

- **The generator fills each shift place by place, highest place first.** After
  the charge nurse and the ICU/ER supervisor are placed, it asked only for
  "enough heads", so it could fill an RN place with a CNA and leave the
  Minimum Staff check short. It now reads the shift's need by role
  (`shiftNeed`, including the unit floor), works out which places are still
  short (`computeCoverage`) and fills the highest one first: RN, then LVN, then
  CNA, then any-role. Candidates for a place are active staff who can fill it
  (an RN may cover an LVN or CNA place, never the reverse; an any-role place
  takes anyone, unknown roles included), who pass the hard rules and are not
  held back by the charge look-ahead. For an RN, LVN or CNA place the exact role is preferred, and a
  higher license is used only when no exact-role nurse is free without
  overtime: pools are no overtime with the exact role, no overtime with the
  lowest higher license, overtime with the exact role, overtime with the
  lowest higher license. So a CNA place goes to an RN with no overtime before
  it goes to a CNA who would run into overtime. Any-role places (the unit
  minimum top-up, or shifts with no staffing band) carry no role preference:
  they are filled by the usual scoring, with no-overtime candidates first.
  Charge-protection look-ahead and the charge-distribution preference are
  unchanged. The loop stops when nothing is short, or when the places still
  short have no one who can fill them. A shift is reported understaffed when a
  place is short or a required charge nurse is missing; the entry's `required`
  is the shift's total need, and it gains `shortByRole` (for example
  "1 RN, 1 LVN") and reasons prefixed with the place ("RN: on approved leave",
  "RN: no staff of this role"). No scoring weight was added or changed.
  (`src/lib/engine/scheduler/greedy.ts`, `src/lib/engine/scheduler/types.ts`)
- **The repair pass fixes shortfall by role and can release over-qualified
  cover.** Its last step counted heads, so a CNA could be added to a shift that
  was short an RN. It now reads each shift's need by role and, for each short
  place, highest first, tries Direct (an active person not on the shift who can
  fill the place, preferring one with no license above it, then the least
  loaded). If that fails for an RN or LVN place it tries Release: take a person
  who can fill the place off another shift, only when they pass the hard rules
  for the short shift without that assignment, someone eligible can back-fill
  the other shift, and the other shift's shortfall does not get worse, keeps a
  valid charge nurse if it needs one, and (ICU/ER, staffed) keeps an RN
  Level 4+. The person moves and the back-fill is added together; a charge
  nurse is never released. The charge and supervisor repair steps are
  unchanged. The final understaffed list is rebuilt by role: an entry for every
  shift with a short place (with `shortByRole`), a missing valid charge nurse,
  or a staffed ICU/ER shift with no RN Level 4+ ("no RN Level 4+ supervisor").
  `required` is the shift's total need. Release also refuses to leave the
  other shift with a Level 1 nurse and no Level 5 to precept them. It reuses
  one scheduling state per call and only considers people whose other shift is
  within 7 days (on-call shifts excepted, their limits look back a month), so
  a repair pass stays fast. No scoring weight was added or changed.
  (`src/lib/engine/scheduler/repair.ts`)
- **Local search swaps and overtime replacements never worsen a shift's role
  shortfall.** The improvement phase checked hard rules, charge and
  supervision, but not role mix, so a swap could put a CNA where an RN was
  needed and undo the role-correct fill. A swap between people of different
  roles is now refused when it leaves either shift further short of its need
  by role (`worsensShortfall`), and the overtime sweep's replacement pass
  skips a replacement of a different role that would do the same. Same-role
  moves skip the check. The weekend redistribution sweep inherits the rule
  through `isSwapValid`. No scoring weight was added or changed.
  (`src/lib/engine/scheduler/local-search.ts`)
- **Generator and checker are proven to agree, end to end, with fixed seeds.**
  `runGenerationJob(jobId, scheduleId, opts?)` takes an optional `seed` that
  replaces the clock-derived base seed (everything derived from it is
  unchanged; without `opts` nothing changes, and the generate route is not
  touched). The mixed-roster integration test now generates real 14-day
  schedules on three rosters (enough of every role; no LVNs with spare RNs;
  short of RNs), each with seeds 1, 2 and 3, and asserts that the shifts in
  the job's `warnings` are exactly the shifts with a Minimum Staff, Charge
  Nurse or Level 2 Supervision violation, that full-coverage rosters show
  neither, and that nobody without an RN license sits in an RN place. The
  job's `warnings` entries carry `shortByRole` when present.
  (`src/lib/engine/scheduler/runner.ts`,
  `src/__tests__/integration/mixed-roster-generation.test.ts`)
- **Small fixes from the Plan 1 review.**
  - The scoring incentive for "a Level 4+ when a Level 2 is already on an
    ICU/ER shift" now applies only to someone who can supervise (an RN at
    Level 4+, `canSupervise`), not to an LVN or CNA at Level 4+. Same
    coefficient (0.6) and same weight (`skillMix`); it is a penalty-point
    reduction in `softPenalty`, which runs exactly as often as before; no
    guard other than the role condition changed, and no weight was added.
    (`src/lib/engine/scheduler/scoring.ts`)
  - Applying a saved scenario stores the charge flag only for someone who can
    be charge now (`canBeCharge`), so a qualification removed after the
    scenario was saved is not brought back by applying it.
    (`src/app/api/scenarios/[id]/route.ts`)
  - The audit staffing sentence loses a "N short of requirement" branch that
    could not run: when no role is short, people working is never below the
    places needed. (`src/lib/audit/staffing-context.ts`)
  - Tests: the `makeNeed` test helper marks a need as typed when any RN, LVN
    or CNA place exists (it used to key on there being no any-role places);
    the job `warnings` column type names `shortByRole` and `variant`, so the
    mixed-roster test no longer casts it; and the same seed is shown to give
    the same Balanced schedule.
- **The screens name the role that is short.** On the Schedule Variants page
  each unfilled shift reads, for example, "short 1 RN" or "short 1 RN, 1 LVN"
  (the job warning's `shortByRole`), followed by the reasons as before; a
  warning without `shortByRole` keeps the "assigned/required filled" form. On
  the Schedule page, when Publish is locked and a Minimum Staff Per Shift
  issue is among the compliance issues, one extra line under "N compliance
  issues — fix first" says what to do: assign a nurse of that role, a per-diem
  or agency nurse, or a higher license to cover. Documentation updated.
  (`src/app/scenarios/page.tsx`, `src/app/schedule/[id]/page.tsx`,
  `docs/09-using-the-app.md`)
- **The sample workbook is a Texas-style Med-Surg hospital that the generator
  can fully staff, built from code.** `GET /api/import` with an empty database
  used to serve an under-staffed 12-bed ICU with fixed dates in early 2026, so
  a demo showed unfilled shifts and its leave never touched a schedule made
  today. It now serves a 21-bed Medical-Surgical and Swing Bed hospital (one
  unit, Med-Surg; four census bands with 6:1 ratio; 36 staff: 20 RNs, 7 LVNs
  and 9 CNAs across full-time, part-time, float, per-diem and agency; the two
  demo logins James Wilson and Olivia Bennett kept), built by
  `buildSampleWorkbook(today)` with leave (two approved, two pending) and the
  standard holidays for this year and next placed relative to the day of the
  download. A 6-week schedule generated from it, for seeds 1, 2 and 3, has no
  Minimum Staff, Charge Nurse or Level 2 Supervision violation, no job warning
  and no agency shift; a test holds it to that, checks that callout candidates
  exist, and checks that the committed snapshot's Staff sheet matches the code.
  `public/sample-hospital-data.xlsx` is now a regenerated snapshot
  (`npx tsx scripts/build-sample-workbook.ts`); the old ICU workbook is kept
  as the test fixture `src/__tests__/fixtures/icu-sample-v1.11.xlsx`, and a
  test shows that, on it, the generator's warnings and the checker's
  violations name the same shifts. The Staff list column and the staff detail
  dialog now say "Level" instead of "ICU Level". The pending LVN vacation is
  eight days long (20 to 27 days out) so that approving it in a demo always
  finds her scheduled shifts and creates coverage requests with candidates;
  the demo's reset-epoch file is git-ignored. Documentation updated.
  (`src/lib/demo/sample-hospital.ts`, `scripts/build-sample-workbook.ts`,
  `src/app/api/import/route.ts`, `src/components/staff/staff-table.tsx`,
  `src/components/staff/staff-detail-dialog.tsx`, `docs/DEMO-SETUP.md`,
  `docs/09-using-the-app.md`)
- **Final review fixes: the replacement pass skips inactive staff, and the
  unfilled list is described once, from the final schedule.** The overtime
  replacement pass looped over every staff row, so a deactivated nurse (zero
  hours, passes the hard rules) could be picked; it now skips inactive staff.
  The list of unfilled shifts was written by repair with one fixed text and
  then returned unchanged after local search and the sweeps, so a role label
  could be stale, and the Fair and Cost variants reused Balanced's list. One
  function, `describeUnderstaffed`, now builds it from the final assignments of
  each variant, with role-prefixed reasons ("RN: no staff of this role", "RN:
  no more staff of this role available", the hard-rule reasons, or "RN: no
  eligible staff found"); repair's one-size "genuine shortage" reason is gone.
  The sample-workbook test also runs a
  Wednesday today with the schedule three days later and a mid-December today.
  (`src/lib/engine/scheduler/understaffed.ts`, `greedy.ts`, `repair.ts`,
  `index.ts`, `runner.ts`, `local-search.ts`)
- **Documentation for the generator by role.** `RULES_SPECIFICATION.md`
  (version 1.8.0: the fill order and candidate tiers, repair by role with
  Direct and Release, the swap and replacement guard), the guides
  `docs/05-scheduling-rules.md` and `docs/11-generating-schedules.md` (the
  generator fills by role, "covered by a higher license", what a named
  shortfall means and what to do), `docs/ARCHITECTURE.md`,
  `docs/DECISIONS.md` (role preference as a tier; release needs a back-fill;
  demo workbook built from code; any-role places), `docs/KNOWN-TRAPS.md`,
  `CLAUDE.md` (version line) and the MOSAIC note in
  `docs/superpowers/plans/2026-06-13-PROJECT-OPTIMUS-cpsat-engine.md`.

## [1.12.0] - 2026-11-14

Stage 1, part 1: one calculation of how many staff each shift needs.

### Fixed

- **Staffing need is computed once, by role, for every shift.** The schedule
  generator now fills the same headcount the staffing check counts. LVNs are
  counted (the old override used RNs + CNAs only), on-call shifts no longer
  inherit the grid total of their census band (a one-person on-call shift
  asked for 3), and a shift with no band chosen matches bands of its own unit
  only (it could pick up another unit's band by colour). Bands gain optional
  night numbers (`required_rns_night`, `required_lpns_night`,
  `required_cnas_night`; empty = same as day); nothing in the UI sets them yet.
  (`src/lib/staffing/need.ts`, `src/lib/engine/rule-engine.ts`,
  `src/lib/engine/rules/types.ts`, `src/db/schema.ts`; production picks up
  the three new columns through `drizzle-kit push`, no migration file)
- **"Minimum Staff Per Shift" checks coverage by role.** It counted heads, so
  a shift with the right number of people but no second RN passed. It now
  reads the shift's need by role and reports what is missing, for example
  "short 1 RN — needs 2 RN, 1 LVN, 1 CNA; has 1 RN, 1 LVN, 2 CNA". An RN may
  cover an LVN or CNA place, never the other way round. Shifts that do not
  count toward staffing are skipped. The patient-ratio rule now picks its
  census band from the shift's own unit only.
  (`src/lib/engine/rules/min-staff.ts`, `src/lib/engine/rules/patient-ratio.ts`)
- **Charge nurse and the ICU/ER Level 4+ supervisor must be RNs.** Neither
  rule looked at role, so an LVN or CNA with a high competency level could be
  marked charge, or count as the supervisor a Level 2 nurse needs on an ICU/ER
  shift. Both now require an RN, in the checker and in the schedule generator
  (charge pass, ICU/ER supervisor pass, charge look-ahead, and the repair
  step), so the two agree. **Existing schedules that have an LVN or CNA marked
  as charge will now show a charge-nurse violation; this is intended.** The
  Level 1 preceptor rule and the "Level 2+ to work ICU/ER" rule are unchanged.
  The definition lives in one place, `canBeCharge` and `canSupervise`
  (`src/lib/staffing/qualifications.ts`), and is also applied to the
  generator's local-search passes (swap guards and the overtime replacement
  pass, which previously let an LVN or CNA take a charge slot or replace the
  only RN supervisor), the manual assignment dialog ("Assign as Charge"),
  the shift-swap validator (both its charge check and its "Level 2 needs a
  Level 4+ supervisor" check, which now sees each coworker's role), the
  coverage-candidate lists and the callout replacement list for a charge
  vacancy. Local-search swaps now keep an RN Level 4+ on every ICU/ER shift
  whether or not a Level 2 is on it.
  (`src/lib/staffing/qualifications.ts`, `src/lib/engine/rules/charge-nurse.ts`,
  `src/lib/engine/rules/competency-pairing.ts`,
  `src/lib/engine/scheduler/eligibility.ts`,
  `src/lib/engine/scheduler/greedy.ts`, `src/lib/engine/scheduler/repair.ts`,
  `src/lib/engine/scheduler/local-search.ts`, `src/lib/swap/validate-swap.ts`,
  `src/lib/coverage/find-candidates.ts`, `src/lib/callout/escalation.ts`,
  `src/app/api/swap-requests/[id]/route.ts`,
  `src/app/api/swap-requests/[id]/validate/route.ts`,
  `src/app/api/shifts/[id]/eligible-staff/route.ts`,
  `src/components/schedule/assignment-dialog.tsx`)
- **Schedule page, dashboard, analytics, audit trail, scores and the Excel
  export read the same need and coverage.** Each had its own copy of "how many
  staff does this shift need", and the copies disagreed: the schedule page and
  dashboard counted RNs + CNAs only (LVNs missed), applied the unit floor in
  one place and not the other, and counted heads, so a shift with three CNAs
  and no RN looked full. They now call the one calculation, so the dashboard's
  "understaffed", the analytics "unfilled shifts" and the Minimum Staff
  violation list the same shifts. **Dashboard and analytics numbers will move:**
  fill rate is now places filled by the right kind of person over places
  needed (an RN place held by a CNA is not filled, an extra CNA does not make
  up for a missing RN), and shifts that do not count toward staffing
  (on-call) are left out of fill rate and the understaffed, overstaffed and
  unfilled counts. A shift is overstaffed only when every place is filled and
  someone is left over. The schedule page payload gains `need`, `coverage` and
  `coverageLine` per shift ("RN 1/2 · LVN 0/1 · CNA 1/1") and
  `requiredStaffCount` is now the shift's total need; the dashboard gains
  `filledSlots`. The two coverage scores (generator variants and the saved
  schedule score) count filled places the same way. The audit staffing
  snapshot gains `shortByRole` (for example "1 RN, 1 LVN"); its `required`,
  `assigned` and `delta` keep their meaning, with `assigned` counting working
  people only. The Excel export adds the coverage line to each shift cell. The
  old `src/lib/analytics/effective-required.ts` is deleted.
  (`src/lib/staffing/load.ts`, `src/app/api/schedules/[id]/route.ts`,
  `src/app/api/schedules/[id]/export/route.ts`, `src/app/api/dashboard/route.ts`,
  `src/app/api/analytics/route.ts`, `src/lib/audit/staffing-context.ts`,
  `src/lib/engine/scheduler/runner.ts`, `src/lib/scoring/scorer.ts`)
- **Shift cells, the assignment dialog and the Fill Rate cards show coverage by
  role.** They compared a plain headcount to the shift's total need, so a
  shift with the right number of people but no second RN looked full. The
  schedule grid cell and the dialog header now show the server's coverage line
  ("RN 1/2 · LVN 1/1 · CNA 1/1"), and when a place is open they add "Short 1
  RN" in red. A shift is full only when nothing is short. The blue "excess"
  badge and the flex-home panel now appear only when nothing is short and
  someone is left over, counted from the server's surplus. A grey note
  "n place(s) covered by a higher license" shows when a higher license fills a
  lower place. The Fill Rate card on the schedule page is places filled over
  places needed ("38/42 places filled"), leaving out on-call shifts, and the
  dashboard Fill Rate card reads `filledSlots` the same way. Screens fall back
  to the old "n/required staff" text if an older payload has no coverage.
  (`src/components/schedule/schedule-grid.tsx`,
  `src/components/schedule/assignment-dialog.tsx`,
  `src/app/schedule/[id]/page.tsx`, `src/app/dashboard/page.tsx`)
- **LVN wording throughout; the import accepts LVN or LPN.** Texas says LVN
  for the license other states call LPN. Every role shown on screen or
  written to an export now reads "LVN" (set `NEXT_PUBLIC_VOCATIONAL_NURSE_LABEL=LPN`
  to show LPN instead): staff list, form and detail, the assignment dialog,
  callouts, open shifts, swaps, "Required LVNs" on the census and rules pages,
  the schedule export and the data export, and the swap role-mismatch message.
  The stored value stays `LPN`, so nothing in the database, the API fields
  (`requiredLPNs`) or the rules changes. In the Excel import the Role column
  takes RN, LPN, LVN or CNA in any case (LVN is stored as LPN), the Census
  Bands sheet may be headed "Required LVNs" or "Required LPNs", and the
  template and the data export use LVN, so an export imports again cleanly.
  An unknown role reads `Invalid Role "Tech". Must be RN, LVN, or CNA`.
  (`src/lib/import/parse-excel.ts`, `src/app/api/import/route.ts`,
  `src/app/api/schedules/[id]/export/route.ts`,
  `src/app/api/swap-requests/[id]/route.ts`, `src/components/staff/`,
  `src/components/schedule/assignment-dialog.tsx`, `src/app/census/page.tsx`,
  `src/app/rules/page.tsx`, `src/app/callouts/page.tsx`,
  `src/app/open-shifts/page.tsx`, `src/app/swaps/page.tsx`,
  `src/app/my/swaps/page.tsx`)
- **Final-review fixes: role shortfalls are reported honestly, and the charge
  flag is only stored for someone who can be charge.** (1) The Schedule
  Variants cards said "Full coverage achieved." whenever the generator's
  headcount list was empty, even when shifts were short an RN. Each card now
  counts the shifts short of a required role from the same need and coverage
  the score uses and says "N shift(s) short of a required role."; the Balanced
  audit line says "N shifts short of a required role" and its `newState` gains
  `shortShifts` and `shortPlaces` (the Fair and Cost entries gain
  `shortShifts`; `understaffedCount` is unchanged). (2) The audit staffing note
  now reads "(short 1 RN, 1 LVN)" whenever a role is short, instead of
  "staffing matches requirement" or "excess staff". (3) Manual assignment,
  callout fill and open-shift approve/fill store the charge flag only when the
  person can be charge (RN, charge-qualified, Level 4+); manual assignment
  demotes the shift's existing charge only when the new person will hold the
  flag. (4) Repair no longer takes the only RN Level 4+ out of an ICU/ER shift
  that still has staff, whether or not a Level 2 is on it. (5) Both coverage
  scores (generator variants and saved schedule score) leave shifts that do not
  count toward staffing out of the staff-fill part, like every other reader.
  (6) The swap role-mismatch message no longer says "a LVN" or "an CNA", and the
  unused `src/lib/engine/census-calculator.ts` is deleted.
  (`src/lib/engine/scheduler/runner.ts`, `src/lib/audit/staffing-context.ts`,
  `src/app/api/schedules/[id]/assignments/route.ts`,
  `src/app/api/callouts/[id]/route.ts`, `src/app/api/open-shifts/[id]/route.ts`,
  `src/lib/engine/scheduler/repair.ts`, `src/lib/scoring/scorer.ts`,
  `src/app/api/swap-requests/[id]/route.ts`)

### Documentation

- **Rules specification, user guides, decision log and known-traps updated to
  match.** `RULES_SPECIFICATION.md` is now version 1.7.0 (§1.1 roles and the LVN
  label, §3.1 need by role and covering order, §3.2 charge must be an RN, §3.3
  band by unit, §3.8 supervisor must be an RN, §6 LVNs counted and optional night
  numbers, §7 charge replacement candidates, §12 the generator still fills by
  headcount, not by role). The nurse-manager guides `docs/05-scheduling-rules.md`,
  `docs/08-configuration.md`, `docs/09-using-the-app.md` and
  `docs/11-generating-schedules.md` explain "Short 1 RN", that a higher license
  can cover a lower place, that the unit minimum is a floor, and, plainly, that
  generated schedules can show role shortfalls and Publish stays locked until
  they are fixed by hand (the generator fills by role in the next update).
  `docs/DECISIONS.md` gains four 2026-11 entries (foundations before solver,
  coverage derived rather than stored, charge and supervisor are RNs, LVN is a
  label), `docs/KNOWN-TRAPS.md` six traps, `docs/ARCHITECTURE.md` a "Staffing
  need and coverage" section, `CLAUDE.md` the version, the three business-rule
  lines and `src/lib/staffing/` in the structure tree, and the MOSAIC section of
  `docs/superpowers/plans/2026-06-13-PROJECT-OPTIMUS-cpsat-engine.md` a note that
  Stage 1 delivers it standalone.
  The final-review corrections: the acuity extras apply only to a shift with no
  band (§2.3), the role wording of the Minimum Staff message (§3.1), the stored
  charge flag (§3.2), callout versus open-shift charge candidates (§7.1), no
  screen yet for night numbers (`docs/05`), the Required RNs / LVNs / CNAs
  defaults on import (`docs/09`), red borders and plain-count messages
  (`docs/11`), the new "N shift(s) short of a required role" card text, and two
  new known traps (`NEXT_PUBLIC_VOCATIONAL_NURSE_LABEL` at build and run time;
  `npm run dev` needs `npm run db:push` once after pulling v1.12.0).

## [1.11.2] - 2026-10-16

Closes the gap left open by 1.11.1: the yearly holiday counts now also follow
day-to-day changes, not just regeneration and draft switching.

### Fixed

- **Holiday credit moves when a holiday shift changes hands.** After a
  schedule is chosen, six actions change who works a shift, and none of them
  updated `staff_holiday_assignment`. So if two nurses swapped Christmas, the
  original nurse kept the Christmas credit and the nurse who actually worked it
  got none; the next schedule's "Holiday Fairness (Annual)" then steered
  holidays the wrong way. Each action now re-syncs the holiday rows for the
  affected shift inside its own transaction, using the same
  `syncScheduleHolidayRows()` that regeneration uses (via a new
  `syncHolidayRowsForShifts()`, which does nothing unless a shift falls on an
  active holiday):
  - logging a callout (the called-out nurse loses the credit),
  - filling a callout (the replacement gains it),
  - filling or approving a coverage request,
  - approving a directed swap (credit follows the shift) or an open swap,
  - approving leave that cancels holiday assignments,
  - tearing down practice-mode examples (replacements removed, originals
    restored).
- **Removing one half of Christmas no longer wipes the Christmas credit.**
  The manual remove path deleted the nurse's "Christmas" row by name, even if
  she still worked the other day (Eve vs Day). The manual add and remove paths
  now use the same re-sync, which recomputes from what is left.
  (`src/lib/holidays/holiday-tracking.ts`, `src/app/api/callouts/route.ts`,
  `src/app/api/callouts/[id]/route.ts`, `src/app/api/open-shifts/[id]/route.ts`,
  `src/app/api/swap-requests/[id]/route.ts`, `src/app/api/staff-leave/[id]/route.ts`,
  `src/app/api/practice-examples/route.ts`,
  `src/app/api/schedules/[id]/assignments/route.ts`)

### Tests

- 6 new (785 total), driving the real routes on a scratch database: callout
  log then fill, coverage fill, directed swap, open swap, leave approval, and
  manual add/remove across Christmas Eve and Day. All six fail on 1.11.1 and
  pass now; expected rows are computed with raw SQL from the assignment table,
  independent of the code under test.

### Docs

- `RULES_SPECIFICATION.md` 1.6.20 (§4.4), `docs/05-scheduling-rules.md`,
  `docs/KNOWN-TRAPS.md` (rule now covers every action that changes who works a
  shift).

## [1.11.1] - 2026-10-16

Three holiday bugs found by a read-only code review on 2026-10-15.

### Fixed

- **"Add Standard Holidays" puts floating holidays on the right date.** The
  button used fixed approximate days ("Thanksgiving: Nov 28, 4th Thursday
  approx"), so MLK Day, Presidents' Day, Memorial Day, Labor Day and
  Thanksgiving were all wrong for 2026 (e.g. Thanksgiving landed on Saturday
  Nov 28 instead of Thursday Nov 26). Each is now computed per year by rule.
  Dates were also built as local midnight converted to UTC, which put every
  holiday one day early in a browser east of UTC (the founder's UTC+5:30
  machine); they are now date-only YYYY-MM-DD strings built with UTC
  arithmetic. The holidays API derives `year` from the date string instead of
  `new Date(date).getFullYear()` (a year early for Jan 1 on hosts west of
  UTC). Holidays already added with the old button are not changed — check
  them on /settings/holidays.
  (`src/lib/holidays/standard-holidays.ts` new, `src/app/settings/holidays/page.tsx`,
  `src/app/api/holidays/route.ts`, `src/app/api/holidays/[id]/route.ts`)
- **Yearly holiday counts follow the chosen schedule.** Regenerating a
  schedule deleted its assignments but kept its `staff_holiday_assignment`
  rows, and the unique (nurse, holiday, year) index then silently kept the
  old owner; applying the Fairness or Cost draft never touched those rows at
  all. "Holiday Fairness (Annual)" could therefore credit a nurse with a
  holiday the posted schedule gave to someone else. A new
  `syncScheduleHolidayRows()` rewrites a schedule's rows from its live
  assignments; it runs when generation clears the schedule, after the
  Balanced draft is written, and inside the scenario-apply transaction.
  Existing bad rows: run `scripts/repair-holiday-assignments.ts` (dry run by
  default, `--apply` to write, idempotent, `DATABASE_PATH` required).
  (`src/lib/holidays/holiday-tracking.ts` new, `src/lib/engine/scheduler/runner.ts`,
  `src/app/api/scenarios/[id]/route.ts`, `scripts/repair-holiday-assignments.ts` new)

### Removed

- **"Holiday Shifts Required" is gone from the Units settings page.** No rule
  reads `unit.holidayShiftsRequired`, so managers were shown a setting that
  did nothing. The DB column stays (no migration), as does the Excel Units
  sheet column. (`src/app/settings/units/page.tsx`)

### Tests

- 18 new (779 total): standard-holiday dates for every holiday in 2026 and
  2027, weekday checks 2024-2035, identical output under five timezones
  including TZ=Asia/Kolkata; holiday ledger after regeneration and after
  applying a different draft (scratch DB, real runner and apply route, both
  fail on the pre-fix code), Christmas split across two schedules, and repair
  plan idempotence.

## [1.11.0] - 2026-09-13

Both changes come from the 2026-09-11 demo to a prospect hospital's CNO,
where the founder spotted two gaps live.

### Added

- **Urgent callouts now reach the nurses who could cover them.** When
  approved leave lands inside the unit's callout threshold (default 7 days),
  the system creates a callout for the manager to escalate — and until now
  told NO nurse. Only the open-shift path (beyond the threshold) posted a
  notification, which is why James Wilson never heard that a night charge
  shift 6 days out was vacant. Now a callout with at least one full day to
  go also sends a `callout_posted` notice ("Urgent: shift needs coverage …
  Tell your manager if you can cover it") to every rule-eligible nurse, same
  eligibility filter as the open-shift board, agency placeholders and the
  nurse going on leave excluded. Same-day and past-dated callouts stay
  silent: with hours left the manager is on the phone and a board
  notification is noise. The callout record and escalation chain are
  unchanged. (`src/app/api/staff-leave/[id]/route.ts`,
  `src/lib/notifications/notify.ts`)
- **Post-publish amendments replace "unpublish first".** A published
  schedule is the version of record nurses have seen; once seen,
  unpublishing has no real-world meaning, and a one-person change is an
  amendment, not a new schedule. Adding or removing an assignment on a
  published schedule is now allowed, but:
  - the manager must give a reason (a dialog asks for it; the API returns
    400 without one),
  - the change is logged against the SCHEDULE as `post_publish_amendment`
    with the reason as justification, alongside the usual assignment entry,
  - only the affected nurse is notified (`assignment_amended`: "You were
    added to / removed from a published shift … Reason: …") — the rest of
    the unit does not get a second "new schedule" alert,
  - the schedule header shows an amber **Amended ×N** badge backed by those
    audit rows.
    Unpublish still exists for wholesale rework (regeneration), but now needs
    a reason too and is logged as its own `unpublished` action instead of a
    generic "updated". The Unpublish dialog steers a one-person change back to
    editing the shift. Previously both routes returned HTTP 409 and the only
    path was unpublish → edit → re-publish, which re-alerted every nurse (29
    in the demo) and reset the publish timestamp.
    (`src/app/api/schedules/[id]/assignments/route.ts`,
    `src/app/api/schedules/[id]/route.ts`, `src/app/schedule/[id]/page.tsx`,
    new `src/components/schedule/change-reason-dialog.tsx`, audit label maps)

### Changed

- Audit action enum gains `post_publish_amendment` and `unpublished`;
  notification type enum gains `callout_posted` and `assignment_amended`
  (TypeScript-level enums on text columns — no migration needed).
- Audit page filter and entity-history dialog label both new actions.

### Tests

- 14 new (761 total): callout notification at +4 days / same day / beyond
  threshold; amendment reason required (POST/DELETE, whitespace), amendment
  logged against the schedule and notifies exactly one nurse, draft path
  unchanged; unpublish reason required and `unpublished` audit row; the two
  new composers. `assignments-published-guard.test.ts` is renamed
  `assignments-published-amendment.test.ts`.

### Docs

- `RULES_SPECIFICATION.md` 1.6.18 (§7.1 callout notification, §12.8 published
  schedule amendments), `docs/09-using-the-app.md`, `docs/10-glossary.md`,
  `docs/DECISIONS.md`, `docs/KNOWN-TRAPS.md`.

## [1.10.3] - 2026-08-31

### Fixed

- **Schedule expiry is now loud, not silent** (founder root-caused the live
  incident: the published period ran Aug 17-30, and on the 31st everything
  reading "the published schedule" went dark with no explanation). The
  dashboard's ending-soon alert only fired 0-7 days BEFORE the end — the day
  after, it vanished. The dashboard API now reports `scheduleEnded` when the
  most recent period is over with nothing following, and the dashboard shows
  an urgent alert: "No schedule covers today — the last one ended {date}.
  Create and publish the next period."
- **Practice mode names the ended schedule.** When the latest published
  schedule's end date is in the past, the message now says "Your published
  schedule ended on {date}, so no schedule covers today" instead of the
  generic no-shifts-in-14-days wording.

### Tests

- 4 new (747 total): dashboard coverage states (ended / ending-soon / quiet,
  scratch-DB) and the ended-schedule practice-mode message.

## [1.10.2] - 2026-08-31

### Fixed

- **Every dialog now scrolls when taller than the viewport** (founder demo
  review: the per-diem availability dialog's Save button was unreachable).
  Root cause: the base `DialogContent` had no max-height/overflow — seven
  dialogs had already patched this individually, and each new dialog
  regressed. The cap now lives in the base component
  (`max-h-[calc(100dvh-4rem)] overflow-y-auto`), so no dialog can regress
  this way again.
- **Publishing an empty schedule is now blocked** (HTTP 422: "Generate
  drafts and apply one before publishing"). The compliance gate could not
  catch it — an empty schedule has no violations — and a published-but-empty
  schedule starves everything that reads the published schedule (swap
  dialog, callout escalation, practice mode). This is how the demo got into
  the state the founder reported.
- **Practice mode tells the truth about what is missing.** A manager who had
  just published was still told to "publish a schedule first". The
  precondition check now distinguishes: no published schedule at all / a
  published schedule with no shifts in the next 14 days / a specific missing
  ingredient (named in the message). Candidate windows also follow the 7-day
  callout threshold instead of arbitrary narrower ones: short-notice example
  2-6 days out (was 3-6), planned-leave example 8-14 (was 10-14).
- **Swap dialog explains empty assignment lists.** Picking a per-diem nurse
  now says they have no rotation shifts to swap (they pick up open shifts);
  other staff get a pointer to check that a published schedule covers the
  coming weeks.

### Tests

- 8 new (743 total): empty-publish guard (4, mock pattern) and
  practice-examples preconditions/windows (4, scratch-DB pattern).

## [1.10.1] - 2026-08-15

### Fixed

- **Recommendations now react to callouts, leave, and swaps everywhere**
  (founder fluidity review — the "James Wilson" scenario). A nurse's weekly
  hours, OT projection, rest checks, weekend-fairness count, and
  consecutive-day streak now count ONLY shifts they will actually work:
  called_out, leave-cancelled, and swapped-away assignments free the hours in
  every computation. Previously the open-shift ranker still counted
  called-out hours (phantom OT), fairness counts treated called-out days as
  worked, and swapped-away hours counted against the original nurse in
  every surface except the swap flow itself. Also new: calling out of any
  shift on a date makes the nurse ineligible for EVERY shift that date, in
  both rankers, with the reason shown ("Called out of a shift this day") —
  and swapped rows no longer inflate dashboard/audit assigned-counts or
  analytics hours. 13 call sites aligned; 7 new scratch-DB tests pin the
  scenario end to end.

---

## [1.10.0] - 2026-08-15

### Changed

- **Smarter "best pick" in callouts and open shifts** (founder direction).
  New shared scoring module (`src/lib/coverage/scoring.ts`) both rankers use,
  so they can never disagree about what "better" means:
  - **PRN gap fixed:** the callout escalation list now respects submitted PRN
    availability — a per-diem nurse who did not offer the date shows as
    ineligible with the reason, matching generation and open-shift behavior
    (previously it could rank them #1 and even claimed "available on this
    date" without checking).
  - **Fatigue ranks down (with visible reasons):** short turnaround (10-12h
    rest) −8, consecutive days from day 4 (−5/day, cap −15), 3rd+ weekend
    this period (−3, cap −6). Penalties are tie-breaker sized — they reorder
    comparable nurses, never promote an under-qualified one.
  - **Fairness rotation:** covering a callout or filling an open shift in the
    last 14 days ranks a nurse down (−6 each, cap −12, reason shown:
    "rotating the ask") — spreads extra shifts instead of burning out the
    reliable one.
  - **Cheapest overtime first:** within the OT tier (straight-time still
    always sorts first), fewer projected OT hours ranks higher — 4h of OT
    beats 12h. No hourly rates modeled (policy): cost = OT hours.

### Fixed

- **Nurse calendar: leave-released shifts now read as released.** An
  assignment cancelled by approved leave renders red + struck through (same
  treatment as a callout) next to the green leave chip, instead of a normal
  dark chip that looked still-owned. Tapping it shows "You're released from
  this shift" instead of offering the request form again.

---

## [1.9.0] - 2026-08-15

### Added

- **Nurse open-shift board ("raise a hand").** When approved leave or an
  approved open swap creates an open shift, every RULE-ELIGIBLE nurse (full
  engine eligibility, not the manager's top-3) gets an in-app notification
  and sees the shift under "Open shifts you can pick up" on their portal,
  with an "I'm interested" button. Interest is never assignment: the manager
  sees volunteered nurses in the existing /open-shifts approve dialog —
  tagged "Volunteered", with "Also recommended" when they overlap the top-3 —
  and confirms through the same validated approve flow. Cards show a
  "🖐 N volunteered" badge. Hands are audit-logged (raise + withdraw),
  re-validated server-side at raise time, deduplicated, and blocked for the
  nurse whose own absence created the vacancy. Open-swap coverage requests
  now also store top-3 recommendations at creation.

---

## [1.8.0] - 2026-08-15

### Changed

- **Nurse absence flow — no more manager bypass.** Tapping a shift in the
  nurse portal now always submits a TIME-OFF REQUEST to the manager's Leave
  queue (any date, urgent copy when the shift is within 7 days). Nothing a
  nurse taps writes a callout or flips an assignment directly; on approval
  the server creates the urgent callout or open shift exactly as before.
  `POST /api/callouts` now rejects nurse-role callers (403) — logging a
  callout is a manager action. Nurses can withdraw their own still-pending
  requests (new guard: own + pending only), and a shift already covered by a
  pending request says so instead of offering the form again.

### Fixed

- **Pages can no longer hang on "Loading..." forever.** All initial data
  loads go through a shared `fetchJson` helper (15s timeout, one retry on
  5xx/network error) and render a visible error + Try again button on
  failure — previously one transient 502 during a deploy stranded the page
  (hit live on /staff, 2026-08-15).
- **Stale tabs self-heal after deploys.** A global listener detects
  chunk-load failures (the "every click silently dead until hard refresh"
  state) and reloads the page once, guarded against loops.

### Added

- **Weekend-exempt soft rule** (product decision: soft for now, may become hard later).
  Previously `weekendExempt` only exempted staff from the weekend quota — the generator
  would still freely schedule them on weekends with no signal anywhere. Now:
  (1) the scheduler applies a deterrent penalty (`preference × 1.5`) when considering an
  exempt nurse for a weekend slot, making them the last resort while still allowing
  coverage of a critically short shift; (2) a new `weekend-exempt` soft evaluator surfaces
  any such assignment in the violations panel so the manager can judge it. The rule row is
  seeded for new installs (weight 4.0); EXISTING databases need the rule added once via
  the Rules UI (evaluator id: `weekend-exempt`) or a re-import.

### Fixed

- **Remaining local-time date math in scoring.ts** (missed by the v1.7.23 sweep): weekend
  detection (`getDay`), Saturday anchoring, and the consecutive-weekend streak walk now
  use the shared UTC helpers — on a server west of UTC these misidentified which day is a
  weekend, silently disabling weekend-equity scoring.

### Files Modified

- `src/lib/engine/rules/weekend-exempt.ts` — new soft evaluator
- `src/lib/engine/rules/index.ts` — registered
- `src/lib/engine/scheduler/scoring.ts` — weekend-exempt deterrent; UTC-safe weekend math
- `src/app/api/import/route.ts`, `src/db/seed.ts` — default rule row
- `src/__tests__/rules/weekend-exempt.test.ts` — new
- `src/__tests__/scheduler/scoring.test.ts` — deterrent tests; exempt expectation updated

---

## [1.7.25] - 2026-06-12

### Fixed

- **Leave approval now voids pending swaps on cancelled assignments.** Approving leave
  cancels the nurse's assignments, but pending swap requests still referenced those
  assignment IDs — approving one later mutated a dead assignment and both nurses silently
  vanished from the grid. Leave approval now auto-denies such swaps (with reason and
  `swap_denied` audit event). Combined with v1.7.24's stale-assignment guard, this closes
  the leave↔swap interaction gap from both sides.

- **Leave double-approval race.** Two rapid approval requests (double-click, retry) could
  both pass the side-effect guard and create duplicate coverage requests — two replacements
  hired for one vacancy. The leave UPDATE now carries an optimistic lock
  (`WHERE status = <status we read>`); the loser gets 409.

- **Stuck generation jobs permanently blocked regeneration.** If the process died mid-job,
  the `generation_job` row stayed `running` forever and every new generate request got 409
  — unrecoverable without manual DB surgery. Jobs stuck in pending/running for >10 minutes
  are now reclaimed (marked failed) at the next generate request.

- **Multi-step writes made atomic.** Swap approval (two assignment updates), callout fill
  (callout + original assignment + replacement + audits), open-shift approve/fill, and each
  leave-approval coverage action now run inside `db.transaction()` — a crash mid-sequence
  previously left half-applied state (e.g. callout marked "filled" with no replacement
  assignment). The callout UNIQUE-constraint tolerance (v1.4.31 invariant) is preserved:
  the inner try/catch keeps the transaction alive. Candidate search runs before the
  transaction (async work can't run inside better-sqlite3's synchronous transactions).

- **PRN availability deletion guard + audit.** Deleting a PRN availability record while the
  nurse had active assignments on submitted dates orphaned those assignments (the
  PRN-availability hard rule would flag them) and removed the nurse from coverage candidate
  lists. DELETE now returns 409 while active assignments exist on submitted dates, and the
  deletion is audit-logged (previously it wasn't — violating the audit-everything
  convention).

- **FK pragma hardening in the generation runner.** `foreign_keys = OFF` is now restored in
  a `finally` block (a throw between the pragmas previously left FK enforcement off for the
  connection's lifetime), and the two deletes it protects run in one transaction.

### Files Modified

- `src/app/api/staff-leave/[id]/route.ts` — optimistic lock; swap voiding; per-assignment transactions; candidate search hoisted out of transaction
- `src/app/api/scenarios/generate/route.ts` — stale-job reclaim (10-minute threshold)
- `src/app/api/swap-requests/[id]/route.ts` — directed + open swap mutations transactional
- `src/app/api/callouts/[id]/route.ts` — fill mutations transactional
- `src/app/api/open-shifts/[id]/route.ts` — approve + fill mutations transactional
- `src/app/api/prn-availability/[id]/route.ts` — DELETE guard + audit log
- `src/lib/engine/scheduler/runner.ts` — try/finally + transaction around FK-off deletes
- Tests: `leave/voids-pending-swaps` (new), `scenarios/generate-published-guard` (+2 reclaim cases); transaction/`shiftSwapRequest` mocks added to `leave/approval-audit`, `leave/denial-validation`, `callouts/fill-audit`, `coverage/fill-time-recheck`, `swap/approve-stale-assignment`

---

## [1.7.24] - 2026-06-12

### Fixed

- **Hard rules now enforced on every manual path, not just generation.** The scheduler's
  eligibility checks were airtight, but four other doors into the schedule bypassed them:
  - **Swap approval** never checked the 60h rolling 7-day cap or max-consecutive-days. A
    nurse at 48h could be swapped into 12 more hours. `validateSwapSide` now runs both
    checks (all 7 rolling windows, run-bridging consecutive count) from a new
    `windowAssignments` input the route supplies.
  - **Swap approval on dead assignments**: a pending swap could be approved after one
    party's assignment had been cancelled (e.g. by leave approval) — the swap then mutated
    a cancelled row and both nurses silently vanished from the grid. Approval now returns
    422 when either assignment is no longer `assigned` (directed and open swaps).
  - **Open-shift approve/fill and callout fill** inserted assignments based on
    recommendations computed possibly hours earlier. Both routes now re-run
    `checkStaffAvailability` (leave, overlap, same-day rest, 60h cap, on-call limits) at
    the moment of fill and return 422 with the reason when it fails.
  - **Manual-assignment OT flag** counted hours from called-out and cancelled assignments,
    producing phantom OT badges; the weekly-hours query now filters them (matching swap
    approval and find-candidates).

- **Schedule-boundary blindness (7-consecutive-days bug).** Every generation started from a
  blank slate, so a nurse who worked the last days of the prior period could be scheduled
  into a 6th/7th consecutive day, a <10h rest gap, or an over-60h window at the start of
  the new period — and the evaluator couldn't see it either. `buildContext` now loads the
  7 days of assignments before `scheduleStartDate` as `priorAssignments`; the scheduler
  seeds them into every state build (greedy, repair, local search — synthetic shiftIds,
  never in results), and the `max-consecutive` + `rest-hours` evaluators count across the
  boundary while only flagging current-schedule dates. The historical weekend-count window
  now ends where the prior window begins so the final pre-schedule weekend isn't counted
  twice.

- **ICU/ER unit-name matching unified.** The `icu-competency` evaluator exact-matched
  `"ICU"`/`"ER"` while the scheduler's eligibility gate also recognised `"ED"`,
  `"Emergency"`, and compound names ("ICU-Stepdown"). A Level 1 manual assignment on an
  "ED" unit passed evaluation the generator would have blocked. Both now share
  `isICUUnit()` from `src/lib/engine/unit-utils.ts`.

### Files Modified

- `src/lib/swap/validate-swap.ts` — 60h rolling-window + max-consecutive checks (`windowAssignments`)
- `src/app/api/swap-requests/[id]/route.ts` — stale-assignment 422 guards; `getWindowAssignments` helper; durations fetched pre-validation
- `src/app/api/open-shifts/[id]/route.ts` — `recheckAvailabilityAtFill` on approve + fill
- `src/app/api/callouts/[id]/route.ts` — availability re-check before any mutation
- `src/app/api/schedules/[id]/assignments/route.ts` — OT query excludes called_out/cancelled
- `src/lib/coverage/find-candidates.ts` — `checkStaffAvailability` + `ShiftDetails` exported
- `src/lib/engine/unit-utils.ts` — new shared `isICUUnit`
- `src/lib/engine/scheduler/eligibility.ts`, `src/lib/engine/rules/icu-competency.ts` — use shared matcher
- `src/lib/engine/rules/types.ts`, `src/lib/engine/scheduler/types.ts` — `priorAssignments` context fields
- `src/lib/engine/rule-engine.ts` — prior-window query; UTC-safe historical weekend lookback
- `src/lib/engine/scheduler/index.ts` — prior drafts mapped into SchedulerContext
- `src/lib/engine/scheduler/greedy.ts`, `repair.ts`, `local-search.ts` — prior seed in all state builds
- `src/lib/engine/rules/max-consecutive.ts`, `rest-hours.ts` — cross-boundary evaluation
- Tests: `swap/validate-swap` (+7), `swap/approve-stale-assignment` (new), `coverage/fill-time-recheck` (new), `rules/prior-schedule-boundary` (new), `rules/icu-competency` (+5), `scheduler/greedy` (+3), `schedules/assignments-published-guard` (+1); `callouts/fill-audit` mocks updated for the new guard

---

## [1.7.23] - 2026-06-12

### Fixed

- **Date arithmetic broke on servers west of UTC (timezone/DST sweep)**: Schedule dates are
  YYYY-MM-DD strings, which JavaScript parses as UTC midnight. Local-time methods
  (`getDay`/`setDate`/`getFullYear`) then operate in the server's timezone — on a Texas
  hospital server (America/Chicago) UTC midnight is 6pm the previous local day, so:
  - `getWeekStart` returned the wrong Monday, shifting weekly-hours/OT windows
  - `getWeekendId` gave Saturday and Sunday of the same weekend different IDs, breaking
    weekend-count and consecutive-weekend tracking
  - `buildShiftInserts` emitted DUPLICATE shifts for the DST spring-forward day
    (2026-03-08), double-staffing that day
  - Holiday-fairness year resolved to the previous year for January 1 schedules, querying
    the wrong year's history
  - PRN export day-of-week summaries shifted one day back
    All date-only arithmetic in `state.ts` and `build-shifts.ts` now goes through UTC-safe
    helpers (`addDays`, `utcDayOfWeek`, `parseUTC`); years are parsed from the string.
    Note: these failures cannot be reproduced on a Windows dev machine (Node on Windows
    ignores the TZ env var, and east-of-UTC offsets round-trip stably); the new
    `date-utc.test.ts` suite acts as a regression lock and reproduces the original failures
    when run on a Linux host with `TZ=America/Chicago`.

- **On-call weekly limit missed violations in the Dec 28 – Jan 3 week**: the evaluator
  keyed weeks by calendar-year week number, splitting the year-spanning week into
  `YYYY-W53` and `YYYY+1-W1`. Two on-call shifts in that single Mon-Sun week were counted
  as one per "week" and never flagged. The evaluator now keys weeks by the Monday date
  (same as the scheduler's eligibility check), and identifies weekends by `getWeekendId`
  so Sat+Sun of one weekend counts as a single weekend toward the monthly limit.

### Files Modified

- `src/lib/engine/scheduler/state.ts` — UTC-safe `parseUTC`/`addDays`/`utcDayOfWeek` helpers; all week/window/weekend math converted; `getWeekendId` exported
- `src/lib/schedules/build-shifts.ts` — UTC day-iteration loop
- `src/lib/engine/rules/on-call-limits.ts` — Monday-keyed weeks, weekend-ID dedup, UTC window iteration in `max-hours-60`
- `src/lib/engine/rules/weekend-holiday-fairness.ts` — holiday year parsed from string
- `src/app/api/schedules/[id]/assignments/route.ts` — holiday-tracking year parsed from string (POST + DELETE)
- `src/app/api/import/route.ts` — `summarisePRNDates` uses UTC day-of-week
- `src/__tests__/scheduler/date-utc.test.ts` — new (timezone regression locks)
- `src/__tests__/rules/on-call-limits.test.ts` — year-boundary week + Sat/Sun weekend dedup tests

---

## [1.7.22] - 2026-06-12

### Added

- **Published-schedule guards**: A published schedule is the version of record staff were
  notified about, but the system allowed it to be silently mutated. Two new guards return
  HTTP 409 with an "unpublish first" message: (1) `POST /api/scenarios/generate` refuses to
  regenerate a published schedule (regeneration deletes every assignment, including manual
  fills and callout replacements); (2) `POST`/`DELETE /api/schedules/[id]/assignments`
  refuse to add or remove assignments on a published schedule.

### Fixed

- **Superseded rule evaluators activatable via Rules UI**: `overtime-cost` (replaced by
  `overtime-v2`) and `weekend-fairness` (replaced by `weekend-count` +
  `consecutive-weekends`) were still registered in the evaluator registry. An admin adding a
  rule row pointing at either old evaluator would double-penalize the same hours/weekends
  with conflicting math (`overtime-cost` treats all FTE-excess hours as overtime;
  `weekend-fairness` counts Sat+Sun of one weekend as two rotations). Both are now
  deregistered; the evaluator files remain for reference.

- **`npm run build` wiped production data**: The build script ran `db:seed`, which deletes
  ALL data and inserts test data. Rebuilding the app on a production machine destroyed real
  schedules and staff records. Seeding is now an explicit, opt-in operation only
  (`npm run db:seed`).

- **Excel import could leave the database empty**: `deleteAllData()` and `importData()` ran
  as separate auto-committed statements. If the import threw partway (malformed sheet,
  constraint failure), the delete had already committed — all schedules, staff, and audit
  history were gone with no recovery path. Both steps now run inside a single
  `db.transaction()`, so a failed import rolls back to the pre-import state.

### Files Modified

- `src/lib/engine/rules/index.ts` — deregistered superseded `overtime-cost` and `weekend-fairness`
- `package.json` — removed `db:seed` from the `build` script
- `src/app/api/scenarios/generate/route.ts` — 409 guard for published schedules
- `src/app/api/schedules/[id]/assignments/route.ts` — 409 guards on POST and DELETE for published schedules
- `src/app/api/import/route.ts` — transaction-wrapped delete + import
- `src/__tests__/rules/registry.test.ts` — new (registry exclusions)
- `src/__tests__/scenarios/generate-published-guard.test.ts` — new
- `src/__tests__/schedules/assignments-published-guard.test.ts` — new
- `src/__tests__/import/import-transaction.test.ts` — new

---

## [1.7.21] - 2026-03-27

### Fixed

- **OT badge missing after swap approval**: When a directed shift swap was approved, the two
  assignment records had their `staffId` updated but `isOvertime` was never recomputed. If the
  incoming staff member already had enough hours that week, the assignment retained the original
  nurse's `isOvertime: false` — so the schedule grid and assignment dialog showed "48h this week"
  in amber but no red OT badge. A `computeWeeklyHours` helper (Mon-Sun week, matching the
  assignment dialog) is now called for each staff member before the DB updates, and `isOvertime`
  is written correctly on both assignments.

- **Analytics fill-rate and callout-trend charts used Sunday-start weeks**: The week-grouping
  formula in the analytics API (`date.getDate() - date.getDay()`) backed up to Sunday, while the
  rest of the system uses Monday as the week start. This caused Saturday and Sunday shifts to fall
  in different chart buckets. Both trend loops now use the same Mon-Sun formula as the assignment
  dialog and schedule grid.

### Files Modified

- `src/app/api/swap-requests/[id]/route.ts` — `computeWeeklyHours` helper + OT recompute on swap approval
- `src/app/api/analytics/route.ts` — Mon-Sun week grouping for fill-rate and callout-trend charts

---

## [1.7.20] - 2026-03-26

### Fixed

- **OT not detected when replacing Saturday + Sunday open shifts**: When a staff member was put
  on leave covering both Saturday and Sunday, the open-shifts replacement flow failed to detect
  overtime for the second shift. Root cause: `computeWeeklyHours` (used to set `isOvertime` on
  new assignments) and `checkStaffAvailability` (used to compute recommendations) both used a
  **Sunday-to-Saturday payroll week**. This caused Saturday (end of one Sun-Sat week) and Sunday
  (start of the next) to fall in different week windows, so the Saturday assignment was invisible
  when computing hours for the Sunday approval. Both functions are now aligned to a
  **Monday-to-Sunday week**, matching the assignment dialog's "hours this week" display.
  Practical effect: assigning a nurse to Saturday will now correctly register as part of the
  same week when the Sunday shift is evaluated. If the combined hours exceed 40h, the Sunday
  assignment receives `isOvertime: true` and the OT badge appears in the schedule grid and
  assignment dialog.

- **No OT warning when selecting replacement for second open shift**: Same root cause as above.
  After approving the Saturday replacement, the Sunday recommendation re-fetched candidate
  hours using the same Sunday-Saturday window, so the Saturday assignment was invisible and the
  nurse appeared as a normal (non-overtime) candidate without any warning. With the Mon-Sun fix,
  the recommendation now correctly flags the candidate as overtime and shows the warning.

- **OT warning not prominent enough in open-shifts candidate list**: The overtime warning was
  only visible in the "Cons" section (a secondary details area). An inline **"OT — Xh + Yh"**
  badge now appears directly in the candidate name row, in the primary selection area, so it is
  impossible to miss before approving.

### Files Modified

- `src/app/api/open-shifts/[id]/route.ts` — `computeWeeklyHours` now uses Mon-Sun week
- `src/lib/coverage/find-candidates.ts` — `checkStaffAvailability` now uses Mon-Sun week
- `src/app/open-shifts/page.tsx` — inline OT badge on candidate name row

---

## [1.7.19] - 2026-03-24

### Added

- **Schedule selector on Analytics page**: A dropdown in the Analytics header lets the manager choose which schedule period to view. All charts and metrics update when the selection changes. Defaults to the most recently started schedule (matching dashboard behaviour).

- **Analytics data accuracy — census-band-derived required counts**: The analytics API now applies the same `getEffectiveRequired()` census-band priority cascade used by the dashboard. Previously, fill rate and unfilled shift counts were computed from the raw `shift.requiredStaffCount` column, which ignored census-band overrides and could diverge from the dashboard. Extracted the shared function to `src/lib/analytics/effective-required.ts`.

- **Analytics — active assignment filter**: All analytics queries now exclude `cancelled` and `called_out` assignments, matching the dashboard's counting method. Previously all assignments were counted regardless of status, inflating fill rates.

- **Analytics — correct overtime threshold**: Overtime hours are now computed relative to the actual schedule length (`40h × schedule_weeks`) instead of a hardcoded `40 × 6 = 240h`. Schedules shorter or longer than 6 weeks are now measured correctly.

- **Analytics — callout trend scoped to schedule**: The callout trend chart previously fetched all callouts across the entire database. It now filters to callouts from shifts belonging to the selected schedule period.

- **Analytics — violations from scenario**: Hard and soft violation counts now come from the most recent scenario generated for the selected schedule, replacing the previous hardcoded `0`. The Compliance Overview section shows hard violations (red) and soft violations (amber) as separate rows.

- **Analytics — zero-overtime insight**: When all staff have zero overtime hours for the period, the Overtime by Staff chart is replaced by a green "No overtime this period — all staff worked within standard hours" message.

- **Analytics — Labor Cost "Coming Soon"**: The Total Labor Cost summary card and Labor Cost Breakdown chart are replaced with "Coming Soon" panels. The current calculation used hardcoded rates ($30/$45/$60/hr) that are not real wage data; the feature will be enabled once per-staff hourly rates are configurable.

- **Docs updated**: `docs/11-generating-schedules.md` now documents the startup animation on the generation progress bar and the Publish button lock guard. `docs/09-using-the-app.md` notes that the Publish button shows a violation count when blocked.

### Files Modified

- `src/lib/analytics/effective-required.ts` — new shared utility
- `src/app/api/dashboard/route.ts` — uses shared utility (no behaviour change)
- `src/app/api/analytics/route.ts` — all accuracy fixes + schedule param + violations
- `src/app/analytics/page.tsx` — schedule selector, zero-OT state, violations breakdown, Coming Soon cost
- `docs/11-generating-schedules.md` — generation animation + publish lock guard
- `docs/09-using-the-app.md` — publish lock guard note

---

## [1.7.18] - 2026-03-24

### Added

- **Publish button disabled state clarity**: When a schedule has hard violations, the Publish button now shows a lock icon alongside the text and renders at noticeably lower opacity (`bg-white/40 text-primary/40`) compared to the enabled state. A small "X hard violations — fix first" label appears directly below the button so the reason is visible without hovering. The `cursor-not-allowed` cursor reinforces that the button is blocked. Previously, the disabled styling was visually indistinct from the enabled state on the teal header background.

- **Generation progress bar — indeterminate initial animation**: The schedule generation progress bar on the Scenarios page is now animated during the "Starting…" phase (before any progress is reported). Previously the bar was zero-width at `0%`, making the shimmer effect invisible — the user saw a blank gray bar with no indication that generation had started. The bar now shows a sweeping indeterminate animation (`@keyframes sweep`) until progress reaches 5%. A spinning icon also appears next to the phase label during this period.

- **Schedule creation form — error clears on field change**: Validation errors in the "New Schedule Period" dialog now clear immediately when the user edits any field (name, start date, end date, or unit). Previously errors persisted until the next submit attempt. Error also clears when the dialog is closed. Matches the behaviour of the Leave form (v1.7.17).

### Files Modified

- `src/app/schedule/[id]/page.tsx` — lock icon + violation count label on disabled Publish button
- `src/app/scenarios/page.tsx` — indeterminate sweeping animation when progress < 5; spinner on phase text
- `src/app/globals.css` — added `@keyframes sweep` for indeterminate progress bar
- `src/app/schedule/page.tsx` — error cleared on field change and dialog close

---

## [1.7.17] - 2026-03-24

### Added

- **PRN Availability sidebar badge**: The `/availability` nav item now shows a count badge for PRN staff who have not yet submitted availability — completing the sidebar badge system begun in v1.7.16 (which omitted this item). Uses the same logic as the dashboard's `prnMissingCount` calculation.

- **Amber "pending" status badge**: Added a `warning` variant to the Badge component (`bg-amber-100 text-amber-800`). Applied to pending statuses on the Leave and Swaps pages. Previously rendered as gray (`secondary`), which read as "inactive". Amber immediately signals that something needs attention, consistent with how the dashboard's attention items are coloured.

- **Leave form client-side validation**: The "New Leave Request" dialog now validates before submitting: (1) staff member must be selected — shows "Please select a staff member." inline, (2) end date must be on or after start date — shows "End date must be on or after start date." Errors clear as soon as the relevant field is corrected.

- **Schedule detail loading spinner**: The schedule detail page (`/schedule/[id]`) now shows a spinning animation during the initial data fetch instead of plain text "Loading schedule...". Consistent with loading patterns used elsewhere in the app.

- **Audit trail timestamp improvements**: Audit entries from the last 24 hours now show relative time ("2 hours ago", "35 minutes ago") instead of absolute time. Older entries continue to show the absolute time ("2:34 PM"). The date line is now formatted as "Mar 24, 2026" (was `toLocaleDateString()` which produced locale-specific formats like "3/24/2026").

- **`staffLevelColor()` utility function**: Extracted the ICU competency level → hex color mapping into a shared utility in `src/lib/utils.ts` (`staffLevelColor(level: number): string`). Previously hardcoded inline in `staff-table.tsx`. The utility is now importable wherever staff levels are displayed with colour coding.

### Fixed

- **Sidebar footer "Local prototype" label removed**: Replaced with `v1.7.17` at reduced opacity. The hardcoded "Local prototype" text was confusing and inappropriate for production use.

### Files Modified

- `src/app/api/notifications/route.ts` — added `prnMissingCount` to response
- `src/components/layout/sidebar.tsx` — PRN Availability badge added; footer updated
- `src/components/ui/badge.tsx` — new `warning` variant added
- `src/app/leave/page.tsx` — pending badge uses warning variant; form validation added
- `src/app/swaps/page.tsx` — pending badge uses warning variant
- `src/app/schedule/[id]/page.tsx` — loading spinner added
- `src/app/audit/page.tsx` — timestamps formatted with date-fns (relative + MMM d, yyyy)
- `src/lib/utils.ts` — `staffLevelColor()` utility added
- `src/components/staff/staff-table.tsx` — uses `staffLevelColor()` from utils

---

## [1.7.16] - 2026-03-24

### Added

- **Sidebar notification badges**: The navigation sidebar now displays live badge counts on four items — Callouts (open), Open Shifts (pending approval), Leave (pending approval), and Shift Swaps (pending review). Counts refresh on every page navigation via a new `GET /api/notifications` endpoint. Badges appear in red when the count is non-zero, letting the scheduling manager see pending work at a glance without visiting the Dashboard.

- **Toast notifications after workflow actions**: All four workflow pages now confirm every action with a bottom-right toast notification, eliminating the "did that work?" uncertainty of silent table refreshes:
  - **Leave**: submitted, approved, denied
  - **Shift Swaps**: logged, approved, denied
  - **Callouts**: logged, replacement assigned
  - **Open Shifts**: coverage assigned, shift cancelled
  - Error toasts displayed when API calls fail.

- **Empty states on Leave and Swaps tables**: When no records match the active filter, a centered dashed-border empty state is now shown with a context-appropriate message ("No pending leave requests — all caught up.", "No pending swap requests.") instead of a blank table body. Callouts and Open Shifts already had empty states; this brings Leave and Swaps into parity.

- **Consistent date formatting**: Date values that previously rendered as raw ISO strings (`2025-03-15`) throughout the Leave and Swaps pages are now formatted as `MMM d, yyyy` (e.g., "Mar 15, 2025") using `date-fns`. Applies to start/end dates in the Leave table, the detail dialog timestamps, and shift dates in the Swaps table.

### Files Modified

- `src/app/api/notifications/route.ts` — new endpoint returning pending counts for all four workflows
- `src/components/layout/sidebar.tsx` — fetch counts on mount/navigation, render badge pill on nav items
- `src/app/leave/page.tsx` — useToast wired to submit/approve/deny; empty state; date formatting
- `src/app/swaps/page.tsx` — useToast wired to log/approve/deny; empty state; shift date formatting
- `src/app/callouts/page.tsx` — useToast wired to log callout and fill replacement
- `src/app/open-shifts/page.tsx` — useToast wired to assign coverage and cancel shift

---

## [1.7.15] - 2026-03-24

### Fixed

- **Leave "View" dialog did not show reason or notes fields**: The detail dialog showed `notes || reason` together under a single "Notes" label, and only if one of the two fields was non-null. Split into two separate labeled rows — "Reason" and "Notes" — each shown independently when present. Both fields now appear in the same 2-column grid as all other metadata.

- **Swap denial reason was absent from audit trail description**: In v1.7.14 the denial reason was moved exclusively to the `justification` field, which renders as small muted sub-text below the main description in the audit trail UI. The denial reason is now also included directly in the description text ("Swap denied: [names] (dates) — Reason: [reason]") so it is always visible in the prominent Description column without relying on the sub-text.

### Files Modified

- `src/app/leave/page.tsx` — detail dialog: reason and notes shown as separate labeled rows inside the grid
- `src/app/api/swap-requests/[id]/route.ts` — denial audit description now includes reason text inline

---

## [1.7.14] - 2026-03-24

### Added

- **"View History" button on every record in Swaps, Leave, Open Shifts, and Callouts pages**: A small clock icon button now appears on every row in all four workflow pages. Clicking it opens a timeline dialog showing every audit event recorded for that specific record — action badge, timestamp, description, reason/justification, and who performed the action. New reusable `EntityHistoryDialog` component added at `src/components/ui/entity-history-dialog.tsx`.

### Fixed

- **Leave request reasons and notes were not logged in the audit trail**: The POST handler for staff leave had `reason` and `notes` available in the request body but never wrote them to the `exception_log`. `reason` is now appended to the audit description ("Leave requested for Jane Doe: PTO from Jan 1–5 — Reason: Family vacation") and `notes` is written to the `justification` field.

- **Deleting a leave record left no audit trace**: The DELETE handler for `/api/staff-leave/[id]` performed a hard delete with no log entry. A `deleted` audit event is now written before the row is removed, including the leave type, date range, and staff name in the description and the original reason in the justification field.

- **Swap denial descriptions lacked staff names and shift dates**: The `swap_denied` audit log entry only recorded the raw denial reason text. Staff names and shift dates for both sides of the swap are now fetched and included in the description ("Swap denied: Jane Doe (Jan 3) ↔ Bob Smith (Jan 5) — Violations: ..."). The denial reason is also written to the `justification` field separately so it is displayed prominently in the audit trail UI.

- **Deleting a swap request left no audit trace**: The DELETE handler for `/api/swap-requests/[id]` performed a hard delete with no log entry. A `deleted` audit event is now written before the row is removed, including both staff names and shift dates.

- **Callout reason detail was not logged**: The callout POST handler logged only the top-level `reason` category. When `reasonDetail` was present it is now appended to the description ("Callout logged for Jane Doe (sick) — Detail: flu-like symptoms").

- **Open shift POST log had no context**: The audit description was "Open shift created for shift [ID]". It now includes priority (when non-normal), reason, and reason detail ("Open shift created — priority: urgent — reason: callout — urgent replacement needed").

- **Open shift cancellation reason was not logged**: When a coverage request was cancelled with `body.notes`, the notes were discarded. The `justification` field on the cancel log entry now contains `body.notes`.

- **Deleting an open shift left no audit trace**: The DELETE handler for `/api/open-shifts/[id]` performed a hard delete with no log entry. A `deleted` audit event is now written before the row is removed.

- **Audit API had no entity-level filter**: `GET /api/audit` supported `entityType`, `action`, and date range filters but not `entityId`. Added `entityId` query parameter support, backed by the existing `(entityType, entityId)` database index, to support per-record history lookups.

### Files Modified

- `src/app/api/audit/route.ts` — added `entityId` filter support
- `src/app/api/staff-leave/route.ts` — POST: reason appended to description, notes written to justification
- `src/app/api/staff-leave/[id]/route.ts` — DELETE: audit log entry added before hard delete
- `src/app/api/swap-requests/[id]/route.ts` — deny: enriched description with staff names + shift dates, justification field set; DELETE: audit log entry added before hard delete
- `src/app/api/callouts/route.ts` — POST: reasonDetail appended to description
- `src/app/api/open-shifts/route.ts` — POST: enriched description with priority, reason, reasonDetail
- `src/app/api/open-shifts/[id]/route.ts` — cancel: justification set from body.notes; DELETE: audit log entry added before hard delete
- `src/components/ui/entity-history-dialog.tsx` — new reusable history timeline dialog component
- `src/app/swaps/page.tsx` — EntityHistoryDialog added to every row
- `src/app/leave/page.tsx` — EntityHistoryDialog added to every row
- `src/app/open-shifts/page.tsx` — EntityHistoryDialog added to every row
- `src/app/callouts/page.tsx` — EntityHistoryDialog added to every row

---

## [1.7.13] - 2026-03-24

### Fixed

- **Swap validation dialog froze on "Checking Rules..."**: The `/api/swap-requests/[id]/validate` GET handler had no try/catch. Any unhandled DB exception returned a raw 500 HTML page; calling `.json()` on that threw a `SyntaxError` in `handleApproveClick`, leaving `confirmValidating === true` permanently with no way to close the dialog. Fixed by wrapping the entire GET handler body in try/catch (returns `{ valid: false, error: "..." }` JSON on 500). Also added try/catch in `handleApproveClick` as a belt-and-suspenders guard.

- **Dashboard gradient ribbon showed white strips top and bottom**: The `Card` component applies `py-6 bg-card` (white + 24px vertical padding) unconditionally. The inner `gradient-hero p-8` div only filled the `CardContent` area, leaving the Card's own padding visible as white. Added `p-0` to the hero card's className to remove the default padding and let the gradient fill the full card.

- **CircularProgress "100%" text was mis-positioned**: The absolute text overlay had no `top`/`left`/`inset` values. Without explicit positioning it defaulted to the top-left corner of the container rather than the center of the SVG circle. Changed to `absolute inset-0 flex items-center justify-center` so the text is always centered regardless of digit count.

- **"Xh this wk" badge text was invisible in Callouts page**: Non-overtime badge used `bg-muted text-muted-foreground` (near-white background with medium-gray text) at `text-[10px]` — insufficient contrast. Changed to `bg-slate-200 text-slate-800` for readable contrast.

### Files Modified

- `src/app/api/swap-requests/[id]/validate/route.ts` — added try/catch around GET handler body
- `src/app/swaps/page.tsx` — added try/catch in `handleApproveClick`
- `src/app/dashboard/page.tsx` — added `p-0` to hero Card
- `src/components/ui/circular-progress.tsx` — fixed text centering with `inset-0 flex items-center justify-center`
- `src/app/callouts/page.tsx` — fixed badge contrast

---

## [1.7.12] - 2026-03-24

### Fixed

- **On-call shifts showing census-band staffing (0/5) instead of base count (0/1)**: `getEffectiveRequired` in the schedule API route returned `censusRequired` for on-call shifts. When all shifts in the schedule had a census band set (e.g. Green), on-call shifts inherited the band's total staffing (requiredRNs + requiredCNAs = 5) instead of their shift-definition base count (1). On-call shifts never count toward unit staffing and should always use their base `requiredStaffCount`. Changed the on-call early return from `censusRequired` to `baseRequired`.

- **"Overtime" source label was misleading on coverage candidates**: The open-shifts and callouts pages displayed "Overtime" as the source badge for all regular full-time/part-time staff available for extra shifts. This classification label (meaning "overtime tier" in the escalation cascade) was confused with actual overtime (>40 h/week). Renamed the display label from "Overtime" to "Extra Shift" to accurately describe what it means — a regular staff member picking up an additional shift. The underlying `source: "overtime"` data value is unchanged; only the user-facing label changed.

### Files Modified

- `src/app/api/schedules/[id]/route.ts` — `getEffectiveRequired`: on-call early return now uses `baseRequired` instead of `censusRequired`
- `src/app/open-shifts/page.tsx` — SOURCE_LABELS: "Overtime" → "Extra Shift"
- `src/app/callouts/page.tsx` — sourceLabels: "Overtime" → "Extra Shift"

---

## [1.7.11] - 2026-03-21

### Fixed

- **Charge nurse clustering in greedy construction**: The greedy Pass 2 used a soft `chargeClustering` penalty (0.8 pts) to discourage placing additional charge-qualified nurses on a shift that already had one. This penalty was consistently outweighed by other scoring factors — a charge-qualified nurse with a better preference match (+0.75), higher weekend quota position (+0.4), or better skill mix (+0.6) still won the slot over a non-charge alternative. Result: one shift per 4-week schedule typically ended up with 3+ charge-qualified nurses, firing a "Charge Nurse Distribution" soft violation. A hard preference tier is now applied in Pass 2 (mirroring the existing non-OT preference): once any charge-qualified nurse is on a shift, the eligible pool for subsequent regular slots is filtered to non-charge-qualified nurses first. Only if no non-charge nurse is eligible does the scheduler fall back to the full pool, ensuring coverage is never compromised.

### Files Modified

- `src/lib/engine/scheduler/greedy.ts` — Pass 2: added charge-distribution preference tier (non-charge-first, fallback to full pool)

---

## [1.7.10] - 2026-03-21

### Fixed

- **FAIR variant was producing more violations than BALANCED after v1.7.9**: v1.7.9's `staffConsecWeekendDelta` fix made the FAIR local-search pass (300 iterations with FAIR weights) accept far more swaps — consecutive-weekend improvement deltas of up to −150 points now dominated the acceptance decision. But FAIR's `preference: 2.0` weight simultaneously moved nurses with `avoidWeekends` preferences below their 3-shift weekend minimum, and FAIR's `overtime: 0.5` accepted OT-causing swaps. The scoring function has no penalty for being _under_ the weekend minimum (it only gives a bonus when assigning _to_ an under-quota nurse), so the sweep had no signal to repair these shortfalls. Net result: FAIR ended up with more Weekend Required, Extra Hours, and OT violations than BALANCED — the opposite of its intent. The fix is to remove the FAIR local-search pass entirely. Since v1.7.9, `computeSwapDeltaPenalty` already includes `staffConsecWeekendDelta`, so consecutive-weekend streak repair under FAIR's `consecutiveWeekends: 15.0` weight is handled by the `weekendRedistributionSweep` directly. FAIR now runs the sweep immediately on BALANCED's output, without a local-search phase. The sweep under FAIR's `weekendCount: 3.0` and `consecutiveWeekends: 15.0` weights can only improve weekend distribution from BALANCED's already-optimised baseline.

- **Hot-path Date object allocation eliminated in `weekendIdForDate` and `areConsecutiveWeekendIds`**: Both functions (added in v1.7.9) were creating `new Date` objects on every call with no caching. They are called inside the sweep inner loop (twice per `computeSwapDeltaPenalty` × every candidate swap × every restart). Module-level Maps cache results by date string; the same ~42 date strings in a 6-week schedule are now converted to Date objects at most once per process lifetime.

### Files Modified

- `src/lib/engine/scheduler/runner.ts` — removed `localSearch()` call for FAIR variant; updated FAIR comment block
- `src/lib/engine/scheduler/local-search.ts` — added `_weekendIdCache` and `_satMsCache` module-level maps; `weekendIdForDate` and `areConsecutiveWeekendIds` now use cached lookups

---

## [1.7.9] - 2026-03-21

### Fixed

- **Consecutive-weekend penalty was invisible to all swap and replacement delta calculations**: `computeSwapDeltaPenalty` and `computeReplacementDeltaPenalty` call `softPenalty()` to score both the "before" and "after" state of a proposed swap. `softPenalty()` contains an `alreadyThisWeekend` guard that skips the consecutive-weekend penalty when the candidate shift's weekend is already in state — which it always is during delta calculations (the assignment is in state before scoring, and the new assignment is added to state before re-scoring). Both old and new scores return 0 for the consecutive-weekend component; the delta is always 0. The local search and all three sweeps could not detect consecutive-weekend improvements or degradations at all. Three new helper functions are added to `local-search.ts`: `weekendIdForDate`, `totalStreakPenalty`, and `staffConsecWeekendDelta`. The last function computes the consecutive-weekend penalty delta for one nurse by collecting their full set of weekend assignments from the **original, unmutated state** (before any swap mutation), simulating the proposed change, and computing the delta between the resulting sorted weekend sets. This is added to the return value of both `computeSwapDeltaPenalty` and `computeReplacementDeltaPenalty`. The `alreadyThisWeekend` guard in `softPenalty()` is unchanged — it remains correct for greedy construction and for preventing double-counting of Sat+Sun on the same calendar weekend.

- **Weekend redistribution sweep can now fully repair consecutive streaks**: With the delta fix above, the sweep correctly detects that swapping a nurse off a 5th consecutive weekend produces a strongly negative delta. The regression test that previously asserted only `streak < initial` (because the sweep could only reduce streaks as an equity side-effect) is upgraded to assert `streak ≤ maxConsecutiveWeekends (2)` — the sweep can now reliably complete the repair.

### Files Modified

- `src/lib/engine/scheduler/local-search.ts` — added `weekendIdForDate`, `areConsecutiveWeekendIds`, `totalStreakPenalty`, `staffConsecWeekendDelta` helpers; integrated `cwDelta` into `computeSwapDeltaPenalty` and `computeReplacementDeltaPenalty`
- `src/__tests__/scheduler/local-search.test.ts` — streak-repair test assertion upgraded from `toBeLessThan(initialStreak)` to `toBeLessThanOrEqual(2)`

---

## [1.7.8] - 2026-03-21

### Added

- **Regression tests for consecutive-weekend streak escalation (7 new tests in `scoring.test.ts`)**: Added a `"consecutive weekend streak penalty — escalation beyond maxConsecutive"` describe block that verifies the penalty escalates correctly for streaks beyond `maxConsecutive=2`. Tests use an isolation approach — comparing `penalty(N consecutive priors)` minus `penalty(N non-consecutive priors of identical count)` — to extract the pure consecutive component and eliminate weekend-equity contamination. This test design means the suite will FAIL if the loop cap bug from v1.7.7 is reintroduced: streak=3 fires 15 pts, streak=4 fires 22.5 pts, streak=5 fires 30 pts, streak=6 fires 37.5 pts.

- **Regression tests for `weekendRedistributionSweep` (3 new tests in `local-search.test.ts`)**: First automated tests for `weekendRedistributionSweep`. A scenario with staffA assigned 5 consecutive Saturdays and staffB with zero weekends is used as the shared fixture. Three tests verify: (1) total assignment count is preserved after the sweep, (2) the sweep moves at least one weekend from the excess nurse to the deficit nurse, (3) a 5-consecutive-weekend streak is reduced (streak decreases, not necessarily to ≤ 2, because the `alreadyThisWeekend` guard in `softPenalty()` makes the consecutive component invisible to `computeSwapDeltaPenalty` — delta-driven swap decisions can't directly detect streak improvements; they can only detect equity improvements that happen to also break the streak).

### Files Modified

- `src/__tests__/scheduler/scoring.test.ts` — new describe block with 7 streak escalation tests; `penaltyWithPriors()` and `consecutivePenalty()` helpers added
- `src/__tests__/scheduler/local-search.test.ts` — new describe block with 3 sweep tests; `makeSweepDraft()` and `maxConsecWeekendStreak()` helpers added; `weekendRedistributionSweep` added to import

---

## [1.7.7] - 2026-03-21

### Fixed

- **Consecutive-weekend streak penalty was capped at `maxConsecutive` iterations — streaks of 4–5 looked identical to streak=3**: The backward and forward loops in `softPenalty()` Section 3b (introduced in v1.6.10 as a performance fix) used `maxConsecutive` (default 2) as the loop bound. A nurse with 5 consecutive weekends would be counted as streak=3 (back found 2 prior weekends and stopped), yielding a penalty of 15 × 1.0 = 15 pts instead of the correct 15 × 2.0 = 30 pts. With the penalty halved, the 4th and 5th consecutive weekends looked no worse than a 3rd, removing the urgency to avoid them during greedy construction and local search. The loop bound is now `schedulePeriodWeeks` (default 6) so the full schedule horizon is scanned. `maxConsecutive` is unchanged — it still defines when the penalty fires and sets the threshold for the excess calculation. Correct escalation for FAIR weight=15: streak=3→15 pts, streak=4→22.5 pts, streak=5→30 pts, streak=6→37.5 pts.

- **Weekend redistribution sweep could not break long consecutive streaks — `deficitStaffIds` filter blocked all valid partners**: `weekendRedistributionSweep()` restricted swap partners exclusively to nurses with below-average weekend counts (`deficitStaffIds`). When a nurse had 5 consecutive weekends, every nurse at or above average was excluded as a swap candidate — even nurses with 3 or 4 weekends who could break the streak without worsening the overall distribution. A two-phase structure is now used: **Phase 1** (deficit-only) runs unchanged; when Phase 1 finds no improvement and a consecutive streak violation still exists, **Phase 2** (streak-repair fallback) widens the partner pool to any nurse with fewer weekend shifts than the violating nurse. Partners are sorted ascending by weekend count so deficit nurses (lowest count) are tried first within the widened pool. This ensures deficit nurses remain highest priority while still allowing streak repair when the deficit pool is exhausted.

### Files Modified

- `src/lib/engine/scheduler/scoring.ts` — Section 3b: backward/forward loop bounds changed from `maxConsecutive` to `streakLookBound = unitConfig?.schedulePeriodWeeks ?? 6`
- `src/lib/engine/scheduler/local-search.ts` — `weekendRedistributionSweep()`: added Phase 2 streak-repair fallback pass after Phase 1 deficit-only pass

---

## [1.7.6] - 2026-03-21

### Fixed

- **Weekend counting now uses industry-standard unit semantics (Sat+Sun = 1 weekend)**: `getWeekendCount()` previously counted individual weekend-day assignments (Saturday = 1, Sunday = 1), meaning a nurse who worked both days of the same weekend accumulated a count of 2. This caused the Section 3 equity bonus to fire after only 1.5 real weekends instead of the intended 3, and gave a spurious incentive to assign the second day of an already-covered weekend to the same nurse. The industry standard in nurse scheduling is that working any shift on Saturday OR Sunday (or both) counts as **one worked weekend**. `getWeekendCount()` now uses the existing `getWeekendId()` helper to count distinct weekend units (Sat-anchored Saturday date as the ID), so Sat+Sun of the same week = 1. `weekendShiftsRequired=3` now correctly means "3 full weekend rotations per period," which is the original intent.

- **Historical weekend carryforward also corrected to unit semantics**: The `historicalWeekendCounts` query in `rule-engine.ts` that seeds the equity penalty across schedule periods was also using day-count semantics. It now accumulates per-staff Sets of Saturday-anchored weekend IDs before converting to counts, matching the new `getWeekendCount()` behavior.

- **26-minute generation time eliminated — Section 9 holiday average precomputed outside hot path**: The holiday fairness penalty (Section 9 in `softPenalty()`, added in v1.7.4) computed the average holiday assignments across all staff on every `softPenalty()` call where the shift date is a holiday — an O(staff × assignments) loop inside the scoring function. During local search with 1800 total iterations this ran millions of inner iterations. A new `computeHolidayAvg()` helper is now called **once per local-search / sweep pass** and the result is threaded through `scoreSubset()` to `softPenalty()` as a `precomputedHolidayAvg` parameter. Generation time for a 6-week schedule drops back below 3 minutes.

- **`totalAssignmentCount()` now O(1)**: The method iterated all staff entries on every FAIR variant `softPenalty()` call (Section 10, per-nurse load fairness). A `_totalCount` private counter is now maintained incrementally in `addAssignment()` / `removeAssignment()` and `clone()`, making the method a single integer return. The `_totalCount` is decremented only when `removeAssignment` actually finds and splices the entry, ensuring correctness under the temporary mutation pattern used in delta-penalty calculations.

### Files Modified

- `src/lib/engine/scheduler/state.ts` — `getWeekendCount()` rewritten to count distinct weekend units; `totalAssignmentCount()` replaced with O(1) counter; `_totalCount` field added; `addAssignment()`, `removeAssignment()`, and `clone()` updated
- `src/lib/engine/rule-engine.ts` — `historicalWeekendCounts` accumulation changed from day-count to weekend-unit Set
- `src/lib/engine/scheduler/scoring.ts` — `softPenalty()` gains optional `precomputedHolidayAvg?: number` parameter; Section 9 uses it when provided, falls back to inline computation otherwise
- `src/lib/engine/scheduler/local-search.ts` — new `computeHolidayAvg()` helper; `scoreSubset()`, `computeSwapDeltaPenalty()`, and `computeReplacementDeltaPenalty()` thread `holidayAvg?` through; `localSearch()`, `overtimeReductionSweep()`, and `weekendRedistributionSweep()` precompute it once per pass
- `src/__tests__/scheduler/state.test.ts` — `getWeekendCount` test updated to assert unit semantics (Sat+Sun = 1, not 2); added test for two distinct weekends

---

## [1.7.5] - 2026-03-21

### Fixed

- **Consecutive-weekend quota guard removed — penalty now fires during greedy construction**: The guard added in v1.6.10 (`if (weekendCount >= required)`) blocked the consecutive-weekend penalty for nurses who hadn't yet hit their weekend quota. During the greedy phase, most nurses are below quota for weeks 1–3, so the FAIR weight of 15.0 contributed zero penalty while streaks of 4–5 consecutive weekends formed. By the time quota was reached, the damage was done and the local search had no viable swaps to undo it. The guard was originally justified because the weight (3.0 at the time) was too weak to outweigh the quota-fill bonus (−0.5). With FAIR's weight now at 15.0, a 3rd consecutive weekend costs 15 pts vs. a quota-fill bonus of −1.5 pts — the penalty wins decisively. Removing the guard means the greedy phase never builds streaks beyond 2 consecutive weekends in the first place. BALANCED is unaffected in practice (weight 1.0 gives a mild +0.5 net at streak=3, not a blocker).

- **Historical weekend carryforward now excludes called-out and cancelled assignments**: The query that builds `historicalWeekendCounts` (used to seed weekend equity across schedule periods) previously counted all assignments regardless of status. A nurse who called out sick on a Saturday was credited for "working" that weekend, inflating their carryforward count. In the next schedule, she would be over-quota from day 1 and receive fewer weekends — even though she never actually worked. The query now filters out `called_out` and `cancelled` statuses, so carryforward reflects actual worked weekends only.

### Changed

- **FAIR local search increased from 150 to 300 iterations**: For a 6-week schedule with ~420 assignments, 150 swap attempts could touch at most 36% of the schedule. Raising to 300 iterations doubles the optimization coverage. The consecutive-weekend guard fix is the more impactful change (prevents streaks at construction time), but 300 iterations ensures edge cases are also resolved during the improvement phase. Generation time for FAIR increases by approximately 36 additional seconds.

### Files Modified

- `src/lib/engine/scheduler/scoring.ts` — removed quota gate from Section 3b; updated comment explaining the weight-calibration rationale
- `src/lib/engine/rule-engine.ts` — added `ne(assignment.status, "called_out")` and `ne(assignment.status, "cancelled")` filters to the historicalWeekendCounts query
- `src/lib/engine/scheduler/runner.ts` — FAIR local-search iterations 150 → 300

---

## [1.7.4] - 2026-03-18

### Changed

- **Fairness-Optimized variant now uses FAIR weights during optimization**: Previously, the FAIR variant was built by running a single `weekendRedistributionSweep` on the BALANCED result — meaning all greedy and local-search phases used BALANCED weights. A 150-iteration local-search pass with FAIR weights is now run before the weekend sweep. This ensures that FAIR's higher penalties for consecutive weekends (15.0), weekend count equity (3.0), and holiday fairness (3.0) actively influence which assignment swaps are accepted, not just post-processing. FAIR should now consistently produce better fairness scores than BALANCED (which was previously not guaranteed).

- **Holiday fairness is now active during schedule generation**: The `holidayFairness` weight (defined in all three `WeightProfile` objects since v1.6) was previously dead code — it was never referenced inside `softPenalty()`. A new Section 9 in `softPenalty()` now penalises assigning a holiday shift to a nurse who already has more holidays than the current staff average. The penalty scales with `weights.holidayFairness` and the nurse's excess holiday count above average. FAIR's weight (3.0) creates strong steering toward nurses with fewer holidays; BALANCED (1.0) applies mild pressure.

- **Per-nurse load fairness now active in FAIR variant**: A new Section 10 in `softPenalty()` penalises assigning to nurses who already have significantly more total assignments than their peers. The penalty is `weights.weekendCount × 0.2 × loadExcess` (only when `loadExcess > 1`), which is meaningful in FAIR (weekendCount = 3.0) but near-zero in BALANCED/COST (1.0). This reduces the pattern where a handful of high-competency nurses accumulate 15 violations while others have 0.

- **Consecutive weekends weight raised from 3.0 to 15.0 in FAIR profile**: At 3.0, the consecutive-weekend penalty (3.0 × 0.5 = 1.5 per shift above max) was easily outweighed by charge-nurse qualification bonuses and skill-mix preferences. At 15.0, the penalty for a third consecutive weekend (15.0 × 1.0 = 15 pts) is decisive — it will override charge preferences and skill bonuses, making three-plus consecutive weekends extremely rare in the FAIR variant.

- **Two new `SchedulerState` methods**: `getAssignmentCount(staffId)` and `totalAssignmentCount()` added to support the per-nurse load fairness calculation in `softPenalty()`.

### Files Modified

- `src/lib/engine/scheduler/scoring.ts` — added `publicHolidays: string[]` parameter; added Section 9 (holiday fairness) and Section 10 (per-nurse load fairness)
- `src/lib/engine/scheduler/state.ts` — added `getAssignmentCount()` and `totalAssignmentCount()` methods
- `src/lib/engine/scheduler/weight-profiles.ts` — FAIR `consecutiveWeekends` raised from 3.0 to 15.0
- `src/lib/engine/scheduler/runner.ts` — added 150-iteration FAIR local-search pass before weekend redistribution sweep; added `localSearch` to import
- `src/lib/engine/scheduler/greedy.ts` — `softPenalty()` calls updated to pass `context.publicHolidays.map(h => h.date)`
- `src/lib/engine/scheduler/local-search.ts` — `softPenalty()` calls updated to pass `context.publicHolidays.map(h => h.date)`

---

## [1.7.3] - 2026-03-18

### Changed

- **Excel Units column renamed to "Target Weekends Per Nurse Per Schedule"**: The column was renamed from "Min Weekends Per Nurse Per Schedule" (introduced in v1.7.2) because "Min" implied going _below_ the value would be a violation. The actual rule penalizes nurses who work _more_ than the target (excess weekend shifts are soft violations); working fewer than the target is handled by the scheduler's optimization pressure with no explicit violation. "Target" better reflects this intent. The import parser now accepts all three names — "Target Weekends Per Nurse Per Schedule", "Min Weekends Per Nurse Per Schedule", and the original "Weekend Shifts Required" — so existing Excel files continue to work.

### Files Modified

- `src/app/api/import/route.ts` — updated export header
- `src/lib/import/parse-excel.ts` — updated template header; added new name as primary fallback in import parser
- `docs/05-scheduling-rules.md` — soft rule §2 rewritten to clarify target vs minimum semantics

---

## [1.7.2] - 2026-03-18

### Fixed

- **Schedule grid doesn't update after census change (Issue 1)**: Navigating away to the Census page and returning no longer leaves the schedule showing stale required-staff counts. A `document.visibilitychange` listener now triggers a full refetch whenever the user returns to the schedule page. The "Re-evaluate" button was also corrected to call `fetchSchedule` (which already chains into rule evaluation) instead of `runEvaluation` directly — ensuring the latest DB state is always loaded before scoring.

- **OT soft violation not shown after open-shift fill (Issue 2)**: When a replacement nurse's assignment was created via the open-shift approve or fill paths, the `isOvertime` flag was read from a stale stored recommendation snapshot. The flag is now computed dynamically at fill time by querying the nurse's actual scheduled hours in the same Sun–Sat week and comparing to 40 h.

- **Swap approval allows RN ↔ CNA swaps (Issue 3)**: The swap approval path now performs an explicit role-compatibility check before calling `validateSwap`. Attempting to approve a swap between staff of different roles returns HTTP 422 with a `"role-compatibility"` violation explaining which roles are incompatible.

- **ICU/ER competency rule applied to all units (Issue 4)**: The `icu-competency` rule was incorrectly flagging Level 1 staff on any shift regardless of unit. The rule now only fires for shifts on ICU or ER units. Level 1 orientees continue to be blocked from ICU/ER, but can work on non-ICU units (e.g., Med-Surg) if a Level 5 preceptor is present.

- **Excel export hardcodes min staff 4/3 (Issue 5)**: The Units sheet in the exported setup Excel file was writing hardcoded `4` (day) and `3` (night) instead of the unit's actual `minStaffDay` / `minStaffNight` values. Also renamed two confusingly-labelled columns — "Weekend Shifts Required" → "Min Weekends Per Nurse Per Schedule" and "Holiday Shifts Required" → "Min Holidays Per Nurse Per Year" — to clarify that these are per-nurse fairness targets, not per-shift staffing minimums. The import parser now accepts both old and new column names for backward compatibility.

- **On-call limit not enforced in open-shift recommendations (Issue 6)**: `findCandidatesForShift` now enforces the on-call limits rule (max 1 on-call shift per week; max 1 on-call weekend per month) as hard blocks. Candidates who have already reached either limit are excluded from recommendations. A soft warning — "Already covering one callout this week — confirm this is acceptable" — is surfaced in the candidate's reasons list when they already have a callout-replacement assignment that week, so the manager can make an informed decision.

### Changed

- **Rule names and descriptions updated**: Several rule entries received improved names and descriptions to better reflect their actual enforcement logic. Notable changes: "Patient-to-Licensed-Staff Ratio" → "Patient-to-RN Ratio" (LPNs and CNAs were never counted); ICU competency and Level 1 preceptor descriptions clarified to reflect the unit-scoped bug fix; on-call limits, rest hours, and no-overlapping-shifts descriptions made more precise. A one-shot migration script (`scripts/update-rule-descriptions.ts`) updates existing databases.

### Files Modified

- `src/app/schedule/[id]/page.tsx` — visibilitychange listener; Re-evaluate button now calls fetchSchedule
- `src/app/api/open-shifts/[id]/route.ts` — dynamic isOvertime computation at fill/approve time
- `src/app/api/swap-requests/[id]/route.ts` — role-compatibility check before validateSwap
- `src/lib/engine/rules/icu-competency.ts` — unit filter (ICU/ER only); updated name and descriptions
- `src/lib/coverage/find-candidates.ts` — on-call weekly/monthly limits as hard blocks; callout-replacement warning
- `src/app/api/import/route.ts` — fixed hardcoded min staff in export; renamed Excel columns
- `src/lib/import/parse-excel.ts` — updated column headers in template; import accepts old and new column names
- `src/db/seed.ts` — updated rule names and descriptions for 8 rules
- `scripts/update-rule-descriptions.ts` — new one-shot DB migration script for existing installs
- `src/__tests__/rules/icu-competency.test.ts` — updated tests to use ICU shift in shiftMap; added non-ICU test case; updated description assertions
- `src/__tests__/rules/min-staff.test.ts` — two tests updated to pass `unitConfig: null` to isolate requiredStaffCount logic from unit floor
- `src/__tests__/coverage/find-candidates-fields.test.ts` — mock sequences updated for new on-call and callout queries

---

## [1.7.1] - 2026-03-17

### Removed

- **`acuityYellowExtraStaff` / `acuityRedExtraStaff` removed from unit settings UI**: These two fields appeared on the unit card ("Acuity Yellow: +1 staff", "Acuity Red: +2 staff") and as editable inputs in the unit settings dialog. Investigation confirmed they were never consumed by any rule evaluator or scheduler — the fields were loaded into `UnitConfig` but no code path ever read them from there. Actual acuity-based staffing is handled at the shift level (`shift.acuityExtraStaff`, which is zeroed automatically when a census band is selected via the Census page). Displaying these unit-level values gave managers the false impression that editing them would modify how census tiers are staffed.

  The DB columns remain in place (no migration required). Census bands continue to define absolute staffing per tier and are unaffected.

### Files Modified

- `src/app/settings/units/page.tsx` — removed from card display, "Acuity Staffing" form section, `FormState`, `UnitConfig` interface, `defaultForm`, and `openEditDialog`
- `src/lib/engine/rules/types.ts` — removed from `UnitConfig` interface
- `src/types/rules.ts` — removed from `UnitConfig` interface
- `src/lib/engine/rule-engine.ts` — removed from `UnitConfig` builder (fields were populated but never read)
- 7 test fixture files — removed from mock `UnitConfig` objects

---

## [1.7.0] - 2026-03-17

### Added

- **Per-unit absolute staffing floor (`minStaffDay` / `minStaffNight`)**: Census-based staffing tiers define how many nurses are needed relative to patient volume, but there was previously no hard floor — at very low census a shift could legitimately satisfy the census band with fewer nurses than clinical safety requires. Two new configurable values are now stored on each unit: `minStaffDay` (minimum staff for any day shift) and `minStaffNight` (minimum staff for any night or evening shift). The effective required count for every shift is now `max(censusRequired, unitMinimum)`.

  Industry-standard defaults for CAH (≤25 beds) are seeded automatically:
  - **ICU** — Day: 3, Night: 2 (AACN 1:2 ratio; 3 day ensures break/code coverage at any census level)
  - **ER** — Day: 2, Night: 2 (24/7 two-nurse minimum; single-nurse ER is not operationally safe)
  - **Med-Surg** — Day: 3, Night: 2 (1:4–5 ratio standard; morning care load warrants 3)

  These values are fully editable under **Settings → Units** in the new "Minimum Staffing Floor" section. The unit card also displays the current day/night minimums at a glance.

  The floor is enforced as a **hard rule** in the existing `min-staff` evaluator and in the schedule grid's `getEffectiveRequired()` helper (which drives the staffing badge on the schedule view). On-call shifts are excluded — they do not count toward staffing. The Excel import (`Min Staff Day` / `Min Staff Night` columns) now correctly persists these values; previously they were parsed and validated but silently discarded.

### Files Modified

- `src/db/schema.ts` — `minStaffDay` and `minStaffNight` integer columns added to `unit` table (defaults: 3 / 2)
- `src/db/seed.ts` — unit seeds updated with per-unit defaults
- `src/lib/engine/rules/types.ts` — `UnitConfig` interface extended with `minStaffDay` and `minStaffNight`
- `src/lib/engine/rules/min-staff.ts` — unit floor applied after census-band lookup in the hard rule evaluator
- `src/app/api/schedules/[id]/route.ts` — `getEffectiveRequired()` loads unit minimums and applies `Math.max`
- `src/app/settings/units/page.tsx` — "Minimum Staffing Floor" form section and card stat added
- `src/app/api/units/[id]/route.ts` — PUT handler persists new fields
- `src/app/api/units/route.ts` — POST handler persists new fields
- `src/app/api/import/route.ts` — unit import now writes `minStaffDay` and `minStaffNight` (were parsed but discarded)
- `RULES_SPECIFICATION.md` — §3.1 updated to document the floor, defaults, and rationale

---

## [1.6.19] - 2026-03-17

### Added

- **Comprehensive audit trail coverage for manager actions**: The audit log previously captured only ~15% of write operations. A systematic review identified every operationally significant manager action that left no trace. Eight routes have been updated to log entries on every meaningful state change:

  - **Shift swap lifecycle** (`src/app/api/swap-requests/route.ts`, `src/app/api/swap-requests/[id]/route.ts`, `src/app/swaps/page.tsx`): Creating a swap request now logs a `swap_requested` entry with both staff names and shift dates (directed swap) or the requesting staff and date (open swap). Denying a request logs a `swap_denied` entry capturing the denial reason and, where applicable, the specific rule violations that made the swap invalid. The "Deny" button now silently pre-validates the swap before submitting so the audit entry can include a plain-English violation summary (e.g. "10-hour rest rule violated; Charge nurse requirement unmet").

  - **Staff management** (`src/app/api/staff/route.ts`, `src/app/api/staff/[id]/route.ts`): Adding a new staff member logs a `created` entry with role, employment type, and FTE. Editing an existing record logs `updated` with the new active/role/FTE state. Removing a staff member logs `deleted` with the previous role and employment type captured before the row is deleted.

  - **Schedule lifecycle** (`src/app/api/schedules/route.ts`, `src/app/api/schedules/[id]/route.ts`): Creating a new schedule period logs a `created` entry with name, date range, and unit. Publishing a schedule logs `published`, archiving logs `archived`, and all other edits log `updated`, each capturing the previous and new status.

  - **Rule configuration** (`src/app/api/rules/[id]/route.ts`): Changing a rule's weight, toggling it active/inactive, or updating its parameters logs an `updated` entry with both the old and new values of weight, isActive, and parameters — the three fields managers routinely adjust.

### Files Modified

- `src/app/api/swap-requests/route.ts` — `swap_requested` audit log in POST handler
- `src/app/api/swap-requests/[id]/route.ts` — `swap_denied` audit log when status=denied in PUT handler
- `src/app/swaps/page.tsx` — `handleDeny` pre-validates to collect violation descriptions before submitting
- `src/app/api/staff/route.ts` — `created` audit log in POST handler
- `src/app/api/staff/[id]/route.ts` — `updated` in PUT, `deleted` in DELETE (existing record captured before delete)
- `src/app/api/schedules/route.ts` — `created` audit log in POST handler
- `src/app/api/schedules/[id]/route.ts` — `published`/`archived`/`updated` audit log in PUT handler
- `src/app/api/rules/[id]/route.ts` — `updated` audit log in PUT handler (existing values captured before update)

---

## [1.6.18] - 2026-03-16

### Fixed

- **Schedule regeneration no longer crashes with FK constraint error** (`src/lib/engine/scheduler/runner.ts`): Regenerating a schedule that had any associated callout or shift-swap records failed with `SqliteError: FOREIGN KEY constraint failed`. Root cause: `src/db/index.ts` enables `PRAGMA foreign_keys = ON` globally; `callout.assignment_id` and `shift_swap_request.requesting_assignment_id` both reference `assignment.id` without a CASCADE or SET NULL policy, so the bulk `DELETE FROM assignment WHERE schedule_id = ?` was blocked whenever those records pointed to the old assignments. The delete window is now briefly bracketed with `PRAGMA foreign_keys = OFF / ON` via `db.$client.pragma()`. The stale IDs remain in callout and swap records as an audit trail; the historical facts (a callout occurred, a swap was requested) are preserved.

- **Charge nurse clustering penalty strengthened** (`src/lib/engine/scheduler/scoring.ts`): The scheduler was placing 3 charge-qualified nurses on the same shift (e.g. Elizabeth Mitchell, Sophia Patel, and Carlos Rivera) despite other shifts needing coverage. Two compounding weaknesses caused this: (1) the previous penalty only counted assignments flagged as `isChargeNurse = true` (the designated charge slot) — charge-qualified nurses placed in regular staff slots on the same shift were invisible to the check; (2) the flat coefficient (0.5 × chargeClustering) produced a penalty of 0.5 for BALANCED and 0.25 for COST_OPTIMIZED, too weak to outweigh preference or overtime incentives.

  The penalty now counts **all** charge-qualified nurses already on the shift (via `staffMap.get(a.staffId)?.isChargeNurseQualified`) and scales with the number already present: 1 present → +0.8 × weight, 2 present → +1.3 × weight, etc. With BALANCED weights (chargeClustering = 1.0), adding a second charge-qualified nurse to a shift costs +0.8 (up from 0.5) and adding a third costs +1.3. The `!isChargeCandidate` guard is preserved so the greedy pass is never blocked from filling the required charge slot.

### Files Modified

- `src/lib/engine/scheduler/runner.ts` — temporary FK enforcement disable/restore around the assignment and scenario DELETE calls
- `src/lib/engine/scheduler/scoring.ts` — charge clustering section counts all charge-qualified nurses on the shift and uses a scaled coefficient

---

## [1.6.17] - 2026-03-16

### Fixed

- **OT sweep replacement pass now correctly eliminates reducible overtime** (`src/lib/engine/scheduler/state.ts`, `src/lib/engine/scheduler/scoring.ts`): The replacement pass in `overtimeReductionSweep` — which moves a shift from an OT nurse to a non-OT nurse — was systematically rejecting beneficial moves, leaving nurses at 48h while nurses with 24h were available. Root cause: `SchedulerState.getWeeklyHours()` returns total hours for the entire calendar week, not "hours before this specific shift." When rescoring existing assignments in the delta calculation, the assignment being scored was already in state, so its hours were double-counted (`weekHours = 48h`, `newTotal = 60h`). This phantom OT is symmetric for 2-way swaps (both parties' totals stay constant) and cancels cleanly. For replacements (moves), the totals are asymmetric — the replacement nurse (Sophia, 24h) gains a shift, raising her weekly total and making all her existing assignments appear to be in OT in the new state. The resulting phantom penalty (≈+2.6) far outweighed the real OT saving (≈1.0), so the move was rejected even when it eliminated 8 actual overtime hours.

  Added `getWeeklyHoursExcluding(staffId, date, excludeShiftId)` to `SchedulerState`, which excludes the assignment being scored before summing weekly hours. `softPenalty` now uses this method, so delta calculations correctly reflect "hours from all OTHER shifts this week" rather than the entire week total. The replacement pass now produces a delta of ≈−3.0 for the same scenario, accepts the move, and eliminates the OT. In the greedy phase, candidates are not yet in state so the exclusion has no effect — greedy behaviour is unchanged.

### Files Modified

- `src/lib/engine/scheduler/state.ts` — added `getWeeklyHoursExcluding` method
- `src/lib/engine/scheduler/scoring.ts` — `softPenalty` now uses `getWeeklyHoursExcluding` to avoid double-counting the current shift's hours

---

## [1.6.16] - 2026-03-16

### Fixed

- **Coverage recommendations: non-charge-qualified nurses excluded from charge nurse shift candidates** (`src/lib/coverage/find-candidates.ts`): When the original nurse held the charge nurse role, the candidate finder was including non-charge-qualified staff in the top-3 recommendations and marking them with a red "will create hard rule violation" warning. These candidates occupied recommendation slots without offering any actionable path to coverage. The charge-qualification check is now a hard filter in all four escalation tiers (float, PRN, overtime, agency) — the same pattern used for role rank and unit qualification. Charge-required shifts now only surface charge-qualified candidates. If no charge-qualified staff are available, the dialog shows "No coverage candidates found", which is the correct signal for the manager. Agency staff are also excluded for charge shifts since agency workers cannot be confirmed charge-qualified.

- **Open Shifts page: cancelled coverage requests now show "Coverage Waived" when originated from approved leave** (`src/app/open-shifts/page.tsx`): When a coverage request created from an approved leave was cancelled in Open Shifts, the status badge showed the generic "Cancelled" label while Leave Management continued to show the leave as "Approved" — appearing contradictory with no explanation. The data model is correct (these are independent facts: the leave is active and the manager chose not to fill the gap), but the presentation was confusing. Cancelled open shifts with `reason === "leave_approved"` now display as **"Coverage Waived"** with a subtext note "Staff still on leave". The cancel confirmation dialog also now distinguishes leave-originated requests — it explains that cancelling waives coverage while the leave remains in effect, rather than showing a generic confirmation.

### Files Modified

- `src/lib/coverage/find-candidates.ts` — charge-qualification hard filter added to float, PRN, overtime, and agency tiers; agency candidate excluded entirely when `chargeRequired = true`
- `src/app/open-shifts/page.tsx` — "Coverage Waived" label for leave-originated cancelled open shifts; cancel confirmation dialog with context-aware messaging for leave vs. non-leave origins

---

## [1.6.15] - 2026-03-16

### Fixed

- **All 3 schedule variants converge to identical results on sub-6-week schedules** (`src/lib/engine/scheduler/index.ts`): `weekendShiftsRequired` (default 3) is calibrated for a standard 6-week scheduling period. On a 14-day schedule there are only 2 weekends in the entire period — every nurse is perpetually below the 3-weekend quota, so the weekend-count penalty assigns the same flat bonus to all staff regardless of their relative weekend load. `computeSwapDeltaPenalty` returned exactly 0 for the weekend term on any swap, `weekendRedistributionSweep` accepted nothing, and the Fair variant became identical to Balanced. If the Balanced greedy also produced zero OT (common with adequate staffing), the Cost variant also matched.

  `buildSchedulerContext` now scales `weekendShiftsRequired` proportionally to the actual schedule period derived from the shift dates already in context: `scaledRequired = max(1, round(required × actualWeeks / standardPeriodWeeks))`. A 14-day schedule uses `required = 1`; a standard 6-week schedule is unchanged at 3. The scoring function now correctly differentiates staff who have 0 weekends (bonus, below quota) from staff who have 1+ weekends (penalized, at/above quota), giving the redistribution sweep a meaningful signal and allowing Fair to diverge from Balanced.

### Files Modified

- `src/lib/engine/scheduler/index.ts` — `buildSchedulerContext` now scales `unitConfig.weekendShiftsRequired` to the actual schedule period

---

## [1.6.14] - 2026-03-16

### Fixed

- **Open-shift recommendations now refresh live on page load** (`src/app/api/open-shifts/route.ts`, `src/lib/coverage/find-candidates.ts`): Candidate recommendations were stored as a JSON snapshot when leave was approved and never updated. If a staff member worked additional hours after that point, the displayed `hoursThisWeek` and `isOvertime` flag were stale — causing the "Overtime" badge to misrepresent a nurse's actual current hours. The GET handler now calls `findCandidatesForShift()` fresh for each pending/approved coverage request on every page load. Historical (filled/cancelled) records retain their stored snapshot.

- **Dashboard "Needs Attention": pending shift swaps now shown** (`src/app/api/dashboard/route.ts`, `src/app/dashboard/page.tsx`): Pending shift swap requests were never fetched by the dashboard API and were therefore invisible to the "Needs Attention" section. Added a `pendingSwapsCount` query and corresponding attention item that links to `/swaps`.

- **Shift swap approval: pre-validation confirmation step added** (`src/app/api/swap-requests/[id]/validate/route.ts`, `src/app/swaps/page.tsx`): Clicking "Approve" on a swap previously committed the action immediately, surfacing hard-rule violations only after the fact via a 422 error response. The flow is now two-step: clicking "Approve" calls the new read-only `GET /api/swap-requests/[id]/validate` endpoint, which runs all hard-rule checks without making any DB writes. The result is shown in a confirmation dialog — if violations exist, they are displayed with no Confirm button; if all rules pass, a green "No violations found" message is shown alongside a "Confirm Approval" button. The actual approval only executes after the manager confirms.

- **Shift swap approval: null guard no longer silently bypasses validation** (`src/app/api/swap-requests/[id]/route.ts`): If any required DB record (staff, assignment, or shift) was missing at approval time, the validation block was silently skipped and the swap was marked approved without performing any assignment changes or surfacing a warning. The null check is now an explicit early-return 400 error so data-gap cases are always surfaced rather than silently passed.

### Files Modified

- `src/app/api/open-shifts/route.ts` — `findCandidatesForShift` imported; GET handler refreshes recommendations for active records
- `src/app/api/dashboard/route.ts` — `shiftSwapRequest` imported; `pendingSwapsCount` query added and returned
- `src/app/dashboard/page.tsx` — `pendingSwapsCount` added to `DashboardData` interface and `attentionItems`
- `src/app/api/swap-requests/[id]/validate/route.ts` — **new** read-only validation endpoint
- `src/app/api/swap-requests/[id]/route.ts` — null guard replaced with explicit 400 return
- `src/app/swaps/page.tsx` — two-step Approve flow with pre-validation confirmation dialog

---

## [1.6.13] - 2026-03-16

### Fixed

- **Approve Coverage dialog: three-state hours display for overtime-tier candidates** (`src/lib/coverage/find-candidates.ts`, `src/app/open-shifts/page.tsx`): Regular full-time/part-time staff in the "Overtime" coverage tier previously showed the "Overtime" badge with no hours context when they wouldn't actually hit 40h, making the badge misleading. Now a neutral note is shown below each overtime-tier candidate to make the situation clear:
  - `> 40h` after shift → unchanged red ✗ warning: "Overtime — Xh this week (+Yh = OT cost)"
  - `> FTE hours` but ≤ 40h after shift → amber note: "Xh this week — FTE exceeded, no OT cost" (e.g., a 0.8 FTE nurse at 34h getting an 8h shift crosses their 32h contracted threshold but not OT)
  - `≤ FTE hours` after shift → muted note: "Xh this week — within contracted hours"
    `fteHoursPerWeek` (`staff.fte × 40`) is now included in the `CandidateRecommendation` payload for overtime-tier candidates.

- **Dashboard: open callouts now appear in "Needs Attention"** (`src/app/dashboard/page.tsx`): Open callouts were fetched by the API and shown in the metrics card but were never surfaced in the "Needs Attention" action list. The `attentionItems` array now includes an urgent entry linking to `/callouts` when `openCallouts > 0`.

### Files Modified

- `src/lib/coverage/find-candidates.ts` — `fteHoursPerWeek` added to `CandidateRecommendation` interface; set in `findOvertimeCandidates`
- `src/app/open-shifts/page.tsx` — three-state hours note rendered for overtime-tier candidates
- `src/app/dashboard/page.tsx` — open callouts entry added to `attentionItems`

---

## [1.6.12] - 2026-03-16

### Fixed

- **Cost-Optimized variant now achieves meaningfully lower overtime than Balanced** (`src/lib/engine/scheduler/local-search.ts`): Two issues caused all three schedule variants to converge to identical overtime counts.

  1. _OT guard in `weekendRedistributionSweep`_: The weekend redistribution sweep runs after the overtime reduction sweep and could undo its improvements. When multiple staff members received better weekend equity from a swap, the combined improvement sometimes outweighed the overtime penalty even at Cost-Optimized's weight of 3.0, leaving the affected staff member in overtime. The sweep now unconditionally rejects any swap that would push either participant above 40 hours in the relevant week, regardless of penalty weights. This makes the OT floor set by `overtimeReductionSweep` a guaranteed lower bound for the final schedule.

  2. _Replacement pass in `overtimeReductionSweep`_: The sweep was swap-only — it could only rearrange existing assignments, so it could not fix OT caused by a shift that had no suitable swap partner among currently-assigned staff. Unassigned eligible non-OT staff visible in the assignment dialog were never considered. A second pass now runs after the swap pass stalls: for each remaining OT assignment it scans `context.staffList` for an unassigned staff member who (a) is not already on that shift, (b) would not enter OT by taking the shift, (c) passes all hard rules with the original OT assignment removed, and (d) produces a net penalty improvement. If found, the OT assignment is replaced in-place. The replacement pass re-runs in alternation with the swap pass until neither finds an improvement.

### Files Modified

- `src/lib/engine/scheduler/local-search.ts` — `computeReplacementDeltaPenalty` helper added; OT guard added to `weekendRedistributionSweep`; replacement pass added to `overtimeReductionSweep`

---

## [1.7.0] - 2026-03-16

### Added

- **Analytics dashboard** (`src/app/analytics/page.tsx`, `src/app/api/analytics/route.ts`): New comprehensive analytics page accessible from the System section of the sidebar. Provides 8 key visualizations: (1) Fill Rate Trends showing scheduled vs required staffing over time, (2) Overtime Analysis with staff-level breakdown and weekly totals, (3) Callout Frequency heatmap by staff and shift type, (4) Weekend Distribution showing fairness across staff members, (5) Holiday Balance tracking annual assignments, (6) Cost Breakdown comparing base pay, overtime, float, and agency costs, (7) Staff Workload heatmap showing assignment distribution across the schedule period, and (8) Compliance Metrics tracking hard rule violations and soft rule penalties. All charts use the new blue color scheme and are built with three new reusable chart components: `<LineChart>`, `<BarChart>`, and `<Heatmap>` (`src/components/ui/`).

### Changed

- **Blue color scheme migration** (`src/app/globals.css`, all component files): The entire application design system has been migrated from teal (OKLCH hue 200) to blue (OKLCH hue 255) to match the brand identity at simplescheduleai.com. All OKLCH color values, gradient definitions (`gradient-primary`, `gradient-hero`, `gradient-success`, etc.), and hardcoded color references have been updated. The primary action color is now `oklch(0.58 0.26 255)` and all gradients use blue-based hues (255–265). This affects buttons, cards, badges, charts, and all accent colors throughout the interface.

- **Inter Variable font for premium typography** (`src/app/layout.tsx`, `src/app/globals.css`): Replaced the default Geist font with Inter Variable from Google Fonts to provide a more premium, professional appearance matching the brand website. Added advanced typography enhancements including kerning (`"kern" 1`), ligatures (`"liga" 1`), contextual alternates (`"calt" 1`), tighter letter spacing for headings (`letter-spacing: -0.025em`), and optimized font rendering with `-webkit-font-smoothing: antialiased`. The Inter Variable font provides better weight distribution and improved readability across all interface elements.

- **NEEDS ATTENTION section redesign** (`src/app/dashboard/page.tsx`): Completely redesigned the dashboard alert section for better visual hierarchy and clarity. When no alerts exist, displays a green gradient "All Clear" card with checkmark icon. When alerts are present, shows an orange/amber gradient card with individual alert items rendered as large, button-like cards with solid colored icon badges (red for urgent, blue for info, yellow for warnings), enhanced borders, strong shadows, and hover effects including scale and translation. Each alert card includes a colored arrow badge on the right that scales on hover to reinforce clickability. This replaces the previous simple list design with a more engaging, action-oriented interface that makes critical issues immediately visible and interactive.

- **Button visibility improvements** (`src/app/dashboard/page.tsx`, `src/app/schedule/[id]/page.tsx`): Fixed button visibility issues on blue gradient backgrounds. Dashboard header buttons ("Open Schedule Builder", "Create Schedule") now use white backgrounds with the `variant="secondary"` pattern and `!important` modifiers to prevent gradient bleed-through. Schedule detail page buttons use semi-transparent white borders (`border-white/20`) with white text and subtle hover effects (`hover:bg-white/10`) to maintain visibility on gradient headers while preserving the premium aesthetic.

- **Analytics placement in navigation** (`src/components/layout/sidebar.tsx`): Moved the Analytics page to the System section of the sidebar, positioned above Audit Trail. This groups it with other administrative and reporting tools (Import/Export, Audit Trail) rather than operational features.

### Files Modified

- `src/app/layout.tsx` — Inter Variable font integration replacing Geist
- `src/app/globals.css` — OKLCH blue values (hue 200 → 255), gradient definitions, typography enhancements with font features
- `src/app/dashboard/page.tsx` — NEEDS ATTENTION section complete redesign with button-like cards; header button visibility fixes with white backgrounds
- `src/app/schedule/[id]/page.tsx` — header button styling with semi-transparent borders for visibility on gradients
- `src/components/layout/sidebar.tsx` — Analytics moved to System section above Audit Trail
- `src/components/ui/avatar.tsx` — updated blue color references
- `src/components/ui/confetti.tsx` — blue particle colors in celebration animations

### Files Created

- `src/app/analytics/page.tsx` — Analytics dashboard page with 8 visualization sections
- `src/app/api/analytics/route.ts` — Analytics API endpoint aggregating schedule, staff, callout, and cost data
- `src/components/ui/line-chart.tsx` — Reusable line chart component with hover tooltips
- `src/components/ui/bar-chart.tsx` — Reusable bar chart component with value labels
- `src/components/ui/heatmap.tsx` — Reusable heatmap component with gradient intensity scale

---

## [1.6.11] - 2026-03-15

### Fixed

- **Violation modal: "Staff Schedule Issues" merged into "Soft Rule Violations"** (`src/components/schedule/shift-violations-modal.tsx`): The shift violations modal previously had three sections — Hard Rule Violations (red), Soft Rule Violations (yellow), and a separate Staff Schedule Issues (orange) for schedule-wide soft violations such as overtime and consecutive weekends. From the manager's perspective, all penalties belong in one place. The two soft-violation sections are now merged: all soft violations — whether shift-specific (preference mismatch) or schedule-wide (consecutive weekends, overtime) — appear in the single "Soft Rule Violations" section. Schedule-wide items carry an inline "Schedule-wide" badge so managers can still distinguish them from shift-specific penalties. The `WEEKEND_ONLY_RULE_IDS` filter (which prevents consecutive-weekend violations from appearing on weekday shifts) is unchanged.

### Files Modified

- `src/components/schedule/shift-violations-modal.tsx` — `staffViolations` filter removed; `softViolations` now includes all `ruleType === "soft"` violations; "Schedule-wide" badge rendered inline for items with no `shiftId`

---

## [1.6.10] - 2026-03-15

### Fixed

- **Performance regression on 28-day schedules restored** (`src/lib/engine/scheduler/scoring.ts`, `src/lib/engine/scheduler/state.ts`): The v1.6.9 consecutive-weekend penalty introduced an O(n) loop inside `softPenalty()` — it called `state.getStaffAssignments()` on every invocation and iterated every assignment for that staff member to build a set of weekend IDs. For a 28-day schedule this created ~2.25 million `Date` allocations across the ~125,000 `softPenalty()` calls made during local search and the redistribution sweeps, causing extreme GC pressure and a 14.7× regression (93s → 1,374s). The loop has been replaced with an O(maxConsecutive) bounded backward/forward scan using a new `hasWorkedDate()` method on `SchedulerState`, which performs an O(1) Set lookup against the already-maintained `workedDatesByStaff` index. For the default `maxConsecutiveWeekends = 2`, each call now performs at most 8 Date allocations and 8 Set lookups regardless of schedule length, restoring linear scaling.

- **Consecutive-weekend penalty no longer conflicts with weekend-equity bonus** (`src/lib/engine/scheduler/scoring.ts`): The v1.6.9 section 3b penalty fired unconditionally for all staff below AND above their weekend quota. For staff below quota, section 3 awards a bonus of `−weights.weekendCount × 0.5` to incentivise filling required weekends, but section 3b immediately applied a penalty of `weights.consecutiveWeekends × 0.5` (same magnitude when both weights equal 1.0), effectively cancelling the bonus and causing the FAIR profile's fairness score to get worse after the fix (28-day: 0.25 → 0.35). Section 3b now only fires when the staff member is AT or ABOVE their required weekend count — the same condition under which section 3 switches from bonus to penalty. Staff below quota are never penalised for consecutive weekends during greedy construction; the scheduler is free to fill their required weekends even on back-to-back Saturdays/Sundays.

### Files Modified

- `src/lib/engine/scheduler/state.ts` — `hasWorkedDate(staffId, date): boolean` public method added (O(1) Set lookup via existing `workedDatesByStaff` index)
- `src/lib/engine/scheduler/scoring.ts` — section 3b rewritten: O(n) assignment loop replaced with O(maxConsecutive) bounded scan; quota gate added so penalty only fires when `weekendCount >= required`

---

## [1.6.9] - 2026-03-15

### Fixed

- **Consecutive weekends penalty now active in the scheduler** (`src/lib/engine/scheduler/scoring.ts`): The `consecutiveWeekends` weight was defined in all three weight profiles (Balanced 1.0, Fairness-Optimized 3.0, Cost-Optimized 1.0) but `softPenalty()` never read it — the scheduler assigned consecutive weekends freely and the FAIR profile's high weight of 3.0 had no effect. `softPenalty()` now includes a consecutive-weekend component: on every weekend shift, it collects the staff member's existing weekend assignments, checks whether adding this shift would extend a consecutive streak past the unit maximum (default 2), and applies a penalty of `weights.consecutiveWeekends × (0.5 + excess × 0.5)` if so. Saturday and Sunday of the same weekend share one ID (Sunday anchors back to Saturday) so working both days never double-penalises. This mirrors the post-hoc `consecutiveWeekendRule` evaluator so the scheduler now avoids building these violations during greedy construction and local search rather than merely detecting them after generation.

- **Weekend-specific violations scoped to weekend shifts** (`src/app/schedule/[id]/page.tsx`): `consecutive-weekends` and `weekend-fairness` violations are now only attached to Sat/Sun shifts in the violations map. Previously, all staff-level violations (those with an empty `shiftId`) were propagated to every shift the staff member was assigned to — including weekday shifts — so clicking on a Monday Day Shift would show a "Consecutive Weekends Penalty" with nothing actionable the manager could do from that shift. These violations are only relevant on the weekend shifts where the pattern actually occurs.

### Files Modified

- `src/lib/engine/scheduler/scoring.ts` — consecutive-weekend penalty component added to `softPenalty()`
- `src/app/schedule/[id]/page.tsx` — `WEEKEND_ONLY_RULE_IDS` filter applied to staff-level violation propagation
- `RULES_SPECIFICATION.md` — §12.4 penalty table updated; document version 1.6.0

---

## [1.6.8] - 2026-03-15

### Fixed

- **OT-aware charge nurse selection** (`src/lib/engine/scheduler/greedy.ts`): The greedy scheduler now applies a non-OT filter before the Level 5 charge preference. Within the charge-qualified pool, candidates who would stay ≤ 40h are evaluated first; Level 5 is preferred within that non-OT pool. A Level 4 nurse with non-OT capacity is now selected over a Level 5 nurse who would enter overtime. Previously the algorithm exclusively preferred Level 5 nurses for all charge slots regardless of their weekly hours, causing any Level 5 nurse who specialised in a single shift type to be assigned charge duty every eligible shift until the 60h hard ceiling stopped them — resulting in 5 charge shifts/week (60h) for that nurse every single week while Level 4 stand-ins were unused. This concentrated overtime on one or two nurses per shift type and made all three schedule variants produce identical results (no swap could improve total OT because those nurses were already at the weekly maximum).

- **Schedule generation time: 15 minutes → under 2 minutes** (`src/lib/engine/scheduler/local-search.ts`, `src/lib/engine/scheduler/scoring.ts`): Three performance fixes applied to the local search and post-processing sweeps:
  1. _Delta swap evaluation_ — instead of recomputing softPenalty for all ~280 assignments per swap attempt, only the ~15–30 assignments whose penalty actually changes are rescored (coworkers on both affected shifts + both staff members' same-week assignments for OT delta). This reduces per-swap work from O(all assignments) to O(shift size), cutting softPenalty calls from ~420,000 to ~20,000 across a full local-search run.
  2. _In-place state mutation_ — `isSwapValid` now temporarily removes and restores assignments directly instead of cloning the full state object. This eliminates 1,500+ Map clones per schedule run (each clone copied ~800 entries).
  3. _Fast day-name lookup_ — replaced `new Date().toLocaleDateString("en-US", { weekday: "long" })` (a slow V8 locale API) with a pre-built array lookup in `softPenalty`.

### Files Modified

- `src/lib/engine/scheduler/greedy.ts` — non-OT filter applied to charge candidate pool before Level 5 preference
- `src/lib/engine/scheduler/local-search.ts` — delta penalty helpers (`buildAffectedSet`, `scoreSubset`, `computeSwapDeltaPenalty`); `isSwapValid` refactored to in-place mutation with try/finally restoration; all three phase functions updated to use delta evaluation
- `src/lib/engine/scheduler/scoring.ts` — `DAY_NAMES` constant replaces `toLocaleDateString` call
- `src/lib/engine/scheduler/state.ts` — `addAssignment` now maintains the staff list in sorted order (date then startTime)
- `src/__tests__/scheduler/local-search.test.ts`, `src/__tests__/integration/scheduler-pipeline.test.ts`, `src/__tests__/integration/scheduler-output.test.ts`, `src/app/api/shifts/[id]/eligible-staff/route.ts` — added `shiftMap` to `SchedulerContext` construction (required field added when `shiftMap` was introduced in v1.6.7)
- `RULES_SPECIFICATION.md` — §12.2 charge selection updated; document version 1.5.9

---

## [1.6.7] - 2026-03-15

### Fixed

- **Fairness-Optimized and Cost-Optimized variants derived from Balanced base** (`src/lib/engine/scheduler/runner.ts`): Both alternative variants are now built from the Balanced result using deterministic post-processing sweeps instead of independent greedy + local-search runs. This guarantees that Fairness-Optimized never has worse weekend equity than Balanced, and Cost-Optimized never has more overtime than Balanced — properties that could not be reliably guaranteed when using independent random seeds. The root cause of the Fairness failure was that the high `preference` weight (2.0) in the FAIR profile respected `avoidWeekends` flags so strongly that it concentrated weekend assignments on fewer staff, paradoxically producing a worse weekend-equity score than Balanced. Building from the same Balanced base avoids this structural conflict.

- **Composite cost score formula** (`src/lib/engine/scheduler/runner.ts`): The scenario cost score now measures composite labor cost: `(agencyCount × 4 + otCount × 1 + floatCount × 0.2) / (total × 4)`. Previously it counted only overtime assignments, making agency and float optimisations invisible in the displayed score. The new formula reflects real hospital cost premiums: agency nurses carry a 2–3× markup over base pay (weight 4.0), overtime costs 1.5× base pay (weight 1.0), and float differentials are typically ~10% above base (weight 0.2). This matches what Cost-Optimized actually optimises for.

- **`computeTotalPenalty` O(n²) → O(n)** (`src/lib/engine/scheduler/local-search.ts`): The function previously called `assignments.filter()` inside a loop over assignments, scanning all n assignments n times. A `shiftId → coworkers` map is now precomputed once per call, reducing per-assignment lookup to O(shift_size) ≈ O(3). For a typical 84-assignment schedule this cuts from ~7,000 comparisons per call to ~252. Since `computeTotalPenalty` is called thousands of times during local search and the two deterministic sweeps, this significantly reduces generation time.

### Added

- **Verification script** (`scripts/verify-scores.ts`): Standalone script that generates all three schedule variants and asserts the score ordering guarantees: `cost(Cost) ≤ cost(Balanced)`, `fairness(Fair) ≤ fairness(Balanced)`, and `OT(Cost) ≤ OT(Balanced)`. Run with `npx tsx scripts/verify-scores.ts` after `npm run db:seed`.

### Files Modified

- `src/lib/engine/scheduler/runner.ts` — composite cost formula; Fair and Cost variants built from Balanced base + sweeps; removed independent FAIR generation and fairSeed
- `src/lib/engine/scheduler/local-search.ts` — precomputed shiftCoworkers map in `computeTotalPenalty`
- `scripts/verify-scores.ts` — new verification script
- `RULES_SPECIFICATION.md` — §12.1, §12.2 Phase 3, §12.6 updated; document version 1.5.8
- `docs/11-generating-schedules.md` — updated variant descriptions and FAQ answer

---

## [1.6.6] - 2026-03-10

### Fixed

- **Setup page sheet count** (`src/app/setup/page.tsx`): The helper text under "Download Template" incorrectly stated the template contained 3 sheets. Updated to correctly list all 5 sheets: Staff, Units, Holidays, Census Bands, and Staff Leave. Census Bands and Staff Leave were added in v1.4.6 and v1.5.0 respectively but the UI label was never updated.

- **Docs: missing Census Bands sheet** (`docs/09-using-the-app.md`): The Excel Template Sheets section listed only 4 sheets and omitted Census Bands entirely. Added Sheet 4 (Census Bands) with its fields. Also corrected the "First time setup" description and the export workflow step to include Census Bands.

### Files Modified

- `src/app/setup/page.tsx` — updated sheet count label from 3 to 5; listed all sheet names
- `docs/09-using-the-app.md` — added Census Bands as Sheet 4; corrected first-time setup description and export workflow copy

---

## [1.6.5] - 2026-03-06

### Added

- **Overstaffed shifts on Dashboard** (`src/app/dashboard/page.tsx`, `src/app/api/dashboard/route.ts`).

  The Dashboard now surfaces shifts where assigned active staff exceed the census-tier-required count:

  - **"Excess Staff Shifts" stat card** — shown in the metrics row alongside Understaffed Shifts and Open Callouts. Displays the count in blue when non-zero, green when all shifts are on target.
  - **"Needs Attention" alert** — when any overstaffed shifts exist, a blue-dot entry appears at the top of the Needs Attention list: _"X shift(s) have excess staff — consider flex-home or VTO"_, linking directly to the schedule grid where the manager can open any blue-bordered cell to see ranked flex-home recommendations.

  The API already computed `understaffedShifts` by iterating every shift with the same census-band-aware `getEffectiveRequired()` logic. The same loop now counts overstaffed shifts (`assigned > required`) in parallel at no additional query cost.

### Files Modified

- `src/app/api/dashboard/route.ts` — added `overstaffedShifts` counter in the staffing loop; added field to API response
- `src/app/dashboard/page.tsx` — added `overstaffedShifts` to `DashboardData` interface; blue-dot Needs Attention item; "Excess Staff Shifts" stat card; grid changed to responsive 5-column layout

---

## [1.6.4] - 2026-03-06

### Added

- **Overstaffed shift indicator in schedule grid** (`src/components/schedule/schedule-grid.tsx`).

  When a census tier change causes assigned staff to exceed the shift's required count (e.g., census drops to Blue and 5 nurses are assigned vs. 3 required), the shift cell now shows a **blue border** and a **"+X excess" badge** in the top-right corner. A single-line hint — "X excess — click for flex-home suggestions" — appears at the bottom of the cell. This makes low-census overstaffing immediately visible without cluttering the grid.

- **Flex-home / VTO recommendation panel in assignment dialog** (`src/components/schedule/assignment-dialog.tsx`).

  When a shift is overstaffed, a blue-highlighted panel appears at the top of the assignment dialog (above "Currently Assigned"), listing which staff to offer flex-home or voluntary time off first. Staff are ranked using the following priority:

  1. **On overtime** — sending them home stops the OT clock; immediate payroll saving
  2. **Agency staff** — flex before permanent staff
  3. **PRN staff** — flex before full-time employees
  4. **At or above FTE target hours** — already at their contracted weekly hours
  5. **Lower competency level** — retain the most experienced nurses on the floor

  The charge nurse is never included in recommendations regardless of any other factor. Each entry shows the staff member's name, role, competency level, OT badge (if applicable), and the specific reason(s) for the recommendation. The note at the bottom of the panel reminds the manager to use the Remove button below if staff accept flex-home, so the schedule reflects the change.

### Files Modified

- `src/components/schedule/schedule-grid.tsx` — overstaffed detection; blue border; `+X excess` badge; hint text; border priority order updated (hard → soft → overstaffed → full → partial)
- `src/components/schedule/assignment-dialog.tsx` — `getFlexRecommendations()` helper; flex-home panel; staff count badge styled blue when overstaffed

---

## [1.6.3] - 2026-03-06

### Added

- **Hard rules now have configurable parameters** (`src/app/rules/page.tsx`).

  Previously, each hard rule could only be toggled Active or Inactive. Rules with numeric thresholds or level requirements now show their current parameter values in the table and expose an inline **Edit** button. Clicking it expands an editor row directly in the table — no modal, no page navigation.

  Parameters available per rule:

  | Rule                          | Parameter(s)                                                    |
  | ----------------------------- | --------------------------------------------------------------- |
  | Minimum Rest Between Shifts   | `minRestHours` — number input; amber warning if < 8 h           |
  | Maximum Consecutive Days      | `maxConsecutiveDays` — number input; amber warning if > 5       |
  | Maximum Hours (7-Day Rolling) | `maxHours` — number input; amber warning if < 40 or > 72        |
  | ICU Competency Minimum        | `minLevel` — level selector (1–5)                               |
  | Level 1 Must Have Preceptor   | `minPreceptorLevel` — level selector (1–5)                      |
  | Level 2 ICU/ER Supervision    | `minSupervisorLevel` — level selector (1–5)                     |
  | On-Call Limits                | `maxOnCallPerWeek`, `maxOnCallWeekendsPerMonth` — number inputs |

  On-call limits were previously only configurable via unit configuration; they are now controlled here as rule parameters. The `no-overlapping-shifts` rule shows an "Always active" badge and cannot be toggled or edited.

  The rule engine already read from `context.ruleParameters` with fallbacks — no engine changes were needed. Only the UI and seed defaults were updated.

- **Audit trail: readable descriptions for manual assignments** (`src/app/api/schedules/[id]/assignments/route.ts`).

  Assignment log entries now show full names and shift context instead of raw UUIDs:
  - Before: `Assigned staff 63457c30-... to shift 820ca5a0-...`
  - After: `Assigned Sarah Chen to Day Shift on 2026-03-06` (with `(charge nurse)` appended when applicable)
  - Delete entries: `Removed Sarah Chen from Day Shift on 2026-03-06`

  The fix looks up `staff.firstName`/`lastName` and `shiftDefinition.name`/`shiftType` at log time. If a lookup fails (deleted record), the UUID falls back gracefully.

- **Audit trail: census tier changes now reliably logged** (`src/app/api/shifts/[id]/acuity/route.ts`).

  Census tier saves were being written to the DB by the acuity route, but used `db.insert(exceptionLog)` directly without an explicit timestamp, inconsistent with every other route. Switched to `logAuditEvent()` for consistency. Also fixed a gap: changes to `censusBandId` alone (without an `acuityLevel` change) were previously not logged. Now any change to either field triggers a log entry.

  The description now includes the shift definition name and unit: `"Census tier changed from green to blue for Day Shift (ICU) on 2026-03-06"`.

- **Audit trail page: census and shift events now visible** (`src/app/audit/page.tsx`).

  The `actionLabels` map was missing entries for `acuity_changed` and `census_changed`, causing those entries to render as raw key strings. Added human-readable labels ("Census Tier Changed", "Census Count Changed") and badge colors. Added "Shifts / Census" to the entity filter dropdown and "Census Tier Changed" / "Census Count Changed" to the action filter dropdown.

### Files Modified

- `src/app/rules/page.tsx` — full rewrite; `RULE_PARAMS` config; inline edit row; parameter inputs with warnings; `LOCKED_RULES` set
- `src/lib/engine/rules/competency-pairing.ts` — `level1-preceptor` reads `minPreceptorLevel`; `level2-supervision` reads `minSupervisorLevel`
- `src/lib/engine/rules/on-call-limits.ts` — reads `maxOnCallPerWeek` and `maxOnCallWeekendsPerMonth` from `ruleParameters` before falling back to unit config
- `src/db/seed.ts` — default parameter values seeded for configurable hard rules
- `src/app/api/schedules/[id]/assignments/route.ts` — POST and DELETE log human-readable staff name and shift label
- `src/app/api/shifts/[id]/acuity/route.ts` — switched to `logAuditEvent()`; logs on `censusBandId` change too; includes shift name and unit in description
- `src/app/audit/page.tsx` — added `acuity_changed`/`census_changed` labels; "Shifts / Census" entity filter; census action filters

---

## [1.6.2] - 2026-03-06

### Added

- **Schedule Excel export** (`src/app/api/schedules/[id]/export/route.ts`, `src/app/schedule/[id]/page.tsx`).

  An **Export** button now appears in the schedule detail page header. Clicking it downloads a `.xlsx` workbook with three sheets:

  - **Schedule Grid** — rows = dates, columns = shift names. Each cell lists all assigned nurses for that date+shift, with ★ prefixed for the charge nurse. Works for both draft and published schedules.
  - **Leave & Callouts** — all leave records for staff during the schedule period, plus any callout records for shifts in the schedule. Shows leave type, date range, status, and reason.
  - **Per-Staff List** — every assignment sorted by staff name then date, with shift name, start/end time, charge nurse flag, and overtime flag. Suitable for distributing individual schedules or importing into payroll systems.

  Column widths are pre-set so the file is readable without manual adjustment. The file is named after the schedule (e.g. `ICU-2nd-Mar-2026-schedule.xlsx`).

- **Audit trail CSV fix** (`src/app/audit/page.tsx`).

  Three bugs corrected in the Export CSV function:

  1. **Timestamp comma** — `toLocaleString()` returned locale-specific strings like "6/3/2026, 4:23:37 pm" whose comma pushed all subsequent columns right. Fixed: `toISOString().slice(0,19).replace("T"," ")` produces `2026-03-06 16:12:19` (no comma, UTC, sortable).
  2. **Unquoted fields** — Action, Entity, and Performed By were not quoted, so values containing commas would break column alignment. Fixed: every field is now wrapped with `csvField()` which double-escapes internal quotes.
  3. **Encoding** — no UTF-8 BOM caused em dashes and other Unicode characters to render as mojibake in Excel. Fixed: `\uFEFF` prepended to the blob content. Line endings changed to CRLF (`\r\n`) per Windows CSV convention.

### Files Modified

- `src/app/api/schedules/[id]/export/route.ts` — new file; Excel export endpoint
- `src/app/schedule/[id]/page.tsx` — Export button added; `handleExport()` function
- `src/app/audit/page.tsx` — `exportToCsv()` timestamp, quoting, and BOM fixed

---

## [1.6.1] - 2026-03-06

### Added

- **Publish / Unpublish button on schedule detail page** (`src/app/schedule/[id]/page.tsx`).

  A **Publish** button now appears in the schedule header alongside "Generate Schedule" and "Re-evaluate". Clicking it changes the schedule status from `draft` to `published` (calls `PUT /api/schedules/[id]`). Once published, the button becomes **Unpublish** to revert to draft. The Publish button is disabled and shows a tooltip ("Fix hard violations before publishing") when any hard violations are present.

### Fixed

- **Apply button in Schedule Variants page silently did nothing** (`src/app/api/scenarios/[id]/route.ts`, `src/app/scenarios/page.tsx`).

  When clicking Apply on the Fairness Optimized or Cost Optimized scenario, the page showed no change. Root cause: the frontend never checked whether the API responded with an error — it always proceeded to re-fetch the unchanged data. Separately, the Apply API performed a delete + batch insert outside a transaction, so any insert failure (unique constraint, FK, etc.) left the assignment table partially empty.

  Fixes:
  - The delete and all snapshot inserts are now wrapped in `db.transaction()` — if any insert fails, the delete is rolled back and the schedule remains intact.
  - A `try/catch` around the transaction returns a descriptive `500` on failure instead of crashing silently.
  - The frontend now checks `res.ok` and displays the error message in a red banner when Apply fails. If the error is a missing snapshot ("regenerate the schedule to fix this"), the message tells the user exactly what to do.

- **PRN nurses shown as callout replacement candidates without verifying availability** (`src/lib/coverage/find-candidates.ts`).

  A per diem nurse could be recommended as a callout replacement even when their `availableDates` did not include the shift date. Root cause: the check used `Array.includes()` on the raw DB value, which can behave unexpectedly when the JSON column is not properly parsed into an array. The rule engine uses a `Set` built by iterating the array with a `for...of` loop — a stricter approach.

  Fix: replaced the `.some((a) => a.availableDates?.includes(date))` check with the same Set-building logic used by the rule engine: iterate all availability records for the staff member, add each date string to a `Set`, then use `.has()` for an exact match. A PRN nurse with no availability records, or one who did not mark the shift date, is now correctly excluded from candidate recommendations.

### Files Modified

- `src/app/api/scenarios/[id]/route.ts` — Apply wrapped in transaction with try/catch; missing snapshot error message improved
- `src/app/scenarios/page.tsx` — `handleApply` checks response status; error banner shown on failure
- `src/app/schedule/[id]/page.tsx` — Publish/Unpublish button added to header; disabled on hard violations
- `src/lib/coverage/find-candidates.ts` — PRN availability check hardened to use Set matching

---

## [1.6.0] - 2026-03-06

### Added

- **Sidebar navigation reorganized into labeled groups** (`src/components/layout/sidebar.tsx`).

  The flat 15-item list is now divided into five sections with visual group headers:
  - _(no label)_ — Dashboard
  - **Scheduling** — Schedule, Census, Schedule Variants
  - **Daily Management** — Callouts, Open Shifts, Leave, Shift Swaps, PRN Availability
  - **Configuration** — Staff, Rules, Units, Holidays
  - **System** — Import / Export, Audit Trail

  Three items were also renamed to better reflect their purpose: "Scenarios" → **Schedule Variants**, "Coverage" → **Open Shifts**, "Setup" → **Import / Export**. The nav area gained `overflow-y-auto` so it scrolls if the window is short.

- **Dashboard Getting Started checklist** (`src/app/dashboard/page.tsx`).

  An amber guidance card appears for new installs until all three setup steps are complete:
  1. Import your staff roster
  2. Configure units & rules
  3. Create a schedule period

  Each step links directly to the relevant page and shows a checkmark when done. The card has a dismiss button that persists the choice in `localStorage`. It hides automatically once all steps are complete.

- **Dashboard Needs Attention section** (`src/app/dashboard/page.tsx`).

  A live alert row appears between the schedule card and the metric cards when any of the following are true:
  - Pending leave requests awaiting approval (links to Leave page)
  - Open shifts needing coverage (links to Open Shifts page)
  - PRN staff who haven't submitted availability (links to PRN Availability page)
  - Current schedule ending within 7 days with no next schedule created (links to Schedule page)

- **Current schedule elevated to full-width card on Dashboard** (`src/app/dashboard/page.tsx`).

  The current schedule card is now the first element on the page. When a schedule exists, it shows a primary **"Open Schedule Builder →"** button. When no schedule exists, it shows a **"Create Schedule →"** button. The duplicate "Open Schedule Builder" quick-link card was removed and quick links were consolidated to a 2-column grid.

- **Unit staff count and warnings in the New Schedule dialog** (`src/app/schedule/page.tsx`, `src/app/api/units/route.ts`).

  The unit dropdown in the New Schedule dialog now shows the staff count next to each unit name (e.g., "ICU — 33 staff"). Two guard conditions prevent accidental schedule creation for under-resourced units:
  - **0 staff (red error)**: an inline error message explains the problem and links to Import / Export; the **Create Schedule** button is disabled.
  - **1–4 staff (yellow caution)**: a warning note is shown but the button remains enabled.

  The dialog now smart-defaults to the unit used in the most recent non-archived schedule, falling back to the first unit alphabetically. Previously it always defaulted to the first unit in the list.

- **Empty state on Staff page** (`src/components/staff/staff-table.tsx`).

  When no staff members exist (fresh install before import), the staff table now shows a friendly empty state with a link to Import / Export rather than an empty table.

- **Post-import success screen CTA updated** (`src/app/setup/page.tsx`).

  After a successful Excel import, the primary button is now **"Create Your First Schedule →"** rather than "Review Staff", guiding new users through the natural next step. "Review Staff" is retained as a secondary outline button.

### Fixed

- **Dashboard fill rate showing 148%** (`src/app/api/dashboard/route.ts`).

  Two bugs compounded to produce inflated fill rates:
  1. `totalSlots` used the shift definition's base `requiredStaffCount` (3 or 4), not the census-band-aware count (e.g., 5 for Green tier). Fixed by implementing the same 3-priority `getEffectiveRequired()` logic used in the schedule detail API.
  2. `totalAssignments` counted all assignments including `status = "cancelled"` (leave) and `status = "called_out"` (callouts). Fixed by loading all assignments in a single `inArray` batch query and skipping cancelled and called-out statuses before counting.

- **PRN missing count showing 5 instead of 1** (`src/app/api/dashboard/route.ts`).

  The query filtered `prnAvailability` by `scheduleId = latestSchedule.id`, but all records imported via Excel use the fixed anchor `PRN_TEMPLATE_SCHEDULE_ID = "00000000-0000-0000-0000-000000000001"` — meaning no imported records ever matched. Fixed by removing the `scheduleId` filter and checking only whether a staff member has _any_ prnAvailability record at all, which matches the behavior of the PRN Availability page.

- **PRN Import Template appearing as "Current Schedule" on dashboard** (`src/app/api/dashboard/route.ts`).

  The PRN Import Template schedule has `status = "archived"` but a far-future `startDate`, so it sorted first and was selected as the latest schedule. Fixed by adding `ne(schedule.status, "archived")` to the `latestSchedule` query.

- **Getting Started checklist not appearing on first run** (`src/app/dashboard/page.tsx`, `src/app/api/dashboard/route.ts`).

  Same root cause as the PRN Import Template bug: the archived template counted as an active schedule, so step 3 ("Create a schedule period") was already marked done — hiding the checklist before it was ever useful. The archived-schedule fix above resolves this.

### Files Modified

- `src/components/layout/sidebar.tsx` — navItems refactored into navGroups with section labels; three items renamed
- `src/components/staff/staff-table.tsx` — empty state added
- `src/app/setup/page.tsx` — post-import CTA hierarchy updated
- `src/app/dashboard/page.tsx` — Getting Started checklist, Needs Attention section, schedule card elevated
- `src/app/api/dashboard/route.ts` — fill rate fix, PRN count fix, archived-schedule exclusion, new counts added
- `src/app/api/units/route.ts` — `staffCount` per unit added to GET response
- `src/app/schedule/page.tsx` — unit staff count in dropdown, smart default unit, staff warnings

---

## [1.5.7] - 2026-03-04

### Fixed

- **On-leave staff shown as active in schedule grid** (`src/components/schedule/schedule-grid.tsx`).

  When a staff member's leave was approved, the system correctly cancelled their assignments (`status = "cancelled"`). However, the schedule grid rendered cancelled assignments identically to active ones and included them in the staffing count — causing a shift to display "5/5 staff" (full) even though one person was on approved leave. The rule engine correctly fired a hard violation, but the full count masked the understaffing.

  Root cause: the `ShiftAssignment` TypeScript interface had no `status` field, and `staffCount` was computed as `shift.assignments.length` (all statuses). The API already returned `status` in every assignment object; the grid simply wasn't using it.

  Changes:
  - Added `status: string` to the `ShiftAssignment` interface.
  - `staffCount` and `hasCharge` now computed from active-only assignments (`status !== "cancelled"`).
  - Cancelled assignments are rendered below active ones with a strikethrough name, orange dot, and "Leave" badge.
  - "No staff assigned" empty-state only shown when there are no assignments of any status.

### Files Modified

- `src/components/schedule/schedule-grid.tsx` — `status` field added to type; count and charge-nurse detection use active assignments only; on-leave visual indicator

---

## [1.5.6] - 2026-03-04

### Added

- **`checkForUnexplainedUnderstaffing` validation utility** (`src/lib/engine/scheduler/validate-output.ts`).

  New pure function that scans the scheduler's `understaffed` output for shifts where:
  - No hard-rule rejection reasons were recorded, AND
  - Enough potentially available staff (active, not on leave, PRN with availability) existed to fill the shift.

  A non-empty result is a signal of a scheduler logic bug — the scheduler stopped filling a shift without a documented reason despite having sufficient staff. The v1.5.5 bug (requiredStaffCount mismatch) would have been caught by this check at generation time.

- **Integration test: census-band-aware scheduler output** (`src/__tests__/integration/scheduler-output.test.ts`).

  15 new tests across two describe blocks:
  - Unit tests for `checkForUnexplainedUnderstaffing` covering all branches: documented reasons, genuine shortage, leave-blocked staff, PRN without availability, inactive staff, and the suspicious (bug-signal) path.
  - Full pipeline test with a 25-staff / 7-day / 14-shift ICU fixture where each shift uses `requiredStaffCount = 5` (Green band: 4 RNs + 1 CNA) and `requiresChargeNurse = true`. Verifies full coverage, charge nurse assignment, no overlapping shifts, local-search preservation, and a named regression test for the v1.5.5 bug.

- **Runtime audit check in `runner.ts`**: after generating the Balanced schedule, calls `checkForUnexplainedUnderstaffing` and records `suspiciousUnderstaffingCount` and `suspiciousUnderstaffing` in the audit log's `newState`. A count of 0 means the scheduler is working correctly; a non-zero count flags a logic issue for investigation.

- **Tests run as part of `npm run build`**: `package.json` build script updated to `npm run test && npm run db:push && npm run db:seed && next build`. A failing test now blocks the build, preventing broken scheduler logic from shipping.

### Fixed

- **Seed FK delete order** (`src/db/seed.ts`): `open_shift.filledByAssignmentId` and `open_shift.originalStaffId` have no `ON DELETE CASCADE`. If a user used the Open Shifts feature before running a build, those rows blocked `DELETE FROM assignment`, causing `FOREIGN KEY constraint failed` in the seed. Added explicit `DELETE FROM open_shift`, `DELETE FROM generation_job`, and `DELETE FROM staff_holiday_assignment` in the correct order before their parent tables.

- **Stale `patient-ratio` tests** (`src/__tests__/rules/patient-ratio.test.ts`): two tests still expected the pre-v1.5.1 RN+LPN counting behaviour. Updated to reflect the current RN-only AACN standard: "flags when there are patients but no RNs assigned" (corrected message) and "does NOT count LPNs toward the RN ratio" (corrected assertion).

### Files Modified

- `src/lib/engine/scheduler/validate-output.ts` — new file
- `src/__tests__/integration/scheduler-output.test.ts` — new file
- `src/lib/engine/scheduler/runner.ts` — import and call `checkForUnexplainedUnderstaffing`; include in audit `newState`
- `package.json` — `build` script prepends `npm run test &&`
- `src/db/seed.ts` — FK-safe delete order with missing tables added
- `src/__tests__/rules/patient-ratio.test.ts` — stale test assertions corrected

---

## [1.5.5] - 2026-03-04

### Fixed

- **Auto-scheduler now fills shifts to the census-band-aware required count.**

  The scheduler was filling Day shifts to 4 and Night shifts to 3 even when the Green census tier
  (4 RNs + 1 CNA = 5 total) was applied. The root cause: `greedy.ts` and `repair.ts` both compute
  `required = shift.requiredStaffCount + shift.acuityExtraStaff`. When a `censusBandId` is set, the
  acuity API correctly zeroes `acuityExtraStaff` to prevent double-counting, but `requiredStaffCount`
  remained the shift definition's base count (4 for Day, 3 for Night) — not the census band total.

  Fix: `buildContext` in `rule-engine.ts` now adds a pass after loading census bands. For every shift
  that has a `censusBandId` set, it overrides `requiredStaffCount` with `band.requiredRNs + band.requiredCNAs`
  and clears `acuityExtraStaff` to 0. This keeps the fix entirely in one place and ensures the
  scheduler, repair phase, and rule engine all see a consistent, census-aware required count.

  The display API already computed this correctly via `getEffectiveRequired()`. The grid now shows
  the same required count that the scheduler targets (e.g. "5/5" when staffed for Green, "3/5" when
  understaffed), eliminating the false "4/4 — fully staffed" display that hid real violations.

### Files Modified

- `src/lib/engine/rule-engine.ts` — `buildContext` overrides `requiredStaffCount` from census band when `censusBandId` is set

---

## [1.5.4] - 2026-03-04

### Fixed

- **Excel import no longer destroys census tier colors.**

  Importing an Excel file deleted all census bands and recreated them without the `color` field, causing every band to fall back to the schema default `"green"`. This meant all tiers displayed as "Green — Normal" regardless of the actual tier and the census tier system stopped working after any import.

  Fixes applied:
  - `createDefaultCensusBands` (fallback when no Census Bands sheet is provided) now explicitly sets `color` for each of the four default bands: `blue`, `green`, `yellow`, `red`.
  - When a Census Bands sheet is present but rows have no Color column, colors are derived automatically by sorting each unit's bands by `minPatients` and assigning `blue → green → yellow → red` in order.
  - The export (`GET /api/import`) now includes a "Color" column in the Census Bands sheet so round-trip import/export preserves colors.
  - The Excel template now includes a Census Bands sheet with the Color column and four example rows.
  - The Excel parser (`parseCensusBandsSheet`) now reads the "Color" or "Tier" column and stores it in `CensusBandImport`.

- **Newly created schedules now start with Green tier on every shift.**

  Schedule creation (`POST /api/schedules`) built shift instances with `acuityLevel = null` and `censusBandId = null`. Because the `getEffectiveRequired` fallback Priority 2 requires `acuityLevel` to be non-null, all new shifts fell through to `baseRequired` regardless of census tier settings. The schedule API now looks up the Green census band for the unit and seeds every new shift with `acuityLevel = "green"` and `censusBandId` pointing to the Green band. This ensures the grid always shows census-aware required counts, and the manager only needs to change tiers that deviate from normal on the Census page.

### Files Modified

- `src/lib/import/parse-excel.ts` — `CensusBandImport` gains `color?` field; `parseCensusBandsSheet` reads Color/Tier column; `generateTemplate` adds Census Bands sheet
- `src/app/api/import/route.ts` — `createDefaultCensusBands` sets explicit colors; `importData` derives and persists color on census band insert; `exportCurrentData` includes Color column
- `src/lib/schedules/build-shifts.ts` — `ShiftInsertValues` gains `acuityLevel` and `censusBandId`; `buildShiftInserts` accepts and propagates default tier
- `src/app/api/schedules/route.ts` — looks up Green band for the unit and passes it to `buildShiftInserts`

---

## [1.5.3] - 2026-03-04

### Fixed

- **Schedule grid now correctly shows required count from census tier for all shifts.**

  Two bugs prevented the v1.5.2 `getEffectiveRequired` fix from working in practice:

  1. **Seed data had no `censusBandId`** — every shift created by `db:seed` had `censusBandId = null`. With no band ID stored, the lookup fell through to `actualCensus` (which matched the Green band, not the actual acuity set on the shift), causing the grid to show the wrong required count.

  2. **No `acuityLevel + unit` fallback** — even when a user saves a census tier through the Census page (which correctly writes `censusBandId`), a subsequent `npm run build` re-seeds the database with new UUIDs for census bands, making the stored `censusBandId` stale and the lookup would silently fail.

  The schedule grid now uses a three-priority lookup in `getEffectiveRequired`:
  - **Priority 1:** Direct `censusBandId` ID lookup (correct under normal conditions)
  - **Priority 2:** `acuityLevel + unit` color match — e.g. "yellow" + "ICU" → finds the Yellow ICU band regardless of UUID stability. Handles stale IDs and seeded shifts.
  - **Priority 3:** `actualCensus` numeric range lookup (legacy path — keeps `Math.max` so base is floor)

  Blue and Yellow tier selections no longer apply `Math.max` against the base required count, so Blue can legitimately reduce staffing below the shift definition default (low census = send staff home).

### Files Modified

- `src/db/seed.ts` — build `bandIdByColor` map after creating census bands; seeded shifts now include `censusBandId`
- `src/app/api/schedules/[id]/route.ts` — add `defUnit` to shifts query; `getEffectiveRequired` updated with `acuityLevel + unit` fallback

---

## [1.5.2] - 2026-03-03

### Fixed

- **Census page: unset shifts now default to Green tier on page load.**

  Shifts with no acuityLevel previously showed "Select tier…" in the dropdown, requiring the manager to explicitly select Green even when nothing had changed from the normal baseline. The page now pre-populates `pending` with Green for every unset shift as soon as both shifts and bands have loaded. The manager can still change the tier before saving; only the initial blank is filled in.

- **Band Thresholds tab: tier color labels and dots now display correctly.**

  The Tier column on both the Census page Band Thresholds tab and the Rules → Census Bands tab was showing the raw database band name ("Low Census", "Normal Census", etc.) and all dots appeared green. The column now derives the label from the tier color ("Blue — Low Census", "Green — Normal", "Yellow — Elevated", "Red — Critical") and the dot color correctly reflects the tier (blue, green, yellow, red).

- **Schedule grid now reflects census tier staffing requirement.**

  Selecting a tier on the Census page writes `censusBandId` to the shift but leaves `actualCensus` as null. The `getEffectiveRequired()` helper in the schedule detail API previously only checked `actualCensus` for a band match, so it fell back to the shift definition's base count — making the shift appear fully staffed even when the selected tier required more people. The function now checks `censusBandId` first (direct tier lookup by ID, no `Math.max` so Blue low-census can correctly require fewer staff than the base), then falls back to `actualCensus` for the legacy numeric path.

### Files Modified

- `src/app/census/page.tsx` — Green-default useEffect; tier color labels in Band Thresholds tab
- `src/app/rules/page.tsx` — `CENSUS_TIER_LABEL` constant; tier color labels in Census Bands tab
- `src/app/api/schedules/[id]/route.ts` — `getEffectiveRequired` checks `censusBandId` first

---

## [1.5.1] - 2026-03-03

### Fixed

- **Patient-to-nurse ratio rule corrected to RN-only counting.**

  The rule previously counted both RNs and LPNs as "licensed staff" when evaluating the 2:1 ICU nurse:patient ratio. Per AACN standards and state law, the ICU ratio is specifically RN-to-patient: LPNs cannot perform IV push medications, patient admissions, or blood administration in ICU settings and cannot substitute for RNs in the clinical ratio. The rule now counts RNs only. LPNs assigned to a shift still count toward total headcount (min-staff rule) but no longer inflate the ratio denominator.

- **ICU census band staffing numbers corrected for strict 2:1 RN:patient ratio.**

  The previous Green band required 3 RNs for up to 8 patients (8 ÷ 3 = 2.67:1 — a ratio violation). All tier RN counts have been increased so that the `requiredRNs` value alone satisfies the 2:1 standard at the peak patient count for each tier:

  | Tier   | Patient Range | RNs (before) | RNs (after) | Ratio at peak  |
  | ------ | ------------- | ------------ | ----------- | -------------- |
  | Blue   | 1 – 4 pts     | 2            | 2           | 4 ÷ 2 = 2:1 ✓  |
  | Green  | 5 – 8 pts     | 3            | **4**       | 8 ÷ 4 = 2:1 ✓  |
  | Yellow | 9 – 10 pts    | 4            | **5**       | 10 ÷ 5 = 2:1 ✓ |
  | Red    | 11 – 12 pts   | 5            | **6**       | 12 ÷ 6 = 2:1 ✓ |

  `requiredLPNs` set to 0 for all ICU bands — ICU scope-of-practice does not include LPN staffing targets.

### Added

- **Census Bands are now inline-editable on the Rules page.**

  The Rules → Census Bands tab previously showed a read-only table. Each row now has an **Edit** button that switches the row to inline inputs for `minPatients`, `maxPatients`, `requiredRNs`, `requiredLPNs`, `requiredCNAs`, `requiredChargeNurses`, and `patientToNurseRatio`. Saving calls the existing `PUT /api/census-bands` endpoint and refreshes the row without a page reload. Only one row is editable at a time.

### Changed

- **"Charge Nurses" column now labeled "(in RN count)"** on both the Rules → Census Bands tab and the Census page Band Thresholds tab. The charge nurse is one of the RNs — not a separate additional person — and the previous column header was misleading.

### Files Modified

- `src/lib/engine/rules/patient-ratio.ts` — RN-only ratio counting; updated rule name and comments
- `src/db/seed.ts` — corrected ICU census band RN counts; `requiredLPNs` = 0; updated rule description
- `src/app/rules/page.tsx` — inline editing for Census Bands rows; `requiredLPNs` column; Charge note
- `src/app/census/page.tsx` — Charge Nurses column clarification note
- `RULES_SPECIFICATION.md` — §3.3 updated; document version bumped to 1.5.1

---

## [1.5.0] - 2026-03-03

### Added

- **Daily Census Management page (`/census`) with a 4-tier Blue / Green / Yellow / Red color system.**

  Patient census was previously entered as a raw number inside the individual shift assignment dialog, forcing the nurse manager to open each shift separately. This has been replaced with a dedicated Census page accessible from the sidebar.

  **Tab 1 — Daily Census:** The manager selects a date (with prev/next navigation), sees all shifts for that day, and picks a census tier from a color-coded dropdown. Saving writes both `acuityLevel` and `censusBandId` to every affected shift in a single batch — one page, one save, all shifts for the day.

  **Tab 2 — Band Thresholds:** A read-only reference table showing the patient ranges and staffing requirements for each census tier per unit. Links to Rules → Census Bands for editing.

- **4 census tiers unified with the census band configuration.**

  The four existing census bands (Low, Normal, High, Critical) now each carry a `color` field (`blue`, `green`, `yellow`, `red`). This links the operationally meaningful color tier to the staffing-requirements record in a single lookup, eliminating the two-step count → band → staffing chain.

  | Tier      | Meaning         | Triggers                        |
  | --------- | --------------- | ------------------------------- |
  | 🔵 Blue   | Low occupancy   | Low census protocol (send home) |
  | 🟢 Green  | Normal census   | Standard staffing               |
  | 🟡 Yellow | Elevated census | Call in extra staff             |
  | 🔴 Red    | Critical census | All hands on deck               |

- **Rules → Census Bands tab now shows color dots** next to each band name (🔵🟢🟡🔴) for quick visual identification.

- **New API endpoint `GET /api/census?date=YYYY-MM-DD`** returns all shifts for a given date joined with their shift definition (name, type, unit, start/end time, current tier).

### Changed

- **Assignment dialog: patient census input removed; replaced with a read-only census tier badge.**

  The per-shift number input ("Enter patient count" / Update button) has been removed. When a census tier has been set on the Census page, the assignment dialog now shows a small color-coded badge (e.g., "🟡 Elevated") with a link to the Census page. If no tier is set the badge is omitted.

- **Rule engine: `min-staff` now uses `censusBandId` directly when set.**

  Previously the minimum-staffing rule looked up the census band by matching `actualCensus` against patient-count ranges. When a tier is selected from the Census page, `censusBandId` is set on the shift. The rule now prefers a direct ID lookup, which is faster and avoids edge-case mismatches at band boundaries. The legacy count-range lookup is retained as a fallback for shifts that only have `actualCensus` set.

- **Acuity extra-staff modifier zeroed when `censusBandId` is set.**

  Each census band's staffing spec is now absolute (requiredRNs + requiredCNAs define the total). Setting `censusBandId` clears `acuityExtraStaff` to 0 in the `POST /api/shifts/[id]/acuity` handler to prevent double-counting with the unit-level `acuityYellowExtraStaff` / `acuityRedExtraStaff` modifiers.

### Files Modified

- `src/db/schema.ts` — `color` column added to `censusBand` table; `shift.acuityLevel` enum extended to include `"blue"`
- `src/db/seed.ts` — census band inserts now include `color` field
- `src/app/api/census/route.ts` — **NEW** — `GET /api/census?date=` endpoint
- `src/app/api/census-bands/route.ts` — `color` included in POST and PUT body handling
- `src/app/api/shifts/[id]/acuity/route.ts` — accepts `censusBandId`; zeroes `acuityExtraStaff` when band is set
- `src/app/census/page.tsx` — **NEW** — Daily Census page (2 tabs)
- `src/components/layout/sidebar.tsx` — Census nav item added (Activity icon)
- `src/components/schedule/assignment-dialog.tsx` — census input removed; read-only tier badge added; `onCensusChange` prop removed
- `src/components/schedule/schedule-grid.tsx` — `acuityLevel` added to `ShiftData` interface
- `src/components/schedule/shift-violations-modal.tsx` — `acuityLevel` added to `ShiftData` interface
- `src/app/schedule/[id]/page.tsx` — `acuityLevel` added to `ShiftData`; `handleCensusChange` and `onCensusChange` prop removed
- `src/lib/engine/rules/types.ts` — `censusBandId` added to `ShiftInfo`
- `src/lib/engine/rule-engine.ts` — `censusBandId` passed when building `ShiftInfo`
- `src/lib/engine/rules/min-staff.ts` — direct `censusBandId` lookup takes priority over count-range fallback
- `src/app/rules/page.tsx` — color dot badge added to Census Bands tab

---

## [1.4.35] - 2026-03-02

### Fixed

- **Coverage Requests dialog: "Charge nurse qualified" no longer appears twice for qualified candidates.**

  The text was being added to `reasons[]` in `find-candidates.ts` (all three tier builders) _and_ again as a hardcoded JSX bullet in `open-shifts/page.tsx`. The redundant JSX block has been removed; `reasons[]` is the single source of truth.

- **Coverage Requests dialog is now scrollable.**

  The `DialogContent` was missing `max-h-[85vh] overflow-y-auto`, so dialogs with many candidates or a tall charge nurse warning banner could overflow off screen with no way to scroll. The dialog now behaves identically to the Callouts replacement dialog.

- **"PRN Import Template" no longer appears in the Schedule Builder.**

  The archived anchor schedule (ID `00000000-0000-0000-0000-000000000001`) used as a foreign-key target for `prn_availability` records was being returned by `GET /api/schedules` alongside real schedule periods. The GET handler now filters out any schedule with `status = 'archived'`, so the synthetic anchor row is hidden from the UI without deleting the DB record (which would break PRN availability data).

### Files Modified

- `src/app/open-shifts/page.tsx` — removed duplicate "Charge nurse qualified" JSX bullet; added `max-h-[85vh] overflow-y-auto` to `DialogContent`
- `src/app/api/schedules/route.ts` — GET query now excludes `status = 'archived'` rows

---

## [1.4.34] - 2026-02-28

### Added

- **Candidate recommendations now show a Pros / Cons breakdown on both the Callouts and Coverage Requests pages.**

  Previously all candidate information was presented as a flat bullet list with no distinction between strengths and trade-offs. Critical risks were buried — most importantly, if the original nurse held the charge role, a non-qualified replacement could be approved without any visible warning.

  **Pros (green ✓):** float/PRN source, competency match, reliability signals, charge-qualified confirmation (when the original was charge).

  **Cons (amber/red ✗):** overtime cost (`isOvertime`), weekend burden (≥ 3 weekends already worked this period), consecutive-day fatigue (≥ 4 consecutive days before the shift), and — in red — "Not charge nurse qualified — hard rule violation" when the original was charge but this candidate is not.

  **Charge nurse warning banner:** a prominent banner appears at the top of the dialog when the original nurse held the charge role and no recommended candidate is charge-qualified.

- **Two new scheduling signals computed for every candidate:** `weekendsThisPeriod` (count of weekends worked in the current schedule period) and `consecutiveDaysBeforeShift` (count of consecutive working days immediately before the target shift). These are computed from live DB data each time escalation options are requested, so they reflect the most current schedule state.

- **Coverage requests API now exposes `originalWasChargeNurse`** via a left join on the original assignment record, enabling the Coverage Requests page to show the charge nurse warning banner.

### Files Modified

- `src/lib/callout/escalation.ts` — `weekendsThisPeriod` and `consecutiveDaysBeforeShift` added to `ReplacementCandidate` interface and computed via two new helper functions; overtime text removed from `reasons` array (now surfaced as a con in the UI)
- `src/lib/coverage/find-candidates.ts` — `isChargeNurseQualified`, `weekendsThisPeriod`, and `consecutiveDaysBeforeShift` added to `CandidateRecommendation` interface and populated for all tiers (float, PRN, overtime, agency); overtime text removed from reasons in the overtime tier
- `src/app/api/open-shifts/route.ts` — GET handler adds `originalWasChargeNurse` via `aliasedTable` left join on `assignment`
- `src/app/callouts/page.tsx` — interface updated; charge nurse banner improved; candidate card restructured with Pros / Cons sections
- `src/app/open-shifts/page.tsx` — interfaces updated; charge nurse warning banner added; candidate card restructured with Pros / Cons sections

---

## [1.4.33] - 2026-02-28

### Fixed

- **Audit trail text no longer overlaps columns.**

  The description column previously used an invalid Tailwind class (`wrap-break-word`) and the table had no `table-fixed` layout, so column widths were ignored by the browser and long descriptions pushed into adjacent columns. The table is now rendered with `table-layout: fixed` and the description cell overrides the Radix `TableCell` default `whitespace-nowrap` with `whitespace-normal`, so text wraps within the allocated column width.

- **Audit entries now appear in correct chronological order.**

  Audit writes that went directly to `db.insert(exceptionLog)` (leave approval, callout creation from leave, open shift fill/cancel) were omitting `createdAt`, letting SQLite default to `datetime('now')` which produces a space-separated UTC string (e.g. `2026-02-28 10:04:06`). Entries written through `logAuditEvent` used `new Date().toISOString()` which produces a T-separated string (e.g. `2026-02-28T10:04:06.000Z`). Because space (ASCII 32) sorts before T (ASCII 84), all T-format entries appeared above all space-format entries regardless of actual wall-clock time. All direct `db.insert(exceptionLog)` calls now explicitly pass `createdAt: new Date().toISOString()`, and `logAuditEvent` in `logger.ts` also sets `createdAt` explicitly.

- **Leave approval callout audit logged with correct entity ID and staff name.**

  When a leave approval triggered an urgent callout (shift within the callout threshold), the callout insert used `.run()` which discards the returned row, so the audit entry used `a.assignmentId` as the entity ID instead of the new callout's own ID. The description also embedded the raw staff UUID instead of the staff's full name. The insert is now `.returning().get()` so `newCallout.id` is captured and used as `entityId`, and `staffName` is resolved before the function is called and passed through to the description string.

- **Schedule generation progress tracker replaced static label with animated step indicator.**

  The progress overlay during schedule generation previously showed a static line "Running 3 variants in parallel (Balanced, Fairness-Optimized, Cost-Optimized)…". This has been replaced with a three-column step tracker that highlights the currently active variant (Balanced / Fairness / Cost) in real time based on the job's reported progress percentage, and marks completed steps with a check mark.

### Files Modified

- `src/app/audit/page.tsx` — `table-fixed w-full` on table, `whitespace-normal` on description cell, `ExpandableText` component removed, time cell split to date + time lines
- `src/lib/audit/logger.ts` — explicit `createdAt: new Date().toISOString()` on all inserts
- `src/app/api/staff-leave/[id]/route.ts` — callout insert changed to `.returning().get()`, `newCallout.id` as audit entityId, `staffName` passed to `handleLeaveApproval`, `createdAt` added to all direct audit inserts
- `src/app/api/open-shifts/[id]/route.ts` — `createdAt: new Date().toISOString()` added to all four direct audit inserts (agency fill, approve fill, legacy fill, cancel)
- `src/app/scenarios/page.tsx` — animated 3-step tracker replacing static progress label

---

## [1.4.32] - 2026-02-28

### Fixed

- **Railway production build no longer fails on the scenarios page.**

  Next.js 15+ requires components that call `useSearchParams()` to be wrapped in a `<Suspense>` boundary, or the build fails with a static generation error. The scenarios page was calling `useSearchParams` at the top level of a client component without a boundary. The page is now split into a thin `ScenariosPage` shell (the default export) that wraps `ScenariosPageContent` in `<Suspense>`, which satisfies the Next.js build requirement.

### Files Modified

- `src/app/scenarios/page.tsx` — `ScenariosPageContent` extracted and wrapped in `<Suspense>` inside the default export

---

## [1.4.31] - 2026-02-26

### Fixed

- **Callout fill no longer silently drops audit entries when the replacement is already assigned to the shift.**

  The `PUT /api/callouts/[id]` handler inserts a replacement assignment after marking the callout filled. If the replacement staff already had an assignment on that shift (e.g. a double-submit or an edge case where they appear in both the schedule and the escalation list), the `UNIQUE(shiftId, staffId)` constraint on the assignment table caused an uncaught exception. Because `better-sqlite3` auto-commits each statement, the `callout.status = "filled"` update was already persisted when the error occurred, and both subsequent `logAuditEvent` calls (`manual_assignment` and `callout_filled`) were never reached. The assignment insert is now wrapped in a try-catch; a UNIQUE constraint failure skips the duplicate insert but execution always falls through to write the `callout_filled` audit event.

- **Callout fill UI no longer silently ignores a server error response.**

  `handleFillCallout` previously had no check on the fetch response status. If the PUT returned a non-2xx response for any reason, the escalation dialog would close as if successful while nothing was written to the DB or audit trail. The function now checks `res.ok` and shows an alert with the server error message so the manager knows the fill did not complete.

- **Audit Trail page now has a Refresh button.**

  The audit trail page only re-fetched log data when a filter value changed. If the user kept the page open in a tab and performed callout or leave actions elsewhere, the page would display stale data with no way to reload short of changing a filter or navigating away and back. A "Refresh" button has been added next to Export CSV to trigger an immediate re-fetch without changing any filter.

### Files Modified

- `src/app/api/callouts/[id]/route.ts` — try-catch around assignment insert; `callout_filled` audit always written
- `src/app/callouts/page.tsx` — `res.ok` check in `handleFillCallout`; alert on error
- `src/app/audit/page.tsx` — Refresh button added to page header

---

## [1.4.30] - 2026-02-26

### Changed

- **Callout Management — replacement name, shift context, and detail view.**

  The callout history table previously showed only "Filled" where the replacement nurse's name should appear, because the GET API never joined the staff table a second time for the replacement record. The API now joins `staff` twice (aliased), and also joins `shift` + `shiftDefinition` to surface the shift date and shift type. The history table now shows the replacement nurse's full name, the shift date and type, and the callout reason detail inline. A "View" button opens a detail dialog for resolved callouts showing: shift, reason, called-out timestamp, replacement, source, resolved timestamp, and any escalation steps taken.

- **Callout and leave audit log descriptions now use staff names instead of UUIDs.**

  Callout POST and PUT audit entries previously embedded raw UUIDs (`Callout logged for staff <uuid>`). Both routes now look up the staff name before writing to the exception log, producing readable entries (`Callout logged for Maria Garcia (sick)`, `Callout filled — John Smith assigned via overtime`).

- **Leave Management — denial reason required, detail view, day count, submitted date.**

  Denying a leave request now opens a dedicated dialog requiring a written denial reason before the denial can be confirmed. The API enforces this server-side (HTTP 400 if `denialReason` is absent on a `denied` status change). The leave list no longer truncates notes; all requests now have a "View" button that opens a detail dialog showing: staff, leave type, date range with day count, status, submitted timestamp, and (depending on status) either the approval timestamp/approver or the denial reason. Duration in calendar days is now shown inline on the list.

- **Leave audit trail now includes `leave_requested` events.**

  The POST `/api/staff-leave` route previously wrote no audit entry when a leave request was created. It now logs a `leave_requested` event with the staff name, leave type, and date range. The `leave_approved` and `leave_denied` entries previously embedded staff UUIDs in the description; these now use the staff name and include the denial reason when applicable.

- **Audit Trail — text overflow fixed, new filters, CSV export.**

  Long UUID strings in description cells caused text to overlap adjacent columns. The description cell now uses `wrap-break-word`. Added entity filters for Leave and Swaps (previously absent from the dropdown). Added a date range filter (`from` / `to`) backed by API support (`gte`/`lte` on `createdAt`). Added an Export CSV button that downloads the current filtered view. Action label map extended to cover `leave_requested`, `leave_approved`, `leave_denied`, `schedule_auto_generated`, `open_shift_created`, `open_shift_filled`, and swap variants.

### Files Modified

- `src/app/api/callouts/route.ts` — alias join for replacement staff, shift/shiftDefinition join, readable audit descriptions
- `src/app/api/callouts/[id]/route.ts` — readable audit descriptions using staff names
- `src/app/api/staff-leave/route.ts` — return `submittedAt`, `approvedAt`, `approvedBy`, `denialReason`, `reason`; add `leave_requested` audit event
- `src/app/api/staff-leave/[id]/route.ts` — require `denialReason` on denial (400 if absent), readable audit descriptions with staff name and denial reason
- `src/app/api/audit/route.ts` — `from`/`to` date range filter params; limit raised to 200
- `src/app/callouts/page.tsx` — replacement name column, shift column, reason detail, detail dialog
- `src/app/audit/page.tsx` — overflow fix, Leave/Swap entity filters, date range UI, CSV export, extended action labels
- `src/app/leave/page.tsx` — day count, submitted date column, required denial reason dialog, detail dialog, View button for all statuses

---

## [1.4.29] - 2026-02-26

### Changed

- **Local search upgraded from hill climbing to Late Acceptance metaheuristic.**

  The previous local search accepted a swap only when it strictly reduced the total penalty (steepest-descent hill climbing). Hill climbing gets permanently stuck once no immediate improvement exists, even if a short sequence of neutral or slightly-worse moves would lead to a much better solution. Replaced with Late Acceptance (Burke &amp; Bykov, 2012): a move is accepted if it scores no worse than the solution 200 iterations ago. This lets the search cross shallow local optima and score plateaus while remaining deterministic and parameter-free (no cooling schedule to tune). The best solution seen during the run is tracked separately and returned.

- **Local search is now reproducible via a seed.**

  The local search previously called `Math.random()` directly. Replaced with a seeded `mulberry32` PRNG. `runner.ts` generates one base seed per generation job, derives three independent variant seeds from it, and records both in the audit log (`exception_log.newState`). `generateSchedule` falls back to a time-based seed when called without one, so the API is backwards compatible.

### Files Modified

- `src/lib/engine/scheduler/local-search.ts` — `mulberry32` PRNG, Late Acceptance, seed parameter, bestAssignments tracking
- `src/lib/engine/scheduler/index.ts` — `generateSchedule` accepts optional seed, passes to `localSearch`
- `src/lib/engine/scheduler/runner.ts` — generates baseSeed + 3 variant seeds, records in audit log

---

## [1.4.28] - 2026-02-26

### Fixed

- **Coverage candidate finder: three bugs corrected in `find-candidates.ts`.**

  1. **Rest-hours formula (primary fix — was excluding available staff).** The D-1 rest calculation used `newStartHour − prevEndHour`, which treats both ends as being on the same calendar day. A nurse finishing a day shift at 19:00 on D-1 has 24 hours of rest before a shift starting 19:00 on D, but the formula computed 0 hours and silently excluded them. The correct formula spans midnight: `24h − prevEnd + newStart` for a regular D-1 shift, `newStart − prevEnd` for an overnight D-1 shift (which ends early on D). Also added a D+1 check that was entirely missing: if the candidate has a shift on the day after the new shift, the code now verifies they have ≥10 hours rest after finishing it.

  2. **Role rank check (was surfacing CNAs for RN vacancies).** The three tier functions (float, PRN, regular) had no role compatibility check. A CNA could appear as a recommended candidate for an RN vacancy because the only filter was unit qualification. Added `ROLE_RANK` and `buildVacancyContext` which looks up the original staff member's role; candidates whose role rank is below the vacancy rank are skipped entirely.

  3. **Scoring imbalance (was suppressing better-qualified regular staff).** Flat base scores of 100/80/60 for float/PRN/regular gave PRN a structural +20 advantage that no amount of competency difference could overcome — a Level 2 PRN CNA outranked a Level 4 regular RN. Replaced with competency-relative scoring: `effectiveLevel × 10 + source bonus (30/20/10)`, matching the correct scoring in `escalation.ts`. A non-overtime regular nurse at the same competency level as a PRN nurse now scores identically (overtime source bonus 10 + non-OT bonus 10 = 20 = PRN source bonus 20). Charge nurse awareness added: if the original assignment carried the charge role, candidates who are charge-nurse-qualified receive a +15 bonus, surfacing Level 4+ staff appropriately.

- **Schema: `open_swap_approved` added to `exceptionLog.action` enum.**

  The v1.4.27 open-swap approval path inserted an audit log with action `"open_swap_approved"`, but that value was not in the schema enum, causing a TypeScript error. Added to the allowed values.

- **Schema: `"evening"` added to `staffPreferences.preferredShift` enum.**

  The seed data has used `"evening"` as a shift preference since v1.2.0 but the schema enum only included `"day"`, `"night"`, and `"any"`, causing a long-standing TypeScript error.

### Files Modified

- `src/lib/coverage/find-candidates.ts` — rest-hours formula fix, D+1 check, role rank guard, competency-relative scoring, charge nurse awareness
- `src/db/schema.ts` — `open_swap_approved` action value, `"evening"` preference value

---

## [1.4.27] - 2026-02-25

### Fixed

- **Swap approval now validates hard scheduling rules before performing the swap.**

  Approving a directed swap previously swapped the two staff members' assignment IDs without any eligibility check. This allowed swaps such as a Level 3 nurse taking a charge nurse slot (which requires Level 4+), or a Level 2 nurse being placed on a shift with no Level 4+ supervisor remaining. The `PUT /api/swap-requests/[id]` route now runs five hard-rule checks before performing the swap:

  1. **ICU competency** — both incoming staff members must be Level 2 or above.
  2. **Charge nurse** — if the assignment carries the charge nurse role (`isChargeNurse: true`), the incoming staff must be Level 4 or above.
  3. **Level 2 supervision** — if the incoming staff is Level 2, a Level 4+ coworker must remain on the shift after the swap.
  4. **Approved leave conflict** — staff cannot take a shift on a date covered by approved leave.
  5. **Same-date overlap** — staff cannot take a shift that overlaps with another assignment they already hold on the same date.
  6. **Rest hours** — staff must have at least 10 hours rest between this shift and any adjacent assignment on the day before or day after.

  If any violation is found, the route returns `422 Unprocessable Entity` with a `violations` array and the swap is NOT performed. The swaps page shows a dialog listing each violation with the rule name and description.

- **Approving an open swap request now creates a coverage request.**

  Previously, approving an open swap request (no target staff selected) set the swap status to `approved` but took no further action — the requesting staff member was still scheduled, and no coverage was sought. The approve flow now sets the requesting assignment to `swapped` and creates an `open_shift` coverage record so it appears on the Coverage Requests page for the manager to find a replacement.

### Files Modified

- `src/lib/swap/validate-swap.ts` — **new** pure validation library; exports `validateSwapSide`, `validateSwap`, `shiftsOverlap`, `computeRestGapMins`
- `src/app/api/swap-requests/[id]/route.ts` — validation before directed swap; open swap creates coverage request
- `src/app/swaps/page.tsx` — violation dialog shown when API returns 422
- `src/__tests__/swap/validate-swap.test.ts` — **new** 20-test suite covering all validation rules
- `docs/06-managing-requests.md` — added rest-hours check to the swap validation table

---

## [1.4.26] - 2026-02-25

### Added

- **Shift Swap Request creation UI.**

  The Shift Swap Requests page previously had no way to create a swap request — the page was read-only (approve/deny only). Added a "Log Swap Request" button that opens a dialog matching the style and two-step pattern of the callouts page:

  1. **Requesting staff** — select any staff member, then choose one of their upcoming assignments as the shift they want to swap away.
  2. **Target staff** (optional) — select a second staff member and their assignment for a directed swap, or leave blank to create an open swap request that any eligible staff can be matched to.
  3. **Notes** — optional free-text reason.

  On submit, the dialog calls `POST /api/swap-requests` (existing endpoint). The new request then appears in the table with `pending` status and the manager's usual Approve/Deny actions.

  The existing `PUT /api/swap-requests/[id]` approve flow atomically swaps `staffId` on both assignments — that logic was already in place; only the creation UI was missing.

- **`GET /api/assignments` endpoint.**

  New API endpoint used by the swap request dialog to populate assignment dropdowns. Accepts `?staffId=X` and returns that staff member's upcoming assignments (today onwards, excluding `called_out` and `cancelled`), joined with shift definition and schedule names so the dialog can display human-readable labels (e.g. "Mon, Mar 2 — Day Shift (07:00–19:00) ★ Charge").

- **`src/components/ui/textarea.tsx`** — new Radix-style Textarea component used by the notes field in the swap request dialog.

### Files Modified

- `src/app/swaps/page.tsx` — "Log Swap Request" button, dialog with staff/assignment selectors and notes field
- `src/app/api/assignments/route.ts` — new `GET /api/assignments?staffId=X` endpoint
- `src/components/ui/textarea.tsx` — new UI component

---

## [1.4.25] - 2026-02-25

### Fixed

- **Leave-conflict hard violation no longer fires for called-out nurses.**

  `buildContext` in `src/lib/engine/rule-engine.ts` fetched all assignments for the schedule without filtering by status. This caused `called_out` assignments to be included in the rule evaluation context, so rules like the staff-on-leave check would still fire for staff members who were removed from the shift via the callout or coverage-request workflow. Added `ne(assignment.status, "called_out")` and `ne(assignment.status, "cancelled")` filters to the DB query so the rule engine only evaluates assignments for staff who are actually working the shift.

- **Role-incompatible staff no longer appear as coverage candidates.**

  `getEscalationOptions` in `src/lib/callout/escalation.ts` was classifying role-incompatible candidates (e.g. a CNA for an RN vacancy) as `isEligible: false` and surfacing them in the "ineligible" section of the recommendations list. A CNA cannot perform RN duties under any circumstances, so their presence in any candidate list is misleading. Role rank below the called-out nurse's role now causes the candidate to be skipped entirely rather than flagged as ineligible.

- **Replacement assignment now inherits the charge nurse role from the called-out nurse.**

  `PUT /api/open-shifts/[id]` (approve and fill actions) and `PUT /api/callouts/[id]` all hardcoded `isChargeNurse: false` when creating the replacement assignment. Approving a replacement for a charge nurse vacancy therefore immediately introduced a "Charge Nurse Required" hard violation — and, in ICU shifts with Level 2 staff already present, a "Level 2 Supervision" violation as well. All three route handlers now look up the original assignment's `isChargeNurse` flag and inherit it for the replacement.

### Changed

- **Replacement candidate cards now show ICU competency level, role, and rest hours before the shift.**

  Both the Coverage Requests approval dialog (`src/app/open-shifts/page.tsx`) and the Callout replacement dialog (`src/app/callouts/page.tsx`) previously omitted clinically relevant details that managers need to make the right call:

  - **ICU competency level (Lv X/5)** and **role (RN/LPN/CNA)** — now displayed in the name row of each candidate card so qualifications are visible without navigating to the staff page.
  - **Rest hours before shift** — the hours between the candidate's last preceding shift and the shift being covered. Candidates with ≥24h since their last shift show "24h+". Candidates with a recent preceding shift (e.g., 12h rest after a night shift) show the exact hours. Values below 12h are highlighted in amber with a "short turnaround" label to flag potential fatigue.

  `CandidateRecommendation` in `src/lib/coverage/find-candidates.ts` and `ReplacementCandidate` in `src/lib/callout/escalation.ts` both gained a `restHoursBefore?: number` field. The D-1 rest check in both libraries already computed this value to enforce the ≥10h minimum — it is now also tracked and returned so the UI can display it.

### Files Modified

- `src/lib/engine/rule-engine.ts` — DB query now excludes `called_out` and `cancelled` assignments; added `ne` to drizzle import
- `src/lib/callout/escalation.ts` — role-incompatible staff skipped with `continue` instead of added as ineligible candidates; `restHoursBefore` computed and added to candidate data
- `src/lib/coverage/find-candidates.ts` — `role`, `icuCompetencyLevel`, `restHoursBefore` added to `CandidateRecommendation`; rest tracking added to `checkStaffAvailability`
- `src/app/open-shifts/page.tsx` — candidate cards show role badge, Lv X/5, rest hours
- `src/app/callouts/page.tsx` — candidate cards show rest hours before shift
- `src/app/api/open-shifts/[id]/route.ts` — approve and fill actions inherit `isChargeNurse` from original assignment
- `src/app/api/callouts/[id]/route.ts` — replacement assignment creation inherits `isChargeNurse` from original assignment

---

## [1.4.24] - 2026-02-25

### Fixed

- **Coverage recommendations no longer suggest staff with zero rest hours between same-day shifts.**

  `findCandidatesForShift` in `src/lib/coverage/find-candidates.ts` checked for overlapping shifts on the same date, but a Day shift (07:00–19:00) and a Night shift (19:00–07:00) on the same date share a boundary minute and do not technically overlap. The ≥10-hour rest check only looked at D-1 assignments (overnight shifts ending on the shift's date), so a staff member finishing a Day shift at 19:00 was incorrectly listed as available for the Night shift starting at 19:00. Added `sameDayShiftGapMinutes` helper and a post-overlap rest check that catches adjacent same-day shifts with insufficient gaps.

- **Original nurse now removed from schedule grid when a coverage request is filled.**

  `PUT /api/open-shifts/[id]` (both the `approve` and legacy `fill` actions) created the replacement assignment but never marked the original nurse's assignment as `called_out`. The schedule grid's existing filter already excludes `called_out` assignments; this fix ensures the `open-shifts` approval path sets that status the same way the callout path does.

### Changed

- **Scheduler now runs a targeted weekend-redistribution sweep after the OT sweep (Phase 5).**

  The Fairness Optimized variant was only marginally better than Balanced on fairness (74% vs 69%) despite having a 3× higher weekend equity weight. Root cause: the greedy processes shifts in constraint-difficulty order, not in "spread weekends evenly" order. By the time weekend slots are assigned, staff are already partially committed to constrained weekday ICU slots, leaving fewer degrees of freedom. The random local search rarely targets weekend-heavy staff specifically.

  **Phase 5 — `weekendRedistributionSweep`** — is inserted after the OT sweep. It deterministically iterates over weekend assignments held by staff with above-average weekend counts and tries swapping each with an assignment from a staff member with below-average weekend counts. Accepts the first swap that reduces total weighted penalty and restarts, converging when no improving swap exists. Uses each variant's own weights as the acceptance criterion:
  - **Fairness Optimized** aggressively redistributes (weekend equity weight 3.0)
  - **Balanced** accepts redistribution swaps only when they reduce overall penalty
  - **Cost Optimized** skips swaps that would increase overtime cost

### Files Modified

- `src/lib/coverage/find-candidates.ts` — added `sameDayShiftGapMinutes` helper; same-day adjacent-shift rest check added after overlap check
- `src/app/api/open-shifts/[id]/route.ts` — `approve` and `fill` actions now set original assignment to `called_out`; added `and` to drizzle import
- `src/lib/engine/scheduler/local-search.ts` — new exported `weekendRedistributionSweep` function
- `src/lib/engine/scheduler/index.ts` — imports `weekendRedistributionSweep`; Phase 5 call after OT sweep

---

## [1.4.21] - 2026-02-24

### Fixed

- **Called-out nurse now reliably removed from schedule grid when replacement is assigned.**

  `PUT /api/callouts/[id]` (the "Assign" action in the replacement dialog) creates the replacement assignment but previously did not guarantee that the original nurse's assignment was hidden from the grid. The `POST /api/callouts` route already sets `status = "called_out"` when the callout is first logged, but this defensive update in the PUT handler ensures the original assignment is hidden even in leave-based or manual workflows where the POST may not have been called. The schedule grid already filters out `called_out` assignments; this fix closes the gap where the filter had nothing to act on.

### Changed

- **Log Callout dialog: staff name filter replaces flat assignment dropdown.**

  The "Assignment" dropdown previously listed every staff–shift combination across the full schedule period in a single list (98+ entries for a 2-week ICU schedule), making it very difficult to find a specific person's shift. The dialog now has two sequential steps: first select the staff member from an alphabetically sorted list, then select the specific shift from that person's assignments only. The shift dropdown is hidden until a staff member is chosen.

- **Open callouts now have a "Find Replacement" button in the callout history table.**

  Previously, replacement candidates were shown only in the dialog immediately after logging a new callout. Closing that dialog (e.g. to navigate to the schedule grid and check for rest-hour conflicts) made the candidates permanently inaccessible — there was no way to reopen them. Each open callout row now has a "Find Replacement" button that fetches fresh escalation options and reopens the replacement candidates dialog.

  `GET /api/callouts/[id]` was extended to return `escalationOptions` and `chargeNurseRequired` alongside the callout record, enabling this re-fetch without a new POST.

### Files Modified

- `src/app/api/callouts/[id]/route.ts` — GET now returns `escalationOptions` + `chargeNurseRequired`; PUT ensures original assignment status is set to `called_out`
- `src/app/callouts/page.tsx` — staff filter + shift dropdown in Log dialog; "Find Replacement" button on open rows; `findReplacementForCallout` helper; state reset on dialog close

---

## [1.4.20] - 2026-02-24

### Changed

- **Cost Optimized greedy phase now uses Balanced weights to eliminate structural overtime.**

  After v1.4.19's targeted OT sweep reduced overtime for all variants, Cost Optimized (5 OT) was still producing more overtime than Balanced (3 OT) on the same schedule. The residual gap came from the greedy construction phase: a high OT penalty weight (3.0) caused the greedy to deplete low-hour staff on early, high-priority shifts, leaving high-hour staff for later slots and creating structural overtime patterns that 2-way swaps could not fully resolve post-hoc.

  `generateSchedule` now accepts an optional `greedyWeights` parameter separate from the improvement-phase `weights`. When running Cost Optimized, `BALANCED` is passed as `greedyWeights`: the greedy builds a well-distributed, capacity-aware initial schedule (its actual job), and the variant's cost personality — OT weight 3.0, preference 0.5, agency 5.0 — is then applied fully in local search and the OT sweep, where it can make effective targeted improvements from a better starting point.

  Balanced and Fairness Optimized variants are unaffected; they continue to use their own weights throughout all phases.

### Files Modified

- `src/lib/engine/scheduler/index.ts` — `generateSchedule` gains optional 4th parameter `greedyWeights?: WeightProfile`; greedy phase uses `greedyWeights ?? weights`
- `src/lib/engine/scheduler/runner.ts` — Cost Optimized call passes `BALANCED` as `greedyWeights`

---

## [1.4.19] - 2026-02-24

### Changed

- **Scheduler now runs a targeted OT-reduction sweep after local search (Phase 4).**

  The Cost Optimized variant was paradoxically producing more overtime violations than the Balanced variant (9 OT vs 6 OT in testing). Root cause: the greedy algorithm processes shifts in constraint-difficulty order (most constrained first), not calendar order. A higher overtime penalty weight (3.0) causes the greedy to deplete low-hour staff on early, constrained shifts, leaving high-hour staff to fill later slots and pushing them into overtime. The subsequent random local search (1000 iterations) had only a ~9% chance per iteration of even targeting an OT assignment, making it unlikely to find and correct these cascading decisions.

  **Phase 4 — `overtimeReductionSweep`** — is now inserted after the existing `recomputeOvertimeFlags` pass. It deterministically iterates over every assignment flagged as overtime, tries swapping it with every other assignment on a different shift, and accepts the first swap that reduces total weighted penalty. This exhausts the 2-assignment-swap neighbourhood for OT assignments (e.g. 9 OT × 89 non-OT = 801 combinations per pass) rather than sampling randomly, and repeats until convergence.

  The sweep uses each variant's own penalty weights as the acceptance criterion, so:
  - **Cost Optimized** aggressively accepts OT-reducing swaps (OT weight 3.0 makes each elimination worth ~2× the Balanced equivalent)
  - **Balanced** accepts swaps only where the OT reduction outweighs any soft-rule cost (OT and preference weights are equal at 1.5)
  - **Fairness Optimized** rarely accepts OT swaps because the weekend equity penalty (3.0) typically overrides the OT gain (0.5) — which is the intended behaviour

  Additionally, Cost Optimized random local search iterations were increased from 1000 to 2000 to give the random phase more chance to escape the greedy local optimum before the targeted sweep runs.

### Files Modified

- `src/lib/engine/scheduler/local-search.ts` — added exported `recomputeOvertimeFlags` (moved from `index.ts`) and new `overtimeReductionSweep` function; added `getWeekStart` to state import
- `src/lib/engine/scheduler/index.ts` — removed private `recomputeOvertimeFlags` definition; imports `recomputeOvertimeFlags` and `overtimeReductionSweep` from `./local-search`; Phase 4 call added to `generateSchedule`
- `src/lib/engine/scheduler/runner.ts` — Cost Optimized `localSearchIterations` 1000 → 2000

---

## [1.4.18] - 2026-02-24

### Changed

- **Callout escalation now returns top 3 scored recommendations with reasons.**

  The escalation dialog previously listed every eligible nurse in a flat list sorted only by employment tier (float first, agency last), with competency as a last-resort tiebreaker. A Level 3 float would outrank a Level 5 full-timer even when the called-out nurse was Level 5 — the opposite of what is clinically sensible.

  The function is now score-based, modelled after the coverage-request recommendation engine in `find-candidates.ts`:

  | Signal                                                    | Points        |
  | --------------------------------------------------------- | ------------- |
  | Source tier base (float 100 / PRN 80 / OT 60 / Agency 10) | base          |
  | Available on the date                                     | +50           |
  | Competency ≥ called-out nurse                             | +20           |
  | Absolute competency (per level)                           | +level × 4    |
  | Reliability rating                                        | +rating × 3   |
  | Charge nurse qualified (when required)                    | +15           |
  | Extra shift within 40 h (no OT cost)                      | +10           |
  | Fewer hours scheduled this week                           | +(40−h) × 0.2 |

  A Level 5 full-timer with 12 h this week now outscores a Level 3 float when the called-out nurse was Level 5. Output is limited to **top 3 eligible** + up to 3 ineligible (shown for awareness).

- **Charge nurse vacancy triggers a hard eligibility requirement.**

  If the called-out nurse was the charge nurse (`assignment.isChargeNurse = true`), any candidate without `isChargeNurseQualified` is marked ineligible. An amber banner appears at the top of the dialog to alert the manager.

- **Each candidate shows human-readable recommendation reasons.**

  The dialog card for each candidate now includes a bullet list: source priority, competency match vs. the called-out nurse, charge qualification (when applicable), hours this week (with an orange OT badge when the shift would exceed 40 h), and reliability rating when ≥ 4/5.

### Files Modified

- `src/lib/callout/escalation.ts` — complete rewrite: score-based ranking; charge nurse hard gate; weekly hours batch query; `reasons`, `score`, `hoursThisWeek` fields on `ReplacementCandidate`; output limited to top 3 eligible + 3 ineligible
- `src/app/api/callouts/route.ts` — `chargeNurseRequired` computed from original assignment and included in POST response
- `src/app/callouts/page.tsx` — interface updated; `chargeNurseRequired` state; amber charge banner; per-candidate reason list; hours/OT badge; ineligible divider

---

## [1.4.17] - 2026-02-24

### Fixed

- **Callout escalation candidates now filtered by role compatibility.**

  Previously, `getEscalationOptions()` returned every active staff member regardless of role — CNAs appeared as replacement options for RN positions. The function now applies a role-rank hierarchy (`RN > LPN > CNA`): a candidate must have an equal or higher rank than the nurse who called out. A CNA cannot cover an RN slot; an LPN can cover a CNA slot; an RN can cover any slot.

- **Callout escalation now checks approved leave and adjacent-shift rest.**

  Two additional eligibility gates are now enforced before a candidate is offered as a replacement:
  1. **Approved leave** — any staff member with an approved leave record covering the shift date is ineligible.
  2. **Adjacent-shift rest** — the 10-hour rest rule is checked across date boundaries. If a nurse ended an overnight shift (D-1) within 10 hours of the new shift (D), or if the new shift would leave fewer than 10 hours before a next-day assignment (D+1), the candidate is marked ineligible.

  Ineligible candidates are still shown in the dialog (for manager awareness) but are visually distinguished with a red border, a reason label, and a disabled Assign button.

- **Escalation query rewritten to eliminate N+1 loop.**

  The original code fetched all assignments across the entire DB, then re-queried each shift individually inside `.filter()` to match the date — one DB round-trip per assignment. The rewrite issues a single JOIN query for dates D-1/D/D+1, groups results in memory, and performs all checks in one pass.

- **Schedule grid no longer shows called-out nurses.**

  When a nurse called out, their assignment was marked `called_out` but still rendered on the schedule grid because the API returned all assignments. The `GET /api/schedules/[id]` handler now skips assignments with `status = "called_out"` when grouping by shift.

- **Filling a callout now creates a replacement assignment on the grid.**

  The `PUT /api/callouts/[id]` handler only updated the callout record — it never created a new `assignment` row for the replacement nurse, so the schedule grid never updated. The handler now inserts a `callout_replacement` assignment with the correct `scheduleId`, `isFloat`, and `isOvertime` flags. Float determination is based on whether the replacement staff member's `homeUnit` differs from the schedule's unit.

### Files Modified

- `src/lib/callout/escalation.ts` — complete rewrite: role-rank check, leave check, adjacent-day rest check, efficient batch query; `isEligible` and `ineligibilityReasons` fields added to `ReplacementCandidate`
- `src/app/api/callouts/[id]/route.ts` — `assignment`, `shift`, `schedule`, `staff` imported; replacement assignment inserted in PUT handler
- `src/app/api/schedules/[id]/route.ts` — `called_out` assignments skipped when building `assignmentsByShift`
- `src/app/callouts/page.tsx` — `ReplacementCandidate` interface updated with `isEligible` and `ineligibilityReasons`; escalation dialog shows ineligibility reasons; Assign button disabled when ineligible

---

## [1.4.16] - 2026-02-23

### Added

- **Staff Leave tab in Excel export and template.**

  The Excel file downloaded from `/setup` now includes a "Staff Leave" sheet with every existing leave record (all 7 leave types: vacation, sick, maternity, medical, personal, bereavement, other). The blank template also includes this sheet with 7 example rows spanning March–June 2026 — one per leave type — so it is immediately clear what values are accepted.

  Imported leave rows are inserted into `staff_leave` and the scheduler will block those staff from being assigned during their leave period (same as leaves entered through the UI). Staff are matched by First Name + Last Name. If the name does not match an existing staff member the row is skipped silently.

  The "Staff Leave" sheet is fully backwards-compatible: older Excel files without this sheet import without error.

- **"Evening" shift preference removed from Excel and database.**

  The application only defines Day (07:00–19:00) and Night (19:00–07:00) shift templates. Staff who had `preferredShift = "evening"` set — either through an older Excel import or manual entry — would never have their preference matched, because no evening shift exists. This preference value is now removed everywhere.

  At first export after this update, any staff preferences currently set to "evening" in the database are migrated idempotently to alternating "day" / "night" values (sorted by staff ID, even indices → day, odd indices → night). The template and import parser no longer accept "evening" — incoming values fall through to the `"any"` default.

### Files Modified

- `src/db/schema.ts` — `"evening"` removed from the `preferredShift` enum in `staff_preferences`
- `src/lib/import/parse-excel.ts` — `"evening"` removed from `StaffImport.preferredShift` type and `VALID_PREFERRED_SHIFTS` constant; `LeaveImport` interface added; `leaves` field added to `ImportResult`; `parseLeaves()` function added; `parseExcelFile()` now parses the "Staff Leave" sheet; `generateTemplate()` now includes a "Staff Leave" sheet with 7 sample rows
- `src/app/api/import/route.ts` — `eq` imported from drizzle-orm; idempotent evening migration runs at the start of `exportCurrentData()`; "Staff Leave" sheet added to `exportCurrentData()`; leave records inserted in `importData()` (step 3c); `leaves` count included in validation preview and success response

---

## [1.4.15] - 2026-02-23

### Fixed

- **Scheduler no longer repeats the same weekend roster every period.**

  The greedy algorithm is fully deterministic — given identical inputs, it always picks the same nurse for a given slot. With no memory of prior schedules, every new schedule started with `weekendCount = 0` for all staff. The weekend scoring bonus/penalty only saw within-period history, so the same nurses (those with the highest reliability rating or competency level) always won the tie-break for weekend shifts period after period.

  The fix: at context-build time, `buildContext()` now queries all weekend assignments in the one prior schedule period (a `schedulePeriodWeeks`-week window before the new schedule's start date) and builds a `historicalWeekendCounts` map. This is passed through `SchedulerContext` to `softPenalty()`, which adds the historical count to the in-schedule count before evaluating the bonus/penalty:

  - A nurse who worked 3 weekends last period (at the required quota) enters the new period with an effective count of 3 = already at quota → penalised for additional weekends → scheduler prefers other nurses.
  - A nurse who was light on weekends last period enters below quota → gets the full assignment bonus → scheduler prefers them for weekend slots.
  - New hires and nurses with no historical record start at 0, same as the below-quota case.

  No new database table is required — the existing `assignment` table joined to `shift` has all the data needed. The lookback query runs once per context build and is fast (date-range filter on an indexed column).

### Files Modified

- `src/lib/engine/rules/types.ts` — `historicalWeekendCounts?: Map<string, number>` added to `RuleContext`
- `src/lib/engine/scheduler/types.ts` — same field added to `SchedulerContext`
- `src/lib/engine/rule-engine.ts` — `lt` added to drizzle-orm import; lookback query + map construction added to `buildContext()`; field included in return value
- `src/lib/engine/scheduler/index.ts` — `historicalWeekendCounts` passed through in `buildSchedulerContext()`
- `src/lib/engine/scheduler/scoring.ts` — 9th parameter `historicalWeekendCounts` (default `new Map()`) added to `softPenalty()`; effective weekend count = historical + current-schedule
- `src/lib/engine/scheduler/greedy.ts` — both `softPenalty` calls in `pickBest()` pass `context.historicalWeekendCounts ?? new Map()`
- `src/lib/engine/scheduler/local-search.ts` — `softPenalty` call in `computeTotalPenalty()` passes `context.historicalWeekendCounts ?? new Map()`

---

## [1.4.14] - 2026-02-23

### Changed

- **Overtime and extra-hours violations now display under separate rule names.** Previously both violation types were grouped under the label `"Overtime & Extra Hours"`, which caused two problems: managers could not distinguish a genuine payroll-cost event (>40h at 1.5×) from a scheduling preference issue (above FTE target but still at regular pay), and the violation count shown in the schedule's "By rule" summary conflated these two very different concerns.

  The two cases now emit distinct rule names:

  | Scenario                                 | Rule Name                   | Why                                                                         |
  | ---------------------------------------- | --------------------------- | --------------------------------------------------------------------------- |
  | Nurse's weekly hours exceed 40           | **"Overtime"**              | Triggers FLSA 1.5× pay — a direct payroll cost increase.                    |
  | Nurse exceeds FTE target but stays ≤ 40h | **"Extra Hours Above FTE"** | Paid at regular rate — a scheduling preference concern, not a cost concern. |

  This change makes the violations panel actionable: an "Overtime" flag means a real cost issue that the Cost-Optimized variant actively penalises; an "Extra Hours Above FTE" flag means a part-time nurse was over-scheduled relative to their contracted hours, which is a fairness and workload concern worth reviewing but carries no payroll premium.

  The scenario scores (Cost %, Fairness %, etc.) are computed from `isOvertime` flags on assignments, not from rule violation counts, so they are unaffected by this rename.

### Files Modified

- `src/lib/engine/rules/overtime-v2.ts` — Case 1 violation `ruleName` changed from `"Overtime & Extra Hours"` → `"Overtime"`, `ruleId` unchanged (`"overtime-v2"`). Case 2 violation `ruleName` changed to `"Extra Hours Above FTE"`, `ruleId` changed to `"extra-hours"`. Description wording updated ("above contracted hours").
- `RULES_SPECIFICATION.md` — §4.1 rewritten to document the split; inline changelog updated to v1.4.14.

---

## [1.4.13] - 2026-02-23

### Fixed

- **OT badge now appears on all overtime shifts, not just the one that first crossed 40 hours.**

  Previously, the `isOvertime` flag on each assignment was set during greedy construction in the order shifts were processed — most-constrained first. Weekend shifts (Saturday, Sunday) are harder to fill and therefore processed _before_ the weekday shifts in the same week. As a result, a nurse's Saturday and Sunday assignments were built when the state only showed their hours from earlier in the construction run, not their full calendar-week total. The weekday shift that was processed last (say, Thursday) accumulated the construction-order total and triggered `isOvertime: true`, while Saturday and Sunday remained `false` — even though they sit _after_ Thursday on the calendar and are therefore also overtime hours.

  **Fix:** A `recomputeOvertimeFlags` post-processing pass now runs after all three phases (greedy + repair + local search) complete. It sorts every draft by date/startTime (calendar order), accumulates weekly hours per staff member, and re-marks `isOvertime = true` on every shift where the running total exceeds 40 hours — not just the construction-order trigger. The OT badge in the schedule grid and the assignment dialog now correctly appear on _all_ overtime shifts in the week.

- **Manual assignments now also compute `isOvertime` correctly.** Previously, `handleAssign` in the schedule page did not pass `isOvertime` to the API, so every manually-created assignment was stored with `isOvertime: false` regardless of the nurse's actual weekly hours. The assignment creation API now computes `isOvertime` server-side: it sums the staff member's existing assignments in the same calendar week (via a join through `shiftDefinition` to get `durationHours`) and sets the flag accurately before inserting the new record.

### Files Modified

- `src/lib/engine/scheduler/index.ts` — `AssignmentDraft` and `getWeekStart` imported; `recomputeOvertimeFlags` helper added; called after `localSearch` in `generateSchedule`
- `src/app/api/schedules/[id]/assignments/route.ts` — `shiftDefinition`, `gte`, `lte`, `getWeekStart` imported; shift lookup moved to top of handler; `isOvertime` computed from weekly hours sum before insert; duplicate `shiftRecord` fetch removed

---

## [1.4.12] - 2026-02-23

### Changed

- **Assignment dialog now shows scheduling context for currently assigned staff.** Previously, the "Currently Assigned" section only displayed each nurse's name, role, Charge/OT badges, and competency level. It gave no indication of how many hours that nurse was already working that week or whether their preferences were being honoured. A manager who wanted to consider swapping someone out had to remember those details or navigate elsewhere.

  The dialog now shows a second detail line under each assigned nurse — identical in layout to the detail line already shown for available staff — including:
  - **Xh this week** — total hours in the same week as this shift, _including_ this shift (since the nurse is already assigned). Shown in amber if this puts the nurse above their part-time FTE target.
  - **FTE target** — shown in parentheses for part-time staff only (e.g., `20h this week (20h FTE target)`).
  - **Preference mismatches** — amber labels for a preferred shift type conflict, a preferred day off, or weekend avoidance, exactly as shown for available staff.

  The `isOvertime` badge was already present and remains unchanged — it is the authoritative flag computed when the assignment was made.

  The context is loaded from the same `/api/shifts/[id]/eligible-staff` endpoint, which now also returns already-assigned staff (with `alreadyAssigned: true`) alongside the existing eligible/ineligible pool. The dialog separates them by flag — assigned staff enrich the "Currently Assigned" section; non-assigned staff populate "Available Staff" and "Unavailable" as before.

### Files Modified

- `src/app/api/shifts/[id]/eligible-staff/route.ts` — `StaffInfo` imported; `staffContext` helper extracted; `assignedResults` pass added (skips eligibility check, `alreadyAssigned: true`); both arrays combined in response; non-assigned results gain `alreadyAssigned: false`
- `src/components/schedule/assignment-dialog.tsx` — `alreadyAssigned` added to `StaffOption`; `assignedContext` state (Map) populated from fetch response; "Currently Assigned" rows expanded to `flex-col` layout with preference mismatch + FTE context detail line

---

## [1.4.10] - 2026-02-22

### Fixed

- **Local search no longer corrupts charge nurse assignments or Level 2 supervision.** This was the root cause of hard violations ("Charge Nurse Required", "Level 2 ICU/ER Supervision") surviving even after the repair phase had correctly fixed them.

  The local search improves a schedule by randomly swapping two staff members between different shifts. Two gaps in the swap validity check allowed the search to create new hard violations:

  **Gap 1 — Charge-slot inheritance:** When two assignments are swapped, the code uses `{...a, staffId: b.staffId}` to build the new slot. This spreads all of assignment `a`'s properties — including `isChargeNurse: true` — onto the incoming staff member, regardless of whether that person is actually charge-qualified. A Level 4+ charge nurse could be swapped out and a Level 3 nurse would inherit the `isChargeNurse = true` flag. The individual `passesHardRules` check does not catch this because it only verifies the incoming person's general eligibility for the shift (rest, hours, ICU competency ≥ 2), not whether they can serve as charge nurse. Result: a Level 3 nurse shows the "Charge" badge in the UI, but the charge-nurse hard rule correctly flags the shift as lacking a valid charge nurse.

  **Gap 2 — Level 2 supervision:** When a Level 4+ nurse is swapped out of an ICU/ER shift, any Level 2 nurses already on that shift lose their supervisor. The `passesHardRules` call only validates the incoming staff member's individual eligibility — it does not check whether Level 2 nurses already on the shift are now unsupervised after the Level 4+ departs.

  **Fixes added to `isSwapValid`:**
  1. Block any swap where a non-charge-qualified (or Level 1–3) staff member would inherit a `isChargeNurse = true` slot.
  2. After building the temporary state (both swap candidates removed), check each ICU/ER shift: if it still has Level 2 nurses after removing the outgoing staff, the incoming staff must be Level 4+ or the shift must retain another Level 4+ from its remaining roster. If neither is true, the swap is rejected.

### Files Modified

- `src/lib/engine/scheduler/local-search.ts` — `isICUUnit` imported; two collective constraint guards added to `isSwapValid` before individual `passesHardRules` calls

---

## [1.4.9] - 2026-02-22

### Fixed

- **Part-time nurses working extra hours are now always scheduled before full-time nurses go into overtime.** Previously, the scheduler relied purely on penalty weights to express this preference — an OT penalty of 1.5× could still be outweighed by competing soft penalties (float differential, skill mix, preference mismatch), causing the scheduler to pick a full-time nurse into actual overtime when a part-time nurse was available and eligible. The rule is now enforced as a hard separation in Pass 2 of greedy construction: all eligible candidates are split into a non-OT pool (weekly hours + this shift ≤ 40h) and an OT pool. The non-OT pool is used exclusively when it is non-empty; the full pool is only used as a fallback if every eligible candidate would cause overtime. This guarantees that a 0.5 FTE nurse working above their 20h/week target (extra hours, but no payroll OT cost) is always preferred over a full-time nurse who would cross 40h, regardless of float or preference penalties.

- **Extra-hours violations now appear on every shift above the FTE target, not just the first.** Previously, once a part-time nurse was flagged for going above their standard hours (e.g., 20h/week for a 0.5 FTE nurse), every subsequent shift in the same week showed nothing — even though each additional shift compounded the over-scheduling. The rule now flags every shift in the "above FTE, below 40h" zone. The penalty for each such shift uses only the **marginal** extra hours that shift contributes: if the nurse is already above FTE when this shift starts, the full shift duration is counted as extra; if this is the threshold-crossing shift, only the portion above the FTE target is counted. Actual OT (>40h) continues to be flagged once, on the shift that first crosses 40h.

### Files Modified

- `src/lib/engine/scheduler/greedy.ts` — Pass 2 eligible pool split into `allEligible` / `nonOTEligible`; non-OT candidates used first with OT fallback
- `src/lib/engine/rules/overtime-v2.ts` — removed `extraHoursFlagged` gate; added `prevCumulative` tracking; marginal extra-hours calculation per shift

---

## [1.4.8] - 2026-02-22

### Fixed

- **Hard violations are now automatically repaired after greedy construction.** Previously, if the greedy phase produced a schedule with a charge nurse violation or an understaffed ICU shift, the system left it unresolved and surfaced it to the manager for manual correction. The manager had to open the assignment dialog, find an eligible nurse, and assign them — a manual step that should not have been necessary when eligible staff existed somewhere in the schedule.

  A new **repair phase** runs after greedy construction and before local search. It scans the constructed schedule for hard violations (missing charge nurse, missing Level 4+ ICU supervisor, minimum staffing shortfall) and attempts to fix each one using two strategies:

  **Strategy A — Direct assignment:** If any eligible staff member is not yet on the violated shift, they are assigned immediately. This handles cases where the greedy's charge-protection look-ahead was overly conservative and held back a nurse who was actually available.

  **Strategy B — Swap repair:** If no direct assignment is possible, the repair phase searches for a Level 4+ nurse currently assigned to a _lower-criticality_ shift and moves them to the critical slot. The key mechanism: removing the nurse from their current assignment changes which rolling 7-day windows contain their hours, potentially bringing them under the 60-hour cap for the critical shift. The vacated slot on the donor shift is then back-filled with any eligible (typically less specialised) nurse so the donor shift does not stay short-staffed.

  Repair runs up to three passes so cascading fixes take effect — for example, adding a Level 4+ supervisor to an ICU shift makes Level 2 nurses newly eligible, which the next pass can then use to fill the remaining shortfall.

  A hard violation is preserved in the output (and shown to the manager) only when no eligible candidate exists anywhere in the staff roster — a genuine staffing shortage that no algorithm can resolve without adding more staff.

### Files Modified

- `src/lib/engine/scheduler/repair.ts` — new file; `repairHardViolations(result, context)` function
- `src/lib/engine/scheduler/index.ts` — repair phase inserted between greedy construction and local search

---

## [1.4.7] - 2026-02-22

### Fixed

- **Weekend ICU charge shifts no longer fail in the Fairness-Optimized schedule.** The root cause was algorithmic, not a shortage of charge nurses: the greedy algorithm sorted all ICU charge shifts by date, so Saturday and Sunday slots were always processed _last_. In the FAIR profile, the low overtime weight (0.5) allows charge-qualified nurses to accumulate hours freely Monday–Friday. By the time Saturday or Sunday charge slots were reached, those nurses had often hit the 60-hour rolling-window limit and were ineligible. Adding a new agency charge nurse (Paul Walker) did not fix this — he would also be used up during weekday charge slots before Sunday arrived.

  The fix changes the shift priority order so **weekend ICU charge shifts (Saturday and Sunday) are processed before weekday ICU charge shifts**. Sat/Sun charge slots now get first pick of the Level 4+ pool before any weekday shift has consumed capacity. This is consistent with the "most constrained first" principle: weekend slots are harder to fill because the charge pool is depleted by Friday in the FAIR profile.

  The change applies to all three schedule variants. Balanced and Cost-Optimized are unaffected in practice — their higher overtime penalties already prevent charge pool depletion before weekends.

### Files Modified

- `src/lib/engine/scheduler/greedy.ts` — `getShiftPriority()` split into weekend ICU charge (priority 1) and weekday ICU charge (priority 2); all other priorities shifted down by one

---

## [1.4.6] - 2026-02-22

### Added

- **Agency nurses are now treated as last resort by the auto-scheduler.** Previously, agency staff competed on equal footing with regular employees. Because their FTE is 0 (no weekly hours target), they incurred no overtime penalty and sometimes benefited from the capacity-spreading bonus — the scheduler would pick them _before_ regular staff. A new `agency` weight component in the soft penalty function adds a flat penalty whenever an agency candidate is evaluated, pushing agency to the back of the queue behind full-time, part-time, float pool, and PRN staff. Agency still fills slots that no other candidate can cover — hard rules are never relaxed — but it is no longer chosen ahead of less-expensive staff when alternatives exist. Penalty weights by profile: Balanced 2.5, Fairness-Optimized 1.5 (lighter — accepts agency cost for equitable distribution), Cost-Optimized 5.0 (heaviest — agency markup 2–3× base pay far exceeds any other cost consideration).

- **PRN Available Days column in the Excel import template.** Per_diem (PRN) staff no longer need to manually submit availability through the app before they can appear in auto-generated schedules. Importing the Excel template now includes a "PRN Available Days" column in the Staff sheet. Accepted values: comma-separated day abbreviations (`Mon, Wed, Fri`), keyword patterns (`Weekdays`, `Weekends`, `All`), or any mix of abbreviated/full day names. During import, the system expands the day pattern into specific dates for the next 12 months and creates `prn_availability` records automatically. The scheduling engine then has standing availability to work with on the first run, without requiring a separate submission step. The export (GET) also writes the "PRN Available Days" column, expressing the staff member's availability as a compact pattern (e.g. `Mon, Wed, Fri`) so the Excel round-trip is lossless.

### Files Modified

- `src/lib/engine/scheduler/types.ts` — `agency: number` field added to `WeightProfile` interface
- `src/lib/engine/scheduler/scoring.ts` — agency penalty section (§8) after charge clustering
- `src/lib/engine/scheduler/weight-profiles.ts` — `agency` weight added to all three profiles (BALANCED: 2.5, FAIR: 1.5, COST_OPTIMIZED: 5.0)
- `src/lib/import/parse-excel.ts` — `prnAvailableDays` field in `StaffImport`; `parsePRNAvailableDays()` helper; "PRN Available Days" column parsed in `parseStaffSheet()`; template updated with new column header and per_diem example row
- `src/app/api/import/route.ts` — `expandPRNDatesToNextYear()` helper; `importData()` creates PRN template schedule + `prn_availability` records for per_diem staff; `exportCurrentData()` exports PRN Available Days column using `summarisePRNDates()`

---

## [1.4.5] - 2026-02-22

### Fixed

- **Charge protection look-ahead prevents Sunday ICU hard violations in FAIR schedule.** The FAIR profile's low overtime weight (0.5) allowed charge-qualified Level 4+ nurses to accumulate hours freely through Monday–Saturday, leaving them ineligible (60h rolling window) for Sunday ICU night charge shifts. A look-ahead guard added to the greedy Pass 2 now detects when assigning a Level 4+ nurse to a regular slot would exhaust their 60h capacity for an upcoming ICU charge shift within 7 days — but only blocks the assignment when that nurse is the sole remaining eligible charge candidate. If other charge-qualified nurses are still available for the upcoming shift, the guard does not activate, preserving full candidate selection for regular slots.

- **PRN staff now usable in auto-generated schedules.** The PRN availability lookup was filtered by `scheduleId`, which meant PRN staff with availability submitted for a previous schedule period were invisible to a newly created schedule. The lookup now aggregates all availability dates across all submissions per staff member; the eligibility check is already date-gated, so this change does not schedule PRN staff on dates they did not submit. The practical effect is that standing PRN availability (e.g., "always available Tue/Thu/Sat") is honoured by any new schedule covering those dates, without requiring re-submission every period.

- **Cost-Optimized float penalty reduced from 3.0 to 2.0.** Float differentials (flat hourly add-on, typically \$3–5/hr) are a real but smaller cost than overtime (1.5× base pay). Setting the float penalty equal to the overtime penalty (both at 3.0) overstated the cost of cross-unit assignments. The corrected weight (2.0) still strongly discourages unnecessary floating of regular-unit nurses while accurately reflecting that it is less expensive than overtime.

### Files Modified

- `src/lib/engine/scheduler/greedy.ts` — charge protection look-ahead in Pass 2; pre-computed `icuChargeShifts` array
- `src/lib/engine/scheduler/state.ts` — `wouldExceed7DayHoursAfterAdding()` helper for look-ahead
- `src/lib/engine/rule-engine.ts` — PRN availability loaded across all schedules, aggregated per staff
- `src/lib/engine/scheduler/weight-profiles.ts` — Cost-Optimized float weight 3.0 → 2.0

---

## [1.4.4] - 2026-02-22

### Fixed

- **Assignment dialog now correctly identifies when a shift still needs a charge nurse.** The previous condition checked whether _any_ existing assignment had `isChargeNurse = true`, regardless of competency level. If a Level 3 nurse had been assigned as charge (violating the hard rule), the "Needs charge nurse" badge would disappear and the "Assign as Charge" button would never appear for valid Level 4+ candidates. The check now requires both `isChargeNurse = true` **and** `staffCompetency ≥ 4`, so the dialog accurately reflects that a valid charge nurse is still missing.

- **"Assign as Charge" button gated to Level 4+ nurses.** Previously any `isChargeNurseQualified` nurse would show the "Assign as Charge" button even if their competency level was 1–3. The button is now only offered to nurses with `icuCompetencyLevel ≥ 4`, matching the hard rule requirement in §3.2.

- **Assigning a new charge nurse now demotes the previous charge.** When a manager clicked "Assign as Charge" for a valid Level 4+ nurse, the API inserted the new assignment but left the previous invalid charge (e.g., a Level 3 nurse flagged as charge) in place. The shift then had two charge designations — an invalid one and a valid one — and the hard violation persisted despite the manager's action. The API now clears all existing `isChargeNurse = true` assignments on the same shift before inserting the new charge assignment, ensuring there is exactly one charge nurse and the violation resolves.

### Files Modified

- `src/components/schedule/assignment-dialog.tsx` — `needsCharge` condition now requires `staffCompetency >= 4`; "Assign as Charge" button now requires `icuCompetencyLevel >= 4`
- `src/app/api/schedules/[id]/assignments/route.ts` — demotes existing charge assignments before inserting a new charge nurse

---

## [1.4.3] - 2026-02-22

### Changed

- **Balanced variant overtime weight raised from 1.0 to 1.5.** In the Balanced scheduler, actual overtime (>40h) was previously less expensive than some preference violations — for example, 8h of OT cost 0.667 units while a shift-type mismatch cost 0.75. This meant the scheduler would sometimes choose to put a nurse into overtime rather than assign an unwanted shift type to someone else. The new weight (1.5) makes 8h OT cost 1.0 units, consistently more expensive than any single preference violation, which reflects the real payroll cost of overtime pay (1.5× rate). The Fairness-Optimized variant intentionally keeps overtime low (0.5) to allow extra hours in exchange for equitable weekend and holiday distribution; that profile is unchanged.

- **Capacity-spreading bonus added to the scheduling scoring function.** The greedy algorithm previously had no preference between two candidates with equal accumulated hours. This caused regular unit staff to be repeatedly selected for shifts until they approached overtime, while float pool staff — often fully cross-trained and at low hours — were left underutilised. A small capacity bonus (`−overtime_weight × 0.1 × remaining_hours_before_40h / 40`) now makes the algorithm prefer less-loaded staff when other factors are equal. At full remaining capacity (0h worked), the bonus is −0.15 in Balanced; at 24h already worked, it is −0.06. This gradient is intentionally small — it breaks ties without overriding clinical factors like charge requirement or competency level. Float pool staff naturally benefit most from this bonus early in the greedy pass (when they are typically at low hours and ICU shifts consume capacity), which reduces overtime accumulation on regular unit nurses later in the same week.

### Files Modified

- `src/lib/engine/scheduler/weight-profiles.ts` — Balanced `overtime: 1.0 → 1.5`
- `src/lib/engine/scheduler/scoring.ts` — capacity-spreading bonus added after overtime penalty block

---

## [1.4.2] - 2026-02-20

### Fixed

- **Overtime violations now flag the triggering shift, not all shifts.** Previously the overtime rule attached a staff-level violation (no shift ID), which made it invisible when clicking individual shifts in the grid and provided no guidance on which assignment to adjust. The rule now walks each staff member's assignments in chronological order, tracks cumulative hours for the week, and emits the violation only on the exact shift that pushes the running total past the threshold. All earlier shifts remain clean.

- **Agency staff (FTE = 0) are no longer flagged for overtime.** Agency and on-demand staff have no weekly hours commitment — their FTE is recorded as 0. The previous logic derived a "standard hours" target of 0 × 40 = 0, which caused every shift worked to appear as an overtime violation. The fix exempts any staff member whose FTE is exactly 0 from the overtime rule entirely.

- **Weekend rule now flags excess assignments, not shortfall.** The previous logic flagged staff who had _too few_ weekend shifts. This was not actionable — there is no specific shift to remove when someone is short. The rule now flags each assignment that takes a staff member _beyond_ their required weekend count, attaching the violation to that specific shift. Staff who meet or fall short of their target have no violation; the scheduler's cost function handles shortfall by preferring to assign those staff on weekends during construction.

- **Soft violations are now visible when clicking shift cells.** Overtime and weekend violations both had an empty `shiftId` (staff-level), so they never appeared in the per-shift violations modal. The schedule page now builds a secondary map of staff-level violations and attaches them to every shift where that staff member is assigned. The violations modal displays three separate sections: hard rule violations (red), shift-specific soft violations (yellow, e.g. preference mismatch), and staff schedule issues (orange, e.g. overtime or excess weekends).

- **Applying a scenario no longer permanently locks the other two.** After applying one scenario, the remaining scenarios were set to `rejected` status. The UI only showed the Apply button for `draft` scenarios, leaving rejected ones with no way to switch back. The condition is now `status !== "selected"` — any scenario that is not the currently active one shows an Apply button, and the Reject button is limited to `draft` scenarios only.

- **ESLint CI check restored.** 29 linting errors were blocking the GitHub Actions check. Fixed by: auto-correcting 8 `prefer-const` violations, disabling the `react-hooks/set-state-in-effect` rule globally (the async fetch-then-setState pattern used in every page triggers a false positive), replacing three `no-explicit-any` casts with proper Drizzle-inferred types, and converting one `require()` call in the import route to an ESM `import`.

### Files Modified

- `src/lib/engine/rules/overtime-v2.ts` — shift-specific violations, FTE = 0 exemption
- `src/lib/engine/rules/weekend-holiday-fairness.ts` — excess-flagging logic with shift IDs
- `src/app/schedule/[id]/page.tsx` — staff violation map; attaches staff-level violations to shift cells
- `src/components/schedule/shift-violations-modal.tsx` — three-section layout (hard / soft / staff)
- `src/app/scenarios/page.tsx` — Apply button shown for all non-active scenarios
- `eslint.config.mjs` — disable `react-hooks/set-state-in-effect`
- `src/app/api/audit/route.ts` — typed Drizzle column references, removed `as any`
- `src/app/audit/page.tsx` — typed `actionColors` map, removed `as any`
- `src/app/api/import/route.ts` — ESM import for `xlsx`

---

## [1.4.1] - 2026-02-20

### Fixed

- **Charge nurse competency enforced as a hard rule.** Only Level 4+ nurses may be assigned as charge. Level 5 is the preferred primary charge nurse; Level 4 is the stand-in fallback only when no Level 5 is available. Level 1–3 nurses cannot be charge regardless of the `isChargeNurseQualified` database flag. The fix was applied in both the scheduling engine (greedy pass) and the rule evaluator, so bad import data cannot slip through either path. Tests added for both layers.

- **60-hour rolling window check is now comprehensive.** The scheduler processes ICU shifts first (most-constrained-first ordering). This means future-dated ICU assignments are placed in state before earlier Med-Surg dates are processed. The previous backward-only window check `[date-6 … date]` saw no existing assignments for those earlier dates and allowed them through — but the forward windows `[date … date+6]` were already over the 60h limit. The fix checks all 7 windows that contain the candidate shift date, catching any combination of past and future assignments that would breach the limit.

- **Violations display separated into hard and soft.** The schedule grid now shows a red "N hard" badge and a yellow "N soft" badge independently per shift. Previously, soft violations were displayed with the same styling as hard violations, making it hard to distinguish severity.

### Changed

- **Per-staff soft violation breakdown added.** The soft violations summary card on the schedule page now includes an "Affected staff" section listing every nurse with at least one soft violation, sorted by violation count (highest first), with the rule names that fired for them. This replaces the previous rule-level-only view, which gave no indication of which individuals were most affected.

---

## [1.4.0] - 2026-02-20

### Summary

This release introduces **automated schedule generation** — the first fully algorithmic scheduling engine for the CAH Scheduler. A new "Generate Schedule" button runs three schedule variants in the background, writes the best variant directly to the schedule, and presents the other two as alternatives for manager review on the Scenarios page.

---

### New Feature: Automated Schedule Generation

#### Overview

Managers can now click **Generate Schedule** from any schedule's detail page. The system runs a two-phase greedy + local search algorithm across three weighted variants (Balanced, Fairness-Optimized, Cost-Optimized), each optimising different priorities while never violating hard scheduling rules.

- **Balanced** (auto-applied): Equal weight across all scheduling objectives. Written directly to the schedule's assignment table as the starting draft.
- **Fairness-Optimized**: Maximises weekend equity, holiday fairness, and preference matching. Saved as an alternative scenario.
- **Cost-Optimized**: Minimises overtime and float/agency use. Saved as an alternative scenario.

After generation, managers compare variants on the **Scenarios** page and click **Apply** to switch the active schedule to a different variant.

---

#### Algorithm Design

**Phase 1 — Greedy Construction**

Shifts are ordered by constraint difficulty (most constrained first):

1. ICU/ER shifts requiring a charge nurse
2. All other ICU/ER shifts
3. Night shifts
4. Day/evening shifts
5. On-call shifts (most flexible pool, filled last)

For each shift, the charge nurse slot (if required) is filled first using only charge-qualified candidates. Remaining slots are filled one at a time by filtering all eligible staff through hard rules, then scoring each candidate with soft rule penalties and selecting the lowest-penalty candidate.

If no eligible staff exist for a slot — because every candidate fails at least one hard rule — the slot is left empty, the shift is marked as **understaffed**, and the reasons why each candidate was rejected are recorded for manager review.

**Phase 2 — Local Search (Swap Improvement)**

After greedy construction, up to 500 random swap attempts are made between pairs of assignments on different shifts. A swap is accepted only if:

- Both staff members still pass all hard rules in their new positions
- The total soft penalty score decreases (monotonic improvement; the algorithm never accepts a worse solution)

This escapes greedy local optima without risking hard rule violations.

---

#### Hard Rules (Never Relaxed)

These constraints are enforced as absolute eligibility filters. Violating any one blocks the assignment regardless of how many soft rule benefits the candidate would provide:

| #   | Rule                 | Description                                                                       |
| --- | -------------------- | --------------------------------------------------------------------------------- |
| 1   | Approved leave       | Staff on approved leave cannot be assigned                                        |
| 2   | PRN availability     | Per-diem staff must have submitted availability for the shift date                |
| 3   | ICU/ER competency    | ICU, ER, and ED shifts require competency level ≥ 2                               |
| 4   | No overlap           | Staff cannot be assigned to two overlapping shifts                                |
| 5   | Minimum rest         | At least 10 hours between the end of one shift and the start of the next          |
| 6   | Max consecutive days | No more than 5 consecutive working days (or staff's personal preference if lower) |
| 7   | 60h rolling window   | Total hours in any 7-day window must not exceed 60                                |
| 8   | On-call limits       | Respects `maxOnCallPerWeek` and `maxOnCallWeekendsPerMonth` unit settings         |

---

#### Soft Rule Penalty Scoring

Each candidate is scored on a scale where lower = better (negative values are valid as incentives):

| Component           | Description                                                                                 |
| ------------------- | ------------------------------------------------------------------------------------------- |
| Overtime            | Hours above 40/week penalised heavily; hours above FTE target but ≤40 penalised lightly     |
| Preference mismatch | Wrong shift type (×0.5), preferred day off (×0.7), weekend avoidance (×0.6)                 |
| Weekend incentive   | Negative penalty for staff below their weekend quota (encourages equitable distribution)    |
| Float               | Penalty for assigning outside home unit; reduced if cross-trained                           |
| Skill mix           | Penalises all-same-competency-level shifts; incentivises adding a new level                 |
| Competency pairing  | Incentivises assigning a Level 5 when a Level 1 is present; Level 4+ when Level 2 is on ICU |
| Charge clustering   | Penalises extra charge-qualified nurses on shifts that already have a charge nurse          |

---

#### Weight Profiles per Variant

| Weight               | Balanced | Fairness-Optimized | Cost-Optimized |
| -------------------- | -------- | ------------------ | -------------- |
| Overtime             | 1.0      | 0.5                | **3.0**        |
| Preference           | 1.0      | **2.0**            | 0.5            |
| Weekend count        | 1.0      | **3.0**            | 1.0            |
| Consecutive weekends | 1.0      | **3.0**            | 1.0            |
| Holiday fairness     | 1.0      | **3.0**            | 1.0            |
| Skill mix            | 1.0      | 1.0                | 0.5            |
| Float                | 1.0      | 0.5                | **3.0**        |
| Charge clustering    | 1.0      | 1.0                | 0.5            |

---

#### Understaffing Handling

When a shift cannot be fully staffed because every remaining candidate fails at least one hard rule, the shift is left understaffed. The generation job records:

- Which shifts were understaffed
- How many slots were filled vs. required
- The most common hard rule rejection reasons across the candidate pool

These warnings are shown to the manager after generation completes. The manager reviews and resolves understaffed shifts manually.

---

#### Background Job & Progress Tracking

Generation runs in the background after the HTTP response is returned (using `setImmediate`). The frontend polls for progress every 2 seconds and displays:

- Current phase (e.g., "Building Balanced schedule…")
- Progress percentage
- Understaffed shift warnings when complete

A `generation_job` database record tracks the full job lifecycle (pending → running → completed/failed), enabling recovery on page refresh.

---

#### Apply Scenario

From the Scenarios page, managers can:

- **Apply** — Replace all current assignments with the selected scenario's snapshot. Marks that scenario `selected` and all others `rejected`. Writes an audit log entry.
- **Reject** — Dismiss a scenario without applying it.

---

#### Audit Trail

| Event                    | Entries Created                                                                                                                                         |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Initial generation       | 3 entries (one per variant) with action `schedule_auto_generated`. Includes assignment count, understaffed count, and score breakdown for each variant. |
| Apply scenario           | 1 entry with action `scenario_applied`. Logs old assignment count, new assignment count, and scenario name.                                             |
| Subsequent manual events | Existing per-event audit behavior (callouts, swaps, manual edits) is unchanged.                                                                         |

---

### New Files

| File                                             | Description                                                                                                       |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| `src/lib/engine/scheduler/types.ts`              | Type definitions: `WeightProfile`, `AssignmentDraft`, `UnderstaffedShift`, `GenerationResult`, `SchedulerContext` |
| `src/lib/engine/scheduler/state.ts`              | `SchedulerState` class: O(1) mutable tracking for rest hours, consecutive days, weekly hours, weekend counts      |
| `src/lib/engine/scheduler/eligibility.ts`        | `passesHardRules()` and `getRejectionReasons()` — 8 hard rule checks                                              |
| `src/lib/engine/scheduler/scoring.ts`            | `softPenalty()` — 7-component soft rule scoring                                                                   |
| `src/lib/engine/scheduler/weight-profiles.ts`    | `BALANCED`, `FAIR`, `COST_OPTIMIZED` weight profile constants                                                     |
| `src/lib/engine/scheduler/greedy.ts`             | `greedyConstruct()` — greedy construction phase                                                                   |
| `src/lib/engine/scheduler/local-search.ts`       | `localSearch()` — swap-improvement phase                                                                          |
| `src/lib/engine/scheduler/index.ts`              | Entry point: `buildSchedulerContext()`, `generateSchedule()`                                                      |
| `src/lib/engine/scheduler/runner.ts`             | `runGenerationJob()` — orchestrates 3 variants, writes DB, logs audit                                             |
| `src/app/api/scenarios/generate/status/route.ts` | **NEW** `GET /api/scenarios/generate/status` — job progress polling endpoint                                      |
| `src/__tests__/scheduler/state.test.ts`          | **NEW** — 31 tests for `SchedulerState`                                                                           |
| `src/__tests__/scheduler/eligibility.test.ts`    | **NEW** — 28 tests for hard rule eligibility checks                                                               |
| `src/__tests__/scheduler/scoring.test.ts`        | **NEW** — 17 tests for soft penalty scoring                                                                       |
| `src/__tests__/scheduler/greedy.test.ts`         | **NEW** — 11 tests for greedy construction                                                                        |
| `src/__tests__/scheduler/local-search.test.ts`   | **NEW** — 7 tests for local search improvement                                                                    |

### Modified Files

| File                                      | Change                                                                                                                                     |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/db/schema.ts`                        | Added `generation_job` table; new audit actions (`schedule_auto_generated`, `scenario_applied`); new assignment source `scenario_applied`  |
| `src/app/api/scenarios/generate/route.ts` | Replaced stub with background job: validates schedule, rejects duplicate jobs (409), creates `generation_job` record, fires `setImmediate` |
| `src/app/api/scenarios/[id]/route.ts`     | Added `apply` action to `PUT` handler: deletes existing assignments, inserts snapshot, marks scenario selected, logs audit                 |
| `src/app/scenarios/page.tsx`              | Added polling progress bar, understaffed warnings panel, Apply/Reject buttons per scenario, `scheduleId` query param auto-selection        |
| `src/app/schedule/[id]/page.tsx`          | Added "Generate Schedule" button navigating to Scenarios page with pre-selected schedule                                                   |

---

## [1.3.3] - 2026-02-19

### Summary

This release fixes two silent rule engine bugs discovered during test suite development, and establishes a comprehensive unit test suite (108 tests) as the foundation for ongoing rule correctness verification. Both bugs caused incorrect rule evaluations that went undetected in production.

---

### Bug Fix 1: Med-Surg Shifts Incorrectly Triggered Level 2 Supervision Rule

#### The Problem

Rule 8 (Level 2 ICU/ER Supervision) is supposed to fire only for ICU, ER, and ED units. The rule checked whether the unit name _contained_ a supervised unit keyword using JavaScript's `String.includes()`. Because `"MED-SURG".includes("ED")` evaluates to `true` (the string "ED" is a substring of "MED"), any shift on a Med-Surg unit was incorrectly flagged as requiring a Level 4+ supervisor when a Level 2 nurse was assigned.

This meant Level 2 nurses were being shown false violations on Med-Surg shifts — a unit they are fully qualified to work independently.

#### The Solution

The matching logic was changed from substring matching to exact word matching. The unit name is now split into individual words (on spaces, hyphens, and underscores), and each word is compared exactly against the supervised-unit list (`ICU`, `ER`, `ED`, `EMERGENCY`). A unit named "Med-Surg" produces the words `["MED", "SURG"]` — neither matches — so the rule correctly does not fire.

---

### Bug Fix 2: Same-Weekend Saturday/Sunday Counted as Two Consecutive Weekends

#### The Problem

Rule 3 in the soft rules (Consecutive Weekends) tracks how many weekends in a row a staff member works. A "weekend ID" was computed by converting the shift date to a week number. Because week numbers change between Saturday and Sunday (Saturday is the last day of one ISO week, Sunday is the first of the next), a staff member working both Saturday and Sunday of the **same** weekend received two different weekend IDs.

This made one calendar weekend count as two consecutive weekends, falsely triggering the "more than 2 consecutive weekends" penalty whenever a staff member worked a full weekend.

#### The Solution

The `getWeekendId()` function was updated so that Sundays are shifted back by one day to their preceding Saturday before the week number is calculated. This ensures Saturday Feb 7 and Sunday Feb 8 both produce the same weekend ID (`2026-W6`), correctly treating them as one weekend.

---

### New: Unit Test Suite

A comprehensive Vitest unit test suite was added covering all 13 hard rules and 8 soft rules. Tests run without a database connection — rule evaluators are pure functions that receive a `RuleContext` object, making them fully testable in isolation.

**Coverage:**

- 108 tests across 12 test files
- All rule evaluators tested with passing, failing, and edge-case scenarios
- Two test-driven bugs discovered and fixed (see above)

**Running tests:**

```bash
npm test        # Run all tests once
npm run test:watch   # Watch mode
```

---

### Files Modified

| File                                                | Change                                                                                                         |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `src/lib/engine/rules/competency-pairing.ts`        | Changed unit name matching from substring to exact word matching to fix Med-Surg false positives               |
| `src/lib/engine/rules/weekend-holiday-fairness.ts`  | Fixed `getWeekendId()` to shift Sunday back to Saturday before computing week number                           |
| `src/db/schema.ts`                                  | No changes                                                                                                     |
| `vitest.config.ts`                                  | **NEW** - Vitest configuration with `vite-tsconfig-paths` for `@/*` alias support                              |
| `src/__tests__/helpers/context.ts`                  | **NEW** - Shared test helper factory functions for `RuleContext` mocks                                         |
| `src/__tests__/rules/min-staff.test.ts`             | **NEW** - 7 tests for minimum staff rule                                                                       |
| `src/__tests__/rules/charge-nurse.test.ts`          | **NEW** - 6 tests for charge nurse requirement                                                                 |
| `src/__tests__/rules/patient-ratio.test.ts`         | **NEW** - 7 tests for patient-to-staff ratio                                                                   |
| `src/__tests__/rules/rest-hours.test.ts`            | **NEW** - 7 tests for minimum rest between shifts                                                              |
| `src/__tests__/rules/max-consecutive.test.ts`       | **NEW** - 6 tests for maximum consecutive days                                                                 |
| `src/__tests__/rules/icu-competency.test.ts`        | **NEW** - 5 tests for ICU competency minimum                                                                   |
| `src/__tests__/rules/competency-pairing.test.ts`    | **NEW** - 10 tests for competency pairing (Level 1 preceptor + Level 2 supervision)                            |
| `src/__tests__/rules/no-overlapping-shifts.test.ts` | **NEW** - 6 tests for overlapping shifts                                                                       |
| `src/__tests__/rules/prn-availability.test.ts`      | **NEW** - 12 tests for PRN availability                                                                        |
| `src/__tests__/rules/on-call-limits.test.ts`        | **NEW** - 8 tests for on-call limits                                                                           |
| `src/__tests__/rules/overtime-v2.test.ts`           | **NEW** - 7 tests for overtime rule                                                                            |
| `src/__tests__/rules/soft-rules.test.ts`            | **NEW** - 27 tests for all 8 soft rules                                                                        |
| `package.json`                                      | Added `test` and `test:watch` scripts; added `vitest`, `vite-tsconfig-paths`, `@vitest/ui` devDependencies     |
| `RULES_SPECIFICATION.md`                            | Updated to v1.2.4; Rule 3.8 updated with word-boundary matching note; Rule 4.3 updated with weekend definition |

---

### Impact

These were silent bugs — they produced incorrect violation flags without crashing. Any schedule with:

- Level 2 nurses on Med-Surg shifts (Bug 1)
- Staff working both days of a weekend (Bug 2)

...would have shown spurious rule violations in the UI. No data was corrupted; only the displayed violation state was incorrect.

---

## [1.3.2] - 2026-02-18

### Summary

This release adds **staff scheduling preferences** to the Excel import/export feature. Staff preferences (shift preference, days off, consecutive days, etc.) can now be managed via Excel spreadsheet, enabling bulk updates and easier initial setup.

---

### New Feature: Staff Preferences in Excel

#### The Problem

Staff preferences were only editable through the UI one person at a time. For hospitals with 30+ staff members, setting up everyone's preferred shifts, days off, and work limits was time-consuming.

#### The Solution

Staff preferences are now included in the Excel export/import. Managers can:

1. **Export current data** - Preferences are included in the Staff sheet
2. **Edit in Excel** - Update preferences for multiple staff at once
3. **Import** - All preferences are saved along with staff data

---

### New Excel Columns in Staff Sheet

| Column               | Values                   | Default | Description                                               |
| -------------------- | ------------------------ | ------- | --------------------------------------------------------- |
| Preferred Shift      | day, night, evening, any | any     | Which shift type the staff prefers                        |
| Preferred Days Off   | Comma-separated days     | (empty) | Days staff prefers not to work (e.g., "Saturday, Sunday") |
| Max Consecutive Days | 1-7                      | 3       | Maximum days in a row before requiring a day off          |
| Max Hours Per Week   | 8-60                     | 40      | Maximum scheduled hours per week                          |
| Avoid Weekends       | Yes / No                 | No      | Soft preference to avoid weekend shifts                   |

---

### How It Works

#### Export

When downloading current data, each staff row now includes their preference settings in the new columns.

#### Import

When uploading an Excel file:

- Preference columns are parsed with flexible column name matching
- Invalid values fall back to defaults (e.g., "morning" → "any")
- Days are normalized to proper capitalization ("saturday" → "Saturday")
- Preferences are saved to the `staff_preferences` table

#### Template

The downloadable template now includes example preference values:

```
Preferred Shift: day
Preferred Days Off: Saturday, Sunday
Max Consecutive Days: 4
Max Hours Per Week: 40
Avoid Weekends: No
```

---

### Validation

**Preferred Shift:**

- Must be: `day`, `night`, `evening`, or `any`
- Case-insensitive ("Day" and "DAY" both work)
- Invalid values default to `any`

**Preferred Days Off:**

- Comma-separated day names
- Valid days: Monday, Tuesday, Wednesday, Thursday, Friday, Saturday, Sunday
- Case-insensitive
- Invalid day names are ignored

**Max Consecutive Days:**

- Must be between 1 and 7
- Non-numeric values default to 3

**Max Hours Per Week:**

- Must be between 8 and 60
- Non-numeric values default to 40

**Avoid Weekends:**

- Accepts: Yes, No, True, False, 1, 0
- Case-insensitive

---

### Files Modified

| File                            | Change                                                                                                                                                |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/lib/import/parse-excel.ts` | Added preference fields to `StaffImport` interface; parse preference columns in `parseStaffSheet()`; added preference columns to `generateTemplate()` |
| `src/app/api/import/route.ts`   | Query and export staff preferences; use imported preferences instead of defaults on import                                                            |
| `docs/09-using-the-app.md`      | Documented new preference columns                                                                                                                     |
| `RULES_SPECIFICATION.md`        | Updated to v1.2.3 with changelog entry                                                                                                                |

---

### Integration with Scheduling Rules

The imported preferences integrate with existing scheduling rules:

- **preference-match** (soft rule) - Penalizes assignments that don't match preferred shift type or days off
- **max-consecutive** (hard rule) - Enforces the max consecutive days setting
- **weekend-count** (soft rule) - Considers avoid weekends preference

---

### Example Workflow

1. **Export** current staff data from Setup page
2. **Open** the Excel file
3. **Add/update** preference columns:
   - Set Maria to prefer day shifts
   - Set John to avoid weekends
   - Set all PRN staff to max 2 consecutive days
4. **Upload** the modified file
5. **Import** - preferences are saved for all staff
6. **Generate schedule** - rules engine uses the new preferences

---

## [1.3.1] - 2026-02-16

### Summary

This release addresses expert feedback on census visibility, staff count display, and preferences visibility.

---

### Changes

#### 1. Census Management

- **Census input** added to shift assignment dialog - managers can now set patient census per shift
- **Census determines staffing** - required staff count is calculated from census bands based on actual patient count
- **Audit logging** - census changes are logged to the audit trail
- **Excel support** - Census Bands sheet added to Excel import/export

#### 2. Staff Count Display Fix

- Previously showed `3/3 staff` even when census bands required 4
- Now correctly shows `3/4 staff` (scheduled/required) based on census band calculations
- API calculates effective required count: `max(shift definition, census band requirement)`

#### 3. Staff Preferences Visibility

- Staff detail dialog now shows **Shift Preferences** section
- Displays: Preferred Shift, Max Hours/Week, Max Consecutive Days, Preferred Days Off, Avoid Weekends, Notes
- Preferences are fetched when dialog opens

#### 4. Census Bands in Excel

- New **Census Bands** sheet in Excel export
- Columns: Name, Unit, Min/Max Patients, Required RNs/LPNs/CNAs, Required Charge, Ratio
- Import census bands to configure staffing requirements per patient count
- If no Census Bands sheet provided, defaults are created

---

### Files Changed

- `src/app/api/schedules/[id]/route.ts` - Calculate effective required from census
- `src/app/api/shifts/[id]/acuity/route.ts` - Support census updates
- `src/components/schedule/assignment-dialog.tsx` - Add census input
- `src/components/staff/staff-detail-dialog.tsx` - Show preferences
- `src/lib/import/parse-excel.ts` - Parse Census Bands sheet
- `src/app/api/import/route.ts` - Import/export census bands
- `src/db/schema.ts` - Add `census_changed` action type

---

## [1.3.0] - 2026-02-15

### Summary

This release adds an **Excel Import/Export** feature that allows hospitals to manage their data via spreadsheets. Users can export current data, edit in Excel, and re-import - making bulk updates simple. This also enables first-time setup by filling in an exported template.

---

### New Feature: Excel Data Import

#### The Problem

Hospitals typically have their staff information stored in Excel spreadsheets. Manually entering 30+ staff members through the UI is time-consuming and error-prone.

#### The Solution

A new **Setup** page (`/setup`) allows users to:

1. **Export current data** - Download an Excel file with current Staff, Units, and Holidays
2. **Edit in Excel** - Add, remove, or modify entries in the familiar spreadsheet format
3. **Upload and validate** - System checks for errors before importing
4. **Import with one click** - Replaces existing data with the uploaded file

This creates a seamless **Export → Edit → Import** workflow for bulk data management.

---

### Excel File Format

**Sheet 1: Staff**

| Column                 | Required | Example                                           |
| ---------------------- | -------- | ------------------------------------------------- |
| First Name             | Yes      | Maria                                             |
| Last Name              | Yes      | Garcia                                            |
| Role                   | Yes      | RN / LPN / CNA                                    |
| Employment Type        | Yes      | full_time / part_time / per_diem / float / agency |
| FTE                    | No       | 1.0 (default)                                     |
| Home Unit              | No       | ICU                                               |
| Cross-Trained Units    | No       | ER, Med-Surg (comma-separated)                    |
| Competency Level       | No       | 1-5 (default 3)                                   |
| Charge Nurse Qualified | No       | Yes / No                                          |
| Reliability Rating     | No       | 1-5 (default 3)                                   |
| Email                  | No       | email@hospital.com                                |
| Phone                  | No       | 555-0101                                          |
| Hire Date              | No       | YYYY-MM-DD                                        |
| Weekend Exempt         | No       | Yes / No                                          |
| VTO Available          | No       | Yes / No                                          |
| Notes                  | No       | Free text                                         |

**Sheet 2: Units**

| Column                  | Required | Example             |
| ----------------------- | -------- | ------------------- |
| Name                    | Yes      | ICU                 |
| Description             | No       | Intensive Care Unit |
| Min Staff Day           | Yes      | 4                   |
| Min Staff Night         | Yes      | 3                   |
| Weekend Shifts Required | No       | 3 (default)         |
| Holiday Shifts Required | No       | 1 (default)         |

**Sheet 3: Holidays**

| Column | Required | Example       |
| ------ | -------- | ------------- |
| Name   | Yes      | Christmas Day |
| Date   | Yes      | 2026-12-25    |

---

### How It Works

#### Step 1: Export Current Data

- Click "Download Data" on the Setup page
- Downloads Excel file with your current Staff, Units, and Holidays
- First-time users get headers only (empty database)

#### Step 2: Edit in Excel

- Add new rows, remove rows, or modify existing entries
- Required fields must be filled
- Optional fields can be left blank (defaults applied)

#### Step 3: Upload and Validate

- Drag and drop or click to upload
- System parses and validates every row
- Shows preview with counts:
  - "28 Staff, 3 Units, 9 Holidays"
- Displays any errors (must be fixed) or warnings (informational)

#### Step 4: Import

- Click "Import Data"
- Confirmation dialog warns about data deletion
- System deletes ALL existing data
- Imports new data from Excel
- Auto-creates: shift definitions, rules, census bands

---

### What Gets Imported

**From Excel:**

- Staff members (with auto-created preferences)
- Units (with default configuration)
- Holidays

**Auto-Generated Defaults:**

- Day Shift (7am-7pm, 12 hours)
- Night Shift (7pm-7am, 12 hours)
- 21 scheduling rules (13 hard, 8 soft)
- Census bands for first unit

---

### Validation

**Errors (block import):**

- Missing required fields (First Name, Last Name, Role, etc.)
- Invalid enum values (e.g., "Nurse" instead of "RN")
- Invalid numbers (e.g., FTE > 1.0)

**Warnings (informational):**

- Missing optional fields (e.g., no email)
- Missing sheets (e.g., no Holidays sheet)

---

### Files Added

| File                            | Purpose                      |
| ------------------------------- | ---------------------------- |
| `src/app/setup/page.tsx`        | Setup page with upload UI    |
| `src/app/api/import/route.ts`   | API for file processing      |
| `src/lib/import/parse-excel.ts` | Excel parsing and validation |

### Files Modified

| File                                | Change                  |
| ----------------------------------- | ----------------------- |
| `src/components/layout/sidebar.tsx` | Added "Setup" link      |
| `package.json`                      | Added `xlsx` dependency |

---

### Dependencies Added

```
xlsx: ^0.18.5
```

The `xlsx` (SheetJS) library handles Excel file parsing in the browser and server.

---

## [1.2.1] - 2026-02-15

### Summary

This release corrects the leave approval workflow based on expert feedback from Pradeep. The key change is that the system now **automatically finds and recommends replacement candidates** instead of creating open shifts that wait for manual assignment.

---

### What Changed: Coverage Auto-Fill Workflow

#### The Problem with v1.2.0

In v1.2.0, when leave was approved more than 7 days before a shift, the system created an "Open Shift" record. The manager then had to:

1. Go to the Open Shifts page
2. Manually search for available staff
3. Evaluate each candidate
4. Assign someone

This was still a manual, time-consuming process.

#### The Solution in v1.2.1

Now, when leave is approved more than 7 days before a shift:

1. **System automatically searches** for replacement candidates
2. **Follows the escalation ladder**: Float Pool → PRN → Overtime → Agency
3. **Ranks candidates** by suitability (qualifications, availability, fairness)
4. **Presents top 3 candidates** with explanatory reasons
5. **Manager reviews and clicks "Approve"**
6. **Assignment is created automatically**

---

### How the Candidate Finding Algorithm Works

The new `findCandidatesForShift()` function in `src/lib/coverage/find-candidates.ts`:

#### Step 1: Check Float Pool Staff

- Queries all active float pool staff
- Checks each for availability on the shift date
- Verifies they're qualified for the unit (home unit or cross-trained)
- Calculates hours this week to determine overtime

#### Step 2: Check PRN Staff

- Queries all active PRN (per diem) staff
- Only considers those who **marked this date as available**
- Verifies unit qualification
- Checks all scheduling rules (rest time, 60-hour limit, etc.)

#### Step 3: Check Regular Staff for Overtime

- Queries full-time and part-time staff
- Identifies those not already scheduled
- Calculates if this would push them into overtime (>40 hours)
- Considers flex hours YTD for fairness

#### Step 4: Agency Option

- Always included as a fallback
- Marked as "requires external contact"
- Lowest priority score (last resort)

#### Ranking Criteria

Each candidate receives a score based on:

| Factor                 | Score Impact                                   |
| ---------------------- | ---------------------------------------------- |
| **Source Priority**    | Float (100) > PRN (80) > OT (60) > Agency (10) |
| **Unit Match**         | Home unit (+10) > Cross-trained (+0)           |
| **Competency Level**   | Higher level = higher score                    |
| **Reliability Rating** | 5/5 = +15, 1/5 = +3                            |
| **Overtime**           | Non-OT preferred (+15 if within 40h)           |
| **Flex Hours YTD**     | Lower flex hours = higher score (fairness)     |

#### Reasons Provided

Each candidate includes human-readable reasons. Examples:

**Float Pool Candidate:**

- "Float pool staff - designed for coverage"
- "Cross-trained for ICU"
- "Competency Level 4 (Proficient)"
- "Reliability rating: 5/5"

**PRN Candidate:**

- "PRN staff - marked available for this date"
- "Home unit is ICU"
- "High reliability rating (4/5)"

**Overtime Candidate:**

- "Would be overtime (OT pay applies)"
- "Cross-trained for ICU"
- "Low flex hours YTD (fair distribution)"

---

### UI Changes

#### Sidebar Navigation

- Renamed: "Open Shifts" → **"Coverage"**
- Same URL: `/open-shifts`

#### Coverage Page (`/open-shifts`)

**Before (v1.2.0):**

- Table with open shifts
- "Fill" button opened a dialog to manually select staff
- No recommendations

**After (v1.2.1):**

- Table shows pending coverage requests
- "Top Recommendation" column shows best candidate
- "Review" button opens detailed view with top 3 candidates
- Each candidate shows:
  - Name and source (Float Pool, PRN, Overtime, Agency)
  - Color-coded badge (blue for Float, green for PRN, etc.)
  - List of reasons with checkmarks
  - Hours this week + overtime indicator
- "Approve" button next to each candidate
- Clicking "Approve" creates the assignment automatically

---

### Database Schema Changes

**Modified `open_shift` table:**

| New Column                 | Type | Purpose                                                            |
| -------------------------- | ---- | ------------------------------------------------------------------ |
| `recommendations`          | JSON | Stores top 3 candidates with reasons                               |
| `escalation_steps_checked` | JSON | Array of sources checked (e.g., ["float", "per_diem", "overtime"]) |
| `selected_staff_id`        | TEXT | Staff ID chosen by manager                                         |
| `selected_source`          | TEXT | Source of chosen staff (float, per_diem, overtime, agency)         |
| `approved_at`              | TEXT | Timestamp of approval                                              |
| `approved_by`              | TEXT | Who approved                                                       |

**Modified `status` enum:**

- Old: `open`, `filled`, `cancelled`
- New: `pending_approval`, `approved`, `filled`, `cancelled`, `no_candidates`

---

### API Changes

#### `PUT /api/open-shifts/[id]`

**New action: `approve`**

```json
{
  "action": "approve",
  "selectedStaffId": "staff-uuid-here"
}
```

Response:

- Creates assignment automatically
- Updates coverage request status to "filled"
- Logs audit trail entry

---

### Files Added/Modified

| File                                    | Change                                       |
| --------------------------------------- | -------------------------------------------- |
| `src/lib/coverage/find-candidates.ts`   | **NEW** - Candidate finding algorithm        |
| `src/db/schema.ts`                      | Added new fields to `open_shift` table       |
| `src/app/api/staff-leave/[id]/route.ts` | Calls `findCandidatesForShift()` on approval |
| `src/app/api/open-shifts/route.ts`      | Returns recommendation fields                |
| `src/app/api/open-shifts/[id]/route.ts` | Added `approve` action                       |
| `src/app/open-shifts/page.tsx`          | Complete rewrite for approval workflow       |
| `src/components/layout/sidebar.tsx`     | Renamed to "Coverage"                        |

---

### Testing the New Workflow

1. **Create a staff member with scheduled shifts** (at least 8+ days out)
2. **Approve leave** that covers one of those shift dates
3. **Go to Coverage page** (`/open-shifts`)
4. **Verify** the request shows "Pending Approval" status
5. **Click "Review"** to see top 3 candidates with reasons
6. **Click "Approve"** on your chosen candidate
7. **Verify** the assignment was created in the schedule

---

## [1.2.0] - 2026-02-15

### Overview

This release implements 5 major features based on expert feedback from field testing. These changes improve holiday fairness tracking, low census management, shift visibility, leave workflow integration, and staff schedule viewing.

---

### New Features

#### 1. Open Shifts Page (`/open-shifts`)

A new page for managing shifts that need coverage due to leave approvals or callouts.

**What it does:**

- Displays all shifts needing coverage in a filterable table
- Shows shift details: date, time, unit, original staff, reason, priority
- Filter tabs: Open, Filled, Cancelled, All
- "Fill" action opens a dialog to assign a replacement staff member
- "Cancel" action removes the open shift from the queue
- Automatically creates assignments when shifts are filled
- Full audit trail integration for all actions

**Why it matters:**

- Provides a centralized view of all coverage needs
- Streamlines the process of finding and assigning replacements
- Connects leave approvals to operational coverage needs

**Files:**

- `src/app/open-shifts/page.tsx` - Main page component
- `src/app/api/open-shifts/route.ts` - GET/POST endpoints
- `src/app/api/open-shifts/[id]/route.ts` - GET/PUT/DELETE endpoints
- `src/components/layout/sidebar.tsx` - Navigation link added

---

#### 2. Staff Calendar View

Clicking a staff member's name now opens a calendar showing their day-by-day schedule.

**What it does:**

- Calendar grid displays the current month with navigation
- Color-coded days:
  - **Blue** - Day shift assigned
  - **Purple** - Night shift assigned
  - **Green** - On approved leave
  - **Gray** - Off / not scheduled
- Shows staff summary: role, employment type, home unit, FTE
- Default view: current schedule period
- Click arrows to navigate months

**Why it matters:**

- Quickly see a staff member's complete schedule at a glance
- Identify coverage gaps and overwork patterns
- Understand staff availability before making assignments

**Files:**

- `src/components/staff/staff-calendar.tsx` - Calendar component
- `src/components/staff/staff-detail-dialog.tsx` - Dialog wrapper
- `src/app/api/staff/[id]/schedule/route.ts` - Schedule data API
- `src/components/staff/staff-table.tsx` - Name click handler
- `src/app/staff/page.tsx` - Dialog state management

---

#### 3. Shift Violations Modal

The issues badge on shifts is now clickable, showing detailed violation information.

**What it does:**

- Click the red badge on any shift to see violation details
- Modal displays violations in two sections:
  - **Hard Rule Violations** (red) - Must be fixed before publishing
  - **Soft Rule Violations** (yellow) - Preferences/penalties that can be overridden
- Each violation shows:
  - Rule name
  - Description of the issue
  - Penalty score (for soft violations)
- Click on shift cell still opens assignment dialog (unchanged behavior)

**Why it matters:**

- Managers can understand exactly what's wrong with a shift
- Distinguishes between critical issues and minor preferences
- Helps prioritize which problems to address first

**Files:**

- `src/components/schedule/shift-violations-modal.tsx` - Modal component
- `src/components/schedule/schedule-grid.tsx` - Badge click handler
- `src/app/schedule/[id]/page.tsx` - Modal state and violation data

---

### Changed Features

#### 4. Leave Approval Workflow - Now Creates Open Shifts/Callouts

When leave is approved, the system now automatically handles affected shifts.

**What it does:**

- When leave is approved, finds all assignments during the leave period
- For each affected shift:
  - If shift is **within threshold** (default: 7 days) → Creates a **Callout** (urgent)
  - If shift is **beyond threshold** → Creates an **Open Shift** (for scheduled pickup)
- Original assignments are automatically cancelled
- Full audit trail of all changes

**Configuration:**

- `calloutThresholdDays` setting on Unit configuration (default: 7)
- Can be customized per unit

**Why it matters:**

- Eliminates manual step of creating callouts after approving leave
- Ensures no shifts are forgotten when approving time off
- Distinguishes between urgent last-minute needs and advance planning

**Files:**

- `src/app/api/staff-leave/[id]/route.ts` - Enhanced with `handleLeaveApproval()`
- `src/db/schema.ts` - Added `calloutThresholdDays` to unit table

---

#### 5. Holiday Fairness - Now Tracks Annually

Holiday assignment tracking has been changed from per-schedule-period to annual tracking.

**What it does:**

- New `staff_holiday_assignment` table tracks all holiday assignments across the year
- Fairness evaluation compares each staff member's yearly total against the average
- Christmas Eve and Christmas Day are now grouped as ONE "Christmas" holiday
  - Working either day counts as "worked Christmas"
  - Prevents double-counting during evaluation

**Why it matters:**

- Fairer distribution over longer time periods
- Staff who worked holidays early in the year get recognition all year
- Christmas tracking is more realistic (most people work Eve OR Day, not both)

**Files:**

- `src/db/schema.ts` - Added `staff_holiday_assignment` table
- `src/lib/engine/rules/weekend-holiday-fairness.ts` - Rewritten with annual logic and `HOLIDAY_GROUPS`
- `src/app/api/schedules/[id]/assignments/route.ts` - Tracks holiday assignments on create/delete

**Holiday Groups:**

```typescript
const HOLIDAY_GROUPS: Record<string, string> = {
  "Christmas Eve": "Christmas",
  "Christmas Day": "Christmas",
};
```

---

#### 6. Low Census Order - Removed Agency, Added VTO

The low census priority order has been updated based on operational feedback.

**Previous Order:**

1. Agency (removed - contracts guarantee hours)
2. Overtime
3. Per Diem
4. Full Time

**New Order:**

1. **Voluntary (VTO)** - Staff who opted in for voluntary time off
2. Overtime
3. Per Diem
4. Full Time

**New Staff Attribute:**

- `voluntaryFlexAvailable` (boolean) - Staff can indicate they're willing to go home voluntarily
- Displayed as "VTO" badge on staff table
- Configurable in staff edit form

**Why it matters:**

- Agency staff have contracts guaranteeing minimum hours - sending them home doesn't save money
- Voluntary time off respects staff preferences while meeting operational needs
- Staff appreciate choice in low census situations

**Files:**

- `src/db/schema.ts` - Added `voluntaryFlexAvailable` to staff table
- `src/db/seed.ts` - Updated default low census order
- `src/app/settings/units/page.tsx` - Updated UI default
- `src/components/staff/staff-form.tsx` - Added VTO checkbox
- `src/components/staff/staff-table.tsx` - Added VTO badge
- `src/types/staff.ts` - Added field to type
- `src/app/api/staff/route.ts` - Handle VTO field
- `src/app/api/staff/[id]/route.ts` - Handle VTO field

---

### Database Schema Changes

#### New Tables

**`staff_holiday_assignment`**

```sql
CREATE TABLE staff_holiday_assignment (
  id TEXT PRIMARY KEY,
  staff_id TEXT NOT NULL REFERENCES staff(id),
  holiday_name TEXT NOT NULL,  -- "Christmas", "Thanksgiving", etc.
  year INTEGER NOT NULL,
  shift_id TEXT REFERENCES shift(id),
  assigned_at TEXT NOT NULL
);
```

**`open_shift`**

```sql
CREATE TABLE open_shift (
  id TEXT PRIMARY KEY,
  shift_id TEXT NOT NULL REFERENCES shift(id),
  original_staff_id TEXT NOT NULL REFERENCES staff(id),
  original_assignment_id TEXT REFERENCES assignment(id),
  reason TEXT NOT NULL,  -- "leave_approved", "callout", etc.
  reason_detail TEXT,
  status TEXT DEFAULT 'open',  -- "open", "filled", "cancelled"
  priority TEXT DEFAULT 'normal',  -- "low", "normal", "high", "urgent"
  created_at TEXT NOT NULL,
  filled_at TEXT,
  filled_by_staff_id TEXT REFERENCES staff(id),
  filled_by_assignment_id TEXT REFERENCES assignment(id),
  notes TEXT
);
```

#### Modified Tables

**`staff`**

- Added: `voluntary_flex_available` (boolean, default false)

**`unit`**

- Added: `callout_threshold_days` (integer, default 7)

**`exception_log`**

- Added entity types: `"open_shift"`, `"staff_holiday_assignment"`
- Added actions: `"open_shift_created"`, `"open_shift_filled"`, `"open_shift_cancelled"`, `"assignment_cancelled_for_leave"`, `"callout_created_for_leave"`

---

### UI Navigation Update

The sidebar now includes:

1. Dashboard
2. Staff
3. Schedule
4. Scenarios
5. Callouts
6. **Open Shifts** (NEW)
7. Leave
8. Shift Swaps
9. PRN Availability
10. Rules
11. Units
12. Holidays
13. Audit Trail

---

### Documentation Updates

- `RULES_SPECIFICATION.md` - Updated to version 1.2 with all changes
- `docs/05-scheduling-rules.md` - Updated holiday fairness section
- `docs/07-handling-callouts.md` - Added open shifts and VTO sections
- `docs/08-configuration.md` - Added new settings documentation
- `docs/09-using-the-app.md` - Added Open Shifts page and Staff Calendar
- `docs/10-glossary.md` - Added VTO, Open Shift terms

---

### Migration Notes

#### For Existing Deployments

1. **Database Migration Required**
   - New tables need to be created (`staff_holiday_assignment`, `open_shift`)
   - New columns need to be added to `staff` and `unit` tables
   - Run `npx drizzle-kit push` or apply migrations manually

2. **Low Census Order**
   - Existing units will keep their current `lowCensusOrder`
   - New units will use the updated default: `["voluntary", "overtime", "per_diem", "full_time"]`
   - Update existing units manually if desired

3. **Holiday Tracking**
   - Historical holiday assignments before this update are not tracked
   - Annual fairness tracking starts fresh from this deployment
   - First full year of data will establish baseline

4. **Staff VTO Setting**
   - All existing staff default to `voluntaryFlexAvailable = false`
   - Staff can update their preference via the staff form
   - Managers can update on behalf of staff

---

### Technical Details

**Dependencies:** No new dependencies added

**API Changes:**

- `GET /api/open-shifts` - List all open shifts with shift/staff details
- `POST /api/open-shifts` - Create new open shift
- `GET /api/open-shifts/[id]` - Get single open shift
- `PUT /api/open-shifts/[id]` - Fill or cancel open shift
- `DELETE /api/open-shifts/[id]` - Delete open shift
- `GET /api/staff/[id]/schedule` - Get staff schedule for date range
- `PUT /api/staff-leave/[id]` - Enhanced to auto-create open shifts/callouts

**Breaking Changes:** None

---

## [1.1.0] - 2026-02-13

### Added

- Section 11 (Application UI Guide) in RULES_SPECIFICATION.md
- Documentation for Leave Management, Shift Swaps, PRN Availability pages
- Documentation for Unit Configuration and Holidays Management pages

---

## [1.0.0] - 2026-02-01

### Added

- Initial release of CAH Scheduler
- Complete scheduling rule engine with hard and soft rules
- Staff management with competency levels
- Shift and assignment management
- Callout logging and escalation workflow
- Leave request management
- Shift swap functionality
- PRN availability tracking
- Unit configuration
- Holiday management
- Audit trail
- Scenario comparison

---

_For questions about this release, please open an issue on GitHub._
