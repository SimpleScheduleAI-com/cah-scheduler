/**
 * computeShiftNeed — the one calculation of "how many staff does this shift
 * need, by role". Pure: bands and the unit floor are passed in.
 */
import { describe, it, expect } from "vitest";
import {
  computeShiftNeed,
  type NeedBand,
  type NeedShiftInput,
} from "@/lib/staffing/need";

const green: NeedBand = {
  id: "g",
  unit: "Med-Surg",
  color: "green",
  minPatients: 6,
  maxPatients: 12,
  requiredRNs: 2,
  requiredLPNs: 1,
  requiredCNAs: 1,
};
const erBand: NeedBand = {
  id: "e",
  unit: "ER",
  color: "green",
  minPatients: 2,
  maxPatients: 4,
  requiredRNs: 1,
  requiredLPNs: 0,
  requiredCNAs: 0,
};
const shift = (o: Partial<NeedShiftInput> = {}): NeedShiftInput => ({
  shiftType: "day",
  unit: "Med-Surg",
  requiredStaffCount: 4,
  acuityExtraStaff: 0,
  censusBandId: "g",
  acuityLevel: "green",
  actualCensus: null,
  requiresChargeNurse: true,
  ...o,
});

describe("computeShiftNeed", () => {
  it("counts LVNs from the band", () => {
    expect(computeShiftNeed(shift(), [green], null)).toEqual({
      rn: 2,
      lvn: 1,
      cna: 1,
      anyRole: 0,
      total: 4,
      chargeRequired: true,
      typed: true,
    });
  });

  it("night uses night numbers where present", () => {
    const need = computeShiftNeed(
      shift({ shiftType: "night" }),
      [{ ...green, requiredRNsNight: 1 }],
      null,
    );
    expect(need).toMatchObject({ rn: 1, lvn: 1, cna: 1, total: 3 });
  });

  it("night falls back per role", () => {
    const need = computeShiftNeed(
      shift({ shiftType: "night" }),
      [{ ...green, requiredRNsNight: null, requiredCNAsNight: 0 }],
      null,
    );
    expect(need).toMatchObject({ rn: 2, lvn: 1, cna: 0 });
  });

  it("evening uses day numbers", () => {
    const need = computeShiftNeed(
      shift({ shiftType: "evening" }),
      [{ ...green, requiredRNsNight: 1 }],
      null,
    );
    expect(need.rn).toBe(2);
  });

  it("unit floor tops up with any-role places", () => {
    const need = computeShiftNeed(
      shift({ unit: "ER", censusBandId: "e" }),
      [erBand],
      { minStaffDay: 2, minStaffNight: 1 },
    );
    expect(need).toMatchObject({ rn: 1, anyRole: 1, total: 2 });
  });

  it("evening uses the night floor", () => {
    const need = computeShiftNeed(
      shift({ unit: "ER", censusBandId: "e", shiftType: "evening" }),
      [erBand],
      { minStaffDay: 3, minStaffNight: 1 },
    );
    expect(need.total).toBe(1);
  });

  it("never matches another unit's band", () => {
    const need = computeShiftNeed(
      shift({
        unit: "ER",
        censusBandId: null,
        acuityLevel: null,
        actualCensus: 8,
        requiredStaffCount: 2,
      }),
      [green],
      null,
    );
    expect(need).toMatchObject({ typed: false, anyRole: 2, rn: 0 });
  });

  it("stale band id falls back to colour and unit", () => {
    const need = computeShiftNeed(
      shift({ censusBandId: "deleted" }),
      [green],
      null,
    );
    expect(need).toMatchObject({ typed: true, rn: 2 });
  });

  it("stale id and no colour falls back to patient count", () => {
    const need = computeShiftNeed(
      shift({ censusBandId: "deleted", acuityLevel: null, actualCensus: 7 }),
      [green],
      null,
    );
    expect(need).toMatchObject({ typed: true, rn: 2 });
  });

  it("nothing matches: plain headcount", () => {
    const need = computeShiftNeed(
      shift({ censusBandId: null, acuityLevel: null, requiredStaffCount: 3 }),
      [],
      null,
    );
    expect(need).toMatchObject({
      rn: 0,
      lvn: 0,
      cna: 0,
      anyRole: 3,
      total: 3,
      typed: false,
    });
  });

  it("acuity extras count as RN need only without a band", () => {
    const noBand = computeShiftNeed(
      shift({
        censusBandId: null,
        acuityLevel: null,
        requiredStaffCount: 3,
        acuityExtraStaff: 1,
      }),
      [],
      null,
    );
    expect(noBand).toMatchObject({ rn: 1, anyRole: 3, total: 4 });

    const withBand = computeShiftNeed(
      shift({ censusBandId: "g", acuityExtraStaff: 1 }),
      [green],
      null,
    );
    expect(withBand.total).toBe(4);
  });

  it("on-call never takes the band", () => {
    const need = computeShiftNeed(
      shift({ shiftType: "on_call", requiredStaffCount: 1 }),
      [green],
      { minStaffDay: 3, minStaffNight: 2 },
    );
    expect(need).toMatchObject({
      rn: 0,
      lvn: 0,
      cna: 0,
      anyRole: 1,
      total: 1,
      typed: false,
    });
  });

  it("band with no unit matches any unit", () => {
    const need = computeShiftNeed(
      shift({ unit: "ICU" }),
      [{ ...green, unit: undefined }],
      null,
    );
    expect(need.typed).toBe(true);
  });

  it("null floor applies no floor", () => {
    const need = computeShiftNeed(
      shift({ censusBandId: null, acuityLevel: null, requiredStaffCount: 1 }),
      [],
      null,
    );
    expect(need.total).toBe(1);
  });
});
