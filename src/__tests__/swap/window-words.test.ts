/**
 * What the manager's swap window says (1.37.0): what happens after the request is
 * saved, also for a nurse who cannot sign in, and which shifts are of a draft.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  denySwapText,
  swapNextSteps,
  swapShiftLabel,
  type SwapNurse,
} from "@/lib/swap/window-words";
import {
  NURSE,
  request,
  swapWorld,
  useSwapDatabase,
} from "../helpers/swap-world";

vi.setConfig({ testTimeout: 60_000 });
useSwapDatabase();

const nurse = (name: string, canSignIn = true) => ({ name, canSignIn });

describe("what happens next", () => {
  it("both are asked, and it comes to the manager when both agreed", () => {
    expect(
      swapNextSteps({
        nurses: [nurse("Ann Lee"), nurse("Bea Cruz")],
        bothAgreed: false,
      }),
    ).toEqual([
      "Both nurses are asked to confirm on their phones. It comes to you for approval when both have agreed.",
    ]);
  });

  it("a nurse with no sign-in is not asked: the manager records the yes", () => {
    const [ask, record] = swapNextSteps({
      nurses: [nurse("Ann Lee"), nurse("Bea Cruz", false)],
      bothAgreed: false,
    });
    expect(ask).toBe(
      "Ann Lee is asked to confirm on the phone. It comes to you for approval when both have agreed.",
    );
    expect(record).toBe(
      'Bea Cruz has no sign-in to this app, so nobody asks them and the request waits. When they tell you yes, open "Review" on the request and choose "Record that Bea Cruz agreed".',
    );
    const none = swapNextSteps({
      nurses: [nurse("Ann Lee", false), nurse("Bea Cruz", false)],
      bothAgreed: false,
    });
    expect(none[0]).toBe("It comes to you for approval when both have agreed.");
    expect(none).toHaveLength(3);
  });

  it("with both agreed it is ready at once, and who hears of it", () => {
    expect(
      swapNextSteps({
        nurses: [nurse("Ann Lee"), nurse("Bea Cruz", false)],
        bothAgreed: true,
      }),
    ).toEqual([
      "The request is ready for your approval as soon as you save it. Both nurses get a message that you recorded their agreement.",
      "Bea Cruz has no sign-in to this app and will not see the message: tell them yourself.",
    ]);
  });

  it("the server says who has no sign-in", async () => {
    const w = await swapWorld();
    for (const id of ["ann", "bea", "cat"]) w.person(id);
    const own = w.give("ann", "2027-03-01");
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
    const route = await import("@/app/api/swap-colleagues/route");
    const body = await (
      await route.GET(
        request("GET", `/api/swap-colleagues?assignmentId=${own}`),
      )
    ).json();
    expect(body.canSignIn).toEqual(["ann"]);
  });
});

describe("a shift in the window's lists", () => {
  const shift = {
    date: "2027-01-08",
    shiftName: "Day Shift",
    startTime: "07:00",
    endTime: "19:00",
    scheduleName: "ICU Jan",
    scheduleStatus: "published",
  };

  it("names the schedule and says draft when it is one", async () => {
    expect(swapShiftLabel(shift)).toBe("Fri, Jan 8 — Day Shift (07:00–19:00)");
    expect(swapShiftLabel({ ...shift, scheduleStatus: "draft" })).toBe(
      "Fri, Jan 8 — Day Shift (07:00–19:00), ICU Jan, draft",
    );
  });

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
