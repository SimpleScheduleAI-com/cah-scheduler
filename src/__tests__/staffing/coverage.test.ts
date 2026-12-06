/**
 * computeCoverage — which places on a shift are filled and which are short,
 * given the stored roles of the people on it. Pure.
 */
import { describe, it, expect } from "vitest";
import {
  computeCoverage,
  formatCounts,
  formatCoverageLine,
  overQualifiedLine,
  type Coverage,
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

describe("overQualifiedBy", () => {
  const sum = (c: Coverage) =>
    c.overQualifiedBy.reduce((n, e) => n + e.count, 0);

  it("is empty when no place is covered by a higher license", () => {
    const c = computeCoverage(["RN", "RN", "LPN", "CNA"], need(2, 1, 1));
    expect(c.overQualifiedBy).toEqual([]);
    expect(sum(c)).toBe(c.overQualified);
  });

  it("an RN on the LVN place", () => {
    const c = computeCoverage(["RN", "RN", "RN", "CNA"], need(2, 1, 1));
    expect(c.overQualifiedBy).toEqual([{ place: "LVN", by: "RN", count: 1 }]);
    expect(sum(c)).toBe(c.overQualified);
  });

  it("an LVN on the CNA place", () => {
    const c = computeCoverage(["RN", "RN", "LPN", "LPN"], need(2, 1, 1));
    expect(c.overQualifiedBy).toEqual([{ place: "CNA", by: "LVN", count: 1 }]);
    expect(sum(c)).toBe(c.overQualified);
  });

  it("an RN and an LVN on CNA places are two kinds", () => {
    const c = computeCoverage(["RN", "LPN"], need(0, 0, 2));
    expect(c.overQualifiedBy).toEqual([
      { place: "CNA", by: "LVN", count: 1 },
      { place: "CNA", by: "RN", count: 1 },
    ]);
    expect(sum(c)).toBe(c.overQualified);
    expect(c.overQualified).toBe(2);
  });

  it("several kinds on one shift add up to overQualified", () => {
    const c = computeCoverage(["RN", "RN", "RN", "LPN"], need(1, 2, 1));
    expect(c.overQualifiedBy).toEqual([
      { place: "LVN", by: "RN", count: 1 },
      { place: "CNA", by: "RN", count: 1 },
    ]);
    expect(sum(c)).toBe(c.overQualified);
    expect(c.overQualified).toBe(2);
  });
});

describe("overQualifiedLine", () => {
  const by = (place: "LVN" | "CNA" | "any", who: "RN" | "LVN", count: number) =>
    ({ place, by: who, count }) as const;

  it("one CNA place filled by an LVN", () => {
    expect(
      overQualifiedLine({
        overQualified: 1,
        overQualifiedBy: [by("CNA", "LVN", 1)],
      }),
    ).toBe("1 CNA place filled by an LVN");
  });
  it("plural places and plural licenses", () => {
    expect(
      overQualifiedLine({
        overQualified: 2,
        overQualifiedBy: [by("LVN", "RN", 2)],
      }),
    ).toBe("2 LVN places filled by RNs");
    expect(
      overQualifiedLine({
        overQualified: 2,
        overQualifiedBy: [by("CNA", "LVN", 2)],
      }),
    ).toBe("2 CNA places filled by LVNs");
  });
  it("an RN uses an RN, an LVN uses an LVN", () => {
    expect(
      overQualifiedLine({
        overQualified: 1,
        overQualifiedBy: [by("CNA", "RN", 1)],
      }),
    ).toBe("1 CNA place filled by an RN");
  });
  it("several kinds are joined with a semicolon", () => {
    expect(
      overQualifiedLine({
        overQualified: 3,
        overQualifiedBy: [by("LVN", "RN", 1), by("CNA", "LVN", 2)],
      }),
    ).toBe("1 LVN place filled by an RN; 2 CNA places filled by LVNs");
  });
  it("an any-role place has no role in front", () => {
    expect(
      overQualifiedLine({
        overQualified: 1,
        overQualifiedBy: [by("any", "RN", 1)],
      }),
    ).toBe("1 place filled by an RN");
    expect(
      overQualifiedLine({
        overQualified: 2,
        overQualifiedBy: [by("any", "RN", 2)],
      }),
    ).toBe("2 places filled by RNs");
  });
  it("falls back to the old sentence when the detail is absent (older payload)", () => {
    expect(overQualifiedLine({ overQualified: 1 })).toBe(
      "1 place covered by a higher license",
    );
    expect(overQualifiedLine({ overQualified: 3, overQualifiedBy: [] })).toBe(
      "3 places covered by a higher license",
    );
  });
  it("is null when no place is covered by a higher license", () => {
    expect(overQualifiedLine({ overQualified: 0 })).toBeNull();
    expect(overQualifiedLine({})).toBeNull();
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
