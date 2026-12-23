/**
 * Bound (1.27.1): the final fill (fillOpenGaps, repair.ts) takes a nurse off
 * a shift only when she may give up the place. Its last resort brings a
 * charge nurse or supervisor onto a shift that already had everyone it needs
 * and takes one nurse off; nothing runs afterwards to check her hours again
 * (an outside reviewer reproduced a regular nurse losing a 12-hour shift on a
 * 14-day ICU roster on 1.27.0).
 *
 * The oracle here is NOT the fill and does not call pickLeaver or
 * mayGiveUpPlace: every call of fillOpenGaps in every build (the three own
 * runs inside generateSchedule, and the baseline, the Fairness derived build
 * and the Cost derived build in the runner) is recorded, and every
 * assignment in its input that is not in its result must belong to a nurse
 * who is agency or per-diem, for whom that shift is overtime in its week
 * (her Monday-to-Sunday hours in the result plus that shift, every row of
 * the state counted, over 40), or who is regular home staff of the unit
 * (`isHomeStaff`) and still at or above her period target (`buildTargets`)
 * with her own period hours in the result.
 *
 * Rosters: those of the fillable-gap bound (fillable-gaps-bound.test.ts):
 * stress roster K seed 2 over both units and two six-week periods, the short
 * ICU and the short Med-Surg roster over four weeks, seeds 1 to 3. On none of
 * them does the leaver path fire, so the ICU whose charge nurses keep to
 * three days in a row (generateOwnLimitIcu, fillable-rosters.ts) is run too:
 * with 8 RNs a nurse on overtime gives up her place; with 12 nobody may, a
 * night keeps one extra nurse (1.27.0 took the shift from a nurse below her
 * target), and the stored options carry the count of the build they hold.
 */
import { describe, it, expect, vi } from "vitest";
import type { AssignmentDraft } from "@/lib/engine/scheduler/types";
import type { SchedulerContext } from "@/lib/engine/scheduler/types";
import {
  generateForUnit,
  importWorkbook,
  useScratchDatabase,
} from "./sample-harness";
import { runShortRoster } from "./short-roster-harness";
import {
  D,
  generateIcu,
  generateOwnLimitIcu,
  rosterK,
} from "./fillable-rosters";

vi.setConfig({ testTimeout: 240_000 });

interface FillCall {
  start: AssignmentDraft[];
  result: AssignmentDraft[];
  context: SchedulerContext;
  /** The caller's report after the call (every build passes a new one). */
  report: { gaveUpPlace: number; keptExtra: number } | null;
}

const recorded = vi.hoisted(() => ({
  calls: [] as FillCall[],
  /** Per build, in order: the report of the fill whose result it used. */
  builds: [] as FillCall["report"][],
}));

// A build is finished once without weekend trades and once more for each trade
// tried (finishWithBothTrades), each with its own final fill, all checked here;
// the build uses the fill of the result it ends with.
vi.mock("@/lib/engine/scheduler/weekend-share-step", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@/lib/engine/scheduler/weekend-share-step")
    >();
  return {
    ...actual,
    finishWithBothTrades: ((closed, own, measured, weights, finish) => {
      const fillOf = new Map<unknown, FillCall>();
      const ended = actual.finishWithBothTrades(
        closed,
        own,
        measured,
        weights,
        (list) => {
          const first = recorded.calls.length;
          const result = finish(list);
          expect(recorded.calls).toHaveLength(first + 1);
          fillOf.set(result, recorded.calls[first]);
          return result;
        },
      );
      recorded.builds.push(fillOf.get(ended.result)!.report);
      return ended;
    }) as typeof actual.finishWithBothTrades,
  };
});

vi.mock("@/lib/engine/scheduler/repair", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/engine/scheduler/repair")>();
  return {
    ...actual,
    fillOpenGaps: (...args: Parameters<typeof actual.fillOpenGaps>) => {
      const [start, context, , report] = args;
      const result = actual.fillOpenGaps(...args);
      recorded.calls.push({
        start: start.map((a) => ({ ...a })),
        result: result.map((a) => ({ ...a })),
        context,
        report: report ? { ...report } : null,
      });
      return result;
    },
  };
});

useScratchDatabase();

const keyOf = (a: { shiftId: string; staffId: string }) =>
  `${a.shiftId}|${a.staffId}`;

/** Monday of the ISO date's week, as an ISO date. */
function mondayOf(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

function sundayOf(date: string): string {
  const d = new Date(`${mondayOf(date)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 6);
  return d.toISOString().slice(0, 10);
}

/**
 * The nurses each recorded call took off a shift, each with why she was
 * allowed to leave, or the reason she was not. Drains the record.
 */
async function leaversOfRecordedCalls() {
  const { buildTargets, isHomeStaff, periodInfo } =
    await import("@/lib/engine/scheduler/contract");
  const out: {
    allowed: string[];
    refused: string[];
    reports: FillCall["report"][];
  } = {
    allowed: [],
    refused: [],
    reports: [],
  };
  out.reports = recorded.builds.splice(0);
  for (const { start, result, context } of recorded.calls.splice(0)) {
    const after = new Set(result.map(keyOf));
    const removed = start.filter((a) => !after.has(keyOf(a)));
    if (removed.length === 0) continue;
    const targets = buildTargets(context);
    const period = periodInfo(context);
    const prior = context.priorAssignments ?? [];
    for (const r of removed) {
      const staff = context.staffMap.get(r.staffId);
      const where = `${r.date} ${r.shiftType} ${r.unit} ${r.staffId}`;
      const type = staff?.employmentType;
      if (type === "agency" || type === "per_diem") {
        out.allowed.push(`${where}: ${type}`);
        continue;
      }
      const mon = mondayOf(r.date);
      const sun = sundayOf(r.date);
      const weekHours =
        [...result, ...prior]
          .filter(
            (a) => a.staffId === r.staffId && a.date >= mon && a.date <= sun,
          )
          .reduce((sum, a) => sum + a.durationHours, 0) + r.durationHours;
      if (weekHours > 40) {
        out.allowed.push(`${where}: overtime (${weekHours} h that week)`);
        continue;
      }
      // Home staff of this unit only: a nurse of another unit has her
      // contract in her own unit's schedule (1.27.1, after the check).
      const regular =
        (type === "full_time" || type === "part_time" || type === "float") &&
        staff !== undefined &&
        isHomeStaff(staff, context);
      const own = result
        .filter(
          (a) =>
            a.staffId === r.staffId &&
            !a.outside &&
            a.date >= period.start &&
            a.date <= period.end,
        )
        .reduce((sum, a) => sum + a.durationHours, 0);
      const target = targets.get(r.staffId) ?? 0;
      if (regular && own >= target) {
        out.allowed.push(`${where}: ${own} h, target ${target}`);
        continue;
      }
      out.refused.push(
        `${where}: ${type}, ${weekHours} h that week with the shift, ${own} h in the period after it, target ${target}`,
      );
    }
  }
  return out;
}

describe("bound: the final fill takes a place only from agency, per-diem, overtime or a nurse who stays at contract", () => {
  it("stress roster K, both units, two six-week periods, seed 2", async () => {
    const body = await importWorkbook(rosterK());
    recorded.calls.length = recorded.builds.length = 0;
    const refused: string[] = [];
    let builds = 0;
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      for (const [from, to] of [
        [0, 41],
        [42, 83],
      ]) {
        for (const unit of ["Med-Surg", "ICU"]) {
          await generateForUnit(unit, 2, { start: D(from), end: D(to) }, body);
          builds += recorded.builds.length;
          const r = await leaversOfRecordedCalls();
          refused.push(...r.refused.map((f) => `${unit} ${D(from)}: ${f}`));
        }
      }
    } finally {
      log.mockRestore();
    }
    // Five builds per run in the first period, fifteen in the second (nurses
    // arrive with a run of weekends, 1.34.1, and weekends are shared over six
    // months, 1.35.0): the record saw every final fill.
    expect(builds).toBe(40);
    expect(refused).toEqual([]);
  });

  for (const seed of [1, 2, 3]) {
    it(`short ICU, four weeks, seed ${seed}`, async () => {
      recorded.calls.length = recorded.builds.length = 0;
      await generateIcu(seed);
      expect(recorded.builds.length).toBe(5);
      const r = await leaversOfRecordedCalls();
      expect(r.refused).toEqual([]);
    });

    it(`short Med-Surg roster, four weeks, seed ${seed}`, async () => {
      recorded.calls.length = recorded.builds.length = 0;
      await runShortRoster(seed, 4);
      expect(recorded.builds.length).toBe(5);
      const r = await leaversOfRecordedCalls();
      expect(r.refused).toEqual([]);
    });
  }

  // The order of the five builds' final fills in the runner.
  const BUILD_ORDER = [
    "baseline",
    "fairness own run",
    "fairness derived",
    "cost own run",
    "cost derived",
  ];

  /** Each stored option's `figures.finalFill` and the report of the build it holds. */
  async function storedAgainstBuilds(
    scheduleId: string,
    reports: FillCall["report"][],
  ) {
    const { db } = await import("@/db");
    const schema = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    const logs = db
      .select()
      .from(schema.exceptionLog)
      .where(eq(schema.exceptionLog.entityId, scheduleId))
      .all()
      .filter((l) => l.action === "schedule_auto_generated");
    const options = db
      .select()
      .from(schema.scenario)
      .where(eq(schema.scenario.scheduleId, scheduleId))
      .all();
    return (["fair", "cost"] as const).map((variant) => {
      const log = logs.find(
        (l) => (l.newState as { variant?: string } | null)?.variant === variant,
      );
      const source = (log?.newState as { storedCandidate: string })
        .storedCandidate;
      const report = reports[BUILD_ORDER.indexOf(source)];
      const option = options.find((o) =>
        variant === "fair"
          ? o.name.startsWith("Fairness")
          : o.name.startsWith("Cost"),
      );
      const stored =
        (option?.fairnessFigures as { finalFill?: unknown } | null)
          ?.finalFill ?? null;
      const expected =
        report && report.gaveUpPlace + report.keptExtra > 0 ? report : null;
      return { variant, source, stored, expected };
    });
  }

  it("ICU whose charge nurses keep to three days in a row, 8 RNs: the nurse who gives up her place is on overtime that week", async () => {
    recorded.calls.length = recorded.builds.length = 0;
    const id = await generateOwnLimitIcu(8, 1);
    expect(recorded.builds.length).toBe(5);
    const r = await leaversOfRecordedCalls();
    expect(r.refused).toEqual([]);
    expect(r.allowed.length).toBeGreaterThan(0);
    for (const a of r.allowed) expect(a).toMatch(/overtime/);
    expect(r.reports.reduce((n, x) => n + (x?.gaveUpPlace ?? 0), 0)).toBe(
      r.allowed.length,
    );
    for (const o of await storedAgainstBuilds(id, r.reports))
      expect(o.stored, `${o.variant} (${o.source})`).toEqual(o.expected);
  });

  it("ICU whose charge nurses keep to three days in a row, 12 RNs: nobody below her target loses the shift; the night keeps one extra nurse, and the option says so", async () => {
    recorded.calls.length = recorded.builds.length = 0;
    const id = await generateOwnLimitIcu(12, 1);
    expect(recorded.builds.length).toBe(5);
    const r = await leaversOfRecordedCalls();
    expect(r.refused).toEqual([]);
    expect(r.allowed).toEqual([]);
    expect(
      r.reports.reduce((n, x) => n + (x?.keptExtra ?? 0), 0),
    ).toBeGreaterThan(0);
    for (const o of await storedAgainstBuilds(id, r.reports))
      expect(o.stored, `${o.variant} (${o.source})`).toEqual(o.expected);
  });
});
