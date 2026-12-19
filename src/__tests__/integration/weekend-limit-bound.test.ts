/**
 * The weekend limit as a bound on the default sample (1.26.0, 2026-12-19):
 * base seeds 1 and 2, schedules of 4 and 6 weeks, Med-Surg then the ICU for
 * the same dates (the ICU sees Med-Surg's weekends as worked elsewhere),
 * through the real import route and generation job. For every schedule:
 *  - no regular nurse works more weekends than the unit's limit scaled to
 *    the schedule's length (3 per 6 weeks: 2 in 4 weeks), except the nurses
 *    named in `BLOCKED`, each with what blocks the move that would take her
 *    extra weekend away;
 *  - the soft rule's flags (evaluateSchedule, "weekend-count", one per
 *    weekend over) number what the builder counted for the schedule it
 *    wrote (the figures of the stored build: `weekendLimit.totalOver`), nurse
 *    by nurse: the page and the card read the same count.
 *
 * Every schedule is generated once, by the first test that asks.
 */
import { describe, it, expect, vi } from "vitest";
import { buildSampleWorkbook } from "@/lib/demo/sample-hospital";
import {
  SCHEDULE_START,
  TODAY,
  addIsoDays,
  generateForUnit,
  importWorkbook,
  useScratchDatabase,
} from "./sample-harness";

vi.setConfig({ testTimeout: 900_000 });

useScratchDatabase();

interface Run {
  label: string;
  /** Regular nurses over the limit, by name, with the number of weekends over: by the rule's flags. */
  flagged: Record<string, number>;
  /** The nurses over by the builder's figures of the build written. */
  counted: string[];
  /** Weekends over the limit in all, by the same figures. */
  countedTotal: number;
  limit: number | null;
}

const UNITS = ["Med-Surg", "ICU"] as const;
const LENGTHS = [4, 6] as const;
const SEEDS = [1, 2] as const;

/**
 * Nurses over the limit on a schedule, by label, with what blocks every move
 * that would take the extra weekend away (read from the closing phase's
 * refusals and the hard rules on the generated schedule, 2026-12-19). Any
 * other nurse over fails the bound.
 */
const BLOCKED: Record<string, Record<string, string>> = {
  "seed 1, 6 weeks, Med-Surg": {
    // 4 of the 6 weekends (limit 3). Her weekend shifts there are charge
    // shifts; the charge-qualified nurses free that weekend are James Wilson,
    // whose preference for nights an exchange would miss (an ordinary
    // preference ranks before the weekend limit), and Tiffany Ross and Laura
    // Peterson, whom any exchange of that week puts into overtime. Not
    // handed off (1.27.0): she is below her contract (192 of 216 hours), and
    // nobody can take that weekend in a trade within the guards.
    "Denise Walker":
      "charge shifts; James Wilson's nights preference; overtime for Tiffany Ross and Laura Peterson; below contract, no trade for the hand-off",
  },
};

let all: Promise<Run[]> | null = null;

async function generateAll(): Promise<Run[]> {
  const runs: Run[] = [];
  for (const seed of SEEDS)
    for (const weeks of LENGTHS) {
      const importBody = await importWorkbook(buildSampleWorkbook(TODAY));
      const period = {
        start: SCHEDULE_START,
        end: addIsoDays(SCHEDULE_START, weeks * 7 - 1),
      };
      for (const unit of UNITS) {
        const g = await generateForUnit(unit, seed, period, importBody);
        const name = (id: string) => {
          const s = g.staffById.get(id);
          return s ? `${s.firstName} ${s.lastName}` : id;
        };
        const flagged: Record<string, number> = {};
        for (const v of g.result.softViolations)
          if (v.ruleId === "weekend-count" && v.staffId)
            flagged[name(v.staffId)] = (flagged[name(v.staffId)] ?? 0) + 1;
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
          candidates: Record<
            string,
            {
              figures: {
                weekendLimit?: {
                  limit: number;
                  over: string[];
                  totalOver: number;
                };
              };
            }
          >;
        };
        const wl = state.candidates[state.storedCandidate].figures.weekendLimit;
        runs.push({
          label: `seed ${seed}, ${weeks} weeks, ${unit}`,
          flagged,
          counted: (wl?.over ?? []).map(name).sort(),
          countedTotal: wl?.totalOver ?? 0,
          limit: wl?.limit ?? null,
        });
      }
    }
  for (const r of runs)
    console.log(
      `[weekend-limit bound] ${r.label}: limit ${r.limit}; flagged ${JSON.stringify(r.flagged)}; counted ${JSON.stringify(r.counted)} (${r.countedTotal})`,
    );
  return runs;
}

const runsOnce = () => (all ??= generateAll());

describe("the weekend limit on the default sample (seeds 1 and 2; 4 and 6 weeks; Med-Surg and ICU)", () => {
  it("the rule's flags number the builder's count of the schedule written", async () => {
    for (const r of await runsOnce()) {
      const flaggedTotal = Object.values(r.flagged).reduce((a, b) => a + b, 0);
      expect(flaggedTotal, r.label).toBe(r.countedTotal);
      expect(Object.keys(r.flagged).sort(), r.label).toEqual(r.counted);
    }
  });

  it("no regular nurse is over the scaled limit except a named, blocked one", async () => {
    for (const r of await runsOnce()) {
      const allowed = BLOCKED[r.label] ?? {};
      // The limit is the unit's 3 per 6 weeks, scaled.
      expect(r.limit, r.label).toBe(r.label.includes("4 weeks") ? 2 : 3);
      expect(
        Object.keys(r.flagged).filter((n) => !(n in allowed)),
        r.label,
      ).toEqual([]);
    }
  });
});
