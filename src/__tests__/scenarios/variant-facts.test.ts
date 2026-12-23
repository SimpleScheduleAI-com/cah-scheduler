/**
 * The facts of a stored row and how the Cost row differs from the Fairness row.
 *
 *  - pure: variantFacts and compareWithFairness on hand-built snapshots and
 *    stored figures;
 *  - the list route on a small scratch database: `facts` on every row,
 *    `comparison` and `changes` only on an offered Cost row of a schedule
 *    generated now, nothing for a schedule generated before the two-card
 *    design (legacy), the stored figures and the names they name;
 *  - the route stays manager-only.
 */
import {
  describe,
  it,
  expect,
  beforeAll,
  beforeEach,
  afterEach,
  afterAll,
  vi,
} from "vitest";
import { spawnSync } from "child_process";
import fs from "fs";
import path from "path";
import os from "os";
import { authorize } from "@/lib/auth/roles";
import type { FairnessFigures } from "@/lib/scenarios/fairness-order";
import {
  preferenceChecks,
  type Preferences,
} from "@/lib/scenarios/preference-misses";
import {
  compareWithFairness,
  scorePercent,
  variantFacts,
  type SnapshotRow,
  type VariantFacts,
} from "@/lib/scenarios/variant-facts";

vi.setConfig({ testTimeout: 30_000 });

// 2026-11-23 is a Monday: 21 and 22 are the weekend before, 28 and 29 the next.
const DATES = new Map([
  ["mon", "2026-11-23"],
  ["tue", "2026-11-24"],
  ["sat", "2026-11-28"],
  ["sun", "2026-11-29"],
  ["sat2", "2026-12-05"],
]);

/** What the route hands in per shift id: its date and its shift type. */
const shiftOn = (date: string, shiftType = "day") => ({ date, shiftType });
const SHIFTS = new Map([
  ...[...DATES].map(([id, date]) => [id, shiftOn(date)] as const),
  ["ngt", shiftOn("2026-11-24", "night")] as const,
]);

const ALL_DAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];
const prefs = (over: Partial<Preferences> = {}): Preferences => ({
  preferredShift: "any",
  preferredDaysOff: [],
  avoidWeekends: false,
  ...over,
});

const person = (
  employmentType = "full_time",
  weekendExempt = false,
  preferences?: Preferences | null,
) => ({
  employmentType,
  weekendExempt,
  ...(preferences === undefined ? {} : { preferences }),
});
const row = (
  shiftId: string,
  staffId: string,
  isOvertime = false,
  isFloat?: boolean,
): SnapshotRow => ({
  shiftId,
  staffId,
  isOvertime,
  ...(isFloat === undefined ? {} : { isFloat }),
});

describe("variantFacts", () => {
  it("counts overtime, agency and float shifts", () => {
    const staff = new Map([
      ["a", person()],
      ["b", person("agency")],
      ["c", person()],
    ]);
    const rows = [
      row("mon", "a", true, false),
      row("tue", "a", true, true),
      row("sat", "c", true, true),
      row("mon", "b", false, false),
      row("tue", "c", false, false),
    ];
    const f = variantFacts(rows, SHIFTS, staff);
    expect(f.overtimeShifts).toBe(3);
    expect(f.agencyShifts).toBe(1);
    expect(f.floatShifts).toBe(2);
  });

  it("floatShifts is null when no row stores isFloat (never 0)", () => {
    const staff = new Map([["a", person()]]);
    const f = variantFacts(
      [row("mon", "a"), row("tue", "a", true)],
      SHIFTS,
      staff,
    );
    expect(f.floatShifts).toBeNull();
    expect(f.overtimeShifts).toBe(1);
  });

  it("floatShifts is 0 when rows store isFloat and none is true", () => {
    const staff = new Map([["a", person()]]);
    const f = variantFacts([row("mon", "a", false, false)], SHIFTS, staff);
    expect(f.floatShifts).toBe(0);
  });

  it("leaves out a row whose shift no longer exists", () => {
    const staff = new Map([["a", person("agency")]]);
    const f = variantFacts(
      [row("gone", "a", true, true), row("mon", "a")],
      SHIFTS,
      staff,
    );
    expect(f.overtimeShifts).toBe(0);
    expect(f.agencyShifts).toBe(1);
    expect(f.floatShifts).toBeNull();
    // An agency nurse is not regular staff: she is left out of the spread.
    expect(f.weekendSpread).toBeNull();
    // Only unknown shifts: nobody counts toward the spread.
    expect(
      variantFacts([row("gone", "a")], SHIFTS, staff).weekendSpread,
    ).toBeNull();
  });

  it("spread over 4 nurses with weekend shifts 1, 2, 2, 4 is 1 to 4", () => {
    const staff = new Map(["a", "b", "c", "d"].map((id) => [id, person()]));
    const dates = new Map([
      ...SHIFTS,
      ["sun2", shiftOn("2026-12-06")],
      ["sat3", shiftOn("2026-12-12")],
      ["sun3", shiftOn("2026-12-13")],
    ]);
    const weekendShifts: Record<string, string[]> = {
      a: ["sat"],
      b: ["sat", "sun"],
      c: ["sat2", "sun2"],
      d: ["sat", "sun", "sat3", "sun3"],
    };
    const rows = Object.entries(weekendShifts).flatMap(([id, shifts]) =>
      shifts.map((s) => row(s, id)),
    );
    rows.push(row("mon", "a"), row("tue", "d"));
    expect(variantFacts(rows, dates, staff).weekendSpread).toEqual({
      fewest: 1,
      most: 4,
    });
  });

  it("a nurse with no weekend shift counts as 0", () => {
    const staff = new Map([
      ["a", person()],
      ["b", person()],
    ]);
    const f = variantFacts(
      [row("sat", "a"), row("sun", "a"), row("mon", "b")],
      SHIFTS,
      staff,
    );
    expect(f.weekendSpread).toEqual({ fewest: 0, most: 2 });
  });

  it("a per-diem or agency nurse with 0 weekend shifts does not make the spread start at 0", () => {
    const staff = new Map([
      ["a", person()],
      ["b", person("full_time")],
      ["pd", person("per_diem")],
      ["ag", person("agency")],
      ["fl", person("float")],
    ]);
    const f = variantFacts(
      [
        row("sat", "a"),
        row("sun", "a"),
        row("sat", "b"),
        row("mon", "pd"),
        row("mon", "ag"),
        row("sat", "fl"),
      ],
      SHIFTS,
      staff,
    );
    expect(f.weekendSpread).toEqual({ fewest: 1, most: 2 });
    expect(f.weekendByStaff).toEqual({ a: 2, b: 1, fl: 1 });
  });

  it("weekendByStaff holds regular, non-exempt staff with a row, 0 included", () => {
    const staff = new Map([
      ["a", person()],
      ["x", person("full_time", true)],
    ]);
    const f = variantFacts([row("mon", "a"), row("sat", "x")], SHIFTS, staff);
    expect(f.weekendByStaff).toEqual({ a: 0 });
  });

  it("leaves out a weekend-exempt nurse, and gives null when all are exempt", () => {
    const staff = new Map([
      ["a", person()],
      ["x", person("full_time", true)],
    ]);
    const rows = [row("sat", "a"), row("mon", "x")];
    expect(variantFacts(rows, SHIFTS, staff).weekendSpread).toEqual({
      fewest: 1,
      most: 1,
    });
    const allExempt = new Map([["x", person("full_time", true)]]);
    expect(variantFacts(rows, SHIFTS, allExempt).weekendSpread).toBeNull();
  });

  it("an empty snapshot has zero counts and no spread", () => {
    expect(variantFacts([], SHIFTS, new Map())).toEqual({
      overtimeShifts: 0,
      agencyShifts: 0,
      floatShifts: null,
      weekendSpread: null,
      weekendByStaff: {},
      preferencesNotMet: null,
    });
  });
});

describe("preferenceChecks", () => {
  it("no preferences: no checks, no misses", () => {
    expect(preferenceChecks(null, "2026-11-24", "day")).toEqual({
      checks: 0,
      misses: 0,
    });
    expect(preferenceChecks(undefined, "2026-11-24", "day")).toEqual({
      checks: 0,
      misses: 0,
    });
  });
  it("an 'any' nurse with no days off and no weekend wish is one check, no miss", () => {
    expect(preferenceChecks(prefs(), "2026-11-24", "night")).toEqual({
      checks: 1,
      misses: 0,
    });
  });
  it("a day-preferring nurse on a night shift is one miss; on a day shift none", () => {
    const p = prefs({ preferredShift: "day" });
    expect(preferenceChecks(p, "2026-11-24", "night")).toEqual({
      checks: 1,
      misses: 1,
    });
    expect(preferenceChecks(p, "2026-11-24", "day")).toEqual({
      checks: 1,
      misses: 0,
    });
  });
  it("a preferred day off adds a check, and a miss when the shift falls on it", () => {
    expect(
      preferenceChecks(
        prefs({ preferredDaysOff: ALL_DAYS }),
        "2026-11-24",
        "day",
      ),
    ).toEqual({ checks: 2, misses: 1 });
    expect(
      preferenceChecks(prefs({ preferredDaysOff: [] }), "2026-11-24", "day"),
    ).toEqual({ checks: 1, misses: 0 });
  });
  it("reads the date's own weekday, in any time zone: 2026-11-28 is a Saturday", () => {
    const date = "2026-11-28";
    expect(
      preferenceChecks(prefs({ preferredDaysOff: ["Saturday"] }), date, "day"),
    ).toEqual({ checks: 2, misses: 1 });
    expect(
      preferenceChecks(prefs({ preferredDaysOff: ["Friday"] }), date, "day"),
    ).toEqual({ checks: 2, misses: 0 });
    // avoid weekends: a check and a miss on a Saturday.
    expect(
      preferenceChecks(prefs({ avoidWeekends: true }), date, "day"),
    ).toEqual({ checks: 2, misses: 1 });
    // A Friday is no weekend.
    expect(
      preferenceChecks(prefs({ avoidWeekends: true }), "2026-11-27", "day"),
    ).toEqual({ checks: 1, misses: 0 });
  });
  it("all three at once: a weekend wish is a check only when it is missed, as today", () => {
    const date = "2026-11-28"; // a Saturday
    const weekend = true;
    expect(
      preferenceChecks(
        prefs({
          preferredShift: "night",
          preferredDaysOff: ALL_DAYS,
          avoidWeekends: true,
        }),
        date,
        "day",
      ),
    ).toEqual({ checks: weekend ? 3 : 2, misses: weekend ? 3 : 2 });
  });
});

describe("variantFacts: preferencesNotMet", () => {
  it("is null when no staff entry carries a preferences key", () => {
    const staff = new Map([["a", person()]]);
    expect(
      variantFacts([row("mon", "a")], SHIFTS, staff).preferencesNotMet,
    ).toBeNull();
  });
  it("is 0 (not null) when the key is present, even as null", () => {
    const staff = new Map([["a", person("full_time", false, null)]]);
    expect(
      variantFacts([row("mon", "a")], SHIFTS, staff).preferencesNotMet,
    ).toBe(0);
  });
  it("a day-preferring nurse on a night shift is one miss", () => {
    const staff = new Map([
      ["a", person("full_time", false, prefs({ preferredShift: "day" }))],
    ]);
    const f = variantFacts([row("ngt", "a"), row("mon", "a")], SHIFTS, staff);
    expect(f.preferencesNotMet).toBe(1);
  });
  it("a preferred day off worked is one miss", () => {
    const staff = new Map([
      ["a", person("full_time", false, prefs({ preferredDaysOff: ALL_DAYS }))],
    ]);
    expect(
      variantFacts([row("mon", "a")], SHIFTS, staff).preferencesNotMet,
    ).toBe(1);
  });
  it("counts misses over every row whose shift is known, across people; a row of an unknown shift is left out", () => {
    const staff = new Map([
      ["a", person("full_time", false, prefs({ preferredShift: "night" }))],
      ["b", person("agency", false, prefs({ preferredShift: "night" }))],
      ["c", person("full_time", false, prefs())],
    ]);
    const f = variantFacts(
      [
        row("mon", "a"), // day shift, wants night: miss
        row("ngt", "a"), // night: none
        row("mon", "b"), // misses for every person, agency included
        row("mon", "c"), // any: none
        row("gone", "a"), // unknown shift: left out
      ],
      SHIFTS,
      staff,
    );
    expect(f.preferencesNotMet).toBe(2);
  });
  it("a person with no staff entry adds nothing, but the number is still known when others carry the key", () => {
    const staff = new Map([["a", person("full_time", false, prefs())]]);
    expect(
      variantFacts([row("mon", "zz"), row("mon", "a")], SHIFTS, staff)
        .preferencesNotMet,
    ).toBe(0);
  });
});

describe("scorePercent: the percentage the score bars show", () => {
  it("is the whole percent of 1 minus the score, null for a missing score", () => {
    expect(scorePercent(0.14)).toBe(86);
    expect(scorePercent(0.1)).toBe(90);
    expect(scorePercent(0)).toBe(100);
    // 100% only when nothing is missing (1.33.2).
    expect(scorePercent(0.004)).toBe(99);
    expect(scorePercent(1)).toBe(0);
    expect(scorePercent(null)).toBeNull();
  });
});

/** The six figures from six counts; a worst-off count above 0 names `who`. */
const figures = (
  [ot, mostOt, mostUnmet, unmet, mostWeekend, weekend]: number[],
  who = ["n1"],
): FairnessFigures => {
  const worst = (count: number) => ({
    count,
    staffIds: count > 0 ? who : [],
  });
  return {
    staffOvertime: ot,
    mostOvertime: worst(mostOt),
    mostUnmetPreferences: worst(mostUnmet),
    unmetPreferences: unmet,
    mostWeekendShifts: worst(mostWeekend),
    regularWeekendShifts: weekend,
  };
};

describe("compareWithFairness", () => {
  const facts = (over: Partial<VariantFacts> = {}): VariantFacts => ({
    overtimeShifts: 10,
    agencyShifts: 2,
    floatShifts: 5,
    weekendSpread: { fewest: 1, most: 4 },
    weekendByStaff: { a: 1, b: 4, c: 2 },
    preferencesNotMet: null,
    ...over,
  });
  const fairFigures = figures([0, 0, 4, 27, 6, 101]);
  const costFigures = figures([18, 6, 4, 27, 6, 101]);
  const stored = { fairness: fairFigures, cost: costFigures };

  it("agency and float shifts are Cost minus Fairness (negative = fewer), dollars are carried", () => {
    const c = compareWithFairness(
      facts({ agencyShifts: 0, floatShifts: 5 }),
      facts({ agencyShifts: 20, floatShifts: 3 }),
      -8475,
      stored,
    );
    expect(c.agencyShifts).toBe(-20);
    expect(c.floatShifts).toBe(2);
    expect(c.dollars).toBe(-8475);
  });

  it("floatShifts is null when either side is null", () => {
    expect(
      compareWithFairness(facts({ floatShifts: null }), facts(), null, stored)
        .floatShifts,
    ).toBeNull();
    expect(
      compareWithFairness(facts(), facts({ floatShifts: null }), null, stored)
        .floatShifts,
    ).toBeNull();
  });

  // compareWithFairness never sees the snapshots; that the route hands it the
  // stored figures, not a recount, is tested on the route below ("reads the
  // stored figures, not a recount of the snapshots").
  it("decides on the stored figures it is given, not on the facts", () => {
    // The facts show no overtime on either side; the stored figures decide.
    const c = compareWithFairness(
      facts({ overtimeShifts: 0 }),
      facts({ overtimeShifts: 0 }),
      null,
      stored,
    );
    expect(c.decidingStep).toBe("staffOvertime");
    expect(c.figures).toEqual({ fairness: fairFigures, cost: costFigures });
  });

  it("names the first step on which the stored figures differ", () => {
    const step = (cost: number[]) =>
      compareWithFairness(facts(), facts(), null, {
        fairness: fairFigures,
        cost: figures(cost),
      }).decidingStep;
    expect(step([0, 7, 4, 27, 6, 101])).toBe("mostOvertime");
    expect(step([0, 0, 11, 27, 6, 101])).toBe("mostUnmetPreferences");
    expect(step([0, 0, 4, 49, 6, 101])).toBe("unmetPreferences");
    expect(step([0, 0, 4, 27, 9, 101])).toBe("mostWeekendShifts");
    expect(step([0, 0, 4, 27, 6, 107])).toBe("regularWeekendShifts");
    // Equal on all six: no step.
    expect(step([0, 0, 4, 27, 6, 101])).toBeNull();
  });

  it("is null on decidingStep and figures when a row has no stored figures", () => {
    for (const missing of [
      { fairness: null, cost: costFigures },
      { fairness: fairFigures, cost: null },
      { fairness: null, cost: null },
    ]) {
      const c = compareWithFairness(facts(), facts(), -50, missing);
      expect(c.decidingStep).toBeNull();
      expect(c.figures).toBeNull();
      // The rest is read from the snapshots and still carried.
      expect(c.dollars).toBe(-50);
      expect(c.agencyShifts).toBe(0);
    }
  });
});

describe("access", () => {
  it("authorize still denies a nurse on /api/scenarios", () => {
    expect(authorize("/api/scenarios", "GET", "nurse")).toBe("deny");
    expect(authorize("/api/scenarios", "GET", "manager")).toBe("allow");
  });
});

// ---------------------------------------------------------------------------
// The list route, on a small scratch database.
// ---------------------------------------------------------------------------

const ORIGINAL_ENV = { ...process.env };
let baseDir: string;
let templateDbPath: string;
let testSeq = 0;
let openHandles: import("better-sqlite3").Database[] = [];

beforeAll(() => {
  baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "variant-facts-test-"));
  templateDbPath = path.join(baseDir, "template.db");
  const push = spawnSync("npx", ["drizzle-kit", "push", "--force"], {
    cwd: process.cwd(),
    shell: true,
    encoding: "utf8",
    env: { ...process.env, DATABASE_PATH: templateDbPath },
  });
  if (push.status !== 0) {
    throw new Error(
      `drizzle-kit push failed for template DB: ${push.stdout}\n${push.stderr}`,
    );
  }
}, 60_000);

beforeEach(() => {
  const scratch = path.join(baseDir, `scratch-${testSeq++}.db`);
  fs.copyFileSync(templateDbPath, scratch);
  process.env.DATABASE_PATH = scratch;
});

afterEach(() => {
  for (const handle of openHandles) {
    try {
      handle.close();
    } catch {
      // already closed
    }
  }
  openHandles = [];
  process.env = { ...ORIGINAL_ENV };
});

afterAll(() => {
  fs.rmSync(baseDir, { recursive: true, force: true });
});

interface RouteRow {
  id: string;
  name: string;
  legacy: boolean;
  notOffered: boolean;
  offered: boolean | null;
  costDifferenceFromFairness: number | null;
  facts: VariantFacts;
  changedAssignments: number | null;
  fairnessAssignments: number | null;
  fairnessFigures: FairnessFigures | null;
  figureNames: Record<string, string>;
  estimatedCost: { total: number };
  changes:
    | {
        shiftId: string;
        date: string;
        shiftType: string;
        shiftName: string;
        joins: string[];
        leaves: string[];
      }[]
    | null;
  comparison: {
    dollars: number | null;
    agencyShifts: number;
    floatShifts: number | null;
    decidingStep: string | null;
    figures: { fairness: FairnessFigures; cost: FairnessFigures } | null;
  } | null;
}

const FAIR_FIGURES = figures([0, 0, 3, 3, 2, 2]);
const COST_FIGURES = figures([3, 3, 3, 3, 1, 1], ["n1", "gone-nurse"]);

/**
 * Schedule sch1, generated now: 6 shifts (a "gone" shift id is NOT inserted),
 * nurses n1 (full time), n2 (agency), n3 (full time, weekend-exempt), with
 * hourly rates, and two scenarios with stored figures: Fairness Optimized and
 * Cost Optimized (offered, behind on staff overtime). Schedule sch2 was
 * generated before the two-card design: Balanced, Fairness Optimized and Cost
 * Optimized, no stored figures.
 */
async function seed() {
  vi.resetModules();
  const dbMod = await import("@/db");
  const schema = await import("@/db/schema");
  openHandles.push(dbMod.sqlite);
  const { db } = dbMod;

  db.insert(schema.shiftDefinition)
    .values({
      id: "def",
      name: "Day",
      shiftType: "day",
      startTime: "07:00",
      endTime: "19:00",
      durationHours: 12,
      unit: "Med-Surg",
    })
    .run();
  for (const id of ["sch1", "sch2"])
    db.insert(schema.schedule)
      .values({
        id,
        name: id,
        startDate: "2026-11-23",
        endDate: "2026-12-06",
        unit: "Med-Surg",
        status: "draft",
      })
      .run();
  for (const [id, date] of DATES)
    db.insert(schema.shift)
      .values({ id, scheduleId: "sch1", shiftDefinitionId: "def", date })
      .run();
  const nurse = (
    id: string,
    employmentType: "full_time" | "agency",
    weekendExempt: boolean,
    hourlyRate: number,
  ) =>
    db
      .insert(schema.staff)
      .values({
        id,
        firstName: id,
        lastName: "Test",
        role: "RN",
        employmentType,
        hireDate: "2024-01-01",
        homeUnit: "Med-Surg",
        weekendExempt,
        hourlyRate,
      })
      .run();
  nurse("n1", "full_time", false, 40);
  nurse("n2", "agency", false, 90);
  nurse("n3", "full_time", true, 40);
  // n1 wants nights; every shift here is a day shift.
  db.insert(schema.staffPreferences)
    .values({ staffId: "n1", preferredShift: "night" })
    .run();

  const pair = (shiftId: string, staffId: string, isOvertime = false) => ({
    shiftId,
    staffId,
    isChargeNurse: false,
    isOvertime,
  });
  const fairRows = [
    pair("mon", "n2"),
    pair("tue", "n1"),
    pair("sat", "n1"),
    pair("sun", "n1"),
    pair("mon", "n3"),
    pair("gone", "n1"), // the shift no longer exists
  ];
  const costRows = [
    pair("mon", "n1", true),
    pair("tue", "n1", true),
    pair("sat", "n1", true),
    pair("sun", "n2"),
    pair("mon", "n3"),
  ];
  db.insert(schema.scenario)
    .values([
      {
        id: "sc-fair",
        scheduleId: "sch1",
        name: "Fairness Optimized",
        fairnessScore: 0.4,
        costScore: 0.5,
        status: "selected",
        assignmentSnapshot: fairRows,
        fairnessFigures: FAIR_FIGURES,
      },
      {
        id: "sc-cost",
        scheduleId: "sch1",
        name: "Cost Optimized",
        fairnessScore: 0.4,
        costScore: 0.3,
        offered: true,
        assignmentSnapshot: costRows,
        fairnessFigures: COST_FIGURES,
      },
      {
        id: "old-bal",
        scheduleId: "sch2",
        name: "Balanced",
        fairnessScore: 0.4,
        costScore: 0.5,
        assignmentSnapshot: fairRows,
      },
      {
        id: "old-fair",
        scheduleId: "sch2",
        name: "Fairness Optimized",
        fairnessScore: 0.3,
        costScore: 0.5,
        offered: true,
        assignmentSnapshot: costRows,
      },
      {
        id: "old-cost",
        scheduleId: "sch2",
        name: "Cost Optimized",
        fairnessScore: 0.4,
        costScore: 0.3,
        offered: true,
        assignmentSnapshot: costRows,
      },
    ])
    .run();
}

async function list(scheduleId = "sch1"): Promise<RouteRow[]> {
  const route = await import("@/app/api/scenarios/route");
  const res = await route.GET(
    new Request(`http://localhost/api/scenarios?scheduleId=${scheduleId}`),
  );
  expect(res.status).toBe(200);
  return (await res.json()) as RouteRow[];
}

describe("GET /api/scenarios", () => {
  it("returns two rows with the stored figures and names for a schedule generated now", async () => {
    await seed();
    const rows = await list();
    expect(rows.map((r) => r.name).sort()).toEqual([
      "Cost Optimized",
      "Fairness Optimized",
    ]);
    const by = new Map(rows.map((r) => [r.name, r]));
    const fair = by.get("Fairness Optimized")!;
    const cost = by.get("Cost Optimized")!;

    for (const r of rows) {
      expect(r.legacy, r.name).toBe(false);
      expect(r.notOffered, r.name).toBe(false);
    }
    // The stored column, as stored, and the names it names.
    expect(fair.fairnessFigures).toEqual(FAIR_FIGURES);
    expect(cost.fairnessFigures).toEqual(COST_FIGURES);
    expect(fair.figureNames).toEqual({ n1: "n1 Test" });
    expect(cost.figureNames).toEqual({
      n1: "n1 Test",
      "gone-nurse": "A nurse no longer on the roster",
    });

    // The Fairness row is the reference: no pair numbers, no comparison, no
    // changes, no difference in dollars.
    expect(fair.changedAssignments).toBeNull();
    expect(fair.fairnessAssignments).toBeNull();
    expect(fair.comparison).toBeNull();
    expect(fair.changes).toBeNull();
    expect(fair.costDifferenceFromFairness).toBeNull();
    // The unknown-shift row is left out; no isFloat stored.
    expect(fair.facts).toEqual({
      overtimeShifts: 0,
      agencyShifts: 1,
      floatShifts: null,
      weekendSpread: { fewest: 2, most: 2 },
      weekendByStaff: { n1: 2 },
      // n1's three known rows are day shifts she did not ask for.
      preferencesNotMet: 3,
    });

    // The offered Cost row: 3 overtime shifts on n1, the agency shift moved.
    expect(cost.facts).toEqual({
      overtimeShifts: 3,
      agencyShifts: 1,
      floatShifts: null,
      weekendSpread: { fewest: 1, most: 1 },
      weekendByStaff: { n1: 1 },
      preferencesNotMet: 3,
    });
    expect(cost.costDifferenceFromFairness).toBe(
      Math.round((cost.estimatedCost.total - fair.estimatedCost.total) * 100) /
        100,
    );
    expect(cost.costDifferenceFromFairness).not.toBeNull();
    expect(cost.comparison).toEqual({
      dollars: cost.costDifferenceFromFairness,
      agencyShifts: 0,
      floatShifts: null,
      decidingStep: "staffOvertime",
      figures: { fairness: FAIR_FIGURES, cost: COST_FIGURES },
    });
    expect(cost.fairnessAssignments).toBe(6);
    expect(cost.changedAssignments).toBe(2);
  });

  it("reads the stored figures, not a recount of the snapshots", async () => {
    // Stored figures that no snapshot row supports. A recount of the
    // snapshots would give Fairness no staff overtime, most weekends 2 (n1),
    // and Cost 3 staff overtime shifts (n1), deciding on staff overtime. The
    // stored figures are level on staff overtime and decide on the most
    // weekend shifts on one nurse, naming n3 (weekend-exempt, no weekend row).
    await seed();
    const { db } = await import("@/db");
    const { scenario } = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    const stored = (mostWeekend: number): FairnessFigures => ({
      staffOvertime: 2,
      mostOvertime: { count: 2, staffIds: ["n3"] },
      mostUnmetPreferences: { count: 0, staffIds: [] },
      unmetPreferences: 0,
      mostWeekendShifts: { count: mostWeekend, staffIds: ["n3"] },
      regularWeekendShifts: mostWeekend,
    });
    const fairStored = stored(6);
    const costStored = stored(7);
    db.update(scenario)
      .set({ fairnessFigures: fairStored })
      .where(eq(scenario.id, "sc-fair"))
      .run();
    db.update(scenario)
      .set({ fairnessFigures: costStored })
      .where(eq(scenario.id, "sc-cost"))
      .run();

    const by = new Map((await list()).map((r) => [r.name, r]));
    const fair = by.get("Fairness Optimized")!;
    const cost = by.get("Cost Optimized")!;
    expect(fair.fairnessFigures).toEqual(fairStored);
    expect(cost.fairnessFigures).toEqual(costStored);
    expect(cost.comparison!.decidingStep).toBe("mostWeekendShifts");
    expect(cost.comparison!.figures).toEqual({
      fairness: fairStored,
      cost: costStored,
    });
    expect(fair.figureNames).toEqual({ n3: "n3 Test" });
    expect(cost.figureNames).toEqual({ n3: "n3 Test" });
    // The facts are still counted from the snapshots.
    expect(cost.facts.overtimeShifts).toBe(3);
  });

  it("an offered Cost row carries its changes against the Fairness row; the Fairness row carries null", async () => {
    await seed();
    const rows = await list();
    const by = new Map(rows.map((r) => [r.name, r]));
    expect(by.get("Fairness Optimized")!.changes).toBeNull();
    const cost = by.get("Cost Optimized")!;
    expect(Array.isArray(cost.changes)).toBe(true);
    // The joins add up to the number the card prints.
    expect(cost.changes!.reduce((n, c) => n + c.joins.length, 0)).toBe(
      cost.changedAssignments,
    );
    expect(cost.changes).toEqual([
      {
        shiftId: "mon",
        date: DATES.get("mon")!,
        shiftType: "day",
        shiftName: "Day",
        joins: ["n1 Test"],
        leaves: ["n2 Test"],
      },
      {
        shiftId: "sun",
        date: DATES.get("sun")!,
        shiftType: "day",
        shiftName: "Day",
        joins: ["n2 Test"],
        leaves: ["n1 Test"],
      },
    ]);
  });

  it("a Cost row that is not offered has no comparison, no changes and no dollars; it holds the Fairness pairs", async () => {
    await seed();
    const { db } = await import("@/db");
    const { scenario } = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    const fairStored = db
      .select()
      .from(scenario)
      .where(eq(scenario.id, "sc-fair"))
      .get()!;
    db.update(scenario)
      .set({
        offered: false,
        notOfferedReason: "cost_none_cheaper",
        assignmentSnapshot: fairStored.assignmentSnapshot,
        fairnessFigures: FAIR_FIGURES,
      })
      .where(eq(scenario.id, "sc-cost"))
      .run();
    const cost = (await list()).find((r) => r.name === "Cost Optimized")!;
    expect(cost.notOffered).toBe(true);
    expect(cost.legacy).toBe(false);
    expect(cost.comparison).toBeNull();
    expect(cost.changes).toBeNull();
    expect(cost.costDifferenceFromFairness).toBeNull();
    expect(cost.changedAssignments).toBe(0);
    expect(cost.fairnessAssignments).toBe(6);
  });

  it("returns legacy rows, with no comparison and no changes, for a schedule holding a Balanced row", async () => {
    await seed();
    const rows = await list("sch2");
    expect(rows).toHaveLength(3);
    for (const r of rows) {
      expect(r.legacy, r.name).toBe(true);
      expect(r.comparison, r.name).toBeNull();
      expect(r.changes, r.name).toBeNull();
      expect(r.costDifferenceFromFairness, r.name).toBeNull();
      expect(r.changedAssignments, r.name).toBeNull();
      expect(r.fairnessAssignments, r.name).toBeNull();
      expect(r.fairnessFigures, r.name).toBeNull();
      expect(r.figureNames, r.name).toEqual({});
    }
  });

  it("names a nurse who was removed from the roster as 'A nurse no longer on the roster'", async () => {
    await seed();
    const cost = (await list()).find((r) => r.name === "Cost Optimized")!;
    expect(cost.fairnessFigures!.mostOvertime.staffIds).toContain("gone-nurse");
    expect(cost.figureNames["gone-nurse"]).toBe(
      "A nurse no longer on the roster",
    );
    // A nurse still on the roster is named.
    expect(cost.figureNames.n1).toBe("n1 Test");
  });

  it("carries every field a card reads, on every row", async () => {
    await seed();
    for (const r of await list()) {
      for (const key of [
        "legacy",
        "notOffered",
        "changedAssignments",
        "fairnessAssignments",
        "costDifferenceFromFairness",
        "fairnessFigures",
        "figureNames",
        "facts",
        "changes",
        "comparison",
        "estimatedCost",
        "scheduleCostNow",
        "offered",
        "notOfferedReason",
      ])
        expect(r, `${r.name}: ${key}`).toHaveProperty(key);
    }
  });
});
