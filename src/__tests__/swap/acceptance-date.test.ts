/**
 * The note a colleague's acceptance leaves for the manager carries the date at
 * the hospital: on the server's UTC clock an evening in Texas is already
 * tomorrow.
 */
import { afterEach, describe, it, expect, vi } from "vitest";
import { NURSE, request, useSwapDatabase } from "../helpers/swap-world";
import { day, fillWorld } from "../helpers/fill-world";

vi.setConfig({ testTimeout: 60_000 });
useSwapDatabase();
afterEach(() => vi.useRealTimers());

describe("a colleague accepts a swap in the evening", () => {
  it("the note has today's date at the hospital", async () => {
    const w = await fillWorld();
    w.person("ann");
    w.person("bea");
    w.unanswered(
      "s",
      [w.put("ann", day(3)), "ann"],
      [w.put("bea", day(5)), "bea"],
    );
    // 8:30 pm on March 1 in Texas.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-03-02T02:30Z") });
    const { PUT } = await import("@/app/api/swap-requests/[id]/route");
    const res = await PUT(
      request(
        "PUT",
        "/api/swap-requests/s",
        { action: "accept" },
        NURSE("bea"),
      ),
      { params: Promise.resolve({ id: "s" }) },
    );
    expect(res.status).toBe(200);
    expect(w.swapRow("s").validationNotes).toBe(
      "Accepted by target nurse bea Test on 2026-03-01",
    );
  });
});
