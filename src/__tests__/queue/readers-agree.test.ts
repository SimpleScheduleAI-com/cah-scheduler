/**
 * The same thing has the same number wherever it is shown: the dashboard, the
 * menu's badges, the To do list, the Callouts page, the leader summary and the
 * schedule page, over
 * one database that holds every kind of record that was once counted on one page
 * and not on another. Real routes, scratch database. Tue, Mar 10, noon.
 */
import { describe, it, expect, vi } from "vitest";
import type { LeaderSummary } from "@/lib/leader/leader-summary";
import type { ManagerQueue } from "@/lib/queue/queue-line";
import { day } from "../helpers/fill-world";
import { leaveWorld, setUpLeaveDatabase } from "../helpers/leave-world";
import { request } from "../helpers/swap-world";

vi.setConfig({ testTimeout: 60_000 });
setUpLeaveDatabase();

const at = (d: number, hour = 12) =>
  vi.setSystemTime(new Date(2026, 2, d, hour, 0, 0));

const read = async (query = "") => {
  const url = (p: string) => request("GET", p);
  const dashboard = await import("@/app/api/dashboard/route");
  const notifications = await import("@/app/api/notifications/route");
  const queue = await import("@/app/api/queue/route");
  const leader = await import("@/app/api/leader/route");
  const callouts = await import("@/app/api/callouts/route");
  const { calloutCounts } = await import("@/lib/callout/callout-counts");
  const page = await import("@/app/api/schedules/[id]/route");
  const dash = await (await dashboard.GET(url("/api/dashboard"))).json();
  return {
    dash,
    /** The schedule page of each unit's shown schedule. */
    pages: await Promise.all(
      dash.unitCards
        .filter((c: { scheduleInfo: unknown }) => c.scheduleInfo)
        .map(
          async (c: { scheduleInfo: { id: string } }) =>
            await (
              await page.GET(url(`/api/schedules/${c.scheduleInfo.id}`), {
                params: Promise.resolve({ id: c.scheduleInfo.id }),
              })
            ).json(),
        ),
    ),
    menu: await (await notifications.GET()).json(),
    queue: (await (await queue.GET()).json()) as ManagerQueue,
    leader: (await (
      await leader.GET(url(`/api/leader${query}`))
    ).json()) as LeaderSummary,
    calloutsPage: calloutCounts(
      (await (await callouts.GET()).json()).filter(
        (c: { counted: boolean }) => c.counted,
      ),
    ),
  };
};
type Read = Awaited<ReturnType<typeof read>>;

/** Every number that is shown on more than one page. */
function expectSameNumbers({
  dash,
  menu,
  queue,
  leader,
  calloutsPage,
  pages,
}: Read) {
  const lines = [...queue.toDo, ...queue.waiting, ...queue.over];
  const listed = lines.filter((l) => l.kind === "callout").length;
  const { coverage, callouts, cost } = leader.hospital!;
  expect({
    dashboard: dash.openCallouts,
    menu: menu.openCallouts,
    queue: listed,
    calloutsPage: calloutsPage.stillOpen,
    leader: callouts.stillOpen,
  }).toEqual({
    dashboard: listed,
    menu: listed,
    queue: listed,
    calloutsPage: listed,
    leader: listed,
  });
  const card = (c: Record<string, unknown>) => ({
    needed: c.totalSlots,
    filled: c.filledSlots,
    open: c.openPlaces,
    fillRate: c.fillRate,
    short: c.understaffedShifts,
    noCharge: c.noChargeShifts,
    noSupervisor: c.noSupervisorShifts,
    needAttention: c.shiftsNeedAttention,
    extraStaff: c.overstaffedShifts,
    shifts: c.totalShifts,
  });
  expect(card(dash)).toEqual(coverage.period);
  expect(dash.toCome).toEqual(coverage.split!.toCome);
  expect(dash.laborCost.total).toBe(cost.total);
  expect(dash.laborCost.uncosted).toEqual(cost.uncosted);
  leader.units.forEach((u, i) => {
    expect(card(dash.unitCards[i])).toEqual(u.figures!.coverage.period);
    expect(dash.unitCards[i].openCallouts).toBe(u.figures!.callouts.stillOpen);
    expect(pages[i].totals).toEqual(u.figures!.coverage.period);
  });
  expect(menu.toDoCount).toBe(queue.toDo.length);
  expect(dash.attentionTotal).toBe(queue.toDo.length);
  const openShifts = lines.filter(
    (l) => l.kind === "open_shift" || l.kind === "agency",
  ).length;
  expect([dash.openShiftsCount, menu.openShiftsCount]).toEqual([
    openShifts,
    openShifts,
  ]);
  // Each shift to come that needs attention is in the list, and no other.
  const inList = new Set(
    queue.toDo.filter((l) => l.gaps.length > 0).map((l) => l.shiftId),
  );
  expect(inList.size).toBe(coverage.split!.toCome.needAttention);
}

async function world() {
  const w = await leaveWorld();
  const { db, schema, eq } = w;
  for (const id of ["ann", "bea", "cyd", "dan", "eve", "fay"])
    w.person(id, { hourlyRate: 40 });
  w.person("tess", { employmentType: "agency", homeUnit: null });
  w.person("ivy", {
    homeUnit: "ICU",
    icuCompetencyLevel: 2,
    hourlyRate: 50,
  });
  // Full, no charge nurse.
  w.work("ann", day(12));
  // Full, a Level 2 with no supervisor.
  w.give("ivy", day(13), { scheduleId: "icu" });
  // Called out, given away, and a cancelled record kept as history.
  w.calloutRow(w.work("bea", day(15)));
  w.work("cyd", day(16), "ms", { status: "swapped" });
  w.work("dan", day(17), "ms", { status: "cancelled" });
  // Over, and never closed.
  w.calloutRow(w.work("eve", day(4)));
  // Agency without a rate.
  w.work("tess", day(18));
  // A callout that a cancelled leave closed.
  at(10);
  w.work("fay", day(14));
  await w.approve(w.leave("fay", day(14)));
  await w.decide("leave", { status: "cancelled", cancelReason: "Trip off" });
  // An archived draft with the same dates, a gap, a callout and an open shift.
  w.addSchedule("dup", "archived");
  w.work("ann", day(12), "dup");
  w.calloutRow(w.work("bea", day(20), "dup"));
  w.openShiftRow(w.work("cyd", day(21), "dup"));
  const publishedAt = (id: string, stamp: string | null) =>
    db
      .update(schema.schedule)
      .set({ publishedAt: stamp })
      .where(eq(schema.schedule.id, id))
      .run();
  publishedAt("ms", "2026-02-20T10:00:00.000Z");
  publishedAt("icu", "2026-02-20T10:00:00.000Z");
  return { ...w, publishedAt };
}

describe("every page has the same number", () => {
  it("with every kind of record in the database", async () => {
    await world();
    const all = await read();
    expectSameNumbers(all);
    expect(all.dash.openCallouts).toBe(2);
    expect(all.leader.units[0].figures!.callouts).toEqual({
      total: 2,
      byStaff: 0,
      byAgency: 0,
      notFilled: 0,
      stillOpen: 2,
      withdrawn: 1,
    });
    // Nothing of the archived draft is on the list, in any group.
    const { queue } = all;
    expect(
      [...queue.toDo, ...queue.waiting, ...queue.over].filter((l) =>
        l.shiftId?.startsWith("dup"),
      ),
    ).toEqual([]);
    expect(queue.over.map((l) => l.shiftId)).toEqual([`ms|ms-day|${day(4)}`]);
  });

  it("agency work without a rate is hours with no rate, never nothing", async () => {
    await world();
    const { leader } = await read();
    const { leaderCostText } = await import("@/lib/leader/cost-text");
    const f = leader.hospital!;
    expect(f.agency).toEqual({ shifts: 1, hours: 12 });
    expect(leaderCostText(f, "agency")).toBe("12 h, rate not set");
    expect(leaderCostText(f, "staffOvertime")).toBe("none");
    expect(leaderCostText(f, "total")).toBe(
      "$1,560 (does not include 12 agency hours with no rate)",
    );
  });

  it("analytics leaves a withdrawn callout out as well", async () => {
    await world();
    const route = await import("@/app/api/analytics/route");
    const body = await (
      await route.GET(request("GET", "/api/analytics?scheduleId=ms"))
    ).json();
    expect(
      body.calloutTrend.reduce(
        (n: number, w: { value: number }) => n + w.value,
        0,
      ),
    ).toBe(2);
  });
});

describe("agency and overtime work", () => {
  it("is what the option card and the cost page count", async () => {
    const w = await world();
    // Ann's fourth and fifth 12-hour shift of a week, and Tess's.
    for (const d of [9, 10, 11, 13]) w.work("ann", day(d));
    for (const d of [16, 17, 19, 20]) w.work("tess", day(d));
    const { reflagOvertimeForWeeks } =
      await import("@/lib/staffing/overtime-flag");
    reflagOvertimeForWeeks(["ann"], [day(9)]);
    reflagOvertimeForWeeks(["tess"], [day(16)]);
    const { scheduleWork, workCost, workCounts } =
      await import("@/lib/staffing/schedule-work");
    const { loadSchedules } = await import("@/lib/schedules/current-db");
    const { rows } = scheduleWork("ms", loadSchedules());
    const counts = workCounts(rows);
    expect(counts.overtimeShifts).toEqual({ staff: 2, agency: 2 });

    const { variantFacts } = await import("@/lib/scenarios/variant-facts");
    const card = variantFacts(
      rows,
      new Map(rows.map((r) => [r.shiftId, r])),
      new Map(
        rows.map((r) => [
          r.staffId,
          { employmentType: r.employmentType, weekendExempt: false },
        ]),
      ),
    );
    expect(card.agencyShifts).toBe(counts.agency.shifts);
    expect(card.overtimeShifts).toBe(4);
    const { scheduleCost } = await import("@/lib/cost/schedule-cost");
    const page = scheduleCost("ms");
    const cost = workCost("ms", rows);
    expect(cost.all).toEqual(page);
    expect(cost.noRate).toEqual({
      staffHours: 0,
      staffOvertimeHours: 0,
      agencyHours: page.uncosted.hours,
    });
    // Tess has no rate, so the page's costed overtime is the staff's alone.
    expect(cost.staffOvertimeHours).toBe(page.overtimeHours);
  });
});

describe("an archived schedule", () => {
  it("that nurses had seen counts for its past only, and never waits", async () => {
    const w = await world();
    const { db, schema, eq } = w;
    // Med-Surg's posted schedule is archived in the middle of its period.
    db.update(schema.schedule)
      .set({ status: "archived" })
      .where(eq(schema.schedule.id, "ms"))
      .run();
    const { queue, dash, leader } = await read();
    expect(dash.openCallouts).toBe(0);
    expect(
      [...queue.toDo, ...queue.over].filter((l) => l.unit === "Med-Surg"),
    ).toEqual([]);
    const ms = leader.units[0];
    expect(ms.status).toContain("(archived since)");
    // Only Mar 4 was worked under it.
    expect(ms.figures!.coverage.period.shifts).toBe(1);
    expect(ms.figures!.callouts).toMatchObject({
      total: 1,
      notFilled: 1,
      stillOpen: 0,
    });
    expect(ms.figures!.agency).toEqual({ shifts: 0, hours: 0 });
    expect(ms.figures!.cost.total).toBe(0);
  });

  it('refuses "Logged by mistake" and changes nothing', async () => {
    const w = await world();
    const c = w.snapshot().callouts.find((x) => x.shiftId.startsWith("dup"))!;
    const before = w.snapshot();
    const close = (closeReason: string) =>
      w.putCallout(c.id, { status: "unfilled_approved", closeReason });
    const res = await close("Logged by mistake");
    expect(res.status).toBe(409);
    expect(res.body.error).toBe(
      "This schedule is archived, so nobody is put back on its shifts. Nothing was changed. To close the callout, choose another reason.",
    );
    expect(w.snapshot()).toEqual(before);
    expect((await close("The shift runs short")).status).toBe(200);
  });

  it("a shift that is over in a live schedule can be corrected, and the log says so", async () => {
    const w = await world();
    const c = w.snapshot().callouts.find((x) => x.staffId === "eve")!;
    const route = await import("@/app/api/callouts/route");
    const listed = await (await route.GET()).json();
    const over = (id: string) =>
      listed.find((x: { id: string }) => x.id === id).shiftOver;
    expect(over(c.id)).toBe(true);
    expect(
      over(w.snapshot().callouts.find((x) => x.staffId === "bea")!.id),
    ).toBe(false);
    const res = await w.putCallout(c.id, {
      status: "unfilled_approved",
      closeReason: "Logged by mistake",
    });
    expect(res.status).toBe(200);
    expect(w.statusOf(c.assignmentId)).toBe("assigned");
    const log = w
      .snapshot()
      .audit.filter((a) => a.entityId === c.id || a.entityId === c.assignmentId)
      .map((a) => a.description);
    expect(
      log.filter((d) => d.includes("shift was already over")),
    ).toHaveLength(2);
    const { closeEffect } =
      await import("@/components/callouts/close-callout-dialog");
    expect(closeEffect("Eve", "Logged by mistake", true)).toBe(
      "This shift is already over. Eve is recorded as having worked it. If somebody was already put in this place, nothing changes and the app tells you.",
    );
  });
});

describe("two published schedules of a unit that overlap", () => {
  it("the one published last is the real one on the dates they share", async () => {
    const w = await world();
    const { db, schema, eq } = w;
    w.addSchedule("second", "published");
    db.update(schema.schedule)
      .set({ startDate: day(9), endDate: "2026-04-05" })
      .where(eq(schema.schedule.id, "second"))
      .run();
    w.work("ann", day(13), "second");
    w.addShift(day(16), "ms-day", "second");

    w.publishedAt("second", "2026-03-08T10:00:00.000Z");
    const newer = await read(`?period=${day(9)}_2026-04-05`);
    // The first one's unclosed record of Mar 4 is before the second begins.
    expect(newer.dash.unitCards[0].scheduleInfo.id).toBe("second");
    const ids = (q: ManagerQueue) =>
      q.toDo
        .filter((l) => l.unit === "Med-Surg")
        .map((l) => l.shiftId!.split("|")[0]);
    expect(new Set(ids(newer.queue))).toEqual(new Set(["second"]));
    expect(newer.queue.toDo.filter((l) => l.unit === "Med-Surg")).toHaveLength(
      newer.dash.unitCards[0].toCome.needAttention,
    );
    expect(newer.leader.units[0].schedule!.id).toBe("second");
    expect(newer.leader.units[0].figures!.coverage.split!.toCome).toEqual(
      newer.dash.unitCards[0].toCome,
    );

    // The other way round: the later dates were published first.
    w.publishedAt("second", "2026-02-01T10:00:00.000Z");
    const older = await read();
    expect(older.dash.unitCards[0].scheduleInfo.id).toBe("ms");
    expect(new Set(ids(older.queue))).toEqual(new Set(["ms"]));
    expectSameNumbers(older);
  });

  it("before the second one starts, its dates are not counted twice", async () => {
    const w = await world();
    at(8);
    w.addSchedule("second", "published");
    w.db
      .update(w.schema.schedule)
      .set({
        startDate: day(16),
        endDate: "2026-04-12",
        publishedAt: "2026-03-07T10:00:00.000Z",
      })
      .where(w.eq(w.schema.schedule.id, "second"))
      .run();
    w.addShift(day(16), "ms-day", "second");
    const { dash, queue, leader } = await read();
    expect(dash.unitCards[0].scheduleInfo.id).toBe("ms");
    // Mar 4, 12, 14 and 15: from Mar 16 the second schedule is the real one.
    expect(dash.unitCards[0].totalShifts).toBe(4);
    expect(leader.units[0].figures!.coverage.period.shifts).toBe(4);
    // The second one's empty shift is asked for; the first one's of Mar 16 is not.
    expect(queue.toDo.map((l) => l.id)).toContain("empty-second");
    expect(
      queue.toDo.filter((l) => l.shiftId === `ms|ms-day|${day(16)}`),
    ).toEqual([]);
  });
});
