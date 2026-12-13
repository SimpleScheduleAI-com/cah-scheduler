/**
 * The weekend limit on an agency hand-back (1.23.1), on a whole roster: the
 * demo workbook with eight vacancies and a reserve of per-diem and agency
 * nurses (helpers/vacancy-roster.ts), Med-Surg, seed 1, the harness's six
 * weeks, through the real import route and generation job.
 *
 * Before the rule, the Fairness own run's agency steps handed every agency
 * shift back to staff and one nurse ended on 10 of the 12 weekend days. With
 * it, weekend shifts stay with agency where the only staff taker would work
 * more weekends in a row than the unit allows. The plain and Cost builds do not
 * use the rule and must not change.
 */
import { describe, it, expect, vi } from "vitest";
import { TODAY, importAndGenerate, useScratchDatabase } from "./sample-harness";
import { vacancyRosterWorkbook } from "../helpers/vacancy-roster";

vi.setConfig({ testTimeout: 180_000 });

useScratchDatabase();

interface WorstOff {
  count: number;
  staffIds: string[];
}
interface Summary {
  agency: number;
  staffOvertime: number;
  placesFilled: number;
  figures: { mostWeekendShifts: WorstOff } & Record<string, unknown>;
  [key: string]: unknown;
}

// Pins of the plain build (baseline) and the Cost own run on this roster,
// recorded on 2026-12-13 from this test on the code before the rule (the two
// hand-back steps reverted); staff ids are replaced by names. The rule must
// leave both builds alone. Any later engine change to those builds will move
// these values, as with PINNED_BUILDS in variants.test.ts: re-record them
// then, and say so.
const PINNED_PLAIN_BUILD = {
  inPool: true,
  assignmentCount: 378,
  dollars: 138474,
  figures: {
    staffOvertime: 0,
    mostOvertime: {
      count: 0,
      staffIds: [],
    },
    mostUnmetPreferences: {
      count: 15,
      staffIds: ["Tiffany Ross"],
    },
    unmetPreferences: 46,
    mostWeekendShifts: {
      count: 5,
      staffIds: [
        "Angela Torres",
        "Carol Ramirez",
        "Crystal Murphy",
        "Curtis Powell",
        "Denise Walker",
        "Lamar Butler",
        "Raymond Patterson",
        "Rebecca Hall",
        "Tiffany Ross",
      ],
    },
    regularWeekendShifts: 76,
  },
  placesFilled: 378,
  chargeCovered: 84,
  supervisorCovered: 0,
  overtime: 0,
  staffOvertime: 0,
  agency: 0,
  costScore: 0.0003968253968253969,
  weekendScore: 0.2624423656442567,
  preferenceScore: 0.06543385490753911,
  preferenceMisses: 46,
};
const PINNED_COST_BUILD = {
  inPool: true,
  assignmentCount: 378,
  dollars: 137874,
  figures: {
    staffOvertime: 0,
    mostOvertime: {
      count: 0,
      staffIds: [],
    },
    mostUnmetPreferences: {
      count: 15,
      staffIds: ["Tiffany Ross"],
    },
    unmetPreferences: 61,
    mostWeekendShifts: {
      count: 7,
      staffIds: ["Rebecca Hall"],
    },
    regularWeekendShifts: 87,
  },
  placesFilled: 378,
  chargeCovered: 84,
  supervisorCovered: 0,
  overtime: 0,
  staffOvertime: 0,
  agency: 0,
  costScore: 0,
  weekendScore: 0.19126052475581554,
  preferenceScore: 0.08531468531468532,
  preferenceMisses: 61,
};

describe("the weekend limit on the vacancy roster (Med-Surg, seed 1)", () => {
  it("the Fairness own run keeps weekend agency shifts rather than give one nurse most weekends; the plain and Cost builds are unchanged", async () => {
    const g = await importAndGenerate(
      vacancyRosterWorkbook(TODAY),
      "Med-Surg",
      1,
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
    expect(entry).toBeDefined();
    // Staff ids are made at import; the summaries are compared by name.
    const name = (id: string) => {
      const s = g.staffById.get(id);
      return s ? `${s.firstName} ${s.lastName}` : id;
    };
    const byName = (summary: Summary): Summary =>
      JSON.parse(JSON.stringify(summary), (key, value) =>
        key === "staffIds" && Array.isArray(value)
          ? (value as string[]).map(name).sort()
          : value,
      );
    const raw = (entry!.newState as { candidates: Record<string, Summary> })
      .candidates;
    const candidates = Object.fromEntries(
      Object.entries(raw).map(([k, v]) => [k, byName(v)]),
    ) as Record<string, Summary>;
    const own = candidates["fairness own run"];

    expect(own.figures.mostWeekendShifts.count).toBeLessThanOrEqual(8); // measured 6; was 10 of 12 weekend days before the rule
    expect(own.agency).toBeGreaterThanOrEqual(1); // measured 4; was 0: the bookings the rule keeps
    expect(own.staffOvertime).toBe(0);
    expect(own.placesFilled).toBe(candidates.baseline.placesFilled);
    expect(candidates.baseline).toEqual(PINNED_PLAIN_BUILD); // the plain build is untouched
    expect(candidates["cost own run"]).toEqual(PINNED_COST_BUILD); // so is the cost build
  });
});
