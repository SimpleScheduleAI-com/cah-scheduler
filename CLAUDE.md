# CLAUDE.md — CAH Scheduler

## Project Overview

**CAH Scheduler** is a nurse scheduling application for Critical Access Hospitals (small rural hospitals, ≤25 beds). It automates complex staff scheduling while enforcing hard rules (safety/legal) and soft rules (fairness/preferences).

- **GitHub:** https://github.com/SimpleScheduleAI-com/cah-scheduler
- **Current version:** 1.41.10 (the top entry of `CHANGELOG.md`)
- Stack: Next.js App Router, TypeScript strict, React 19 + Radix UI + Tailwind 4, SQLite via synchronous `better-sqlite3` + Drizzle ORM. Path alias `@/*` → `./src/*`.

---

## Where to look, by task

- **Changing a rule, threshold, penalty weight or staffing calculation:** `RULES_SPECIFICATION.md` first; evaluators in `src/lib/engine/rules/` (registry in `index.ts`), staffing need/coverage/qualification in `src/lib/staffing/`, labor cost in `src/lib/cost/` (manager-only).
- **Touching schedule generation:** `src/lib/engine/scheduler/` — `index.ts` (`buildSchedulerContext`, `generateSchedule`) → `eligibility.ts` (hard-rule gate) → `greedy.ts` (phase 1) → `local-search.ts` (phase 2 swaps) scored by `scoring.ts` with `weight-profiles.ts` (BALANCED/FAIR/COST_OPTIMIZED: build profiles, not the options); `runner.ts` runs the 5 builds, picks the two options (Fairness Optimized and Cost Optimized; the pool, the fairness order and the picks are in `src/lib/scenarios/variants.ts` and `fairness-order.ts`) and writes the DB. System map: `docs/ARCHITECTURE.md`.
- **Before debugging, deploying, or touching the DB, import, or build:** `docs/KNOWN-TRAPS.md` — the trap for your area is probably already written down.
- **Before an architectural change:** `docs/DECISIONS.md`, so you don't reverse a settled decision.
- **Test data shape:** `src/db/seed.ts`. Demo logins: `DEMO-LOGINS.md`.

---

## Key conventions

- **Audit everything** — every state change is logged to `exception_log` via `src/lib/audit/logger.ts`.
- New page → also add it to `src/components/layout/sidebar.tsx`. New rule → register it in `src/lib/engine/rules/index.ts`. `overtime-cost` and `weekend-fairness` are superseded and deliberately unregistered — don't revive or copy them.
- After editing `src/db/schema.ts`: `npm run db:push` → update `src/db/seed.ts` if needed. Never run `db:generate` or `db:migrate`, and never commit their output: `drizzle/` is stale since v1.7 (`docs/KNOWN-TRAPS.md`).
- **Auth is flag-gated** — `AUTH_ENABLED !== "true"` disables it entirely (`src/middleware.ts`); nurse portal at `/my`.
- **Safe Harbor** — `safeHarborInvoked` flag exists on assignments (Texas law).
- Single SQLite file, no caching, Excel is the only import/export path — by design at CAH scale.

---

## Business Rules Summary

### Hard Rules (14 — cannot be violated)

- Minimum staff per shift, by role (RNs, LVNs and CNAs from the unit's census band; the unit minimum is a floor; an RN may cover an LVN or CNA place, never the reverse)
- Charge nurse requirement (**RN, charge-qualified, Level 4+ only**; Level 5 preferred, Level 4 stand-in; an LVN or CNA can never be charge)
- Patient-to-nurse ratio
- ≥10 hours rest between shifts
- ≤5 consecutive working days
- ICU competency Level 2+
- Level 1 orientee must have Level 5 preceptor
- Level 2 in ICU/ER needs a Level 4+ **RN** supervisor
- No overlapping shifts for same staff
- Unit qualification — a nurse works only her home unit or a cross-trained unit; agency staff exempt; always active (`isQualifiedForUnit` in `src/lib/staffing/unit-qualification.ts` is the one definition)
- PRN staff can only work dates they submitted availability
- Approved leave blocks scheduling
- On-call limits (max 1/week, max 1 weekend/month)
- Max 60 hours in any rolling 7-day period (all 7 windows checked, not just backward)

### Soft Rules (9 — scored with penalties)

- Overtime (>40 h/week = HIGH penalty; extra ≤40 = LOW)
- Preference matching (shift type + days off)
- Weekends over the limit (a weekend is Saturday + Sunday, worked as a pair; at most 3 per 6-week period, scaled to the schedule's length; a regular nurse's Saturday/Sunday day off gives way to other nurses' weekends, and to a weekend trade when she is a whole weekend or more below her fair number; no trade takes a week below a nurse's contract hours, 1.37.5; over six months of real schedules each nurse's share is in proportion to her hours)
- Consecutive weekends (max 2; weekends worked in earlier schedules count, 1.34.0; the generator also counts those already in later schedules, 1.37.3)
- Holiday fairness (holidays worked in real schedules over a rolling twelve months; a closing exchange evens them out, placement does not read the history yet)
- Skill mix (diverse experience per shift)
- Float penalty (minimize cross-unit assignments)
- Charge clustering (distribute charge nurses)
- Order of choice, not a rule (1.41.0): on the schedule shown as Fairness Optimized a regular nurse is past contract hours for the period only where no per-diem nurse can take the shift with nothing less fair (`past-contract.ts`, once, after the pick); Cost Optimized may use the cheaper hour and names the nurse
- Weekend-exempt staff protection (deterrent penalty; last-resort weekend assignment for exempt staff)

Full specification: `RULES_SPECIFICATION.md`

---

## Context Compaction

When context is compacted, always preserve:

- Current file paths being edited
- Test failure messages
- Architecture decisions made this session

---

## Working Style Preferences

- **Ground all suggestions in real-world nursing and hospital operations.** Before proposing any algorithm change, penalty weight, rule threshold, or workflow adjustment, reason through how it would play out in an actual hospital — consider payroll costs, staff fatigue, charge nurse responsibilities, and what a scheduling manager would naturally do. If a suggestion does not hold up to that test, revise it or flag the concern before implementing.
- When multiple approaches are possible, discuss the practical trade-offs first and ask for direction before writing code.

---

## Operating Model

The model tier ladder, spawn rules and agent roster are in `~/.claude/CLAUDE.md`; this repo adds:

- **Checking a subagent's claim:** `npm run ground-truth`, compared against the claim, plus reading the diff — always. Add a `verifier` agent pass for high-stakes work (rule engine, generator, schema or migration changes) or when ground-truth disagrees with the claim. A clean tree plus a claim of edits is an automatic reject.
- **The verify gate is blocking.** `npm run verify` runs on every commit via the pre-commit hook: tests must pass, tsc errors ≤ the ratcheted baseline in `scripts/tsc-baseline.json`, staged files prettier-clean. `VERIFY_SKIP_TESTS=1` exists for docs-only commits and nothing else.
- **Debugging protocol:** reproduce on a scratch COPY of the DB (never the live `cah-scheduler.db`) → write the failing regression test → fix the root cause, not the symptom → gate.
- **Doc maintenance:** a new trap → `docs/KNOWN-TRAPS.md`; a new architectural decision → `docs/DECISIONS.md`; same session — same tier as the RULES_SPECIFICATION.md rule below. If a trap can be caught by a test, lint rule or hook, add that check instead of (or as well as) the prose.

---

## Documentation Maintenance Rules

These are non-negotiable requirements for every change made to this codebase.

### RULES_SPECIFICATION.md

- Must always reflect the **exact, current logic** the application is running on
- Update this file whenever any change affects: rule behavior, thresholds, penalty weights, unit configuration, escalation logic, or any scheduling constraint
- Update the document version number and the inline changelog table at the bottom of the file
- Even bug fixes that correct rule behavior must be documented here — if the fix changes what the rule actually does in practice, it belongs in this document

### Beginner Documentation (docs/)

- `docs/01-` through `docs/11-` are user-facing guides written for non-technical staff
- Keep these aligned with the current state of the application
- `docs/05-scheduling-rules.md` is the most rule-sensitive — update it when rules change
- Language should remain simple and jargon-free; do not introduce technical implementation details

### CHANGELOG.md

- Add a new versioned entry for every commit that changes application behavior
- Review previous entries before writing a new one — match the established style, structure, and level of detail exactly
- Patch version (x.y.Z) for bug fixes; minor version (x.Y.0) for new features
- Each entry should explain: what changed, why it changed, and what files were modified
