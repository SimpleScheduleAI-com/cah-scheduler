/**
 * A cancelled leave is no leave anywhere (1.37.0). It is stored as "denied" with
 * its approval kept, so a reader that asked "was it approved once?" would still
 * hold it against her. One hospital is read three times: before the leaves were
 * asked for, with them approved, and after they were cancelled on the real
 * route. The first and the last must be the same everywhere leave is read; in
 * between every one of these differs, so the comparison sees them.
 */
import { describe, expect, it, vi } from "vitest";
import { day } from "../helpers/fill-world";
import { everyRule } from "../helpers/every-rule";
import { leaveWorld, setUpLeaveDatabase } from "../helpers/leave-world";

vi.setConfig({ testTimeout: 60_000 });
setUpLeaveDatabase();

/** Ann's leaves: a holiday weekend of February, a day of March, a weekend of March. */
const LEAVES = [
  ["feb", "2026-02-14", "2026-02-16"],
  ["midweek", day(18), day(19)],
  ["weekend", day(21), day(22)],
] as const;

async function world() {
  const w = await leaveWorld();
  const { db, schema, eq } = w;
  await everyRule(w);
  for (const id of ["ann", "bea", "cyd"]) w.person(id);
  w.addSchedule("feb", "published");
  db.update(schema.schedule)
    .set({
      startDate: "2026-02-02",
      endDate: "2026-03-01",
      publishedAt: "2026-01-20T10:00:00.000Z",
    })
    .where(eq(schema.schedule.id, "feb"))
    .run();
  db.insert(schema.publicHoliday)
    .values([
      { name: "Winter Day", date: "2026-02-16", year: 2026 },
      { name: "Spring Day", date: day(18), year: 2026 },
    ])
    .run();
  for (const d of ["2026-02-07", "2026-02-14", "2026-02-16", "2026-02-21"])
    w.work("bea", d, "feb");
  for (const d of [7, 14, 18, 21, 28]) w.work("cyd", day(d));
  // The evening before the midweek leave.
  w.put("ann", day(17), "ms-night");
  const place = w.work("bea", day(20));
  return { w, shiftId: w.assignmentRow(place).shiftId };
}

/** Everything that reads leave, about Ann. */
async function read({ w, shiftId }: Awaited<ReturnType<typeof world>>) {
  const { buildSchedulerContext } = await import("@/lib/engine/scheduler");
  const { buildContext, evaluateSchedule } =
    await import("@/lib/engine/rule-engine");
  const { scheduleFairness } =
    await import("@/lib/scenarios/schedule-fairness");
  const { weekendShares, weekendSharers, weekendsWorkedByStaff } =
    await import("@/lib/engine/scheduler/weekend-fair-number");
  const { holidayNumbers } =
    await import("@/lib/engine/scheduler/holiday-share");
  const { passesHardRules } =
    await import("@/lib/engine/scheduler/eligibility");
  const { buildStateFrom } =
    await import("@/lib/engine/scheduler/understaffed");
  const context = buildSchedulerContext("ms");
  const rows = w
    .snapshot()
    .assignments.filter((a) => a.scheduleId === "ms")
    .flatMap((a) => {
      const s = context.shiftMap.get(a.shiftId);
      return s ? [{ staffId: a.staffId, date: s.date }] : [];
    });
  const ann = context.staffList.find((s) => s.id === "ann")!;
  const free = (d: number) => {
    const shift = [...context.shiftMap.values()].find(
      (s) => s.date === day(d) && s.shiftType === "day",
    )!;
    return passesHardRules(ann, shift, buildStateFrom([], context), context);
  };
  const { fairness } = scheduleFairness("ms");
  const history = buildContext("ms").fairnessHistory!;
  return {
    /** The fair number of weekends, over six months and in this schedule. */
    weekendShare: weekendShares(
      weekendSharers(context),
      weekendsWorkedByStaff(rows, context),
    ).get("ann"),
    couldWork: [...(history.available.get("ann") ?? [])].sort(),
    holidays: holidayNumbers(rows, context).get("ann"),
    holidayLeave: [...(history.holidays?.onLeave.get("ann") ?? [])],
    /** The flag of a night that ends on her leave. */
    nightBeforeLeave: evaluateSchedule("ms").softViolations.filter((v) =>
      v.description.includes("approved leave"),
    ).length,
    eligible: [free(18), free(21)],
    onTheList: await w.openShiftList(shiftId, "bea"),
    shares: [fairness!.weekendShare, fairness!.holidayShare],
  };
}

describe("a cancelled leave", () => {
  it("counts nowhere: history, fair numbers, holidays, the night before, eligibility", async () => {
    const at = await world();
    const never = await read(at);
    for (const [id, from, to] of LEAVES) {
      at.w.leave("ann", from, to, { id });
      expect((await at.w.approve(id)).status).toBe(200);
    }
    const away = await read(at);
    for (const [id] of LEAVES)
      expect(
        (await at.w.decide(id, { status: "cancelled", cancelReason: "Off" }))
          .status,
      ).toBe(200);
    expect(await read(at)).toEqual(never);

    expect(away.weekendShare).not.toEqual(never.weekendShare);
    expect(away.couldWork).not.toEqual(never.couldWork);
    expect(away.holidays).not.toEqual(never.holidays);
    expect(away.holidayLeave).not.toEqual(never.holidayLeave);
    expect([never.nightBeforeLeave, away.nightBeforeLeave]).toEqual([0, 1]);
    expect([never.eligible, away.eligible]).toEqual([
      [true, true],
      [false, false],
    ]);
  });
});

describe("putting her back when the leave is cancelled", () => {
  async function onLeave(over: { hireDate?: string } = {}) {
    const w = await leaveWorld();
    w.person("away", { crossTrainedUnits: ["ICU"] });
    const shift = w.work("away", day(20));
    w.leave("away", day(20));
    expect((await w.approve()).status).toBe(200);
    if (over.hireDate)
      w.db
        .update(w.schema.staff)
        .set(over)
        .where(w.eq(w.schema.staff.id, "away"))
        .run();
    return { ...w, shift };
  }
  const cancel = (w: Awaited<ReturnType<typeof onLeave>>) =>
    w.decide("leave", { status: "cancelled", cancelReason: "Off" });

  it("a shift in a draft that another schedule replaced does not stop it", async () => {
    const w = await onLeave();
    w.addSchedule("icu-first", "draft");
    w.db
      .update(w.schema.schedule)
      .set({ unit: "ICU" })
      .where(w.eq(w.schema.schedule.id, "icu-first"))
      .run();
    w.work("away", day(20), "icu-first");
    expect((await cancel(w)).status).toBe(200);
    expect(w.statusOf(w.shift)).toBe("assigned");
  });

  it("a shift in a real schedule does", async () => {
    const w = await onLeave();
    w.give("away", day(20), { scheduleId: "icu" });
    expect((await cancel(w)).status).toBe(200);
    expect(w.statusOf(w.shift)).toBe("cancelled");
  });

  it.each([
    ["today", "2026-03-02", "assigned"],
    ["to come", "2026-04-01", "cancelled"],
  ])("a hire date %s", async (_when, hireDate, status) => {
    const w = await onLeave({ hireDate });
    expect((await cancel(w)).status).toBe(200);
    expect(w.statusOf(w.shift)).toBe(status);
  });
});
