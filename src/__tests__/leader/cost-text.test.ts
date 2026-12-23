import { describe, it, expect } from "vitest";
import { leaderCostText } from "@/lib/leader/cost-text";

const figures = (over: {
  staffRegular?: number;
  staffOvertime?: number;
  agency?: number;
  total?: number;
  staff?: number;
  overtime?: number;
  agencyHours?: number;
}) => ({
  cost: {
    staffRegular: over.staffRegular ?? 0,
    staffOvertime: over.staffOvertime ?? 0,
    agency: over.agency ?? 0,
    total: over.total ?? 0,
    noRate: {
      staffHours: over.staff ?? 0,
      staffOvertimeHours: over.overtime ?? 0,
      agencyHours: over.agencyHours ?? 0,
    },
  },
});

describe("a cost with work that has no rate", () => {
  it("a part never reads none while there is work in it", () => {
    const f = figures({ staff: 48, overtime: 8, agencyHours: 12 });
    expect(leaderCostText(f, "staffRegular")).toBe("48 h, rate not set");
    expect(leaderCostText(f, "staffOvertime")).toBe("8 h, rate not set");
    expect(leaderCostText(f, "agency")).toBe("12 h, rate not set");
    expect(leaderCostText(f, "total")).toBe(
      "Pay rates not set (48 staff hours and 12 agency hours)",
    );
  });
  it("a sum says what it leaves out on the same line", () => {
    const f = figures({
      staffRegular: 1000,
      agency: 500,
      total: 1500,
      staff: 1,
      agencyHours: 12.5,
    });
    expect(leaderCostText(f, "agency")).toBe("$500, plus 12.5 h with no rate");
    expect(leaderCostText(f, "staffRegular")).toBe(
      "$1,000, plus 1 h with no rate",
    );
    expect(leaderCostText(f, "total")).toBe(
      "$1,500 (does not include 1 staff hour and 12.5 agency hours with no rate)",
    );
  });
  it("no work is none, an empty schedule a dash, a small sum not $0", () => {
    const f = figures({ staffRegular: 0.4, total: 0.4 });
    expect(leaderCostText(f, "agency")).toBe("none");
    expect(leaderCostText(f, "total")).toBe("under $1");
    expect(leaderCostText(figures({}), "total")).toBe("—");
    expect(leaderCostText(figures({}), "agency")).toBe("—");
  });
});
