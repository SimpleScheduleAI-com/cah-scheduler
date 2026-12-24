/**
 * An option's figures are stored when it is made and never worked out again.
 * When the schedule, or an earlier schedule they were counted with, has changed
 * since, the card and the options list say so in one line (1.37.0). Real routes,
 * scratch database, Mon, Mar 2.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { StaleFiguresNote } from "@/components/schedule/stale-figures-note";
import type { FairnessFigures } from "@/lib/scenarios/fairness-order";
import { day } from "../helpers/fill-world";
import { leaveWorld, setUpLeaveDatabase } from "../helpers/leave-world";
import { request } from "../helpers/swap-world";

vi.setConfig({ testTimeout: 60_000 });
setUpLeaveDatabase();

const MADE = "2026-02-27 15:30:00";
const read = (
  schedules: { name: string; unit: string; posted: boolean }[],
): FairnessFigures => ({
  staffOvertime: 0,
  mostOvertime: { count: 0, staffIds: [] },
  mostUnmetPreferences: { count: 0, staffIds: [] },
  unmetPreferences: 0,
  mostWeekendShifts: { count: 0, staffIds: [] },
  regularWeekendShifts: 0,
  history: { before: "2026-03-02", from: "2025-09-01", schedules },
});

/** Med-Surg's March has two options, counted with February (a draft then). */
async function world() {
  const w = await leaveWorld();
  const { db, schema, eq } = w;
  for (const id of ["ann", "bea"]) w.person(id);
  w.addSchedule("feb", "draft");
  db.update(schema.schedule)
    .set({
      name: "February",
      startDate: "2026-02-02",
      endDate: "2026-03-01",
      createdAt: "2026-01-20 09:00:00",
    })
    .where(eq(schema.schedule.id, "feb"))
    .run();
  const febShift = w.work("ann", "2026-02-10", "feb");
  const own = w.work("bea", day(9));
  const log = (
    entityType: (typeof schema.exceptionLog.$inferInsert)["entityType"],
    entityId: string,
    action: (typeof schema.exceptionLog.$inferInsert)["action"],
    over: Partial<typeof schema.exceptionLog.$inferInsert> = {},
  ) =>
    db
      .insert(schema.exceptionLog)
      .values({ entityType, entityId, action, description: "x", ...over })
      .run();
  // Before the options were made: a hand change of both. Says nothing.
  log("assignment", own, "manual_assignment", { createdAt: MADE });
  log("assignment", febShift, "manual_assignment", { createdAt: MADE });
  for (const name of ["Fairness Optimized", "Cost Optimized"])
    db.insert(schema.scenario)
      .values({
        id: name,
        scheduleId: "ms",
        name,
        createdAt: MADE,
        offered: name === "Cost Optimized" ? true : null,
        assignmentSnapshot: [],
        fairnessFigures: read([
          { name: "February", unit: "Med-Surg", posted: false },
        ]),
      })
      .run();
  log("schedule", "ms", "schedule_auto_generated", { createdAt: MADE });
  const stale = async () => {
    const route = await import("@/app/api/scenarios/route");
    const rows = (await (
      await route.GET(request("GET", "/api/scenarios?scheduleId=ms"))
    ).json()) as { figuresChangedSince: boolean }[];
    expect(rows).toHaveLength(2);
    return rows.map((r) => r.figuresChangedSince);
  };
  return { ...w, own, febShift, log, stale };
}
const YES = [true, true];
const NO = [false, false];

describe("figures stored on an option", () => {
  it("are today's while nothing changed, also when the schedules are published", async () => {
    const w = await world();
    expect(await w.stale()).toEqual(NO);
    for (const id of ["feb", "ms"]) {
      w.db
        .update(w.schema.schedule)
        .set({ status: "published", publishedAt: "2026-03-02T18:00:00.000Z" })
        .where(w.eq(w.schema.schedule.id, id))
        .run();
      w.log("schedule", id, "published");
    }
    expect(await w.stale()).toEqual(NO);
  });

  it("are old after a change of the schedule itself: a callout, a leave", async () => {
    const w = await world();
    const route = await import("@/app/api/callouts/route");
    const res = await route.POST(
      request("POST", "/api/callouts", {
        assignmentId: w.own,
        staffId: "bea",
        shiftId: w.assignmentRow(w.own).shiftId,
        reason: "sick",
      }),
    );
    expect(res.status).toBe(201);
    expect(await w.stale()).toEqual(YES);
  });

  it("are old after a nurse is taken off the earlier schedule by hand", async () => {
    const w = await world();
    const route = await import("@/app/api/schedules/[id]/assignments/route");
    const res = await route.DELETE(
      request(
        "DELETE",
        `/api/schedules/feb/assignments?assignmentId=${w.febShift}`,
      ),
    );
    expect(res.status).toBe(200);
    expect(await w.stale()).toEqual(YES);
  });

  it("are old when the earlier schedule is generated again", async () => {
    const w = await world();
    w.log("schedule", "feb", "schedule_auto_generated");
    expect(await w.stale()).toEqual(YES);
  });

  it("are old when another schedule counts in the place of the earlier one", async () => {
    const second = await world();
    second.addSchedule("feb2", "draft");
    second.db
      .update(second.schema.schedule)
      .set({
        name: "February, second try",
        startDate: "2026-02-02",
        endDate: "2026-03-01",
        createdAt: "2026-03-01 09:00:00",
      })
      .where(second.eq(second.schema.schedule.id, "feb2"))
      .run();
    second.work("ann", "2026-02-11", "feb2");
    expect(await second.stale()).toEqual(YES);
  });

  it("start again from an option that is applied; a change after it counts", async () => {
    const w = await world();
    w.log("assignment", w.own, "manual_assignment");
    expect(await w.stale()).toEqual(YES);
    w.log("scenario", "Cost Optimized", "scenario_applied");
    expect(await w.stale()).toEqual(NO);
    w.log("assignment", w.own, "manual_assignment");
    expect(await w.stale()).toEqual(YES);
  });

  it("are not touched by a change of a schedule they never read", async () => {
    const w = await world();
    const icu = w.work("ann", day(9), "icu");
    w.log("assignment", icu, "manual_assignment");
    expect(await w.stale()).toEqual(NO);
  });
});

describe("the line", () => {
  it("says when the options were made, and where today's figures are", () => {
    const html = renderToStaticMarkup(
      createElement(StaleFiguresNote, { madeAt: "2026-12-24T07:53:00" }),
    );
    expect(html).toContain(
      "These figures are from when the options were made (Dec 24, 2026, 7:53 AM). The schedule or an earlier schedule has changed since; the schedule page shows today&#x27;s figures.",
    );
  });
});
