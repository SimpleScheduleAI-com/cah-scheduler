/**
 * The 1.32.5 follow-ups to leave approval, on the real routes and a scratch
 * database: what the manager is told, when a shift counts as over, and what
 * happens when something changes while the candidates are being looked up.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { day } from "../helpers/fill-world";
import { leaveWorld, setUpLeaveDatabase } from "../helpers/leave-world";
import { leaveOutcomeSentence } from "@/lib/leave/leave-outcome";

vi.setConfig({ testTimeout: 60_000 });
setUpLeaveDatabase();

const FIND = "@/lib/coverage/find-candidates";
const PLANNED = day(20);

/** Runs once each time the approval has finished one candidate search. */
let afterSearch: (() => unknown) | null = null;
let searches = 0;

async function world() {
  searches = 0;
  vi.resetModules();
  vi.doMock(FIND, async (original) => {
    const real =
      await original<typeof import("@/lib/coverage/find-candidates")>();
    return {
      ...real,
      findCandidatesForShift: async (
        ...args: Parameters<typeof real.findCandidatesForShift>
      ) => {
        searches++;
        const found = await real.findCandidatesForShift(...args);
        const hook = afterSearch;
        afterSearch = null;
        await hook?.();
        return found;
      },
    };
  });
  const w = await leaveWorld();
  for (const id of ["away", "ann", "bea"]) w.person(id);
  return w;
}

afterEach(() => {
  afterSearch = null;
  vi.doUnmock(FIND);
});

describe("the answer says what approval did", () => {
  it("counts cover requested, shifts taken out of drafts, and shifts already over", async () => {
    const w = await world();
    w.addSchedule("April draft", "draft");
    w.addSchedule("old", "archived");
    w.work("away", day(1));
    w.work("away", day(5));
    w.work("away", PLANNED);
    w.work("away", day(5), "April draft");
    w.work("away", day(6), "April draft");
    w.work("away", day(5), "old");
    const { body } = await w.approve(w.leave("away", day(1), PLANNED));
    expect(body.status).toBe("approved");
    expect(body.outcome).toEqual({
      coverRequested: 2,
      drafts: [
        {
          name: "April draft",
          shifts: 2,
          // The posted schedule has the same dates.
          notCounted: "a published schedule covers these dates",
        },
      ],
      alreadyOver: 1,
    });
  });

  it("a schedule posted and then moved back to draft opens nothing, and is named", async () => {
    const w = await world();
    w.work("away", PLANNED);
    w.db
      .update(w.schema.schedule)
      .set({ status: "draft" })
      .where(w.eq(w.schema.schedule.id, "ms"))
      .run();
    const { body } = await w.approve(w.leave("away", PLANNED));
    expect(body.outcome).toEqual({
      coverRequested: 0,
      drafts: [{ name: expect.any(String), shifts: 1 }],
      alreadyOver: 0,
    });
    expect(w.snapshot().openShifts).toEqual([]);
  });

  it("leave recorded as approved answers the same way", async () => {
    const w = await world();
    w.work("away", PLANNED);
    const { body } = await w.create({
      staffId: "away",
      leaveType: "vacation",
      startDate: PLANNED,
      endDate: PLANNED,
      status: "approved",
    });
    expect(body.outcome.coverRequested).toBe(1);
  });

  it.each([
    [{ coverRequested: 0, drafts: [], alreadyOver: 0 }, "No shifts to change."],
    [
      { coverRequested: 1, drafts: [], alreadyOver: 0 },
      "1 posted shift was cancelled and cover requested.",
    ],
    [
      {
        coverRequested: 2,
        drafts: [
          { name: "ICU April", shifts: 1 },
          { name: "ER April", shifts: 3 },
        ],
        alreadyOver: 1,
      },
      '2 posted shifts were cancelled and cover requested; 1 shift was removed from the draft "ICU April" (fill it before posting); 3 shifts were removed from the draft "ER April" (fill them before posting); 1 shift was already over, so no cover was requested.',
    ],
  ])("the sentence for %j", (outcome, sentence) => {
    expect(leaveOutcomeSentence(outcome)).toBe(sentence);
  });
});

describe("a shift is over at its end, on the hospital's clock", () => {
  it.each(["UTC", "America/Chicago", "Asia/Tokyo"])(
    "last night's shift still running at 01:30 gets a callout (server on %s)",
    async (zone) => {
      const TZ = process.env.TZ;
      process.env.TZ = zone;
      try {
        // 01:30 on 5 March in Texas.
        vi.setSystemTime(new Date("2026-03-05T07:30:00Z"));
        const w = await world();
        const running = w.put("away", day(4), "ms-night");
        const over = w.work("away", day(3));
        const { body } = await w.approve(w.leave("away", day(3), day(4)));
        expect(w.statusOf(over)).toBe("cancelled");
        expect(w.snapshot().callouts.map((c) => c.assignmentId)).toEqual([
          running,
        ]);
        expect(body.outcome).toMatchObject({
          coverRequested: 1,
          alreadyOver: 1,
        });
      } finally {
        if (TZ === undefined) delete process.env.TZ;
        else process.env.TZ = TZ;
      }
    },
  );

  it("a day shift that ended an hour ago opens nothing", async () => {
    vi.setSystemTime(new Date("2026-03-05T02:00:00Z")); // 20:00 on 4 March
    const w = await world();
    w.work("away", day(4));
    const { body } = await w.approve(w.leave("away", day(4)));
    expect(w.snapshot().callouts).toEqual([]);
    expect(body.outcome.alreadyOver).toBe(1);
  });

  it("tomorrow is counted from the hospital's date: nurses are told", async () => {
    const TZ = process.env.TZ;
    process.env.TZ = "UTC";
    try {
      vi.setSystemTime(new Date("2026-03-05T01:30:00Z")); // 19:30 on 4 March
      const w = await world();
      w.work("away", day(5));
      await w.approve(w.leave("away", day(5)));
      expect(
        w
          .notes("callout_posted")
          .map((n) => n.staffId)
          .sort(),
      ).toEqual(["ann", "bea"]);
    } finally {
      if (TZ === undefined) delete process.env.TZ;
      else process.env.TZ = TZ;
    }
  });
});

describe("something changes while the candidates are looked up", () => {
  it("a same-day approval looks nobody up", async () => {
    const w = await world();
    w.work("away", day(2));
    await w.approve(w.leave("away", day(2)));
    expect(w.snapshot().callouts).toHaveLength(1);
    expect(searches).toBe(0);
  });

  it("a shift added meanwhile: 409, nothing changed, and trying again works", async () => {
    const w = await world();
    w.work("away", PLANNED);
    w.leave("away", PLANNED, day(21));
    let before: ReturnType<typeof w.snapshot>;
    afterSearch = () => {
      w.work("away", day(21));
      before = w.snapshot();
    };
    const res = await w.approve();
    expect(res.status).toBe(409);
    expect(res.body.error).toBe(
      "away Test's shifts changed while the leave was being saved. Nothing was changed. Please try again.",
    );
    expect(w.snapshot()).toEqual(before!);
    expect((await w.approve()).body.outcome.coverRequested).toBe(2);
  });

  it.each([
    ["planned", PLANNED],
    ["urgent", day(5)],
  ])(
    "a nurse whose own leave was approved meanwhile is not recommended or told (%s)",
    async (_, date) => {
      const w = await world();
      w.work("away", date);
      w.leave("away", date);
      w.leave("ann", date, date, { id: "anns" });
      afterSearch = () => w.approve("anns");
      expect((await w.approve()).status).toBe(200);
      const { openShifts } = w.snapshot();
      for (const o of openShifts) {
        expect(o.status).toBe("pending_approval");
        expect(o.recommendations!.map((r) => r.staffId)).toEqual([
          "bea",
          "agency",
        ]);
      }
      expect(
        [...w.notes("open_shift_posted"), ...w.notes("callout_posted")].map(
          (n) => n.staffId,
        ),
      ).toEqual(["bea"]);
    },
  );

  it.each(["before the search", "during the search"])(
    "nobody can take it, found out %s: the open shift is the same",
    async (when) => {
      const w = await world();
      w.work("away", PLANNED);
      w.leave("away", PLANNED);
      const allOff = () => {
        for (const id of ["ann", "bea"])
          w.leave(id, PLANNED, PLANNED, { id, status: "approved" });
      };
      if (when === "during the search") afterSearch = allOff;
      else allOff();
      expect((await w.approve()).status).toBe(200);
      const [o] = w.snapshot().openShifts;
      expect(o.status).toBe("no_candidates");
      expect(o.recommendations!.map((r) => r.staffId)).toEqual(["agency"]);
      expect(w.notes("open_shift_posted")).toEqual([]);
    },
  );
});
