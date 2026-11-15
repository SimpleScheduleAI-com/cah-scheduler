/**
 * The one labour cost rule (src/lib/cost/labor-cost.ts): straight time at the
 * hourly rate, hours beyond 40 in a Monday-to-Sunday week at an extra half
 * rate, unknown rates left out and counted, pay type and role splits.
 */
import { describe, it, expect } from "vitest";
import {
  laborCost,
  shiftCostFor,
  OVERTIME_MULTIPLIER,
  WEEKLY_OVERTIME_THRESHOLD,
  type CostShift,
  type CostStaff,
} from "@/lib/cost/labor-cost";

const rn = (rate: number | null, employmentType = "full_time"): CostStaff => ({
  hourlyRate: rate,
  role: "RN",
  employmentType,
});

const shift = (
  staffId: string,
  date: string,
  startTime = "07:00",
  durationHours = 12,
  own = true,
): CostShift => ({ staffId, date, startTime, durationHours, own });

// 2026-11-23 is a Monday.
const MON = "2026-11-23";
const TUE = "2026-11-24";
const WED = "2026-11-25";
const THU = "2026-11-26";
const SUN = "2026-11-29";
const NEXT_MON = "2026-11-30";

describe("constants", () => {
  it("are the rule's numbers", () => {
    expect(OVERTIME_MULTIPLIER).toBe(1.5);
    expect(WEEKLY_OVERTIME_THRESHOLD).toBe(40);
  });
});

describe("laborCost", () => {
  it("three 12-hour shifts at $40 cost $1,440 with no premium", () => {
    const c = laborCost(
      [shift("a", MON), shift("a", TUE), shift("a", WED)],
      new Map([["a", rn(40)]]),
    );
    expect(c.total).toBe(1440);
    expect(c.straightTime).toBe(1440);
    expect(c.overtimePremium).toBe(0);
    expect(c.overtimeHours).toBe(0);
    expect(c.costedHours).toBe(36);
    expect(c.uncosted).toEqual({ staffCount: 0, hours: 0 });
    expect(c.overtimeHoursByShift.size).toBe(0);
  });

  it("a fourth 12-hour shift in a week is 48 h: 8 premium hours, $160 premium, $2,080", () => {
    const c = laborCost(
      [shift("a", MON), shift("a", TUE), shift("a", WED), shift("a", THU)],
      new Map([["a", rn(40)]]),
    );
    expect(c.costedHours).toBe(48);
    expect(c.overtimeHours).toBe(8);
    expect(c.overtimePremium).toBe(160);
    expect(c.straightTime).toBe(1920);
    expect(c.total).toBe(2080);
    // The premium sits on the shift that crosses 40 h.
    expect([...c.overtimeHoursByShift.entries()]).toEqual([
      [`a|${THU}|07:00`, 8],
    ]);
  });

  it("Sunday and the following Monday are different weeks", () => {
    // 36 h Mon-Wed, then Sunday (same week, 48 h) and next Monday (a new week).
    const c = laborCost(
      [
        shift("a", MON),
        shift("a", TUE),
        shift("a", WED),
        shift("a", SUN),
        shift("a", NEXT_MON),
      ],
      new Map([["a", rn(40)]]),
    );
    expect(c.overtimeHours).toBe(8); // only the Sunday shift
    expect(c.byWeek.map((w) => w.weekStart)).toEqual([MON, NEXT_MON]);
    expect(c.byWeek[0]).toMatchObject({
      straightTime: 1920,
      overtimePremium: 160,
      total: 2080,
    });
    expect(c.byWeek[1]).toMatchObject({
      straightTime: 480,
      overtimePremium: 0,
      total: 480,
    });
    expect(c.overtimeHoursByShift.has(`a|${SUN}|07:00`)).toBe(true);
    expect(c.overtimeHoursByShift.has(`a|${NEXT_MON}|07:00`)).toBe(false);
  });

  it("a nurse with no rate: her hours are left out and counted, nothing is NaN or zero-as-known", () => {
    const c = laborCost(
      [shift("a", MON), shift("b", MON), shift("b", TUE)],
      new Map([
        ["a", rn(40)],
        ["b", rn(null)],
      ]),
    );
    expect(c.total).toBe(480);
    expect(c.costedHours).toBe(12);
    expect(c.uncosted).toEqual({ staffCount: 1, hours: 24 });
    for (const n of [
      c.total,
      c.straightTime,
      c.overtimePremium,
      c.byRole.RN,
      c.byPayType.regular,
    ]) {
      expect(Number.isNaN(n)).toBe(false);
    }
  });

  it("a staff member missing from the map is uncosted", () => {
    const c = laborCost([shift("ghost", MON)], new Map());
    expect(c.total).toBe(0);
    expect(c.uncosted).toEqual({ staffCount: 1, hours: 12 });
  });

  it("36 h in another unit plus one 12-hour shift here: 8 premium hours here, none in the other schedule", () => {
    const staff = new Map([["a", rn(40)]]);
    const here = laborCost(
      [
        shift("a", MON, "07:00", 12, false),
        shift("a", TUE, "07:00", 12, false),
        shift("a", WED, "07:00", 12, false),
        shift("a", THU, "07:00", 12, true),
      ],
      staff,
    );
    expect(here.overtimeHours).toBe(8);
    expect(here.overtimePremium).toBe(160);
    expect(here.costedHours).toBe(12); // the outside hours are never costed here
    expect(here.straightTime).toBe(480);
    expect(here.total).toBe(640);

    const there = laborCost(
      [
        shift("a", MON, "07:00", 12, true),
        shift("a", TUE, "07:00", 12, true),
        shift("a", WED, "07:00", 12, true),
        shift("a", THU, "07:00", 12, false),
      ],
      staff,
    );
    expect(there.overtimeHours).toBe(0);
    expect(there.overtimePremium).toBe(0);
    expect(there.total).toBe(1440);
    expect(there.overtimeHoursByShift.size).toBe(0);
  });

  it("on the same date an own shift is walked before an outside one", () => {
    // 36 h earlier in the week, then an outside and an own shift on Thursday:
    // the own one comes first, so it reaches 48 h and the outside one does not
    // take its place (same order as recomputeOvertimeFlags).
    const c = laborCost(
      [
        shift("a", MON, "07:00", 12, false),
        shift("a", TUE, "07:00", 12, false),
        shift("a", WED, "07:00", 12, false),
        shift("a", THU, "07:00", 12, false),
        shift("a", THU, "19:00", 12, true),
      ],
      new Map([["a", rn(40)]]),
    );
    // own Thursday shift: 36 + 12 = 48 -> 8 premium hours, even though the
    // outside shift starts earlier.
    expect(c.overtimeHours).toBe(8);
  });

  it("within a date and ownership, shifts are walked by start time", () => {
    const c = laborCost(
      [
        shift("a", MON),
        shift("a", TUE),
        shift("a", WED),
        shift("a", THU, "19:00", 12),
        shift("a", THU, "07:00", 4),
      ],
      new Map([["a", rn(40)]]),
    );
    // 36 h; Thursday 07:00 (4 h) first -> 40 h exactly, no premium; then
    // 19:00 (12 h) is all premium.
    expect(c.overtimeHoursByShift.get(`a|${THU}|07:00`)).toBeUndefined();
    expect(c.overtimeHoursByShift.get(`a|${THU}|19:00`)).toBe(12);
  });

  it("a shift that crosses 40 h is premium only for the hours beyond", () => {
    const c = laborCost(
      [
        shift("a", MON),
        shift("a", TUE),
        shift("a", WED),
        shift("a", THU, "07:00", 8),
      ],
      new Map([["a", rn(40)]]),
    );
    expect(c.overtimeHours).toBe(4);
    expect(c.overtimePremium).toBe(80);
  });

  it("splits by pay type and role, with each person's premium", () => {
    const staff = new Map<string, CostStaff>([
      ["reg", { hourlyRate: 40, role: "RN", employmentType: "part_time" }],
      ["flt", { hourlyRate: 30, role: "LPN", employmentType: "float" }],
      ["pd", { hourlyRate: 50, role: "RN", employmentType: "per_diem" }],
      ["ag", { hourlyRate: 100, role: "CNA", employmentType: "agency" }],
    ]);
    const c = laborCost(
      [
        shift("reg", MON),
        shift("flt", MON),
        shift("pd", MON),
        shift("ag", MON),
        // agency nurse works four shifts: 8 premium hours
        shift("ag", TUE),
        shift("ag", WED),
        shift("ag", THU),
      ],
      staff,
    );
    expect(c.byPayType.regular).toBe(480 + 360);
    expect(c.byPayType.per_diem).toBe(600);
    expect(c.byPayType.agency).toBe(4800 + 0.5 * 100 * 8);
    expect(c.byRole.RN).toBe(480 + 600);
    expect(c.byRole.LPN).toBe(360);
    expect(c.byRole.CNA).toBe(5200);
    expect(c.byWeek).toHaveLength(1);
    expect(c.byWeek[0]).toMatchObject({
      weekStart: MON,
      perDiem: 600,
      agency: 5200,
      overtimePremium: 400,
      total: c.total,
    });
    expect(c.total).toBe(480 + 360 + 600 + 5200);
  });

  it("an empty list costs nothing", () => {
    const c = laborCost([], new Map());
    expect(c.total).toBe(0);
    expect(c.byWeek).toEqual([]);
    expect(c.uncosted).toEqual({ staffCount: 0, hours: 0 });
  });

  it("keeps cents and rounds to 2 decimals", () => {
    const c = laborCost(
      [shift("a", MON, "07:00", 7.5)],
      new Map([["a", rn(47.35)]]),
    );
    expect(c.total).toBe(355.13); // 47.35 * 7.5 = 355.125
  });
});

describe("own on-call shifts follow the overtime flag", () => {
  const onCall = (staffId: string, date: string, startTime = "19:00") => ({
    ...shift(staffId, date, startTime),
    costed: false,
  });

  it("an on-call Monday counts toward the 40 but costs nothing: Thursday carries 8 premium hours, total $1,600", () => {
    const c = laborCost(
      [
        onCall("a", MON, "07:00"),
        shift("a", TUE),
        shift("a", WED),
        shift("a", THU),
      ],
      new Map([["a", rn(40)]]),
    );
    expect(c.overtimeHours).toBe(8);
    expect(c.overtimePremium).toBe(160);
    expect(c.straightTime).toBe(1440);
    expect(c.total).toBe(1600);
    expect(c.costedHours).toBe(36);
    expect(c.uncosted).toEqual({ staffCount: 0, hours: 0 });
    expect([...c.overtimeHoursByShift.entries()]).toEqual([
      [`a|${THU}|07:00`, 8],
    ]);
  });

  it("an on-call shift can itself carry premium hours, costs $0, and is not counted in overtimeHours", () => {
    const c = laborCost(
      [shift("a", MON), shift("a", TUE), shift("a", WED), onCall("a", THU)],
      new Map([["a", rn(40)]]),
    );
    expect(c.overtimeHoursByShift.get(`a|${THU}|19:00`)).toBe(8);
    expect(c.overtimeHours).toBe(0);
    expect(c.overtimePremium).toBe(0);
    expect(c.total).toBe(1440);
    expect(c.costedHours).toBe(36);
  });

  it("an on-call shift of a person with no rate is not uncosted", () => {
    const c = laborCost([onCall("a", MON)], new Map([["a", rn(null)]]));
    expect(c.uncosted).toEqual({ staffCount: 0, hours: 0 });
    expect(c.costedHours).toBe(0);
    expect(c.total).toBe(0);
  });
});

describe("parts always add up to the total, to the cent", () => {
  const cents = (n: number) => Math.round(n * 100);
  const sum = (xs: number[]) => xs.reduce((a, b) => a + cents(b), 0);

  it("one regular and one per-diem nurse at 7.5 h x $40.25", () => {
    const c = laborCost(
      [shift("r", MON, "07:00", 7.5), shift("p", MON, "07:00", 7.5)],
      new Map<string, CostStaff>([
        ["r", rn(40.25)],
        ["p", rn(40.25, "per_diem")],
      ]),
    );
    // each shift is rounded to whole cents first: $301.88 each
    expect(c.total).toBe(603.76);
    expect(cents(c.byPayType.regular) + cents(c.byPayType.per_diem)).toBe(
      cents(c.total),
    );
  });

  it("every breakdown sums to the total on awkward rates with overtime", () => {
    const staff = new Map<string, CostStaff>([
      ["a", { hourlyRate: 47.35, role: "RN", employmentType: "full_time" }],
      ["b", { hourlyRate: 40.25, role: "LPN", employmentType: "per_diem" }],
      ["c", { hourlyRate: 17.15, role: "CNA", employmentType: "agency" }],
    ]);
    const shifts: CostShift[] = [];
    for (const id of ["a", "b", "c"]) {
      shifts.push(
        shift(id, MON, "07:00", 7.5),
        shift(id, TUE, "07:00", 11.25),
        shift(id, WED, "07:00", 12),
        shift(id, THU, "07:00", 9.75),
        shift(id, SUN, "07:00", 7.5),
        shift(id, NEXT_MON, "07:00", 8.25),
      );
    }
    const c = laborCost(shifts, staff);
    expect(c.overtimeHours).toBeGreaterThan(0);
    expect(cents(c.total)).toBe(
      cents(c.straightTime) + cents(c.overtimePremium),
    );
    expect(cents(c.total)).toBe(sum(Object.values(c.byPayType)));
    expect(cents(c.total)).toBe(sum(Object.values(c.byRole)));
    expect(cents(c.total)).toBe(sum(c.byWeek.map((w) => w.total)));
    for (const w of c.byWeek) {
      expect(cents(w.total)).toBe(
        cents(w.straightTime) + cents(w.overtimePremium),
      );
    }
  });
});

describe("shiftCostFor", () => {
  it("12 hours at $40 with 36 already: $640, 8 overtime hours", () => {
    expect(shiftCostFor(40, 12, 36)).toEqual({ cost: 640, overtimeHours: 8 });
  });
  it("no overtime below 40", () => {
    expect(shiftCostFor(40, 12, 0)).toEqual({ cost: 480, overtimeHours: 0 });
  });
  it("all overtime above 40", () => {
    expect(shiftCostFor(40, 12, 44)).toEqual({ cost: 720, overtimeHours: 12 });
  });
  it("an unknown rate is null, never zero", () => {
    expect(shiftCostFor(null, 12, 0)).toBeNull();
  });
});
