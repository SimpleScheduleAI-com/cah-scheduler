/**
 * The closing phase (closingPhase, 1.25.0; the run step alone,
 * breakWeekendRuns, in 1.24.0) on a whole roster: the default sample
 * workbook, Med-Surg, seed 1, the harness's six weeks, through the real import
 * route and generation job, three times on one import (the same schedule
 * generated again, so a nurse is the same staff id in all three): with the
 * phase switched off (every call returns its input), with the run goal alone
 * (what 1.24.0 did), and with all three goals.
 *
 * With the phase, the written draft has fewer missed preferences and fewer
 * quick night-to-day turnarounds, and nothing a nurse feels gets worse: no
 * hard violation, no more staff overtime, every build the same dollars,
 * assignments, staff overtime and agency shifts with and without it, runs of
 * weekends no worse than the run goal alone leaves them.
 */
import { describe, it, expect, vi } from "vitest";
import {
  SCHEDULE_END,
  SCHEDULE_START,
  TODAY,
  generateForUnit,
  importAndGenerate,
  useScratchDatabase,
  type Generated,
} from "./sample-harness";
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
    // The five goals are measured alone: the weekend trade that follows them
    // (1.33.0) has its own tests (weekend-floor.test.ts and
    // scheduler/weekend-share.trade.test.ts).
    tradeWeekends: (
      ...args: Parameters<typeof actual.tradeWeekends>
    ): ReturnType<typeof actual.tradeWeekends> => args[0],
  };
});

useScratchDatabase();

interface Measured {
  objectives: ClosingObjectives;
  longest: number;
  staffOvertime: number;
  hardViolations: number;
  /** Per nurse, by staff id: unmet preferences, quick turnarounds, weekends over the maximum. */
  unmetByNurse: Map<string, number>;
  quickByNurse: Map<string, number>;
  weekendsOverByNurse: Map<string, number>;
  picked: string;
  /** Per build: its dollars, assignments, staff overtime and agency shifts. */
  builds: Record<
    string,
    {
      dollars: number | null;
      assignmentCount: number;
      staffOvertime: number;
      agency: number;
    }
  >;
}

/** What the bounds read of the schedule just generated (`g`). */
async function read(g: Generated) {
  // Per-nurse figures are keyed by staff id: all three runs share one import.
  const { buildSchedulerContext } = await import("@/lib/engine/scheduler");
  const { closingObjectives } =
    await import("@/lib/engine/scheduler/closing-phase");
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
  const { splitMisses } = await import("@/lib/scenarios/preference-misses");
  const { quickTurnaroundCount, countsForTurnarounds } =
    await import("@/lib/engine/scheduler/quick-turnarounds");
  const unmetByNurse = new Map<string, number>();
  // Ordinary misses: a regular nurse's Saturday/Sunday day off gives way to
  // the weekend measures (1.26.0) and is not counted here.
  for (const d of drafts) {
    const s = sc.staffMap.get(d.staffId);
    const n = splitMisses(
      s?.preferences,
      d.date,
      d.shiftType,
      !!s && isRegularStaff(s) && !s.weekendExempt,
    ).ordinary;
    unmetByNurse.set(d.staffId, (unmetByNurse.get(d.staffId) ?? 0) + n);
  }
  const quickByNurse = new Map<string, number>();
  for (const s of sc.staffList) {
    if (!countsForTurnarounds(s)) continue;
    const rows = [
      ...drafts.filter((d) => d.staffId === s.id),
      ...(sc.priorAssignments ?? []).filter((d) => d.staffId === s.id),
    ];
    quickByNurse.set(s.id, quickTurnaroundCount(rows));
  }
  const weekendsOverByNurse = new Map<string, number>();
  for (const [id, r] of runs) weekendsOverByNurse.set(id, r.totalOver);
  const { db } = await import("@/db");
  const { exceptionLog } = await import("@/db/schema");
  // The latest run's entry (the schedule is generated three times).
  const entry = db
    .select()
    .from(exceptionLog)
    .all()
    .filter(
      (e) =>
        e.entityId === g.scheduleId &&
        (e.description ?? "").startsWith(
          "Fairness Optimized schedule auto-generated",
        ),
    )
    .at(-1);
  const state = entry!.newState as {
    storedCandidate: string;
    candidates: Record<
      string,
      {
        dollars: number | null;
        assignmentCount: number;
        staffOvertime: number;
        agency: number;
      }
    >;
  };
  return {
    objectives: closingObjectives(drafts, sc),
    longest: Math.max(0, ...[...runs.values()].map((r) => r.longest)),
    staffOvertime: drafts.filter(
      (r) =>
        r.isOvertime && sc.staffMap.get(r.staffId)?.employmentType !== "agency",
    ).length,
    hardViolations: g.result.hardViolations.length,
    unmetByNurse,
    quickByNurse,
    weekendsOverByNurse,
    picked: state.storedCandidate,
    builds: Object.fromEntries(
      Object.entries(state.candidates).map(([k, c]) => [
        k,
        {
          dollars: c.dollars,
          assignmentCount: c.assignmentCount,
          staffOvertime: c.staffOvertime,
          agency: c.agency,
        },
      ]),
    ),
  } satisfies Measured;
}

let measured: Promise<Record<"off" | "runsOnly" | "on", Measured>> | null =
  null;

/**
 * Imports the sample once and generates its Med-Surg schedule three times
 * (off, the run goal alone, all three goals), by the first test that asks:
 * the scratch database does not outlive a test.
 */
function measureAll() {
  measured ??= (async () => {
    phase.goals = null;
    const first = await importAndGenerate(
      buildSampleWorkbook(TODAY),
      "Med-Surg",
      1,
    );
    const off = await read(first);
    const again = async (goals: readonly ClosingGoal[]) => {
      phase.goals = goals;
      return read(
        await generateForUnit(
          "Med-Surg",
          1,
          { start: SCHEDULE_START, end: SCHEDULE_END },
          first.importBody,
          first.scheduleId,
        ),
      );
    };
    const runsOnly = await again(["weekendRuns"]);
    const on = await again([
      "preferences",
      "weekendRuns",
      "quickTurnarounds",
      "weekendDaysOff",
    ]);
    return { off, runsOnly, on };
  })();
  return measured;
}

describe("the closing phase on the default sample (Med-Surg, seed 1)", () => {
  it("without the phase (the reference)", async () => {
    const { off } = await measureAll();
    expect(off.objectives).toEqual(PINNED.off);
  });

  it("with the weekend goal alone (runs as in 1.24.0, then the weekend limit and single days of 1.26.0)", async () => {
    const { runsOnly } = await measureAll();
    expect(runsOnly.objectives).toEqual(PINNED.runsOnly);
  });

  it("with all four goals: fewer misses and quick turnarounds, runs no worse, nobody worse off", async () => {
    const { off, runsOnly, on } = await measureAll();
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
    // Since 1.26.0 the phase changes which build is written here: without
    // it the Fairness build derived from the baseline (the baseline before
    // 1.27.0), with it the Fairness build's own run (the phase runs on every
    // build and leaves the own run fairer). Two nurses' hours differ between
    // those builds (192 and 204), so the written drafts' hours cannot be
    // compared. Instead every one of the five builds is compared with itself,
    // phase on and off (the audit entry's figures per build): the same
    // dollars, assignments, staff overtime and agency shifts. Hours nurse by
    // nurse of one build are not in the audit entry; that the phase never
    // changes anyone's hours is proved move by move in
    // scheduler/closing-phase.test.ts.
    expect(off.picked).toBe("fairness derived");
    expect(on.picked).toBe("fairness own run");
    expect(Object.keys(on.builds).sort()).toEqual(
      Object.keys(off.builds).sort(),
    );
    expect(Object.keys(on.builds)).toHaveLength(5);
    expect(on.builds).toEqual(off.builds);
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
  });
});

// The written draft's objectives, pinned on 2026-12-13 (1.25.0) and again
// on 2026-12-19 (1.26.0, paired weekends and the weekend limit): unmet
// ordinary preferences (most on one nurse, total), runs of weekends over the
// unit's maximum of 2, weekends over the limit of 3 (most, total),
// single-day weekends, quick night-to-day turnarounds (most, total), and
// regular nurses' Saturday/Sunday days off not met (most, total).
// 1.25.0, for the record: off 20 unmet (3 on one nurse), 6 nurses over
// (longest run 4), 12 quick turnarounds; the run goal alone broke every run;
// all three goals 2 unmet, 1 quick turnaround, no run over.
// 1.26.0: off 9 ordinary unmet (pairing in the builder; the 9 Saturday/Sunday
// days off are counted apart), 4 nurses over the run maximum (longest 5), 11
// weekends over the limit, 26 single-day weekends, 5 quick turnarounds. The
// weekend goal alone ("weekendRuns": runs, then the limit, then single days)
// leaves one nurse one weekend over the run maximum, 3 weekends over the
// limit and 5 single days (the preferences goal, not run here, frees the
// moves that clear them). All four goals: no ordinary unmet preference, no
// run over, one nurse one weekend over the limit, 3 single-day weekends, no
// quick turnaround; 11 Saturday/Sunday days off gave way (9 before the
// phase).
// 1.27.0 (Fairness hands off extra weekends after the closing phase, so it
// runs with the phase off too): off, the Fairness build derived from the
// baseline is now written (it was the baseline); weekends over the limit 11
// → 5, single-day weekends 26 → 18, quick turnarounds 5 → 4 (3 → 2 on one
// nurse), weekend days off 9 → 8; the other goals' figures are unchanged.
// All four goals: unchanged (the one nurse over is below her contract, so
// her weekend is not handed off).
const PINNED: Record<"off" | "runsOnly" | "on", ClosingObjectives> = {
  off: {
    preferences: { most: 2, total: 9 },
    weekendRuns: { longestOver: 3, staffOver: 4, totalOver: 6 },
    weekendLimit: { most: 2, total: 5 },
    singleDays: 18,
    quickTurnarounds: { most: 2, total: 4 },
    weekendDaysOff: { most: 3, total: 8 },
    nightsBeforeLeave: { most: 0, total: 0 },
  },
  runsOnly: {
    preferences: { most: 2, total: 9 },
    weekendRuns: { longestOver: 1, staffOver: 1, totalOver: 1 },
    weekendLimit: { most: 2, total: 3 },
    singleDays: 5,
    quickTurnarounds: { most: 2, total: 3 },
    weekendDaysOff: { most: 3, total: 13 },
    nightsBeforeLeave: { most: 0, total: 0 },
  },
  on: {
    preferences: { most: 0, total: 0 },
    weekendRuns: { longestOver: 0, staffOver: 0, totalOver: 0 },
    weekendLimit: { most: 1, total: 1 },
    singleDays: 3,
    quickTurnarounds: { most: 0, total: 0 },
    weekendDaysOff: { most: 2, total: 11 },
    nightsBeforeLeave: { most: 0, total: 0 },
  },
};
