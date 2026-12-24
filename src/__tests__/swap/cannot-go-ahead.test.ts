/**
 * A waiting swap that can no longer go ahead does not look live (browser test of
 * 1.37.3): the row still said "ready for your decision" with Approve, the nurse
 * still had Accept, and To do counted it when only the second nurse's shift was
 * replaced. James works Mar 3, Olivia Mar 5. Real routes, scratch database, the
 * real pages in the page harness.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ManagerQueue } from "@/lib/queue/queue-line";
import { SwapTable, type SwapRow } from "@/components/swaps/swap-table";
import { RowActions } from "@/components/ui/row-actions";
import MySwapsPage from "@/app/my/swaps/page";
import SwapsPage from "@/app/swaps/page";
import { day } from "../helpers/fill-world";
import { mount, open, type Element } from "../helpers/page-harness";
import { swapFlow, useSwapClock, type SwapFlow } from "../helpers/swap-flow";
import { NURSE, request, useSwapDatabase } from "../helpers/swap-world";

const session = vi.hoisted(() => ({ staffId: "james" }));
vi.mock("@/lib/auth/use-session", () => ({
  useSession: () => ({ user: session, loading: false }),
}));
vi.mock("@/components/ui/toast", () => ({
  useToast: () => ({ addToast: () => {} }),
}));
vi.mock("@/lib/onboarding/use-onboarding", () => ({
  useOnboarding: () => ({ practice: null }),
}));
vi.mock("@/lib/use-auto-refresh", () => ({ useAutoRefresh: () => {} }));

vi.setConfig({ testTimeout: 60_000 });
useSwapDatabase();
useSwapClock();

const set = (w: SwapFlow, id: string, over: object) =>
  w.db
    .update(w.schema.assignment)
    .set(over)
    .where(w.eq(w.schema.assignment.id, id))
    .run();

const list = async (headers: Record<string, string> = {}) =>
  (await (
    await (
      await import("@/app/api/swap-requests/route")
    ).GET(request("GET", "/api/swap-requests", undefined, headers))
  ).json()) as (SwapRow & { stopped: string | null })[];

/** The numbers on the dashboard, in the menu and on To do. */
async function counts() {
  const queue = (await (
    await (await import("@/app/api/queue/route")).GET()
  ).json()) as ManagerQueue;
  const badges = await (
    await (await import("@/app/api/notifications/route")).GET()
  ).json();
  const dashboard = await (
    await (await import("@/app/api/dashboard/route")).GET()
  ).json();
  const swaps = (group: "toDo" | "waiting") =>
    queue[group].filter((l) => l.kind === "swap").length;
  return {
    toDo: swaps("toDo"),
    waiting: swaps("waiting"),
    menu: badges.pendingSwapsCount as number,
    dashboard: dashboard.pendingSwapsCount as number,
  };
}
const NONE = { toDo: 0, waiting: 0, menu: 0, dashboard: 0 };

/** A page of the app, its reads answered by the real route as this reader. */
async function page(who: "manager" | "james" | "olivia") {
  session.staffId = who;
  const headers = who === "manager" ? {} : NURSE(who);
  vi.stubGlobal("window", { dispatchEvent: () => true });
  vi.stubGlobal("fetch", async (url: string) =>
    Response.json(
      url.startsWith("/api/swap-requests") ? await list(headers) : [],
    ),
  );
  const p = mount(who === "manager" ? SwapsPage : MySwapsPage);
  await p.settle();
  return p;
}

/** What she reads, the lines about the two shifts included. */
const readsOn = async (who: "james" | "olivia") => {
  const p = await page(who);
  const inner = p
    .all()
    .filter((e) => (e.type as { name?: string }).name === "SwapToAnswer")
    .map((e: Element) => open(e).text());
  return [p.text(), ...inner].join(" ");
};

const REPLACED = /is in a schedule that was archived or replaced by another/;
/** What happens under the request, the shift it is about, and the reason shown. */
const STOPS: Record<string, [(w: SwapFlow) => void, RegExp]> = {
  "both shifts are in a replaced schedule": [
    (w) => w.supersede(),
    new RegExp(`^The shift on Tue, Mar 3 ${REPLACED.source}`),
  ],
  "only the second nurse's date is replaced": [
    (w) => w.supersede("ms", day(5)),
    new RegExp(`^The shift on Thu, Mar 5 ${REPLACED.source}`),
  ],
  "only the first nurse's date is replaced": [
    (w) => w.supersede("ms", day(2), day(4)),
    new RegExp(`^The shift on Tue, Mar 3 ${REPLACED.source}`),
  ],
  "the schedule is archived": [(w) => w.archive(), REPLACED],
  "the first shift has started": [
    () => vi.setSystemTime(new Date("2026-03-03T13:00:00Z")),
    /^The shift on Tue, Mar 3 has already started\.$/,
  ],
  "the first shift is over": [
    () => vi.setSystemTime(new Date("2026-03-04T18:00:00Z")),
    /^The shift on Tue, Mar 3 is already over\.$/,
  ],
  "the second shift was called out": [
    (w) => set(w, w.theirs, { status: "called_out" }),
    /^The shift on Thu, Mar 5 is no longer active for olivia Test\.$/,
  ],
  "the second shift is another nurse's": [
    (w) => set(w, w.theirs, { staffId: "extra" }),
    /^The shift on Thu, Mar 5 is no longer assigned to olivia Test\.$/,
  ],
};

describe.each(Object.entries(STOPS))("%s", (_, [stop, why]) => {
  it.each(["asked", "agreed"] as const)(
    "a request that both nurses have %s: no count holds it",
    async (how) => {
      const w = await swapFlow();
      await w[how]();
      const live = await counts();
      expect(live).toEqual(
        how === "agreed"
          ? { toDo: 1, waiting: 0, menu: 1, dashboard: 1 }
          : { toDo: 0, waiting: 1, menu: 0, dashboard: 0 },
      );
      stop(w);
      expect(await counts()).toEqual(NONE);
      const p = await page("manager");
      expect(p.text()).toContain(
        "0 ready for your decision, 0 waiting for a nurse to agree",
      );
    },
  );

  it("the manager's row says why and has no Approve; Deny stays and works", async () => {
    const w = await swapFlow();
    const id = await w.agreed();
    stop(w);
    const [row] = await list();
    expect(row.stopped).toMatch(why);
    const p = await page("manager");
    const table = p.get(SwapTable);
    const html = renderToStaticMarkup(
      createElement(SwapTable, table.props as never),
    );
    expect(html).toContain("Cannot go ahead");
    expect(html).toContain(row.stopped);
    expect(html).not.toMatch(/Approve|Review|ready for your decision/);
    const actions = open(table).get(RowActions).props as {
      primary?: object;
      more: { label: string }[];
    };
    expect(actions.primary).toBeUndefined();
    expect(actions.more.map((m) => m.label)).toEqual(["Deny"]);
    expect((await w.deny(id)).status).toBe(200);
    expect((await list())[0].stopped).toBeNull();
  });

  it.each(["asked", "agreed"] as const)(
    "both nurses %s: the colleague has nothing to press, the asker can withdraw",
    async (how) => {
      const w = await swapFlow();
      const id = await w[how]();
      const live = (await page("olivia")).text();
      expect(live).toContain(how === "asked" ? "Accept" : "Decline after all");
      stop(w);
      const hers = (await page("olivia")).text();
      expect(hers).toContain("Cannot go ahead");
      expect(hers).toMatch(new RegExp(why.source.replace(/[$^]/g, "")));
      expect(hers).not.toMatch(/Accept|Decline|Waiting for/);
      const p = await page("james");
      expect(p.text()).toContain("Cannot go ahead");
      expect(p.text()).toMatch(new RegExp(why.source.replace(/[$^]/g, "")));
      expect(p.text()).not.toMatch(/Waiting for|Both agreed/);
      expect(
        p
          .all()
          .some(
            (e) => (e.type as { name?: string }).name === "WithdrawRequest",
          ),
      ).toBe(true);
      expect(
        (await w.decide(id, { action: "withdraw" }, NURSE("james"))).status,
      ).toBe(200);
    },
  );
});

it("an open request in a replaced schedule is stopped too", async () => {
  const w = await swapFlow();
  await w.askAs(NURSE("james"), {
    targetStaffId: null,
    targetAssignmentId: null,
  });
  expect((await counts()).menu).toBe(1);
  w.supersede();
  expect(await counts()).toEqual(NONE);
  expect((await list())[0].stopped).toMatch(REPLACED);
});

it("one the manager entered: neither nurse is asked any more", async () => {
  const w = await swapFlow();
  await w.askAs({}, { bothAgreed: false });
  expect((await page("james")).text()).toContain("Accept");
  w.supersede();
  for (const who of ["james", "olivia"] as const)
    expect((await page(who)).text()).not.toMatch(/Accept|Decline/);
});

it("a swap that can go ahead, and a decided one, are not stopped", async () => {
  const w = await swapFlow();
  const id = await w.agreed();
  expect((await list())[0].stopped).toBeNull();
  await w.approve(id);
  w.archive();
  expect((await list())[0].stopped).toBeNull();
});

it("the schedules are read once for the list, not for each row", async () => {
  const w = await swapFlow();
  await w.agreed();
  const reads = vi.spyOn(w.db, "select");
  await list();
  const one = reads.mock.calls.length;
  for (let i = 0; i < 5; i++)
    w.ask(`more-${i}`, [w.mine, "james"], [w.theirs, "olivia"]);
  reads.mockClear();
  expect(await list()).toHaveLength(6);
  expect(reads.mock.calls.length).toBe(one);
});

describe("what a nurse reads on her own page", () => {
  it("a shift in a draft is named as one, posted ones are not", async () => {
    const w = await swapFlow();
    await w.asked();
    const label = "draft, not yet posted";
    for (const who of ["james", "olivia"] as const)
      expect(await readsOn(who)).not.toContain(label);
    w.db
      .update(w.schema.schedule)
      .set({ status: "draft", publishedAt: null })
      .where(w.eq(w.schema.schedule.id, "ms"))
      .run();
    for (const who of ["james", "olivia"] as const) {
      const text = await readsOn(who);
      expect(text).toContain("Tue, Mar 3 · Day (draft, not yet posted)");
      expect(text).toContain("Thu, Mar 5 · Day (draft, not yet posted)");
      expect(text).not.toContain("Cannot go ahead");
    }
  });

  it("she withdrew it: 'You', and her name for the manager", async () => {
    const w = await swapFlow();
    const id = await w.asked();
    await w.decide(id, { action: "withdraw" }, NURSE("james"));
    const text = (await page("james")).text();
    expect(text).toContain("You withdrew the request");
    expect(text).not.toContain("james Test withdrew");
    const [row] = await list();
    expect(
      renderToStaticMarkup(
        createElement(SwapTable, {
          rows: [row],
          saving: false,
          onReview: () => {},
          onDeny: () => {},
        }),
      ),
    ).toContain("james Test withdrew the request");
  });

  it("she declined one the manager entered with her first: 'You declined'", async () => {
    const w = await swapFlow();
    const { body } = await w.askAs({}, { bothAgreed: false });
    await w.answer(body.id, "james", "decline");
    const text = (await page("james")).text();
    expect(text).toContain("You declined");
    expect(text).not.toContain("james Test declined");
  });
});
