/**
 * The demo sign-in list (src/lib/auth/demo-accounts.ts): which demo logins the
 * login page may offer. Pure: the environment and the active sign-in emails
 * are passed in.
 */

import fs from "fs";
import path from "path";
import { describe, it, expect } from "vitest";
import {
  DEMO_NURSES,
  defaultDemoAccount,
  demoSignInAccounts,
  managerSeed,
} from "@/lib/auth/demo-accounts";

const ON = { DEMO_PREFILL: "true" };
const MANAGER = managerSeed({}).email;
const [JAMES, OLIVIA] = DEMO_NURSES.map((n) => n.email);
const ALL = [OLIVIA, JAMES, MANAGER];

const emails = (list: { email: string }[]) => list.map((a) => a.email);

describe("demoSignInAccounts", () => {
  it("lists the manager, James Wilson and Olivia Bennett with their seeded passwords", () => {
    const list = demoSignInAccounts(ON, ALL);
    expect(emails(list)).toEqual([MANAGER, JAMES, OLIVIA]);
    expect(list.map((a) => a.role)).toEqual(["manager", "nurse", "nurse"]);
    expect(list.map((a) => a.label)).toEqual([
      "Nurse manager",
      "James Wilson (full-time RN)",
      "Olivia Bennett (per-diem RN)",
    ]);
    expect(list.map((a) => a.password)).toEqual([
      managerSeed({}).password,
      ...DEMO_NURSES.map((n) => n.password),
    ]);
  });

  it.each([undefined, "", "false", "1", "TRUE"])(
    "is empty when DEMO_PREFILL is %s",
    (flag) => {
      expect(demoSignInAccounts({ DEMO_PREFILL: flag }, ALL)).toEqual([]);
    },
  );

  it("leaves the manager out when SEED_MANAGER_PASSWORD is set, even to an empty or the default value", () => {
    for (const password of ["hospital-own", "", managerSeed({}).password]) {
      const list = demoSignInAccounts(
        { ...ON, SEED_MANAGER_PASSWORD: password },
        ALL,
      );
      expect(emails(list)).toEqual([JAMES, OLIVIA]);
    }
    expect(
      JSON.stringify(
        demoSignInAccounts(
          { ...ON, SEED_MANAGER_PASSWORD: "hospital-own" },
          ALL,
        ),
      ),
    ).not.toContain("hospital-own");
  });

  it("lists the manager under SEED_MANAGER_EMAIL when only the email is set", () => {
    const env = { ...ON, SEED_MANAGER_EMAIL: "boss@example.org" };
    const list = demoSignInAccounts(env, [...ALL, "boss@example.org"]);
    expect(emails(list)).toEqual(["boss@example.org", JAMES, OLIVIA]);
    expect(list[0].password).toBe(managerSeed({}).password);
    // The login under that email must exist; the built-in one is not offered.
    expect(emails(demoSignInAccounts(env, ALL))).toEqual([JAMES, OLIVIA]);
  });

  it("lists only accounts that exist", () => {
    expect(emails(demoSignInAccounts(ON, [MANAGER]))).toEqual([MANAGER]);
    expect(emails(demoSignInAccounts(ON, [OLIVIA]))).toEqual([OLIVIA]);
    expect(demoSignInAccounts(ON, [])).toEqual([]);
  });
});

describe("defaultDemoAccount", () => {
  it("is James Wilson when he is listed, otherwise the first entry", () => {
    expect(defaultDemoAccount(demoSignInAccounts(ON, ALL))?.email).toBe(JAMES);
    expect(
      defaultDemoAccount(demoSignInAccounts(ON, [MANAGER, OLIVIA]))?.email,
    ).toBe(MANAGER);
    expect(defaultDemoAccount([])).toBeUndefined();
  });
});

describe("the browser bundle", () => {
  it("login-form.tsx takes only types from the demo accounts module, so no password ships in its script", () => {
    const source = fs.readFileSync(
      path.join(process.cwd(), "src/components/auth/login-form.tsx"),
      "utf8",
    );
    const imports = source.match(
      /^import .*(demo-accounts|provision-users).*$/gm,
    );
    expect(imports).toHaveLength(1);
    expect(imports![0]).toMatch(/^import type /);
  });
});
