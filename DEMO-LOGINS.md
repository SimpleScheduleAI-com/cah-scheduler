# Demo Logins

Quick reference for the built-in demo accounts. These only work when auth is
enabled (`AUTH_ENABLED=true`); with the flag off (the local default) the app
needs no login at all.

| Account                                            | Email                      | Password       | What you see                                                                 |
| -------------------------------------------------- | -------------------------- | -------------- | ---------------------------------------------------------------------------- |
| **Manager**                                        | `admin@cah.local`          | `changeme-dev` | Full manager app (dashboard, schedules, approvals)                           |
| **Nurse — James Wilson** (full-time RN, L5 charge) | `james.wilson@cah.local`   | `demo1234`     | Nurse portal `/my`: schedule calendar, call out, leave, swaps, notifications |
| **Nurse — Olivia Bennett** (per-diem RN)           | `olivia.bennett@cah.local` | `demo1234`     | Same as James **plus the Availability tab** (per-diem only)                  |

Notes:

- When `DEMO_PREFILL=true`, the login page has a **Demo sign-in** drop-down with
  these accounts. Choose one and its email and password are filled in; then
  press **Log in**. James is chosen when the page opens.
- The drop-down lists only accounts that exist and are active. The manager is
  left out when `SEED_MANAGER_PASSWORD` is set, so a password you chose never
  appears on the page.
- The manager email/password can be overridden with `SEED_MANAGER_EMAIL` /
  `SEED_MANAGER_PASSWORD` env vars (do this on Railway; never commit real
  credentials).
- Accounts are (re)created idempotently by `npm run db:seed:users`, by a full
  `npm run db:seed`, and automatically after every Excel import.
- To try auth locally:
  `AUTH_ENABLED=true DEMO_PREFILL=true AUTH_SECRET=local-test-secret npm run dev`
- **These are demo defaults, intentionally weak and public.** Before any real
  pilot: set a strong manager password via env, rotate/disable the demo nurses,
  and set `DEMO_PREFILL=false`. Full details: `docs/nurse-auth-phase1-spec.md`.

## Swaps need a nurse sign-in

Nurses ask for and agree to swaps on their own pages; the manager only decides.
A nurse needs a sign-in of her own to ask for a swap or to agree to one. Today only the demo nurses have one. Sign-ins for the nurses of a real hospital are not built yet. With sign-in off
(`AUTH_ENABLED` not `true`) nobody can ask for a swap or agree to one.

## Manager-open demo mode

`AUTH_SCOPE=nurse_only` opens every manager page and API directly (no login)
while the nurse portal (`/my`, `/api/my/*`) still requires a real nurse login:

`AUTH_ENABLED=true AUTH_SCOPE=nurse_only DEMO_PREFILL=true AUTH_SECRET=local-test-secret npm run dev`

In this mode you can stay signed in as a nurse in one tab and open the manager
pages in another tab of the same browser, for example to watch a leave request
arrive. The login page has a **Manager view (no sign-in needed)** link.

This is for local/demo use only — a real pilot always runs with full scope
(`AUTH_SCOPE` unset or any value other than `nurse_only`), which requires a
login for every surface as documented above.

## Demo showroom instance

The shareable demo service (see `docs/DEMO-SETUP.md`) uses these same three
accounts. A demo reset removes the two nurse accounts, and they come back only
after the sample roster is imported again; the manager account stays. Prospects reach the manager app with
no login (`AUTH_SCOPE=nurse_only`); the nurse portal demo uses James
(pre-filled on the login page) or Olivia for the per-diem availability flow;
pick either in the **Demo sign-in** drop-down.
Note: the nurse accounts come back with new internal ids, so a nurse logged in
before the reset must log in again after the import.
