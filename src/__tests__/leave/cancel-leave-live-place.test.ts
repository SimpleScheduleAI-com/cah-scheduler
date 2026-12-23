/**
 * Cancelling a leave asks who holds the nurse's place NOW. Who once covered it
 * is history: the replacement may have been removed, called out or swapped away
 * since. Real routes, scratch database.
 */
import { describe, it, expect, vi } from "vitest";
import { day } from "../helpers/fill-world";
import { leaveWorld, setUpLeaveDatabase } from "../helpers/leave-world";
import { request } from "../helpers/swap-world";

vi.setConfig({ testTimeout: 60_000 });
setUpLeaveDatabase();

/** The callout path (inside the 7-day threshold) and the open-shift path. */
const PATHS = [
  ["callout", day(5)],
  ["approve", day(20)],
] as const;
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

/** Away's shift, her approved leave, and Bea in her place. */
async function covered(
  path: (typeof PATHS)[number][0],
  date: string,
  status: "assigned" | "confirmed" | "flexed" = "assigned",
) {
  const w = await leaveWorld();
  for (const id of ["away", "bea", "cyd", "dan"]) w.person(id);
  const own = w.work("away", date, "ms", { status });
  const { shiftId } = w.assignmentRow(own);
  await w.approve(w.leave("away", date));
  const s = w.snapshot();
  const vacancy = path === "callout" ? s.callouts[0].id : s.openShifts[0].id;
  expect((await w.fillBy(path, vacancy, "bea")).status).toBe(200);

  const rowOf = (staffId: string) =>
    w
      .snapshot()
      .assignments.find((a) => a.shiftId === shiftId && a.staffId === staffId)!;
  const remove = async (staffId: string) => {
    const route = await import("@/app/api/schedules/[id]/assignments/route");
    const res = await route.DELETE(
      request(
        "DELETE",
        `/api/schedules/ms/assignments?assignmentId=${rowOf(staffId).id}&reason=Needed%20elsewhere`,
      ),
    );
    expect(res.status).toBe(200);
  };
  const approveSwap = async (id: string) => {
    const route = await import("@/app/api/swap-requests/[id]/route");
    const res = await route.PUT(
      request("PUT", `/api/swap-requests/${id}`, { status: "approved" }),
      ctx(id),
    );
    expect(res.status).toBe(200);
  };
  const cancel = () =>
    w.decide("leave", { status: "cancelled", cancelReason: "Trip off" });
  const working = () =>
    w
      .snapshot()
      .assignments.filter(
        (a) =>
          a.shiftId === shiftId &&
          !["called_out", "cancelled", "swapped"].includes(a.status),
      )
      .map((a) => a.staffId);
  const openRequests = () => {
    const now = w.snapshot();
    return [
      ...now.callouts.filter((c) => c.status === "open"),
      ...now.openShifts.filter((o) =>
        ["pending_approval", "approved", "no_candidates"].includes(o.status),
      ),
    ];
  };
  return {
    ...w,
    own,
    shiftId,
    vacancy,
    rowOf,
    remove,
    approveSwap,
    cancel,
    working,
    openRequests,
  };
}

describe.each(PATHS)("covered through %s, then", (path, date) => {
  it("the replacement is removed: she goes back", async () => {
    const w = await covered(path, date);
    await w.remove("bea");
    const res = await w.cancel();
    expect(res.status).toBe(200);
    expect(res.body.outcome.notPutBack).toEqual([]);
    expect(res.body.outcome.putBack).toHaveLength(1);
    expect(w.working()).toEqual(["away"]);
    expect(w.openRequests()).toEqual([]);
  });

  it("the replacement calls out: she goes back and that callout closes", async () => {
    const w = await covered(path, date);
    expect((await w.logCallout(w.rowOf("bea").id)).status).toBe(201);
    expect(w.openRequests()).toHaveLength(1);
    const res = await w.cancel();
    expect(res.body.outcome.putBack).toHaveLength(1);
    expect(w.working()).toEqual(["away"]);
    expect(w.openRequests()).toEqual([]);
    const { closeReasonOf } = await import("@/lib/callout/close-callout");
    const beas = w.snapshot().callouts.find((c) => c.staffId === "bea")!;
    expect(beas.status).toBe("unfilled_approved");
    // Bea did call out: the reason says who covers, not that it was withdrawn.
    expect(closeReasonOf(beas.escalationStepsTaken)).toBe(
      "away Test was put back on the shift",
    );
  });

  it("the replacement calls out and somebody covers that: she stays off", async () => {
    const w = await covered(path, date);
    const c = await w.logCallout(w.rowOf("bea").id);
    await w.fillBy("callout", c.body.callout.id, "cyd");
    const res = await w.cancel();
    expect(res.body.outcome).toMatchObject({
      putBack: [],
      notPutBack: [{ why: "covered by cyd Test", coverOpen: false }],
    });
    expect(w.working()).toEqual(["cyd"]);
  });

  it("the replacement swaps the shift: the colleague who took it stays", async () => {
    const w = await covered(path, date);
    const cyds = w.work("cyd", day(25));
    w.ask("s", [w.rowOf("bea").id, "bea"], [cyds, "cyd"]);
    await w.approveSwap("s");
    expect(w.working()).toEqual(["cyd"]);
    const res = await w.cancel();
    expect(res.body.outcome).toMatchObject({
      putBack: [],
      notPutBack: [{ why: "covered by cyd Test", coverOpen: false }],
    });
    expect(w.statusOf(w.own)).toBe("cancelled");
  });

  it("the replacement gives the shift away: she goes back, raised hands hear once", async () => {
    const w = await covered(path, date);
    w.ask("s", [w.rowOf("bea").id, "bea"]);
    await w.approveSwap("s");
    const posting = w
      .snapshot()
      .openShifts.find((o) => o.originalStaffId === "bea")!;
    w.db
      .insert(w.schema.openShiftInterest)
      .values({ openShiftId: posting.id, staffId: "dan" })
      .run();
    w.db.delete(w.schema.notification).run();
    const res = await w.cancel();
    expect(res.body.outcome.putBack).toHaveLength(1);
    expect(w.working()).toEqual(["away"]);
    expect(w.openRequests()).toEqual([]);
    expect(
      w.notes("open_shift_decided").filter((n) => n.staffId === "dan"),
    ).toHaveLength(1);
  });

  it("the replacement is removed and a rule keeps her off: the place is asked for again", async () => {
    const w = await covered(path, date);
    await w.remove("bea");
    // The night before: too little rest.
    w.put("away", day(Number(date.slice(-2)) - 1), "ms-night");
    const res = await w.cancel();
    expect(res.body.outcome).toMatchObject({
      putBack: [],
      notPutBack: [
        { why: expect.stringContaining("hours of rest"), coverOpen: true },
      ],
    });
    expect(w.working()).toEqual([]);
    expect(w.openRequests().map((r) => r.id)).toEqual([w.vacancy]);
    // Nobody is named on it any more, and it can be filled again.
    expect((await w.fillBy(path, w.vacancy, "cyd")).status).toBe(200);
    expect(w.working()).toEqual(["cyd"]);
  });

  it("the replacement calls out and a rule keeps her off: that callout stays open", async () => {
    const w = await covered(path, date);
    const c = await w.logCallout(w.rowOf("bea").id);
    w.put("away", day(Number(date.slice(-2)) - 1), "ms-night");
    const res = await w.cancel();
    expect(res.body.outcome.notPutBack).toMatchObject([{ coverOpen: true }]);
    expect(w.openRequests().map((r) => r.id)).toEqual([c.body.callout.id]);
  });

  it.each(["confirmed", "flexed"] as const)(
    "her %s shift comes back as it was",
    async (status) => {
      const w = await covered(path, date, status);
      await w.remove("bea");
      await w.cancel();
      expect(w.statusOf(w.own)).toBe(status);
    },
  );
});

describe("one shift with two places", () => {
  it("the replacement later covers somebody else's place: hers is empty", async () => {
    const date = day(5);
    const w = await covered("callout", date);
    w.db
      .update(w.schema.shift)
      .set({ requiredStaffCount: 2 })
      .where(w.eq(w.schema.shift.id, w.shiftId))
      .run();
    const dans = w.work("dan", date);
    await w.remove("bea");
    const c = await w.logCallout(dans);
    expect((await w.fillBy("callout", c.body.callout.id, "bea")).status).toBe(
      200,
    );
    const res = await w.cancel();
    expect(res.body.outcome.putBack).toHaveLength(1);
    expect(w.working().sort()).toEqual(["away", "bea"]);
  });
});

describe("a callout logged by mistake", () => {
  it("looks at who holds the place now, too", async () => {
    const w = await leaveWorld();
    for (const id of ["away", "bea"]) w.person(id);
    const own = w.work("away", day(20), "ms", { status: "flexed" });
    const { shiftId } = w.assignmentRow(own);
    const c = await w.logCallout(own);
    // Also posted as an open shift, filled by Bea, who was then taken off.
    const o = w.db
      .insert(w.schema.openShift)
      .values({
        shiftId,
        originalStaffId: "away",
        originalAssignmentId: own,
        reason: "callout",
        status: "pending_approval",
      })
      .returning()
      .get();
    expect((await w.fillBy("approve", o.id, "bea")).status).toBe(200);
    const close = () =>
      w.putCallout(c.body.callout.id, {
        status: "unfilled_approved",
        closeReason: "Logged by mistake",
      });
    expect((await close()).status).toBe(409);
    const route = await import("@/app/api/schedules/[id]/assignments/route");
    const bea = w.snapshot().assignments.find((a) => a.staffId === "bea")!;
    await route.DELETE(
      request(
        "DELETE",
        `/api/schedules/ms/assignments?assignmentId=${bea.id}&reason=x`,
      ),
    );
    expect((await close()).status).toBe(200);
    expect(w.statusOf(own)).toBe("flexed");
  });
});
