/**
 * The demo logins: the one list that `provisionAuthUsers` creates accounts
 * from and the login page's "Demo sign-in" picker offers.
 *
 * Server only: this file holds the demo passwords. Client components may
 * import its types, never its values, or the passwords would ship in the
 * browser script whether or not DEMO_PREFILL is on.
 */

type Env = Record<string, string | undefined>;

/** One entry of the login page's picker. */
export interface DemoAccount {
  label: string;
  email: string;
  password: string;
  role: "manager" | "nurse";
}

/** Shared demo-nurse password. Both demo logins use it until rotation. */
const DEMO_NURSE_PASSWORD = "demo1234";

/**
 * The demo nurse logins provisioned alongside the manager. Each binds to a
 * staff row by name when the roster contains that person.
 * - James Wilson (full_time) — the login pre-filled on /login.
 * - Olivia Bennett (per_diem) — a second demo login exercising the PRN
 *   availability surface.
 */
export const DEMO_NURSES = [
  {
    firstName: "James",
    lastName: "Wilson",
    label: "James Wilson (full-time RN)",
    email: "james.wilson@cah.local",
    password: DEMO_NURSE_PASSWORD,
  },
  {
    firstName: "Olivia",
    lastName: "Bennett",
    label: "Olivia Bennett (per-diem RN)",
    email: "olivia.bennett@cah.local",
    password: DEMO_NURSE_PASSWORD,
  },
] as const;

/** The manager login to provision: the built-in one unless overridden. */
export function managerSeed(env: Env): { email: string; password: string } {
  return {
    email: env.SEED_MANAGER_EMAIL ?? "admin@cah.local",
    password: env.SEED_MANAGER_PASSWORD ?? "changeme-dev",
  };
}

/**
 * The accounts the login page may offer, in display order. Empty unless
 * DEMO_PREFILL is "true". The manager is left out whenever
 * SEED_MANAGER_PASSWORD is set, whatever its value: a password the hospital
 * chose must never reach the page. Only accounts in `activeEmails` (the
 * active rows of the `user` table) are listed.
 */
export function demoSignInAccounts(
  env: Env,
  activeEmails: readonly string[],
): DemoAccount[] {
  if (env.DEMO_PREFILL !== "true") return [];
  const accounts: DemoAccount[] = [];
  if (env.SEED_MANAGER_PASSWORD === undefined)
    accounts.push({
      label: "Nurse manager",
      ...managerSeed(env),
      role: "manager",
    });
  for (const { label, email, password } of DEMO_NURSES)
    accounts.push({ label, email, password, role: "nurse" });
  return accounts.filter((a) => activeEmails.includes(a.email));
}

/** The entry filled in on load: James Wilson, or the first when he is not listed. */
export function defaultDemoAccount(
  accounts: readonly DemoAccount[],
): DemoAccount | undefined {
  return accounts.find((a) => a.email === DEMO_NURSES[0].email) ?? accounts[0];
}
