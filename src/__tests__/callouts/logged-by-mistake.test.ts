/**
 * Closing a callout as "Logged by mistake" (founder, 2026-12-23): the nurse is
 * back on her shift when nobody has taken her place; otherwise nothing changes
 * and the manager is told why. Real routes, scratch database.
 */
import { describe, it, expect, vi } from "vitest";
import { day } from "../helpers/fill-world";
import { leaveWorld, setUpLeaveDatabase } from "../helpers/leave-world";
import {
  LOGGED_BY_MISTAKE,
  isLoggedByMistake,
} from "@/lib/callout/close-callout";

vi.setConfig({ testTimeout: 60_000 });
setUpLeaveDatabase();

const D = day(4);

async function world(
  over: Parameters<Awaited<ReturnType<typeof leaveWorld>>["put"]>[3] = {},
) {
  const w = await leaveWorld();
  for (const id of ["out", "ann", "bea"]) w.person(id);
  const own = w.put("out", D, "ms-day", over);
  const { shiftId } = w.assignmentRow(own);
  const log = async () => (await w.logCallout(own)).body.callout.id as string;
  const close = (id: string, closeReason: string = LOGGED_BY_MISTAKE) =>
    w.putCallout(id, { status: "unfilled_approved", closeReason });
  const addByHand = async (staffId: string) => {
    const route = await import("@/app/api/schedules/[id]/assignments/route");
    const { request } = await import("../helpers/swap-world");
    const res = await route.POST(
      request("POST", "/api/schedules/ms/assignments", {
        shiftId,
        staffId,
        reason: "Covering",
      }),
      { params: Promise.resolve({ id: "ms" }) },
    );
    expect(res.status).toBe(201);
  };
  return { ...w, own, shiftId, log, close, addByHand };
}

describe('closing a callout as "Logged by mistake"', () => {
  it("puts the nurse back exactly as she was", async () => {
    const w = await world({ status: "confirmed" });
    w.db
      .insert(w.schema.publicHoliday)
      .values({ name: "Test Holiday", date: D, year: 2026 })
      .run();
    for (const d of [2, 3]) w.put("out", day(d));
    const last = w.put("out", day(7));
    const { reflagOvertimeForWeeks } =
      await import("@/lib/staffing/overtime-flag");
    reflagOvertimeForWeeks(["out"], [D]);
    const { syncHolidayRowsForShifts } =
      await import("@/lib/holidays/holiday-tracking");
    syncHolidayRowsForShifts([w.shiftId]);
    const rows = () =>
      w.snapshot().assignments.map((a) => ({ ...a, updatedAt: null }));
    const before = rows();
    expect(w.assignmentRow(last).isOvertime).toBe(true);

    const id = await w.log();
    expect(w.assignmentRow(last).isOvertime).toBe(false);
    const res = await w.close(id);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      status: "unfilled_approved",
      putBack: "out Test",
    });
    expect(rows()).toEqual(before);
    expect(w.snapshot().holidays.map((h) => h.staffId)).toEqual(["out"]);
    expect(
      w
        .snapshot()
        .audit.some((a) => /out Test put back on/.test(a.description)),
    ).toBe(true);
  });

  it("closes the open request for her place and tells raised hands once", async () => {
    const w = await world();
    const id = await w.log();
    const posting = w.db
      .insert(w.schema.openShift)
      .values({
        shiftId: w.shiftId,
        originalStaffId: "out",
        originalAssignmentId: w.own,
        reason: "callout",
        status: "pending_approval",
      })
      .returning()
      .get();
    w.db
      .insert(w.schema.openShiftInterest)
      .values({ openShiftId: posting.id, staffId: "ann" })
      .run();
    w.db.delete(w.schema.notification).run();

    expect((await w.close(id)).status).toBe(200);

    expect(w.snapshot().openShifts.map((o) => o.status)).toEqual(["cancelled"]);
    expect(w.snapshot().notifications.map((n) => [n.staffId, n.title])).toEqual(
      [["ann", "Open shift no longer needs cover"]],
    );
  });

  it("changes nothing when a nurse was added by hand in her place", async () => {
    const w = await world();
    const id = await w.log();
    await w.addByHand("ann");
    const before = w.snapshot();
    const res = await w.close(id);
    expect(res.status).toBe(409);
    expect(res.body.error).toBe(
      'ann Test was already put in out Test\'s place, so out Test cannot go back on this shift. Nothing was changed. To close the callout, choose another reason, for example "Covered by a nurse added by hand".',
    );
    expect(w.snapshot()).toEqual(before);
    expect((await w.close(id, "Covered by ann")).status).toBe(200);
    expect(w.onShift(w.shiftId)).toEqual(["ann"]);
  });

  it("changes nothing when an open shift for her place was filled", async () => {
    const w = await world();
    const id = await w.log();
    // Bea really works there: who was once chosen is not enough.
    w.put("bea", D);
    w.db
      .insert(w.schema.openShift)
      .values({
        shiftId: w.shiftId,
        originalStaffId: "out",
        originalAssignmentId: w.own,
        reason: "callout",
        status: "filled",
        filledByStaffId: "bea",
      })
      .run();
    const before = w.snapshot();
    const res = await w.close(id);
    expect(res.status).toBe(409);
    expect(res.body.error).toContain("bea Test was already put in");
    expect(w.snapshot()).toEqual(before);
  });

  it("changes nothing when a rule keeps her off the shift now", async () => {
    const w = await world();
    const id = await w.log();
    w.leave("out", D, D, { status: "approved" });
    const before = w.snapshot();
    const res = await w.close(id);
    expect(res.status).toBe(422);
    expect(res.body.error).toMatch(/leave/i);
    expect(res.body.error).toContain("Nothing was changed.");
    expect(w.snapshot()).toEqual(before);
  });

  it("any other reason leaves her called out", async () => {
    const w = await world();
    const res = await w.close(await w.log(), "The shift runs short");
    expect(res.status).toBe(200);
    expect(res.body.putBack).toBeUndefined();
    expect(w.assignmentRow(w.own).status).toBe("called_out");
  });

  it("knows the reason however it is typed", () => {
    expect(isLoggedByMistake(" logged by mistake. ")).toBe(true);
    expect(isLoggedByMistake("Not logged by mistake")).toBe(false);
  });
});
