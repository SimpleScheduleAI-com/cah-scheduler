/**
 * Every path that builds a variant runs overtime relief, then the agency pass,
 * then levelling: the three full runs (generateSchedule) and the two
 * candidates derived from Balanced in the runner. Without the two derived calls, a Fairness or Cost
 * schedule built from Balanced would skip the step a full run takes. The
 * derived Fairness candidate has one more step, between relief and the agency
 * pass: staff overtime goes to agency where agency can take it.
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
    replaceStaffOvertimeWithAgency: vi.fn(
      actual.replaceStaffOvertimeWithAgency,
    ),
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
vi.mock("@/lib/engine/scheduler/local-search", async () => {
  const actual = await vi.importActual<
    typeof import("@/lib/engine/scheduler/local-search")
  >("@/lib/engine/scheduler/local-search");
  return {
    ...actual,
    weekendRedistributionSweep: vi.fn(actual.weekendRedistributionSweep),
  };
});
vi.mock("@/lib/engine/scheduler/levelling", async () => {
  const actual = await vi.importActual<
    typeof import("@/lib/engine/scheduler/levelling")
  >("@/lib/engine/scheduler/levelling");
  return { ...actual, levelHours: vi.fn(actual.levelHours) };
});

vi.mock("@/lib/engine/scheduler/closing-phase", async () => {
  const actual = await vi.importActual<
    typeof import("@/lib/engine/scheduler/closing-phase")
  >("@/lib/engine/scheduler/closing-phase");
  return {
    ...actual,
    closingPhase: vi.fn(actual.closingPhase),
    tradeWeekends: vi.fn(actual.tradeWeekends),
  };
});

vi.setConfig({ testTimeout: 180_000 });

useScratchDatabase();

describe("the agency pass runs in every variant path", () => {
  it("runs once per path under the variant's own weights, after an overtime-relief pass and before levelling and relief in turn (own runs and derived candidates)", async () => {
    const agency = await import("@/lib/engine/scheduler/agency");
    const levelling = await import("@/lib/engine/scheduler/levelling");
    const relief = await import("@/lib/engine/scheduler/overtime-relief");
    const scheduler = await import("@/lib/engine/scheduler");
    const closing = await import("@/lib/engine/scheduler/closing-phase");
    vi.mocked(closing.closingPhase).mockClear();
    vi.mocked(closing.tradeWeekends).mockClear();
    const localSearch = await import("@/lib/engine/scheduler/local-search");
    vi.mocked(localSearch.weekendRedistributionSweep).mockClear();
    vi.mocked(agency.replaceAgencyShifts).mockClear();
    vi.mocked(agency.replaceStaffOvertimeWithAgency).mockClear();
    vi.mocked(relief.relieveOvertime).mockClear();
    vi.mocked(levelling.levelHours).mockClear();
    vi.mocked(scheduler.generateSchedule).mockClear();

    await importAndGenerate(buildSampleWorkbook(TODAY), "Med-Surg", 1);

    const agencyCalls = vi.mocked(agency.replaceAgencyShifts).mock;
    const levelCalls = vi.mocked(levelling.levelHours).mock;
    const reliefCalls = vi.mocked(relief.relieveOvertime).mock;
    const handCalls = vi.mocked(agency.replaceStaffOvertimeWithAgency).mock;
    // Balanced, Fairness own run, Fairness derived, Cost own run, Cost derived.
    expect(agencyCalls.calls).toHaveLength(5);

    // Compared by value: the job may hold its own copies of the profiles.
    const weightsUsed = agencyCalls.calls.map((c) => c[2]);
    const count = (profile: typeof BALANCED) =>
      weightsUsed.filter((w) => JSON.stringify(w) === JSON.stringify(profile))
        .length;
    expect(count(BALANCED)).toBe(1);
    expect(count(FAIR)).toBe(2);
    expect(count(COST_OPTIMIZED)).toBe(2);
    // The hand-over step runs once early, on the derived Fairness candidate,
    // and with the charge places as the last step of both Fairness builds
    // (1.34.1; twice in a build that also finishes with weekend trades).
    expect(handCalls.calls.filter((c) => !c[2])).toHaveLength(1);
    expect(handCalls.calls.filter((c) => c[2]).length).toBeGreaterThanOrEqual(
      2,
    );

    // The preference guard is on the weekend sweeps of one definition
    // (guardedFairnessSweep) and no others: Balanced's free exchanges
    // (2026-12-06; equal hours only) and the Fairness candidate derived from
    // Balanced (exactly once). Since 1.24.0 the baseline runs its free
    // exchanges and the closing phase in rounds, so there is one free sweep
    // per round: exactly as many as the closing phase calls under Balanced's
    // policy (the only ones; the Balanced full run leaves the step to the
    // runner). If the runner stops setting the flag, or sets it on another
    // sweep, this fails.
    const closingCalls = vi.mocked(closing.closingPhase).mock;
    const rounds = closingCalls.calls.filter(
      (c) => c[2].costPolicy === "balanced",
    ).length;
    expect(rounds).toBeGreaterThanOrEqual(1);
    const sweepCalls = vi.mocked(localSearch.weekendRedistributionSweep).mock
      .calls;
    const sweepWeights = sweepCalls.map((c) => c[2]);
    const guarded = sweepWeights.filter((w) => w.protectPreferences === true);
    expect(guarded.filter((w) => !w.equalHoursOnly)).toHaveLength(1);
    expect(guarded.filter((w) => w.equalHoursOnly === true)).toHaveLength(
      rounds,
    );
    expect(sweepWeights.filter((w) => !w.protectPreferences).length).toBe(
      sweepWeights.length - guarded.length,
    );
    expect(sweepWeights.length).toBeGreaterThan(1);

    // Every call of the three passes in the order they ran.
    type Step = { kind: "R" | "A" | "L" | "S"; i: number; order: number };
    const steps: Step[] = [
      ...reliefCalls.invocationCallOrder.map((order, i) => ({
        kind: "R" as const,
        i,
        order,
      })),
      // The early hand-over only; the last step comes after the closing phase.
      ...handCalls.invocationCallOrder.flatMap((order, i) =>
        handCalls.calls[i][2] ? [] : [{ kind: "S" as const, i, order }],
      ),
      ...agencyCalls.invocationCallOrder.map((order, i) => ({
        kind: "A" as const,
        i,
        order,
      })),
      ...levelCalls.invocationCallOrder.map((order, i) => ({
        kind: "L" as const,
        i,
        order,
      })),
    ].sort((a, b) => a.order - b.order);
    const callsOf = (s: Step) =>
      s.kind === "R"
        ? reliefCalls
        : s.kind === "S"
          ? handCalls
          : s.kind === "A"
            ? agencyCalls
            : levelCalls;
    const input = (s: Step) => callsOf(s).calls[s.i][0];
    const output = (s: Step) => callsOf(s).results[s.i].value;
    const key = (list: { shiftId: string; staffId: string }[]) =>
      list.map((a) => `${a.shiftId}:${a.staffId}`).sort();

    // Each path: relief, (derived Fairness only: staff overtime to agency),
    // the agency pass, then levelling and relief in turn, each step getting
    // what the one before returned. Its last call is a
    // relief that changed nothing; the path's final list (that relief's input,
    // levelling's output) has no relievable overtime.
    const finals: unknown[] = [];
    let p = 0;
    for (let k = 0; k < 5; k++) {
      const weights = JSON.stringify(weightsUsed[k]);
      expect(steps[p].kind).toBe("R");
      expect(JSON.stringify(reliefCalls.calls[steps[p].i][2])).toBe(weights);
      // Path 2 is the Fairness candidate derived from Balanced.
      if (k === 2) {
        expect(steps[p + 1]).toMatchObject({ kind: "S" });
        expect(input(steps[p + 1])).toBe(output(steps[p]));
        p += 1;
      }
      expect(steps[p + 1]).toMatchObject({ kind: "A", i: k });
      expect(input(steps[p + 1])).toBe(output(steps[p]));
      p += 2;
      let previous = steps[p - 1];
      let lastRelief: Step | null = null;
      while (p < steps.length && steps[p].kind === "L") {
        const level = steps[p];
        const after = steps[p + 1];
        expect(input(level)).toBe(output(previous));
        expect(after.kind).toBe("R");
        expect(input(after)).toBe(output(level));
        expect(JSON.stringify(reliefCalls.calls[after.i][2])).toBe(weights);
        previous = after;
        lastRelief = after;
        p += 2;
      }
      expect(lastRelief).not.toBeNull();
      expect(key(output(lastRelief!))).toEqual(key(input(lastRelief!)));
      const final = input(lastRelief!);
      finals.push(final);
      expect(
        relief.relievableOvertime(final, reliefCalls.calls[lastRelief!.i][1]),
      ).toEqual([]);
      // After Balanced's own path (2026-12-06): the check of its free weekend
      // exchanges, one more relief call under Balanced's weights on the
      // exchanged schedule, made only when the sweep changed something; since
      // 1.24.0 at most one per round of free exchanges and run breaking. The
      // next path's first relief runs under FAIR weights, so the two cannot
      // be confused.
      let checks = 0;
      while (
        k === 0 &&
        p < steps.length &&
        steps[p].kind === "R" &&
        JSON.stringify(reliefCalls.calls[steps[p].i][2]) === weights
      ) {
        p += 1;
        checks += 1;
      }
      expect(checks).toBeLessThanOrEqual(k === 0 ? rounds : 0);
    }
    expect(p).toBe(steps.length);

    // Every path ends with the closing phase (closingPhase, 1.25.0; the
    // run step alone, breakWeekendRuns, in 1.24.0), which takes the path's
    // final list (levelling's output) and returns it, or a copy with missed
    // preferences, runs of weekends and quick turnarounds repaired. The final lists of paths 1 to 4 go into it
    // directly; Balanced's goes to its first free sweep (a copy, so compared
    // by pairs), then through the rounds.
    const breaks = closingCalls;
    for (const final of finals.slice(1))
      expect(breaks.calls.map((c) => c[0])).toContain(final);
    const firstFree = sweepCalls.find((c) => c[2].equalHoursOnly === true)!;
    expect(key(firstFree[0])).toEqual(
      key(finals[0] as { shiftId: string; staffId: string }[]),
    );
    // What each full run (generateSchedule) returned is its path's final list,
    // through the closing phase (the Balanced run leaves that step to the
    // runner, after its free exchanges, and returns the list itself), and
    // since 1.33.0 through the weekend trade, which takes that phase's result.
    const trades = vi.mocked(closing.tradeWeekends).mock;
    const runs = vi.mocked(scheduler.generateSchedule).mock.results;
    expect(runs).toHaveLength(3);
    for (const run of runs) {
      const t = trades.results.findIndex(
        (r) => r.value === run.value.assignments,
      );
      const returned = t < 0 ? run.value.assignments : trades.calls[t][0];
      const i = breaks.results.findIndex((r) => r.value === returned);
      const final = finals.includes(returned) ? returned : breaks.calls[i]?.[0];
      expect(finals).toContain(final);
    }
  });
});
