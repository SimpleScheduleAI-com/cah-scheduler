/**
 * Schedules made last to first (1.37.3). The outside review of 1.37.0 made five
 * ICU schedules from the last to the first: five times a nurse worked the last
 * weekend of one and the first two of the next (qa-01 and qa-09 Aug 15/22/29,
 * qa-01, qa-02 and qa-09 Nov 7/14/21), and the generator, which saw 7 days past
 * the end, had counted nobody over the limit. Real jobs, scratch database; what
 * is expected is counted from the dated rows by the harness, not by the engine.
 */
import { describe, expect, it, vi } from "vitest";
import { LATER_RUNS_NOT_COUNTED } from "@/lib/scenarios/variants";
import {
  icuChain,
  longRuns,
  MAX_IN_A_ROW,
  type WorkedRow,
} from "./icu-chain-harness";
import { stepMadeWorse, workedRows, type StepCall } from "./per-diem-load";
import { useScratchDatabase } from "./sample-harness";

vi.setConfig({ testTimeout: 600_000 });
useScratchDatabase();

// Each build ends with two weekend trades; the second is judged with the whole
// records, also in a build made without them. Noted here, nothing is changed.
const trades = vi.hoisted(() => ({
  seen: [] as { own: number; judged: number }[],
}));
vi.mock("@/lib/engine/scheduler/weekend-share-step", async (original) => {
  const real =
    await original<
      typeof import("@/lib/engine/scheduler/weekend-share-step")
    >();
  const nurses = (c: { laterWeekends?: { worked: { size: number } } }) =>
    c.laterWeekends?.worked.size ?? 0;
  const finishWithBothTrades: typeof real.finishWithBothTrades = (
    closed,
    own,
    measured,
    ...rest
  ) => {
    trades.seen.push({ own: nurses(own), judged: nurses(measured) });
    return real.finishWithBothTrades(closed, own, measured, ...rest);
  };
  return { ...real, finishWithBothTrades };
});

// The step after the pick that gives shifts past contract to per-diem nurses
// (1.41.0) can be left out, to see what the generator's builds do by themselves;
// what it got and gave back is noted.
const perDiemStep = vi.hoisted(() => ({ on: true, calls: [] as unknown[] }));
vi.mock("@/lib/engine/scheduler/past-contract", async (original) => {
  const real =
    await original<typeof import("@/lib/engine/scheduler/past-contract")>();
  const settlePastContract: typeof real.settlePastContract = (
    rows,
    context,
  ) => {
    const result = perDiemStep.on
      ? real.settlePastContract(rows, context)
      : { assignments: rows, moves: [] };
    perDiemStep.calls.push({ rows, context, result });
    return result;
  };
  return { ...real, settlePastContract };
});

const BACKWARDS = [4, 3, 2, 1, 0];
const sortedIds = (ids: Iterable<string>) => [...new Set(ids)].sort();

describe("five schedules made from the last to the first", () => {
  it("nobody works three weekends in a row across a join, every place filled", async () => {
    perDiemStep.on = false;
    try {
      const w = await icuChain();
      for (const i of BACKWARDS) await w.generate(i);
      expect(w.rows()).toHaveLength(910);
      expect(
        w.periods.flatMap((p) => longRuns(w.rows(), w.regular, p.id)),
      ).toEqual([]);
    } finally {
      perDiemStep.on = true;
    }
  });

  // The third schedule is made beside others than in the test above. The build
  // picked for it held qa-06's run before the step, and every other build holds
  // a run too, mostly qa-07's: so do 5 of 48 such chains when a few weekday
  // shifts are exchanged instead (docs/KNOWN-TRAPS.md).
  it("with shifts past contract given to per-diem nurses: one run, which the build picked had before the step; every other build of that schedule has a run too, for one nurse or another (1.41.0)", async () => {
    const w = await icuChain();
    for (const i of BACKWARDS) await w.generate(i);
    expect(w.rows()).toHaveLength(910);
    type Runs = { figures: { weekendRuns: { over: string[] } } };
    type Entry = {
      storedCandidate: string;
      candidates: Record<string, Runs>;
      asShown: Runs | null;
      perDiemMoves: unknown[];
    };
    const over = (c: Runs) => c.figures.weekendRuns.over;
    const withRun: number[] = [];
    w.periods.forEach(({ id }, i) => {
      const entry = w.db
        .select()
        .from(w.schema.exceptionLog)
        .all()
        .filter((r) => r.entityId === id)
        .map((r) => r.newState as unknown as Entry)
        .find((n) => n?.perDiemMoves)!;
      expect(entry.perDiemMoves.length, `period ${i}`).toBeGreaterThan(0);
      expect(over(entry.asShown!), `period ${i}`).toEqual(
        over(entry.candidates[entry.storedCandidate]),
      );
      if (over(entry.asShown!).length === 0) return;
      withRun.push(i);
      for (const [source, c] of Object.entries(entry.candidates))
        expect(over(c).length, source).toBeGreaterThan(0);
    });
    expect(withRun).toEqual([2]);
    expect(
      w.periods.flatMap((p) => longRuns(w.rows(), w.regular, p.id))[0],
    ).toEqual({
      staffId: "qa-06",
      run: ["2026-11-07", "2026-11-14", "2026-11-21"],
    });
  });

  // What this guards on this chain: the giving nurse's weeks. Before 1.41.1 the
  // step took weeks below contract here. The weekend half of `stepMadeWorse` is
  // asked too, but does not bite: it passes with the step's weekend check switched
  // off, and the step cannot lengthen a regular nurse's run, since it only takes
  // shifts from regular nurses. The weekend check is guarded in
  // per-diem-before-past-contract.test.ts (14 tests fail without it) and
  // scheduler/past-contract.test.ts.
  it.each([8720, 8730, 8740, 8750, 8760, 8770])(
    "the step for shifts past contract takes no week of the giving nurse below contract (seed %i); its weekend check is guarded in per-diem-before-past-contract",
    async (seed) => {
      const w = await icuChain(seed);
      let moves = 0;
      const worse: string[] = [];
      for (const i of BACKWARDS) {
        perDiemStep.calls = [];
        await w.generate(i);
        const [call] = perDiemStep.calls as StepCall[];
        moves += call.result.moves.length;
        for (const line of stepMadeWorse(call, await workedRows()))
          worse.push(`period ${i}, ${line}`);
      }
      expect(worse).toEqual([]);
      expect(moves).toBeGreaterThan(0);
    },
  );

  it("the generator counts every run of the dated rows, whatever the rows", async () => {
    const w = await icuChain();
    for (const i of BACKWARDS) await w.generate(i);
    const { buildSchedulerContext } = await import("@/lib/engine/scheduler");
    const { weekendRunObjective } =
      await import("@/lib/engine/scheduler/weekend-runs");
    const { decidingFigureOptions } =
      await import("@/lib/engine/scheduler/weekends-worked");
    const { runsByStaff } =
      await import("@/lib/engine/scheduler/weekend-run-facts");
    const { runsIntoNextOf } = await import("@/lib/scenarios/runs-into-next");
    const people = [...w.regular].sort();
    let intoNext = 0;
    for (const { id, end } of w.periods) {
      const context = buildSchedulerContext(id);
      const lineOf = runsIntoNextOf(id, context);
      const others = w.rows().filter((r) => r.scheduleId !== id);
      const own = w.rows().filter((r) => r.scheduleId === id);
      // The schedule as stored, then with the nurses changed round, so that
      // runs of every kind come up.
      for (let shift = 0; shift < people.length; shift++) {
        const rows: WorkedRow[] = own.map((r) => {
          const at = people.indexOf(r.staffId);
          return at < 0
            ? r
            : { ...r, staffId: people[(at + shift) % people.length] };
        });
        const runs = longRuns([...rows, ...others], w.regular, id);
        const over = runs.map((r) => r.run.length - MAX_IN_A_ROW);
        const drafts = rows as unknown as Parameters<
          typeof weekendRunObjective
        >[0];
        expect(weekendRunObjective(drafts, context)).toEqual({
          longestOver: Math.max(0, ...over),
          staffOver: sortedIds(runs.map((r) => r.staffId)).length,
          totalOver: over.reduce((a, b) => a + b, 0),
        });
        // The line on the page names those that go on into the next schedules;
        // the generator counted each of them.
        const across = sortedIds(
          runs.filter((r) => r.run.some((s) => s > end)).map((r) => r.staffId),
        );
        intoNext += across.length;
        expect(lineOf(rows)?.nurses ?? []).toEqual(
          across.map((n) => `Synthetic ${n}`),
        );
        const byGenerator = runsByStaff(
          rows,
          decidingFigureOptions(context).outside,
          (n) => w.regular.has(n),
          MAX_IN_A_ROW,
        );
        for (const n of across)
          expect(byGenerator.get(n)!.longestOver).toBeGreaterThan(0);
      }
    }
    expect(intoNext).toBeGreaterThan(20);
  });

  it("the count it stored with each choice is the count of the dated rows", async () => {
    const w = await icuChain();
    const { exceptionLog } = w.schema;
    for (const i of BACKWARDS) {
      await w.generate(i);
      const { id } = w.periods[i];
      type Entry = {
        storedCandidate: string;
        candidates?: Record<
          string,
          { figures: { weekendRuns: { over: string[] } } }
        >;
      };
      const entry = w.db
        .select()
        .from(exceptionLog)
        .all()
        .filter(
          (r) => r.entityId === id && r.action === "schedule_auto_generated",
        )
        .map((r) => r.newState as unknown as Entry)
        .find((n) => n.candidates)!;
      const { over } =
        entry.candidates![entry.storedCandidate].figures.weekendRuns;
      expect([i, sortedIds(over)]).toEqual([
        i,
        sortedIds(longRuns(w.rows(), w.regular, id).map((r) => r.staffId)),
      ]);
    }
  });

  it("the builds without the later weekends are made to compare with, and judged with them", async () => {
    const w = await icuChain();
    const { exceptionLog } = w.schema;
    const buildsOf = (i: number) =>
      w.db
        .select()
        .from(exceptionLog)
        .all()
        .filter((r) => r.entityId === w.periods[i].id)
        .flatMap((r) =>
          Object.keys(
            (r.newState as { candidates?: object } | null)?.candidates ?? {},
          ),
        );
    // Nothing after the last period: five builds, as ever.
    trades.seen = [];
    await w.generate(4);
    const last = buildsOf(4);
    expect(last.filter((n) => n.includes("not counted"))).toEqual([]);
    expect(new Set(trades.seen.map((t) => t.judged))).toEqual(new Set([0]));
    // The one before it has nothing earlier and one schedule later.
    trades.seen = [];
    await w.generate(3);
    // Each says that it was the later runs it left out.
    const without = buildsOf(3).filter((n) => n.includes("not counted"));
    expect(without.length).toBeGreaterThan(0);
    expect(without.filter((n) => !n.endsWith(LATER_RUNS_NOT_COUNTED))).toEqual(
      [],
    );
    expect(trades.seen.some((t) => t.own === 0)).toBe(true);
    expect(trades.seen.some((t) => t.own > 0)).toBe(true);
    expect(trades.seen.every((t) => t.judged > 0)).toBe(true);
  });
});
