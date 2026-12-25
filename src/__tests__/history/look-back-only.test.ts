/**
 * A schedule's fairness figures look back, never ahead (1.37.0). The final walk
 * through the app met a January page that said "2 nurses over 2 weekends in a row
 * (longest 3)" and "No earlier schedule found", beside a card that said "none
 * over 2": the page counted a later February draft. The run belongs to February,
 * whose page looks back at January and says so. Scratch database.
 */
import { describe, expect, it, vi } from "vitest";
import { runsIntoNextLine } from "@/lib/scenarios/variant-wording";
import { leaveWorld, setUpLeaveDatabase } from "../helpers/leave-world";
import { request } from "../helpers/swap-world";

vi.setConfig({ testTimeout: 60_000 });
setUpLeaveDatabase();

async function world() {
  const w = await leaveWorld();
  const dates = (id: string, startDate: string, endDate: string) =>
    w.db
      .update(w.schema.schedule)
      .set({ startDate, endDate })
      .where(w.eq(w.schema.schedule.id, id))
      .run();
  dates("ms", "2026-03-02", "2026-03-29");
  w.addSchedule("later", "draft");
  dates("later", "2026-03-30", "2026-04-26");
  w.person("becky");
  // The last two weekends of March, and the first of April in the later draft.
  w.work("becky", "2026-03-21");
  w.work("becky", "2026-03-28");
  const { scheduleFairness } =
    await import("@/lib/scenarios/schedule-fairness");
  const { buildContext } = await import("@/lib/engine/rule-engine");
  const { consecutiveWeekendRule } =
    await import("@/lib/engine/rules/weekend-holiday-fairness");
  const runs = (id: string) => {
    const { longest, over } = scheduleFairness(id).fairness!.weekendRuns;
    return {
      longest: longest.count,
      over,
      flagged: consecutiveWeekendRule.evaluate(buildContext(id)).length,
    };
  };
  /** The line on the schedule page and on the card of an option with the same shifts. */
  const lines = async () => {
    const { schema, db, eq } = w;
    db.delete(schema.scenario).run();
    db.insert(schema.scenario)
      .values({
        scheduleId: "ms",
        name: "Fairness Optimized",
        assignmentSnapshot: db
          .select()
          .from(schema.assignment)
          .where(eq(schema.assignment.scheduleId, "ms"))
          .all()
          .map((a) => ({
            shiftId: a.shiftId,
            staffId: a.staffId,
            isChargeNurse: false,
            isOvertime: false,
          })),
      })
      .run();
    const page = await import("@/app/api/schedules/[id]/route");
    const cards = await import("@/app/api/scenarios/route");
    const onPage = (
      await (
        await page.GET(request("GET", "/api/schedules/ms"), {
          params: Promise.resolve({ id: "ms" }),
        })
      ).json()
    ).runsIntoNextLine as string | null;
    const [card] = await (
      await cards.GET(request("GET", "/api/scenarios?scheduleId=ms"))
    ).json();
    return [onPage, card.runsIntoNextLine as string | null];
  };
  return { ...w, runs, lines, dates };
}

describe("weekends in a row", () => {
  it("of a schedule do not run on into a later one; the later one counts them", async () => {
    const w = await world();
    expect(w.runs("ms")).toEqual({ longest: 2, over: [], flagged: 0 });
    w.work("becky", "2026-04-04", "later");
    expect(w.runs("ms")).toEqual({ longest: 2, over: [], flagged: 0 });
    expect(w.runs("later")).toEqual({
      longest: 3,
      over: ["becky"],
      flagged: 1,
    });
  });

  it("the builder still sees the later schedule, so it can avoid the run", async () => {
    const w = await world();
    w.work("becky", "2026-04-04", "later");
    const { buildSchedulerContext } = await import("@/lib/engine/scheduler");
    const { weekendRunObjective } =
      await import("@/lib/engine/scheduler/weekend-runs");
    const context = buildSchedulerContext("ms");
    const rows = ["2026-03-21", "2026-03-28"].map((date) => ({
      shiftId: date,
      staffId: "becky",
      date,
      shiftType: "day",
      startTime: "07:00",
      endTime: "19:00",
      durationHours: 12,
      unit: "Med-Surg",
      isChargeNurse: false,
      isOvertime: false,
      isFloat: false,
      floatFromUnit: null,
    }));
    expect(weekendRunObjective(rows, context)).not.toEqual(
      weekendRunObjective(rows.slice(1), context),
    );
  });
});

describe("the later weekends the builder reads (1.37.3)", () => {
  const LAST = "2026-03-28";
  const [FIRST, SECOND, THIRD] = ["2026-04-04", "2026-04-11", "2026-04-18"];

  /** The later weekends of "becky" the builder has, and how many rows it seeds after the end. */
  async function read() {
    const { buildSchedulerContext } = await import("@/lib/engine/scheduler");
    const { weekendRunObjective } =
      await import("@/lib/engine/scheduler/weekend-runs");
    const context = buildSchedulerContext("ms");
    const own = [{ staffId: "becky", date: LAST }] as unknown as Parameters<
      typeof weekendRunObjective
    >[0];
    return {
      over: weekendRunObjective(own, context).totalOver,
      rowsAfter: context.priorAssignments!.filter((r) => r.date > "2026-03-29")
        .length,
      weekends: [...(context.laterWeekends?.worked.get("becky") ?? [])].sort(),
    };
  }

  it("go as far as the run; the rows for rest and hours stay the 7 days", async () => {
    const w = await world();
    expect(await read()).toEqual({ over: 0, rowsAfter: 0, weekends: [] });
    for (const date of [FIRST, SECOND, THIRD]) w.work("becky", date, "later");
    expect(await read()).toEqual({
      over: 2,
      rowsAfter: 1,
      weekends: [FIRST, SECOND, THIRD],
    });
  });

  it.each(["cancelled", "called_out", "swapped"] as const)(
    "leave out a shift that is %s: the run stops there",
    async (status) => {
      const w = await world();
      w.work("becky", FIRST, "later");
      w.work("becky", SECOND, "later", { status });
      w.work("becky", THIRD, "later");
      expect(await read()).toMatchObject({ over: 0, weekends: [FIRST, THIRD] });
    },
  );

  it("come from the real schedules of every unit and date", async () => {
    const w = await world();
    w.work("becky", FIRST, "later");
    w.work("becky", SECOND, "later");
    const set = (
      id: string,
      values: Partial<typeof w.schema.schedule.$inferInsert>,
    ) =>
      w.db
        .update(w.schema.schedule)
        .set(values)
        .where(w.eq(w.schema.schedule.id, id))
        .run();
    expect((await read()).over).toBe(1);
    // Archived without having been posted: nobody's work. After posting: worked.
    set("later", { status: "archived" });
    expect((await read()).over).toBe(0);
    set("later", { publishedAt: "2026-03-01T00:00:00Z" });
    expect((await read()).over).toBe(1);
    // A second posted schedule takes its place, and she is off in it.
    w.addSchedule("newer", "published");
    w.dates("newer", "2026-03-30", "2026-04-26");
    set("newer", { publishedAt: "2026-03-02T00:00:00Z" });
    expect((await read()).over).toBe(0);
    // In another unit it is work besides: she has the first weekend here, the second there.
    set("newer", { unit: "ICU" });
    set("later", { endDate: "2026-04-05" });
    expect((await read()).over).toBe(0);
    w.work("becky", SECOND, "newer");
    expect((await read()).over).toBe(1);
  });

  it("never reach the rules, which look back", async () => {
    const w = await world();
    w.work("becky", FIRST, "later");
    const { buildContext } = await import("@/lib/engine/rule-engine");
    expect(buildContext("ms")).not.toHaveProperty("laterWeekends");
  });
});

describe("runs that go on into the schedule that follows", () => {
  const LINE =
    'With the schedule that follows ("later"), 1 regular nurse works more than 2 weekends in a row: becky Test.';

  it("are said on the page and on the card, the headline stays as it is", async () => {
    const w = await world();
    w.work("becky", "2026-04-04", "later");
    expect(await w.lines()).toEqual([LINE, LINE]);
    expect(w.runs("ms")).toEqual({ longest: 2, over: [], flagged: 0 });
  });

  it("count all of the later weekends, not only the first week's", async () => {
    const w = await world();
    w.db.delete(w.schema.assignment).run();
    w.work("becky", "2026-03-28");
    w.work("becky", "2026-04-04", "later");
    expect(await w.lines()).toEqual([null, null]);
    w.work("becky", "2026-04-11", "later");
    expect(await w.lines()).toEqual([LINE, LINE]);
  });

  it("say nothing without one: no later schedule, no run across, a draft that was replaced", async () => {
    const w = await world();
    expect(await w.lines()).toEqual([null, null]);
    // She has a free weekend between the two.
    w.work("becky", "2026-04-11", "later");
    expect(await w.lines()).toEqual([null, null]);
    w.work("becky", "2026-04-04", "later");
    expect(await w.lines()).toEqual([LINE, LINE]);
    w.db
      .update(w.schema.schedule)
      .set({ status: "archived" })
      .where(w.eq(w.schema.schedule.id, "later"))
      .run();
    expect(await w.lines()).toEqual([null, null]);
  });

  it("in words, for several nurses and schedules", () => {
    expect(runsIntoNextLine(null)).toBeNull();
    expect(
      runsIntoNextLine({
        limit: 2,
        schedules: ["ICU Apr", "Med-Surg Apr"],
        nurses: ["Ann Lee", "Bea Cruz"],
      }),
    ).toBe(
      'With the schedules that follow ("ICU Apr" and "Med-Surg Apr"), 2 regular nurses work more than 2 weekends in a row: Ann Lee, Bea Cruz.',
    );
  });
});
