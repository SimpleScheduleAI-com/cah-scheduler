/**
 * What "this leave becomes approved" does to the nurse's shifts, on the real
 * routes and a scratch database: posted schedules get coverage, drafts only lose
 * the shift, archived schedules are left alone, and everything happens or
 * nothing does. Before 1.32.3 the approval was saved first and each shift was
 * handled in a transaction of its own, in every schedule alike.
 */
import { formatDateRange } from "@/lib/date/display";
import { describe, it, expect, vi } from "vitest";
import { day } from "../helpers/fill-world";
import { leaveWorld, setUpLeaveDatabase } from "../helpers/leave-world";
import { NURSE } from "../helpers/swap-world";

vi.setConfig({ testTimeout: 60_000 });
setUpLeaveDatabase();

const URGENT = day(5); // 3 days out, inside the 7-day threshold
const PLANNED = day(20); // 18 days out

async function world() {
  const w = await leaveWorld();
  for (const id of ["away", "ann", "bea"]) w.person(id);
  return w;
}

/** The two ways a leave becomes approved. */
const WAYS = ["approved request", "created as approved"] as const;
type World = Awaited<ReturnType<typeof world>>;
const approveBy = (
  w: World,
  way: (typeof WAYS)[number],
  startDate: string,
  endDate = startDate,
) => {
  if (way === "approved request")
    return w.approve(w.leave("away", startDate, endDate));
  return w.create({
    staffId: "away",
    leaveType: "vacation",
    startDate,
    endDate,
    status: "approved",
  });
};

describe.each(WAYS)("posted, draft and archived schedules: %s", (way) => {
  it.each([
    ["urgent", URGENT],
    ["planned", PLANNED],
  ])("%s", async (kind, date) => {
    const w = await world();
    w.addSchedule("draft", "draft");
    w.addSchedule("old", "archived");
    const posted = w.work("away", date);
    const draft = w.work("away", date, "draft");
    const archived = w.work("away", date, "old");

    const res = await approveBy(w, way, date);
    expect(res.status).toBe(way === "approved request" ? 200 : 201);
    expect(res.body.status).toBe("approved");
    expect(res.body.approvedAt).toBeTruthy();

    expect(w.statusOf(posted)).toBe("cancelled");
    expect(w.statusOf(draft)).toBe("cancelled");
    expect(w.statusOf(archived)).toBe("assigned");

    const { callouts, openShifts } = w.snapshot();
    expect(callouts.map((c) => c.assignmentId)).toEqual(
      kind === "urgent" ? [posted] : [],
    );
    expect(openShifts.map((o) => o.originalAssignmentId)).toEqual(
      kind === "planned" ? [posted] : [],
    );
    const told = w.notes(
      kind === "urgent" ? "callout_posted" : "open_shift_posted",
    );
    expect(told.map((n) => n.staffId).sort()).toEqual(["ann", "bea"]);
    expect(
      w.notes(kind === "urgent" ? "open_shift_posted" : "callout_posted"),
    ).toEqual([]);
    expect(w.notes("leave_decided").map((n) => n.staffId)).toEqual(["away"]);

    // One audit row for the decision, one per cancelled shift.
    expect(w.audits("leave_approved").map((x) => x.previousState)).toEqual([
      way === "approved request" ? { status: "pending" } : null,
    ]);
    expect(
      w.audits(kind === "urgent" ? "callout_logged" : "open_shift_created"),
    ).toHaveLength(1);
    expect(w.audits("assignment_cancelled_for_leave")).toEqual([
      expect.objectContaining({
        entityType: "assignment",
        entityId: draft,
        description: `Shift on ${date} in the draft schedule draft cancelled due to approved leave for away Test`,
        previousState: { status: "assigned" },
        newState: { status: "cancelled" },
        performedBy: "system",
      }),
    ]);
  });

  it("a confirmed shift is handled like an assigned one; one she no longer works is not", async () => {
    const w = await world();
    const confirmed = w.work("away", PLANNED, "ms", { status: "confirmed" });
    const out = w.work("away", day(21), "ms", { status: "called_out" });
    await approveBy(w, way, PLANNED, day(21));
    expect(w.statusOf(confirmed)).toBe("cancelled");
    expect(w.statusOf(out)).toBe("called_out");
    expect(w.snapshot().openShifts.map((o) => o.originalAssignmentId)).toEqual([
      confirmed,
    ]);
  });

  it("a shift whose date has passed is cancelled, with no coverage and nobody told", async () => {
    const w = await world();
    const past = w.work("away", day(1));
    const today = w.work("away", day(2));
    await approveBy(w, way, day(1), day(2));
    expect(w.statusOf(past)).toBe("cancelled");
    expect(w.statusOf(today)).toBe("cancelled");
    // Today's shift is a callout nobody is notified about, as before.
    expect(w.snapshot().callouts.map((c) => c.assignmentId)).toEqual([today]);
    expect(w.snapshot().openShifts).toEqual([]);
    expect(w.notes("callout_posted")).toEqual([]);
    expect(
      w.audits("assignment_cancelled_for_leave").map((a) => a.entityId),
    ).toEqual([past]);
  });

  it("re-marks overtime for the shifts she keeps, in every schedule", async () => {
    const w = await world();
    w.addSchedule("draft", "draft");
    // 48 hours in the week of 9 March, the last shift over 40.
    w.work("away", day(9));
    const gone = w.work("away", day(10));
    w.work("away", day(11));
    const kept = w.work("away", day(12), "ms", { isOvertime: true });
    // The same week in her ICU schedule: one shift, marked.
    const icu = w.put("away", day(14), "icu-day", { isOvertime: true });
    w.work("away", day(9), "draft", { isOvertime: true });
    await approveBy(w, way, day(10));
    expect(w.statusOf(gone)).toBe("cancelled");
    expect(w.assignmentRow(kept).isOvertime).toBe(false);
    // 36 hours in Med-Surg, so the ICU shift is the one past 40.
    expect(w.assignmentRow(icu).isOvertime).toBe(true);
    expect(w.assignmentRow(`away@draft@${day(9)}`).isOvertime).toBe(false);
  });
});

describe("the hospital's date, not the server's, says a shift has passed", () => {
  it("tonight's shift still opens a callout when the server's clock is past midnight UTC", async () => {
    const TZ = process.env.TZ;
    process.env.TZ = "UTC";
    try {
      // 19:30 on 4 March in Texas is 01:30 on 5 March for a server on UTC.
      vi.setSystemTime(new Date("2026-03-05T01:30:00Z"));
      const w = await world();
      const tonight = w.put("away", day(4), "ms-night");
      const yesterday = w.work("away", day(3));
      await w.approve(w.leave("away", day(3), day(4)));
      expect(w.statusOf(yesterday)).toBe("cancelled");
      expect(w.snapshot().callouts.map((c) => c.assignmentId)).toEqual([
        tonight,
      ]);
      expect(w.notes("callout_posted")).toEqual([]);
    } finally {
      if (TZ === undefined) delete process.env.TZ;
      else process.env.TZ = TZ;
    }
  });
});

describe.each(WAYS)("all or nothing: %s", (way) => {
  it.each([
    [
      "the second coverage request",
      `CREATE TRIGGER boom BEFORE INSERT ON open_shift
       WHEN (SELECT COUNT(*) FROM open_shift) >= 1
       BEGIN SELECT RAISE(ABORT, 'refused'); END`,
    ],
    [
      "the audit entry of the second shift",
      `CREATE TRIGGER boom BEFORE INSERT ON exception_log
       WHEN NEW.action = 'open_shift_created'
        AND (SELECT COUNT(*) FROM exception_log WHERE action = 'open_shift_created') >= 1
       BEGIN SELECT RAISE(ABORT, 'refused'); END`,
    ],
  ])("a failure at %s changes nothing; trying again works", async (_, sql) => {
    const w = await world();
    const shifts = [w.work("away", PLANNED), w.work("away", day(21))];
    if (way === "approved request") w.leave("away", PLANNED, day(21));
    const go = () =>
      way === "approved request"
        ? w.approve()
        : approveBy(w, way, PLANNED, day(21));
    w.db.run(sql);
    const before = w.snapshot();
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const failed = await go();
    spy.mockRestore();
    expect(failed.status).toBe(500);
    expect(failed.body.error).toBe(
      "The leave could not be saved. Nothing was changed. Please try again.",
    );
    expect(w.snapshot()).toEqual(before);

    w.db.run("DROP TRIGGER boom");
    expect((await go()).status).toBeLessThan(300);
    expect(shifts.map(w.statusOf)).toEqual(["cancelled", "cancelled"]);
    expect(w.snapshot().openShifts).toHaveLength(2);
    expect(w.leaves().map((l) => l.status)).toEqual(["approved"]);
  });

  it("a failed notification does not undo the approval", async () => {
    const w = await world();
    const shift = w.work("away", PLANNED);
    w.db.run(
      "CREATE TRIGGER quiet BEFORE INSERT ON notification BEGIN SELECT RAISE(ABORT, 'refused'); END",
    );
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await approveBy(w, way, PLANNED);
    spy.mockRestore();
    expect(res.status).toBeLessThan(300);
    expect(w.statusOf(shift)).toBe("cancelled");
    expect(w.snapshot().openShifts).toHaveLength(1);
  });

  it("two calls at the same moment approve once", async () => {
    const w = await world();
    w.work("away", PLANNED);
    if (way === "approved request") w.leave("away", PLANNED);
    const go = () =>
      way === "approved request" ? w.approve() : approveBy(w, way, PLANNED);
    const answers = await Promise.all([go(), go()]);
    expect(answers.map((a) => a.status).sort()).toEqual([
      way === "approved request" ? 200 : 201,
      409,
    ]);
    expect(w.leaves()).toHaveLength(1);
    expect(w.snapshot().openShifts).toHaveLength(1);
    expect(w.audits("leave_approved")).toHaveLength(1);
  });
});

describe("decisions are final and valid", () => {
  it.each([
    ["approved", "approve"],
    ["approved", "deny"],
    ["denied", "approve"],
    ["denied", "deny"],
  ] as const)("a request already %s: %s answers 409", async (status, act) => {
    const w = await world();
    w.work("away", PLANNED);
    w.leave("away", PLANNED, PLANNED, { status });
    const before = w.snapshot();
    const res = await w[act]();
    expect(res.status).toBe(409);
    expect(res.body.error).toBe(
      `This leave request was already ${status}, so it cannot be changed.`,
    );
    expect(w.snapshot()).toEqual(before);
  });

  it("the dates of a decided request cannot be moved", async () => {
    const w = await world();
    w.leave("away", PLANNED, PLANNED, { status: "approved" });
    const res = await w.decide("leave", { endDate: day(25) });
    expect(res.status).toBe(409);
    expect(w.leaveRow().endDate).toBe(PLANNED);
  });

  it.each(["canceled", "aproved", "", 7, null])(
    "status %j answers 400",
    async (status) => {
      const w = await world();
      w.work("away", PLANNED);
      w.leave("away", PLANNED);
      const before = w.snapshot();
      const res = await w.decide("leave", { status });
      expect(res.status).toBe(400);
      expect(res.body.error).toBe(
        "A leave request can only be approved or denied.",
      );
      expect(w.snapshot()).toEqual(before);
    },
  );

  it("creating leave with an unknown status, or already denied, answers 400", async () => {
    const w = await world();
    for (const status of ["denied", "aproved"]) {
      const res = await w.create({
        staffId: "away",
        leaveType: "vacation",
        startDate: PLANNED,
        endDate: PLANNED,
        status,
      });
      expect(res.status).toBe(400);
    }
    expect(w.leaves()).toEqual([]);
  });

  it("a pending request can still be edited, with an audit entry", async () => {
    const w = await world();
    const shift = w.work("away", PLANNED);
    w.leave("away", PLANNED);
    const res = await w.decide("leave", { endDate: day(22) });
    expect(res.status).toBe(200);
    expect(w.leaveRow()).toMatchObject({ status: "pending", endDate: day(22) });
    expect(w.audits("updated")).toHaveLength(1);
    expect(w.statusOf(shift)).toBe("assigned");
    expect((await w.decide("leave", { endDate: day(1) })).status).toBe(400);
  });

  it("a nurse's own request is pending whatever she sends, and she can withdraw it", async () => {
    const w = await world();
    const shift = w.work("away", PLANNED);
    const res = await w.create(
      {
        staffId: "ann",
        leaveType: "vacation",
        startDate: PLANNED,
        endDate: PLANNED,
        status: "approved",
      },
      NURSE("away"),
    );
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ staffId: "away", status: "pending" });
    expect(w.statusOf(shift)).toBe("assigned");
    expect((await w.withdraw(res.body.id, NURSE("away"))).status).toBe(200);
    expect(w.leaves()).toEqual([]);
  });
});

describe("why a leave was denied", () => {
  it("reaches the nurse in her list and in her message", async () => {
    const w = await world();
    w.leave("away", PLANNED, day(21));
    expect((await w.deny("leave", "  Too many off that week ")).status).toBe(
      200,
    );
    const { body } = await w.list(NURSE("away"));
    expect(body).toEqual([
      expect.objectContaining({
        status: "denied",
        denialReason: "Too many off that week",
      }),
    ]);
    expect(w.notes("leave_decided")).toEqual([
      expect.objectContaining({
        staffId: "away",
        title: "Leave denied",
        body: `${formatDateRange(PLANNED, day(21))}. Denied: Too many off that week`,
      }),
    ]);
    expect(w.audits("leave_denied")).toHaveLength(1);
  });
});
