/**
 * "Today" on the lists a nurse sees is the hospital's date. At 7:30 pm on 4 March
 * in Texas a server on UTC is already in 5 March: tonight's open shift was gone
 * from the nurses' board, and tonight's shifts from the swap lists.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NURSE, request, useSwapDatabase } from "../helpers/swap-world";
import { day, fillWorld } from "../helpers/fill-world";

vi.setConfig({ testTimeout: 60_000 });
useSwapDatabase();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-03-05T01:30:00Z") });
});
afterEach(() => void vi.useRealTimers());

async function world() {
  const w = await fillWorld();
  for (const n of ["ann", "bea"]) w.person(n);
  return w;
}

describe("in the evening, on a server that is a day ahead", () => {
  it("the nurses' board still has tonight's open shift, and not yesterday's", async () => {
    const w = await world();
    w.vacate("approve", w.put("ann", day(4), "ms-night"));
    w.vacate("approve", w.put("ann", day(3), "ms-night"));
    const { GET } = await import("@/app/api/my/open-shifts/route");
    const res = await GET(
      request("GET", "/api/my/open-shifts", undefined, NURSE("bea")),
    );
    expect((await res.json()).map((s: { date: string }) => s.date)).toEqual([
      day(4),
    ]);
  });

  it("a colleague's shift tonight can still be asked for, up to 35 days ahead", async () => {
    const w = await world();
    // The April nights lie inside the schedule's dates, as real ones do.
    w.db.update(w.schema.schedule).set({ endDate: "2026-04-26" }).run();
    const mine = w.put("ann", day(20));
    for (const date of [day(3), day(4), "2026-04-08", "2026-04-09"])
      w.put("bea", date, "ms-night");
    const { GET } = await import("@/app/api/my/swap-options/route");
    const res = await GET(
      request(
        "GET",
        `/api/my/swap-options?assignmentId=${encodeURIComponent(mine)}`,
        undefined,
        NURSE("ann"),
      ),
    );
    const [bea] = await res.json();
    expect(bea.assignments.map((a: { date: string }) => a.date)).toEqual([
      day(4),
      "2026-04-08",
    ]);
  });

  it("the manager's swap window offers tonight's shift, and none given away", async () => {
    const w = await world();
    w.put("ann", day(3), "ms-night");
    w.put("ann", day(4), "ms-night");
    w.put("ann", day(6), "ms-night", { status: "swapped" });
    const { GET } = await import("@/app/api/assignments/route");
    const res = await GET(request("GET", "/api/assignments?staffId=ann"));
    expect((await res.json()).map((a: { date: string }) => a.date)).toEqual([
      day(4),
    ]);
  });
});
