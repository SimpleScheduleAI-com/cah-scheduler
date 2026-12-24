/**
 * "Remove" and "Assign" in the schedule window, on the real route and a scratch
 * database. Remove answered 500 with no message when a swap request, a callout
 * or a filled open shift named the shift's record (a foreign key), and Assign
 * answered 500 for a nurse whose called-out or cancelled record is still on the
 * shift (one record per nurse and shift).
 */
import { describe, it, expect, vi } from "vitest";
import { useSwapClock } from "../helpers/swap-flow";
import { request, useSwapDatabase } from "../helpers/swap-world";
import { day, fillWorld } from "../helpers/fill-world";

vi.setConfig({ testTimeout: 60_000 });
useSwapDatabase();
// The shifts are in March 2026: a swap of one that is over is refused (1.37.3).
useSwapClock();

async function world() {
  const w = await fillWorld();
  for (const n of ["ann", "bea", "cat"]) w.person(n);
  const route = () => import("@/app/api/schedules/[id]/assignments/route");
  const answer = async (res: Response) => ({
    status: res.status,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    body: (await res.json()) as any,
  });
  const remove = async (assignmentId: string) => {
    const url = `/api/schedules/ms/assignments?assignmentId=${encodeURIComponent(assignmentId)}&reason=Low+census`;
    return answer(await (await route()).DELETE(request("DELETE", url)));
  };
  const add = async (staffId: string, shiftId: string, over = {}) =>
    answer(
      await (
        await route()
      ).POST(
        request("POST", "/api/schedules/ms/assignments", {
          staffId,
          shiftId,
          reason: "Covering",
          ...over,
        }),
        { params: Promise.resolve({ id: "ms" }) },
      ),
    );
  /** What the schedule page gets for the shift. */
  const shownOn = async (shiftId: string) => {
    const page = await import("@/app/api/schedules/[id]/route");
    const res = await page.GET(request("GET", "/api/schedules/ms"), {
      params: Promise.resolve({ id: "ms" }),
    });
    const { shifts } = await res.json();
    return shifts.find((s: { id: string }) => s.id === shiftId);
  };
  return { ...w, remove, add, shownOn };
}

describe("removing a nurse from a shift", () => {
  it.each(["pending", "denied", "approved", "cancelled"] as const)(
    "works when a %s swap request names the shift; the record stays as cancelled",
    async (status) => {
      const w = await world();
      const ann = w.put("ann", day(3));
      const bea = w.put("bea", day(5));
      w.ask("gives", [ann, "ann"], [bea, "bea"], status);
      w.ask("asked", [bea, "bea"], [ann, "ann"], status);

      expect((await w.remove(ann)).status).toBe(200);

      expect(w.assignmentRow(ann).status).toBe("cancelled");
      expect(w.onShift(w.assignmentRow(ann).shiftId)).toEqual([]);
      const told = w
        .everything()
        .notifications.filter((n) => /swap requests? closed/i.test(n.title));
      for (const id of ["gives", "asked"]) {
        if (status === "pending") {
          expect(w.swapRow(id)).toMatchObject({
            status: "denied",
            denialReason: "One of the shifts was removed from the schedule.",
            reviewedBy: "system",
          });
          expect(w.auditOf(id).map((a) => a.action)).toEqual(["swap_denied"]);
        } else {
          expect(w.swapRow(id).status).toBe(status);
        }
      }
      // One message each, with the shifts of both requests.
      expect(told.map((n) => n.staffId).sort()).toEqual(
        status === "pending" ? ["ann", "bea"] : [],
      );
      for (const n of told) {
        expect(n.title).toBe("2 swap requests closed");
        expect(n.body).toContain("Tue, Mar 3 ↔ Thu, Mar 5");
        expect(n.body).toContain("Thu, Mar 5 ↔ Tue, Mar 3");
        expect(n.body).toContain(
          ". They can no longer go ahead. For each of them, one of its shifts was removed from the schedule.",
        );
      }
    },
  );

  it("still deletes a record nothing names", async () => {
    const w = await world();
    const ann = w.put("ann", day(3));
    expect((await w.remove(ann)).status).toBe(200);
    expect(w.assignmentRow(ann)).toBeUndefined();
  });

  it("works for the nurse who filled an open shift", async () => {
    const w = await world();
    const vacancy = w.vacate("approve", w.put("ann", day(3)));
    await w.fillBy("approve", vacancy, "bea");
    const beas = w
      .everything()
      .assignments.find((a) => a.staffId === "bea" && a.status === "assigned")!;
    expect((await w.remove(beas.id)).status).toBe(200);
    expect(w.onShift(beas.shiftId)).toEqual([]);
  });

  it("re-marks overtime, moves holiday credit and tells the nurse, as before", async () => {
    const w = await world();
    w.db
      .insert(w.schema.publicHoliday)
      .values({ name: "Test Holiday", date: day(3), year: 2026 })
      .run();
    for (const d of [5, 7]) w.put("ann", day(d));
    const last = w.put("ann", day(8), "ms-day", { isOvertime: true });
    const ann = w.put("ann", day(3));
    w.ask("old", [ann, "ann"], undefined, "denied");
    const { syncHolidayRowsForShifts } =
      await import("@/lib/holidays/holiday-tracking");
    w.db.transaction(() =>
      syncHolidayRowsForShifts([w.assignmentRow(ann).shiftId]),
    );
    expect(w.everything().holidays).toHaveLength(1);

    expect((await w.remove(ann)).status).toBe(200);
    expect(w.everything().holidays).toEqual([]);
    expect(w.assignmentRow(last).isOvertime).toBe(false);
    expect(w.everything().notifications.map((n) => n.type)).toEqual([
      "assignment_amended",
    ]);
  });

  it("a called-out shift is refused with a message: the callout keeps its record", async () => {
    const w = await world();
    const ann = w.put("ann", day(3));
    w.calloutRow(ann);
    const before = w.snapshot();
    const res = await w.remove(ann);
    expect(res.status).toBe(409);
    expect(res.body.error).toBe("ann Test is already off this shift.");
    expect(w.snapshot()).toEqual(before);
  });

  it("a save that fails changes nothing and says so", async () => {
    const w = await world();
    const ann = w.put("ann", day(3));
    const { sql } = await import("drizzle-orm");
    w.db.run(
      sql`CREATE TRIGGER no_delete BEFORE DELETE ON assignment BEGIN SELECT RAISE(ABORT, 'disk full'); END`,
    );
    const before = w.snapshot();
    const res = await w.remove(ann);
    expect(res.status).toBe(500);
    expect(res.body.error).toBe(
      "The nurse could not be removed. Nothing was changed. Please try again.",
    );
    expect(w.snapshot()).toEqual(before);
  });

  it("the schedule page does not get a shift given away in an open swap", async () => {
    const w = await world();
    const ann = w.put("ann", day(3));
    w.ask("open", [ann, "ann"]);
    expect((await w.approve("open")).status).toBe(200);
    const shown = await w.shownOn(w.assignmentRow(ann).shiftId);
    expect(shown.assignments).toEqual([]);
    // Her place counts as empty until somebody takes it.
    expect(shown.coverage.shortTotal).toBe(1);
    // Her calendar gets it as given away, not as a shift.
    const own = await import("@/app/api/staff/[id]/schedule/route");
    const res = await own.GET(
      request(
        "GET",
        `/api/staff/ann/schedule?startDate=${day(3)}&endDate=${day(3)}`,
      ),
      { params: Promise.resolve({ id: "ann" }) },
    );
    const { calendarMarks } = await import("@/lib/nurse/schedule-helpers");
    expect(
      calendarMarks((await res.json()).days[0]).map((m) => m.kind),
    ).toEqual(["givenAway"]);
  });
});

describe("adding a nurse by hand", () => {
  it.each([
    ["called_out", "called out of this shift"],
    ["cancelled", "was taken off this shift"],
    ["swapped", "gave this shift away"],
  ] as const)(
    "over her own %s record is refused, and changes nothing",
    async (status, what) => {
      const w = await world();
      w.person("eve", { icuCompetencyLevel: 5, isChargeNurseQualified: true });
      const shiftId = w.addShift(day(3));
      w.put("eve", day(3), "ms-day", { status });
      w.put("bea", day(3), "ms-day", { isChargeNurse: true });
      const before = w.snapshot();
      const res = await w.add("eve", shiftId, { isChargeNurse: true });
      expect(res.status).toBe(409);
      expect(res.body.error).toBe(
        `eve Test ${what} and cannot be added to it again: the app keeps that record.`,
      );
      expect(w.snapshot()).toEqual(before);
    },
  );

  it("twice is refused", async () => {
    const w = await world();
    const ann = w.put("ann", day(3));
    const res = await w.add("ann", w.assignmentRow(ann).shiftId);
    expect(res.status).toBe(409);
    expect(res.body.error).toBe("ann Test is already on this shift.");
  });

  it.each([
    [
      "callout",
      'If this nurse covers it, choose "Close without a replacement" on the Callouts page.',
    ],
    [
      "approve",
      'If this nurse covers it, choose "Cancel request" (the X) on the Open Shifts page.',
    ],
  ] as const)(
    "to a shift with an open request (%s) says it is still open, and leaves it",
    async (path, advice) => {
      const w = await world();
      const ann = w.put("ann", day(3));
      const { shiftId } = w.assignmentRow(ann);
      w.vacate(path, ann);
      const res = await w.add("bea", shiftId);
      expect(res.status).toBe(201);
      expect(res.body.staffId).toBe("bea");
      expect(res.body.note).toBe(
        `There is still an open request for this shift. ${advice}`,
      );
      const { callouts, openShifts } = w.snapshot();
      expect([...callouts, ...openShifts].map((r) => r.status)).toEqual([
        path === "callout" ? "open" : "pending_approval",
      ]);
    },
  );

  it("says how many when there are several", async () => {
    const w = await world();
    const ann = w.put("ann", day(3));
    w.vacate("callout", ann);
    w.vacate("approve", w.put("cat", day(3)));
    const res = await w.add("bea", w.assignmentRow(ann).shiftId);
    expect(res.body.note).toBe(
      'There are still 2 open requests for this shift. For the one this nurse covers, choose "Close without a replacement" on the Callouts page or "Cancel request" (the X) on the Open Shifts page.',
    );
  });

  it("names the page also for a request an agency was asked for", async () => {
    const w = await world();
    const ann = w.put("ann", day(3));
    const id = w.vacate("approve", ann);
    await w.putOpenShift(id, { action: "approve", selectedStaffId: "agency" });
    const res = await w.add("bea", w.assignmentRow(ann).shiftId);
    expect(res.body.note).toContain("on the Open Shifts page.");
    expect((await w.putOpenShift(id, { action: "cancel" })).status).toBe(200);
  });

  it("no note when no request is open", async () => {
    const w = await world();
    const vacancy = w.vacate("callout", w.put("ann", day(3)));
    await w.putCallout(vacancy, {
      status: "unfilled_approved",
      closeReason: "Ran short",
    });
    const res = await w.add("bea", w.addShift(day(3)));
    expect(res.status).toBe(201);
    expect(res.body.note).toBeUndefined();
  });
});

describe("adding a nurse back after Remove", () => {
  /** Ann's shift on the 3rd, removed by hand; a denied swap keeps its record. */
  async function removed() {
    const w = await world();
    const ann = w.put("ann", day(3), "ms-day", {
      isChargeNurse: true,
      isOvertime: true,
      assignmentSource: "auto_generated",
      notes: "old note",
    });
    w.ask("old", [ann, "ann"], undefined, "denied");
    const { shiftId } = w.assignmentRow(ann);
    expect((await w.remove(ann)).status).toBe(200);
    expect(w.assignmentRow(ann).status).toBe("cancelled");
    return { ...w, ann, shiftId };
  }

  it("puts her own record back to work, as a new add would write it", async () => {
    const w = await removed();
    const res = await w.add("ann", w.shiftId);
    expect(res.status).toBe(201);
    expect(res.body.id).toBe(w.ann);
    expect(w.assignmentRow(w.ann)).toMatchObject({
      status: "assigned",
      isChargeNurse: false,
      isOvertime: false,
      assignmentSource: "manual",
      notes: null,
    });
    expect(w.onShift(w.shiftId)).toEqual(["ann"]);
    expect(w.swapRow("old").status).toBe("denied");
    const audit = w
      .everything()
      .audit.filter((a) => a.entityId === w.ann)
      .map((a) => [a.action, a.description]);
    expect(audit.at(-1)).toEqual([
      "manual_assignment",
      expect.stringContaining("Added ann Test back to"),
    ]);
  });

  it("marks overtime and gives the holiday credit back", async () => {
    const w = await removed();
    w.db
      .insert(w.schema.publicHoliday)
      .values({ name: "Test Holiday", date: day(3), year: 2026 })
      .run();
    for (const d of [4, 5]) w.put("ann", day(d));
    const last = w.put("ann", day(7));
    expect((await w.add("ann", w.shiftId)).status).toBe(201);
    expect(w.assignmentRow(last).isOvertime).toBe(true);
    expect(w.everything().holidays.map((h) => h.staffId)).toEqual(["ann"]);
  });

  it("works again after a second Remove", async () => {
    const w = await removed();
    await w.add("ann", w.shiftId);
    expect((await w.remove(w.ann)).status).toBe(200);
    expect((await w.add("ann", w.shiftId)).status).toBe(201);
  });

  it("she is refused when she is on approved leave by now", async () => {
    const w = await removed();
    w.db
      .insert(w.schema.staffLeave)
      .values({
        staffId: "ann",
        leaveType: "vacation",
        startDate: day(3),
        endDate: day(3),
        status: "approved",
      })
      .run();
    const before = w.snapshot();
    const res = await w.add("ann", w.shiftId);
    expect(res.status).toBe(409);
    expect(res.body.error).toBe("ann Test is on approved leave that day.");
    expect(w.snapshot()).toEqual(before);
  });

  it("a shift an approved leave cancelled later is not hers to add back", async () => {
    const w = await removed();
    await w.add("ann", w.shiftId);
    // What approveLeave writes to the shift, with the leave gone since.
    w.db
      .update(w.schema.assignment)
      .set({ status: "cancelled" })
      .where(w.eq(w.schema.assignment.id, w.ann))
      .run();
    expect((await w.add("ann", w.shiftId)).status).toBe(409);
  });

  // Review of 1.32.10: her place stayed open, and filling it left two nurses.
  describe("while her place is posted as an open shift", () => {
    async function posted(agency = false) {
      const w = await removed();
      const made = await w.createOpenShift({
        shiftId: w.shiftId,
        originalStaffId: "ann",
        originalAssignmentId: w.ann,
        reason: "other",
      });
      expect(made.status).toBe(201);
      const id: string = made.body.id;
      w.db
        .insert(w.schema.openShiftInterest)
        .values({ openShiftId: id, staffId: "bea" })
        .run();
      if (agency)
        await w.putOpenShift(id, {
          action: "approve",
          selectedStaffId: "agency",
        });
      const posting = () => w.snapshot().openShifts.find((o) => o.id === id)!;
      const told = () =>
        w
          .everything()
          .notifications.filter((n) => n.type === "open_shift_decided")
          .map((n) => `${n.staffId}: ${n.title}`);
      return { ...w, id, posting, told };
    }

    it.each([false, true])(
      "closes it with the reason, tells the volunteers once, and it cannot be filled (agency asked: %s)",
      async (agency) => {
        const w = await posted(agency);
        const res = await w.add("ann", w.shiftId);
        expect(res.status).toBe(201);
        expect(res.body.note).toBeUndefined();
        expect(w.posting()).toMatchObject({
          status: "cancelled",
          notes: "ann Test was put back on the shift",
        });
        expect(w.auditOf(w.id).at(-1)).toMatchObject({
          action: "open_shift_cancelled",
          justification: "ann Test was put back on the shift",
          performedBy: "system",
        });
        expect(w.told()).toEqual(["bea: Open shift no longer needs cover"]);
        for (const path of ["approve", "legacy fill"] as const)
          expect((await w.fillBy(path, w.id, "bea")).status).toBe(409);
        expect(w.onShift(w.shiftId)).toEqual(["ann"]);
        expect(w.told()).toHaveLength(1);
      },
    );

    it("another nurse's open place on the shift stays open", async () => {
      const w = await posted();
      const cats = w.vacate("approve", w.put("cat", day(3)));
      const res = await w.add("ann", w.shiftId);
      expect(res.body.note).toContain("There is still an open request");
      expect(w.snapshot().openShifts.find((o) => o.id === cats)!.status).toBe(
        "pending_approval",
      );
    });

    it("a refused add closes nothing", async () => {
      const w = await posted();
      w.db
        .insert(w.schema.staffLeave)
        .values({
          staffId: "ann",
          leaveType: "vacation",
          startDate: day(3),
          endDate: day(3),
          status: "approved",
        })
        .run();
      expect((await w.add("ann", w.shiftId)).status).toBe(409);
      expect(w.posting().status).toBe("pending_approval");
      expect(w.told()).toEqual([]);
    });
  });

  it("the schedule page shows no Leave mark for a nurse taken off by hand", async () => {
    const w = await removed();
    // A leave cancels a shift without the Remove entry: that one stays shown.
    w.put("bea", day(3), "ms-day", { status: "cancelled" });
    const shown = await w.shownOn(w.shiftId);
    expect(
      shown.assignments.map((a: { staffId: string }) => a.staffId),
    ).toEqual(["bea"]);
  });
});
