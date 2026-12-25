import { describe, expect, it, vi } from "vitest";
import { baseSeedFor } from "@/lib/engine/scheduler/base-seed";
import { byStaffName } from "@/lib/engine/scheduler/staff-order";

const med = {
  unit: "Med-Surg",
  startDate: "2026-12-28",
  endDate: "2027-01-24",
};

describe("the base seed of a run (1.40.0)", () => {
  it("is a whole number of 31 bits that never changes for a unit and its dates", () => {
    // Pinned: another number gives every hospital other schedules.
    expect(baseSeedFor(med)).toBe(488975970);
    vi.useFakeTimers({ now: new Date("2031-05-05T05:05:05Z") });
    expect(baseSeedFor({ ...med })).toBe(488975970);
    vi.useRealTimers();
    expect(baseSeedFor({ ...med, unit: " med-surg " })).toBe(488975970);
  });

  it("differs by unit, start and end", () => {
    const seeds = [
      med,
      { ...med, unit: "ICU" },
      { ...med, startDate: "2026-12-29" },
      { ...med, endDate: "2027-02-07" },
    ].map(baseSeedFor);
    expect(new Set(seeds).size).toBe(4);
  });
});

describe("ties between nurses", () => {
  const p = (firstName: string, lastName: string) => ({ firstName, lastName });
  it("go by last name, then first name; one name keeps the list's order", () => {
    const list = [p("Zoe", "Adams"), p("Amy", "Baker"), p("Amy", "Adams")];
    expect([...list].sort(byStaffName).map((x) => x.firstName)).toEqual([
      "Amy",
      "Zoe",
      "Amy",
    ]);
    expect(byStaffName(p("Amy", "Adams"), p("Amy", "Adams"))).toBe(0);
    expect(byStaffName(undefined, p("Amy", "Adams"))).toBe(0);
  });
});
