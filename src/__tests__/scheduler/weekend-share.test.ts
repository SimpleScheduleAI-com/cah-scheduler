/**
 * Weekend share (1.21.0): the fairness measure. Each regular nurse's share of
 * her own shifts that fall on a weekend, and how even that share is across
 * nurses (coefficient of variation, capped at 1). Per-diem, agency and
 * weekend-exempt staff are left out. Being a share, it does not depend on FTE,
 * leave or the length of the schedule.
 */
import { describe, it, expect } from "vitest";
import {
  shareSpread,
  weekendShareFairness,
  weekendTallies,
} from "@/lib/engine/scheduler/weekend-share";

// 2026-02-02 is a Monday; offsets 5 and 6 are Saturday and Sunday.
const day = (offset: number) => {
  const d = new Date(Date.UTC(2026, 1, 2 + offset));
  return d.toISOString().slice(0, 10);
};
const rows = (staffId: string, ...offsets: number[]) =>
  offsets.map((o) => ({ staffId, date: day(o) }));

type Kind = "full_time" | "part_time" | "float" | "per_diem" | "agency";
const staffMap = (entries: [string, Kind, boolean?][]) =>
  new Map(
    entries.map(([id, employmentType, weekendExempt]) => [
      id,
      { employmentType, weekendExempt: weekendExempt ?? false },
    ]),
  );

describe("weekendTallies", () => {
  it("counts weekend and total shifts for regular, non-exempt staff only", () => {
    const tallies = weekendTallies(
      [
        ...rows("ft", 0, 1, 5),
        ...rows("pt", 5, 6),
        ...rows("pd", 5),
        ...rows("ag", 6),
        ...rows("ex", 0, 5),
        ...rows("fl", 2, 3),
      ],
      staffMap([
        ["ft", "full_time"],
        ["pt", "part_time"],
        ["pd", "per_diem"],
        ["ag", "agency"],
        ["ex", "full_time", true],
        ["fl", "float"],
      ]),
    );
    expect(Object.fromEntries(tallies)).toEqual({
      ft: { weekend: 1, total: 3 },
      pt: { weekend: 2, total: 2 },
      fl: { weekend: 0, total: 2 },
    });
  });

  it("leaves out rows of unknown staff", () => {
    const tallies = weekendTallies(rows("ghost", 5), staffMap([]));
    expect(tallies.size).toBe(0);
  });
});

describe("weekendShareFairness", () => {
  const tally = (weekend: number, total: number) => ({ weekend, total });

  it("is 0 (perfect) when every nurse has the same weekend share, whatever her FTE", () => {
    // A full-timer with 3 of 9 shifts on weekends and a part-timer with 2 of 6.
    const t = new Map([
      ["ft", tally(3, 9)],
      ["pt", tally(2, 6)],
    ]);
    expect(weekendShareFairness(t)).toBe(0);
  });

  it("sees a part-timer working as many weekends as a full-timer", () => {
    // Same 3 weekend shifts each: 3 of 9 (0.33) against 3 of 6 (0.5).
    const t = new Map([
      ["ft", tally(3, 9)],
      ["pt", tally(3, 6)],
    ]);
    // shares 1/3 and 1/2: mean 5/12, standard deviation 1/12, so 0.2
    expect(weekendShareFairness(t)).toBeCloseTo(0.2, 10);
  });

  it("does not change with the length of the schedule", () => {
    const six = new Map([
      ["a", tally(4, 18)],
      ["b", tally(6, 18)],
    ]);
    const twelve = new Map([
      ["a", tally(8, 36)],
      ["b", tally(12, 36)],
    ]);
    expect(weekendShareFairness(twelve)).toBeCloseTo(
      weekendShareFairness(six),
      10,
    );
  });

  it("is capped at 1 and is 0 with fewer than two nurses or no weekend work", () => {
    expect(
      weekendShareFairness(
        new Map([
          ["a", tally(0, 10)],
          ["b", tally(0, 10)],
          ["c", tally(10, 10)],
        ]),
      ),
    ).toBe(1);
    expect(weekendShareFairness(new Map([["a", tally(3, 9)]]))).toBe(0);
    expect(
      weekendShareFairness(
        new Map([
          ["a", tally(0, 9)],
          ["b", tally(0, 6)],
        ]),
      ),
    ).toBe(0);
    expect(weekendShareFairness(new Map())).toBe(0);
  });
});

describe("shareSpread", () => {
  const tally = (weekend: number, total: number) => ({ weekend, total });
  const t = new Map([
    ["a", tally(3, 9)],
    ["b", tally(4, 8)],
    ["c", tally(1, 6)],
  ]);

  it("now is the fairness score below its cap", () => {
    expect(shareSpread(t).now).toBeCloseTo(weekendShareFairness(t), 12);
  });

  it("afterMove is the score of the tallies after one weekend shift moves", () => {
    const moved = new Map([
      ["a", tally(3, 9)],
      ["b", tally(3, 8)],
      ["c", tally(2, 6)],
    ]);
    expect(shareSpread(t).afterMove("b", "c")).toBeCloseTo(
      weekendShareFairness(moved),
      12,
    );
  });

  it("is not capped, so a move that helps is seen above 1", () => {
    const wide = new Map([
      ["a", tally(0, 10)],
      ["b", tally(0, 10)],
      ["c", tally(10, 10)],
    ]);
    const spread = shareSpread(wide);
    expect(spread.now).toBeGreaterThan(1);
    expect(spread.afterMove("c", "a")).toBeLessThan(spread.now);
  });
});
