/**
 * computeCoverage — which places on a shift are filled and which are short,
 * given the stored roles of the people on it. Pure.
 */
import { describe, it, expect } from "vitest";
import {
  computeCoverage,
  formatCounts,
  formatCoverageLine,
} from "@/lib/staffing/coverage";
import { roleLabel } from "@/lib/staffing/labels";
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

describe("computeCoverage", () => {
  it("exact mix is covered", () => {
    const c = computeCoverage(["RN", "RN", "LPN", "CNA"], need(2, 1, 1));
    expect(c.shortTotal).toBe(0);
    expect(c.overQualified).toBe(0);
    expect(c.surplus).toBe(0);
  });

  it("short of an RN is short however many others", () => {
    const c = computeCoverage(["RN", "LPN", "CNA"], need(2, 1, 1));
    expect(c.short).toEqual({ rn: 1, lvn: 0, cna: 0, anyRole: 0 });
    expect(c.shortTotal).toBe(1);
  });

  it("an RN covers the LVN place", () => {
    const c = computeCoverage(["RN", "RN", "RN", "CNA"], need(2, 1, 1));
    expect(c.shortTotal).toBe(0);
    expect(c.overQualified).toBe(1);
  });

  it("RN and LVN cover CNA places", () => {
    const c = computeCoverage(["RN", "LPN"], need(0, 0, 2));
    expect(c.shortTotal).toBe(0);
    expect(c.overQualified).toBe(2);
  });

  it("a CNA never covers an RN place", () => {
    const c = computeCoverage(["RN", "CNA", "CNA"], need(2, 0, 1));
    expect(c.short.rn).toBe(1);
    expect(c.shortTotal).toBe(1);
    expect(c.surplus).toBe(1);
  });

  it("an LVN never covers an RN place", () => {
    const c = computeCoverage(["LPN", "LPN", "CNA"], need(1, 1, 1));
    expect(c.short.rn).toBe(1);
    expect(c.surplus).toBe(1);
  });

  it("five CNAs and no RN is short, not just over", () => {
    const c = computeCoverage(
      ["CNA", "CNA", "CNA", "CNA", "CNA"],
      need(2, 0, 1),
    );
    expect(c.short.rn).toBe(2);
    expect(c.shortTotal).toBe(2);
    expect(c.surplus).toBe(4);
  });

  it("any-role places take whoever is left", () => {
    expect(computeCoverage(["RN", "CNA"], need(1, 0, 0, 1)).shortTotal).toBe(0);
    const c = computeCoverage(["CNA", "CNA"], need(1, 0, 0, 1));
    expect(c.short.rn).toBe(1);
    expect(c.filled.anyRole).toBe(1);
    expect(c.surplus).toBe(1);
  });

  it("unknown role fills only any-role places", () => {
    const c = computeCoverage(["RN", "TECH"], need(1, 0, 1));
    expect(c.short.cna).toBe(1);
    expect(c.have.other).toBe(1);
    expect(c.surplus).toBe(1);
  });

  it("untyped headcount", () => {
    const c = computeCoverage(["", "x"], need(0, 0, 0, 3));
    expect(c.short.anyRole).toBe(1);
    expect(c.shortTotal).toBe(1);
  });

  it("empty shift", () => {
    expect(computeCoverage([], need(2, 1, 1)).shortTotal).toBe(4);
  });
});

describe("labels and formatting", () => {
  it("roleLabel shows LPN as LVN", () => {
    expect(roleLabel("LPN")).toBe("LVN");
    expect(roleLabel("RN")).toBe("RN");
  });

  it("roleLabel honours NEXT_PUBLIC_VOCATIONAL_NURSE_LABEL=LPN at call time", () => {
    const prev = process.env.NEXT_PUBLIC_VOCATIONAL_NURSE_LABEL;
    process.env.NEXT_PUBLIC_VOCATIONAL_NURSE_LABEL = "LPN";
    try {
      expect(roleLabel("LPN")).toBe("LPN");
    } finally {
      if (prev === undefined) {
        delete process.env.NEXT_PUBLIC_VOCATIONAL_NURSE_LABEL;
      } else {
        process.env.NEXT_PUBLIC_VOCATIONAL_NURSE_LABEL = prev;
      }
    }
  });

  it("formatCounts", () => {
    expect(formatCounts({ rn: 2, lvn: 1, cna: 1 })).toBe("2 RN, 1 LVN, 1 CNA");
    expect(formatCounts({ rn: 1, lvn: 0, cna: 0, anyRole: 1 })).toBe(
      "1 RN, 1 any role",
    );
    expect(formatCounts({ rn: 0, lvn: 0, cna: 0 })).toBe("none");
  });

  it("formatCoverageLine", () => {
    const n = need(2, 1, 1);
    expect(
      formatCoverageLine(n, computeCoverage(["RN", "LPN", "CNA"], n)),
    ).toBe("RN 1/2 · LVN 1/1 · CNA 1/1");
    const u = need(0, 0, 0, 3);
    expect(formatCoverageLine(u, computeCoverage(["RN", "RN"], u))).toBe(
      "2/3 staff",
    );
  });
});
