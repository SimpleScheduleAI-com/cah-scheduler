/**
 * "Remove" and "Assign" in the schedule window, on the real route and a scratch
 * database. Remove answered 500 with no message when a swap request, a callout
 * or a filled open shift named the shift's record (a foreign key), and Assign
 * answered 500 for a nurse whose called-out or cancelled record is still on the
 * shift (one record per nurse and shift).
 */
import { describe, it, expect, vi } from "vitest";
import { request, useSwapDatabase } from "../helpers/swap-world";
import { day, fillWorld } from "../helpers/fill-world";

vi.setConfig({ testTimeout: 60_000 });
useSwapDatabase();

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
        .notifications.filter((n) => n.title === "Swap request closed");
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
      expect(told.map((n) => n.staffId).sort()).toEqual(
        status === "pending" ? ["ann", "ann", "bea", "bea"] : [],
      );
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
    ["callout", "Callouts"],
    ["approve", "Open Shifts"],
  ] as const)(
    "to a shift with an open request (%s) says it is still open, and leaves it",
    async (path, page) => {
      const w = await world();
      const ann = w.put("ann", day(3));
      const { shiftId } = w.assignmentRow(ann);
      w.vacate(path, ann);
      const res = await w.add("bea", shiftId);
      expect(res.status).toBe(201);
      expect(res.body.staffId).toBe("bea");
      expect(res.body.note).toBe(
        `There is still an open request for this shift. Close it on the ${page} page if this nurse covers it.`,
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
      "There are still 2 open requests for this shift. Close the one this nurse covers on the Callouts or Open Shifts page.",
    );
  });

  it("no note when no request is open", async () => {
    const w = await world();
    const vacancy = w.vacate("callout", w.put("ann", day(3)));
    await w.putCallout(vacancy, { status: "unfilled_approved" });
    const res = await w.add("bea", w.addShift(day(3)));
    expect(res.status).toBe(201);
    expect(res.body.note).toBeUndefined();
  });
});
