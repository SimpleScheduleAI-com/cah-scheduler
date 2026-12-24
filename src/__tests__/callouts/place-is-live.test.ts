/**
 * "Open" and "Nobody is assigned" are said of the place as it is now (1.37.0).
 * The final walk through the app met a leader page with "Still open: none" while
 * a callout's replacement had left and the place was empty, and a To do line
 * "Nobody is assigned yet" after the manager had added a nurse by hand. Real
 * routes, scratch database.
 */
import { describe, expect, it, vi } from "vitest";
import { day } from "../helpers/fill-world";
import { leaveWorld, setUpLeaveDatabase } from "../helpers/leave-world";
import { request } from "../helpers/swap-world";

vi.setConfig({ testTimeout: 60_000 });
setUpLeaveDatabase();

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

/** Away called out of a shift that needs one nurse. */
async function world(date = day(12)) {
  const w = await leaveWorld();
  for (const id of ["away", "bea", "cyd", "dan"]) w.person(id);
  // Somebody else works another day, so the schedule is not an empty one.
  w.work("dan", day(25));
  const own = w.work("away", date);
  const { shiftId } = w.assignmentRow(own);
  const logged = await w.logCallout(own);
  const calloutId: string = logged.body.callout.id;
  const hand = await import("@/app/api/schedules/[id]/assignments/route");
  return {
    ...w,
    calloutId,
    add: async (staffId: string) =>
      (
        await hand.POST(
          request("POST", "/api/schedules/ms/assignments", {
            shiftId,
            staffId,
            reason: "Extra hands",
          }),
          ctx("ms"),
        )
      ).status,
    remove: async (staffId: string) => {
      const row = w
        .snapshot()
        .assignments.find(
          (a) => a.shiftId === shiftId && a.staffId === staffId,
        )!;
      const res = await hand.DELETE(
        request(
          "DELETE",
          `/api/schedules/ms/assignments?assignmentId=${row.id}&reason=Needed%20elsewhere`,
        ),
      );
      expect(res.status).toBe(200);
    },
    /** What each page says about callouts. */
    read: async () => {
      const queue = await import("@/app/api/queue/route");
      const leader = await import("@/app/api/leader/route");
      const menu = await import("@/app/api/notifications/route");
      const callouts = await import("@/app/api/callouts/route");
      const { calloutCounts } = await import("@/lib/callout/callout-counts");
      const q = await (await queue.GET()).json();
      const all = [...q.toDo, ...q.waiting, ...q.over];
      const summary = await (
        await leader.GET(request("GET", "/api/leader"))
      ).json();
      return {
        lines: all.filter((l: { kind: string }) => l.kind === "callout") as {
          what: string;
          href: string;
        }[],
        gaps: all.filter(
          (l: { kind: string; shiftId: string }) =>
            l.kind === "gap" && l.shiftId === shiftId,
        ),
        leader: summary.units[0].figures.callouts,
        menu: (await (await menu.GET()).json()).openCallouts,
        page: calloutCounts(await (await callouts.GET()).json()).stillOpen,
      };
    },
  };
}

describe("a callout whose replacement left", () => {
  it("is open again on every page while the place is empty", async () => {
    const w = await world();
    expect((await w.fillBy("callout", w.calloutId, "bea")).status).toBe(200);
    expect(await w.read()).toMatchObject({
      lines: [],
      leader: { byStaff: 1, stillOpen: 0 },
      menu: 0,
      page: 0,
    });
    await w.remove("bea");
    const now = await w.read();
    expect(now).toMatchObject({
      leader: { total: 1, byStaff: 0, notFilled: 0, stillOpen: 1 },
      menu: 1,
      page: 1,
      // One line for the place, not two.
      gaps: [],
    });
    expect(now.lines).toHaveLength(1);
    expect(now.lines[0]).toMatchObject({
      what: "away Test called out (sick). bea Test no longer works this shift and nobody took it over.",
      href: "/schedule/ms",
    });
  });

  it("is not open once somebody was added by hand", async () => {
    const w = await world();
    await w.fillBy("callout", w.calloutId, "bea");
    await w.remove("bea");
    expect(await w.add("cyd")).toBe(201);
    expect(await w.read()).toMatchObject({
      lines: [],
      leader: { notFilled: 1, stillOpen: 0 },
      menu: 0,
      page: 0,
    });
  });

  it("who called out too counts once: the new callout is the open one", async () => {
    const w = await world();
    await w.fillBy("callout", w.calloutId, "bea");
    const row = w.snapshot().assignments.find((a) => a.staffId === "bea")!;
    expect((await w.logCallout(row.id)).status).toBe(201);
    expect(await w.read()).toMatchObject({
      lines: [{ href: "/callouts" }],
      leader: { total: 2, stillOpen: 1, notFilled: 1 },
      menu: 1,
      page: 1,
    });
  });
});

describe("an open request after a nurse was added by hand", () => {
  it("says who was added and how to close the callout", async () => {
    const w = await world();
    expect((await w.read()).lines[0].what).toBe(
      "away Test called out (sick). Nobody is assigned yet.",
    );
    expect(await w.add("cyd")).toBe(201);
    const { lines, menu, leader } = await w.read();
    expect(lines.map((l) => l.what)).toEqual([
      'away Test called out (sick). cyd Test was added to this shift by hand. If that covers it, close the callout with "Close without a replacement".',
    ]);
    // The manager still has it to close, on every page.
    expect([menu, leader.stillOpen]).toEqual([1, 1]);
  });

  it("says it of an open shift too", async () => {
    const w = await leaveWorld();
    for (const id of ["away", "cyd"]) w.person(id);
    const own = w.work("away", day(20));
    const { shiftId } = w.assignmentRow(own);
    await w.approve(w.leave("away", day(20)));
    const hand = await import("@/app/api/schedules/[id]/assignments/route");
    await hand.POST(
      request("POST", "/api/schedules/ms/assignments", {
        shiftId,
        staffId: "cyd",
        reason: "Extra hands",
      }),
      ctx("ms"),
    );
    const queue = await import("@/app/api/queue/route");
    const { toDo } = await (await queue.GET()).json();
    const line = toDo.find((l: { kind: string }) => l.kind === "open_shift");
    expect(line.what).toContain(
      'cyd Test was added to this shift by hand. If that covers it, cancel the request with "Cancel request".',
    );
    expect(line.what).not.toContain("nobody has raised a hand");
  });
});
