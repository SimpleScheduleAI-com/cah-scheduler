/**
 * The step that breaks runs of weekends (breakWeekendRuns, 1.24.0) on a whole
 * roster: the default sample workbook, Med-Surg, seed 1, the harness's six
 * weeks, through the real import route and generation job, once with the step
 * switched off (every call returns its input) and once with it on.
 *
 * With the step, fewer regular staff work more weekends in a row than the unit
 * allows in the written draft, and nothing a nurse feels gets worse: no hard
 * violation, no more staff overtime, no nurse with more unmet preferences, the
 * same dollars on the Fairness pick.
 */
import { describe, it, expect, vi } from "vitest";
import { TODAY, importAndGenerate, useScratchDatabase } from "./sample-harness";
import { buildSampleWorkbook } from "@/lib/demo/sample-hospital";
import {
  runsByStaff,
  runObjective,
} from "@/lib/engine/scheduler/weekend-run-facts";
import { isRegularStaff } from "@/lib/engine/scheduler/contract";
import { preferenceChecks } from "@/lib/scenarios/preference-misses";

vi.setConfig({ testTimeout: 180_000 });

const step = vi.hoisted(() => ({ on: true }));
vi.mock("@/lib/engine/scheduler/weekend-runs", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@/lib/engine/scheduler/weekend-runs")
    >();
  return {
    ...actual,
    breakWeekendRuns: (
      ...args: Parameters<typeof actual.breakWeekendRuns>
    ): ReturnType<typeof actual.breakWeekendRuns> =>
      step.on ? actual.breakWeekendRuns(...args) : [...args[0]],
  };
});

useScratchDatabase();

interface Measured {
  staffOver: number;
  longest: number;
  staffOvertime: number;
  hardViolations: number;
  missesByNurse: Map<string, number>;
  dollars: number | null;
  picked: string;
}

async function measure(on: boolean): Promise<Measured> {
  step.on = on;
  const g = await importAndGenerate(buildSampleWorkbook(TODAY), "Med-Surg", 1);
  // Staff ids are made at import; nurses are compared by name.
  const name = (id: string) => {
    const s = g.staffById.get(id);
    return s ? `${s.firstName} ${s.lastName}` : id;
  };
  const rows = g.working.map((a) => {
    const shift = g.ctx.shiftMap.get(a.shiftId)!;
    return {
      staffId: a.staffId,
      date: shift.date,
      shiftType: shift.shiftType,
      isOvertime: a.isOvertime,
    };
  });
  const max = Math.max(1, g.ctx.unitConfig?.maxConsecutiveWeekends ?? 2);
  const runs = runsByStaff(
    rows,
    g.ctx.priorAssignments ?? [],
    (id) => {
      const s = g.ctx.staffMap.get(id);
      return !!s && isRegularStaff(s);
    },
    max,
  );
  const missesByNurse = new Map<string, number>();
  for (const r of rows) {
    const prefs = g.ctx.staffMap.get(r.staffId)?.preferences;
    const n = preferenceChecks(prefs, r.date, r.shiftType).misses;
    missesByNurse.set(
      name(r.staffId),
      (missesByNurse.get(name(r.staffId)) ?? 0) + n,
    );
  }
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
    staffOver: runObjective(runs.values()).staffOver,
    longest: Math.max(0, ...[...runs.values()].map((r) => r.longest)),
    staffOvertime: rows.filter(
      (r) =>
        r.isOvertime &&
        g.ctx.staffMap.get(r.staffId)?.employmentType !== "agency",
    ).length,
    hardViolations: g.result.hardViolations.length,
    missesByNurse,
    dollars: state.candidates[state.storedCandidate].dollars,
    picked: state.storedCandidate,
  };
}

describe("breaking runs of weekends on the default sample (Med-Surg, seed 1)", () => {
  let off: Measured;

  it("without the step (the reference)", async () => {
    off = await measure(false);
    expect(off.staffOver).toBe(OFF_STAFF_OVER);
  });

  it("with the step: fewer staff over the maximum, and no nurse worse off", async () => {
    const on = await measure(true);
    expect(on.staffOver).toBe(ON_STAFF_OVER);
    expect(on.staffOver).toBeLessThan(off.staffOver);
    expect(on.longest).toBeLessThanOrEqual(off.longest);
    expect(on.hardViolations).toBe(0);
    expect(on.staffOvertime).toBeLessThanOrEqual(off.staffOvertime);
    for (const [nurse, n] of on.missesByNurse)
      expect(n, nurse).toBeLessThanOrEqual(off.missesByNurse.get(nurse) ?? 0);
    expect(on.picked).toBe(off.picked);
    expect(on.dollars).toBe(off.dollars);
  });
});

// Regular staff over the unit's maximum (2) in the written draft, pinned on
// 2026-12-13: 6 without the step (the longest run 4), none with it.
const OFF_STAFF_OVER = 6;
const ON_STAFF_OVER = 0;
