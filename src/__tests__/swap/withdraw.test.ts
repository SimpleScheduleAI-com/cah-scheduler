/**
 * A nurse takes back her own swap request (browser re-test of 1.32.11, S7). A swap
 * happens only when both nurses agree (founder, 2026-12-23); she agreed by asking,
 * so until the manager decides she can stop agreeing. Real routes, scratch database.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { canWithdraw, swapStanding } from "@/lib/swap/swap-agreement";
import { WithdrawRequest } from "@/components/swaps/withdraw-request";
import { useSwapClock } from "../helpers/swap-flow";
import {
  NURSE,
  request,
  swapWorld,
  useSwapDatabase,
} from "../helpers/swap-world";

vi.setConfig({ testTimeout: 60_000 });
useSwapDatabase();
// The shifts are in March 2026: a swap of one that is over is refused (1.37.3).
useSwapClock();

const REASON = "ann Test withdrew the request";

async function world() {
  const w = await swapWorld();
  for (const id of ["ann", "bea", "cat"]) w.person(id);
  const anns = w.give("ann", "2026-03-10");
  const beas = w.give("bea", "2026-03-12");
  const withdraw = (id: string, who = "ann") =>
    w.decide(id, { action: "withdraw" }, NURSE(who));
  const told = () =>
    w.everything().notifications.map((n) => `${n.staffId}: ${n.title}`);
  return { ...w, anns, beas, withdraw, told };
}

describe("the nurse who asked withdraws her request", () => {
  it.each([
    ["her colleague has not answered", null],
    ["both agreed", "Accepted by target nurse bea Test on 2026-03-01"],
  ])("closes it while %s; the colleague is told once", async (_n, notes) => {
    const w = await world();
    w.ask("s", [w.anns, "ann"], [w.beas, "bea"], "pending", notes);
    const before = w.everything();

    const res = await w.withdraw("s");
    expect(res.status).toBe(200);
    expect(w.swapRow("s")).toMatchObject({
      status: "cancelled",
      denialReason: REASON,
      validationNotes: notes,
    });
    expect(w.everything().assignments).toEqual(before.assignments);
    expect(w.auditOf("s")).toHaveLength(1);
    expect(w.auditOf("s")[0]).toMatchObject({
      action: "updated",
      description: `Swap request closed: ${REASON}`,
      performedBy: "ann Test",
    });
    expect(w.told()).toEqual(["bea: Swap request closed"]);
    expect(w.everything().notifications[0].body).toContain(REASON);

    // Final: not a second time, and the manager cannot approve it.
    const after = w.everything();
    for (const again of [await w.withdraw("s"), await w.approve("s")]) {
      expect(again.status).toBe(409);
      expect(again.body.error).toMatch(/already/);
    }
    expect(w.everything()).toEqual(after);
  });

  it("an open request: nobody else is told", async () => {
    const w = await world();
    w.ask("s", [w.anns, "ann"]);
    expect((await w.withdraw("s")).status).toBe(200);
    expect(w.swapRow("s")).toMatchObject({
      status: "cancelled",
      denialReason: REASON,
    });
    expect(w.told()).toEqual([]);
    expect(w.everything().openShifts).toEqual([]);
  });

  it.each(["approved", "denied"] as const)(
    "a request already %s stays as it is (409)",
    async (status) => {
      const w = await world();
      w.ask("s", [w.anns, "ann"], [w.beas, "bea"], status);
      const before = w.everything();
      const res = await w.withdraw("s");
      expect(res.status).toBe(409);
      expect(res.body.error).toContain(`already ${status}`);
      expect(w.everything()).toEqual(before);
    },
  );

  it.each(["bea", "cat"])("%s cannot withdraw it (403)", async (who) => {
    const w = await world();
    w.ask("s", [w.anns, "ann"], [w.beas, "bea"]);
    const before = w.everything();
    expect((await w.withdraw("s", who)).status).toBe(403);
    expect(w.everything()).toEqual(before);
  });

  it("she can ask for the same swap again", async () => {
    const w = await world();
    w.ask("s", [w.anns, "ann"], [w.beas, "bea"]);
    await w.withdraw("s");
    const again = await w.create(
      {
        requestingAssignmentId: w.anns,
        targetStaffId: "bea",
        targetAssignmentId: w.beas,
      },
      NURSE("ann"),
    );
    expect(again.status).toBe(201);
  });
});

describe("what the pages show", () => {
  const ann = { firstName: "Ann", lastName: "Lee" };
  const base = {
    requestingStaffId: "ann",
    targetStaffId: "bea" as string | null,
    targetAssignmentId: "x" as string | null,
    validationNotes: null as string | null,
    denialReason: null as string | null,
    status: "pending" as "pending" | "approved" | "denied" | "cancelled",
    requestor: ann,
    target: { firstName: "Bea", lastName: "Hill" },
  };

  it("Withdraw is offered to the nurse who asked, while it waits", () => {
    expect(canWithdraw(base, "ann")).toBe(true);
    const open = { ...base, targetStaffId: null, targetAssignmentId: null };
    expect(canWithdraw(open, "ann")).toBe(true);
    expect(canWithdraw(base, "bea")).toBe(false);
    for (const status of ["approved", "denied", "cancelled"] as const)
      expect(canWithdraw({ ...base, status }, "ann")).toBe(false);
  });

  it("both pages name who withdrew", () => {
    const closed = {
      ...base,
      status: "cancelled" as const,
      denialReason: "Ann Lee withdrew the request",
    };
    for (const reader of ["manager", "nurse"] as const)
      expect(swapStanding(closed, reader).text).toBe(
        "Ann Lee withdrew the request",
      );
    expect(
      swapStanding({ ...closed, denialReason: null }, "manager").text,
    ).toBe("Cancelled");
  });

  it("asks once more before it withdraws", () => {
    const html = (confirming: boolean, saving = false) =>
      renderToStaticMarkup(
        createElement(WithdrawRequest, {
          colleague: "Bea Hill",
          confirming,
          saving,
          onAsk: () => {},
          onCancel: () => {},
          onConfirm: () => {},
        }),
      );
    expect(html(false)).toContain("Withdraw request");
    expect(html(false)).not.toContain("Yes, withdraw");
    expect(html(true)).toContain("Yes, withdraw");
    expect(html(true)).toContain("Keep request");
    expect(html(true)).toContain("Bea Hill will be told");
    expect(html(true, true)).toContain("disabled");
  });
});

it("the list gives the kind of each shift, for the nurse's cards", async () => {
  const w = await world();
  w.ask("s", [w.anns, "ann"], [w.beas, "bea"]);
  const { GET } = await import("@/app/api/swap-requests/route");
  const [row] = await (
    await GET(request("GET", "/api/swap-requests", undefined, NURSE("ann")))
  ).json();
  expect(row).toMatchObject({
    requestorShiftType: "day",
    targetShiftType: "day",
  });
});
