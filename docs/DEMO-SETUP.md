# Demo Showroom — Setup & Operations

The demo showroom is a second Railway service running this same repo. It
starts empty and Reset always wipes back to empty — it's a from-scratch
onboarding sandbox for usability testing, not a furnished showroom. Share its
URL with any prospect; they can click everything and touch nothing real.

Rehearsed end-to-end locally on 2026-07-04 (all checks in
`docs/superpowers/plans/2026-07-04-demo-showroom.md` Task 5 passed: status
flag, seeded reset with published schedule, manager-open/nurse-locked split,
banner, nurse login with populated calendar, DB sanity).

## 1. Create the service (Railway, one time)

1. Railway project → **New Service → GitHub repo** → select
   `SimpleScheduleAI-com/cah-scheduler` (same repo as production).
2. Attach a **Volume** to the new service, mount path `/data`.
3. Set these variables on the service (Settings → Variables):

| Variable            | Value                                        |
| ------------------- | -------------------------------------------- |
| `DEMO_MODE`         | `true`                                       |
| `AUTH_ENABLED`      | `true`                                       |
| `AUTH_SCOPE`        | `nurse_only`                                 |
| `DEMO_PREFILL`      | `true`                                       |
| `AUTH_SECRET`       | long random string (32+ chars, generate new) |
| `DEMO_RESET_SECRET` | different long random string                 |
| `DATABASE_PATH`     | `/data/demo.db`                              |

4. Deploy. Optionally add a nicer domain (e.g.
   `demo.simplescheduleai.com`) under Settings → Networking.

Leave **Custom Start Command** (Settings → Deploy) empty: the repo sets it
(`railpack.json` runs `node scripts/start.mjs`, which updates the database on
the volume and then starts the app). If one has to be typed there, use exactly
that, not `npm start`: with npm in charge Railway can report every replaced
deployment as crashed.

Why these flags: `DEMO_MODE` turns on the banner, the reset endpoint, and the
reset guard; `AUTH_SCOPE=nurse_only` lets prospects into the manager app with
zero login friction while the nurse portal still demos a real login;
`DEMO_PREFILL` pre-fills James's credentials on the login page so the mobile
portal demo is one tap, and shows a **Demo sign-in** drop-down there to switch
to Olivia or the manager without typing. The nurses are listed only after the
sample roster is imported, and the manager only while `SEED_MANAGER_PASSWORD`
is not set.

To show both sides at once, sign in as a nurse in one tab and open `/dashboard`
in another tab of the same browser (or use **Manager view (no sign-in needed)**
on the login page). The nurse stays signed in.

**Pay rates are open in the demo.** The rates and dollar figures are hidden from
nurses only when the app runs with full sign-in (`AUTH_ENABLED=true` and no
`AUTH_SCOPE`). The demo runs with `AUTH_SCOPE=nurse_only`, so anyone who can open
the demo sees every rate and cost, and the workbook downloaded from the Import /
Export page now carries the pay rates. The sample rates are made up, so this is
fine here; never type real rates into the demo, and treat any exported workbook
as a pay file.

## 2. First boot — the demo starts empty

The fresh service starts with an empty database, and reset always wipes back
to empty too — the demo is a from-scratch onboarding sandbox, not a
furnished showroom. Optionally reset first to confirm the endpoint works:

```bash
curl -X POST https://<demo-url>/api/demo/reset \
  -H "Authorization: Bearer <DEMO_RESET_SECRET>"
```

Near-instant (no engine run). Response: `{"ok":true}`.

To actually populate the demo, go to `/setup` and use "Download sample roster" —
GET `/api/import` builds the sample workbook fresh (from
`src/lib/demo/sample-hospital.ts`) whenever the database has no staff — then
upload that same file back through the import UI. No schedule is generated
automatically; the tester builds one from the Getting Started guide, same as a
real first-time user would.

### What the sample hospital contains

A Texas-style critical access hospital with two units, **Med-Surg** (21-bed
Medical-Surgical and Swing Bed) and **ICU** (4 beds), 43 staff in all, each
unit with its own people, built so the schedule generator can staff every
shift of either unit. Three nurses are cross-trained for the other unit (see
below); everyone else works only in her home unit. Both units get their Day
and Night shifts when the workbook is imported.

**Med-Surg**

- **31 staff** (all fictional except the two demo logins, James Wilson and
  Olivia Bennett): 16 RNs, 5 LVNs and 10 CNAs. By employment type: 7 full-time
  RNs (2 at Level 5 and 4 at Level 4, all charge-qualified), 3 part-time RNs,
  1 float RN, 2 per-diem RNs and 3 agency RNs (two of them agency charge
  nurses, below); 3 full-time LVNs, 1 part-time
  LVN and 1 per-diem LVN; 6 full-time CNAs, 1 part-time CNA, 1 float CNA,
  1 per-diem CNA and 1 agency CNA. Per-diem staff each list three available
  weekdays, and between them every day of the week is covered.
- **Sized to the shifts it has to fill.** The regular staff (full-time,
  part-time and float) hold about the contract hours the shifts
  need (RNs 107%, LVNs 79%, CNAs 110%). Per-diem nurses take the shifts that
  are left, 6 to 10 in four weeks, and agency staff are the reserve. So
  each regular nurse is scheduled close to her contract hours, and there is
  something for the two options to differ on. One RN is weekend exempt and
  works no weekends. Six of the unit's own RNs can be charge: James Wilson and Carol Ramirez (Level 5) and four at Level 4.
- **Two agency charge nurses** (Yvonne Marsh and Zachary Nolan, agency RNs at
  Level 4, marked charge-qualified). They are the reserve for a week when the
  unit's own charge nurses cannot cover every shift, for example when several
  are on leave together: the generator then books one of them for the charge
  place instead of leaving the shift without a charge nurse. On a fully staffed
  period they are never booked. Two, so a day and a night shift can both be
  covered in the same week (one nurse cannot work more than 60 hours in 7
  days).
- **Four census bands** (Low, Normal, High, Critical Census) with the number
  of RNs, LVNs and CNAs each one needs, one set of numbers for days and one
  for nights. The unit is described as "usual census 8 to 12", so Normal
  Census is the band a shift usually falls in. At Normal Census a day shift
  needs 2 RNs, 1 LVN and 2 CNAs (5 people) and a night shift needs 2 RNs,
  1 LVN and 1 CNA (4 people). The unit minimum is 3 by day and 2 by night.
- **Leave and holidays follow the day the file is downloaded.** Approved
  vacation for one RN (9 to 13 days out), approved sick leave for one CNA
  (3 to 4 days out), one **pending** week-long vacation request for an LVN
  (20 to 27 days out) and one **pending** personal-day request for a
  charge-qualified RN (16 days out). The LVN's request is about three weeks
  out and a week long on purpose: she is sure to have shifts in it, so
  approving it during a demo always creates coverage requests, each with a
  list of replacement candidates. The Holidays sheet lists the standard holidays for this year and next.

**ICU**

- **12 staff**, all RNs (no LVNs or CNAs work in the ICU): 8 full-time RNs
  (36 hours a week), 2 part-time RNs (24 hours), 1 per-diem RN and 1 agency
  charge nurse (Abigail Owens, Level 4, charge-qualified: booked only for a
  shift none of the ICU's own charge nurses can cover). Of the ICU's own
  nurses two are Level 5 and four are Level 4, all six charge-qualified (one Level 5 prefers
  days and one nights); three are Level 3 (two full-time and the per-diem RN)
  and two (the part-time RNs) are Level 2, who work the ICU only with a Level 4 or 5 RN on the shift, which
  the charge nurse provides. Nobody is Level 1.
- **Sized to the shifts it has to fill.** Four beds, usual census 2 to 3. At
  Normal Census every shift needs 2 RNs, day and night, so the weekly need is
  336 hours; the 10 regular RNs hold 336 hours of contract (100%), with the
  per-diem RN as the reserve. Nurses who prefer nights (or have no preference)
  hold 204 contract hours against the 168 hours of night places; for days it is
  168 against 168.
- **A three-band staffing grid** (Low Census 1 patient: 1 RN; Normal Census
  2 to 3 patients: 2 RNs; High Census 4 patients: 3 RNs), the same by day and
  by night. The unit minimum is 2 on every shift, so at Low Census the minimum
  adds a second person of any role. The Units page shows this grid and the
  unit's two shifts.
- **Leave:** one approved vacation for an ICU RN (5 days, 9 to 13 days out),
  so the ICU schedule has leave to plan around.

A schedule generated from this sample, for either unit, is fully staffed with
no agency shifts and no overtime, gives each regular nurse hours close to her
contract, and holds only nurses trained for that unit. The first 4-week
schedule of each unit shows both options
(`src/__tests__/integration/demo-sample-two-options.test.ts`).

The download leaves out three nurses of the full roster in the code
(`DEMO_LEFT_OUT`: Brenda Jenkins, Tamara Hughes and Leah Hartman), because with
them there is nothing to save and one option shows. It also has Emily Cooper
part-time and Naomi Whitaker offering five days (`DEMO_CHANGES`), so that
Fairness Optimized puts no regular nurse over the weekend limit. Most
tests use the full roster of 46
(`src/__tests__/integration/sample-workbook.test.ts`,
`src/__tests__/integration/fair-hours.test.ts`). The two units' schedules are
also checked together, for nurses who work in both
(`src/__tests__/integration/two-units.test.ts`).

**Hourly rates (since 1.18.0)**

- **All 43 staff carry a sample hourly rate**, set by one rule in
  `src/lib/demo/sample-hospital.ts` (`sampleHourlyRate`), so labor cost shows in
  dollars from the first schedule. RNs start at $36, plus $2 for each
  competency level above 3 and $0.50 for each full year of service, up to $45
  (ICU RNs $2 more, up to $47); LVNs $24 plus $0.50 a year, up to $29; CNAs $15
  plus $0.30 a year, up to $18; float-pool staff $4 more; per-diem staff 15%
  more; agency at its bill rate (RN $85, LVN $55, CNA $38); everything rounded
  to $0.25. Years of service count to 1 January of the year the workbook is
  built, so the committed snapshot changes once a year.
- These are illustrative sample rates, not a survey of what hospitals pay. On
  a generated sample Med-Surg costs about $137,000 to $139,000 and the ICU
  about $86,000 to $87,000 for six weeks, with no overtime premium (the sample has no
  overtime).

**Cross-trained nurses**

- **Three nurses work in two units:** Tiffany Ross (Med-Surg, part-time RN,
  Level 3, prefers days) and Kevin Turner (Med-Surg, full-time RN, Level 3,
  prefers nights) are also trained for the **ICU**; Naomi Whitaker (ICU,
  per-diem RN, Level 3, no preference) is also trained for **Med-Surg**. The
  Staff page shows them with the other unit under Cross-Trained Units.
- **How the generator uses them.** A cross-trained nurse counts as home staff
  only in her home unit (her contract hours are planned there). In the other
  unit she is used only when that unit's own people cannot fill a place, and what she already works in
  one unit's schedule is counted in the other: she is never booked on two
  shifts at once, always gets her 10 hours' rest, never goes over 60 hours in
  7 days, and her contract hours in the second unit are reduced by what she
  works in the first. The sample is sized so each unit can fill its own shifts,
  so a generated schedule often has no shift for them in the other unit; that
  is correct, not a fault.
- **What you can show.** Open an ICU shift on the schedule page and click
  Assign: a Med-Surg-only nurse such as Carol Ramirez is listed under
  Unavailable with "not trained for ICU", while Tiffany and Kevin can be
  assigned. Assign Kevin Turner to an ICU night shift, then open the Med-Surg
  night shift of the same date: he shows under Unavailable as "working ICU
  Night Shift".

`public/sample-hospital-data.xlsx` is a reviewable snapshot of the same
workbook, not what the app serves. After changing the roster or the rates in
`src/lib/demo/sample-hospital.ts`, regenerate it and commit the result (rebuilt
in a later calendar year the rates change, because years of service count to
1 January of the build year; move `TODAY` in the integration tests to the same
year):

```bash
npx tsx scripts/build-sample-workbook.ts
```

## 3. Nightly reset (recommended)

Use any free scheduler (e.g. cron-job.org):

- URL: `https://<demo-url>/api/demo/reset`
- Method: `POST`
- Header: `Authorization: Bearer <DEMO_RESET_SECRET>`
- Schedule: daily, 03:00 America/Chicago
- Timeout: default is fine — reset no longer runs the engine, it's near-instant

Anyone demoing can also click **Reset demo** in the banner — same effect,
no secret needed from inside the page.

## 4. Giving a demo

The demo starts empty on purpose — it's testing the real from-scratch
onboarding journey, not a pre-furnished showroom. Walk a prospect (or
yourself) through it in this order:

1. Send the URL — the prospect lands on the manager app (no login). Click **Reset demo** in the banner first if a previous visitor left data behind.
2. Follow the Getting Started guide's first step: go to `/setup` and click
   **Download sample roster** — since the database has no staff yet, this serves
   the sample two-unit hospital workbook (Med-Surg and ICU) instead of your own data.
3. Upload that same file back through the `/setup` import UI.
4. Open **Schedule** and click **New Schedule**. Choose **All units** as the
   unit, give it a name and dates, and click **Create Schedule**. The dialog
   says "2 schedules were created" (click **Done**): one for Med-Surg and one for ICU, with the
   same dates.
5. Open either schedule and click **Generate all units for these dates**. You
   land on the Schedule Variants page, which lists both units, Med-Surg first
   (it is the tighter one), each with its progress. Both finish in a few
   seconds. Click **View ICU variants** (or Med-Surg) to see that unit's
   two options, Fairness Optimized (already on the schedule) and Cost
   Optimized when one was found, and **Apply** Cost Optimized if you like.
   Note the line under Med-Surg: its other option was made before ICU was
   generated.
6. Open the **Dashboard**. With two units it has a unit switcher at the top:
   **All units** shows a card for Med-Surg and one for ICU plus hospital
   totals; click a unit to see only its schedule. Publish both schedules to
   show the published state.
7. Show the dollars. Open a generated schedule: the **Labor cost** card above
   "Hours against contract" gives the total, straight time, overtime premium,
   per-diem, agency and the total by role. On **Schedule Variants** every card
   says "Estimated cost as generated $X", then its staff overtime, unmet
   preferences, weekend shifts and agency. On the default sample both units
   show two options: in testing (27 December 2026, 14 import dates, first
   4-week schedule) the Cost Optimized card was $396 to $660 less on Med-Surg
   and $78 to $174 less on ICU. Fairness Optimized gives a few shifts to
   per-diem nurses; Cost Optimized gives most of them to regular nurses past
   their contract hours for a week, and the card says so. Use this sample to
   show the two options. The "Short-staffed sample (two RN vacancies)" (always
   offered on Import / Export) shows how two open RN jobs are covered; its ICU
   showed one option in testing, and its Med-Surg saving on a 4-week schedule
   was smaller ($72 to $210). Open "See the N changes" on it to
   show who works which shift instead of whom. On a roster that needs
   overtime, Fairness Optimized books agency before asking a staff nurse for
   overtime and costs more (for example an agency nurse instead of a staff
   nurse's overtime). The dashboard shows "Estimated cost" for
   each unit and **Analytics** the cost by week. Open **Callouts**, log a
   callout for one of the nurses on a shift, and read each replacement
   candidate's "Cost of this shift": a candidate whose shift stays within 40
   hours shows the plain cost, one whose shift runs into overtime shows
   something like "$756 (8 h at overtime)". The nurse portal shows no rate
   or dollar figure (the manager app is open to anyone in this demo, see "Pay
   rates are open in the demo" above).
8. Continue with the Getting Started guide from there (rules, census bands,
   etc). To show leave approval, open **Leave** and approve the pending LVN
   vacation request.
9. Nurse portal logins (James, Olivia — see `DEMO-LOGINS.md`) only work
   **after** import, since they're provisioned against staff rows that don't
   exist until the sample workbook is imported. Open `/login` on a phone (or
   narrow window) to try them post-import.

The amber banner marks it as a demo; the Reset button wipes everything back
to empty if a previous visitor left a mess, ready for the next walkthrough.

## 5. Troubleshooting

| Symptom                                                                                         | Cause / fix                                                                                                                                                                                                                        |
| ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No banner, reset returns 404                                                                    | `DEMO_MODE` is not `true` on the service.                                                                                                                                                                                          |
| Reset returns 401                                                                               | Wrong/missing `DEMO_RESET_SECRET` bearer header (or the call is cross-origin without the secret).                                                                                                                                  |
| Reset returns 429                                                                               | Successful reset within the last 60s — wait a minute. (This limit is enforced reliably in the deployed single-process server; under local `next dev` it may not trigger — dev recompiles don't share module state.)                |
| Nurse login says invalid/not found after a reset                                                | Reset wipes staff, which cascade-deletes any nurse login bound to it — import the sample workbook again before trying James/Olivia.                                                                                                |
| Schedule Variants shows no cards and says "These options were generated by an earlier version." | The schedule was generated before version 1.23, which had three options. Click **Generate Schedule** (or **Generate all units for these dates**) to make the two options. The schedule's assignments are not changed until you do. |

## 6. Relationship to production

The demo service never shares data with any real instance: separate service,
separate volume, separate secrets. The reset endpoint physically cannot run
elsewhere — `resetDemoData()` throws unless `DEMO_MODE=true`, and no other
deployment sets that flag. After the multi-tenant foundation lands (spec
§3, `docs/superpowers/specs/2026-07-04-production-saas-design.md`), this
service is replaced by a `demo` tenant and retired.
