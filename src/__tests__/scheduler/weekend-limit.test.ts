/**
 * The weekend limit for handing an agency nurse's shift to a staff nurse: under
 * the Fairness policy, a hand-back that would give her more weekends in a row
 * than the unit allows is refused. Calendar: 2027-01-02, 01-09, 01-16, 01-23
 * are Saturdays; 01-03, 01-10, 01-17 Sundays; 01-06 a Wednesday; 2026-12-26 a
 * Saturday.
 */
import { describe, it, expect } from "vitest";
import { handBackBreaksWeekendLimit } from "@/lib/engine/scheduler/weekend-limit";
import { SchedulerState } from "@/lib/engine/scheduler/state";
import type { AssignmentDraft, CostPolicy } from "@/lib/engine/scheduler/types";
import type { StaffInfo } from "@/lib/engine/rules/types";
import { defaultUnitConfig, makeStaff } from "../helpers/context";

const draft: AssignmentDraft = {
  shiftId: "",
  staffId: "n1",
  date: "",
  shiftType: "day",
  startTime: "07:00",
  endTime: "19:00",
  durationHours: 12,
  unit: "ICU",
  isChargeNurse: false,
  isOvertime: false,
  isFloat: false,
  floatFromUnit: null,
};

const fullTime = makeStaff({ id: "n1", employmentType: "full_time" });

/** The real state's answers about weekends, over these worked dates (its weekend count apart). */
function state(workedDates: string[], staffId = "n1") {
  const s = new SchedulerState();
  for (const d of workedDates) {
    const date = `${d.startsWith("12-") ? 2026 : 2027}-${d}`;
    s.addAssignment({ ...draft, shiftId: `d-${date}`, staffId, date });
  }
  return {
    worksWeekend: s.worksWeekend.bind(s),
    weekendRunWith: s.weekendRunWith.bind(s),
  };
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

describe("handBackBreaksWeekendLimit: the weekend limit (1.27.0)", () => {
  // The state also counts her weekends worked (Saturday and Sunday once), as
  // SchedulerState.getWeekendCount does; the limit is the unit's number as
  // the context stores it (already scaled to the schedule).
  function counted(workedDates: string[]) {
    const s = state(workedDates);
    const saturday = (d: string) => {
      const date = new Date(`${d}T00:00:00Z`);
      if (date.getUTCDay() === 0) date.setUTCDate(date.getUTCDate() - 1);
      return date.toISOString().slice(0, 10);
    };
    const dates = workedDates.map(
      (d) => `${d.startsWith("12-") ? 2026 : 2027}-${d}`,
    );
    const weekends = new Set(
      dates
        .filter((d) => [0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay()))
        .map(saturday),
    );
    return { ...s, getWeekendCount: () => weekends.size };
  }
  const g = (
    date: string,
    worked: string[],
    limit: number,
    policy: CostPolicy = "fairness",
    belowContract?: () => boolean,
  ) =>
    handBackBreaksWeekendLimit(
      policy,
      fullTime,
      `2027-${date}`,
      counted(worked),
      {
        unitConfig: {
          ...defaultUnitConfig,
          maxConsecutiveWeekends: 2,
          weekendShiftsRequired: limit,
        },
      },
      belowContract,
    );

  it("never refuses a nurse below her contract for the limit; the run maximum still does", () => {
    expect(g("01-30", ["01-02", "01-16"], 2, "fairness", () => true)).toBe(
      false,
    );
    expect(g("01-30", ["01-02", "01-16"], 2, "fairness", () => false)).toBe(
      true,
    );
    // 01-16 and 01-23 worked: 01-30 is a third in a row.
    expect(g("01-30", ["01-16", "01-23"], 5, "fairness", () => true)).toBe(
      true,
    );
  });

  it("refuses a weekend that would put her over the limit, though no run is too long", () => {
    // Two weekends worked, apart (01-02 and 01-16); asked: Sat 01-30.
    expect(g("01-30", ["01-02", "01-16"], 2)).toBe(true);
    expect(g("01-30", ["01-02", "01-16"], 3)).toBe(false);
  });
  it("never refuses the other day of a weekend she already works, at the limit", () => {
    expect(g("01-17", ["01-02", "01-16"], 2)).toBe(false);
  });
  it("only under the fairness policy", () => {
    expect(g("01-30", ["01-02", "01-16"], 2, "balanced")).toBe(false);
    expect(g("01-30", ["01-02", "01-16"], 2, "cost")).toBe(false);
  });
});
