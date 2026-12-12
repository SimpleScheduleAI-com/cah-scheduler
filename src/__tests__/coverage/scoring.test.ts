/**
 * bestPickAdjustment — the shared fatigue/fairness/OT-cost brain both rankers
 * use (founder direction 2026-08-15: "sometimes the best pick can be better").
 *
 * Contract pinned here:
 * - every applied penalty emits a human-readable note (no silent ranking)
 * - penalties are tie-breaker sized, capped, and only fire past thresholds
 * - a fresh, fair, straight-time candidate gets delta 0 and no notes
 */
import { describe, it, expect, vi } from "vitest";

// countRecentPickups touches the DB; bestPickAdjustment must stay pure. Mock
// @/db so importing the module never opens a SQLite file in unit tests.
vi.mock("@/db", () => ({ db: {} }));
vi.mock("@/db/schema", () => ({ callout: {}, openShift: {} }));
vi.mock("drizzle-orm", () => ({
  eq: vi.fn(),
  and: vi.fn(),
  gte: vi.fn(),
  isNotNull: vi.fn(),
}));

import {
  bestPickAdjustment,
  byCostOrder,
  sameLicenseAdjustment,
  SAME_LICENSE_BONUS,
  SOURCE_BONUS,
} from "@/lib/coverage/scoring";

const fresh = {
  restHoursBefore: undefined,
  consecutiveDaysBeforeShift: 0,
  weekendsThisPeriod: 0,
  shiftIsWeekend: true,
  recentPickups: 0,
  hoursThisWeek: 24,
  durationHours: 12,
};

describe("bestPickAdjustment", () => {
  it("fresh, fair, straight-time candidate: no adjustment, no notes", () => {
    const adj = bestPickAdjustment(fresh);
    expect(adj.delta).toBe(0);
    expect(adj.notes).toEqual([]);
  });

  it("short turnaround (10-12h rest) ranks down with a note", () => {
    const adj = bestPickAdjustment({ ...fresh, restHoursBefore: 11 });
    expect(adj.delta).toBe(-8);
    expect(adj.notes[0]).toContain("Short turnaround");
  });

  it("12h+ rest is not penalized", () => {
    expect(bestPickAdjustment({ ...fresh, restHoursBefore: 12 }).delta).toBe(0);
  });

  it("consecutive days penalize from day 4 and cap", () => {
    expect(
      bestPickAdjustment({ ...fresh, consecutiveDaysBeforeShift: 3 }).delta,
    ).toBe(0);
    expect(
      bestPickAdjustment({ ...fresh, consecutiveDaysBeforeShift: 4 }).delta,
    ).toBe(-5);
    expect(
      bestPickAdjustment({ ...fresh, consecutiveDaysBeforeShift: 5 }).delta,
    ).toBe(-10);
    // Cap: day 10 straight is not linearly worse than day 6
    expect(
      bestPickAdjustment({ ...fresh, consecutiveDaysBeforeShift: 9 }).delta,
    ).toBe(-15);
  });

  it("weekend load penalizes from the 3rd weekend and caps", () => {
    expect(bestPickAdjustment({ ...fresh, weekendsThisPeriod: 2 }).delta).toBe(
      0,
    );
    expect(bestPickAdjustment({ ...fresh, weekendsThisPeriod: 3 }).delta).toBe(
      -3,
    );
    expect(bestPickAdjustment({ ...fresh, weekendsThisPeriod: 6 }).delta).toBe(
      -6,
    );
  });

  it("weekend load note reads as a caution and has no 'ranked down' text", () => {
    const adj = bestPickAdjustment({ ...fresh, weekendsThisPeriod: 3 });
    expect(adj.delta).toBe(-3);
    expect(adj.notes).toEqual([
      "Already scheduled on 3 weekends this period; this would add another",
    ]);
    expect(
      bestPickAdjustment({ ...fresh, weekendsThisPeriod: 2 }).notes,
    ).toEqual([]);
    expect(bestPickAdjustment({ ...fresh, weekendsThisPeriod: 5 }).delta).toBe(
      -6,
    );
  });

  it("covering a weekday shift is never marked down for weekend load", () => {
    const adj = bestPickAdjustment({
      ...fresh,
      shiftIsWeekend: false,
      weekendsThisPeriod: 6,
    });
    expect(adj.delta).toBe(0);
    expect(adj.notes.join(" ")).not.toMatch(/weekend/i);
  });

  it("caution texts carry no 'ranked down' wording", () => {
    const adj = bestPickAdjustment({
      ...fresh,
      restHoursBefore: 11,
      consecutiveDaysBeforeShift: 4,
      weekendsThisPeriod: 3,
      recentPickups: 2,
    });
    expect(adj.notes).toEqual([
      "Short turnaround: 11h rest before this shift",
      "4 consecutive days already; this would be day 5",
      "Already scheduled on 3 weekends this period; this would add another",
      "Covered 2 extra shifts in the last 14 days; rotating the ask",
    ]);
    expect(adj.notes.join(" ")).not.toContain("ranked down");
  });

  it("recent pickups rotate the ask (capped)", () => {
    const one = bestPickAdjustment({ ...fresh, recentPickups: 1 });
    expect(one.delta).toBe(-6);
    expect(one.notes[0]).toContain("rotating the ask");
    expect(bestPickAdjustment({ ...fresh, recentPickups: 5 }).delta).toBe(-12);
  });

  it("OT hours cost proportionally: 4h OT is cheaper than 12h OT", () => {
    // 38h + 12h shift = 10 OT hours
    const tenOt = bestPickAdjustment({ ...fresh, hoursThisWeek: 38 });
    expect(tenOt.delta).toBe(-10);
    // No note: OT is presented as a con/badge by the UIs (escalation design
    // contract) — the penalty only orders candidates within the OT tier.
    expect(tenOt.notes).toEqual([]);
    // 30h + 12h = 2 OT hours — cheaper, smaller penalty
    expect(bestPickAdjustment({ ...fresh, hoursThisWeek: 30 }).delta).toBe(-2);
    // 20h + 12h = 32h — no OT, no penalty
    expect(bestPickAdjustment({ ...fresh, hoursThisWeek: 20 }).delta).toBe(0);
  });

  it("penalties stack; every non-OT penalty has a note", () => {
    const adj = bestPickAdjustment({
      restHoursBefore: 10.5,
      consecutiveDaysBeforeShift: 5,
      weekendsThisPeriod: 3,
      shiftIsWeekend: true,
      recentPickups: 1,
      hoursThisWeek: 36,
      durationHours: 12,
    });
    // -8 rest, -10 consecutive, -3 weekend, -6 pickup, -8 OT hours
    expect(adj.delta).toBe(-35);
    expect(adj.notes).toHaveLength(4);
  });
});

describe("sameLicenseAdjustment", () => {
  it("same role gets the bonus and the same-license reason", () => {
    expect(sameLicenseAdjustment("LPN", "LPN")).toEqual({
      bonus: SAME_LICENSE_BONUS,
      reason: "Same license as the nurse being replaced",
    });
  });

  it("higher license gets no bonus and a neutral reason with the right article", () => {
    expect(sameLicenseAdjustment("RN", "LPN")).toEqual({
      bonus: 0,
      reason: "RN covering an LVN place",
    });
    expect(sameLicenseAdjustment("RN", "CNA")).toEqual({
      bonus: 0,
      reason: "RN covering a CNA place",
    });
    expect(sameLicenseAdjustment("LPN", "CNA").reason).toBe(
      "LVN covering a CNA place",
    );
  });

  it("an RN place keeps the bonus but gives no reason line", () => {
    expect(sameLicenseAdjustment("RN", "RN")).toEqual({
      bonus: SAME_LICENSE_BONUS,
      reason: undefined,
    });
  });

  it("no place left open (plain unfilled shift): no bonus, no reason", () => {
    expect(sameLicenseAdjustment("RN", undefined)).toEqual({ bonus: 0 });
  });

  it("six points stays below one competency level and the float-over-per-diem gap", () => {
    expect(SAME_LICENSE_BONUS).toBe(6);
    expect(SAME_LICENSE_BONUS).toBeLessThan(10);
    expect(SOURCE_BONUS.float - SOURCE_BONUS.per_diem).toBeGreaterThan(
      SAME_LICENSE_BONUS,
    );
  });
});

describe("byCostOrder — one ordering rule for both candidate lists", () => {
  const c = (agency: boolean, overtime: boolean, score: number) => ({
    agency,
    overtime,
    score,
  });

  it("puts an agency nurse below a staff nurse who would go into overtime", () => {
    const agencyStraight = c(true, false, 200);
    const staffOvertime = c(false, true, 50);
    expect(byCostOrder(agencyStraight, staffOvertime)).toBeGreaterThan(0);
    expect(byCostOrder(staffOvertime, agencyStraight)).toBeLessThan(0);
  });

  it("puts an agency nurse below a lower-scored staff nurse with no overtime", () => {
    expect(
      byCostOrder(c(true, false, 200), c(false, false, 50)),
    ).toBeGreaterThan(0);
  });

  it("among staff, no overtime comes before overtime whatever the score", () => {
    expect(
      byCostOrder(c(false, true, 200), c(false, false, 50)),
    ).toBeGreaterThan(0);
  });

  it("the score decides inside one group, higher first", () => {
    expect(
      byCostOrder(c(false, false, 50), c(false, false, 80)),
    ).toBeGreaterThan(0);
    expect(byCostOrder(c(true, true, 90), c(true, true, 60))).toBeLessThan(0);
  });

  it("among agency nurses, no overtime comes before overtime", () => {
    expect(byCostOrder(c(true, true, 200), c(true, false, 50))).toBeGreaterThan(
      0,
    );
  });

  it("sorts a mixed list as staff straight, staff overtime, agency", () => {
    const list = [
      { id: "agency", ...c(true, false, 150) },
      { id: "staff-ot", ...c(false, true, 140) },
      { id: "staff-low", ...c(false, false, 60) },
      { id: "staff-high", ...c(false, false, 120) },
    ];
    expect(list.sort(byCostOrder).map((x) => x.id)).toEqual([
      "staff-high",
      "staff-low",
      "staff-ot",
      "agency",
    ]);
  });
});
