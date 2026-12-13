/**
 * The weekend limit for handing an agency nurse's shift to a staff nurse: under
 * the Fairness policy, a hand-back that would give her more weekends in a row
 * than the unit allows is refused. Calendar: 2027-01-02, 01-09, 01-16, 01-23
 * are Saturdays; 01-03, 01-10, 01-17 Sundays; 01-06 a Wednesday; 2026-12-26 a
 * Saturday.
 */
import { describe, it, expect } from "vitest";
import { handBackBreaksWeekendLimit } from "@/lib/engine/scheduler/weekend-limit";
import type { CostPolicy } from "@/lib/engine/scheduler/types";
import type { StaffInfo } from "@/lib/engine/rules/types";
import { defaultUnitConfig, makeStaff } from "../helpers/context";

const fullTime = makeStaff({ id: "n1", employmentType: "full_time" });

function state(workedDates: string[], staffId = "n1") {
  const worked = new Set(
    workedDates.map(
      (d) => `${staffId}|${d.startsWith("12-") ? 2026 : 2027}-${d}`,
    ),
  );
  return { hasWorkedDate: (id: string, d: string) => worked.has(`${id}|${d}`) };
}

function f(
  policy: CostPolicy,
  date: string,
  workedDates: string[],
  max = 2,
  workedBy = "n1",
  staff: StaffInfo = fullTime,
) {
  return handBackBreaksWeekendLimit(
    policy,
    staff,
    `${date.startsWith("12-") ? 2026 : 2027}-${date}`,
    state(workedDates, workedBy),
    { unitConfig: { ...defaultUnitConfig, maxConsecutiveWeekends: max } },
  );
}

describe("handBackBreaksWeekendLimit", () => {
  it("refuses a third weekend in a row", () => {
    // worked Sat 01-02 and Sat 01-09; asked: Sat 01-16
    expect(f("fairness", "01-16", ["01-02", "01-09"])).toBe(true);
  });
  it("allows a run equal to the maximum", () => {
    expect(f("fairness", "01-16", ["01-09"])).toBe(false);
  });
  it("counts a Sunday as that weekend, and counts forward as well as back", () => {
    // worked Sun 01-03 and Sat 01-16; asked: Sat 01-09 (the one between)
    expect(f("fairness", "01-09", ["01-03", "01-16"])).toBe(true);
    // worked Sat 01-02 and Sun 01-17; asked: Sun 01-10
    expect(f("fairness", "01-10", ["01-02", "01-17"])).toBe(true);
  });
  it("never refuses the second day of a weekend she already works", () => {
    // worked 01-02, 01-09 and Sat 01-16; asked: Sun 01-17
    expect(f("fairness", "01-17", ["01-02", "01-09", "01-16"])).toBe(false);
  });
  it("never refuses a weekday", () => {
    expect(f("fairness", "01-06", ["01-02", "01-09"])).toBe(false);
  });
  it("never refuses under the balanced or cost policy", () => {
    expect(f("balanced", "01-16", ["01-02", "01-09"])).toBe(false);
    expect(f("cost", "01-16", ["01-02", "01-09"])).toBe(false);
  });
  it("uses the unit's maximum: with 3, a third weekend is allowed and a fourth is not", () => {
    expect(f("fairness", "01-16", ["01-02", "01-09"], 3)).toBe(false);
    expect(f("fairness", "01-16", ["12-26", "01-02", "01-09"], 3)).toBe(true);
  });
  it("refuses when the weekends after alone reach the maximum", () => {
    // worked Sat 01-23 and Sat 01-30; asked: Sat 01-16 (nothing before it)
    expect(f("fairness", "01-16", ["01-23", "01-30"])).toBe(true);
  });
  it("with a unit maximum of 1, any weekend next to a worked one is refused", () => {
    expect(f("fairness", "01-16", ["01-09"], 1)).toBe(true);
    expect(f("fairness", "01-16", [], 1)).toBe(false);
  });
  it("defaults to 2 when the context has no unit config", () => {
    expect(
      handBackBreaksWeekendLimit(
        "fairness",
        fullTime,
        "2027-01-16",
        state(["01-02", "01-09"]),
        { unitConfig: null },
      ),
    ).toBe(true);
  });
  it("another nurse's weekends do not count", () => {
    expect(f("fairness", "01-16", ["01-02", "01-09"], 2, "n2")).toBe(false);
  });
  it("never refuses a per-diem or an agency nurse: they offer their own days", () => {
    for (const employmentType of ["per_diem", "agency"] as const) {
      const staff = makeStaff({ id: "n1", employmentType, fte: 0 });
      expect(f("fairness", "01-16", ["01-02", "01-09"], 2, "n1", staff)).toBe(
        false,
      );
    }
  });
  it("refuses a part-time and a float nurse like a full-time one", () => {
    for (const employmentType of ["part_time", "float"] as const) {
      const staff = makeStaff({ id: "n1", employmentType });
      expect(f("fairness", "01-16", ["01-02", "01-09"], 2, "n1", staff)).toBe(
        true,
      );
    }
  });
  it("reads a unit maximum under 1 as 1", () => {
    expect(f("fairness", "01-16", [], 0)).toBe(false);
    expect(f("fairness", "01-16", ["01-09"], 0)).toBe(true);
  });
});
