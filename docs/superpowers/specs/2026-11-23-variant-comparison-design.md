# Variant cards say what changes, in the manager's units — design

Date: 2026-11-23. Short design (a display change). Approved direction from the founder on 2026-11-23:
"Should cards show 'vs Balanced' dollars and counts in place of the overall %?" — "Yes, plan it."

## 1. Why

Testing the three variants, the founder saw a Cost Optimized schedule with fewer overtime and agency
shifts show the same Cost bar and the same Overall % as Balanced. The cost score is
(4 × agency + overtime + 0.2 × float) ÷ (4 × every assignment). On a six-week Med-Surg schedule
(378 assignments) one overtime shift moves it by 0.07 points and one agency shift by 0.26; it is
stored to two decimals and shown as a whole percent, and the Overall % weights it 2 of 9.5. So a
saving of about $2,000 shows as no change. The percentages answer "how much of the schedule is
overtime" (always tiny); a manager is asking "what does picking this change, and what does it save".

## 2. Goals, non-goals, anti-goals

Goals

- Every card says, in counts a manager uses, what the variant contains: overtime shifts, agency
  shifts, float shifts, the weekend spread, and (when rates exist) the estimated cost.
- Every offered variant says what changes compared with Balanced: "6 fewer overtime shifts,
  2 fewer agency shifts, $2,340 less; weekend spread 2–4 instead of 1–5".
- The Overall % stops being the headline.

Non-goals

- No change to how schedules are generated or how variants are chosen. The stored scores stay as
  they are and keep driving the choice (the exact-cost-units change in progress handles choosing).
- No new rule, no new weight.

Anti-goals

- A number on the card that disagrees with the schedule page, the dashboard or analytics for the
  same snapshot.
- A "fewer overtime shifts" claim that rounding or a stale flag can contradict.
- Dollars shown when rates are missing (counts still show; dollars follow the existing rules).

## 3. Approaches considered

1. **Rescale the scores** (cost as a share of premium pay, or relative to Balanced). Still a
   percentage of the whole schedule; still near 100% on a well-staffed unit; still needs
   explaining. Rejected.
2. **Change the engine's weights** so cost moves the overall score more. Changes what gets
   generated and risks the fair-hours bounds the founder asked us to protect. Rejected.
3. **Show counts and differences in the manager's units, demote the percentages (chosen).** Read
   at display time from each variant's stored snapshot; nothing about generation changes.

## 4. What the card shows

Top of every card, under the existing description and "Changes N of M assignments":

- **What it contains** (one compact block, every card, Balanced included):
  `Overtime shifts 10 · Agency shifts 2 · Float shifts 0` and `Weekend shifts per regular staff member: 2–5`.
  Float shifts are shown only when the snapshot stores them (rows from before v1.18.1 do not).
- **Compared with Balanced** (offered variants only): one sentence built from the non-zero
  differences, most valuable first: dollars, agency, overtime, float, weekend spread. Example:
  `Compared with Balanced: $2,340 less; 2 fewer agency shifts; 6 fewer overtime shifts.`
  A difference that is worse is said plainly (`1 more overtime shift`). Nothing different:
  `Same overtime, agency and weekend shifts as Balanced.` Dollars appear only under the existing
  conditions (rates for everyone on both sides); counts never need rates.
- The existing estimated-cost lines stay as they are.
- **Score details**, collapsed by default: the five bars and the Overall % move into it,
  unchanged. The Overall % is no longer shown outside it.

A variant that is not offered keeps today's card ("No better schedule was found for this goal.",
Balanced's numbers): no "Compared with Balanced" line.

## 5. Definitions (one place each)

- **Overtime shifts**: snapshot rows with `isOvertime` true. The flag is set by the same rule as the
  overtime dollars (it was made so in v1.18.0), so the count and the premium agree.
- **Agency shifts**: snapshot rows whose staff member's employment type is agency (read now).
- **Float shifts**: snapshot rows with `isFloat` true (stored since v1.18.1).
- **Weekend spread**: for every regular staff member (full-time, part-time, float; per-diem and
  agency are left out, as fair hours does) with at least one assignment in the snapshot and not
  weekend-exempt, the number of Saturday and Sunday shifts in this schedule; shown as fewest–most.
  This is this schedule only; the fairness score also counts per-diem staff and weekend shifts
  in other units' schedules, so the two can differ (written into KNOWN-TRAPS).

The overtime count is the flag stored with the variant as generated; the agency count and weekend-exempt status come from today's staff records; dollars are at today's rates. (The weekend spread covers regular staff only, as fair hours defines them.)

## 6. Coherence with what exists

- Built on its own branch (`variant-cards`, from `08a26f0`) without the uncommitted v1.18.1 change
  (exact cost units in the Cost choice, `isFloat` stored in snapshots); founder's decision on
  2026-11-23. Until that change lands, snapshots do not store `isFloat`, so the float count stays hidden.
- One function computes the facts for a snapshot; the list route and any later screen call it.
- Wording in pure functions next to the existing ones in `src/lib/cost/format.ts` /
  `src/lib/scenarios/variants.ts`, tested.
- The nurse portal is untouched: the scenarios route is manager-only.

## 7. Calls made without the founder (overrule any)

1. Order in the comparison sentence: dollars, agency, overtime, float, weekend spread.
2. Weekend spread as fewest–most per nurse, not a standard deviation.
3. Score bars kept but collapsed, rather than removed.
4. Counts are shown even when Balanced and the variant are identical, on every card.

## 8. Left to the builder

Exact layout and spacing on the card, the disclosure control (the project's existing collapsible
pattern if there is one).
