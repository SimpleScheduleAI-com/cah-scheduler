/**
 * The screens ask the record rule (src/lib/history/record-schedules.ts) which
 * schedule is real, and nothing else (1.37.0): a first draft that a second one
 * replaced, an empty draft made after the real one, a posted schedule archived
 * since. Dashboard, badges, To do, Callouts, leader summary, analytics and the
 * manager's list of shifts to swap. Real routes, scratch database. Mar 10, noon.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LeaderSummary } from "@/lib/leader/leader-summary";
import type { ManagerQueue } from "@/lib/queue/queue-line";
import { day } from "../helpers/fill-world";
import { leaveWorld, setUpLeaveDatabase } from "../helpers/leave-world";
import { request } from "../helpers/swap-world";

vi.setConfig({ testTimeout: 60_000 });
setUpLeaveDatabase();
beforeEach(() => {
  vi.setSystemTime(new Date(2026, 2, 10, 12, 0, 0));
});

/** Med-Surg "ms" is the second draft of March, "first" the one made before it. */
async function twoDrafts() {
  const w = await leaveWorld();
  const { db, schema, eq } = w;
  for (const id of ["ann", "bea", "cyd"]) w.person(id, { hourlyRate: 40 });
  const set = (
    id: string,
    values: Partial<typeof schema.schedule.$inferInsert>,
  ) =>
    db
      .update(schema.schedule)
      .set(values)
      .where(eq(schema.schedule.id, id))
      .run();
  set("ms", { status: "draft", createdAt: "2026-02-10 08:00:00" });
  w.addSchedule("first", "draft");
  set("first", { createdAt: "2026-02-01 08:00:00" });
  // In both drafts Ann works Mar 12; Bea is called out of each on Mar 13.
  for (const id of ["first", "ms"]) {
    w.work("ann", day(12), id);
    w.calloutRow(w.work("bea", day(13), id));
    w.openShiftRow(w.work("cyd", day(14), id));
  }
  return { ...w, set };
}

const get = async <T>(
  route: { GET: (r: Request) => Promise<Response> | Response },
  url: string,
) => (await (await route.GET(request("GET", url))).json()) as T;
const read = async () => {
  const [dashboard, notifications, queue, leader, callouts, opens] =
    await Promise.all([
      import("@/app/api/dashboard/route"),
      import("@/app/api/notifications/route"),
      import("@/app/api/queue/route"),
      import("@/app/api/leader/route"),
      import("@/app/api/callouts/route"),
      import("@/app/api/open-shifts/route"),
    ]);
  const q = await get<ManagerQueue>(queue, "/api/queue");
  type Listed = { counted: boolean }[];
  const counted = (list: Listed) => list.filter((x) => x.counted).length;
  return {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    dash: await get<any>(dashboard, "/api/dashboard"),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    menu: await get<any>(notifications as never, "/api/notifications"),
    lines: [...q.toDo, ...q.waiting, ...q.over],
    leader: (await get<LeaderSummary>(leader, "/api/leader")).units[0],
    callouts: counted(await get<Listed>(callouts as never, "/api/callouts")),
    openShifts: counted(await get<Listed>(opens as never, "/api/open-shifts")),
  };
};
const scheduleIds = (lines: { shiftId: string | null }[]) => [
  ...new Set(
    lines.flatMap((l) => (l.shiftId ? [l.shiftId.split("|")[0]] : [])),
  ),
];

describe("two drafts of the same dates", () => {
  it("only the newest one's callouts and open shifts wait, on every page", async () => {
    await twoDrafts();
    const all = await read();
    expect(scheduleIds(all.lines)).toEqual(["ms"]);
    expect(all.callouts).toBe(1);
    expect(all.openShifts).toBe(1);
    expect(all.dash.openCallouts).toBe(1);
    expect(all.menu.openCallouts).toBe(1);
    expect(all.dash.unitCards[0].scheduleInfo.id).toBe("ms");
    expect(all.leader.schedule!.id).toBe("ms");
    expect(all.leader.figures!.callouts.stillOpen).toBe(1);
  });

  it("an empty draft made last does not hide the one people work in", async () => {
    const w = await twoDrafts();
    w.addSchedule("empty", "draft");
    w.set("empty", { createdAt: "2026-02-20 08:00:00" });
    w.addShift(day(12), "ms-day", "empty");
    const all = await read();
    expect(all.dash.unitCards[0].scheduleInfo.id).toBe("ms");
    expect(all.leader.schedule!.id).toBe("ms");
    expect(scheduleIds(all.lines)).toEqual(["ms"]);
  });

  it("when nobody works in any draft yet, the newest is shown, empty", async () => {
    const w = await leaveWorld();
    w.db.delete(w.schema.schedule).run();
    w.addSchedule("empty", "draft");
    w.addShift(day(12), "ms-day", "empty");
    const { dash, leader } = await read();
    expect(dash.unitCards[0].scheduleInfo.id).toBe("empty");
    expect(dash.unitCards[0].openPlaces).toBe(1);
    expect(leader.figures!.coverage.period.open).toBe(1);
  });

  it("the manager's swap list offers each of her shifts once, from the real draft", async () => {
    await twoDrafts();
    const route = await import("@/app/api/assignments/route");
    const shifts = await get<{ scheduleId: string; date: string }[]>(
      route,
      "/api/assignments?staffId=ann",
    );
    expect(shifts.map((s) => [s.date, s.scheduleId])).toEqual([
      [day(12), "ms"],
    ]);
  });
});

describe("a posted schedule archived in the middle of its dates, and a new draft", () => {
  async function archivedSince() {
    const w = await twoDrafts();
    w.set("first", {
      status: "archived",
      publishedAt: "2026-02-20T10:00:00.000Z",
    });
    // Mar 4 was worked under the posted one; the new draft has that day too.
    w.calloutRow(w.work("bea", day(4), "first"));
    w.work("ann", day(5), "first");
    w.calloutRow(w.work("bea", day(4), "ms"));
    w.work("ann", day(5), "ms");
    return w;
  }

  it("the days worked under it count once, and the rest is the draft's", async () => {
    await archivedSince();
    const { loadAllSchedules } = await import("@/lib/schedules/current-db");
    const { countedShifts } = await import("@/lib/staffing/schedule-work");
    const counted = countedShifts(["first", "ms"], loadAllSchedules());
    expect(counted.map((s) => [s.date, s.scheduleId])).toEqual([
      [day(4), "first"],
      [day(5), "first"],
      [day(12), "ms"],
      [day(13), "ms"],
      [day(14), "ms"],
    ]);
    const all = await read();
    // Nothing of the archived one waits, nor of the draft's days before it.
    expect(scheduleIds(all.lines)).toEqual(["ms"]);
    expect(all.callouts).toBe(1);
    expect(all.dash.openCallouts).toBe(1);
    expect(all.leader.figures!.callouts.stillOpen).toBe(1);
  });

  it("the callout trend of analytics counts real work only", async () => {
    await archivedSince();
    const route = await import("@/app/api/analytics/route");
    const trend = async (id: string) =>
      (
        await get<{ calloutTrend: { value: number }[] }>(
          route,
          `/api/analytics?scheduleId=${id}`,
        )
      ).calloutTrend.reduce((n, w) => n + w.value, 0);
    expect(await trend("first")).toBe(1); // Mar 4, not Mar 13
    expect(await trend("ms")).toBe(1); // Mar 13, not Mar 4
  });
});
