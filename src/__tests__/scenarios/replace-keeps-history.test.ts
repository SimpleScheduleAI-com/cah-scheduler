/**
 * Applying a saved option while swap requests, callouts and open shifts name the
 * schedule's assignments. Before 1.32.10 the delete failed ("FOREIGN KEY constraint
 * failed", shown to the manager), and generating again left the requests naming
 * rows that were gone, so their dates turned into dashes (browser test 2026-12-22).
 * The same for a generation run: integration/regeneration-write.test.ts.
 */
import { describe, expect, it, vi } from "vitest";
import { day } from "../helpers/fill-world";
import { leaveWorld, setUpLeaveDatabase } from "../helpers/leave-world";
import { request } from "../helpers/swap-world";
import { OPTION_APPLIED, applyRefusal } from "@/lib/schedules/replace-reasons";
import { closeReasonOf } from "@/lib/callout/close-callout";

vi.setConfig({ testTimeout: 60_000 });
setUpLeaveDatabase();

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

/** A draft that was posted before, with one request of every kind in it. */
async function world() {
  const w = await leaveWorld();
  const { db, schema, eq } = w;
  for (const id of ["ann", "bea", "cat", "dan", "out"]) w.person(id);
  db.update(schema.schedule).set({ status: "archived" }).run();
  w.addSchedule("draft", "draft");
  // leaveWorld's `approve` is for leave; this one is for swaps.
  const decideSwap = async (id: string) => {
    const route = await import("@/app/api/swap-requests/[id]/route");
    return route.PUT(
      request("PUT", `/api/swap-requests/${id}`, { status: "approved" }),
      ctx(id),
    );
  };
  const put = (who: string, d: number) =>
    w.put(who, day(d), "ms-day", { scheduleId: "draft" });

  // Decided: a swap, a filled callout, a filled open shift.
  w.ask("decided", [put("ann", 10), "ann"], [put("bea", 11), "bea"]);
  expect((await decideSwap("decided")).status).toBe(200);
  const filledCallout = w.calloutRow(put("out", 12));
  expect((await w.fillBy("callout", filledCallout, "ann")).status).toBe(200);
  const filledOpenShift = w.openShiftRow(put("out", 13));
  expect((await w.fillBy("approve", filledOpenShift, "bea")).status).toBe(200);
  // Still waiting: a swap, a callout, an open shift, an agency request.
  w.ask("waiting", [put("cat", 16), "cat"], [put("dan", 17), "dan"]);
  const openCallout = w.calloutRow(put("out", 18));
  const openShift = w.openShiftRow(put("out", 19));
  const agency = w.openShiftRow(put("out", 20));
  await w.putOpenShift(agency, {
    action: "approve",
    selectedStaffId: "agency",
  });
  db.delete(schema.notification).run();

  const option = (id: string, rows: [string, number][]) =>
    db
      .insert(schema.scenario)
      .values({
        id,
        scheduleId: "draft",
        name: "Cost Optimized",
        assignmentSnapshot: rows.map(([staffId, d]) => ({
          staffId,
          shiftId: w.addShift(day(d), "ms-day", "draft"),
          isChargeNurse: false,
          isOvertime: false,
        })),
        status: "draft",
      })
      .run();
  const apply = async (id: string) => {
    const route = await import("@/app/api/scenarios/[id]/route");
    const res = await route.PUT(
      request("PUT", `/api/scenarios/${id}`, { action: "apply" }),
      ctx(id),
    );
    return { status: res.status, body: await res.json() };
  };
  const dangling = () =>
    db.all<{ table: string }>("PRAGMA foreign_key_check" as never);
  const working = () =>
    db
      .select()
      .from(schema.assignment)
      .where(eq(schema.assignment.scheduleId, "draft"))
      .all()
      .filter((a) => a.status === "assigned")
      .map((a) => `${a.staffId} ${a.shiftId.slice(-2)}`)
      .sort();
  const calloutOf = (id: string) =>
    db.select().from(schema.callout).where(eq(schema.callout.id, id)).get()!;
  const openShiftOf = (id: string) =>
    db
      .select()
      .from(schema.openShift)
      .where(eq(schema.openShift.id, id))
      .get()!;
  return {
    ...w,
    ids: { filledCallout, filledOpenShift, openCallout, openShift, agency },
    decideSwap,
    option,
    apply,
    dangling,
    working,
    calloutOf,
    openShiftOf,
  };
}

/** ann keeps the 12th (her old row is named by the callout); the rest is new. */
const ROWS: [string, number][] = [
  ["ann", 12],
  ["cat", 10],
  ["out", 13],
  ["dan", 17],
];
const PLACED = ["ann 12", "cat 10", "dan 17", "out 13"];

describe("the requests that writing a schedule again closes (1.40.2)", () => {
  it("are counted as they are closed: the waiting ones of every kind, no decided one", async () => {
    const w = await world();
    const { waitingRequestCount, waitingRequestsOn } =
      await import("@/lib/schedules/waiting-requests");
    // Two hands: one of the nurse who left the place, who gets no message.
    for (const staffId of ["bea", "out"])
      w.db
        .insert(w.schema.openShiftInterest)
        .values({ openShiftId: w.ids.openShift, staffId })
        .run();
    w.option("one", ROWS);
    const byKind = {
      swaps: 1,
      callouts: [
        {
          name: "out Test",
          date: day(18),
          shiftType: "day",
          onLeave: false,
          options: [],
        },
      ],
      openShifts: 2,
      raisedHands: 1,
    };
    expect(waitingRequestsOn("draft")).toEqual(byKind);
    expect(waitingRequestCount("draft")).toBe(4);
    const route = await import("@/app/api/schedules/[id]/route");
    const res = await route.GET(request("GET", "/x"), ctx("draft"));
    expect((await res.json()).waitingRequests).toEqual(byKind);
    expect((await w.apply("one")).status).toBe(200);
    expect(waitingRequestCount("draft")).toBe(0);
    // Exactly the nurses the window speaks of: the swap's two and the hand.
    const told = w.db.select().from(w.schema.notification).all();
    expect(told.map((n) => [n.staffId, n.title]).sort()).toEqual([
      ["bea", "Open shift request closed"],
      ["cat", "Swap request closed"],
      ["dan", "Swap request closed"],
    ]);
  });
  it.each([
    ["with", false, true],
    ["without", false, false],
    ["with", true, false],
  ])(
    "option %s the nurse who called out on the shift, on leave %s: back %s, as the window says (1.41.8)",
    async (option, onLeave, back) => {
      const w = await world();
      const { waitingRequestsOn } =
        await import("@/lib/schedules/waiting-requests");
      const { closesRequestsLines } =
        await import("@/lib/scenarios/generate-all-confirm");
      w.option("with", [...ROWS, ["out", 18]]);
      w.option("without", ROWS);
      if (onLeave)
        w.db
          .insert(w.schema.staffLeave)
          .values({
            staffId: "out",
            leaveType: "sick",
            startDate: day(18),
            endDate: day(18),
            status: "approved",
          })
          .run();
      const waitingRequests = waitingRequestsOn("draft");
      expect(waitingRequests.callouts).toMatchObject([
        { onLeave, options: [{ id: "with", onShift: true, otherShifts: [] }] },
      ]);
      expect(
        closesRequestsLines([{ waitingRequests }], option)!.join(" "),
      ).toContain(
        back
          ? "applying it puts out Test back on that shift"
          : "this option does not put out Test back on that shift",
      );
      expect((await w.apply(option)).status).toBe(200);
      expect(w.working().includes("out 18")).toBe(back);
      expect(w.calloutOf(w.ids.openCallout).status).toBe("unfilled_approved");
    },
  );
  it("an option that has the nurse on another shift of the same date is known (1.41.9)", async () => {
    const w = await world();
    const night = w.addShift(day(18), "ms-night", "draft");
    w.db
      .insert(w.schema.scenario)
      .values({
        id: "moved",
        scheduleId: "draft",
        name: "Cost Optimized",
        assignmentSnapshot: [
          {
            staffId: "out",
            shiftId: night,
            isChargeNurse: false,
            isOvertime: false,
          },
        ],
        status: "draft",
      })
      .run();
    const { waitingRequestsOn } =
      await import("@/lib/schedules/waiting-requests");
    expect(waitingRequestsOn("draft").callouts[0].options).toEqual([
      { id: "moved", onShift: false, otherShifts: ["night"] },
    ]);
  });
  it("in the text of a unit left empty", async () => {
    const { wordsFor } = await import("@/lib/schedules/failure-words");
    const text = "It failed. Nothing was changed. Generate again.";
    expect(wordsFor(text, null)).toBe(text);
    const CLEARED =
      "It failed. Its earlier draft was cleared when this run started";
    expect(wordsFor(text, 0)).toBe(`${CLEARED}. Generate it again.`);
    expect(wordsFor(text, 1)).toBe(
      `${CLEARED}, and the request waiting on it was closed. Generate it again.`,
    );
    expect(wordsFor("It failed.", 3)).toBe(
      `${CLEARED}, and the 3 requests waiting on it were closed.`,
    );
  });
});

describe("applying a saved option over a schedule with requests", () => {
  it("puts exactly the option's nurses on the shifts and leaves nothing dangling, twice", async () => {
    const w = await world();
    w.option("one", ROWS);
    w.option("two", [["bea", 13]]);
    const first = await w.apply("one");
    expect(first).toMatchObject({
      status: 200,
      body: { assignmentsApplied: 4 },
    });
    expect(w.working()).toEqual(PLACED);
    expect(w.dangling()).toEqual([]);
    expect((await w.apply("two")).status).toBe(200);
    expect(w.working()).toEqual(["bea 13"]);
    expect(w.dangling()).toEqual([]);
  });

  it("a row used again starts new: nothing of the old one stays on it", async () => {
    const w = await world();
    w.db
      .update(w.schema.assignment)
      .set({ isChargeNurse: true, safeHarborInvoked: true, isFloat: true })
      .run();
    w.option("one", ROWS);
    await w.apply("one");
    const ann = w.db
      .select()
      .from(w.schema.assignment)
      .all()
      .find((a) => a.staffId === "ann" && a.status === "assigned")!;
    expect(ann).toMatchObject({
      isChargeNurse: false,
      safeHarborInvoked: false,
      isFloat: false,
      assignmentSource: "scenario_applied",
      notes: null,
    });
  });

  it("closes what was still waiting, with the reason, and tells each nurse of the swap once", async () => {
    const w = await world();
    w.option("one", ROWS);
    await w.apply("one");
    expect(w.swapRow("waiting")).toMatchObject({
      status: "denied",
      denialReason: `${OPTION_APPLIED}.`,
    });
    const callout = w.calloutOf(w.ids.openCallout);
    expect(callout.status).toBe("unfilled_approved");
    expect(closeReasonOf(callout.escalationStepsTaken)).toBe(OPTION_APPLIED);
    for (const id of [w.ids.openShift, w.ids.agency])
      expect(w.openShiftOf(id)).toMatchObject({
        status: "cancelled",
        notes: OPTION_APPLIED,
      });
    const told = w.db.select().from(w.schema.notification).all();
    expect(told.map((n) => n.staffId).sort()).toEqual(["cat", "dan"]);
  });

  it("decided requests keep their status, date and names", async () => {
    const w = await world();
    w.option("one", ROWS);
    await w.apply("one");
    const list = await (
      await import("@/app/api/swap-requests/route")
    ).GET(request("GET", "/api/swap-requests") as never);
    const decided = (await list.json()).find(
      (s: { id: string }) => s.id === "decided",
    );
    expect(decided).toMatchObject({
      status: "approved",
      requestorShiftDate: day(10),
      targetShiftDate: day(11),
      requestor: { firstName: "ann" },
      target: { firstName: "bea" },
    });
    expect(w.calloutOf(w.ids.filledCallout)).toMatchObject({
      status: "filled",
      replacementStaffId: "ann",
    });
    expect(w.openShiftOf(w.ids.filledOpenShift)).toMatchObject({
      status: "filled",
      filledByStaffId: "bea",
    });
  });

  it("the kept records are on no page and in nobody's way", async () => {
    const w = await world();
    w.option("one", ROWS);
    await w.apply("one");
    const grid = await (
      await import("@/app/api/schedules/[id]/route")
    ).GET(request("GET", "/api/schedules/draft") as never, ctx("draft"));
    const shown = (await grid.json()).shifts.flatMap(
      (s: { assignments: { staffId: string }[] }) => s.assignments,
    );
    expect(shown).toHaveLength(4);
    const hers = await (
      await import("@/app/api/staff/[id]/schedule/route")
    ).GET(
      request(
        "GET",
        `/api/staff/bea/schedule?startDate=${day(2)}&endDate=${day(29)}`,
      ) as never,
      ctx("bea"),
    );
    expect(
      (await hers.json()).days.flatMap((d: { shifts: unknown[] }) => d.shifts),
    ).toEqual([]);
    // cat's old row on the 16th is kept (a swap names it): add her again.
    const add = await (
      await import("@/app/api/schedules/[id]/assignments/route")
    ).POST(
      request("POST", "/x", {
        shiftId: w.addShift(day(16), "ms-day", "draft"),
        staffId: "cat",
        reason: "Needed",
      }) as never,
      ctx("draft"),
    );
    expect(add.status).toBe(201);
    expect(w.working()).toContain("cat 16");
  });

  it("a swap onto a shift where the nurse has a kept record goes through", async () => {
    const w = await world();
    // dan's row on the 17th and cat's on the 16th are kept; now they are crossed.
    w.option("one", [
      ["dan", 16],
      ["cat", 17],
    ]);
    await w.apply("one");
    const rows = w.db
      .select()
      .from(w.schema.assignment)
      .all()
      .filter((a) => a.status === "assigned" && a.scheduleId === "draft");
    const of = (who: string) => rows.find((a) => a.staffId === who)!.id;
    w.ask("again", [of("cat"), "cat"], [of("dan"), "dan"]);
    expect((await w.decideSwap("again")).status).toBe(200);
    expect(w.working()).toEqual(["cat 16", "dan 17"]);
    expect(w.dangling()).toEqual([]);
  });

  it("an option naming a nurse who is gone is refused in words, and nothing changes", async () => {
    const w = await world();
    w.option("one", [["nobody", 12]]);
    const before = w.snapshot();
    const res = await w.apply("one");
    expect(res.status).toBe(409);
    expect(res.body.error).toBe(
      "This option names a nurse or a shift that no longer exists. Generate the schedule again.",
    );
    expect(w.snapshot()).toEqual(before);
  });

  it("a database error never reaches the manager as one", async () => {
    const w = await world();
    w.option("one", ROWS);
    w.db.run(
      "CREATE TRIGGER no_insert BEFORE INSERT ON assignment BEGIN SELECT RAISE(ABORT, 'refused'); END",
    );
    const before = w.snapshot();
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await w.apply("one");
    spy.mockRestore();
    expect(res.status).toBe(500);
    expect(res.body.error).toBe(
      "The option could not be applied. Nothing was changed. Please try again.",
    );
    expect(w.snapshot()).toEqual(before);
  });
});

describe("applying a saved option to a schedule that is not a draft", () => {
  // Generate refuses these schedules (409); Apply replaced the shifts nurses had
  // seen, without a reason and without telling them (review of 1.32.10).
  it.each([
    [
      "published",
      "Only a draft schedule can take another option. Unpublish it first.",
    ],
    ["archived", "Only a draft schedule can take another option."],
  ] as const)("%s: refused, nothing changes", async (status, sentence) => {
    const w = await world();
    w.option("one", ROWS);
    w.db
      .update(w.schema.schedule)
      .set({ status })
      .where(w.eq(w.schema.schedule.id, "draft"))
      .run();
    const before = w.snapshot();
    expect(await w.apply("one")).toEqual({
      status: 409,
      body: { error: sentence },
    });
    expect(w.snapshot()).toEqual(before);
    expect(applyRefusal(status)).toBe(sentence);
  });

  it("a draft is not refused", () => {
    expect(applyRefusal("draft")).toBeNull();
  });
});

it("Generate all units counts the shifts that are worked, not the records kept as history", async () => {
  const w = await world();
  w.option("one", ROWS);
  await w.apply("one");
  const all = w
    .snapshot()
    .assignments.filter((a) => a.scheduleId === "draft").length;
  expect(all).toBeGreaterThan(ROWS.length);
  const route = await import("@/app/api/scenarios/generate/group/route");
  const res = await route.GET(
    request("GET", "/api/scenarios/generate/group?scheduleId=draft"),
  );
  const { members } = await res.json();
  expect(
    members.find((m: { scheduleId: string }) => m.scheduleId === "draft")
      .assignmentCount,
  ).toBe(ROWS.length);
});
