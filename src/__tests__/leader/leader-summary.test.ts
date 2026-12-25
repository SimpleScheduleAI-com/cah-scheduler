/**
 * The leader summary reads one period of the hospital, writes nothing, and
 * gives the numbers the dashboard and the schedule page give.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { authorize } from "@/lib/auth/roles";
import { request, swapWorld, useSwapDatabase } from "../helpers/swap-world";

vi.setConfig({ testTimeout: 30_000 });
useSwapDatabase();

/** Tue, Mar 10, 11 pm in Texas; already Wed, Mar 11 in UTC. */
beforeEach(() => {
  vi.useFakeTimers({
    toFake: ["Date"],
    now: new Date("2026-03-11T04:00:00Z"),
  });
});
afterEach(() => {
  vi.useRealTimers();
});

async function world(rates = true) {
  const w = await swapWorld();
  const { db, schema } = w;
  const hourlyRate = rates ? 40 : null;
  w.person("ann", { hourlyRate });
  w.person("bea", { hourlyRate });
  w.person("lead", {
    hourlyRate,
    icuCompetencyLevel: 5,
    isChargeNurseQualified: true,
  });
  w.person("tess", {
    hourlyRate: rates ? 100 : null,
    employmentType: "agency",
    homeUnit: null,
  });
  w.person("cat", { homeUnit: "ICU", hourlyRate });
  // Ann: Monday to Thursday, 48 hours, the last one overtime (8 h over 40).
  for (const d of ["09", "10", "11"]) w.give("ann", `2026-03-${d}`);
  w.give("ann", "2026-03-12", { isOvertime: true });
  // Weekends: Ann three, Bea one.
  for (const d of ["14", "21", "28"]) w.give("ann", `2026-03-${d}`);
  w.give("bea", "2026-03-15");
  w.give("lead", "2026-03-16", { isChargeNurse: true });
  w.give("tess", "2026-03-17");
  w.give("cat", "2026-03-17", { scheduleId: "icu" });

  db.insert(schema.publicHoliday)
    .values({ name: "Founders Day", date: "2026-03-17", year: 2026 })
    .run();
  const call = (
    n: number,
    over: Partial<typeof schema.callout.$inferInsert>,
  ) => {
    const a = w.give("bea", `2026-03-${n}`, { status: "called_out" });
    db.insert(schema.callout)
      .values({
        assignmentId: a,
        staffId: "bea",
        shiftId: `ms-2026-03-${n}`,
        reason: "sick",
        ...over,
      })
      .run();
  };
  call(17, {
    status: "filled",
    replacementSource: "agency",
    replacementStaffId: "tess",
  });
  call(16, {
    status: "filled",
    replacementSource: "overtime",
    replacementStaffId: "lead",
  });
  call(18, { status: "open" });
  call(19, { status: "unfilled_approved" });
  call(20, {
    status: "unfilled_approved",
    escalationStepsTaken: [
      {
        step: "closed_without_replacement",
        attempted: true,
        result: "Logged by mistake",
        timestamp: "2026-03-09T10:00:00Z",
      },
    ],
  });
  return w;
}

type Summary = import("@/lib/leader/leader-summary").LeaderSummary;
const leader = async (query = ""): Promise<Summary> => {
  const route = await import("@/app/api/leader/route");
  return (await route.GET(request("GET", `/api/leader${query}`))).json();
};

describe("the leader summary", () => {
  it("gives the dashboard's numbers, per unit and for the hospital", async () => {
    await world();
    const summary = await leader();
    const route = await import("@/app/api/dashboard/route");
    const dash = await (
      await route.GET(request("GET", "/api/dashboard"))
    ).json();
    type Card = Record<string, number> & { toCome: object };
    const same = (
      figures: Summary["hospital"],
      card: Card & { laborCost: { total: number } },
    ) => {
      const { period, split } = figures!.coverage;
      expect(period).toMatchObject({
        needed: card.totalSlots,
        filled: card.filledSlots,
        open: card.openPlaces,
        fillRate: card.fillRate,
        noCharge: card.noChargeShifts,
        noSupervisor: card.noSupervisorShifts,
        needAttention: card.shiftsNeedAttention,
        shifts: card.totalShifts,
      });
      expect(split!.toCome).toEqual(card.toCome);
      expect(split!.soFar.needed + split!.toCome.needed).toBe(period.needed);
      expect(figures!.callouts.stillOpen).toBe(card.openCallouts);
      expect(figures!.cost.total).toBe(card.laborCost.total);
    };
    summary.units.forEach((u, i) => same(u.figures, dash.unitCards[i]));
    same(summary.hospital, dash);
    expect(summary.units.map((u) => u.unit)).toEqual(["Med-Surg", "ICU"]);

    // The To do list holds the same shifts that need attention.
    const { loadManagerQueue } = await import("@/lib/queue/manager-queue");
    const listed = new Set(
      loadManagerQueue()
        .toDo.filter((l) => l.gaps.length > 0)
        .map((l) => l.shiftId),
    );
    expect(listed.size).toBe(
      summary.hospital!.coverage.split!.toCome.needAttention,
    );
  });

  it("splits at the hospital's clock: today's day shift is over at 11 pm", async () => {
    await world();
    const { soFar } = (await leader()).units[0].figures!.coverage.split!;
    expect(soFar.shifts).toBe(2); // Mar 9 and 10
  });

  it("callouts, agency, overtime and cost", async () => {
    await world();
    const { figures } = (await leader()).units[0];
    expect(figures!.callouts).toEqual({
      total: 4, // the one logged by mistake was none
      byStaff: 1,
      byAgency: 1,
      notFilled: 1,
      stillOpen: 1,
      withdrawn: 1,
    });
    expect(figures!.agency).toEqual({ shifts: 1, hours: 12 });
    // The week of Mar 9: Ann works Mon-Thu and Sat, 60 hours.
    expect(figures!.overtime).toEqual({ shifts: 1, hours: 20 });
    const { cost } = figures!;
    expect(cost.agency).toBe(1200);
    expect(cost.staffOvertime).toBe(20 * 20);
    expect(cost.staffRegular + cost.staffOvertime + cost.agency).toBe(
      cost.total,
    );
  });

  it("without pay rates no dollar is claimed; the hours stay", async () => {
    await world(false);
    const { costFigure } = await import("@/lib/cost/format");
    const { hospital } = await leader();
    expect(costFigure(hospital!.cost).kind).toBe("add-rates");
    expect(hospital!.agency.hours).toBe(12);
    expect(hospital!.overtime.hours).toBe(20);
  });

  it("fairness is what the schedule page says of the same schedule", async () => {
    const w = await world();
    const { fairness } = (await leader()).units[0];
    const page = await import("@/app/api/schedules/[id]/route");
    const pageOf = async (id: string) =>
      (
        await page.GET(request("GET", `/api/schedules/${id}`), {
          params: Promise.resolve({ id }),
        })
      ).json();
    const ms = await pageOf("ms");
    expect(fairness!.weekendShare).toEqual(ms.weekendShare);
    expect(fairness!.weekendShare).toMatchObject({ fewest: 0, most: 3 });
    expect(fairness!.names).toEqual(ms.shareNames);
    // 3 per 6 weeks, scaled to the 20 days that have shifts.
    expect(fairness!.overLimit).toEqual({ limit: 1, names: ["ann Test"] });
    expect(fairness!.inARow).toEqual({ max: 2, names: ["ann Test"] });
    // No earlier schedule: this schedule's own holiday is counted.
    expect(fairness!.holidayShare).toBeNull();
    expect(fairness!.holidaysHere).toEqual({ fewest: 0, most: 0 });
    // Cat worked it in ICU.
    expect((await leader()).units[1].fairness!.holidaysHere).toEqual({
      fewest: 1,
      most: 1,
    });

    // With February on record: six months, twelve months, and runs across the join.
    w.db
      .insert(w.schema.schedule)
      .values({
        id: "feb",
        name: "February",
        startDate: "2026-02-02",
        endDate: "2026-03-01",
        unit: "Med-Surg",
        status: "published",
        publishedAt: "2026-01-20T10:00:00.000Z",
      })
      .run();
    w.db
      .insert(w.schema.publicHoliday)
      .values({ name: "Winter Day", date: "2026-02-16", year: 2026 })
      .run();
    w.db
      .insert(w.schema.shiftDefinition)
      .values({
        id: "feb-day",
        name: "Day Shift",
        shiftType: "day",
        startTime: "07:00",
        endTime: "19:00",
        durationHours: 12,
        unit: "Med-Surg",
        requiredStaffCount: 1,
      })
      .run();
    w.give("bea", "2026-02-16", { scheduleId: "feb" });
    for (const d of ["02-21", "02-28", "03-07"])
      w.give("lead", `2026-${d}`, {
        scheduleId: d === "03-07" ? "ms" : "feb",
      });
    const after = (await leader()).units[0].fairness!;
    const now = await pageOf("ms");
    expect(after.weekendShare).toEqual(now.weekendShare);
    expect(after.weekendShare!.sixMonths).toBeDefined();
    expect(after.holidayShare).toEqual(now.holidayShare);
    expect(after.holidayShare).toMatchObject({ fewest: 0, most: 1 });
    expect(after.inARow.names).toEqual(["ann Test", "lead Test"]);
    expect(now.weekendRunsLine).toContain("2 regular nurses over 2");
    expect(now.historyLine).toBe(after.history);
    expect(after.history).toBe(
      "Looked back at: February (Med-Surg, published)",
    );
  });

  it("periods: today's by default, any other by its dates, with its status", async () => {
    const w = await world();
    w.db
      .update(w.schema.schedule)
      .set({ publishedAt: "2026-02-20T02:00:00.000Z" })
      .where(w.eq(w.schema.schedule.id, "ms"))
      .run();
    w.db
      .insert(w.schema.exceptionLog)
      .values({
        entityType: "schedule",
        entityId: "ms",
        action: "published",
        description: "x",
        performedBy: "nurse_manager",
      })
      .run();
    w.db
      .insert(w.schema.schedule)
      .values({
        id: "next",
        name: "Med-Surg April",
        startDate: "2026-03-30",
        endDate: "2026-04-26",
        unit: "Med-Surg",
        status: "draft",
      })
      .run();
    const now = await leader();
    expect(now.period).toEqual({
      key: "2026-03-02_2026-03-29",
      label: "Mar 2 – Mar 29, 2026",
      holdsToday: true,
    });
    // 02:00 UTC on Feb 20 is still Feb 19 at the hospital.
    expect(now.units[0].status).toBe(
      "Published on Thu, Feb 19 by the nurse manager",
    );
    expect(now.periods.map((p) => p.key)).toEqual([
      "2026-03-30_2026-04-26",
      "2026-03-02_2026-03-29",
    ]);

    const next = await leader("?period=2026-03-30_2026-04-26");
    expect(next.units.map((u) => [u.schedule?.id, u.status])).toEqual([
      ["next", "Draft, not published"],
      [undefined, "No schedule"],
    ]);
    expect(next.units[0].figures!.coverage.split).toBeNull();
    expect(next.units[1].figures).toBeNull();
    // A period that does not exist gives the default one.
    expect((await leader("?period=x")).period).toEqual(now.period);
  });

  it("an empty hospital has no period", async () => {
    const w = await swapWorld();
    w.db.delete(w.schema.schedule).run();
    expect(await leader()).toMatchObject({
      period: null,
      units: [],
      hospital: null,
    });
  });

  it("writes nothing", async () => {
    const w = await world();
    const before = w.everything();
    await leader();
    expect(w.everything()).toEqual(before);
  });

  it("is for managers only, like the To do list", () => {
    for (const path of [
      "/leader",
      "/api/leader",
      "/queue",
      "/api/queue",
      "/api/prn-availability/missing",
    ]) {
      expect(authorize(path, "GET", "nurse"), path).toBe("deny");
      expect(authorize(path, "GET", "manager"), path).toBe("allow");
    }
  });
});
