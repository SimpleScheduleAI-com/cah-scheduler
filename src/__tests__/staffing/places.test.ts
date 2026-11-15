/**
 * Places — which place is short next, who may fill it, and whether a change
 * makes a shift's shortfall worse. Pure.
 */
import { describe, it, expect } from "vitest";
import {
  roleRank,
  nextShortPlace,
  canFillPlace,
  overRank,
  worsensShortfall,
  type PlaceKind,
} from "@/lib/staffing/places";
import type { ShiftNeed } from "@/lib/staffing/need";

const need = (
  rn: number,
  lvn: number,
  cna: number,
  anyRole = 0,
): ShiftNeed => ({
  rn,
  lvn,
  cna,
  anyRole,
  total: rn + lvn + cna + anyRole,
  chargeRequired: false,
  typed: rn + lvn + cna > 0,
});

describe("roleRank", () => {
  it("role ranks", () => {
    expect(roleRank("RN")).toBe(3);
    expect(roleRank("LPN")).toBe(2);
    expect(roleRank("CNA")).toBe(1);
    expect(roleRank("TECH")).toBe(0);
    expect(roleRank("")).toBe(0);
  });
});

describe("nextShortPlace", () => {
  it("highest short place first", () => {
    expect(nextShortPlace({ rn: 1, lvn: 1, cna: 0, anyRole: 2 })).toBe("rn");
  });

  it("skips places marked unfillable", () => {
    const skip = new Set<PlaceKind>(["rn"]);
    expect(nextShortPlace({ rn: 1, lvn: 1, cna: 0, anyRole: 2 }, skip)).toBe(
      "lvn",
    );
  });

  it("nothing short", () => {
    expect(nextShortPlace({ rn: 0, lvn: 0, cna: 0, anyRole: 0 })).toBeNull();
  });

  it("everything short is skipped", () => {
    const skip = new Set<PlaceKind>(["rn"]);
    expect(
      nextShortPlace({ rn: 1, lvn: 0, cna: 0, anyRole: 0 }, skip),
    ).toBeNull();
  });
});

describe("canFillPlace", () => {
  it("only an RN fills an RN place", () => {
    expect(canFillPlace("RN", "rn")).toBe(true);
    expect(canFillPlace("LPN", "rn")).toBe(false);
    expect(canFillPlace("CNA", "rn")).toBe(false);
  });

  it("RN and LVN fill an LVN place", () => {
    expect(canFillPlace("RN", "lvn")).toBe(true);
    expect(canFillPlace("LPN", "lvn")).toBe(true);
    expect(canFillPlace("CNA", "lvn")).toBe(false);
  });

  it("anyone licensed fills a CNA place, not an unknown role", () => {
    expect(canFillPlace("RN", "cna")).toBe(true);
    expect(canFillPlace("LPN", "cna")).toBe(true);
    expect(canFillPlace("CNA", "cna")).toBe(true);
    expect(canFillPlace("TECH", "cna")).toBe(false);
  });

  it("any-role takes anyone", () => {
    expect(canFillPlace("TECH", "anyRole")).toBe(true);
    expect(canFillPlace("", "anyRole")).toBe(true);
  });
});

describe("overRank", () => {
  it("over-rank", () => {
    expect(overRank("RN", "cna")).toBe(2);
    expect(overRank("LPN", "cna")).toBe(1);
    expect(overRank("CNA", "cna")).toBe(0);
    expect(overRank("RN", "lvn")).toBe(1);
    expect(overRank("RN", "rn")).toBe(0);
  });

  it("any-role places have no role preference", () => {
    expect(overRank("CNA", "anyRole")).toBe(0);
    expect(overRank("LPN", "anyRole")).toBe(0);
    expect(overRank("RN", "anyRole")).toBe(0);
    expect(overRank("", "anyRole")).toBe(0);
  });
});

describe("worsensShortfall", () => {
  it("swapping an RN out for a CNA worsens a 2-RN shift", () => {
    expect(
      worsensShortfall(
        ["RN", "RN", "CNA"],
        ["RN", "CNA", "CNA"],
        need(2, 0, 1),
      ),
    ).toBe(true);
  });

  it("swapping within a role never worsens", () => {
    expect(
      worsensShortfall(["RN", "RN", "CNA"], ["RN", "RN", "CNA"], need(2, 0, 1)),
    ).toBe(false);
  });

  it("equal shortfall is not worse", () => {
    expect(worsensShortfall(["RN", "CNA"], ["CNA", "RN"], need(2, 0, 1))).toBe(
      false,
    );
  });

  it("an RN replacing a CNA does not worsen", () => {
    expect(
      worsensShortfall(["RN", "RN", "CNA"], ["RN", "RN", "RN"], need(2, 0, 1)),
    ).toBe(false);
  });
});
