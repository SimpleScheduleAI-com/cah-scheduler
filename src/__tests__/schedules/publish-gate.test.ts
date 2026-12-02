/**
 * The publish gate (founder, 2026-12-02): a schedule whose only hard violations
 * are open staffing gaps may be published with a recorded reason; a hard rule
 * that protects a person always has to be fixed first.
 */
import { describe, it, expect } from "vitest";
import {
  GAP_RULE_IDS,
  publishGate,
  summariseGaps,
} from "@/lib/schedules/publish-gate";

const v = (ruleId: string, ruleName = ruleId) => ({ ruleId, ruleName });

describe("publishGate", () => {
  it("lists exactly the four staffing-gap rules, in order", () => {
    expect(GAP_RULE_IDS).toEqual([
      "min-staff",
      "charge-nurse",
      "level2-supervision",
      "patient-ratio",
    ]);
  });

  it("is clear when there is no hard violation", () => {
    const gate = publishGate([]);
    expect(gate).toEqual({ mode: "clear", gaps: [], blocking: [] });
  });

  it("needs a reason when every violation is a gap rule", () => {
    const list = [v("min-staff"), v("charge-nurse"), v("patient-ratio")];
    const gate = publishGate(list);
    expect(gate.mode).toBe("needs_reason");
    expect(gate.gaps).toEqual(list);
    expect(gate.blocking).toEqual([]);
  });

  it("each gap rule alone needs a reason", () => {
    for (const id of GAP_RULE_IDS) {
      expect(publishGate([v(id)]).mode, id).toBe("needs_reason");
    }
  });

  it("is blocked by a rule that protects a person", () => {
    for (const id of [
      "rest-hours",
      "max-hours-60",
      "no-overlapping-shifts",
      "staff-on-leave",
      "icu-competency",
      "max-consecutive",
      "prn-availability",
      "unit-qualification",
      "on-call-limits",
      "level1-preceptor",
    ]) {
      const gate = publishGate([v(id)]);
      expect(gate.mode, id).toBe("blocked");
      expect(gate.blocking).toHaveLength(1);
      expect(gate.gaps).toEqual([]);
    }
  });

  it("is blocked when gaps and blocking violations are mixed, with both lists filled", () => {
    const list = [
      v("min-staff"),
      v("rest-hours"),
      v("charge-nurse"),
      v("staff-on-leave"),
      v("charge-nurse"),
    ];
    const gate = publishGate(list);
    expect(gate.mode).toBe("blocked");
    expect(gate.gaps.map((g) => g.ruleId)).toEqual([
      "min-staff",
      "charge-nurse",
      "charge-nurse",
    ]);
    expect(gate.blocking.map((b) => b.ruleId)).toEqual([
      "rest-hours",
      "staff-on-leave",
    ]);
  });

  it("treats an unknown rule id as blocking", () => {
    const gate = publishGate([v("some-future-rule")]);
    expect(gate.mode).toBe("blocked");
    expect(gate.blocking).toHaveLength(1);
  });
});

describe("summariseGaps", () => {
  it("counts by rule, in GAP_RULE_IDS order, with the rule's name", () => {
    const gaps = [
      v("patient-ratio", "Patient-to-Nurse Ratio"),
      v("charge-nurse", "Charge Nurse Required"),
      v("charge-nurse", "Charge Nurse Required"),
      v("min-staff", "Minimum Staff Per Shift"),
      v("charge-nurse", "Charge Nurse Required"),
      v("charge-nurse", "Charge Nurse Required"),
    ];
    expect(summariseGaps(gaps)).toEqual([
      { ruleId: "min-staff", ruleName: "Minimum Staff Per Shift", count: 1 },
      { ruleId: "charge-nurse", ruleName: "Charge Nurse Required", count: 4 },
      {
        ruleId: "patient-ratio",
        ruleName: "Patient-to-Nurse Ratio",
        count: 1,
      },
    ]);
  });

  it("is empty for no gaps, and falls back to the rule id when a name is missing", () => {
    expect(summariseGaps([])).toEqual([]);
    expect(summariseGaps([{ ruleId: "min-staff" }])).toEqual([
      { ruleId: "min-staff", ruleName: "min-staff", count: 1 },
    ]);
  });
});
