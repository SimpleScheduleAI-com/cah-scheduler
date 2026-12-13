/**
 * The closing phase (closingPhase, 1.25.0; the run step alone,
 * breakWeekendRuns, in 1.24.0) on a whole roster: the default sample
 * workbook, Med-Surg, seed 1, the harness's six weeks, through the real import
 * route and generation job, three times: with the phase switched off (every
 * call returns its input), with the run goal alone (what 1.24.0 did), and with
 * all three goals.
 *
 * With the phase, the written draft has fewer missed preferences and fewer
 * quick night-to-day turnarounds, and nothing a nurse feels gets worse: no
 * hard violation, no more staff overtime, the same hours for every nurse, the
 * same dollars on the Fairness pick, runs of weekends no worse than the run
 * goal alone leaves them.
 */
import { describe, it, expect, vi } from "vitest";
import { TODAY, importAndGenerate, useScratchDatabase } from "./sample-harness";
import { buildSampleWorkbook } from "@/lib/demo/sample-hospital";
import type {
  ClosingGoal,
  ClosingObjectives,
} from "@/lib/engine/scheduler/closing-phase";
import type { AssignmentDraft } from "@/lib/engine/scheduler/types";

vi.setConfig({ testTimeout: 180_000 });

const phase = vi.hoisted(() => ({
  goals: null as readonly ClosingGoal[] | null,
}));
vi.mock("@/lib/engine/scheduler/closing-phase", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@/lib/engine/scheduler/closing-phase")
    >();
  return {
    ...actual,
    closingPhase: (
      ...args: Parameters<typeof actual.closingPhase>
    ): ReturnType<typeof actual.closingPhase> =>
      phase.goals
        ? actual.closingPhase(args[0], args[1], args[2], {
            ...args[3],
            goals: phase.goals,
          })
        : [...args[0]],
  };
});

useScratchDatabase();

interface Measured {
  objectives: ClosingObjectives;
  longest: number;
  staffOvertime: number;
  hardViolations: number;
  hoursByNurse: Map<string, number>;
  /** Per nurse, by name: unmet preferences, quick turnarounds, weekends over the maximum. */
  unmetByNurse: Map<string, number>;
  quickByNurse: Map<string, number>;
  weekendsOverByNurse: Map<string, number>;
  dollars: number | null;
  picked: string;
}

async function measure(goals: readonly ClosingGoal[] | null) {
  phase.goals = goals;
  const g = await importAndGenerate(buildSampleWorkbook(TODAY), "Med-Surg", 1);
  // Staff ids are made at import; nurses are compared by name.
  const name = (id: string) => {
    const s = g.staffById.get(id);
    return s ? `${s.firstName} ${s.lastName}` : id;
  };
  const { buildSchedulerContext } = await import("@/lib/engine/scheduler");
  const { closingObjectives } =
    await import("@/lib/engine/scheduler/closing-phase");
  const { nurseRuns } =
    await import("@/lib/engine/scheduler/weekend-run-facts");
  void nurseRuns;
  const sc = buildSchedulerContext(g.scheduleId);
  const drafts = g.working.map((a) => {
    const shift = sc.shiftMap.get(a.shiftId)!;
    return {
      shiftId: a.shiftId,
      staffId: a.staffId,
      date: shift.date,
      shiftType: shift.shiftType,
      startTime: shift.startTime,
      endTime: shift.endTime,
      durationHours: shift.durationHours,
      unit: shift.unit,
      isChargeNurse: a.isChargeNurse,
      isOvertime: a.isOvertime,
      isFloat: a.isFloat,
      floatFromUnit: a.floatFromUnit,
    } satisfies AssignmentDraft;
  });
  const { runsByStaff } =
    await import("@/lib/engine/scheduler/weekend-run-facts");
  const { isRegularStaff } = await import("@/lib/engine/scheduler/contract");
  const runs = runsByStaff(
    drafts,
    sc.priorAssignments ?? [],
    (id) => {
      const s = sc.staffMap.get(id);
      return !!s && isRegularStaff(s);
    },
    Math.max(1, sc.unitConfig?.maxConsecutiveWeekends ?? 2),
  );
  const { preferenceChecks } =
    await import("@/lib/scenarios/preference-misses");
  const { quickTurnaroundCount, countsForTurnarounds } =
    await import("@/lib/engine/scheduler/quick-turnarounds");
  const unmetByNurse = new Map<string, number>();
  for (const d of drafts) {
    const n = preferenceChecks(
      sc.staffMap.get(d.staffId)?.preferences,
      d.date,
      d.shiftType,
    ).misses;
    unmetByNurse.set(
      name(d.staffId),
      (unmetByNurse.get(name(d.staffId)) ?? 0) + n,
    );
  }
  const quickByNurse = new Map<string, number>();
  for (const s of sc.staffList) {
    if (!countsForTurnarounds(s)) continue;
    const rows = [
      ...drafts.filter((d) => d.staffId === s.id),
      ...(sc.priorAssignments ?? []).filter((d) => d.staffId === s.id),
    ];
    quickByNurse.set(name(s.id), quickTurnaroundCount(rows));
  }
  const weekendsOverByNurse = new Map<string, number>();
  for (const [id, r] of runs) weekendsOverByNurse.set(name(id), r.totalOver);
  const hoursByNurse = new Map<string, number>();
  for (const d of drafts)
    hoursByNurse.set(
      name(d.staffId),
      (hoursByNurse.get(name(d.staffId)) ?? 0) + d.durationHours,
    );
  const { db } = await import("@/db");
  const { exceptionLog } = await import("@/db/schema");
  const entry = db
    .select()
    .from(exceptionLog)
    .all()
    .find(
      (e) =>
        e.entityId === g.scheduleId &&
        (e.description ?? "").startsWith(
          "Fairness Optimized schedule auto-generated",
        ),
    );
  const state = entry!.newState as {
    storedCandidate: string;
    candidates: Record<string, { dollars: number | null }>;
  };
  return {
    objectives: closingObjectives(drafts, sc),
    longest: Math.max(0, ...[...runs.values()].map((r) => r.longest)),
    staffOvertime: drafts.filter(
      (r) =>
        r.isOvertime && sc.staffMap.get(r.staffId)?.employmentType !== "agency",
    ).length,
    hardViolations: g.result.hardViolations.length,
    hoursByNurse,
    unmetByNurse,
    quickByNurse,
    weekendsOverByNurse,
    dollars: state.candidates[state.storedCandidate].dollars,
    picked: state.storedCandidate,
  } satisfies Measured;
}

describe("the closing phase on the default sample (Med-Surg, seed 1)", () => {
  let off: Measured;
  let runsOnly: Measured;

  it("without the phase (the reference)", async () => {
    off = await measure(null);
    expect(off.objectives).toEqual(PINNED.off);
  });

  it("with the run goal alone (the step of 1.24.0, under every guard of 1.25.0)", async () => {
    runsOnly = await measure(["weekendRuns"]);
    expect(runsOnly.objectives).toEqual(PINNED.runsOnly);
  });

  it("with all three goals: fewer misses and quick turnarounds, runs no worse, nobody's hours or dollars changed", async () => {
    const on = await measure([
      "preferences",
      "weekendRuns",
      "quickTurnarounds",
    ]);
    expect(on.objectives).toEqual(PINNED.on);
    expect(on.objectives.preferences.total).toBeLessThan(
      off.objectives.preferences.total,
    );
    expect(on.objectives.quickTurnarounds.total).toBeLessThan(
      off.objectives.quickTurnarounds.total,
    );
    expect(on.objectives.weekendRuns.staffOver).toBeLessThanOrEqual(
      runsOnly.objectives.weekendRuns.staffOver,
    );
    expect(on.longest).toBeLessThanOrEqual(runsOnly.longest);
    expect(on.hardViolations).toBe(0);
    expect(on.staffOvertime).toBeLessThanOrEqual(off.staffOvertime);
    expect(on.hoursByNurse).toEqual(off.hoursByNurse);
    // Nobody is worse off with the phase than without it, nurse by nurse.
    const worse = (a: Map<string, number>, b: Map<string, number>) =>
      [...a].filter(([who, n]) => n > (b.get(who) ?? 0)).map(([who]) => who);
    expect(
      worse(on.unmetByNurse, off.unmetByNurse),
      "unmet preferences",
    ).toEqual([]);
    expect(
      worse(on.quickByNurse, off.quickByNurse),
      "quick turnarounds",
    ).toEqual([]);
    expect(
      worse(on.weekendsOverByNurse, off.weekendsOverByNurse),
      "weekends over the maximum",
    ).toEqual([]);
    expect(on.picked).toBe(off.picked);
    expect(on.dollars).toBe(off.dollars);
  });
});

// The written draft's objectives, pinned on 2026-12-13 (1.25.0): unmet
// preferences (most on one nurse, total), runs of weekends over the unit's
// maximum of 2, quick night-to-day turnarounds (most on one nurse, total).
// Off: 20 unmet (3 on one nurse), 6 nurses over (longest run 4), 12 quick
// turnarounds. The run goal alone breaks every run (as in 1.24.0) and, under
// the 1.25.0 guard, adds no turnaround. All three goals: 2 unmet, 1 quick
// turnaround, no run over.
const PINNED: Record<"off" | "runsOnly" | "on", ClosingObjectives> = {
  off: {
    preferences: { most: 3, total: 20 },
    weekendRuns: { longestOver: 2, staffOver: 6, totalOver: 7 },
    quickTurnarounds: { most: 3, total: 12 },
  },
  runsOnly: {
    preferences: { most: 3, total: 20 },
    weekendRuns: { longestOver: 0, staffOver: 0, totalOver: 0 },
    quickTurnarounds: { most: 2, total: 9 },
  },
  on: {
    preferences: { most: 1, total: 2 },
    weekendRuns: { longestOver: 0, staffOver: 0, totalOver: 0 },
    quickTurnarounds: { most: 1, total: 1 },
  },
};
