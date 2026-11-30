/**
 * Every path that builds a variant runs overtime relief, then the agency pass,
 * then levelling: the three full runs (generateSchedule) and the two
 * candidates derived from Balanced in the runner. Without the two derived calls, a Fairness or Cost
 * schedule built from Balanced would skip the step a full run takes.
 *
 * Scratch-database hooks and `importAndGenerate` come from ./sample-harness.
 */
import { describe, it, expect, vi } from "vitest";
import { buildSampleWorkbook } from "@/lib/demo/sample-hospital";
import {
  BALANCED,
  COST_OPTIMIZED,
  FAIR,
} from "@/lib/engine/scheduler/weight-profiles";
import { TODAY, importAndGenerate, useScratchDatabase } from "./sample-harness";

vi.mock("@/lib/engine/scheduler/agency", async () => {
  const actual = await vi.importActual<
    typeof import("@/lib/engine/scheduler/agency")
  >("@/lib/engine/scheduler/agency");
  return {
    ...actual,
    replaceAgencyShifts: vi.fn(actual.replaceAgencyShifts),
  };
});
vi.mock("@/lib/engine/scheduler", async () => {
  const actual = await vi.importActual<typeof import("@/lib/engine/scheduler")>(
    "@/lib/engine/scheduler",
  );
  return { ...actual, generateSchedule: vi.fn(actual.generateSchedule) };
});
vi.mock("@/lib/engine/scheduler/overtime-relief", async () => {
  const actual = await vi.importActual<
    typeof import("@/lib/engine/scheduler/overtime-relief")
  >("@/lib/engine/scheduler/overtime-relief");
  return { ...actual, relieveOvertime: vi.fn(actual.relieveOvertime) };
});
vi.mock("@/lib/engine/scheduler/levelling", async () => {
  const actual = await vi.importActual<
    typeof import("@/lib/engine/scheduler/levelling")
  >("@/lib/engine/scheduler/levelling");
  return { ...actual, levelHours: vi.fn(actual.levelHours) };
});

vi.setConfig({ testTimeout: 180_000 });

useScratchDatabase();

describe("the agency pass runs in every variant path", () => {
  it("is called once per levelling, under each variant's own weights, between two overtime-relief passes (own runs and derived candidates)", async () => {
    const agency = await import("@/lib/engine/scheduler/agency");
    const levelling = await import("@/lib/engine/scheduler/levelling");
    const relief = await import("@/lib/engine/scheduler/overtime-relief");
    const scheduler = await import("@/lib/engine/scheduler");
    vi.mocked(agency.replaceAgencyShifts).mockClear();
    vi.mocked(relief.relieveOvertime).mockClear();
    vi.mocked(levelling.levelHours).mockClear();
    vi.mocked(scheduler.generateSchedule).mockClear();

    await importAndGenerate(buildSampleWorkbook(TODAY), "Med-Surg", 1);

    const agencyCalls = vi.mocked(agency.replaceAgencyShifts).mock;
    const levelCalls = vi.mocked(levelling.levelHours).mock;
    const reliefCalls = vi.mocked(relief.relieveOvertime).mock;
    // Balanced, Fairness own run, Fairness derived, Cost own run, Cost derived;
    // two overtime-relief passes in each.
    expect(agencyCalls.calls).toHaveLength(5);
    expect(levelCalls.calls).toHaveLength(5);
    expect(reliefCalls.calls).toHaveLength(10);

    // Compared by value: the job may hold its own copies of the profiles.
    const weightsUsed = agencyCalls.calls.map((c) => c[2]);
    const count = (profile: typeof BALANCED) =>
      weightsUsed.filter((w) => JSON.stringify(w) === JSON.stringify(profile))
        .length;
    expect(count(BALANCED)).toBe(1);
    expect(count(FAIR)).toBe(2);
    expect(count(COST_OPTIMIZED)).toBe(2);

    // Both overtime-relief passes of a path run under its agency pass's weights.
    expect(reliefCalls.calls.map((c) => c[2])).toEqual(
      weightsUsed.flatMap((w) => [w, w]),
    );

    // In each path: relief, the agency pass, levelling, relief again, each
    // getting exactly what the step before it returned.
    for (let k = 0; k < 5; k++) {
      const first = 2 * k;
      const last = 2 * k + 1;
      expect(reliefCalls.invocationCallOrder[first]).toBeLessThan(
        agencyCalls.invocationCallOrder[k],
      );
      expect(agencyCalls.calls[k][0]).toBe(reliefCalls.results[first].value);
      expect(agencyCalls.invocationCallOrder[k]).toBeLessThan(
        levelCalls.invocationCallOrder[k],
      );
      expect(levelCalls.calls[k][0]).toBe(agencyCalls.results[k].value);
      expect(levelCalls.invocationCallOrder[k]).toBeLessThan(
        reliefCalls.invocationCallOrder[last],
      );
      expect(reliefCalls.calls[last][0]).toBe(levelCalls.results[k].value);
      // The final schedule of the path has no overtime a move could relieve.
      expect(
        relief.relievableOvertime(
          reliefCalls.results[last].value,
          reliefCalls.calls[last][1],
        ),
      ).toEqual([]);
    }

    // What each full run (generateSchedule) returned is its last relief's
    // result, with nothing relievable left.
    const runs = vi.mocked(scheduler.generateSchedule).mock.results;
    expect(runs).toHaveLength(3);
    const finals = [0, 1, 2, 3, 4].map((k) => reliefCalls.results[2 * k + 1]);
    for (const run of runs) {
      const k = finals.findIndex((f) => f.value === run.value.assignments);
      expect(k).toBeGreaterThanOrEqual(0);
      expect(
        relief.relievableOvertime(
          run.value.assignments,
          reliefCalls.calls[2 * k + 1][1],
        ),
      ).toEqual([]);
    }
  });
});
