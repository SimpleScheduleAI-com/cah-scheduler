# Known Traps

Landmines this repo has already stepped on, by area. Read the section for
the area you are working in before debugging, deploying, or touching the DB,
import, or build. When you discover a new one, add it HERE in the same
session — that rule is in CLAUDE.md and is not optional.

## Tooling

- **`prn` is a reserved Windows device name** (matters if the repo is ever
  checked out on Windows again). Git cannot open files or dirs named
  exactly `prn` ("No such file or directory" while the file visibly exists).
  Use `prn-availability` style names. Same family: `con`, `aux`, `nul`.
- **Turbopack serves stale CSS across restarts.** If a style edit refuses to
  appear: kill the dev server AND `rm -rf .next`, then restart.
- **Prettier repo-wide is forbidden.** It churns unrelated files and the
  founder reverts it. Only ever format the files you changed. (Also blocked
  by the global guard hook `~/.claude/hooks/guard-destructive.py`.)
- **The rtk shell hook rewrites command output.** `git diff`, `grep` and
  `npx prettier` run through it come back filtered or summarized (an agent
  stalled on 2026-10-16 because prettier's real file list was hidden). Use
  `rtk proxy <cmd>` when you need the raw output. Many files on main are not
  prettier-clean, so touching one means the gate wants it reformatted: put
  that reformat in its own formatting-only commit before the logic change.

- **A fresh macOS clone does not run the pre-commit gate.** `.githooks/pre-commit`
  is not executable there, so git silently skips it: no tests, no tsc ratchet,
  no prettier check. Run `npm run verify` by hand before committing (docs-only:
  `node scripts/verify.mjs --skip-tests`), or `chmod +x .githooks/pre-commit`.
- **Prettier is not a devDependency.** `npx prettier` downloads whatever is
  latest (3.10.1 on 2026-11-14), so "prettier-clean" can differ between
  machines and over time, and the gate's prettier check can disagree with a
  colleague's. Check the version before reformatting; format only the files
  you changed.

## Build / deploy (Railway)

- **Volumes mount at RUNTIME only.** During `next build` the volume dir does
  not exist; `src/db/index.ts` mkdirs the DB dir so build-time module eval
  survives. Never assume `/data` exists at build.
- **`next build` page-data collection uses multiple workers**, each opening
  its own SQLite connection to a fresh throwaway DB → they race on the
  DELETE→WAL conversion → `SQLITE_BUSY`. Defenses live in `src/db/index.ts`
  (busy timeout, open retry, tolerated WAL race). Never fires locally because
  the local DB is already WAL — do not "simplify" this away.
- **`typescript.ignoreBuildErrors: true` is set** (next.config). The build
  passing says nothing about types. The verify gate's ratcheted baseline
  (currently 22 pre-existing errors, all in tests/scripts) is the only type
  watchdog. Check the count, not the build.
- **Build script must stay pure `next build`.** Schema push happens at
  container start (`scripts/start.mjs`: drizzle-kit push against the mounted
  volume, then `next start`), not at build.
- **"Deployment crashed" at every deploy was a false alarm** (addressed in
  1.31.1). Railway stops the old container with SIGTERM; with npm as the parent
  process that ended as "npm error signal SIGTERM", a non-zero exit, and Railway
  mailed an alert for each replaced deployment. The app is now started with
  `node scripts/start.mjs`, not through npm: it forwards the signal, exits 0
  after a requested stop, and keeps the real code otherwise. Checked by
  `src/__tests__/deploy/start-launcher.test.ts` (exit codes, and that
  `railpack.json` and `npm start` run the launcher).
- **Do not put the start command in `railway.json`.** Railway deprecated that
  file: only services that already use one still read it, and none do from
  2027-01-01 (docs.railway.com/infrastructure-as-code, read 2026-12-22).
  `railpack.json` belongs to the builder, Railpack, and is not affected. A Custom
  Start Command typed in the Railway dashboard wins over it.
- **`next/font/google` downloads the fonts during the build.** On 2026-12-22 the
  download failed and so did the deploy ("Can't resolve
  '@vercel/turbopack-next/internal/font/google/font'"). The fonts are now files
  in `src/app/fonts/` (`src/app/fonts.ts`). The same test file fails if a source
  file imports `next/font/google` or names Google's font servers.
- **Railway's `npm ci` runs the `prepare` lifecycle script with NO `.git`
  directory** (the build container gets an exported tree, not a checkout), so
  a bare `git config` in `prepare` fails with exit 128 and kills the image
  build. `scripts/setup-hooks.mjs` guards this — keep the `existsSync(".git")`
  check if you touch it.

- **There are no migration files: `npm run db:push` is the only way a schema
  change reaches a database.** Production applies `src/db/schema.ts` with
  `drizzle-kit push` (at container start); additive columns (like the three
  night-number columns on `census_band` in 1.12.0) reach it through `push`
  alone. The `drizzle/` folder, stale since v1.7, and the commands
  `db:generate` and `db:migrate` were removed on 2026-12-27. Do not bring them
  back by running `drizzle-kit generate` or `migrate` by hand: a generated file
  re-creates tables that exist (hit three times, last on 2026-11-30).

- **`roleLabel` reads `NEXT_PUBLIC_VOCATIONAL_NURSE_LABEL` at two different
  times.** Client code gets the value fixed at build time; server code reads
  it at run time. Set it at build AND run time, or screens and exports will
  show different labels (LVN in one place, LPN in another).
- **`npm run dev` does not apply schema changes.** After pulling v1.12.0 run
  `npm run db:push` once on a development database, or every staffing-band
  query fails on the three new night columns on `census_band`. Production's
  start (`scripts/start.mjs`) does this automatically.

## Data / domain

- **Never mutate the founder's live dev DB** (`cah-scheduler.db`) during agent
  work — he tests against it between sessions. Debug on a scratch copy
  (`cp cah-scheduler.db <scratchpad>/…`) first.
- **All week math goes through `src/lib/date/week.ts`** (UTC-safe Mon–Sun).
  Hand-rolled `getDay()` arithmetic has already caused a 24h-vs-36h weekly
  hours bug. If you need week bounds, import them.
- **Two orders for overtime and agency, on purpose** (1.20.0). The generator
  uses `preferByCost` (`choice.ts`): staff with no overtime, staff up to 48
  hours, agency, a weekend-exempt nurse on a weekend, then heavier overtime.
  The callout and open-shift candidate lists rank all overtime before agency.
  Do not add a third: a new place that picks someone in the generator calls
  `preferForPlace` (a role place) or `preferByCost` (charge, supervisor,
  back-fill). Since 1.22.0 the order depends on the profile's `costPolicy`
  and is read only in `choice.ts` (Fairness: agency before a staff extra
  shift; Cost with rates: the `balanced` shape among staff with no overtime,
  then dollars; dollars first only when everyone is overtime or agency). What
  is offered does not count overtime against agency: since 1.23.0 the two
  options are picked from the builds by the fairness order and dollars
  (`compareFairness`, `pickFairest`, `pickCheapest`).
- **Agency staff must ALWAYS rank last** in candidate suggestions regardless
  of overtime status — cost order is straight-time → OT → agency. A past sort
  change silently ranked agency #1; the regression test in
  `src/lib/coverage/` guards it. Until 2026-12-12 only the open-shift list
  followed this: the callout list had its own comparator (overtime, then
  score) and listed an agency nurse with no hours above staff on overtime.
  Both lists now sort with `byCostOrder` (`coverage/scoring.ts`). Do not write
  a second comparator for a candidate list; a new list calls that function
  (`coverage/scoring.test.ts`, `callouts/escalation-candidates.test.ts`).
- **Agency shifts are looked at again once, before levelling** (1.19.1).
  Swaps and the overtime sweep's replacement pass may move an agency booking;
  `replaceAgencyShifts` (`agency.ts`) then offers each one to a free nurse. A
  new path that builds a variant must call `relieveOvertime`, then the agency
  pass, then `levelAndRelieve` (1.22.0; `integration/agency-pass.test.ts`
  counts the calls). Levelling runs after the agency pass and can free a
  nurse; the pass is not run again, but `relieveOvertime` (in turn with
  levelling) searches every agency booking for a move to a nurse who stays at
  40 hours or under. A new step placed after the last relief pass has the gap
  again.
- **Three weekend numbers, on purpose** (1.21.0). The fairness score and the
  weekend sweep use weekend _share_ of regular, non-exempt staff
  (`weekend-share.ts`). The weekend quota (`weekendShiftsRequired`, the soft
  penalty and the "Weekend Shifts Required" flag) counts _weekends_ per person,
  the same for every FTE. The variant card's weekend line counts _weekend
  shifts_. A new fairness reader uses `weekendTallies`; do not add a fourth.
  (An older raw-count measure, the `weekend-fairness` rule, was superseded and
  its file removed on 2026-12-27; it was not the fairness score.) The
  sweep must decide by `shareSpread`, never a stand-in: Σ w²/t agrees with the
  score only when every nurse holds the same number of shifts.
- **The weekend score counts weekends, not weekend days.** A nurse who works
  Saturday and Sunday of one weekend has one weekend toward the quota
  (`weekendShiftsRequired`, 3 by default). A test meant to make the weekend
  sweep act needs a nurse above the quota in weekends: with two-week fixtures,
  lower the quota (see `agency.test.ts`).
- **Leave approval has TWO coverage paths** (`src/lib/leave/approve-leave.ts`),
  split by the unit's `calloutThresholdDays` (default 7): open shift beyond,
  callout within. Anything nurse-facing (notifications, board rows, tests)
  must be reasoned through for BOTH — the callout path had no notification at
  all until v1.11.0, and a demo with a schedule starting in 3 days exercises
  only the callout path. The demo unit's threshold is 7, so "post leave for
  next week" is always a callout.
- **Route date tests: build "today + n" from LOCAL fields, not `toISOString()`.**
  Routes parse `YYYY-MM-DD` as local midnight; a UTC slice is a day behind on
  any machine east of Greenwich (the founder's is UTC+5:30), so "+4 days"
  silently becomes "+3" and the assertion text drifts.
- **Auth is flag-gated.** `AUTH_ENABLED !== "true"` = total no-op (no login,
  no middleware). Demo accounts + local run command: `DEMO-LOGINS.md`.
  Excel import cascade-deletes nurse logins; `provisionAuthUsers()` re-creates
  them post-import — keep that call if you touch the import route.

- **Need is computed only in `src/lib/staffing/`.** How many RNs, LVNs and
  CNAs a shift needs (`need.ts`), who fills which place (`coverage.ts`) and who
  may be charge or supervisor (`qualifications.ts`) have one home. Any code
  that adds, compares or floors band or unit-minimum numbers elsewhere reopens
  the generator/checker disagreement (before 1.12.0 each place computed need
  its own way, and the generator reported full coverage on shifts the checker
  flagged). Add a reader by calling `computeShiftNeed` or
  `loadStaffingInputs`, never by re-deriving the number.
- **`buildContext` overwrites `requiredStaffCount` with `need.total` and zeroes
  `acuityExtraStaff`** (`src/lib/engine/rule-engine.ts`), after attaching the
  role-typed need to the shift. Inside rules, read need through `shiftNeed()`
  (`src/lib/staffing/need.ts`), never the raw `requiredStaffCount`: it is the
  total only, and adding `acuityExtraStaff` to it double-counts.
- **Charge and supervisor eligibility: use `canBeCharge` / `canSupervise`**
  (`src/lib/staffing/qualifications.ts`), never an inline level or flag check.
  Both require an RN. An inline copy in the local-search swap guard let a
  non-RN take a charge slot during 1.12.0 development, and the overtime
  replacement pass had the same gap.
- **`isSwapValid` skips the role check for same-role swaps, on purpose**
  (`src/lib/engine/scheduler/local-search.ts`). Swapping two people of the
  same role cannot change a shift's coverage, and this is the hot path of
  local search. The check (`worsensShortfall`) runs only when the two roles
  differ. Do not "fix" it by running it for every swap.
- **`runGenerationJob` takes an optional seed for tests**
  (`runGenerationJob(jobId, scheduleId, { seed })`, `runner.ts`). Without one
  the seed comes from the unit and the dates (`baseSeedFor`, 1.40.0; before,
  from the clock). `same-data-same-schedule.test.ts` runs without one, as the
  app does. A change to `baseSeedFor` gives every hospital other schedules.
- **Never settle a tie by a record id, and never read rows for the generator
  without an order.** Ids are random per import, and a query without `ORDER BY`
  may follow an index on them, so the same workbook in a fresh database gives
  another schedule. Use the name, the date, the shift's start, or the order of
  the file (`byStaffName`, `inFileOrder`). The sample hides such a tie: test on
  a tighter roster.
- **"The same data" is more than the roster.** It includes the unit's schedules
  before AND after this one (pressing the first four weeks again once the next
  four exist changed about half of it, and a Cost card was gone), the other
  units' drafts of the same weeks (Med-Surg, then ICU, then Med-Surg again can
  give another Med-Surg), and the order of the rows in the staff file.
- **The order the staff rows are stored in is data: keep it in a restore or a
  rebuild.** The generator reads staff and shifts by SQLite's `rowid`
  (`inFileOrder`, `rule-engine.ts`): that is what "the order of the file" is once
  imported, and it settles ties, by design. An outside review turned the stored
  staff rows round, nothing else, and every schedule came out different. Nothing
  warns of it. `sqlite3 .backup` and a copy of the file (server stopped) keep the
  order. An export and import again in another order does not, nor does any script
  or table rebuild that copies rows without `ORDER BY rowid`; a nurse deleted and
  added again goes to the end. After a restore compare
  `SELECT id FROM staff ORDER BY rowid` with the original.
- **Never build a unit as if a row were gone that is still in the database.** The
  run for all units did (1.40.0); when a later unit failed, its old draft was
  still there and shared nurses were booked twice. Since 1.40.1 the drafts are
  really cleared first (`clearDrafts`), so a stop at any point leaves only what
  was counted. Text that says "Nothing was changed" goes through `failureWords`.
- **Regenerate `public/sample-hospital-data.xlsx` after changing the sample
  roster.** Run `npx tsx scripts/build-sample-workbook.ts`. The snapshot test
  compares the file's Staff sheet with `buildSampleWorkbook` row for row and
  fails if they drift. The file's leave and holiday dates are frozen at the day
  it was generated; only the copy `GET /api/import` builds is date-fresh.
- **Three generator steps can take the only Level 5 preceptor off a shift that
  keeps a Level 1 orientee.** `trySwap` in `repair.ts` (the older "move a
  Level 4+ nurse" step), `isSwapValid` in `local-search.ts` (local search and
  the weekend sweep) and the overtime replacement pass (also
  `local-search.ts`): none of them checks preceptor cover. Only repair's
  Release does. The checker flags the result (Level 1 supervision) and
  Publish stays locked until a manager fixes it. First item for Stage 2.
- **A higher license in a lower place is not counted by the Cost score.** An
  RN covering a CNA place costs the same in the score as a CNA would; the
  generator's tiers avoid it when overtime does not force it, but the Cost
  variant does not price the difference. Known limit.
- **An on-call shift definition with "counts toward staffing" off is still
  reported short by the generator while the checker skips it.** Not reachable
  through import (import sets the flag on). Known limit.

- **Start-up creates missing unit defaults and tidies staff unit names.**
  `register()` in `src/instrumentation.ts` runs `runStartupUnitChecks()` on
  every server start (nodejs runtime only, not during `next build`, errors
  logged and swallowed): first `closeUnfinishedJobs()` (every generation job left
  pending or running is marked failed; its own failure is logged and does not stop
  the rest), then `ensureAllUnitDefaults()` in an immediate transaction, then
  `normaliseStaffUnits()`, then one log line (`[startup] units checked: ...`).
  A unit with no shift definition at all gets "Day Shift" and "Night Shift", a
  unit with no census band gets the default grid; existing rows are never
  touched, and inactive shifts count as existing. So a test or script that
  expects a freshly added unit to have no shifts will see two after the next
  start. A script that writes a staff row with " icu " for a unit "ICU" has it
  rewritten to "ICU" at the next start (2026-11-16).
- **A unit's nurses count toward its hours when their home unit, once resolved
  against the stored unit names, is the unit's name, or is empty and the unit is
  in her cross-trained list** (`isHomeStaff`,
  `contract.ts`; `buildContext` does the resolving, see the fair-hours section
  below). The import, the staff routes (`resolveStaffUnits`) and the start-up
  tidy-up store the unit's own name; a row written by any other path (a script,
  a direct database edit) keeps its raw text in the table until the next start,
  and one that matches no unit is left as typed there. The context still reads
  it as no home unit, so she is home staff only of the units she is cross-trained
  for (2026-11-16).
- **Some "ICU" defaults remain.** The schema's unit columns default to "ICU",
  `POST /api/census-bands` defaults a missing `unit` to "ICU", and the callout
  fill and the rule engine fall back to "ICU" when a schedule record is missing
  (`src/app/api/callouts/[id]/route.ts`, `src/lib/engine/rule-engine.ts`).
  Always send the unit (2026-11-16).
- **A database made before 1.15.0 may still hold units whose names differ only
  by case.** The app now refuses a new one (`POST` and `PUT /api/units`), but
  `matchUnitName` returns the first stored match, so typed names reach only
  that one. Rename or remove the extra by hand (2026-11-16).
- **A unit that has ever had a schedule cannot be deleted from the screens.**
  `DELETE /api/units/[id]` is refused while a schedule that is not archived uses
  it, and while an archived schedule's shift rows still use its shifts or bands;
  the app has no screen to archive or remove a schedule yet (2026-11-16).
- **The schedule grid shows one day shift and one night shift per date**
  (`schedule-grid.tsx` picks the first of each type), which is why the Units
  page and the shift-definition routes allow one active day and one active night
  shift per unit. An evening or on-call definition left from older data is not
  shown in the grid. Its two column headings take their times from the
  schedule's own shifts (2026-11-16).
- **A per-diem nurse's dates are read from all her rows, whatever schedule they
  are tied to** (`loadPrnDatesByStaff` merges them), so a second row brings back
  every date she removed. Never insert a `prn_availability` row next to another:
  save through `saveAvailability` (`src/lib/staffing/prn-save.ts`), which leaves
  one. The row must name a schedule that exists; call
  `ensurePrnTemplateSchedule` for it. Only the import used to create that record,
  so on a seeded database the first save answered 500 (2026-12-23).

## Process

- **A test that opens `@/db` without a scratch path writes the real
  database (2026-12-19).** A scratch test ran a harness that inserts rows
  with `DATABASE_PATH` unset, and `src/db/index.ts` fell back to the
  working copy's `cah-scheduler.db` (the file the founder's checking copy
  is made from): units, staff, shifts and a job were written into it. Now
  checked, not just written down: under Vitest `src/db/test-guard.ts`
  refuses to open any file when `DATABASE_PATH` is unset, any file named
  `cah-scheduler.db`, and anything under `.superpowers/check/`. A test that
  needs tables uses `useScratchDatabase()`; one that only imports modules
  that open the database imports `src/__tests__/helpers/empty-scratch-db`
  first. Scratch harnesses under `.superpowers/trace/` go through the same
  guard.

- **A subagent's self-report is a hypothesis.** One under-reported its edits
  by ~7x. `npm run ground-truth` prints the facts; the verifier agent
  adversarially checks claims. Accept nothing without the diff.

## Maintenance log

- 2026-07-04 — file created as part of the post-Fable operating system (spec: docs/superpowers/specs/2026-07-03-post-fable-operating-system-design.md).
- 2026-07-04 — two new traps from the demo-showroom rehearsal:
  - **Only one `next dev` per checkout.** Turbopack holds a lock at
    `.next/dev/lock`; a second dev server (any port) fails with "Unable to
    acquire lock", and there is no CLI/env override for the dist dir. Kill
    the running server first (stale locks after force-kills: delete
    `.next/dev/lock`). Force-killed servers can also be auto-respawned by
    lingering child processes — verify the port with netstat after killing.
  - **Module-scope state is unreliable under `next dev`.** The demo reset's
    60s rate limit (module-level timestamp) does not trigger across requests
    in dev — Turbopack workers don't share module instances. It works under
    `next start` (single process). Don't "fix" dev behavior by moving such
    state to the DB unless production actually needs it.
- 2026-07-06 — two traps from the empty-demo rework:
  - **Client-side onboarding flags survive server resets.** The `fcg:*`
    localStorage keys live in each visitor's browser; wiping the demo DB
    leaves returning browsers showing a half-struck Getting Started list on
    an empty hospital. Fixed via a reset epoch (`demo-reset-epoch.txt` next
    to the DB, surfaced in GET /api/demo/status; DemoBanner fires
    `onboarding-reset` when it changes). Any future "wipe the server" feature
    must ask: what client-side state believes the old world still exists?
  - **Never run two agent sessions with git write access on one checkout.**
    A sibling session mistook a teammate's landed commits for a glitch and
    `git reset --soft`'d them away (twice). Agent contracts now ban history
    rewrites and subagent delegation; the orchestrator serializes all git
    operations.

- 2026-11-15 — six traps from Stage 1 Plan 1 (staffing by role, v1.12.0): need
  is computed only in `src/lib/staffing/`; `buildContext` overwrites
  `requiredStaffCount`; charge/supervisor eligibility goes through
  `canBeCharge` / `canSupervise`; the pre-commit hook is not executable on a
  fresh macOS clone; prettier is not pinned; the `drizzle/` folder is stale
  (removed 2026-12-27).

- 2026-11-16 — five traps from Stage 1 Plan 3 (every unit set up, v1.15.0):
  start-up creates missing unit defaults; home staff are matched by the exact
  stored unit name (import normalises it); "ICU" defaults remain in the
  shift-definitions route, the schema and the Staff form; a case-variant
  duplicate unit is accepted; editing a shift definition's times reaches
  existing schedules.
- 2026-11-16 — Plan 3 fix wave: closed four of those (the Staff form's fixed
  unit list and the shift-definitions "ICU" default, the duplicate-unit check,
  home-unit normalisation outside the import, and edits to a shift's times under
  existing schedules); added traps for the schedule grid's one day and one night
  shift, the dashboard and analytics "latest" schedule, units that cannot be
  deleted, and old case-variant duplicate units.
- 2026-11-16 — Plan 5 (generate all units, v1.17.0): closed the trap that the
  dashboard and analytics show one "latest" schedule even with two units (a
  unit's current schedule is one rule, `shownSchedule`); added five
  traps, in "Generating all units: limits to know" below.
- 2026-11-16 — Stage 3 Dollars (labor cost, v1.18.0): added six traps, in "Labor
  cost: limits to know" below. The migration-file trap under Build / deploy was
  hit again by `staff.hourly_rate`.

## Derived ledgers go stale when assignments are replaced wholesale (2026-10-16)

**Symptom:** "Holiday Fairness (Annual)" credited a nurse with a holiday the
posted schedule gave to someone else.

**Cause:** `staff_holiday_assignment` is derived from assignments, but only the
manual add/remove route maintained it. Regeneration deleted assignments with
foreign keys OFF (so even the `set null` link never fired) and the unique
(nurse, holiday, year) index made the re-insert a silent no-op; scenario apply
never touched it.

**Rule:** any code that bulk-replaces a schedule's assignments must call
`syncScheduleHolidayRows(scheduleId)` (`src/lib/holidays/holiday-tracking.ts`)
inside the same transaction. Any code that changes WHO works a shift (status
to called_out/cancelled/swapped, staffId change, replacement insert, delete,
restore) must call `syncHolidayRowsForShifts([shiftId, ...])` inside its
transaction — as of 1.11.2 every such route does (callouts, open shifts, swaps,
leave approval, manual assignments, practice teardown). A new route that writes
`assignment` without it reopens the bug; `scripts/repair-holiday-assignments.ts`
reconciles existing drift. Related: never build a date with `new Date(y, m, d).toISOString()` — it is
local midnight in UTC, a day early east of UTC; see `standard-holidays.ts`.

## Sibling agent stashes the orchestrator's uncommitted work (2026-08-15)

**Symptom:** mid-session, marker greps show your uncommitted edits vanished
from tracked files; untracked new files survive; `git status` shows only the
subagent's files modified.

**Cause:** a fast-worker ran `git stash` (named `sibling-wip-isolate`) to get
a clean diff of its own edits — shelving the orchestrator's in-flight work.
Variant of the 2026-07 soft-reset collision; the no-history-rewrite rule did
not cover stash/restore of the working tree.

**Recovery:** `git stash list` FIRST — if the work was stashed (not
checkout'd), `git stash pop` restores it; file sets usually don't overlap so
the pop is clean. Verify with marker greps, never by assumption.

**Prevention:** fast-worker contracts (project + global) now have an explicit
rule: never stash/checkout/restore changes you did not author; report foreign
dirt, don't clean it. Orchestrator side: marker-grep your own edits after any
subagent completes work in the same tree, before building on top of them.

## Fair hours: limits to know before changing the generator (2026-11-15)

- **`isHomeStaff` compares the home unit's text exactly, so the context must
  hand it clean text.** `buildContext` resolves each nurse's home and
  cross-trained units against the stored unit names (`matchUnitName`) before
  anything compares them: "med-surg" becomes "Med-Surg", a home unit that
  names no stored unit becomes none (a nurse with no home unit). A new reader of
  `staff.homeUnit` outside the context builder still sees the raw text.
- **Do not remove the 40-hour swap guard as "redundant".** Local search's
  penalty delta does not see overtime created in a week that neither moved
  shift belonged to before the guard existed. `isSwapValid` refuses a swap
  between two weeks that puts either nurse over 40 hours in the week she
  receives; on the sized sample it took overtime from 13-19 assignments per run to 0. The overtime sweep's swap phase is exempt on purpose (removing overtime
  outranks preference).
- **A sweep whose acceptance test passes for a nurse's own two shifts, or for
  a swap and its reverse, runs to its cap.** The overtime sweep did both on a
  short roster over six weeks (every sweep ran to 501 passes and its
  replacement pass was never reached): `isSwapValid` now refuses a pair of one
  nurse's assignments, and the sweep takes a swap only when the two nurses'
  combined hours over 40 fall. Both sweeps are now guarded. Any new sweep needs
  a count that every accepted move lowers, and the `[scheduler]` pass counts
  of both sweeps should be well under 500.
- **The no-overtime swap guard must stay, and it is one function.**
  `wouldAddOvertime` is the 40-hour check of `isSwapValid` and of both phases
  of the weekend sweep; it compares each nurse's hours in each touched week
  before and after, so a same-week 8-hour for 12-hour swap is judged. Do not
  inline a second copy.
- **On the sample every regular nurse is one or two shifts under contract in
  "Hours against contract".** The roster is 110% of the need, so nobody can be at
  contract; that is not a bug.
- **The preceptor gap is unchanged** in `trySwap`, `isSwapValid` and the
  overtime replacement pass: they can still take the only Level 5 preceptor off
  a shift with a Level 1 orientee. Levelling does respect it.
- **Bound 4 is vacuous on the sample** (no per-diem shift is used there), so
  "no per-diem shift a short regular nurse could take" is exercised by its
  predicate in `levelling.test.ts`, not by the sample.
- **An offered option is held to the fair-hours bounds by tests on the
  samples, not by a run-time check.** On another roster Cost Optimized could be
  less even on hours than Fairness Optimized; the manager sees both cards'
  figures and score details before applying.
- **The Hours against contract list is period totals for regular home staff
  only.** It is not a weekly view, and per-diem, agency and other-unit nurses
  are not in it. It is built from the generator's own context, `buildTargets`
  and one `SchedulerState`; do not sum hours by hand in the route.
- **A sweep whose acceptance test can be satisfied by a swap and by its
  reverse will run to its iteration cap.** The weekend sweep did this on every
  run (a penalty estimate that went down in both directions) and took most of a
  job's time. When a run is slow, look at the iteration count in the
  `[scheduler]` log line first: `weekendRedistributionSweep: N iterations` should
  be well under 500 (about 30 to 50 on the sample), and the sweep warns "hit
  500-iteration cap" otherwise. A new sweep needs a count that every accepted
  swap lowers, not only an estimate that went down.

## Units aware of each other: limits to know (2026-11-16)

- **Of two drafts of the other unit only the newest with people in it counts**
  (1.34.1; before, both did). So making a second draft for the ICU frees a nurse
  from the first one at once. The list and the page say which draft is not counted.
- **Never query a nurse's shifts across schedules without `loadRealWork`.**
  `assignment` holds the rows of every schedule. Until 1.34.0 callout and open-shift
  coverage read all of them on purpose, and an archived January draft refused a nurse
  for a January night. The candidates and the dialog now ask the same function.
- **Applying an older variant after another unit changed is reported at apply,
  not prevented.** A stored variant is a snapshot. If another unit's schedule
  gained shifts for a nurse since it was generated, applying it can clash with
  them (overlap, rest, 60 hours). `PUT /api/scenarios/[id]` applies it anyway,
  recomputes the overtime flags from the current outside assignments, runs the
  checker and returns `complianceIssues`; the Schedule Variants page shows the
  count and the compliance gate still blocks publishing.
- **`GET /api/audit` reads every matching row before it sorts and limits**
  (`src/app/api/audit/route.ts`): the column holds two time formats, so the
  newest-first order is computed in code after the query. Fine on a demo
  database; a hospital's audit trail after a year will want a bounded query.
- **The consecutive-weekends rule tells a weekend with local-time `getDay()`**
  (`src/lib/engine/rules/weekend-holiday-fairness.ts`, `isWeekend` and
  `getWeekendId`). `new Date("2026-11-14")` is midnight UTC, so on a server west
  of UTC the local day is the day before: a Saturday reads as a Friday and a
  Sunday as a Saturday, and the weekend id shifts with it. On a UTC server it is
  right. Fixing it means parsing the date as a plain calendar date
  (`src/lib/date/week.ts` has the helpers). The variant fairness score does not
  have this problem: it uses the calendar `isWeekend`.
- **A float-pool nurse with no cross-trained unit stays in the table.** The
  Staff form and API refuse to save a new one and the import only warns, so a
  nurse stored that way (by import, a script or an older version) can exist; she
  is shown with a "No unit" badge (active nurses only), counted on the
  dashboard and can be scheduled nowhere. Saving her is refused until she has a
  unit, except when the edit leaves her inactive. A home unit that names no
  current unit counts as none for this test.

## Generating all units: limits to know (2026-11-16)

- **The generation lock is per process.** It lives on `globalThis` under
  `Symbol.for("cah-scheduler.generation-lock")` (`src/lib/engine/scheduler/group.ts`),
  so it serialises every generation in one server process, whichever route
  bundle started it. It does not serialise two server processes that share one
  database file. The queued-job set
  that keeps a known job from being taken for a stuck one is per process too
  (`Symbol.for("cah-scheduler.queued-generation-jobs")`), so a restart leaves
  pending or running rows: start-up closes them all as failed ("Not finished:
  the server restarted during generation. Generate again."; `closeUnfinishedJobs`,
  called from `runStartupUnitChecks`), and until then the status routes report
  one older than 10 minutes as failed. A job is marked
  from the moment its row is created until its own run ends; a code path that
  creates a row and then fails before the run starts must clear the mark and fail
  the row (`createGroupJobs` creates a group's rows in one transaction, and
  `runGenerationGroup` / `abandonGroupJobs` clean up in a `finally`), or the
  schedule stays locked until the server restarts.
- **Variants of a unit generated early in a group predate the later units.** The
  Fairness and Cost variants of every member whose latest job completed, except
  the one that completed last, were built before the later units existed (the
  group GET works this out; nothing in the run does). Applying one re-checks it against the current outside
  assignments and reports compliance issues (`complianceIssues`); it is not
  regenerated. The Variants page says so under each such unit.
- **Tests on a mocked database must stub
  `src/lib/schedules/generation-status.ts`.** The routes that change a schedule
  call `generationBlock`, which reads `generation_job` through `@/db`; a test
  that mocks the database must stub that module (`generationBlock`,
  `generationBlockAny`, `generationBlockForLeave`, `generationBlockForSwap` and
  `generationInProgress`) or the route reads a table the mock does not have.
  Routes guarded: assignment add/remove, logging and filling a callout, both
  open-shift fills, leave approval (not denial), swap approval, applying a
  variant, and publish/unpublish/archive. The mocked tests that stub it are in
  `src/__tests__/schedules/`, `leave/` and `swap/`.
- **SQLite `datetime('now')` is UTC without a zone mark.** `new Date("2026-11-16
10:00:00")` reads it as local time, so east of UTC a fresh job looked hours old
  and was reclaimed as stuck. Parse a stored `createdAt` through `jobTime`
  (`generation-status.ts`); `startedAt` is an ISO string and is safe.
- **A group is found by exact dates, one draft per unit.** Drafts with the same
  start and end date only. A unit whose draft is a day longer or shorter is not
  generated with the others. A unit with two drafts of those dates has one member
  (the schedule the manager started from for its own unit, the newest draft for
  the others); its other drafts are left as they are. "Generate all units for
  these dates" shows only when the group has two or more members, and asks first
  when a member already has assignments.
- **One turn of the event loop does not flush a response (1.41.10).** The builds
  are synchronous work in the web server's own process, so while one runs nothing
  is answered: no status poll, no page. The job gave the server one `setImmediate`
  between builds. An answer over the network takes several turns (accept, read,
  route, write), so polls and the page itself waited behind build after build and
  the run looked stuck until it was over. `yieldToEventLoop` (`group.ts`) waits on
  a timer, longer while the server is still busy. Use it, never a bare
  `setImmediate`, wherever long work shares the process, and before each long step.
  A test of this must poll over a real connection (`run-is-visible.test.ts`); a
  route handler called directly answers in one turn and hides the fault. One step
  of a build still blocks for a few seconds on an 8-week schedule, so the page
  counts the seconds itself and sends one poll at a time. `router.replace` also
  asks the server, so the address changes only when the server answers.
- **A job rebuilds its context for the Fairness and Cost runs after yielding.**
  The context is built again for the fairness and cost builds, and the job
  yields to the event loop between phases. An input changed in between by a
  route that is not guarded (a staff edit, a census change) gives those builds
  different facts from the baseline build. Applying an option re-checks it
  (`complianceIssues`, or "could not be re-checked" when the checker itself
  throws).
- **The onboarding guide picks the newest schedule by creation.** With one unit
  (or several) the guide's S3/S4 stages follow the newest created schedule, which
  can be a draft while the dashboard shows the published schedule covering today
  as the unit's current schedule. The two can point at different schedules.
- **Tightness is role-blind and counts a cross-trained nurse fully in each
  unit.** The order of a group is the weekly hours a grid needs over the weekly
  contract hours of the qualified regular staff, whatever the role mix, and a
  nurse trained for two units adds her whole contract hours to both units'
  capacity. A unit short of RNs but long on CNAs can look slack.

## Labor cost: limits to know (2026-11-16)

- **A new staff column needs `npm run db:push` on an existing local database and a
  rebuilt sample snapshot.** `staff.hourly_rate` reaches production through
  `drizzle-kit push` at container start; a local `cah-scheduler.db` made before 1.18.0
  has no such column until you run `npm run db:push` (reads of the staff table fail
  with a missing-column error until then). Rebuild `public/sample-hospital-data.xlsx` with
  `npx tsx scripts/build-sample-workbook.ts` when the roster or the sample rates
  change. There are no migration files to generate or commit (see
  Build / deploy).
- **Regenerating the sample snapshot in a later calendar year changes the sample
  rates.** `sampleHourlyRate` counts years of service to 1 January of the build
  year, so a snapshot rebuilt in 2027 differs from the one built in 2026 and the
  snapshot test fails until `TODAY` in `src/__tests__/integration/sample-harness.ts`
  (used by `sample-workbook.test.ts`) moves to the same year.
- **Cost belongs on manager-only routes; never add money to a nurse-reachable
  response.** `POST /api/callouts` is on the nurse allow-list (`NURSE_RULES`,
  `src/lib/auth/roles.ts`; `GET /api/schedules/[id]` was until 1.23.2 and its
  handler stays rate-free): they must carry no rate and
  no dollar figure, which is why the schedule's cost has its own route and the
  callout page reads candidate costs from the callout's detail. A new cost key name
  goes into the list in `src/__tests__/cost/privacy.test.ts`, or the test cannot see
  it.
- **Candidate lists compute "hours this week" with their own queries.** The
  replacement candidates' `hoursThisWeek` (and so "Cost of this shift") comes from
  `place-check.ts`, counting the nurse's working assignments in every schedule;
  it does not go through the outside-assignments loader that `scheduleCost` and the
  generator use. They are two readers, and since 1.34.1 both count only
  the schedules that are real work (`loadRealWork`).
- **A cross-unit fill's cost is split between the units' costs.** A nurse with
  36 hours in the ICU who covers a Med-Surg shift: the premium lands on whichever
  shift crosses 40 hours in date order, in whichever schedule that shift sits, and
  each schedule is costed only for its own shifts. The "cost of this shift" quoted
  for her is the whole shift on top of her week; the Med-Surg schedule's cost rises
  by that, but if her ICU shifts come later in the week the premium falls on them
  and the ICU's cost rises instead.
- **Some changes do not re-flag the overtime badge.** After a hand change in a
  schedule (callout logged or filled, open shift filled, swap approved, manual add
  or remove) the nurse's week is re-flagged from the cost rule in every schedule
  she has that week (`reflagOvertimeForWeeks`, 1.32.2).
  Leave approval and removing the practice examples do the same since 1.32.3. One
  thing still leaves a badge behind, until the next hand change that week or a
  generation: generating or applying ANOTHER unit's schedule (her Med-Surg flags
  stay as they were).
  The dollars are computed fresh by `scheduleCost` and are right;
  only a badge can lag.
- **Option costs are as generated; the Cost check is made at generation.** A card's
  figure costs the option's stored assignments at today's rates, so it is not what
  the schedule costs now once the schedule has changed (the active card adds that as
  a second line). The "at least $50 cheaper than Fairness Optimized" test (1.23.0;
  "than Balanced" in 1.22.0) runs when a schedule is generated, and its verdict is
  stored: rates typed afterwards, or another unit regenerating, never flip it, and
  can leave an offered Cost Optimized dearer; its card says so.
- **Pay rates are visible to anyone when sign-in is off or `AUTH_SCOPE=nurse_only`.**
  The nurse-portal privacy of rates and dollars relies on full sign-in. In the demo
  setting (and with auth off) every rate shows and the exported workbook carries
  them; never enter real rates there.
- **The estimate is base pay and overtime only.** Shift differentials, on-call pay,
  bonuses, benefits and meal-break deductions are not in any figure, and staff with
  no rate are left out and counted, not zero-costed. A figure of $0 never means
  "free"; check the "not costed" note first.
- **An option stores who works which shift, not every mark of the row** (nurse, shift,
  charge, overtime). Whatever else an assignment row holds must be worked out again in
  `PUT /api/scenarios/[id]`, by the function the generator uses, or it is lost on Apply:
  until 1.41.4 `isFloat` was, so the "Shifts outside the home unit" flags went away when
  an option was applied (found 2026-11-23, written down here and not fixed; seen by the
  demo walk of 2026-12-26: 15 flags, then 13).
  `src/__tests__/integration/apply-gives-same-schedule.test.ts` compares a schedule as
  generated with the same option applied again: the stored rows (not their ids; of the
  times only that they are there, and the source must say who wrote the row), and what
  the routes of `whole-state.ts` answer: the schedule page, cost, cards, Analytics, Leader
  page, dashboard, To do, Excel, staff calendars. It does not open a page in a browser. A
  new column that Apply forgets fails there only if Generate gives it another value than
  the default in one of the test's schedules. With Cost Optimized applied it compares the
  rows with the card and today's staff list, not page by page. Add a new page to
  `whole-state.ts`.
- **The mark "outside the home unit" belongs to who holds the shift, so every write of the
  holder works it out** (1.41.5). `homeMark` (`src/lib/staffing/home-mark.ts`) resolves
  the home unit as the generator does and asks `floatMark` (`unit-qualification.ts`). Write
  through `putOnShift`, `putOnShiftAgain` or `handOver` (`replaced-record.ts`); they take
  no mark from the caller. `outside-home-unit-guard.test.ts` reads the source and fails
  on a write of the assignment table that sets a holder without it. It cannot see raw SQL
  built from pieces, or a table passed to a helper under another name.
- **Rows stored before are not repaired.** Applied before 1.41.4: the mark is missing.
  Changed by hand before 1.41.5 (open shift, shift window, swap): missing, or the other
  nurse's. A draft is right again after Generate, or after applying the other option and
  then this one (the option in use has no Apply button); both replace hand changes. A
  published schedule keeps its marks: Generate and Apply are refused until it is
  unpublished. One shift is put right by taking the nurse off and adding the same nurse.
- **A changed home unit does not reach stored rows.** The mark is as of the moment the
  nurse was put on the shift; a nurse put back on their own shift (leave cancelled, callout
  logged by mistake) keeps the mark the row had.
- **The read-time Cost test counts agency from today's staff list** (superseded by
  the two-card design, 1.23.0: the Cost verdict is now stored at generation).
  `sameAsBalanced` for a Cost card counts agency pairs by today's employment type. A nurse changed
  to or from agency after the schedule was generated can turn the card from offered
  to not offered, or back. Generating again re-checks it.
- **Integration tests fake Date, SQLite does not.** Integration tests fake Date (sample-harness sets 2026-11-16T12:00Z), but SQLite's datetime('now') uses the real clock, so any test that depends on a row's age (stuck jobs, timestamps) can pass or fail by the calendar. Set ages explicitly in the test, or order the steps so age does not matter.

## Variant cards: limits to know (2026-11-23)

- **The weekend spread and the "Weekend fairness" bar can disagree.** The card's
  "Weekend shifts per regular staff member" covers regular staff (full-time,
  part-time, float; `isRegularStaff`) who are not weekend-exempt, counting weekend
  shifts in this schedule's snapshot only. The fairness score (the "Weekend
  fairness" bar since 1.22.0) is each nurse's weekend share of her own shifts, and
  also counts the shifts a nurse holds in other units' schedules. A variant can
  look the same on the spread and different on the percentage (or the other way
  round) for those reasons; it is not a bug. Since 1.23.0 the bar is not on the
  cards (the score is still stored and the generator still uses it).
- **Float shifts are shown only when the stored variant records them.** A snapshot
  row stores `isFloat` only from the version that records it; before that the
  float count is null and the card leaves it out. Never turn a missing value into
  "0 float shifts".
- **"As generated" is partly today's records.** The overtime count is the flag
  stored with the variant. The agency count and weekend-exempt status come from
  today's staff records, and dollars are at today's rates, so a nurse whose
  employment type or exemption changed since generation counts by her record now.
  Shifts that no longer exist (the schedule was regenerated) are left out, and a
  hand change since generation is not in the counts (the active card's "schedule
  now costs" line is the only "now" figure).
- **Why the scores stopped leading.** The Cost score divides overtime and agency by
  four times every assignment, so on a six-week Med-Surg schedule (378
  assignments) one overtime shift moves it about 0.07 of a point and one agency
  shift about 0.26: a variant with 6 fewer overtime shifts showed the same
  percentage. Do not move the counts back under the scores.

## Variant policies: limits to know (2026-11-30)

- **An existing database needs `npm run db:push` before the two new scenario
  columns exist.** `scenario.offered` and `scenario.not_offered_reason` (1.22.0)
  reach a database through `drizzle-kit push` only: production runs it at
  container start and the test harness runs it on its template, but a local
  `cah-scheduler.db` made before 1.22.0 has neither column, and the Schedule
  Variants page fails on a missing column until you run `npm run db:push`.
- **Do not generate a migration file for these columns.** `db:push` is the only
  way; a generated file re-creates tables that exist (see Build / deploy).
- **The spread rule must not be applied to the charge place.**
  `spreadExtraShifts` is called by `narrowForPlace` only. Applied in
  `narrowForCharge`, at any position, it lost one filled place and one charge
  shift on the fair-hours short-roster gate (`fair-hours.test.ts`: 313 of 314
  places, 49 of 50 charge places).
- **Relief must not run alone after levelling.** A relief move's taker can be a
  per-diem nurse, a nurse of another unit or one past her period target, so a
  relief pass after levelling can reopen the gaps levelling closed. The last step
  is `levelAndRelieve` (level, relieve, and again while relief moves anything);
  do not replace it with one levelling pass and one relief pass.
- **Dollars rank a choice only when every candidate has a rate.** `dollarRatesFor`
  is the one place that decides it; a choice with an unrated candidate uses the
  `balanced` cost order. Do not rank an unknown rate as the dearest: that let Cost keep a
  $1,020 agency shift over a staff nurse with no overtime and no rate on file.
- **Stored scores and verdicts keep the rules they were stored under.** Since
  1.23.0 a schedule whose options were generated earlier (a row named Balanced,
  or no stored fairness figures) shows no cards, only a notice to generate
  again (`isLegacySchedule`); nothing re-judges old rows. Its assignments are
  untouched.
- **The coverage sentence and its matcher live together.** `coverageSentence`
  and the pattern `variantDescription` strips (`variants.ts`) must change
  together; the round-trip test in `scenarios/variants.test.ts` fails when a
  form is written that the matcher does not accept. "Full coverage achieved."
  means role places, charge nurses and ICU/ER supervisors are all complete
  (since the 1.22.0 review fixes; rows stored before then counted role places
  only).
- **A date's weekday and its display must not depend on the time zone.**
  `new Date("2027-01-02")` is UTC midnight; `getDay()`, `getDate()` or
  `toLocaleDateString` read it locally, which west of UTC (every Texas server
  and browser) is the evening before: Saturday reads as Friday 1 January. Since
  1.22.0 every weekday read of a stored date goes through `src/lib/date/week.ts`
  (`utcDayOfWeek`, `weekdayName`, `isWeekend`, `getWeekStart`, `getWeekendId`,
  `addDays`) and every display of a date-only string through
  `src/lib/date/display.ts` (`formatDateOnly`, `formatDateAs`). The rule for new
  code: a `YYYY-MM-DD` string is never read or shown through `new Date(str)`
  with local getters; use the helpers, or `parseISO(str)` with date-fns (it
  reads a date-only string as LOCAL midnight, so `parseISO(str).getDay()` and
  `format(parseISO(str), ...)` are right), or `new Date(str + "T00:00:00")`
  with local getters. A date-only walk that stores strings back must be all UTC
  or all local: the Excel import tested a local weekday and stored a UTC date,
  so an evening import in Texas stored every per-diem day one day late.
  `texas-time.test.ts` runs the pure readers under `America/Chicago`; new
  weekday code should add a case there. Left on purpose (correct as written, or
  not a date-only reading): `datesForWeekdays` and `toIsoDate`
  (`prn-availability.ts`) work on the calendar pickers' own local `Date`
  objects and write them back in local time; the Holidays page and the two
  schedule export sheets build `new Date(str + "T00:00:00")` (local midnight)
  and read it locally; `calcDays` in the Leave page and the schedule-length
  line in `analytics/route.ts` subtract two UTC parses (an exact number of
  days); timestamps with a time (`createdAt`, `submittedAt`) are real instants;
  `src/db/seed-core.ts` (development seed). Still local and known: day counts
  made from two local midnights with `Math.ceil` (`lib/leave/approve-leave.ts`,
  `dashboard/route.ts`) are an hour off across a
  clock change; `greedy.ts` builds its look-ahead cutoff with a local
  `setDate` on a UTC date (off by a day across a clock change; generator, not
  touched in this fix); the Audit Trail's from/to filter compares dates with
  UTC-and-zoneless timestamps, and its CSV file name uses the UTC day; the
  Excel import's `formatDate` parses a non-ISO text date locally and prints it
  in UTC (right west of UTC, a day early east of it).
- **The weekend flags and the generator's weekend scoring differ for per-diem
  and agency nurses (2026-12-06).** Weekend Shifts Required, Consecutive
  Weekends and Holiday Fairness are about regular staff only (full-time,
  part-time, float: `isRegularStaff`), and Holiday Fairness also needs an
  assignment in the schedule checked and averages over regular staff. The
  generator's own `softPenalty` (`scoring.ts`) still applies its weekend terms
  to per-diem and agency nurses, so it may avoid a weekend for a per-diem nurse
  that no flag would have shown, or the reverse. Do not "align" them by editing
  the scoring: it changes which schedules are generated. Measure first (the
  weekend spread and the preference counts on the stress harness) and decide
  with the founder.
- **A nurse's own days-in-a-row limit has two readers that differ on purpose.**
  `passesHardRules` treats it as absolute everywhere except repair's last
  resort (`tryPastOwnLimit`, option `personalConsecutiveGivesWay`), and the
  Assign dialog (`getRejectionReasons`) always shows "would exceed N consecutive
  days". Callout and open-shift coverage (`place-check.ts`) uses the hospital's
  limit: her own lower one does not block there. The checker
  never treats it as a compliance issue: `max-consecutive` reads the
  hospital's limit only, and `preference-match` flags her own. Do not pass
  the option from any other generator caller (a sweep or local search that used it
  would spend the exception on ordinary places), and do not make
  `max-consecutive` read the personal limit (the generator's own last resort
  would then block publishing).
- **The generator's own ceilings are not the Rules page's.** `passesHardRules`
  hard-codes 10 hours' rest, 60 hours in 7 days and 5 days in a row, while the
  checker reads each rule's stored parameters. Only repair's last resort reads
  the stored days-in-a-row limit (`context.hospitalMaxConsecutiveDays`). A
  hospital that lowers a limit on the Rules page gets schedules generated to
  the old number and flagged by the checker. Also: if Staff Preference Match is
  switched off, a run past a nurse's own limit made by the last resort is not
  flagged anywhere.
- **"Weekend fairness" is evenness among regular staff, not how many weekends
  they work.** The score is the spread of each regular nurse's weekend share;
  per-diem and agency nurses are not in it. A Cost schedule that gives per-diem
  weekend shifts to regular staff can therefore read "weekend fairness 85%
  instead of 82%" while regular staff work more weekend shifts (measured
  2026-12-06 on a short-staffed Med-Surg roster: 171 instead of 154). Do not
  read the percentage as "better for staff" without the count. Since 1.23.0 the
  cards show counts instead and the picks do not use the percentage; the
  generator still does.
- **The baseline build's free exchanges live in the generation job, not in
  `generateSchedule`.** `takeFreeFairnessExchanges` runs in `runGenerationJob`
  only, on the baseline build only; `scripts/verify-scores.ts`,
  `scripts/variant-sanity-probe.ts` and any test that calls
  `generateSchedule(BALANCED)` directly see the BALANCED profile's schedule
  without them, and the other four builds of a job never take them (see Two
  cards below). Its gate reads paid hours through `laborCost` (on-call is not paid;
  hours in other units count toward 40): do not replace it with a sum of
  `durationHours` or with `getWeeklyHours`, both of which let a costlier
  schedule through (found in review).

## Two cards: limits to know (2026-12-12)

- **The fairness order lives in `compareFairness` only; do not compare figures
  anywhere else.** `pickFairest`, `pickCheapest`, `decidingStep` and the gate
  tests all go through it (`scenarios/fairness-order.ts`, which walks
  `FAIRNESS_STEPS`). A second comparison (in a route, the page or a test helper)
  would drift from it, and the guarantee that an offered Cost Optimized is
  never fairer than Fairness Optimized would hold in one place and not the
  other.
- **The card's figures are the stored ones; `variantFacts` recomputes and can
  differ after a roster edit.** `scenario.fairness_figures` holds the
  figures as measured when the picks were made; the cards, "Less fair
  because" and the deciding step read them. `variantFacts` counts from the
  snapshot with today's staff records (agency, float, the fewest weekend
  shifts), so after a change to a nurse's employment type, preferences or
  weekend exemption the two can disagree. The weekend line caps the fewest at
  the stored most. Do not "fix" a card by recomputing its figures on read: it
  could then show Cost as fairer than the choice that was made.
- **Only the baseline build takes the weekend exchanges that cost nothing.**
  `takeFreeFairnessExchanges` runs on the baseline build only. When Fairness
  Optimized is another build (the Fairness own run or a Cost build: 48 of 60
  schedules in the stress measurement of 2026-12-12), exchanges of a
  weekend shift and a weekday shift of the same length that cost nothing and
  even out weekends may remain in it. Deliberately not changed (the builds were out of scope;
  `docs/DECISIONS.md`, 2026-12-12). Running it on every build changes which
  build wins: re-measure on the stress harness first. (Since 1.24.0 every
  build does end with `breakWeekendRuns`, which takes exchanges of this kind
  for runs over the maximum only.)
- **An existing database needs `npm run db:push` for `scenario.fairness_figures`
  (1.23.0).** Without the column the Schedule Variants page and generation fail
  on a missing column.
- **The builds must never read this schedule's own stored rows (2026-12-13).**
  The old draft (its assignments, its two option rows and its holiday-ledger
  rows) now stays in place until the new one is written in one transaction
  after the picks, so a build step that read any of them would see the
  previous run and change the result. Today none does (`buildSchedulerContext`
  leaves them out of what it hands the builds, `loadOutsideAssignments` skips
  this schedule, the weekend history ends before the period). A new reader in a build must filter out this schedule.
- **A bound that lives only in a test is not a guarantee (1.25.1).** "Cost
  never cuts a nurse below contract" and "the options never change staffing
  levels" were held by `two-cards-bounds.test.ts` on six sample schedules and
  by nothing at run time; the stress harness found offered Cost cards that
  broke both (stress S1 s2: two nurses 144 → 132 h; B3: Cost with 4 places
  short and 4 shifts without a charge nurse against Fairness's 1 and 0). A
  founder decision that defines what may be offered belongs in the pick
  (`costRefusal` in `pickCheapest`, `scenarios/variants.ts`), with the test
  asserting the runtime function, not a second copy of the rule. The pool's
  old rule (`coversAsWellAs` against the baseline) never implied "Cost covers
  as well as Fairness", nor "Fairness covers as well as any build"; since the
  ruling of 2026-12-13 the pool is the builds with the fewest coverage gaps in
  total (`coverageGaps`), and the baseline is no longer always in it: code that
  reads `candidates.baseline` as a pool member must check `inPool`.
- **A charge-capable nurse on a shift is not the same as a charge nurse
  (1.25.1).** The checker and `countCoverFlags` count only an assignment
  flagged `isChargeNurse`. Repair's Release (`tryRelease`) and Direct place
  people with `isChargeNurse` false, and the charge step looked only at people
  not on the shift, so a Level 4 charge-qualified RN moved onto a charge shift
  to fill an RN place worked it unflagged and the shift was reported without a
  charge nurse (B3: 3 and 4 such shifts on the ICU; a non-written cost build
  dropped out of the pool for it). Every build now ends with
  `ensureChargeFlags` (`scheduler/charge-flag.ts`); any new step that adds or
  moves people after it must end with it too, and counts for cards and audit
  text must be read after it. A side effect: the written draft carries the flag
  on more assignments, and a swap moves the flag with the assignment, so a
  swap that hands a flagged shift to a nurse who cannot be charge is refused
  by the swap check (the holiday-ledger test's fixture now picks
  charge-qualified nurses for that reason).

## Weekend limit on an agency hand-back: limits to know (2026-12-13)

- **Any new step that hands an agency shift to staff must call
  `handBackBreaksWeekendLimit` (1.23.1).** On the fairness builds a weekend
  shift stays with agency when a regular staff nurse would work more weekends
  in a row than the unit's `maxConsecutiveWeekends` (`weekend-limit.ts`). The
  two steps that do it today call it: the agency search of `relieveOvertime`
  (for Y and for Z of a two-step move, Y not when she trades one day of that
  weekend for the other; the overtime search and `relievableOvertime` pass no
  refusing test) and `replaceAgencyShifts` (not when the booking is overtime
  for the agency nurse). A new step that skips it gives one nurse every
  weekend again: on the stressed 12-week roster that was 20 of 24 weekend
  days.
- **Inside a loop that hands shifts over, judge overtime by hours, not by the
  `isOvertime` flag (1.23.1).** `replaceAgencyShifts` does not refresh the
  flags between hand-overs, so a flag read there can be stale; it reads the
  agency nurse's week from the state instead. `relieveOvertime` recomputes the
  flags at the start of every round, so its flags are current.
- **The weekend limit only refuses a hand-back; since 1.24.0 a last step
  breaks runs.** The limit does not shorten runs made earlier in the build
  and leaves the plain and cost builds alone. `breakWeekendRuns`
  (`weekend-runs.ts`), the last step of every build, now breaks runs over the
  maximum on all five builds by exchanges of equal-length shifts. Runs that
  no move of the kinds the step tries (two-nurse exchanges, three-nurse
  rotations, both-day exchanges) can break within its guards still remain
  (re-measured 2026-12-13 after the 1.24.0 fix wave: on the stressed 12-week
  Med-Surg roster, seed 1, the picked build went from 9 nurses over with a
  run of 6 to 1 over with a run of 3) and show as fairness flags and on the
  card's "Weekends in a row" line.

## The closing phase: limits to know (2026-12-13; was "Breaking runs of weekends", 1.24.0)

Since 1.25.0 the run step is goal 2 of the closing phase (`closingPhase`,
`closing-phase.ts`); `breakWeekendRuns` is that phase with the run goal alone
and is no longer called by the pipeline. What is said below of "the step" holds
for the closing phase.

- **Any step placed after the closing phase that moves shifts undoes it.** It
  must stay the last step that moves shifts in `generateSchedule`, on the
  baseline (after the free exchanges) and on both derived builds. A step after
  it brings back missed preferences, runs and quick turnarounds that it
  removed, and nothing would catch them. A new late step goes before it; if it
  cannot, call `closingPhase` again after it. The one exception (1.27.0) is
  `handOffExtraWeekends` on the Fairness builds: it only takes whole weekends
  off nurses over the limit and its takers gain no unmet preference, quick
  turnaround, overtime, run or weekend over the limit (its guards); a test
  that switches the closing phase off still gets the hand-off, because it
  is not part of `closingPhase`. Levelling moves weekend shifts without looking at runs (re-measured
  2026-12-13 on the founder's Med-Surg schedule at its logged seed: on the
  baseline, levelling and relief take the nurses over from 4 to 7, with a run
  of 4).
- **A guard inside a move does not protect the finished build (1.33.0).** The
  weekend trade keeps every measure move by move, yet the hand-off after it
  makes other moves on the traded schedule and ended with 23 unmet preferences
  instead of 19 (stress B and H, seed 2, Med-Surg). A late step that changes
  which moves the next one finds must be judged on finished builds, as
  `finishWithWeekendTrade` does (`weekend-share-step.ts`).
- **A trade that keeps everybody's total hours can still cut a week (1.37.5).** The trade of
  1.33.0 took 36 hours to 24 in one week and gave them back in another; no figure of the card
  shows it. Ask `cutsBelowContract` (a move) or `cutsAContractWeek` (two finished lists). A
  test fixture for another guard must keep the trade inside one week, or this guard stops it first.
- **Weekend counts must come from `weekend-fair-number.ts` (1.33.2).** The card once
  filtered nurses before the sums and the trade did not, so one nurse had two fair
  numbers. Use `weekendShares` and `weekendsWorkedByStaff`; never sum weekends yourself.
- **The weekend-days-off goal may add a night before leave (1.33.0).** It ranks
  before that goal, which cannot always take the night away again. When the
  goals ran again after a trade this added one night on stress S1-12w, seed 1,
  and cost all of its trades; `attemptOf` refuses such a move while trading.
- **On the baseline it runs after the free exchanges, not before (1.24.0).**
  Run before them it changed which exchanges were found: on the default
  sample (Med-Surg, seed 1) one nurse went from 1 unmet preference to 3.
  `generateSchedule(..., { callerRunsClosingPhase: true })` (was
  `callerBreaksWeekendRuns` in 1.24.0) leaves it to the
  runner. Any other caller that runs a step after `generateSchedule` should do
  the same. Because the step moves weekend shifts, the free sweep can find
  new exchanges after it (measured: on 14 of 26 builds of the default sample
  and the vacancy roster): the runner runs the two in rounds, another round
  while the step moved something, at most 5. On the default sample the
  rounds end with nothing free left (fair-hours bound 9, "nothing_found");
  on the vacancy roster the last round can end on "not_kinder".
- **A free exchange is refused if it makes runs worse (1.24.0 fix wave; was
  not so before).** `takeFreeFairnessExchanges` judges a batch by weekend
  share (`isKinder`), which a batch can improve while giving a nurse a longer
  run; the 2026-12-13 review found it raising the nurses over the maximum on
  the ICU at seeds 3 and 8 (2 to 3, 3 to 4) before the run step repaired it. It now refuses a batch whose run
  objective (longest over, staff over, weekends over) is worse, with
  `weekend_runs`. A new step that exchanges weekend shifts needs the same
  test.
- **The step also trades a weekend shift for a weekend shift (1.24.0 fix
  wave).** The partner's shift the nurse takes may be on a weekend she
  already works (another nurse's Sunday of her Saturday). Offering weekday
  shifts only missed a legal move on the founder's Med-Surg schedule.
- **What blocks a run: count moves, not refusals.** `onRefused` reports
  each refusal with a key for the move and whether the move would have
  helped. The same move is refused many times over passes and rounds, and
  partners are refused before any move is formed, so a summary by raw
  refusal counts named the most frequent guard (overtime) where the move
  that would have fixed Raymond Patterson was refused by the weekend-shift
  ceiling on his partner. Count each helpful move once, by its guard.
- **Tie-breaks follow the roster's order, never staff ids.** Ids are made at
  import, so an order by id made the step's result (and the integration pins)
  change from one import of the same workbook to the next.
- **The guards are shared: change them in one place (1.25.0).** The three
  goals use one set of moves and one set of guards (`nurseKeeps`,
  `quickKeepsOf`, `hoursRefusal`, `attemptOf` in `closing-phase.ts`). A guard
  added for one goal only lets another goal's move undo it; a guard loosened
  for one goal loosens it for all. The coherence (no nurse ends worse on any
  of the three measures) is what makes the phase end: a move that may make
  one measure worse breaks the termination argument in the file's header.
- **Pursuit order matters; the comparison order does not change (1.25.0).**
  Preferences pursued first can use up the shift a run needed (founder's
  Med-Surg, fairness own run: two nurses over instead of one). The phase runs
  a second pursuit, runs first, when the first leaves a nurse over, and keeps
  the fairer result by the fairness order (`compareClosingResults`:
  `compareFairness` first, the phase's own objectives only on a tie). Judged
  on the phase's objectives alone (as first committed) the choice ignored
  overtime and weekend shifts. Removing the second pursuit makes the
  founder's Med-Surg pick worse on runs than 1.24.0.
- **Time: the rotation search is pruned, and the pruning must stay sound.**
  A rotation is formed only when partner 1 and partner 2 keep their week
  hours (read once per pair, `hoursRefusal`), and, when partner 1 cannot take
  the shift as she stands, only from her shifts within 7 days of it (the hard
  rules that read other shifts — rest, overlap, 5 days in a row, 60 hours in 7
  days — look no further). Every move is still checked with all legs applied
  in `attemptOf`, so a wrong pruning loses moves, never safety. A new hard rule
  that reads further than 7 days needs the window widened. Without the pruning
  the 12-week vacancy job took 45 seconds.
- **Time: the phase spends its time on date arithmetic; keep it remembered.**
  A 12-week Med-Surg job tries hundreds of thousands of moves, and each guard
  reads weeks and weekends of every row it touches. `getWeekStart`,
  `isWeekend` and `getWeekendId` build a `Date` per call; the phase uses
  remembered copies (`memo` in `closing-phase.ts`), remembers misses per
  preferences object, date and shift type, reads week hours from the nurse's
  rows, and `quick-turnarounds.ts` remembers a date's midnight. All are pure,
  so the output is the same byte for byte (checked on eight written drafts,
  1.25.0 follow-up); the 12-week control job went from about 104 to about 60
  seconds. A new guard that calls the raw date helpers in the inner loop
  brings the cost back. Timing in a test is inflated further: the
  integration harness fakes `Date` (`vi.useFakeTimers`), and every `new
Date` then goes through the fake clock (half of a profiled job's time).
- **Leave blocks by the date a shift starts, so a night can end inside leave
  (1.32.0).** A 19:00 night the evening before leave passes the leave rule and
  ends at 07:00 on the first leave day. That is on purpose (founder: avoid it,
  do not forbid it). Ask `endsOnLeave` (`night-before-leave.ts`), never a
  second comparison of dates (a test reads the source for one). Three things to
  know: (a) `buildContext` loads leave up to one day past the schedule's end,
  only so that the last night is recognised; a filter put back to the
  schedule's own dates loses it silently. (b) Only the closing phase's last
  goal removes such a night. The steps after it (the weekend hand-off, the final
  fill) can still make one, the fill only when no equal nurse is free; neither
  is a fault, the manager sees the flag. (c) The flag is a Staff Preference
  Match flag but not an unmet preference: the figures count preferences in
  `preference-misses.ts`. Counting it there would change which option is
  picked.
- **The last goal holds each nurse, not only the totals (1.32.0).** The guard on
  earlier goals compares the most on one nurse and the total, so a move that
  takes a missed Saturday off from one nurse and gives it to another passes it.
  Goals 4 and 5 therefore also hold every nurse to her own weekend days off and
  single-day weekends (`holdsWeekendWishes`). A goal added after them needs the
  same. Goal 5 alone also refuses any gained weekend, public-holiday shift and
  night before leave (`leaveGoalRefusal`): the ceiling lets a nurse below the most in her role
  gain a weekend, and agency and per-diem nurses have no single-day guard. No
  other goal looks at holidays; before its guard, a move for leave on the
  founder's Med-Surg roster (seed 1) gave the nurse a holiday shift and a
  Holiday Fairness flag. The guards hold for this goal's own moves only: after
  one, another round of the earlier goals can take a different move, and that
  one may give a nurse a holiday shift (4 nurses in 102 stress schedules had one
  more than before 1.32.0, none from a move of this goal).
- **A Staff Preference Match flag is not always an unmet preference (1.32.0).**
  Code that counts preference mismatches from flags uses `countPreferenceFlags`
  (`schedules/preference-flags.ts`), which reads the flag's `kind`; matching on
  the rule's name or the text counts a night before leave as one.
- **The step runs on every build, so it can change which build wins.** It
  lowers runs in each build by different amounts; the fairness order now
  compares runs before weekend shifts. The 1.24.0 pins of the builds moved
  for this reason (CHANGELOG).

## Paired weekends and the weekend limit: limits to know (2026-12-19, 1.26.0)

- **The context's `unitConfig.weekendShiftsRequired` is already scaled.**
  `buildSchedulerContext` stores `scaledWeekendLimit(...)` there (3 per 6
  weeks becomes 2 for a 4-week schedule). Scheduler code reads it as is;
  scaling it again, or reading the unit row's number in the scheduler, gives a
  limit the flag does not use. The rule engine reads the unit row and scales
  it itself with the same function. One formula, `weekends-worked.ts`.
- **A weekend is counted, not its shifts.** Saturday + Sunday are one weekend
  everywhere (flag, builder, closing-phase ceiling, fairness steps 7 to 9).
  Code that counts weekend SHIFTS against the limit refuses the second day of
  a weekend a nurse already works, the very move that makes a pair (the
  closing phase's ceiling did this until 1.26.0).
- **Over the limit counts only this schedule's weekends** (`overLimit`). A
  weekend over that she works only in another unit is that unit's to flag and
  to fix; counting it here would make the flag and the builder disagree.
- **`unmetPreferences` in the figures is ordinary misses only.** A regular,
  non-exempt nurse's Saturday/Sunday day off not met is step 11
  (`weekendLimit.weekendDaysOff.misses`); `variantFacts.preferencesNotMet`
  and `preferenceMisses` still count all misses, so the card total is step 4
  plus step 11. A comparison of `unmetPreferences` before and after 1.26.0 is
  not like for like: split both the same way (`splitMisses`).
- **Pairing never adds overtime; filling a gap can.** On the short roster of
  `fair-hours.test.ts` overtime rose 18 to 20 at two weeks with paired
  weekends, but every added overtime shift fills an RN place that was open
  before (every RN was already at three shifts a week). The bound allows one
  overtime per gap filled over the baseline (the coordinator's ruling 1,
  2026-12-19), not overtime for its own sake.
- **Options stored before 1.26.0 have no `weekendLimit` figures.** When
  either option compared lacks them, `compareFairness` compares both on the
  old eight steps (`LEGACY_FAIRNESS_STEPS`, picked by `stepsFor`), never on
  steps 7 to 10, where an old option would read as nobody over. Their card
  shows the older "Weekend shifts" line.
- **The weekend goal's parts have different guards.** `limitFree(goal,
weekendPart)`: the preferences goal and the run part of the weekend goal
  may put a partner over the weekend limit (they rank before it); the limit
  and single-day parts may not, so a nurse within her limit is never pushed
  over it to take a weekend off a nurse further over. Set `weekendPart`
  around each pursuit, and back to "runs" after, or the next round's guards
  read the wrong part.
- **A stress or measuring run reads `src` as it runs.** Each case imports the
  scheduler afresh (`vi.resetModules()`), so editing `src` during a run mixes
  two versions in one report. Try a change on a copy of the tree
  (`.superpowers/scratch/<name>` with `src` copied and `node_modules`
  linked) and keep the worktree's `src` still until the run ends; several
  runs at once also slow each other, so time only a run that is alone.
- **A module-swap bisect with `vi.mock` only swaps alias imports.** The
  scheduler imports its own modules by relative path (`./choice`), which
  `vi.mock("@/lib/engine/scheduler/choice")` does not intercept, so swapping
  one module for its old copy measures nothing unless every importer is
  swapped too. Bisect on whole trees (a worktree or an extracted copy).
- **A tier that waves through everyone it does not hold can promote a
  preference miss (1.27.0).** `hasWeekendRoom` returns true for every nurse
  not held to the weekend limit (per-diem, agency), so as a tier it kept a
  per-diem nurse who avoids weekends over a regular nurse at her limit, and
  the scoring that would have weighed the miss never saw the regular nurse.
  A tier must carry the conditions it ranks below (here: no ordinary miss)
  or it overrides them. `scheduler/weekend-room-tier.test.ts` pins it.
- **Every limit needs its contract exception in every place it refuses.**
  The hand-back limit refused a nurse below her contract while the hand-off
  guarded contract hours: one guard, two places, one forgot it.
  `belowContractOn` (`weekend-limit.ts`) is the shared test.
- **A step that moves shifts after repair can reopen a fillable gap
  (1.27.0).** Repair runs once, right after construction. Every later step
  moves shifts, and a move can free the one person who could take a place
  repair left open (K seed 2, ICU night of 2027-01-21: the baseline's
  closing phase gave the day's charge to another nurse; Megan Foley was then
  free and legal for the open night, and the night stayed without a charge
  nurse; B3 seed 1 earlier). Every build ends with the final fill
  (`fillOpenGaps`, `repair.ts`) after its last step that moves shifts and
  before `ensureChargeFlags`; a new step that moves shifts goes before it,
  never after. `integration/fillable-gaps-bound.test.ts` checks it with an
  oracle that is not the fill (`fillable-oracle.ts`: the hard-rule gate,
  coverage, charge and supervision read directly), on stress roster K
  itself. Test stubs that make every build return fixed drafts must stub
  `fillOpenGaps` too, or it fills their open places (holiday-ledger,
  regeneration-write).
- **A step after levelling that takes a nurse off a shift is never checked
  again (1.27.1).** The final fill reuses repair's last resort, which takes
  one nurse off a full shift so a charge nurse or supervisor can join. In
  repair that is fine (levelling and the closing phase run after it); in
  the final fill nothing does, and on 1.27.0 a regular nurse could lose a
  12-hour shift below her contract (1.27.0's text said wrongly that the
  fill moved nobody). Only agency, per-diem, a nurse on overtime that week
  or a nurse still at her target may leave there (`mayGiveUpPlace`);
  otherwise the shift keeps one extra nurse. Any new step placed after
  levelling that removes someone needs the same check.
  `integration/final-fill-leavers.test.ts` records every final fill of
  every build and checks each nurse taken off with its own arithmetic; the
  rosters of the fillable-gap bound never reach the path, so it also runs
  an ICU whose charge nurses keep to three days in a row
  (`generateOwnLimitIcu`), where it does.

## Nurse portal: two layers decide access (2026-12-13)

- **Two layers decide what a nurse can do. A handler's own guard is not
  reachable unless `roles.ts` lets the route and method through (Withdraw was
  blocked for this reason), and a route being reachable is not a permission:
  every nurse-reachable handler must scope by `x-staff-id` (availability and
  swap requests did not).** Fixed in 1.23.2; `my/notifications` and
  `my/swap-options` were missed then and fixed in 1.32.1. A guard written as
  `role === "nurse" && staffId && …` is the pattern to look for: it skips the
  check for exactly the sign-in that must be refused. When you add a nurse route, add
  the `roles.ts` rule, the handler's own-row check and a test for both. A nurse
  session with no staff id (a sign-in not linked to a staff record) must be
  refused (`nurseWithoutStaff`, `src/lib/auth/nurse-scope.ts`), never fall back
  to the id in the body or query.
- **With `AUTH_SCOPE=nurse_only`, the Referer decides whose data a shared API
  returns (2026-12-22, 1.29.0).** The nurse pages call APIs outside `/api/my`
  (`/api/staff-leave`, `/api/swap-requests`, `/api/prn-availability`,
  `/api/staff/[id]/schedule`), which the manager pages use too. The middleware
  forwards the nurse's identity only when the Referer is a page under `/my` on
  the same host. A nurse-page fetch sent with no referrer (for example
  `referrerPolicy: "no-referrer"`, or a site-wide `Referrer-Policy` that drops
  the path) is answered as an anonymous visitor: everyone's data, not hers.
  Compare the Referer with the forwarded host, never `nextUrl.host`: behind
  Railway that is the container's own address (`browserHost`,
  `src/middleware.ts`). Do not compare http or https either: a proxy that sends
  no `x-forwarded-proto` would make every nurse page anonymous.

## Shift swaps: a request remembers old facts (2026-12-23, 1.32.1)

- **An approval must ask who holds each shift now, inside its own transaction.** A
  swap request stores the two holders at the time it was made, and approval wrote
  those names back. Checking only that the assignment was still `assigned` let a
  second request for the same shift take it from the nurse who had just received
  it. `swapRequestProblem` (`src/lib/swap/swap-request-state.ts`) is the one
  check; the open-swap path awaits a candidate search first, so a check made only
  before that search is not enough. A new route that changes the holder of an
  assignment should also call `voidPendingSwaps`.
- **The overtime mark is recomputed after the assignments move, never worked out
  before.** Approval added the new shift to a week that still held the old one, so
  two nurses at 36 hours who traded equal shifts were both marked. Use
  `reflagOvertimeForWeeks` (each nurse and week, in every schedule she has that
  week), after the write.
- **A row that is no longer worked can hold an old mark.** Re-flagging used to
  skip `swapped` and `called_out` rows, so the shift a nurse gave up stayed marked
  and the Excel export printed it. A reader of assignments must filter with
  `isWorkingStatus`, not with its own list of statuses.
- **`validation_notes` holds who agreed to a swap (1.32.11).** Never write it as free text or
  test it with your own `startsWith`: use `swap-agreement.ts`. A pending request with no notes
  means that the nurse who asked has agreed and her colleague has not. Code that inserts a
  request on somebody's behalf must say who agreed, or it cannot be approved.
- **A nurse withdraws her own swap request with PUT `{action: "withdraw"}` (1.33.1),** not
  DELETE (`roles.ts` gives her none, and the record must stay). The row is "cancelled" and
  its reason is in `denial_reason`.
- **`open_shift.recommendations` and `reason_detail` are from the moment the request was made
  (1.33.1).** Never show them as advice: use `coverageAnswer` and `coverageReason`
  (`src/lib/coverage/request-view.ts`) on what GET `/api/open-shifts` returns.

- **An assignment that something names cannot be deleted (1.32.6).** Swap requests,
  callouts and `open_shift.filled_by_assignment_id` point to it with a foreign key, so
  a delete throws. Remove answered 500 without a message for any shift that had ever
  been in a swap request. Take a nurse off with `takeOffShift`
  (`src/lib/schedules/hand-change.ts`): it voids waiting swaps and keeps a named row as
  `cancelled`. There is one row per nurse and shift, so adding her back reuses that row
  (`heldRecord`, 1.32.8). **"cancelled" does not say who cancelled it:** an approved leave
  writes the same status. `cancelCauses` (1.32.9) answers it from the audit log (the last
  entry about the row is "deleted" only after Remove) and the approved leaves; a page that
  shows a cancelled shift must ask it, or it tells a nurse her manager removed that she is
  on leave. A new path that cancels or restores a row must
  write its own audit entry for that row.
- **Never delete and rewrite a schedule's assignments directly (1.32.10).** Applying an
  option failed on the foreign key; the generator had foreign keys turned OFF for its
  write, so callouts, open shifts and swaps were left naming rows that were gone (even
  `set null` does not fire then). Both call `replaceAssignments`
  (`src/lib/schedules/replace-assignments.ts`): it closes what is waiting and keeps the
  named rows as `cancelled` with `REPLACED_NOTE`. Such a row is history only. Three
  consequences: whatever puts a nurse on a shift goes through `putOnShift` or `handOver`
  (`replaced-record.ts`), or the unique index on nurse and shift refuses her; a page that
  lists cancelled rows must drop those with `isReplacedRecord`; a new table that names an
  assignment must be added to `namedAssignmentIds`. Do not turn `foreign_keys` off for a
  write: use `PRAGMA defer_foreign_keys = ON` inside the transaction. Databases from
  before 1.32.10 can still hold dangling references (`PRAGMA foreign_key_check`); the
  swap pages then say "Shift no longer in the schedule".
- **The overtime mark of a new shift does not say whether the shift causes overtime**
  (1.32.10). The mark is on the last shifts of the week. Compare `overtimeHoursInWeek`
  before and after.
- **A preview with its own rules will disagree with the action.** The approval window
  had a shorter list than the approval. Both call one function; do not add a check to
  only one of the two routes.

## Coverage after posting: one check, asked at every save (2026-12-23, 1.32.2)

- **Three copies of the same rules drift apart.** The open-shift list, the Callouts
  list and the generator each had their own rest, hours and competency code. The
  60-hour limit was counted on the calendar week in two of them, days in a row and
  ICU competency were missing, and the saves checked less than the lists. There is
  one answer now: `place-check.ts`, which asks `hardRuleBlocks`. The callout fill,
  the open-shift approve (a recommended nurse or a raised hand) and the direct
  open-shift fill call `decidePlace` inside their transaction; a new way to fill a
  vacancy must too. Swaps ask it as well (`swap-check.ts`, 1.32.6), for the approval
  window and the approval. The manual add (`/api/schedules/[id]/assignments`) asks the
  same check as the window it is made from (`add-window.ts`, 1.34.2); until then a window
  left open, or a request made by hand, could save an overlap.
  A new hard rule goes into `hardRuleBlocks`; give it its two wordings in
  `place-check.ts` and its rule id in `swap-check.ts` (the compiler asks for them).
- **A check before the transaction is not a check.** Anything awaited between
  reading a status and writing lets a second manager in. Read the status, check and
  write in one synchronous `db.transaction`.
- **Never swallow an insert error in a fill.** A `catch {}` around the replacement's
  row marked callouts filled with nobody added.
- **A candidate's `source` is where she was found, not a fact about her hours.**
  "overtime" is the group "regular staff taking an extra shift". Say overtime only
  from the stored mark, after the re-mark (`fill-text.ts`).
- **A nurse with a cancelled or called-out row on a shift cannot be put back on it by
  a fill.** There is one row per nurse and shift, and her old row may still have its
  own open vacancy. The manual "add" refuses it too (409 since 1.32.6, 500 before).

- **"Nobody can" is true only on the day it was asked.** A status worked out from
  other nurses' weeks (`no_candidates`) goes stale when those weeks change. It is
  asked again on read (`reopenIfCoverable`, 1.32.4), by the manager's list and the
  nurses' board; both can write, so the change is made only while the row still has
  the old status.

## Leave approval: the status and what follows from it (2026-12-23, 1.32.3)

- **A status saved before its side effects can be true while they are not.** The
  leave was marked approved, then each shift was handled in its own transaction with
  an awaited search between them. An error half way left an approved leave with the
  nurse still on shifts, and a second try did nothing because the status was already
  "approved". Await every search first, then save the status and everything that
  follows from it in one `db.transaction`, and send messages after it.
- **A lookup of a nurse's assignments that does not ask the schedule's status finds
  drafts and archived schedules too.** `assignment` holds rows for every schedule,
  alternative drafts included. Leave opened callouts and told nurses about drafts
  nobody had posted. Decide for each status: posted, draft, archived.
- **Two ways to the same state need one function.** Leave could also be created as
  approved, and that path did nothing to her shifts. Everything that makes a leave
  approved goes through `approveLeave`. The Excel import does not: it clears every
  assignment first.
- **"The shift has passed" depends on whose clock, and midnight is not the end.** A
  server on UTC is already in tomorrow when a Texas nurse calls in at 7 pm for
  tonight, and a night shift has hours to go after midnight. Ask `shiftHasEnded` or
  `hospitalToday` (`src/lib/date/hospital-time.ts`): the shift's start plus its
  length on the hospital's wall clock, in the zone of `HOSPITAL_TIME_ZONE` (US
  Central when it is not set; a hospital elsewhere must set it). The nurses' open
  shifts, the swap choices and the leave request form ask it too since 1.32.7
  (`new Date().toISOString().slice(0, 10)` is the UTC date: tonight's shifts were
  gone from about 6 pm in Texas). The dashboard still uses the server's date, and the
  nurse pages mark "today" by the nurse's own device.
- **What an awaited search found can be out of date when the transaction starts.**
  Two leaves approved at the same moment recommended each other's nurse. Check each
  candidate again, synchronously, inside the transaction (1.32.5).
- **A saved option is a picture of an earlier day.** Whatever writes one into a
  schedule must ask approved leave again (`approvedLeaveCheck`, 1.32.5).
- **The overtime re-mark works in every schedule she has that week**, archived ones
  included. Her shifts there stay; a mark can change. Each schedule is marked as seen
  from itself: its own shifts plus the real work elsewhere (1.34.1).
- **What approval does, the practice examples' removal must undo**, the overtime mark
  included, for everybody who was moved: the replacements and both swap nurses too
  (`practice-remove.ts`; `practice-round-trip.test.ts` compares the whole state).
- **A new message to nurses, or a new list they see, must ask `isPracticeEntry`.**
  Practice rows sit on real nurses and real shifts.
- **A practice step is done by what the manager did, not by opening its page**
  (`learnProgress` in `guide.ts`): a flag set on a visit made the banner point past
  a callout that was still open. The example swap is chosen with the approval's own
  check, as if its two nurses also covered the other examples (`pickSwap`).

## Fairness across schedules: limits to know (2026-12-23, 1.34.0)

- **Do not widen the 7-day window to give a check more memory.**
  `priorAssignments` feeds rest, hours, overtime and cost. What fairness needs from
  earlier schedules goes in the record (`src/lib/history/`), beside it.
- **A new state must be given the record.** Build it with `buildStateFrom(rows,
context)`; `new SchedulerState()` seeded with the prior rows alone stops counting
  runs 7 days before the start. `earlier-weekends.test.ts` scans the source for it.
- **"Weekends" and "weekend dates" differ at the start.** A question about one day (does
  she work the other day of this weekend?) reads the rows; a question about runs reads
  the record. A schedule that starts on a Sunday has half a weekend in each.
- **A posting date from before 1.34.0 could be stale.** Unpublishing did not clear it.
  `repairPostingDates` clears it at server start where the change log's last posting entry
  is a withdrawal (1.34.1). A schedule whose log was erased (a second import clears it)
  keeps its date.
- **A small tie-break can cost a charge nurse.** Passing over one nurse for one weekend,
  among equals, sent a whole build another way and left a night without a charge nurse
  (1.34.0, stress roster K). A choice that is safe where it is made says nothing about the
  finished schedule: compare finished builds, with and without it, on the fairness order.
- **The second five builds are measured WITH the record.** Measure them without it and
  they look better than they are.
- **`incomingRun` decides if they are made at all.** A new thing the builds read from the
  record needs the same comparison.
- **"Not flagged as charge" does not mean "not the charge nurse".** The flag is set at the
  end of a build. A step before it that hands a shift over must ask `keepsChargeNurse`,
  not only look at the flag (1.34.2).
- **A query over dates counts every draft.** Any new reader of assignments across
  schedules filters its rows with `loadRealWork(...).counts` (1.34.2: Analytics, the swap
  form and the per-diem dates did not).
- **A test that counts loads must not mock the loader module.** The mock kept a database
  handle of an earlier test file open. Count at the pure `buildFairnessHistory`.
- **Two numbers for "below" (1.35.0).** `belowFair` is over six months and is what the
  cards name; `below` is what this schedule can still do about it and is what the trade
  works on. A nurse can be far below the first and at 0 on the second: she works every
  weekend she can here.
- **The six-month share does nothing without an earlier schedule.** `weekendTargets` is
  empty, `sixMonths` absent and the step left out, so first schedules stay the same. A new
  use of it must keep that: `sixMonths` missing is not a gap of 0.
- **The fair number can be out of reach.** When the regular nurses of a role all work the
  weekend limit, part-timers stay above their number: the limit comes first.
- **"The same build without it" must be the old build (1.35.1).** 1.35.0 made builds
  without the six-month share as a safety, but the old tie-break was gone from them and
  their weekend trade worked on six months. None of them was the build of the version
  before, and two schedules came out worse on a step above the new one. Check a safety
  build against the old version's output, pair by pair, from a copy of the same database.
- **A weight cannot promise "less than" (1.35.2).** A swap adds up the terms of several rows,
  and overtime is weighed by the hour, so a term that is below one whole overtime shift can
  still beat a real one. To put a term below overtime and preferences, keep it apart and read
  it only when the choices are equal on them (`PenaltyParts.share`).
- **Compare two versions from the same start.** Two chains of schedules drift apart after
  the first difference, and every later row then compares two different histories. Copy the
  database before each schedule and let the old version make that one schedule from it.
- **Do not count holidays from `staff_holiday_assignment` (1.36.0).** It has one row per
  nurse, name and calendar year, so a schedule over New Year's mixes two years and two
  holidays of one name merge. Count with `holidayCounts` (`holiday-share.ts`).
- **The holiday exchange evens out, it does not prevent (1.36.0).** Placement does not know who
  worked the last holiday, so the same nurse can be on both Thanksgiving and Christmas. The
  "known limit" test in `holidays-across-schedules.test.ts` holds the count: lower it when it
  gets better, never raise it.
- **Christmas is two dates and one holiday.** Group with `holidaysOf` before counting or
  comparing dates: counted by date, one nurse with both days looks like two holidays, and an
  exchange of one day changes nothing. New Year's Eve and New Year's Day are two holidays.
- **A run reads its inputs once, minutes before it writes (1.36.0).** Anything that can change
  meanwhile and is not held back by the generation lock must be read again inside the write
  transaction, as approved leave now is.
- **Hire dates of staff imported before 1.35.1 may be the day of the import.** A blank cell
  was stored as "today", and the Add Staff form starts with today too. So a past hire date does
  not prove she was not there before it: only a date still ahead of today may block her
  (`notYetHired`, 1.36.0). "Today" is `hospitalToday()`: in UTC an evening in Texas is tomorrow.

## Undoing a decision: limits to know (2026-12-23)

- **Order in the change log is the row number, not the time.** Entries of one action
  share a second, and `created_at` holds two formats. `logPosition` (`put-back.ts`) uses
  rowid to tell what came after an approval or a callout.
- **A filled request names who was chosen, not who works.** `replacementStaffId` and
  `filledByStaffId` stay after that nurse was removed, called out or swapped away. To
  know who holds a place now, ask `placeNow` (`src/lib/schedules/place-now.ts`); to
  show or count a filled request, `calloutPlace` / `openShiftCover` (same file). A
  record with no fill in the change log (the sample data) stands as it was written.
- **A cancelled leave is `denied` with `approvedAt`.** Ask `shownLeaveStatus`; the raw
  status alone says "denied".
- **Job rows from before 1.37.0 can hold the raw error text of a failed generation.**
  New ones hold a sentence (`GENERATION_FAILED`; the error itself is in the server
  log). The two status routes change old text when it is read (`plainStoredError`); a
  new reader of `generationJob.error` must do the same.
- **A test that makes a second schedule must set `createdAt`.** The newest draft is the
  real one, and the database's default is the computer's clock, not the test's.
- **`hospitalToday()` in a constant at the top of a file is the day the page was opened.**
  Ask it when the form opens (`newStaffForm`).

## Figures that decide and figures that are shown (2026-12-24)

- **The same figures served two uses, so a change of what is shown changed the schedules.**
  When weekends in a row were made to look back only on the pages, the comparison between
  builds read the same function: made before an existing schedule, one sample had four nurses
  with three weekends in a row across the join where it had one. The generator reads
  `decidingFigureOptions`, everything shown reads `shownFigureOptions` (`weekends-worked.ts`).
  First schedules alone do not show such a change: also generate one when a later schedule
  exists (`integration/later-schedule-exists.test.ts`).
- **The 7 days around a schedule are for rest and hours, not for runs of weekends.** They hold
  one weekend, so a run of three across the end was counted as two, and the generator reported
  nobody over. Count runs with `decidingRunRows` (generator) or `runOutsideRows` (shown), never
  from `priorAssignments` alone. A test that makes schedules only in date order does not show
  this: make them last to first too (`integration/later-weekends-counted.test.ts`).
- **A page's wiring can be tested without a browser:** `helpers/page-harness.ts` runs the page
  component with its real state and handlers. A test that only looks for text in the source
  file passes when the wiring is gone.

## Requests outlive what they ask for (2026-12-24, 1.37.3)

- **A swap, an open shift or a callout stays "waiting" when its schedule is archived or
  replaced.** The rule checks do not notice: they work from inside the shift's own schedule,
  which always counts itself (`workingOn`, `realWorkSeenFrom`). Before a save or a list that
  moves somebody, ask `swapShiftRule` (`swap/swap-shift.ts`) or `actionablePlaces`
  (`coverage/actionable-place.ts`), inside the transaction when it writes. A list or a count of
  waiting swaps asks `swapStopRule`, which looks at both shifts: a refusal on save alone leaves
  the request looking live.
- **"Waits" and "counts" differ for an archived schedule that was posted:** nothing waits in it,
  but it is the record. A check for work to be done must not stop a correction of what was worked.
- **A swap left open past its shift** would rewrite who worked it. `swapShiftRule` refuses it from
  the shift's start on the hospital's clock (1.37.4).
- **"Not started" is for nurses, "not over" for the manager's work.** `forNurses` and
  `swapShiftRule` ask `shiftHasStarted`; `counts`, `canRecord`, leave and callouts ask
  `shiftHasEnded`. Swapping one for the other stops a manager from covering a callout mid-shift.
- **A test of "tonight's shift" needs a clock before its start:** at 19:30 a 19:00 shift is gone
  from the swap lists and the nurses' board.
- **A test with fixed dates needs a fixed clock.** A swap of a March shift is refused once March
  is past: call `useSwapClock()` (`helpers/swap-flow.ts`).

## Pages: tables and dates (2026-12-24)

- **A pinned column covers what is under it, and cards on a laptop show too few rows.**
  Leave, Callouts, Open Shifts, Swaps, Staff, the Audit Trail and Daily Census use `src/components/ui/list-table.tsx`:
  a table that fits from 768 px (merged columns, text wraps, free text beyond three lines opens with
  a click, one button and a "⋯" menu from `row-actions.tsx`), cards of about four lines
  below. `ui/list-tables.test.ts` holds the parts; the fit itself was measured in
  headless Chromium at 390, 768, 1024, 1280 and 1440 px, so measure again after adding
  a column. `TableActionsCell` stays for the settings pages.
- **Every `<div>` has line-height 1.6** (`globals.css`), whatever the class of its
  parent. A dense row must set `leading-…` on the div that holds the text.
- **On paper, `@page` is for every page of the app.** A named page starts with an empty
  sheet here, so the leader page brings its own `@page` margin in a `<style>`.
- **Write a date with `src/lib/date/display.ts`.** `formatDay` ("Sat, Jan 16"),
  `formatDayRange` (the days of a leave, "Mon, Jan 4 – Wed, Jan 6"), `formatDateRange`
  (a schedule's period, with the year), `formatStamp` (a stored time). A range has "–".
  Notifications are stored as text: those written before 24 Dec 2026 hold raw dates,
  and `datesInWords` turns them into words when a nurse's list is read. Log entries
  stay raw and are put in words when read (`entryWords`).

## Hours past contract: limits to know (2026-12-25, 1.41.0 and 1.41.1)

- **`buildTargets` is not a nurse's contract.** It is 0 for a nurse whose home is another unit, and the hours in other
  units are already taken off. Read as the contract, it makes a visiting nurse past contract with the first shift, and
  a move then takes that nurse below contract overall. Use `periodContractHours` with the hours of all units.
- **The Fairness pick is known by identity** (`m === fairest` in `variants.ts`). A changed copy must be put in the list
  given to `decideCost` (`costPool`), and when nothing moved the object itself must be used, not a copy: a copy would
  be a second member at the same price.
- **`candidates[storedCandidate]` in the audit entry is the build before the step.** The schedule shown is `asShown`,
  or that build when `asShown` is null.
- **The fairness order counts regular nurses only.** "Nothing in the order got worse" says nothing about a per-diem or
  agency nurse. Until 1.41.1 the step so gave per-diem nurses three weekends in a row on the sample and twelve on a
  crowded roster. Ask what a move does to the taker by itself (`newWeekendOver`, `weekend-limit.ts`); the test helper
  `per-diem-load.ts` counts it from dated rows with its own arithmetic.
- **The builds do not limit a per-diem nurse's weekends;** only that step does, for the shifts it moves. On the sample
  downloaded on 25 December 2026 a per-diem nurse works five in a row across two periods. The screens name such a
  nurse (1.41.2, `per-diem-weekends.ts`). So a line that counts regular nurses must say "regular".
- **`later-weekends-counted.test.ts` does not guard that step's weekend check:** it passes with the check switched off.
  `per-diem-before-past-contract.test.ts` does (14 tests fail).
- **Any small change of one schedule changes the next one made.** Schedules made from the last to the first
  (`later-weekends-counted.test.ts`): with the builds alone, 0 of 24 seeds gave a nurse three weekends in a row across a
  join (3 of 24 with other seeds); with the step of 1.41.0, 5 of 24. In the case looked at (the test's), every build of that
  schedule held a run before the step, but not all the same one: mostly another nurse's (qa-07). The recorded run
  (qa-06) was in two of them only, the build picked among them. The step moves no weekend to a regular nurse. Three
  harmless weekday exchanges between regular nurses in each schedule, without the step, gave 5 of 48. Made from the
  first to the last: 0 of 24, with the step and without. So do not read such a run as made by the step; look at
  `candidates` first. The builds could search harder there; that was left alone.
- **One shift at a time.** A shift that no per-diem nurse can take as it stands stays, even where an exchange between
  three people would free it.
