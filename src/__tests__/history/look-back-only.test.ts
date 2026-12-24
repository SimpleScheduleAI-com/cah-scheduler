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

describe("runs that go on into the schedule that follows", () => {
  const LINE =
    'Counting the schedule that follows ("later"), 1 nurse works more than 2 weekends in a row: becky Test.';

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
      'Counting the schedules that follow ("ICU Apr" and "Med-Surg Apr"), 2 nurses work more than 2 weekends in a row: Ann Lee, Bea Cruz.',
    );
  });
});
