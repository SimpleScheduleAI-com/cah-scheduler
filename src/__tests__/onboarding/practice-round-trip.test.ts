/**
 * Practice mode from start to removal on a scratch database, through the route
 * handlers and functions the pages use. After "Remove my practice entries" the
 * published schedule and everything around it is what it was; only the change log
 * has more in it. No nurse is told or shown anything of it on the way.
 */
import { describe, expect, it } from "vitest";
import { leaveWorld, setUpLeaveDatabase } from "../helpers/leave-world";
import { NURSE, request } from "../helpers/swap-world";
import { getNudge, type PracticeStatus } from "@/lib/onboarding/guide";
import { addDays } from "@/lib/date/week";

setUpLeaveDatabase(); // Monday, March 2, 2026

type World = Awaited<ReturnType<typeof leaveWorld>>;

const NO_VISITS = {
  callouts: false,
  openShifts: false,
  census: false,
  audit: false,
};
const GENERATED = { assignmentSource: "auto_generated" as const };

/** A posted schedule with a nurse for every example and one to cover each gap at 48 hours. */
async function hospital(plan: "this week" | { startsOn: string }) {
  const w = await leaveWorld();
  const { db, schema, eq } = w;
  const from = plan === "this week" ? "2026-03-02" : plan.startsOn;
  db.update(schema.schedule)
    .set({ startDate: from, endDate: addDays(from, 27) })
    .where(eq(schema.schedule.id, "ms"))
    .run();
  for (const id of ["out", "planned", "swapA", "swapB", "fillA", "fillB"])
    w.person(id, {
      isChargeNurseQualified: true,
      icuCompetencyLevel: 5,
      // By name the two who cover come last, so the swap is swapA with swapB.
      lastName: id.startsWith("fill") ? "Zed" : "Test",
    });
  // Wednesday, March 4 is inside the 7-day threshold; March 11 is beyond it.
  const first = plan === "this week" ? "2026-03-04" : from;
  const second = plan === "this week" ? "2026-03-11" : addDays(first, 1);
  const work = (id: string, date: string, over = {}) =>
    w.work(id, date, "ms", { ...GENERATED, ...over });
  work("out", first, { isChargeNurse: true });
  work("planned", second);
  // Not on the shift of the planned leave.
  const swapDay = plan === "this week" ? 1 : 2;
  work("swapA", addDays(first, swapDay), {
    status: "assigned",
    notes: "by hand",
  });
  work("swapB", addDays(first, swapDay + 1), { assignmentSource: "manual" });
  for (const d of [2, 3, 4]) work("fillA", addDays(first, d));
  const lastDays = plan === "this week" ? second : first;
  for (const d of [2, 3, 4]) work("fillB", addDays(lastDays, d));
  db.insert(schema.publicHoliday)
    .values(
      [first, second, addDays(first, 2)].map((date, i) => ({
        name: `Holiday ${i}`,
        date,
        year: Number(date.slice(0, 4)),
      })),
    )
    .run();
  const { syncScheduleHolidayRows } =
    await import("@/lib/holidays/holiday-tracking");
  syncScheduleHolidayRows("ms");
  return w;
}

const params = (id: string) => ({ params: Promise.resolve({ id }) });

async function decideSwap(id: string, body: Record<string, unknown>) {
  const route = await import("@/app/api/swap-requests/[id]/route");
  return route.PUT(
    request("PUT", `/api/swap-requests/${id}`, body),
    params(id),
  );
}

async function practice(w: World) {
  const { db, schema } = w;
  const route = await import("@/app/api/practice-examples/route");
  const { loadManagerQueue, queueCounts } =
    await import("@/lib/queue/manager-queue");
  const { scheduleCost } = await import("@/lib/cost/schedule-cost");
  const status = async (): Promise<PracticeStatus> =>
    (await route.GET()).json();
  const items = async () => (await status()).items;

  /** Everything but the change log, the row ids of the holiday ledger, and times. */
  const state = () => {
    const queue = loadManagerQueue();
    return {
      assignments: db
        .select()
        .from(schema.assignment)
        .all()
        .map(({ updatedAt: _u, createdAt: _c, ...a }) => a)
        .sort((a, b) => a.id.localeCompare(b.id)),
      notifications: db.select().from(schema.notification).all(),
      leaves: db.select().from(schema.staffLeave).all(),
      callouts: db.select().from(schema.callout).all(),
      openShifts: db.select().from(schema.openShift).all(),
      hands: db.select().from(schema.openShiftInterest).all(),
      swaps: db.select().from(schema.shiftSwapRequest).all(),
      shifts: db.select().from(schema.shift).all(),
      holidays: db
        .select()
        .from(schema.staffHolidayAssignment)
        .all()
        .map((h) => `${h.staffId} ${h.holidayName} ${h.year} ${h.assignmentId}`)
        .sort(),
      cost: scheduleCost("ms").total,
      toDo: queue.toDo.length,
      badges: queueCounts(queue),
    };
  };

  const steps = {
    "approve the short-notice leave": async () => {
      const { leaveA } = await items();
      return leaveA && (await w.approve(leaveA.id)).status;
    },
    "approve the planned leave": async () =>
      (await w.approve((await items()).leaveB!.id)).status,
    "fill the callout": async () =>
      (
        await w.putCallout((await items()).generatedCallout!.id, {
          replacementStaffId: "fillA",
          replacementSource: "overtime",
          status: "filled",
        })
      ).status,
    "fill the open shift": async () =>
      (
        await w.putOpenShift((await items()).generatedOpenShift!.id, {
          action: "approve",
          selectedStaffId: "fillB",
        })
      ).status,
    "approve the swap": async () =>
      (await decideSwap((await items()).swap!.id, { status: "approved" }))
        .status,
    "change the census and back": async () => {
      const acuity = await import("@/app/api/shifts/[id]/acuity/route");
      const id = db.select().from(schema.shift).all()[0].id;
      for (const acuityLevel of ["red", null])
        await acuity.POST(
          request("POST", `/api/shifts/${id}/acuity`, { acuityLevel }),
          params(id),
        );
      return 200;
    },
  };
  return {
    start: async () => {
      const res = await route.POST();
      return { status: res.status, body: await res.json() };
    },
    remove: async () => {
      const res = await route.DELETE();
      return { status: res.status, body: await res.json() };
    },
    status,
    items,
    state,
    steps,
  };
}

async function open(plan: Parameters<typeof hospital>[0]) {
  const w = await hospital(plan);
  return { w, p: await practice(w) };
}

const messagesTo = async (p: Awaited<ReturnType<typeof practice>>) =>
  p.state().notifications.map((n) => `${n.staffId}: ${n.title}`);

describe.each([
  ["inside the threshold", "this week" as const],
  ["8 days ahead", { startsOn: "2026-03-10" }],
  ["30 days ahead", { startsOn: "2026-04-01" }],
])("a schedule %s", (_, plan) => {
  const later = plan !== "this week";

  it("every step works, nobody is told, and removing puts everything back", async () => {
    const { w, p } = await open(plan);
    const before = p.state();
    // The two nurses who cover have no overtime of their own.
    expect(before.assignments.some((a) => a.isOvertime)).toBe(false);

    const started = await p.start();
    expect(started.status).toBe(201);
    expect(started.body.created).toMatchObject({
      leaveA: later ? null : { staff: "out Test", daysOut: 2 },
      callout: later ? { staff: "out Test" } : null,
      leaveB: { staff: "planned Test" },
      swap: { requesting: "swapA Test", target: "swapB Test" },
    });
    expect(started.body.skipped).toEqual([]);

    for (const [name, step] of Object.entries(p.steps)) {
      const status = await step();
      if (status !== null) expect([name, status]).toEqual([name, 200]);
      expect([name, await messagesTo(p)]).toEqual([name, []]);
    }
    // The chain did what the lesson shows.
    const during = p.state();
    expect(during.assignments.filter((a) => a.isOvertime)).toHaveLength(2);
    expect(
      w.assignmentRow(
        "swapA@ms@" +
          (later ? addDays(plan.startsOn, 2) : addDays("2026-03-04", 1)),
      ).staffId,
    ).toBe("swapB");

    const removed = await p.remove();
    expect(removed.status).toBe(200);
    expect(removed.body.kept).toEqual([]);
    expect(p.state()).toEqual(before);
    expect((await p.status()).active).toBe(false);

    // Twice, and a second run after the first.
    expect((await p.remove()).status).toBe(200);
    expect(p.state()).toEqual(before);
    expect((await p.start()).status).toBe(201);
    await p.remove();
    expect(p.state()).toEqual(before);
  });

  it.each([
    ["nothing done", []],
    ["one leave approved", ["approve the planned leave"]],
    [
      "both approved, nothing filled",
      ["approve the short-notice leave", "approve the planned leave"],
    ],
    ["only the swap approved", ["approve the swap"]],
    [
      "the swap first, one gap filled",
      [
        "approve the swap",
        "approve the short-notice leave",
        "fill the callout",
        "approve the planned leave",
      ],
    ],
  ] as const)("stopped half way: %s", async (_name, done) => {
    const { p } = await open(plan);
    const before = p.state();
    await p.start();
    for (const step of done) await p.steps[step]();
    await p.remove();
    expect(p.state()).toEqual(before);
    await p.remove();
    expect(p.state()).toEqual(before);
  });

  it("the nurses who covered have no overtime mark left", async () => {
    const { p } = await open(plan);
    await p.start();
    for (const step of [
      "approve the short-notice leave",
      "approve the planned leave",
      "fill the callout",
      "fill the open shift",
    ] as const)
      await p.steps[step]();
    const marked = () => p.state().assignments.filter((a) => a.isOvertime);
    expect(marked()).toHaveLength(2);
    await p.remove();
    expect(marked()).toEqual([]);
  });

  it("everything denied, closed or cancelled instead", async () => {
    const { w, p } = await open(plan);
    const before = p.state();
    await p.start();
    const { leaveA, leaveB, swap } = await p.items();
    if (leaveA) await w.approve(leaveA.id);
    const call = (await p.items()).generatedCallout!;
    expect(
      (
        await w.putCallout(call.id, {
          status: "unfilled_approved",
          closeReason: "The unit can manage",
        })
      ).status,
    ).toBe(200);
    if (leaveA)
      await w.decide(leaveA.id, { status: "cancelled", cancelReason: "x" });
    await w.deny(leaveB!.id);
    await decideSwap(swap!.id, { status: "denied" });
    expect(await messagesTo(p)).toEqual([]);
    await p.remove();
    expect(p.state()).toEqual(before);
  });
});

it("the cost goes back: only the approved swap changes it, by hours, rate and overtime", async () => {
  const w = await leaveWorld();
  for (const [id, hourlyRate] of [
    ["out", 40],
    ["planned", 40],
    ["early", 33],
    ["late", 45],
  ] as const)
    w.person(id, { hourlyRate });
  w.work("out", "2026-03-04");
  w.work("early", "2026-03-05");
  w.work("planned", "2026-03-10");
  // 36 hours in the week of the shift "late" gets; an 8-hour shift to give.
  for (const day of ["2026-03-03", "2026-03-06", "2026-03-07"])
    w.work("late", day, "ms", { status: "confirmed" });
  w.db
    .insert(w.schema.assignment)
    .values({
      id: "short",
      scheduleId: "ms",
      shiftId: w.addShift("2026-03-12", "ms-short"),
      staffId: "late",
    })
    .run();
  const { scheduleCost } = await import("@/lib/cost/schedule-cost");
  const route = await import("@/app/api/practice-examples/route");
  const swaps = await import("@/app/api/swap-requests/[id]/route");
  const before = scheduleCost("ms");
  await route.POST();
  const { swap } = (await (await route.GET()).json()).items;
  await swaps.PUT(
    request("PUT", "/x", { status: "approved" }),
    params(swap.id),
  );
  const traded = scheduleCost("ms");
  // 4 hours longer at $12 more, and 8 hours past 40 at half of $45.
  expect(traded.straightTime - before.straightTime).toBe(48);
  expect(traded.overtimePremium - before.overtimePremium).toBe(180);
  await route.DELETE();
  expect(scheduleCost("ms").total - before.total).toBe(0);
});

describe("what real nurses see", () => {
  it("no practice leave, swap or open shift on their own pages", async () => {
    const { p } = await open("this week");
    await p.start();
    await p.steps["approve the planned leave"]();
    const leave = await import("@/app/api/staff-leave/route");
    const swaps = await import("@/app/api/swap-requests/route");
    const board = await import("@/app/api/my/open-shifts/route");
    const hand = await import("@/app/api/my/open-shifts/[id]/interest/route");
    const get = async (
      GET: (r: Request) => Promise<Response>,
      url: string,
      who: string,
    ) => (await GET(request("GET", url, undefined, NURSE(who)))).json();
    expect(await get(leave.GET, "/api/staff-leave", "planned")).toEqual([]);
    expect(await get(swaps.GET, "/api/swap-requests", "swapB")).toEqual([]);
    expect(await get(board.GET, "/api/my/open-shifts", "fillB")).toEqual([]);
    const { generatedOpenShift, swap } = await p.items();
    const id = generatedOpenShift!.id;
    const raised = await hand.POST(
      request("POST", `/api/my/open-shifts/${id}/interest`, {}, NURSE("fillB")),
      params(id),
    );
    expect(raised.status).toBe(404);
    const swapRoute = await import("@/app/api/swap-requests/[id]/route");
    const answered = await swapRoute.PUT(
      request("PUT", "/x", { action: "withdraw" }, NURSE("swapA")),
      params(swap!.id),
    );
    expect(answered.status).toBe(404);
    // The manager still sees all of it, marked.
    const all = await (
      await leave.GET(request("GET", "/api/staff-leave"))
    ).json();
    expect(all).toHaveLength(2);
    expect((await p.state()).openShifts[0].reasonDetail).toContain(
      "[PRACTICE]",
    );
  });

  it("a real swap request for a practice shift is not denied, and works afterwards", async () => {
    const { w, p } = await open("this week");
    await p.start();
    const real = w.ask(
      "real",
      ["out@ms@2026-03-04", "out"],
      ["fillB@ms@2026-03-13", "fillB"],
    );
    const other = w.ask(
      "other",
      ["swapA@ms@2026-03-05", "swapA"],
      ["fillB@ms@2026-03-14", "fillB"],
    );
    await p.steps["approve the short-notice leave"]();
    await p.steps["approve the swap"]();
    await p.remove();
    expect([w.swapRow(real).status, w.swapRow(other).status]).toEqual([
      "pending",
      "pending",
    ]);
    expect(await messagesTo(p)).toEqual([]);
  });
});

describe("what changed since by something else is left alone", () => {
  it("a swapped shift that changed hands again: the trade stays, and the manager is told", async () => {
    const { w, p } = await open("this week");
    await p.start();
    await p.steps["approve the swap"]();
    const { handOver } = await import("@/lib/schedules/replaced-record");
    handOver("swapA@ms@2026-03-05", "fillB");
    const { body } = await p.remove();
    expect(body.kept).toHaveLength(1);
    expect(w.assignmentRow("swapA@ms@2026-03-05").staffId).toBe("fillB");
    expect(w.assignmentRow("swapB@ms@2026-03-06").staffId).toBe("swapA");
  });

  it("a schedule written again since keeps its nurses", async () => {
    const { w, p } = await open("this week");
    const { db, schema, eq } = w;
    await p.start();
    for (const s of [
      "approve the short-notice leave",
      "approve the swap",
    ] as const)
      await p.steps[s]();
    const { retireRecord } = await import("@/lib/schedules/replaced-record");
    for (const id of ["out@ms@2026-03-04", "swapA@ms@2026-03-05"])
      retireRecord(id);
    db.insert(schema.assignment)
      .values({
        id: "new",
        scheduleId: "ms",
        shiftId: w.assignmentRow("swapA@ms@2026-03-05").shiftId,
        staffId: "swapA",
        assignmentSource: "auto_generated",
      })
      .run();
    await p.remove();
    expect(w.statusOf("out@ms@2026-03-04")).toBe("cancelled");
    expect(w.assignmentRow("new").staffId).toBe("swapA");
    expect(
      db
        .select()
        .from(schema.assignment)
        .where(eq(schema.assignment.staffId, "out"))
        .all(),
    ).toHaveLength(1);
  });

  it("an earlier real callout of the same nurse and date stays", async () => {
    const { w, p } = await open("this week");
    const shiftId = w.addShift("2026-03-04", "ms-night");
    w.db
      .insert(w.schema.assignment)
      .values({
        id: "night",
        scheduleId: "ms",
        shiftId,
        staffId: "out",
        ...GENERATED,
      })
      .run();
    await w.logCallout("night");
    const before = p.state();
    await p.start();
    await p.steps["approve the short-notice leave"]();
    await p.remove();
    expect(p.state()).toEqual(before);
  });

  it("the replacement calls out of the practice shift for real: that callout goes too", async () => {
    const { w, p } = await open("this week");
    const before = p.state();
    await p.start();
    await p.steps["approve the short-notice leave"]();
    await p.steps["fill the callout"]();
    const added = p
      .state()
      .assignments.find((a) => a.assignmentSource === "callout_replacement")!;
    expect((await w.logCallout(added.id)).status).toBe(201);
    expect((await p.remove()).status).toBe(200);
    expect(p.state()).toEqual(before);
  });
});

describe("what is not back is said", () => {
  const tier = async (
    w: World,
    shiftId: string,
    acuityLevel: string | null,
  ) => {
    const acuity = await import("@/app/api/shifts/[id]/acuity/route");
    await acuity.POST(
      request("POST", `/api/shifts/${shiftId}/acuity`, { acuityLevel }),
      params(shiftId),
    );
  };

  it("a census tier still raised, once; not one that was set back", async () => {
    const { w, p } = await open("this week");
    const ids = w.db
      .select()
      .from(w.schema.shift)
      .all()
      .map((s) => s.id);
    await tier(w, ids[0], "yellow"); // before practice: no matter of practice
    await p.start();
    await tier(w, ids[0], "blue");
    await tier(w, ids[0], "red");
    await tier(w, ids[1], "red");
    await tier(w, ids[1], "green"); // the page has no "not set": Green is back
    expect((await p.remove()).body.kept).toEqual([
      expect.stringMatching(
        /^The census tier of .+ \(Med-Surg\) on Wed, Mar 4 is still Red, so set it back to Yellow on the Census page if that was only practice\.$/,
      ),
    ]);
    expect((await p.remove()).body.kept).toEqual([]);
  });

  it("many tiers: one sentence", async () => {
    const { w, p } = await open("this week");
    await p.start();
    const ids = w.db
      .select()
      .from(w.schema.shift)
      .all()
      .map((s) => s.id);
    for (const id of ids.slice(0, 4)) await tier(w, id, "red");
    expect((await p.remove()).body.kept).toEqual([
      "The census tier of 4 shifts is not what it was before practice, so check them on the Census page.",
    ]);
  });

  it("a schedule written again", async () => {
    const { p } = await open("this week");
    await p.start();
    await p.steps["approve the short-notice leave"]();
    const { retireRecord } = await import("@/lib/schedules/replaced-record");
    retireRecord("out@ms@2026-03-04");
    expect((await p.remove()).body.kept).toEqual([
      "The schedule was written again during practice, so the new schedule was left as it is.",
    ]);
  });

  it("a swap the manager's own changes made impossible: the banner knows", async () => {
    const { w, p } = await open("this week");
    await p.start();
    expect((await p.items()).swap!.blocked).toBeNull();
    // swapA is put on the day swapB gives away, in the night before it.
    w.put("swapA", "2026-03-05", "ms-night");
    expect((await p.items()).swap!.blocked).toBe("rule");
    const { swap } = await p.items();
    expect((await decideSwap(swap!.id, { status: "approved" })).status).toBe(
      422,
    );
    const { handOver } = await import("@/lib/schedules/replaced-record");
    handOver("swapB@ms@2026-03-06", "fillB");
    expect((await p.items()).swap!.blocked).toBe("changed");
  });
});

describe("examples the schedule has no shift for", () => {
  it("a schedule that ends within the week starts without the planned leave", async () => {
    const { w, p } = await open("this week");
    const { db, schema } = w;
    const { gt, inArray } = await import("drizzle-orm");
    const late = db
      .select({ id: schema.shift.id })
      .from(schema.shift)
      .where(gt(schema.shift.date, "2026-03-08"));
    db.delete(schema.staffHolidayAssignment).run();
    db.delete(schema.assignment)
      .where(inArray(schema.assignment.shiftId, late))
      .run();
    const { status, body } = await p.start();
    expect(status).toBe(201);
    expect(body.created.leaveB).toBeNull();
    expect(body.skipped).toEqual([
      {
        step: "open-shifts",
        why: "your unit sends leave within 7 days of the shift to Callouts, and the last shift of your published schedule is on Sun, Mar 8",
      },
    ]);
    const s = await p.status();
    expect(s.skipped).toEqual(body.skipped);
    expect(getNudge("S6", "/leave", null, s, NO_VISITS)?.message).toMatch(
      /^Approve out Test's PRACTICE request: .* Step 1 of 5\.$/,
    );
    expect((await p.steps["approve the short-notice leave"]()) as number).toBe(
      200,
    );
    await p.steps["fill the callout"]();
    const next = getNudge("S6", "/callouts", null, await p.status(), NO_VISITS);
    expect(next).toMatchObject({
      message: "Done here. Next: review the shift swap. Step 2 of 5.",
      href: "/swaps",
    });
    await p.remove();
    expect(p.state().leaves).toEqual([]);
  });

  it("two RNs whose trade would break a rule: the swap is skipped, not offered", async () => {
    const w = await leaveWorld();
    for (const id of ["out", "planned", "c", "d"]) w.person(id);
    w.work("out", "2026-03-04");
    w.work("c", "2026-03-05");
    w.work("d", "2026-03-06");
    w.work("planned", "2026-03-11");
    w.leave("d", "2026-03-05", "2026-03-05", { status: "approved" });
    const { start, remove } = await practice(w);
    const { body } = await start();
    expect(body.created.swap).toBeNull();
    expect(body.skipped).toEqual([
      {
        step: "swaps",
        why: "it needs two RNs, other than the nurses of the other examples, who can trade coming shifts without breaking a scheduling rule, and your published schedule has none",
      },
    ]);
    await remove();
    // Without that leave the same two are offered.
    w.db.delete(w.schema.staffLeave).run();
    expect((await start()).body.created.swap).toMatchObject({
      requesting: "c Test",
      target: "d Test",
    });
  });

  it("one nurse only: the callout is still there, the rest is skipped", async () => {
    const w = await leaveWorld();
    w.person("only");
    w.work("only", "2026-03-20");
    const p = await practice(w);
    const before = p.state();
    const { status, body } = await p.start();
    expect(status).toBe(201);
    expect(body.created).toMatchObject({
      leaveA: null,
      leaveB: null,
      swap: null,
      callout: { staff: "only Test" },
    });
    expect(body.skipped.map((s: { step: string }) => s.step)).toEqual([
      "leave",
      "open-shifts",
      "swaps",
    ]);
    await p.remove();
    expect(p.state()).toEqual(before);
  });

  it("reads the unit's own threshold", async () => {
    const { w, p } = await open("this week");
    const { db, schema, eq } = w;
    db.update(schema.unit)
      .set({ calloutThresholdDays: 1 })
      .where(eq(schema.unit.name, "Med-Surg"))
      .run();
    const { body } = await p.start();
    expect(body.created.leaveA).toBeNull();
    expect(body.created.callout.staff).toBe("out Test");
    const message = getNudge(
      "S6",
      "/leave",
      null,
      await p.status(),
      NO_VISITS,
    )?.message;
    expect(message).toContain("is more than 1 day away");
  });
});

describe("the step texts say what was made", () => {
  it("a schedule that starts later", async () => {
    const { p } = await open({ startsOn: "2026-03-10" });
    await p.start();
    const at = async (path: string, visits = NO_VISITS) =>
      getNudge("S6", path, null, await p.status(), visits);
    expect((await at("/leave"))?.message).toBe(
      "Approve planned Test's planned PRACTICE leave. The shift on Mar 11 is more than 7 days away, so approving creates an open shift. Leave approved within 7 days of the shift (a unit setting) goes to Callouts in the same way. Step 1 of 6.",
    );
    await p.steps["approve the planned leave"]();
    expect(await at("/leave")).toMatchObject({
      message:
        "Done here. That leave became an open shift. Next: handle the callout. out Test called in sick for the shift on Mar 10. Step 1 of 6.",
      href: "/callouts",
    });
    expect((await at("/callouts"))?.message).toBe(
      "out Test called in sick for the shift on Mar 10 (PRACTICE). Press Find Replacement on it, review the ranked candidates and assign one. Leave approved within 7 days of the shift (a unit setting) comes here in the same way. Step 2 of 6.",
    );
  });
});
