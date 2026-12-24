/**
 * A shorter run of weekends is never bought with cover, overtime or missed
 * preferences (1.34.1). Stress roster K, two periods of six weeks after each
 * other, as traced on 1.34.0:
 *  - seed 1, ICU, second period: counting the runs nurses arrive with, all
 *    five builds ended with a night without a charge nurse (one nurse of two
 *    equals was passed over for Jan 9, and the rest of the build went another
 *    way). Not counting them, three builds covered everything.
 *  - seed 2, the other way round: only a build that counts them covers
 *    everything, with one more overtime shift than the builds that leave a
 *    night without a charge nurse.
 * Roster D, seed 1: a staff nurse kept a charge night as overtime while an
 * agency charge nurse was free (the last hand-over step, agency.ts).
 */
import { describe, expect, it, vi } from "vitest";
import {
  compareFairness,
  type FairnessFigures,
} from "@/lib/scenarios/fairness-order";
import { RUNS_NOT_COUNTED, SHARE_NOT_COUNTED } from "@/lib/scenarios/variants";
import { D, rosterD, rosterK } from "./fillable-rosters";
import {
  generateForUnit,
  importWorkbook,
  useScratchDatabase,
} from "./sample-harness";

useScratchDatabase();
vi.setConfig({ testTimeout: 600_000 });

const FIRST = { start: D(0), end: D(41) };
const SECOND = { start: D(42), end: D(83) };

interface Build {
  placesShort: number;
  chargeMissing: number;
  supervisorMissing: number;
  staffOvertime: number;
  figures: FairnessFigures;
}
const gaps = (b: Build) =>
  b.placesShort + b.chargeMissing + b.supervisorMissing;

async function buildsOf(scheduleId: string) {
  const { db } = await import("@/db");
  const { exceptionLog } = await import("@/db/schema");
  const { and, eq } = await import("drizzle-orm");
  const state = db
    .select()
    .from(exceptionLog)
    .where(
      and(
        eq(exceptionLog.entityId, scheduleId),
        eq(exceptionLog.action, "schedule_auto_generated"),
      ),
    )
    .all()
    .map(
      (r) =>
        r.newState as {
          storedCandidate: string;
          candidates?: Record<string, Build>;
        },
    )
    .find((s) => s.candidates)!;
  const all = Object.entries(state.candidates!);
  const cost = db
    .select()
    .from(exceptionLog)
    .where(
      and(
        eq(exceptionLog.entityId, scheduleId),
        eq(exceptionLog.action, "schedule_auto_generated"),
      ),
    )
    .all()
    .map(
      (r) =>
        r.newState as {
          variant: string;
          storedCandidate: string;
          dollars: number;
        },
    )
    .find((s) => s.variant === "cost")!;
  return {
    cost: {
      name: cost.storedCandidate,
      dollars: cost.dollars,
      figures: state.candidates![cost.storedCandidate].figures,
    },
    stored: state.candidates![state.storedCandidate],
    storedName: state.storedCandidate,
    /** Runs and six-month share both counted: the first five. */
    allCounted: all.flatMap(([n, b]) =>
      n.endsWith(RUNS_NOT_COUNTED) || n.endsWith(SHARE_NOT_COUNTED) ? [] : [b],
    ),
    counted: all.flatMap(([n, b]) => (n.endsWith(RUNS_NOT_COUNTED) ? [] : [b])),
    notCounted: all.flatMap(([n, b]) =>
      n.endsWith(RUNS_NOT_COUNTED) ? [b] : [],
    ),
  };
}

describe("roster K, the second period", () => {
  it.each([1, 2, 3])(
    "seed %i: every ICU night has its charge nurse, and no step above weekends pays for it",
    async (seed) => {
      const body = await importWorkbook(rosterK());
      for (const unit of ["Med-Surg", "ICU"]) {
        const first = await generateForUnit(unit, seed, FIRST, body);
        // Nobody arrives with a run: the five builds and no more.
        const { notCounted } = await buildsOf(first.scheduleId);
        expect(notCounted).toHaveLength(0);
      }
      for (const unit of ["Med-Surg", "ICU"]) {
        const run = await generateForUnit(unit, seed, SECOND, body);
        const b = await buildsOf(run.scheduleId);
        // Five more since 1.35.0: the runs counted, the six-month share not.
        expect(b.counted).toHaveLength(10);
        expect(b.notCounted).toHaveLength(5);
        for (const other of [...b.counted, ...b.notCounted]) {
          expect(gaps(b.stored)).toBeLessThanOrEqual(gaps(other));
          if (gaps(other) === gaps(b.stored))
            expect(
              compareFairness(b.stored.figures, other.figures),
            ).toBeLessThanOrEqual(0);
        }
        if (unit === "Med-Surg") {
          // What the builds without the six-month share gave on 1.34.2, from
          // the same first period (1.35.1). 1.35.0 lost those builds: seed 2
          // had 24 missed preferences, and seed 1's Cost card one nurse with
          // 15 of them, for two dollars more.
          if (seed === 2)
            expect(b.stored.figures.unmetPreferences).toBeLessThanOrEqual(22);
          if (seed === 1) {
            expect(b.cost.dollars).toBeLessThanOrEqual(139968);
            expect(
              b.cost.figures.mostUnmetPreferences.count,
            ).toBeLessThanOrEqual(11);
          }
          continue;
        }

        // The stored rows themselves, not the figures.
        const uncharged = run.shiftIds.filter(
          (id) => !run.working.some((a) => a.shiftId === id && a.isChargeNurse),
        );
        expect(uncharged.map(run.describeShift)).toEqual([]);
        if (seed === 1) {
          // With everything counted all five leave a night open; one of the
          // ten made beside them covers it. Which of the two sets does so
          // depends on the schedules before (since 1.36.0 those of 1.34.2).
          expect(b.allCounted).toHaveLength(5);
          expect(Math.min(...b.allCounted.map(gaps))).toBeGreaterThan(0);
          expect(b.allCounted).not.toContain(b.stored);
          // On 1.34.2 only the five that do not count the runs covered it, and
          // one of them was stored. Those five still cover it; now a build of
          // the other set does too and is fairer, so the stored one is that.
          expect(Math.min(...b.notCounted.map(gaps))).toBe(0);
          expect(gaps(b.stored)).toBe(0);
        } else {
          expect(Math.min(...b.notCounted.map(gaps))).toBeGreaterThan(0);
          expect(b.storedName.endsWith(RUNS_NOT_COUNTED)).toBe(false);
        }
      }
    },
  );
});

describe("roster D, seed 1, the second period of the ICU", () => {
  it("no staff nurse works overtime on a shift an agency nurse could take", async () => {
    const body = await importWorkbook(rosterD());
    for (const period of [FIRST, SECOND])
      for (const unit of ["Med-Surg", "ICU"]) {
        const run = await generateForUnit(unit, 1, period, body);
        const { stored } = await buildsOf(run.scheduleId);
        expect([unit, period.start, stored.staffOvertime]).toEqual([
          unit,
          period.start,
          0,
        ]);
        expect(gaps(stored)).toBe(0);
      }
  });
});
