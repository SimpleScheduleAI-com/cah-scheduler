/**
 * The facts of a stored variant and how they differ from Balanced.
 *
 *  - pure: variantFacts and compareWithBalanced on hand-built snapshots;
 *  - the list route on a small scratch database: `facts` on every row,
 *    `comparison` only on an offered variant, nothing existing changed;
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
import {
  preferenceChecks,
  type Preferences,
} from "@/lib/scenarios/preference-misses";
import {
  compareWithBalanced,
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

const noFairness = { balanced: null, variant: null };

describe("scorePercent: the percentage the score bars show", () => {
  it("is the whole percent of 1 minus the score, null for a missing score", () => {
    expect(scorePercent(0.14)).toBe(86);
    expect(scorePercent(0.1)).toBe(90);
    expect(scorePercent(0)).toBe(100);
    expect(scorePercent(1)).toBe(0);
    expect(scorePercent(null)).toBeNull();
  });
});

describe("compareWithBalanced", () => {
  const facts = (over: Partial<VariantFacts> = {}): VariantFacts => ({
    overtimeShifts: 10,
    agencyShifts: 2,
    floatShifts: 5,
    weekendSpread: { fewest: 1, most: 4 },
    weekendByStaff: { a: 1, b: 4, c: 2 },
    preferencesNotMet: null,
    ...over,
  });

  it("preferencesNotMet is the variant minus Balanced, null when either side is null", () => {
    expect(
      compareWithBalanced(
        facts({ preferencesNotMet: 3 }),
        facts({ preferencesNotMet: 8 }),
        null,
        noFairness,
      ).preferencesNotMet,
    ).toBe(-5);
    expect(
      compareWithBalanced(
        facts({ preferencesNotMet: 8 }),
        facts({ preferencesNotMet: 3 }),
        null,
        noFairness,
      ).preferencesNotMet,
    ).toBe(5);
    expect(
      compareWithBalanced(
        facts({ preferencesNotMet: null }),
        facts({ preferencesNotMet: 3 }),
        null,
        noFairness,
      ).preferencesNotMet,
    ).toBeNull();
    expect(
      compareWithBalanced(
        facts({ preferencesNotMet: 3 }),
        facts({ preferencesNotMet: null }),
        null,
        noFairness,
      ).preferencesNotMet,
    ).toBeNull();
  });

  it("fewer is negative, more is positive, dollars are carried", () => {
    const c = compareWithBalanced(
      facts({ overtimeShifts: 4, agencyShifts: 3, floatShifts: 5 }),
      facts(),
      -1240,
      noFairness,
    );
    expect(c.overtimeShifts).toBe(-6);
    expect(c.agencyShifts).toBe(1);
    expect(c.floatShifts).toBe(0);
    expect(c.dollars).toBe(-1240);
    expect(c.weekendStaffChanged).toBe(0);
  });

  it("weekendStaffChanged counts regular staff whose weekend count differs, a missing nurse as 0", () => {
    const c = compareWithBalanced(
      facts({ weekendByStaff: { a: 4, b: 1, c: 2, d: 1 } }),
      facts({ weekendByStaff: { a: 1, b: 4, c: 2, e: 0 } }),
      null,
      noFairness,
    );
    // a and b differ, c is the same, d is 1 vs missing (0), e is missing vs 0.
    expect(c.weekendStaffChanged).toBe(3);
  });

  it("weekend shifts can move between people with the ends unchanged: spread null, people changed, spread still carried", () => {
    const c = compareWithBalanced(
      facts({ weekendByStaff: { a: 4, b: 1, c: 2 } }),
      facts(),
      null,
      noFairness,
    );
    expect(c.weekendSpread).toBeNull();
    expect(c.weekendStaffChanged).toBe(2);
    expect(c.weekendSpreadStill).toEqual({ fewest: 1, most: 4 });
  });

  it("floatShifts is null when either side is null", () => {
    expect(
      compareWithBalanced(
        facts({ floatShifts: null }),
        facts(),
        null,
        noFairness,
      ).floatShifts,
    ).toBeNull();
    expect(
      compareWithBalanced(
        facts(),
        facts({ floatShifts: null }),
        null,
        noFairness,
      ).floatShifts,
    ).toBeNull();
  });

  it("weekend spread is null when equal or unknown, else from Balanced to the variant", () => {
    expect(
      compareWithBalanced(facts(), facts(), null, noFairness).weekendSpread,
    ).toBeNull();
    expect(
      compareWithBalanced(
        facts({ weekendSpread: null }),
        facts(),
        null,
        noFairness,
      ).weekendSpread,
    ).toBeNull();
    expect(
      compareWithBalanced(
        facts(),
        facts({ weekendSpread: null }),
        null,
        noFairness,
      ).weekendSpread,
    ).toBeNull();
    expect(
      compareWithBalanced(
        facts({ weekendSpread: { fewest: 2, most: 3 } }),
        facts(),
        null,
        noFairness,
      ).weekendSpread,
    ).toEqual({ from: { fewest: 1, most: 4 }, to: { fewest: 2, most: 3 } });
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
  sameAsBalanced: boolean;
  costDifferenceFromBalanced: number | null;
  facts: VariantFacts;
  changedAssignments: number | null;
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
    overtimeShifts: number;
    agencyShifts: number;
    floatShifts: number | null;
    weekendSpread: unknown;
  } | null;
}

/**
 * One schedule, 6 shifts (Mon..Sun-ish, a "gone" shift id is NOT inserted),
 * nurses n1 (full time), n2 (agency), n3 (full time, weekend-exempt), and three
 * scenarios: Balanced, Fairness Optimized (same scores: not offered) and Cost
 * Optimized (better cost score, fewer overtime shifts: offered).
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
  db.insert(schema.schedule)
    .values({
      id: "sch1",
      name: "Test",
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
      })
      .run();
  nurse("n1", "full_time", false);
  nurse("n2", "agency", false);
  nurse("n3", "full_time", true);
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
  const balancedRows = [
    pair("mon", "n1", true),
    pair("tue", "n1", true),
    pair("sat", "n1", true),
    pair("sun", "n2"),
    pair("mon", "n3"),
    pair("gone", "n1", true), // the shift no longer exists
  ];
  const costRows = [
    pair("mon", "n2"),
    pair("tue", "n1"),
    pair("sat", "n1"),
    pair("sun", "n1"),
    pair("mon", "n3"),
  ];
  db.insert(schema.scenario)
    .values([
      {
        id: "sc-bal",
        scheduleId: "sch1",
        name: "Balanced",
        fairnessScore: 0.4,
        costScore: 0.5,
        assignmentSnapshot: balancedRows,
      },
      {
        id: "sc-fair",
        scheduleId: "sch1",
        name: "Fairness Optimized",
        fairnessScore: 0.4,
        costScore: 0.5,
        assignmentSnapshot: balancedRows,
      },
      {
        id: "sc-cost",
        scheduleId: "sch1",
        name: "Cost Optimized",
        fairnessScore: 0.4,
        costScore: 0.3,
        assignmentSnapshot: costRows,
      },
    ])
    .run();
}

async function list(): Promise<RouteRow[]> {
  const route = await import("@/app/api/scenarios/route");
  const res = await route.GET(
    new Request("http://localhost/api/scenarios?scheduleId=sch1"),
  );
  expect(res.status).toBe(200);
  return (await res.json()) as RouteRow[];
}

describe("the list route carries facts and comparison", () => {
  it("Balanced and a not-offered variant have comparison null; an offered one has the comparison", async () => {
    await seed();
    const rows = await list();
    const by = new Map(rows.map((r) => [r.name, r]));
    const bal = by.get("Balanced")!;
    const fair = by.get("Fairness Optimized")!;
    const cost = by.get("Cost Optimized")!;

    // Balanced: the unknown-shift row is left out; no isFloat stored.
    expect(bal.facts).toEqual({
      overtimeShifts: 3,
      agencyShifts: 1,
      floatShifts: null,
      weekendSpread: { fewest: 1, most: 1 },
      weekendByStaff: { n1: 1 },
      // n1's three known rows are day shifts she did not ask for.
      preferencesNotMet: 3,
    });
    expect(bal.comparison).toBeNull();

    // Same schedule stored again: not offered, no comparison, same facts.
    expect(fair.sameAsBalanced).toBe(true);
    expect(fair.comparison).toBeNull();
    expect(fair.facts).toEqual(bal.facts);

    // The offered Cost variant: 3 fewer overtime, same agency, n1 (the only
    // regular, non-exempt nurse) holds 2 weekend shifts instead of 1.
    expect(cost.sameAsBalanced).toBe(false);
    expect(cost.facts).toEqual({
      overtimeShifts: 0,
      agencyShifts: 1,
      floatShifts: null,
      weekendSpread: { fewest: 2, most: 2 },
      weekendByStaff: { n1: 2 },
      preferencesNotMet: 3,
    });
    expect(cost.comparison).toEqual({
      dollars: cost.costDifferenceFromBalanced,
      overtimeShifts: -3,
      agencyShifts: 0,
      floatShifts: null,
      weekendSpread: {
        from: { fewest: 1, most: 1 },
        to: { fewest: 2, most: 2 },
      },
      // Both stored fairness scores are 0.4 in the seed.
      weekendFairness: { from: 60, to: 60 },
      weekendStaffChanged: 1,
      weekendSpreadStill: null,
      preferencesNotMet: 0,
    });
    console.log(
      `route sample, Balanced:\n${JSON.stringify({ facts: bal.facts, comparison: bal.comparison }, null, 2)}\nCost Optimized (offered):\n${JSON.stringify({ facts: cost.facts, comparison: cost.comparison }, null, 2)}`,
    );
  });

  it("an offered variant carries its changes, Balanced and a not-offered variant carry null", async () => {
    await seed();
    const rows = await list();
    const by = new Map(rows.map((r) => [r.name, r]));
    expect(by.get("Balanced")!.changes).toBeNull();
    expect(by.get("Fairness Optimized")!.changes).toBeNull();
    const cost = by.get("Cost Optimized")!;
    expect(Array.isArray(cost.changes)).toBe(true);
    // The joins add up to the number the card prints.
    expect(cost.changes!.reduce((n, c) => n + c.joins.length, 0)).toBe(
      cost.changedAssignments,
    );
    expect(cost.changedAssignments).toBe(2);
    expect(cost.changes).toEqual([
      {
        shiftId: "mon",
        date: DATES.get("mon")!,
        shiftType: "day",
        shiftName: "Day",
        joins: ["n2 Test"],
        leaves: ["n1 Test"],
      },
      {
        shiftId: "sun",
        date: DATES.get("sun")!,
        shiftType: "day",
        shiftName: "Day",
        joins: ["n1 Test"],
        leaves: ["n2 Test"],
      },
    ]);
    console.log(
      `route sample, changes:\n${JSON.stringify(cost.changes, null, 2)}`,
    );
  });

  it("existing fields are unchanged", async () => {
    await seed();
    const rows = await list();
    for (const r of rows) {
      expect(r).toHaveProperty("estimatedCost");
      expect(r).toHaveProperty("scheduleCostNow");
      expect(r).toHaveProperty("changedAssignments");
      expect(r).toHaveProperty("balancedAssignments");
      expect(r).toHaveProperty("costDifferenceFromBalanced");
    }
  });
});

describe("compareWithBalanced: weekend fairness", () => {
  const facts = (): VariantFacts => ({
    overtimeShifts: 0,
    agencyShifts: 0,
    floatShifts: null,
    weekendSpread: { fewest: 1, most: 4 },
    weekendByStaff: {},
    preferencesNotMet: null,
  });

  it("carries Balanced's and the variant's weekend fairness in whole percent, the number the bar shows", () => {
    expect(
      compareWithBalanced(facts(), facts(), null, {
        balanced: 0.14,
        variant: 0.1,
      }).weekendFairness,
    ).toEqual({ from: 86, to: 90 });
  });

  it("is null when either stored score is null", () => {
    for (const fairness of [
      { balanced: null, variant: 0.1 },
      { balanced: 0.14, variant: null },
      { balanced: null, variant: null },
    ])
      expect(
        compareWithBalanced(facts(), facts(), null, fairness).weekendFairness,
      ).toBeNull();
  });
});
