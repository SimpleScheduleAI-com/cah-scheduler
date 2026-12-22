/**
 * The login page as the server renders it (scratch database): the demo
 * sign-in picker with DEMO_PREFILL on, and no demo email or password in the
 * props or the HTML with it off; the manager-view link only with
 * AUTH_SCOPE=nurse_only.
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { eq } from "drizzle-orm";
import * as schema from "@/db/schema";
import { DEMO_NURSES, managerSeed } from "@/lib/auth/demo-accounts";
import {
  trackHandle,
  useScratchDatabase,
} from "@/__tests__/integration/sample-harness";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => undefined }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/auth/use-session", () => ({
  useSession: () => ({ refresh: async () => undefined }),
}));

useScratchDatabase();

const MANAGER = managerSeed({});
const [JAMES, OLIVIA] = DEMO_NURSES;
const SECRETS = [MANAGER, JAMES, OLIVIA].flatMap((a) => [a.email, a.password]);

beforeEach(() => {
  delete process.env.DEMO_PREFILL;
  delete process.env.AUTH_ENABLED;
  delete process.env.AUTH_SCOPE;
  delete process.env.SEED_MANAGER_EMAIL;
  delete process.env.SEED_MANAGER_PASSWORD;
});

/** Opens the scratch database; with `roster`, the demo nurses are on staff. */
async function setUp(roster: boolean) {
  vi.resetModules();
  const { db, sqlite } = await import("@/db");
  trackHandle(sqlite);
  if (roster)
    for (const n of DEMO_NURSES)
      db.insert(schema.staff)
        .values({
          firstName: n.firstName,
          lastName: n.lastName,
          role: "RN",
          employmentType: "full_time",
          hireDate: "2020-01-01",
        })
        .run();
  const { provisionAuthUsers } = await import("@/lib/auth/provision-users");
  provisionAuthUsers(db);
  return db;
}

async function renderPage() {
  const { default: LoginPage } = await import("@/app/login/page");
  const element = LoginPage();
  return {
    props: JSON.stringify(element.props),
    html: renderToStaticMarkup(element),
  };
}

const options = (html: string) =>
  [...html.matchAll(/<option[^>]*>([^<]*)<\/option>/g)].map((m) => m[1]);

/** The value the server put in the input with this id. */
const inputValue = (html: string, id: string) =>
  html
    .match(new RegExp(`<input[^>]*id="${id}"[^>]*>`))?.[0]
    .match(/ value="([^"]*)"/)?.[1];

describe("login page", () => {
  it.each([undefined, "false"])(
    "DEMO_PREFILL %s: no picker and no demo email or password in props or HTML",
    async (flag) => {
      await setUp(true);
      if (flag !== undefined) process.env.DEMO_PREFILL = flag;
      const { props, html } = await renderPage();
      for (const secret of SECRETS) {
        expect(props).not.toContain(secret);
        expect(html).not.toContain(secret);
      }
      expect(html).not.toContain("<select");
      expect(html).not.toContain("pre-filled");
      expect(inputValue(html, "email")).toBe("");
      expect(inputValue(html, "password")).toBe("");
      expect(html).toContain("Log in as manager");
    },
  );

  it("on: a labelled picker above the email field, James Wilson pre-filled", async () => {
    await setUp(true);
    process.env.DEMO_PREFILL = "true";
    const { html } = await renderPage();
    expect(options(html)).toEqual([
      "Choose a demo user",
      "Nurse manager",
      "James Wilson (full-time RN)",
      "Olivia Bennett (per-diem RN)",
    ]);
    expect(html).toMatch(/<label[^>]*for="demo-account"[^>]*>Demo sign-in</);
    expect(html).toMatch(/<select[^>]*id="demo-account"/);
    expect(html.indexOf("<select")).toBeLessThan(html.indexOf('id="email"'));
    expect(html).toMatch(/<option[^>]*selected=""[^>]*>James Wilson/);
    expect(inputValue(html, "email")).toBe(JAMES.email);
    expect(inputValue(html, "password")).toBe(JAMES.password);
    expect(html).toContain("Demo nurse — credentials pre-filled");
    expect(html).toContain("Log in as manager");
  });

  it("on, SEED_MANAGER_PASSWORD set: neither the manager nor either password reaches the page", async () => {
    process.env.SEED_MANAGER_PASSWORD = "hospital-own";
    await setUp(true);
    process.env.DEMO_PREFILL = "true";
    const { props, html } = await renderPage();
    for (const text of [props, html]) {
      expect(text).not.toContain("hospital-own");
      expect(text).not.toContain(MANAGER.password);
      expect(text).not.toContain(MANAGER.email);
    }
    expect(options(html)).toHaveLength(3);
  });

  it("on, before the roster is imported: only the manager is listed", async () => {
    await setUp(false);
    process.env.DEMO_PREFILL = "true";
    const { props, html } = await renderPage();
    expect(options(html)).toEqual(["Choose a demo user", "Nurse manager"]);
    expect(inputValue(html, "email")).toBe(MANAGER.email);
    expect(html).toContain("Demo manager — credentials pre-filled");
    expect(props).not.toContain(JAMES.password);
  });

  it("on: an inactive account is not listed, and with none left there is no picker", async () => {
    const db = await setUp(true);
    process.env.DEMO_PREFILL = "true";
    db.update(schema.user)
      .set({ isActive: false })
      .where(eq(schema.user.email, OLIVIA.email))
      .run();
    expect((await renderPage()).html).not.toContain("Olivia");

    db.update(schema.user).set({ isActive: false }).run();
    const { props, html } = await renderPage();
    expect(html).not.toContain("<select");
    for (const secret of SECRETS) {
      expect(props).not.toContain(secret);
      expect(html).not.toContain(secret);
    }
  });

  it.each([
    ["true", "nurse_only", true],
    ["true", "all", false],
    ["true", undefined, false],
    [undefined, "nurse_only", false],
  ])(
    "AUTH_ENABLED %s, AUTH_SCOPE %s: link to the manager view shown: %s",
    async (enabled, scope, shown) => {
      await setUp(false);
      if (enabled) process.env.AUTH_ENABLED = enabled;
      if (scope) process.env.AUTH_SCOPE = scope;
      const { html } = await renderPage();
      const link =
        /<a[^>]*href="\/dashboard"[^>]*>Manager view \(no sign-in needed\)<\/a>/;
      expect(link.test(html)).toBe(shown);
      expect(html).toContain("Log in as manager");
    },
  );
});
