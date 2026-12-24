/**
 * An open shift outlives its schedule: the draft it was posted for is replaced,
 * or the schedule archived, and the request stays "waiting". Since 1.37.0 the
 * manager's pages leave it out; the nurses' board still listed it, took hands
 * for it and the manager could fill it (Codex, 1.37.0 review). One rule now
 * (src/lib/coverage/actionable-place.ts) for every page and every save. Real
 * routes, scratch database; noon on Mar 1, 2026 at the hospital.
 */
import { describe, expect, it, vi } from "vitest";
import type { ManagerQueue } from "@/lib/queue/queue-line";
import { day } from "../helpers/fill-world";
import { swapFlow, useSwapClock } from "../helpers/swap-flow";
import { NURSE, request, useSwapDatabase } from "../helpers/swap-world";
import { openShiftPostedHref } from "@/lib/notifications/notify";

vi.setConfig({ testTimeout: 60_000 });
useSwapDatabase();
useSwapClock();

const NOT_REAL =
  /in a schedule that was archived or replaced by another one, so nobody can be put on it/;
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const read = async (res: Response) => ({
  status: res.status,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: (await res.json()) as any,
});

/** James left Mar 20; his place is posted. Olivia can take it. */
async function board() {
  const w = await swapFlow();
  const place = w.put("james", day(20));
  const id = w.openShiftRow(place);
  const mine = async (who = "olivia") =>
    (
      await read(
        await (
          await import("@/app/api/my/open-shifts/route")
        ).GET(request("GET", "/api/my/open-shifts", undefined, NURSE(who))),
      )
    ).body.map((s: { id: string }) => s.id) as string[];
  const hand = async (method: "POST" | "DELETE", who = "olivia", on = id) => {
    const route = await import("@/app/api/my/open-shifts/[id]/interest/route");
    return read(
      await route[method](
        request(method, `/api/my/open-shifts/${on}/interest`, {}, NURSE(who)),
        ctx(on),
      ),
    );
  };
  const managers = async (on = id) =>
    (
      await read(await (await import("@/app/api/open-shifts/route")).GET())
    ).body.find((r: { id: string }) => r.id === on);
  const row = (on = id) => w.everything().openShifts.find((o) => o.id === on)!;
  const hands = () => w.db.select().from(w.schema.openShiftInterest).all();
  const notice = (staffId = "olivia") =>
    w.db
      .insert(w.schema.notification)
      .values({
        staffId,
        type: "open_shift_posted",
        title: "Open shift you could pick up",
        body: "x",
        href: openShiftPostedHref(id),
      })
      .run();
  const phone = async (who = "olivia") => {
    const route = await import("@/app/api/my/notifications/route");
    const { body } = await read(
      await route.GET(
        request("GET", "/api/my/notifications", undefined, NURSE(who)),
      ),
    );
    return body as { notifications: { title: string }[]; unreadCount: number };
  };
  /** What the counts say is waiting on Open Shifts. */
  const waiting = async () => {
    const queue = (await (
      await (await import("@/app/api/queue/route")).GET()
    ).json()) as ManagerQueue;
    const badges = await (
      await (await import("@/app/api/notifications/route")).GET()
    ).json();
    const list = (await (
      await (await import("@/app/api/open-shifts/route")).GET()
    ).json()) as { id: string; counted: boolean; status: string }[];
    return {
      toDo: [...queue.toDo, ...queue.waiting, ...queue.over].filter(
        (l) => l.shiftId === row().shiftId,
      ).length,
      menu: badges.openShiftsCount as number,
      page: list.filter((r) => r.counted && r.status !== "cancelled").length,
      nurse: (await mine()).length,
    };
  };
  return {
    ...w,
    place,
    id,
    mine,
    hand,
    managers,
    row,
    hands,
    notice,
    phone,
    waiting,
  };
}
type Board = Awaited<ReturnType<typeof board>>;

const setSchedule = (
  w: Board,
  id: string,
  values: Partial<Board["schema"]["schedule"]["$inferInsert"]>,
) =>
  w.db
    .update(w.schema.schedule)
    .set(values)
    .where(w.eq(w.schema.schedule.id, id))
    .run();
/** A second draft of Med-Surg, made later; `staffed` puts somebody in it. */
const newerDraft = (w: Board, staffed: boolean) => {
  setSchedule(w, "ms", {
    status: "draft",
    publishedAt: null,
    createdAt: "2026-02-01 08:00:00",
  });
  w.db
    .insert(w.schema.schedule)
    .values({
      id: "newer",
      name: "Newer",
      unit: "Med-Surg",
      startDate: day(2),
      endDate: day(29),
      status: "draft",
      createdAt: "2026-02-20 08:00:00",
    })
    .run();
  if (staffed) w.put("extra", day(9), "ms-day", { scheduleId: "newer" });
  else w.addShift(day(9), "ms-day", "newer");
};

const gone: Record<string, (w: Board) => void> = {
  "a newer draft with people in it replaced the draft": (w) =>
    newerDraft(w, true),
  "another schedule was posted": (w) => w.supersede(),
  "the schedule was archived and never posted": (w) =>
    setSchedule(w, "ms", { status: "archived", publishedAt: null }),
  "the posted schedule was archived": (w) => w.archive(),
};

describe.each(Object.entries(gone))("%s", (_, leave) => {
  it("the open shift is on no nurse's board, and nobody can raise a hand", async () => {
    const w = await board();
    expect(await w.mine()).toEqual([w.id]);
    leave(w);
    expect(await w.mine()).toEqual([]);
    const before = w.everything();
    const res = await w.hand("POST");
    expect(res.status).toBe(409);
    expect(res.body.error).toBe(
      "This shift is not open any more: the schedule changed.",
    );
    expect(w.hands()).toEqual([]);
    // No audit entry and no message either.
    expect(w.everything()).toEqual(before);
  });

  it("a hand raised before cannot become a fill, by any way of filling", async () => {
    const w = await board();
    expect((await w.hand("POST")).status).toBe(201);
    leave(w);
    const before = w.snapshot();
    for (const body of [
      { action: "approve", selectedStaffId: "olivia" },
      { action: "fill", filledByStaffId: "olivia" },
      { action: "approve", selectedStaffId: "agency" },
    ]) {
      const res = await w.putOpenShift(w.id, body);
      expect(res.status).toBe(409);
      expect(res.body.error).toMatch(NOT_REAL);
    }
    expect(w.snapshot()).toEqual(before);
    // What was asked stays on record, and she can take her hand down.
    expect(w.hands()).toHaveLength(1);
    const listed = await w.managers();
    expect(listed).toMatchObject({
      counted: false,
      status: "pending_approval",
      recommendations: [],
    });
    expect(listed.interests).toEqual([
      expect.objectContaining({ staffId: "olivia", canTake: false }),
    ]);
    expect((await w.hand("DELETE")).status).toBe(200);
    expect(w.hands()).toEqual([]);
  });

  it("one that nobody could take is not opened again", async () => {
    const w = await board();
    w.db.update(w.schema.openShift).set({ status: "no_candidates" }).run();
    leave(w);
    const before = w.everything();
    expect(await w.mine()).toEqual([]);
    expect((await w.managers()).status).toBe("no_candidates");
    expect(w.everything()).toEqual(before);
  });

  it("no page counts it, and the message about it leaves her list and her bell", async () => {
    const w = await board();
    w.notice();
    expect(await w.waiting()).toEqual({ toDo: 1, menu: 1, page: 1, nurse: 1 });
    expect((await w.phone()).unreadCount).toBe(1);
    leave(w);
    expect(await w.waiting()).toEqual({ toDo: 0, menu: 0, page: 0, nurse: 0 });
    expect(await w.phone()).toMatchObject({
      notifications: [],
      unreadCount: 0,
    });
  });

  it("the manager can still close the request", async () => {
    const w = await board();
    leave(w);
    expect((await w.putOpenShift(w.id, { action: "cancel" })).status).toBe(200);
    expect(w.row().status).toBe("cancelled");
  });

  it("no new open shift is posted for it", async () => {
    const w = await board();
    w.db.delete(w.schema.openShift).run();
    leave(w);
    const res = await w.createOpenShift({
      shiftId: w.assignmentRow(w.place).shiftId,
      originalStaffId: "james",
      reason: "other",
    });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(NOT_REAL);
    expect(w.everything().openShifts).toEqual([]);
  });

  it("a callout of it cannot be filled, and can be closed", async () => {
    const w = await board();
    const out = w.calloutRow(w.put("james", day(22)));
    leave(w);
    const before = w.snapshot();
    const res = await w.putCallout(out, {
      replacementStaffId: "olivia",
      replacementSource: "overtime",
      status: "filled",
    });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(NOT_REAL);
    expect(w.snapshot()).toEqual(before);
    expect(
      (
        await w.putCallout(out, {
          status: "unfilled_approved",
          closeReason: "Not needed",
        })
      ).status,
    ).toBe(200);
  });
});

it("the posted schedule's open shift is listed, takes a hand and is filled", async () => {
  const w = await board();
  expect(await w.mine()).toEqual([w.id]);
  expect((await w.hand("POST")).status).toBe(201);
  const res = await w.putOpenShift(w.id, {
    action: "approve",
    selectedStaffId: "olivia",
  });
  expect(res.status).toBe(200);
  expect(w.onShift(w.row().shiftId)).toEqual(["olivia"]);
});

it("an empty draft made last does not take the open shift off the board", async () => {
  const w = await board();
  newerDraft(w, false);
  expect(await w.mine()).toEqual([w.id]);
  expect((await w.hand("POST")).status).toBe(201);
});

it("the newest draft with people in it is the real one: its open shift is listed", async () => {
  const w = await board();
  newerDraft(w, true);
  const own = w.db
    .insert(w.schema.openShift)
    .values({
      shiftId: w.addShift(day(21), "ms-day", "newer"),
      originalStaffId: "james",
      reason: "other",
    })
    .returning()
    .get().id;
  expect(await w.mine()).toEqual([own]);
  expect((await w.managers(own)).counted).toBe(true);
});

it("a schedule replaced for some dates only: date by date", async () => {
  const w = await board();
  const early = w.openShiftRow(w.put("james", day(10)));
  w.supersede("ms", day(16));
  expect(await w.mine()).toEqual([early]);
  expect((await w.hand("POST")).status).toBe(409);
  expect((await w.hand("POST", "olivia", early)).status).toBe(201);
});

it("being real is not enough: a nurse not trained for the unit does not see it", async () => {
  const w = await board();
  w.person("ivy", { homeUnit: "ICU" });
  expect(await w.mine("ivy")).toEqual([]);
  expect((await w.hand("POST", "ivy")).status).toBe(422);
});

it("a shift that is over is not on the board and takes no hand; the manager can still record who worked it", async () => {
  const w = await board();
  w.notice();
  vi.setSystemTime(new Date("2026-03-21T01:30:00Z")); // 20:30 on Mar 20
  expect(await w.mine()).toEqual([]);
  expect((await w.hand("POST")).status).toBe(409);
  expect((await w.phone()).notifications).toEqual([]);
  expect(
    (await w.putOpenShift(w.id, { action: "fill", filledByStaffId: "olivia" }))
      .status,
  ).toBe(200);
});

it("a schedule replaced while she raises her hand: nothing is recorded", async () => {
  const w = await board();
  const route = await import("@/app/api/my/open-shifts/[id]/interest/route");
  const pending = route.POST(
    request(
      "POST",
      `/api/my/open-shifts/${w.id}/interest`,
      {},
      NURSE("olivia"),
    ),
    ctx(w.id),
  );
  // The route waits for the request's body and the list of candidates.
  await Promise.resolve();
  w.supersede();
  expect((await pending).status).toBe(409);
  expect(w.hands()).toEqual([]);
});

it("leave approved in a schedule that was replaced calls nobody to its shifts", async () => {
  const w = await board();
  w.put("james", day(24));
  w.put("james", day(6));
  w.supersede();
  // Both posted: the later one is the real one.
  setSchedule(w, "ms", {
    status: "published",
    publishedAt: "2026-02-01T00:00:00.000Z",
  });
  const leave = w.db
    .insert(w.schema.staffLeave)
    .values({
      staffId: "james",
      leaveType: "vacation",
      startDate: day(6),
      endDate: day(24),
    })
    .returning()
    .get();
  const route = await import("@/app/api/staff-leave/[id]/route");
  const res = await route.PUT(
    request("PUT", `/api/staff-leave/${leave.id}`, { status: "approved" }),
    ctx(leave.id),
  );
  expect(res.status).toBe(200);
  expect(
    w
      .everything()
      .notifications.filter((n) => n.staffId !== "james")
      .map((n) => n.title),
  ).toEqual([]);
});

/**
 * Who covered a shift that was worked is a correction, not work to be done: an
 * archived schedule that had been posted counts in every history, so it can
 * still be recorded there. The first 1.37.3 refused it.
 */
describe("the shift is over and its place was never filled", () => {
  const AFTER = new Date("2026-04-02T17:00:00Z");
  const fills = {
    "open shift, fill": (w: Board) =>
      w.putOpenShift(w.id, { action: "fill", filledByStaffId: "olivia" }),
    "open shift, approve": (w: Board) =>
      w.putOpenShift(w.id, { action: "approve", selectedStaffId: "olivia" }),
    callout: (w: Board) =>
      w.putCallout(w.calloutRow(w.put("james", day(22))), {
        replacementStaffId: "olivia",
        replacementSource: "overtime",
        status: "filled",
      }),
  };

  describe.each(Object.entries(fills))("%s", (_, fill) => {
    it.each([
      ["posted", () => {}],
      ["posted, then archived", (w: Board) => w.archive()],
    ])("%s: recorded", async (_n, change: (w: Board) => void) => {
      const w = await board();
      change(w);
      vi.setSystemTime(AFTER);
      const res = await fill(w);
      expect(res.body.error).toBeUndefined();
      expect(res.status).toBe(200);
      expect(
        w
          .everything()
          .assignments.filter(
            (a) =>
              a.staffId === "olivia" &&
              a.status === "assigned" &&
              [day(20), day(22)].some((d) => a.shiftId.endsWith(d)),
          ),
      ).toHaveLength(1);
    });

    it.each(
      Object.entries(gone).filter(
        ([name]) => name !== "the posted schedule was archived",
      ),
    )("%s: refused, nothing changes", async (_n, change) => {
      const w = await board();
      change(w);
      vi.setSystemTime(AFTER);
      const kept = () =>
        w.everything().assignments.filter((a) => a.staffId === "olivia");
      const before = kept();
      const res = await fill(w);
      expect(res.status).toBe(409);
      expect(res.body.error).toMatch(NOT_REAL);
      expect(kept()).toEqual(before);
    });
  });

  it("in the archived schedule it waits for nobody, but the manager can open it", async () => {
    const w = await board();
    w.db.update(w.schema.openShift).set({ status: "no_candidates" }).run();
    const out = w.calloutRow(w.put("james", day(22)));
    w.archive();
    vi.setSystemTime(AFTER);
    expect(await w.waiting()).toEqual({ toDo: 0, menu: 0, page: 0, nurse: 0 });
    const listed = await w.managers();
    // Looking at the list opens nothing again.
    expect(w.row().status).toBe("no_candidates");
    expect(listed).toMatchObject({ counted: false, canRecord: true });
    expect(
      listed.recommendations.map((c: { staffId: string }) => c.staffId),
    ).toContain("olivia");
    const callouts = (await (
      await (await import("@/app/api/callouts/route")).GET()
    ).json()) as { id: string }[];
    expect(callouts.find((c) => c.id === out)).toMatchObject({
      counted: false,
      canRecord: true,
    });
  });

  it.each(Object.entries(gone))(
    "a shift still to come cannot be opened: %s",
    async (_n, change) => {
      const w = await board();
      change(w);
      expect(await w.managers()).toMatchObject({
        counted: false,
        canRecord: false,
      });
    },
  );
});

describe("a hand refused says why", () => {
  it.each([
    [
      "filled",
      (w: Board) => w.db.update(w.schema.openShift).set({ status: "filled" }),
      "This shift is not open any more: somebody else covers it.",
    ],
    [
      "cancelled",
      (w: Board) =>
        w.db.update(w.schema.openShift).set({ status: "cancelled" }),
      "This shift is not open any more: the request was closed.",
    ],
  ])("%s", async (_n, change, why) => {
    const w = await board();
    change(w).run();
    const res = await w.hand("POST");
    expect(res).toMatchObject({ status: 409, body: { error: why } });
  });

  it("over", async () => {
    const w = await board();
    vi.setSystemTime(new Date("2026-03-21T01:30:00Z"));
    expect((await w.hand("POST")).body.error).toBe(
      "This shift is not open any more: it is already over.",
    );
  });
});

/**
 * The founder, 2026-12-24, on shifts under way: "Yes, from start". A nurse offers
 * to work a shift only before it starts (1.37.4). The manager still covers one
 * under way: that is what a callout in the middle of a shift needs.
 */
describe("a shift that has started", () => {
  // Mar 20, 7:00 to 19:00 at the hospital, 5 hours behind UTC.
  const BEFORE = new Date("2026-03-20T11:59:00Z");
  const START = new Date("2026-03-20T12:00:00Z");
  const STARTED = "This shift is not open any more: it has already started.";

  it("one minute before the start: listed, and a hand goes up", async () => {
    const w = await board();
    w.notice();
    vi.setSystemTime(BEFORE);
    expect(await w.mine()).toEqual([w.id]);
    expect((await w.phone()).unreadCount).toBe(1);
    expect((await w.hand("POST")).status).toBe(201);
    expect(w.hands()).toHaveLength(1);
  });

  it("from the start: not listed, no hand, no message about it", async () => {
    const w = await board();
    w.notice();
    vi.setSystemTime(START);
    expect(await w.mine()).toEqual([]);
    expect(await w.hand("POST")).toMatchObject({
      status: 409,
      body: { error: STARTED },
    });
    expect(w.hands()).toEqual([]);
    expect((await w.phone()).notifications).toEqual([]);
    // It still waits for the manager.
    expect(await w.waiting()).toEqual({ toDo: 1, menu: 1, page: 1, nurse: 0 });
  });

  it("a night shift: from 19:00 and after midnight, until it is over", async () => {
    const w = await board();
    const night = w.openShiftRow(w.put("james", day(18), "ms-night"));
    const hand = () => w.hand("POST", "olivia", night);
    for (const [utc, listed, error] of [
      ["2026-03-18T23:59:00Z", true, null],
      ["2026-03-19T00:00:00Z", false, STARTED],
      ["2026-03-19T08:00:00Z", false, STARTED],
      [
        "2026-03-19T12:00:00Z",
        false,
        "This shift is not open any more: it is already over.",
      ],
    ] as const) {
      vi.setSystemTime(new Date(utc));
      expect((await w.mine()).includes(night)).toBe(listed);
      if (error) expect((await hand()).body.error).toBe(error);
    }
  });

  it.each(["Asia/Tokyo", "Pacific/Honolulu"])(
    "is asked of the hospital's clock, with the server on %s",
    async (zone) => {
      const TZ = process.env.TZ;
      process.env.TZ = zone;
      try {
        const w = await board();
        vi.setSystemTime(BEFORE);
        expect((await w.hand("POST")).status).toBe(201);
        vi.setSystemTime(START);
        expect((await w.hand("POST", "extra")).body.error).toBe(STARTED);
      } finally {
        if (TZ === undefined) delete process.env.TZ;
        else process.env.TZ = TZ;
      }
    },
  );

  it("starts while she raises her hand: nothing is recorded", async () => {
    const w = await board();
    vi.setSystemTime(BEFORE);
    const pending = w.hand("POST");
    // The route waits for the request's body and the list of candidates.
    await Promise.resolve();
    vi.setSystemTime(START);
    expect((await pending).status).toBe(409);
    expect(w.hands()).toEqual([]);
  });

  it.each([
    [
      "an open shift, by a hand raised before",
      async (w: Board) => {
        vi.setSystemTime(BEFORE);
        expect((await w.hand("POST")).status).toBe(201);
        vi.setSystemTime(new Date("2026-03-20T17:00:00Z"));
        return w.putOpenShift(w.id, {
          action: "approve",
          selectedStaffId: "olivia",
        });
      },
    ],
    [
      "an open shift, direct",
      async (w: Board) => {
        vi.setSystemTime(new Date("2026-03-20T17:00:00Z"));
        return w.putOpenShift(w.id, {
          action: "fill",
          filledByStaffId: "olivia",
        });
      },
    ],
    [
      "a callout logged in the middle of the shift",
      async (w: Board) => {
        const working = w.put("extra", day(20));
        vi.setSystemTime(new Date("2026-03-20T17:00:00Z"));
        const logged = await w.logCallout(working);
        expect(logged.status).toBe(201);
        const [out] = w.snapshot().callouts;
        return w.putCallout(out.id, {
          replacementStaffId: "olivia",
          replacementSource: "overtime",
          status: "filled",
        });
      },
    ],
  ])("the manager fills %s", async (_n, fill) => {
    const w = await board();
    expect((await fill(w)).status).toBe(200);
    expect(w.onShift(w.row().shiftId)).toContain("olivia");
  });
});
