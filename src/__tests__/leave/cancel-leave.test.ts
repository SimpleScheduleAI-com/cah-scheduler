/**
 * "Cancel leave" on the real routes and a scratch database: what the approval
 * did to the nurse's shifts is undone where that is still possible, in one
 * transaction, and nobody else's shift moves.
 */
import { describe, it, expect, vi } from "vitest";
import { day } from "../helpers/fill-world";
import { leaveWorld, setUpLeaveDatabase } from "../helpers/leave-world";
import { NURSE } from "../helpers/swap-world";

vi.setConfig({ testTimeout: 60_000 });
setUpLeaveDatabase();

const URGENT = day(5); // 3 days out, inside the 7-day threshold
const PLANNED = day(20); // 18 days out
const REASON = "Trip called off";

async function world() {
  const w = await leaveWorld();
  for (const id of ["away", "ann", "bea"]) w.person(id);
  const cancel = (id = "leave", cancelReason: unknown = REASON) =>
    w.decide(id, { status: "cancelled", cancelReason });
  /** The rows of the schedule, without the time of the last change. */
  const rows = () =>
    w.snapshot().assignments.map((a) => ({ ...a, updatedAt: null }));
  const told = (staffId: string) =>
    w.snapshot().notifications.filter((n) => n.staffId === staffId);
  return { ...w, cancel, rows, told };
}

describe("cancelling an approved leave", () => {
  it("gives back exactly the schedule from before the approval", async () => {
    const w = await world();
    w.addSchedule("draft", "draft");
    w.db
      .insert(w.schema.publicHoliday)
      .values({ name: "Test Holiday", date: PLANNED, year: 2026 })
      .run();
    w.person("lead", { icuCompetencyLevel: 5, isChargeNurseQualified: true });
    w.db
      .update(w.schema.staff)
      .set({ icuCompetencyLevel: 4, isChargeNurseQualified: true })
      .where(w.eq(w.schema.staff.id, "away"))
      .run();
    w.work("away", URGENT, "ms", { isChargeNurse: true });
    w.work("away", PLANNED, "ms", { status: "confirmed" });
    // The same dates in an alternative draft of the unit.
    w.work("away", PLANNED, "draft");
    // A fourth 12-hour shift that week carries the overtime mark.
    for (const d of [16, 17, 18]) w.work("away", day(d));
    const { reflagOvertimeForWeeks } =
      await import("@/lib/staffing/overtime-flag");
    reflagOvertimeForWeeks(["away"], [PLANNED]);
    const { syncHolidayRowsForShifts } =
      await import("@/lib/holidays/holiday-tracking");
    syncHolidayRowsForShifts(w.rows().map((a) => a.shiftId));
    const before = w.rows();
    const holidays = () =>
      w.snapshot().holidays.map((h) => [h.staffId, h.holidayName, h.year]);
    const holidaysBefore = holidays();
    expect(before.some((a) => a.isOvertime)).toBe(true);
    expect(holidaysBefore).toHaveLength(1);

    await w.approve(w.leave("away", URGENT, PLANNED));
    expect(w.rows()).not.toEqual(before);
    expect(holidays()).toEqual([]);
    const res = await w.cancel();

    expect(res.status).toBe(200);
    expect(w.rows()).toEqual(before);
    expect(holidays()).toEqual(holidaysBefore);
    // The model has no status of its own for it: "denied", but once approved.
    expect(w.leaveRow()).toMatchObject({
      status: "denied",
      denialReason: REASON,
    });
    expect(w.leaveRow().approvedAt).toBeTruthy();
    const { shownLeaveStatus } = await import("@/lib/leave/leave-status");
    expect(shownLeaveStatus(w.leaveRow())).toBe("cancelled");

    const { callouts, openShifts } = w.snapshot();
    const { closeReasonOf } = await import("@/lib/callout/close-callout");
    expect(callouts.map((c) => c.status)).toEqual(["unfilled_approved"]);
    expect(closeReasonOf(callouts[0].escalationStepsTaken)).toBe(
      "away Test's leave was cancelled",
    );
    expect(openShifts.map((o) => o.status)).toEqual([
      "cancelled",
      "cancelled",
      "cancelled",
      "cancelled",
    ]);
    expect(openShifts[0].notes).toBe("away Test's leave was cancelled");
    expect(res.body.outcome.putBack).toHaveLength(6);
  });

  it("tells her once, tells who raised a hand once, and nobody else", async () => {
    const w = await world();
    w.work("away", URGENT);
    w.work("away", PLANNED);
    await w.approve(w.leave("away", URGENT, PLANNED));
    const [posting] = w.snapshot().openShifts;
    w.db
      .insert(w.schema.openShiftInterest)
      .values({ openShiftId: posting.id, staffId: "ann" })
      .run();
    w.db.delete(w.schema.notification).run();

    await w.cancel();

    expect(w.told("away").map((n) => [n.title, n.body])).toEqual([
      [
        "Leave cancelled",
        "Your leave for Thu, Mar 5 to Fri, Mar 20 was cancelled. Reason: Trip called off. You are back on: Thu, Mar 5 (Day Shift, Med-Surg); Fri, Mar 20 (Day Shift, Med-Surg).",
      ],
    ]);
    expect(w.told("ann").map((n) => n.title)).toEqual([
      "Open shift no longer needs cover",
    ]);
    expect(w.told("bea")).toEqual([]);
    const audit = w
      .snapshot()
      .audit.filter((a) => /cancelled/.test(a.description));
    expect(audit.map((a) => a.entityType)).toEqual(
      expect.arrayContaining(["leave", "assignment", "callout", "open_shift"]),
    );
  });

  it.each([
    ["callout", URGENT],
    ["approve", PLANNED],
  ] as const)("leaves a replacement in place (%s)", async (path, date) => {
    const w = await world();
    const own = w.work("away", date);
    await w.approve(w.leave("away", date));
    const { callouts, openShifts } = w.snapshot();
    const vacancy = path === "callout" ? callouts[0].id : openShifts[0].id;
    expect((await w.fillBy(path, vacancy, "bea")).status).toBe(200);

    const res = await w.cancel();

    expect(res.status).toBe(200);
    expect(w.statusOf(own)).toBe("cancelled");
    expect(w.onShift(w.assignmentRow(own).shiftId)).toEqual(["bea"]);
    expect(res.body.outcome).toMatchObject({
      putBack: [],
      notPutBack: [{ date, why: "covered by bea Test" }],
    });
    expect(w.told("away").at(-1)!.body).toContain("Not put back:");
    const now = w.snapshot();
    expect(
      path === "callout" ? now.callouts[0].status : now.openShifts[0].status,
    ).toBe("filled");
  });

  it("does not put her back where a rule is in the way; cover stays open", async () => {
    const w = await world();
    const own = w.work("away", PLANNED);
    await w.approve(w.leave("away", PLANNED));
    // Meanwhile she was given the night before.
    w.put("away", day(19), "ms-night");

    const res = await w.cancel();

    expect(w.statusOf(own)).toBe("cancelled");
    expect(res.body.outcome.notPutBack).toEqual([
      expect.objectContaining({
        date: PLANNED,
        coverOpen: true,
        why: expect.stringContaining("hours of rest"),
      }),
    ]);
    expect(w.snapshot().openShifts[0].status).toBe("pending_approval");
  });

  it("lets the manager add her by hand once nothing is in the way", async () => {
    const w = await world();
    const own = w.work("away", PLANNED);
    await w.approve(w.leave("away", PLANNED));
    const night = w.put("away", day(19), "ms-night");
    await w.cancel();
    w.db
      .delete(w.schema.assignment)
      .where(w.eq(w.schema.assignment.id, night))
      .run();
    const { heldRecord } = await import("@/lib/schedules/hand-change");
    expect(heldRecord(w.assignmentRow(own).shiftId, "away")).toEqual({
      reuse: own,
    });
  });

  it("does not add her to a draft place somebody was given by hand", async () => {
    const w = await world();
    w.addSchedule("draft", "draft");
    const own = w.work("away", PLANNED, "draft");
    await w.approve(w.leave("away", PLANNED));
    const route = await import("@/app/api/schedules/[id]/assignments/route");
    const { request } = await import("../helpers/swap-world");
    const added = await route.POST(
      request("POST", "/api/schedules/draft/assignments", {
        staffId: "bea",
        shiftId: w.assignmentRow(own).shiftId,
      }),
      { params: Promise.resolve({ id: "draft" }) },
    );
    expect(added.status).toBe(201);

    const res = await w.cancel();

    expect(w.statusOf(own)).toBe("cancelled");
    expect(res.body.outcome.notPutBack).toEqual([
      expect.objectContaining({
        draft: "draft",
        why: "covered by bea Test",
      }),
    ]);
    // Nobody was told about a draft.
    expect(w.told("away").at(-1)!.body).not.toContain("back on");
    expect(w.told("away").at(-1)!.body).not.toContain("Not put back");
  });

  it("leaves shifts that are over, archived schedules and shifts removed by hand", async () => {
    const w = await world();
    w.addSchedule("late", "draft");
    const past = w.work("away", day(1));
    const archived = w.work("away", PLANNED, "late");
    const byHand = w.work("away", day(21), "ms", { status: "cancelled" });
    await w.approve(w.leave("away", day(1), day(21)));
    w.db
      .update(w.schema.schedule)
      .set({ status: "archived" })
      .where(w.eq(w.schema.schedule.id, "late"))
      .run();

    const res = await w.cancel();

    for (const id of [past, archived, byHand])
      expect(w.statusOf(id)).toBe("cancelled");
    expect(res.body.outcome).toEqual({
      putBack: [],
      notPutBack: [],
      alreadyOver: 1,
    });
  });

  it("changes nothing when it fails half way", async () => {
    const w = await world();
    w.work("away", URGENT);
    w.work("away", PLANNED);
    await w.approve(w.leave("away", URGENT, PLANNED));
    const before = w.snapshot();
    const holiday = await import("@/lib/holidays/holiday-tracking");
    const spy = vi
      .spyOn(holiday, "syncHolidayRowsForShifts")
      .mockImplementation(() => {
        throw new Error("disk full");
      });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await w.cancel();
    spy.mockRestore();
    expect(res.status).toBe(500);
    expect(w.snapshot()).toEqual(before);
  });
});

describe("what may be cancelled", () => {
  it("only an approved leave, with a reason, once", async () => {
    const w = await world();
    const id = w.leave("away", PLANNED);
    expect((await w.cancel(id)).status).toBe(409);
    await w.approve(id);
    for (const reason of ["", "  ", undefined, 7])
      expect(
        (await w.decide(id, { status: "cancelled", cancelReason: reason }))
          .status,
      ).toBe(400);
    expect((await w.cancel(id)).status).toBe(200);
    const again = await w.cancel(id);
    expect(again.status).toBe(409);
    expect(again.body.error).toContain("already cancelled");
    expect((await w.approve(id)).body.error).toContain("already cancelled");
    expect((await w.cancel("nobody")).status).toBe(404);
  });

  it("deleting an approved leave is refused and says what to do", async () => {
    const w = await world();
    const own = w.work("away", PLANNED);
    const id = w.leave("away", PLANNED);
    await w.approve(id);
    const res = await w.withdraw(id, {});
    expect(res.status).toBe(409);
    expect(res.body.error).toContain('"Cancel leave"');
    expect(w.leaveRow().status).toBe("approved");
    expect(w.statusOf(own)).toBe("cancelled");
  });

  it("frees the dates: a new request and a new shift are possible", async () => {
    const w = await world();
    const id = w.leave("away", PLANNED);
    await w.approve(id);
    await w.cancel(id);
    const { approvedLeaveCheck } = await import("@/lib/leave/approved-leave");
    expect(approvedLeaveCheck(["away"])("away", PLANNED)).toBe(false);
    const body = {
      leaveType: "vacation",
      startDate: PLANNED,
      endDate: PLANNED,
    };
    expect((await w.create(body, NURSE("away"))).status).toBe(201);
  });
});

describe("the words", () => {
  it("the toast says every shift once", async () => {
    const { leaveCancelledSentence } =
      await import("@/lib/leave/leave-outcome");
    const at = (date: string, draft: string | null = null) => ({
      date,
      shift: "Day Shift, Med-Surg",
      draft,
    });
    expect(
      leaveCancelledSentence(
        {
          putBack: [at(URGENT), at(PLANNED, "April")],
          notPutBack: [
            { ...at(day(6)), why: "covered by Bea Hill", coverOpen: false },
            {
              ...at(day(7)),
              why: "Ann Lee is already working an overlapping shift",
              coverOpen: true,
            },
          ],
          alreadyOver: 1,
        },
        "Ann Lee",
      ),
    ).toBe(
      'Ann Lee is back on 2 shifts: Thu, Mar 5; Fri, Mar 20 in the draft "April". Not put back: Fri, Mar 6 (covered by Bea Hill); Sat, Mar 7 (Ann Lee is already working an overlapping shift; the shift still needs cover). 1 shift was already over and did not change.',
    );
    expect(
      leaveCancelledSentence(
        { putBack: [], notPutBack: [], alreadyOver: 0 },
        "Ann Lee",
      ),
    ).toBe("No shifts to change.");
  });

  it("the closed open shift says why on its page", async () => {
    const { openShiftStatusBadge } =
      await import("@/lib/coverage/open-shift-status");
    expect(
      openShiftStatusBadge({
        status: "cancelled",
        reason: "leave_approved",
        notes: "Ann Lee's leave was cancelled",
      }),
    ).toMatchObject({
      label: "Cancelled",
      detail: "Ann Lee's leave was cancelled",
    });
  });
});
