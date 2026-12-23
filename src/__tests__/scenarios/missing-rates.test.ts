/**
 * The options list tells the page for how many staff a pay rate is missing over
 * the two schedules it compares, and gives no dollar difference then.
 */
import { describe, expect, it, vi } from "vitest";
import { request, useSwapDatabase } from "../helpers/swap-world";
import { day, fillWorld } from "../helpers/fill-world";

vi.setConfig({ testTimeout: 60_000 });
useSwapDatabase();

async function options(rates: Record<string, number | null>, offered = true) {
  const w = await fillWorld();
  for (const [id, hourlyRate] of Object.entries(rates))
    w.person(id, { hourlyRate });
  const shiftId = w.addShift(day(4));
  const other = w.addShift(day(6));
  const figures = {
    staffOvertime: 0,
    mostOvertime: { count: 0, staffIds: [] },
    mostUnmetPreferences: { count: 0, staffIds: [] },
    unmetPreferences: 0,
    mostWeekendShifts: { count: 0, staffIds: [] },
    regularWeekendShifts: 0,
  };
  const row = (name: string, staffId: string, isOffered: boolean | null) => ({
    scheduleId: "ms",
    name,
    status: "draft" as const,
    offered: isOffered,
    fairnessFigures: figures,
    assignmentSnapshot: [
      [shiftId, staffId],
      [other, "both"],
    ].map(([shift, staff]) => ({
      shiftId: shift,
      staffId: staff,
      isChargeNurse: false,
      isOvertime: false,
      isFloat: false,
    })),
  });
  w.db
    .insert(w.schema.scenario)
    .values([
      row("Fairness Optimized", "fair", null),
      row("Cost Optimized", "cost", offered),
    ])
    .run();
  const { GET } = await import("@/app/api/scenarios/route");
  const res = await GET(request("GET", "/api/scenarios?scheduleId=ms"));
  const rows = await res.json();
  return rows.find((r: { name: string }) => r.name === "Cost Optimized");
}

describe("GET /api/scenarios with missing pay rates", () => {
  it("counts each person once over both schedules, and compares no dollars", async () => {
    const cost = await options({ fair: null, cost: null, both: null });
    expect(cost.staffWithoutRate).toBe(3);
    expect(cost.costDifferenceFromFairness).toBeNull();
  });

  it("counts a missing rate on the Fairness side alone", async () => {
    const cost = await options({ fair: null, cost: 40, both: 40 });
    expect(cost.staffWithoutRate).toBe(1);
    expect(cost.costDifferenceFromFairness).toBeNull();
  });

  it("is 0 with every rate on file, and the difference is given", async () => {
    const cost = await options({ fair: 50, cost: 40, both: 40 });
    expect(cost.staffWithoutRate).toBe(0);
    expect(cost.costDifferenceFromFairness).toBe(-120);
  });

  it("is given for a Cost option that was not offered too", async () => {
    const cost = await options({ fair: null, cost: 40, both: 40 }, false);
    expect(cost.staffWithoutRate).toBe(1);
  });
});
