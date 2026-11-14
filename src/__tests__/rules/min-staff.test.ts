import { describe, it, expect } from "vitest";
import { minStaffRule } from "@/lib/engine/rules/min-staff";
import {
  makeContext,
  makeShift,
  makeAssignment,
  makeStaff,
  makeNeed,
} from "../helpers/context";

describe("min-staff rule", () => {
  it("passes when shift has exactly required staff count", () => {
    const shift = makeShift({ id: "s1", requiredStaffCount: 2 });
    const a1 = makeAssignment({ id: "a1", shiftId: "s1", staffId: "staff-1" });
    const a2 = makeAssignment({ id: "a2", shiftId: "s1", staffId: "staff-2" });
    // unitConfig: null disables the unit-level floor so we test only requiredStaffCount logic
    const ctx = makeContext({
      shiftMap: new Map([["s1", shift]]),
      assignments: [a1, a2],
      unitConfig: null,
    });
    expect(minStaffRule.evaluate(ctx)).toHaveLength(0);
  });

  it("passes when shift has more than required staff", () => {
    const shift = makeShift({ id: "s1", requiredStaffCount: 2 });
    const assignments = ["staff-1", "staff-2", "staff-3"].map((id, i) =>
      makeAssignment({ id: `a${i}`, shiftId: "s1", staffId: id }),
    );
    const ctx = makeContext({
      shiftMap: new Map([["s1", shift]]),
      assignments,
    });
    expect(minStaffRule.evaluate(ctx)).toHaveLength(0);
  });

  it("flags shift with too few staff", () => {
    const shift = makeShift({ id: "s1", requiredStaffCount: 3 });
    const a1 = makeAssignment({ id: "a1", shiftId: "s1", staffId: "staff-1" });
    const ctx = makeContext({
      shiftMap: new Map([["s1", shift]]),
      assignments: [a1],
    });
    const violations = minStaffRule.evaluate(ctx);
    expect(violations).toHaveLength(1);
    expect(violations[0].ruleId).toBe("min-staff");
    expect(violations[0].ruleType).toBe("hard");
    expect(violations[0].shiftId).toBe("s1");
    expect(violations[0].description).toContain("1 staff");
    expect(violations[0].description).toContain("requires 3");
  });

  it("flags completely unstaffed shift", () => {
    const shift = makeShift({ id: "s1", requiredStaffCount: 2 });
    const ctx = makeContext({
      shiftMap: new Map([["s1", shift]]),
      assignments: [],
    });
    const violations = minStaffRule.evaluate(ctx);
    expect(violations).toHaveLength(1);
    expect(violations[0].description).toContain("0 staff");
  });

  it("uses census band count when census is set and band matches", () => {
    // Band requires 2 RNs + 1 CNA = 3 total, but census data takes precedence
    const shift = makeShift({
      id: "s1",
      requiredStaffCount: 2,
      actualCensus: 4,
    });
    const band = {
      id: "b1",
      minPatients: 1,
      maxPatients: 6,
      requiredRNs: 3,
      requiredLPNs: 0,
      requiredCNAs: 1,
      requiredChargeNurses: 1,
      patientToNurseRatio: "2:1",
    };
    // Two RNs assigned, but the band needs 3 RN + 1 CNA
    const assignments = ["rn1", "rn2"].map((id, i) =>
      makeAssignment({ id: `a${i}`, shiftId: "s1", staffId: id }),
    );
    const staffMap = new Map([
      ["rn1", makeStaff({ id: "rn1", role: "RN" })],
      ["rn2", makeStaff({ id: "rn2", role: "RN" })],
    ]);
    const ctx = makeContext({
      shiftMap: new Map([["s1", shift]]),
      staffMap,
      assignments,
      censusBands: [band],
    });
    const violations = minStaffRule.evaluate(ctx);
    expect(violations).toHaveLength(1);
    expect(violations[0].description).toContain("short 1 RN, 1 CNA");
    expect(violations[0].description).toContain("needs 3 RN, 1 CNA");
  });

  it("uses shift requiredStaffCount when no matching census band", () => {
    const shift = makeShift({
      id: "s1",
      requiredStaffCount: 2,
      actualCensus: 100,
    });
    // No matching band for census=100
    const band = {
      id: "b1",
      minPatients: 0,
      maxPatients: 6,
      requiredRNs: 3,
      requiredLPNs: 0,
      requiredCNAs: 0,
      requiredChargeNurses: 1,
      patientToNurseRatio: "2:1",
    };
    const a1 = makeAssignment({ id: "a1", shiftId: "s1", staffId: "staff-1" });
    const a2 = makeAssignment({ id: "a2", shiftId: "s1", staffId: "staff-2" });
    // unitConfig: null disables the unit-level floor so we test only census fallback logic
    const ctx = makeContext({
      shiftMap: new Map([["s1", shift]]),
      assignments: [a1, a2],
      censusBands: [band],
      unitConfig: null,
    });
    // Census 100 doesn't match band (0-6), so falls back to requiredStaffCount=2, which is met
    expect(minStaffRule.evaluate(ctx)).toHaveLength(0);
  });

  it("generates one violation per understaffed shift", () => {
    const s1 = makeShift({ id: "s1", requiredStaffCount: 2 });
    const s2 = makeShift({
      id: "s2",
      requiredStaffCount: 3,
      date: "2026-02-11",
    });
    const a1 = makeAssignment({ id: "a1", shiftId: "s1", staffId: "staff-1" });
    const ctx = makeContext({
      shiftMap: new Map([
        ["s1", s1],
        ["s2", s2],
      ]),
      assignments: [a1],
    });
    const violations = minStaffRule.evaluate(ctx);
    expect(violations).toHaveLength(2); // Both shifts are short
  });

  it("flags a shift short of an RN even at full headcount", () => {
    const shift = makeShift({
      id: "s1",
      shiftType: "night",
      need: makeNeed(2, 1, 1),
    });
    const staffMap = new Map([
      ["rn1", makeStaff({ id: "rn1", role: "RN" })],
      ["lv1", makeStaff({ id: "lv1", role: "LPN" })],
      ["c1", makeStaff({ id: "c1", role: "CNA" })],
      ["c2", makeStaff({ id: "c2", role: "CNA" })],
    ]);
    const assignments = ["rn1", "lv1", "c1", "c2"].map((id) =>
      makeAssignment({ id: `a-${id}`, shiftId: "s1", staffId: id }),
    );
    const v = minStaffRule.evaluate(
      makeContext({
        shiftMap: new Map([["s1", shift]]),
        staffMap,
        assignments,
      }),
    );
    expect(v).toHaveLength(1);
    expect(v[0].description).toBe(
      "Shift on 2026-02-10 (night) is short 1 RN — needs 2 RN, 1 LVN, 1 CNA; has 1 RN, 1 LVN, 2 CNA",
    );
  });

  it("passes when an RN covers the LVN place", () => {
    const shift = makeShift({ id: "s1", need: makeNeed(2, 1, 1) });
    const staffMap = new Map([
      ["rn1", makeStaff({ id: "rn1", role: "RN" })],
      ["rn2", makeStaff({ id: "rn2", role: "RN" })],
      ["rn3", makeStaff({ id: "rn3", role: "RN" })],
      ["c1", makeStaff({ id: "c1", role: "CNA" })],
    ]);
    const assignments = ["rn1", "rn2", "rn3", "c1"].map((id) =>
      makeAssignment({ id: `a-${id}`, shiftId: "s1", staffId: id }),
    );
    const v = minStaffRule.evaluate(
      makeContext({
        shiftMap: new Map([["s1", shift]]),
        staffMap,
        assignments,
      }),
    );
    expect(v).toHaveLength(0);
  });

  it("counts the LVN place the old rule ignored", () => {
    const shift = makeShift({ id: "s1", need: makeNeed(2, 1, 1) });
    const staffMap = new Map([
      ["rn1", makeStaff({ id: "rn1", role: "RN" })],
      ["rn2", makeStaff({ id: "rn2", role: "RN" })],
      ["c1", makeStaff({ id: "c1", role: "CNA" })],
    ]);
    const assignments = ["rn1", "rn2", "c1"].map((id) =>
      makeAssignment({ id: `a-${id}`, shiftId: "s1", staffId: id }),
    );
    const v = minStaffRule.evaluate(
      makeContext({
        shiftMap: new Map([["s1", shift]]),
        staffMap,
        assignments,
      }),
    );
    expect(v).toHaveLength(1);
    expect(v[0].description).toContain("short 1 LVN");
  });

  it("skips shifts that do not count toward staffing", () => {
    const shift = makeShift({
      id: "s1",
      countsTowardStaffing: false,
      need: makeNeed(2, 1, 1),
    });
    const v = minStaffRule.evaluate(
      makeContext({ shiftMap: new Map([["s1", shift]]), assignments: [] }),
    );
    expect(v).toHaveLength(0);
  });

  it("an on-call shift needs only its own count", () => {
    const shift = makeShift({
      id: "s1",
      shiftType: "on_call",
      requiredStaffCount: 1,
      censusBandId: "b1",
    });
    const band = {
      id: "b1",
      minPatients: 0,
      maxPatients: 6,
      requiredRNs: 2,
      requiredLPNs: 0,
      requiredCNAs: 1,
      requiredChargeNurses: 1,
      patientToNurseRatio: "2:1",
    };
    const ctx = makeContext({
      shiftMap: new Map([["s1", shift]]),
      assignments: [
        makeAssignment({ id: "a1", shiftId: "s1", staffId: "staff-1" }),
      ],
      censusBands: [band],
    });
    expect(minStaffRule.evaluate(ctx)).toHaveLength(0);
  });

  it("an acuity extra on an unbanded shift must be an RN", () => {
    const shift = makeShift({
      id: "s1",
      requiredStaffCount: 2,
      acuityExtraStaff: 1,
    });
    const run = (roles: string[]) => {
      const ids = roles.map((_, i) => `p${i}`);
      const staffMap = new Map(
        ids.map((id, i) => [id, makeStaff({ id, role: roles[i] })]),
      );
      const assignments = ids.map((id) =>
        makeAssignment({ id: `a-${id}`, shiftId: "s1", staffId: id }),
      );
      return minStaffRule.evaluate(
        makeContext({
          shiftMap: new Map([["s1", shift]]),
          staffMap,
          assignments,
          unitConfig: null,
        }),
      );
    };
    const short = run(["CNA", "CNA", "CNA"]);
    expect(short).toHaveLength(1);
    expect(short[0].description).toContain("short 1 RN");
    expect(short[0].description).toContain("needs 1 RN, 2 any role");
    expect(run(["RN", "CNA", "CNA"])).toHaveLength(0);
  });
});
