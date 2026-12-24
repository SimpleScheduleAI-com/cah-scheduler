/**
 * What the manager's Deny window says (1.37.0), also for a nurse who cannot sign
 * in, and what it reads that from.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { denySwapText, type SwapNurse } from "@/lib/swap/window-words";
import {
  NURSE,
  request,
  swapWorld,
  useSwapDatabase,
} from "../helpers/swap-world";

vi.setConfig({ testTimeout: 60_000 });
useSwapDatabase();

const nurse = (name: string, canSignIn = true) => ({ name, canSignIn });

describe("who has no sign-in", () => {
  it("the list of requests says it, to the manager", async () => {
    const w = await swapWorld();
    for (const id of ["ann", "bea"]) w.person(id);
    w.ask(
      "s",
      [w.give("ann", "2027-03-01"), "ann"],
      [w.give("bea", "2027-03-03"), "bea"],
    );
    w.db
      .insert(w.schema.user)
      .values([
        {
          id: "u-ann",
          email: "ann@test",
          role: "nurse",
          staffId: "ann",
          passwordHash: "x",
        },
        {
          id: "u-bea",
          email: "bea@test",
          role: "nurse",
          staffId: "bea",
          passwordHash: "x",
          isActive: false,
        },
      ])
      .run();
    const route = await import("@/app/api/swap-requests/route");
    const rows = async (headers = {}) =>
      (
        await route.GET(
          request("GET", "/api/swap-requests", undefined, headers),
        )
      ).json();
    expect((await rows())[0].noSignIn).toEqual(["bea"]);
    expect((await rows(NURSE("ann")))[0]).not.toHaveProperty("noSignIn");
  });
});

describe("a nurse's coming shifts", () => {
  it("the list of shifts carries the schedule's status", async () => {
    const w = await swapWorld();
    w.person("ann");
    w.give("ann", "2027-03-01");
    w.db
      .update(w.schema.schedule)
      .set({ status: "draft", startDate: "2027-03-01", endDate: "2027-03-28" })
      .where(w.eq(w.schema.schedule.id, "ms"))
      .run();
    const route = await import("@/app/api/assignments/route");
    const rows = await (
      await route.GET(request("GET", "/api/assignments?staffId=ann"))
    ).json();
    expect(rows).toMatchObject([{ scheduleStatus: "draft" }]);
  });
});

describe("denying a swap", () => {
  it("asks first, and says who is told", async () => {
    const says = (requester: SwapNurse, colleague: SwapNurse | null) =>
      denySwapText({ requester, colleague });
    expect(says(nurse("Ann Lee"), nurse("Bea Cruz"))).toBe(
      "Ann Lee and Bea Cruz keep their shifts, and both are told in the app, with your reason if you give one. This cannot be undone.",
    );
    expect(says(nurse("Ann Lee"), null)).toBe(
      "Ann Lee keeps the shift, and is told in the app, with your reason if you give one. This cannot be undone.",
    );
    expect(says(nurse("Ann Lee"), nurse("Bea Cruz", false))).toBe(
      "Ann Lee and Bea Cruz keep their shifts, and Ann Lee is told in the app, with your reason if you give one. Bea Cruz has no sign-in: tell them yourself. This cannot be undone.",
    );
    expect(says(nurse("Ann Lee", false), null)).toBe(
      "Ann Lee keeps the shift. Ann Lee has no sign-in: tell them yourself. This cannot be undone.",
    );
    // The table's Deny opens the window; only its button sends anything.
    const { DenySwapForm } =
      await import("@/components/swaps/deny-swap-dialog");
    const html = renderToStaticMarkup(
      createElement(DenySwapForm, {
        requester: nurse("Ann Lee"),
        colleague: null,
        saving: false,
        error: null,
        onCancel: () => {},
        onConfirm: () => {},
      }),
    );
    expect(html).toContain("Reason (optional)");
    expect(html).toContain("Confirm Denial");
  });

  it("both nurses read the reason", async () => {
    const w = await swapWorld();
    for (const id of ["ann", "bea"]) w.person(id);
    w.ask(
      "s",
      [w.give("ann", "2027-03-01"), "ann"],
      [w.give("bea", "2027-03-03"), "bea"],
    );
    const route = await import("@/app/api/swap-requests/[id]/route");
    const deny = (body: object, headers = {}) =>
      route.PUT(request("PUT", "/api/swap-requests/s", body, headers), {
        params: Promise.resolve({ id: "s" }),
      });
    expect(
      (await deny({ status: "denied", denialReason: "x" }, NURSE("ann")))
        .status,
    ).not.toBe(200);
    const res = await deny({
      status: "denied",
      denialReason: " Too few senior nurses that day ",
    });
    expect(res.status).toBe(200);
    expect(
      w
        .everything()
        .notifications.filter((n) => n.type === "swap_decided")
        .map((n) => [n.staffId, n.body])
        .sort(),
    ).toEqual(
      ["ann", "bea"].map((id) => [
        id,
        "Your manager denied the shift swap. Reason: Too few senior nurses that day",
      ]),
    );
  });
});
