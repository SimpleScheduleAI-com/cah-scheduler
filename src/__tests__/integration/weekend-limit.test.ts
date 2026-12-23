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
 * use the rule and must not change by it.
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

/** What the figures say of earlier schedules since 1.34.0: none was found. */
const NO_EARLIER_SCHEDULE = {
  before: "2026-11-23",
  from: "2026-05-25",
  schedules: [],
};

// Pins of the plain build (baseline) and the Cost own run on this roster,
// recorded on 2026-12-13 from this test on the code before the rule (the two
// hand-back steps reverted); staff ids are replaced by names. The rule must
// leave both builds alone. Any later engine change to those builds will move
// these values, as with PINNED_BUILDS in variants.test.ts: re-record them
// then, and say so. Re-recorded for 1.24.0 (2026-12-13): both builds now end
// with breakWeekendRuns (the plain build after its free exchanges), which
// moves weekend shifts. Plain: unmet preferences 46 to 43 (most on one nurse
// 15 to 14), weekend score 0.262 to 0.226, Lamar Butler off the most-weekend
// list. Cost: unmet 61 to 56 (most 15 to 14), regular weekend shifts 87 to
// 86, most weekend shifts 7 shared by Denise Walker and Rebecca Hall, weekend
// score 0.191 to 0.272. Dollars unchanged on both. The run figures are new.
// Re-recorded for 1.25.0 (2026-12-13): both builds now end with the closing
// phase (missed preferences, runs, quick turnarounds). Plain: unmet 43 to 8
// (most on one nurse 14 to 5, Carol Ramirez), nurses over the weekend maximum
// 4 to 1 (longest run 5 to 4, Marcus Reyes), weekend score 0.226 to 0.213.
// Cost: unmet 56 to 8 (most 14 to 3), runs unchanged (2 over, longest 3),
// regular weekend shifts 86 to 84, most weekend shifts 7 (Laura Peterson and
// Rebecca Hall), weekend score 0.272 to 0.286. Dollars unchanged on both.
// Re-recorded for 1.26.0 (2026-12-19): weekends counted as weekends and
// worked as Saturday+Sunday pairs, and the figures gain the weekend limit
// (limit 3 for these 6 weeks). Plain: dollars 138474 to 138324; ordinary
// unmet 8 to 6 (most 5 to 3: Carol Ramirez and Denise Walker), plus 7
// Saturday/Sunday days off that gave way (preferenceMisses 8 to 13); runs
// over: Marcus Reyes (4) to Rebecca Hall (3); weekends over the limit: Denise
// Walker, 4 of 6 (1 over); 10 single-day weekends; most weekend shifts 5 to 7
// (Denise Walker), regular weekend shifts 76 to 73; weekend score 0.213 to
// 0.493. Cost: dollars 137874 to 137886; ordinary unmet 8 to 7 (most 3 to 2),
// 4 days off gave way (preferenceMisses 8 to 11); runs over: Lamar Butler and
// Rebecca Hall (3) to Denise Walker (3); nobody over the limit; 4 single-day
// weekends; most weekend shifts 7 to 6, regular weekend shifts 84 (same);
// weekend score 0.286 to 0.268. The Fairness own run: 3 agency shifts kept
// (was 4), most weekend shifts 6 (as before), nobody over the limit or the
// run maximum.
// Re-recorded for 1.27.0 (2026-12-19, fix wave): the weekend-room and pair
// tiers of the order of choice no longer keep a nurse with an ordinary unmet
// preference over one without, in every build, so both builds change. Plain:
// dollars 138324 to 138534; ordinary unmet 6 (most 3 to 5, Carol Ramirez);
// nobody over the run maximum (was Rebecca Hall) or the weekend limit (was
// Denise Walker); single-day weekends 10 to 7; Saturday/Sunday days off given
// way 7 to 6 (preferenceMisses 13 to 12); most weekend shifts 7 to 6, regular
// weekend shifts 73 to 72. Cost: dollars 137886 to 137874; ordinary unmet 7
// (same; most 2 to 3, Carol Ramirez); Denise Walker over the limit (4 of 6; was nobody) and Rebecca Hall
// over the run maximum (was Denise Walker); single-day weekends 4 to 7; days
// off given way 4 to 5 (preferenceMisses 11 to 12); most weekend shifts 6 to
// 7 (Denise Walker), regular weekend shifts 84 to 86. The Fairness own run:
// 3 agency shifts (same), most weekend shifts 6 (same), nobody over.
// Re-recorded for 1.33.0 (2026-12-23): both builds may end with the weekend
// trade, and the figures gain weekends per nurse (weekendShare) and the build
// its weekendTrade. Plain: trades kept; Saturday/Sunday days off given way 6 to
// 4 (preferenceMisses 12 to 10), Dana Coleman off the longest-run list, weekend
// score 0.464 to 0.427. Cost: no trade found, every earlier value unchanged.
// 1.34.0: the figures gain which earlier schedules were read (none here); every
// other value unchanged.
const PINNED_PLAIN_BUILD = {
  inPool: true,
  assignmentCount: 378,
  dollars: 138534,
  figures: {
    staffOvertime: 0,
    history: NO_EARLIER_SCHEDULE,
    mostOvertime: { count: 0, staffIds: [] },
    mostUnmetPreferences: { count: 5, staffIds: ["Carol Ramirez"] },
    unmetPreferences: 6,
    weekendRuns: {
      max: 2,
      longest: {
        count: 2,
        staffIds: [
          "Angela Torres",
          "Brian Sanders",
          "Carol Ramirez",
          "Crystal Murphy",
          "Curtis Powell",
          "Gloria Simmons",
          "Hector Morales",
          "Lamar Butler",
          "Marcus Reyes",
          "Raymond Patterson",
          "Rebecca Hall",
          "Renee Foster",
          "Tamara Hughes",
          "Tiffany Ross",
        ],
      },
      over: [],
    },
    weekendLimit: {
      limit: 3,
      weekends: 6,
      most: {
        count: 3,
        staffIds: [
          "Angela Torres",
          "Brian Sanders",
          "Carol Ramirez",
          "Curtis Powell",
          "Dana Coleman",
          "Denise Walker",
          "Gloria Simmons",
          "Hector Morales",
          "Marcus Reyes",
          "Raymond Patterson",
          "Rebecca Hall",
          "Tamara Hughes",
        ],
      },
      over: [],
      mostOver: 0,
      totalOver: 0,
      singleDays: 7,
      singleDaysOwnWish: 13, // 1.33.2: for the card, not a step
      weekendDaysOff: {
        misses: 4,
        staffIds: [
          "Dana Coleman",
          "Gloria Simmons",
          "Hector Morales",
          "Tamara Hughes",
        ],
      },
    },
    mostWeekendShifts: {
      count: 6,
      staffIds: ["Curtis Powell", "Denise Walker"],
    },
    regularWeekendShifts: 72,
    weekendShare: {
      weekends: 6,
      fewest: 0,
      most: 3,
      low: [
        {
          staffId: "Laura Peterson",
          worked: 0,
          fairNumber: 2.7,
          leaveWeekends: 0,
          weekendDaysOff: [],
        },
        {
          staffId: "Yolanda Long",
          worked: 0,
          fairNumber: 2.8,
          leaveWeekends: 0,
          weekendDaysOff: [],
        },
      ],
    },
  },
  placesFilled: 378,
  chargeCovered: 84,
  supervisorCovered: 0,
  placesShort: 0,
  chargeMissing: 0,
  supervisorMissing: 0,
  overtime: 0,
  staffOvertime: 0,
  agency: 0,
  costScore: 0.0003968253968253969,
  weekendScore: 0.4270718169425274,
  preferenceScore: 0.014184397163120567,
  preferenceMisses: 10,
  weekendTrade: { kept: true, refused: null },
};
const PINNED_COST_BUILD = {
  inPool: true,
  assignmentCount: 378,
  dollars: 137874,
  figures: {
    staffOvertime: 0,
    history: NO_EARLIER_SCHEDULE,
    mostOvertime: { count: 0, staffIds: [] },
    mostUnmetPreferences: { count: 3, staffIds: ["Carol Ramirez"] },
    unmetPreferences: 7,
    weekendRuns: {
      max: 2,
      longest: { count: 3, staffIds: ["Rebecca Hall"] },
      over: ["Rebecca Hall"],
    },
    weekendLimit: {
      limit: 3,
      weekends: 6,
      most: { count: 4, staffIds: ["Denise Walker"] },
      over: ["Denise Walker"],
      mostOver: 1,
      totalOver: 1,
      singleDays: 7,
      singleDaysOwnWish: 11, // 1.33.2: for the card, not a step
      weekendDaysOff: {
        misses: 5,
        staffIds: [
          "Brian Sanders",
          "Dana Coleman",
          "Hector Morales",
          "Tamara Hughes",
        ],
      },
    },
    mostWeekendShifts: { count: 7, staffIds: ["Denise Walker"] },
    regularWeekendShifts: 86,
    weekendShare: {
      weekends: 6,
      fewest: 1,
      most: 4,
      low: [
        {
          staffId: "Tiffany Ross",
          worked: 1,
          fairNumber: 2.1,
          leaveWeekends: 0,
          weekendDaysOff: ["Sunday"],
        },
        {
          staffId: "Yolanda Long",
          worked: 2,
          fairNumber: 3.2,
          leaveWeekends: 0,
          weekendDaysOff: [],
        },
      ],
    },
  },
  placesFilled: 378,
  chargeCovered: 84,
  supervisorCovered: 0,
  placesShort: 0,
  chargeMissing: 0,
  supervisorMissing: 0,
  overtime: 0,
  staffOvertime: 0,
  agency: 0,
  costScore: 0,
  weekendScore: 0.31239479281412913,
  preferenceScore: 0.016783216783216783,
  preferenceMisses: 12,
  weekendTrade: { kept: false, refused: null },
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
        (key === "staffIds" || key === "over") && Array.isArray(value)
          ? (value as string[]).map(name).sort()
          : key === "staffId"
            ? name(value as string)
            : value,
      );
    const raw = (entry!.newState as { candidates: Record<string, Summary> })
      .candidates;
    const candidates = Object.fromEntries(
      Object.entries(raw).map(([k, v]) => [k, byName(v)]),
    ) as Record<string, Summary>;
    const own = candidates["fairness own run"];

    expect(own.figures.mostWeekendShifts.count).toBeLessThanOrEqual(8); // measured 6; was 10 of 12 weekend days before the rule
    expect(own.agency).toBeGreaterThanOrEqual(1); // measured 3 (4 before 1.26.0); was 0: the bookings the rule keeps
    expect(own.staffOvertime).toBe(0);
    expect(own.placesFilled).toBe(candidates.baseline.placesFilled);
    expect(candidates.baseline).toEqual(PINNED_PLAIN_BUILD); // the plain build is untouched
    expect(candidates["cost own run"]).toEqual(PINNED_COST_BUILD); // so is the cost build
  });
});
