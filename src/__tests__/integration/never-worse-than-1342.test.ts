/**
 * The option the app makes is never worse than the one 1.34.2 made from the
 * same start, on anything that counts before weekends (1.36.0).
 *
 * The second schedule of two short rosters is generated twice from one
 * database: once the way 1.34.2 did it, once as shipped. "The way 1.34.2 did
 * it" is the builds made without the six-month share, tie-break on, each ended
 * with the trade of its own schedule alone: `finishWithBothTrades` is replaced
 * by its first half, and the fairest is picked by the order without the
 * six-month step. (That those builds are 1.34.2's, one by one, was checked
 * against the old code on 138 schedules; report-stage3.md.)
 */
import { describe, expect, it, vi } from "vitest";
import {
  compareFairness,
  type FairnessFigures,
} from "@/lib/scenarios/fairness-order";
import { RUNS_NOT_COUNTED, SHARE_NOT_COUNTED } from "@/lib/scenarios/variants";
import { rosterD, rosterK } from "./fillable-rosters";
import {
  generateForUnit,
  importWorkbook,
  useScratchDatabase,
} from "./sample-harness";

const mode = vi.hoisted(() => ({ as1342: false }));
vi.mock("@/lib/engine/scheduler/weekend-share-step", async (original) => {
  const real =
    await original<
      typeof import("@/lib/engine/scheduler/weekend-share-step")
    >();
  const finishWithBothTrades: typeof real.finishWithBothTrades = (
    closed,
    own,
    measured,
    weights,
    finish,
  ) =>
    mode.as1342
      ? real.finishWithWeekendTrade(closed, own, weights, finish)
      : real.finishWithBothTrades(closed, own, measured, weights, finish);
  return { ...real, finishWithBothTrades };
});

useScratchDatabase();
vi.setConfig({ testTimeout: 600_000 });

interface Build {
  placesShort: number;
  chargeMissing: number;
  supervisorMissing: number;
  figures: FairnessFigures;
}
interface Entry {
  storedCandidate: string;
  candidates?: Record<string, Build>;
}

/** The Fairness entry of the last run on this schedule. */
async function lastRun(scheduleId: string) {
  const { db } = await import("@/db");
  const { exceptionLog } = await import("@/db/schema");
  const entry = db
    .select()
    .from(exceptionLog)
    .all()
    .filter(
      (r) =>
        r.entityId === scheduleId && r.action === "schedule_auto_generated",
    )
    .map((r) => r.newState as unknown as Entry)
    .filter((x) => x.candidates)
    .at(-1)!;
  return { stored: entry.storedCandidate, builds: entry.candidates! };
}

const gaps = (b: Build) =>
  b.placesShort + b.chargeMissing + b.supervisorMissing;
const withoutSixMonths = (b: Build): FairnessFigures => ({
  ...b.figures,
  weekendShare: undefined,
});
const measures = (b: Build) => ({
  gaps: gaps(b),
  staffOvertime: b.figures.staffOvertime,
  mostOvertime: b.figures.mostOvertime.count,
  mostUnmet: b.figures.mostUnmetPreferences.count,
  unmet: b.figures.unmetPreferences,
});

describe("the second schedule, Med-Surg", () => {
  it.each([
    [
      "K",
      rosterK,
      2,
      { start: "2026-11-23", end: "2027-01-03" },
      { start: "2027-01-04", end: "2027-02-14" },
    ],
    [
      "B in four-week schedules",
      rosterD,
      2,
      { start: "2026-11-23", end: "2026-12-20" },
      { start: "2026-12-21", end: "2027-01-17" },
    ],
  ])("roster %s (case %#)", async (_name, roster, seed, first, second) => {
    const body = await importWorkbook(roster());
    mode.as1342 = false;
    for (const unit of ["Med-Surg", "ICU"])
      await generateForUnit(unit, seed, first, body);

    mode.as1342 = true;
    const { scheduleId } = await generateForUnit(
      "Med-Surg",
      seed,
      second,
      body,
    );
    const old = Object.entries((await lastRun(scheduleId)).builds)
      .filter(
        ([name]) =>
          name.endsWith(RUNS_NOT_COUNTED) || name.endsWith(SHARE_NOT_COUNTED),
      )
      .map(([, b]) => b);
    expect(old).toHaveLength(10);
    const covered = Math.min(...old.map(gaps));
    const was = old
      .filter((b) => gaps(b) === covered)
      .reduce((best, b) =>
        compareFairness(withoutSixMonths(b), withoutSixMonths(best)) < 0
          ? b
          : best,
      );

    mode.as1342 = false;
    await generateForUnit("Med-Surg", seed, second, body, scheduleId);
    const run = await lastRun(scheduleId);
    const now = measures(run.builds[run.stored]);
    const before = measures(was);
    // Each measure here; in general only the first that differs, in the order
    // of the list (K, seed 1: 12 missed on one nurse for 13, 23 in all for 22).
    for (const key of Object.keys(before) as (keyof typeof before)[])
      expect(now[key], key).toBeLessThanOrEqual(before[key]);
  });
});
