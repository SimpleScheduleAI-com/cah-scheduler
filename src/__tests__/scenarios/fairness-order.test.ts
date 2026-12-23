/**
 * The fairness order: the figures per schedule and one comparison.
 *
 *  - fairnessFigures on hand-built rows (populations of each step);
 *  - compareFairness / decidingStep: the order of the six steps.
 */
import { describe, it, expect } from "vitest";
import type { Preferences } from "@/lib/scenarios/preference-misses";
import {
  FAIRNESS_STEPS,
  LEGACY_FAIRNESS_STEPS,
  stepsFor,
  compareFairness,
  decidingStep,
  fairnessFigures,
  stepValue,
  type FairnessFigures,
  type FigureRow,
  type FairnessStep,
  type FigureStaff,
  type WeekendLimitFigures,
  type WeekendRunFigures,
  type WorstOff,
} from "@/lib/scenarios/fairness-order";
import { variantFacts } from "@/lib/scenarios/variant-facts";

// 2026-11-23 is a Monday: 28 and 29 are the weekend, 24 is a Tuesday.
const WEEKDAY = "2026-11-24";
const SATURDAY = "2026-11-28";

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
): FigureStaff => ({
  employmentType,
  weekendExempt,
  ...(preferences === undefined ? {} : { preferences }),
});
const row = (
  staffId: string,
  date = WEEKDAY,
  isOvertime = false,
  shiftType = "day",
): FigureRow => ({ staffId, date, shiftType, isOvertime });
const times = (n: number, make: () => FigureRow): FigureRow[] =>
  Array.from({ length: n }, make);

const none: WorstOff = { count: 0, staffIds: [] };
const figures = (over: Partial<FairnessFigures> = {}): FairnessFigures => ({
  staffOvertime: 0,
  mostOvertime: none,
  mostUnmetPreferences: none,
  unmetPreferences: 0,
  mostWeekendShifts: none,
  regularWeekendShifts: 0,
  ...over,
});
const runs = (
  max: number,
  longest: WorstOff,
  over: string[] = [],
): WeekendRunFigures => ({ max, longest, over });
const worst = (count: number, ...staffIds: string[]): WorstOff => ({
  count,
  staffIds,
});
/** Weekend-limit figures (1.26.0): limit 2 of 4 weekends, nobody over by default. */
const limitFigures = (
  over: Partial<WeekendLimitFigures> = {},
): WeekendLimitFigures => ({
  limit: 2,
  weekends: 4,
  most: none,
  over: [],
  mostOver: 0,
  totalOver: 0,
  singleDays: 0,
  weekendDaysOff: { misses: 0, staffIds: [] },
  ...over,
});

describe("fairnessFigures", () => {
  it("counts staff overtime without agency, and names who has the most", () => {
    const staff = new Map([
      ["A", person("full_time")],
      ["B", person("per_diem")],
      ["Z", person("agency")],
    ]);
    const rows = [
      ...times(3, () => row("A", WEEKDAY, true)),
      row("B", WEEKDAY, true),
      ...times(2, () => row("Z", WEEKDAY, true)),
      row("A", "2026-11-25", false),
    ];
    const f = fairnessFigures(rows, staff);
    expect(f.staffOvertime).toBe(4);
    expect(f.mostOvertime).toEqual({ count: 3, staffIds: ["A"] });
  });

  it("counts an overtime row of an unknown nurse as staff", () => {
    const f = fairnessFigures([row("ghost", WEEKDAY, true)], new Map());
    expect(f.staffOvertime).toBe(1);
    expect(f.mostOvertime).toEqual({ count: 1, staffIds: ["ghost"] });
    expect(f.unmetPreferences).toBe(0);
    expect(f.mostWeekendShifts).toEqual(none);
  });

  it("names every nurse tied for the most, sorted", () => {
    const staff = new Map([
      ["B", person("full_time", false, prefs({ preferredShift: "night" }))],
      ["A", person("part_time", false, prefs({ preferredShift: "night" }))],
      ["C", person("full_time", false, prefs({ preferredShift: "night" }))],
    ]);
    const rows = [
      row("B"),
      row("B", "2026-11-25"),
      row("A"),
      row("A", "2026-11-25"),
      row("C"),
    ];
    const f = fairnessFigures(rows, staff);
    expect(f.mostUnmetPreferences).toEqual({ count: 2, staffIds: ["A", "B"] });
    expect(f.unmetPreferences).toBe(5);
  });

  it("adds the per-nurse unmet preferences up to the total", () => {
    const staff = new Map([
      ["A", person("full_time", false, prefs({ preferredShift: "night" }))],
      ["B", person("agency", false, prefs({ avoidWeekends: true }))],
      [
        "C",
        person(
          "per_diem",
          false,
          prefs({ preferredDaysOff: ["Tuesday"], avoidWeekends: true }),
        ),
      ],
      ["D", person("full_time", false, null)],
    ]);
    const rows = [
      row("A", WEEKDAY),
      row("A", SATURDAY),
      row("B", SATURDAY),
      row("C", WEEKDAY),
      row("C", SATURDAY),
      row("D", SATURDAY),
    ];
    const f = fairnessFigures(rows, staff);
    // A: 2 (day is not night), B: 1, C: 1 (Tuesday) + 1 (Saturday), D: 0.
    expect(f.unmetPreferences).toBe(5);
    expect(f.mostUnmetPreferences).toEqual({ count: 2, staffIds: ["A", "C"] });

    const perNurse = [...staff.keys()].map(
      (id) =>
        fairnessFigures(
          rows.filter((r) => r.staffId === id),
          staff,
        ).unmetPreferences,
    );
    expect(perNurse.reduce((a, b) => a + b, 0)).toBe(f.unmetPreferences);

    const shiftInfo = new Map(
      rows.map((r, i) => [`s${i}`, { date: r.date, shiftType: r.shiftType }]),
    );
    const facts = variantFacts(
      rows.map((r, i) => ({
        shiftId: `s${i}`,
        staffId: r.staffId,
        isOvertime: r.isOvertime,
      })),
      shiftInfo,
      staff,
    );
    expect(f.unmetPreferences).toBe(facts.preferencesNotMet);
  });

  it("counts weekends only for regular, non-exempt staff", () => {
    const staff = new Map([
      ["A", person("full_time")],
      ["P", person("per_diem")],
      ["X", person("full_time", true)],
    ]);
    const rows = [
      row("A", SATURDAY),
      row("A", "2026-11-29"),
      row("A", WEEKDAY),
      ...times(4, () => row("P", SATURDAY)),
      ...times(2, () => row("X", SATURDAY)),
    ];
    const f = fairnessFigures(rows, staff);
    expect(f.regularWeekendShifts).toBe(2);
    expect(f.mostWeekendShifts).toEqual({ count: 2, staffIds: ["A"] });
  });

  it("gives zeros and no names for an empty schedule and for one with no regular staff", () => {
    expect(fairnessFigures([], new Map())).toEqual(figures());
    const staff = new Map([
      ["P", person("per_diem")],
      ["Z", person("agency")],
    ]);
    const f = fairnessFigures([row("P", SATURDAY), row("Z", SATURDAY)], staff);
    expect(f.mostWeekendShifts).toEqual(none);
    expect(f.regularWeekendShifts).toBe(0);
    expect(f.staffOvertime).toBe(0);
  });
});

describe("fairnessFigures: weekends in a row", () => {
  // Saturdays 2026-11-28, 12-05, 12-12, 12-19; 11-22 is the Sunday before.
  const sat = ["2026-11-28", "2026-12-05", "2026-12-12", "2026-12-19"];
  const opts = { maxConsecutiveWeekends: 2 };

  it("gives the longest run among regular staff, who has it and who is over the maximum", () => {
    const staff = new Map([
      ["a", person()],
      ["b", person()],
      ["prn", person("per_diem")],
    ]);
    const rows = [
      ...sat.slice(0, 3).map((d) => row("a", d)),
      ...[sat[0], sat[2]].map((d) => row("b", d)),
      ...sat.map((d) => row("prn", d)),
    ];
    expect(fairnessFigures(rows, staff, opts).weekendRuns).toEqual({
      max: 2,
      longest: worst(3, "a"),
      over: ["a"],
    });
  });

  it("counts a weekend worked outside the schedule, for a run that holds one of its own", () => {
    const staff = new Map([
      ["a", person()],
      ["c", person()],
    ]);
    const rows = [row("a", sat[0]), row("a", sat[1])];
    const outside = [
      { staffId: "a", date: "2026-11-22" }, // the Sunday before
      { staffId: "c", date: "2026-11-21" }, // c has no weekend here: not counted
    ];
    expect(
      fairnessFigures(rows, staff, { ...opts, outside }).weekendRuns,
    ).toEqual({ max: 2, longest: worst(3, "a"), over: ["a"] });
  });

  it("has no run figures when the caller gives no maximum (as figures stored before 1.24.0)", () => {
    const staff = new Map([["a", person()]]);
    expect(fairnessFigures([row("a", sat[0])], staff).weekendRuns).toBe(
      undefined,
    );
  });

  it("names nobody for a schedule without weekends", () => {
    const staff = new Map([["a", person()]]);
    expect(fairnessFigures([row("a")], staff, opts).weekendRuns).toEqual({
      max: 2,
      longest: none,
      over: [],
    });
  });
});

describe("fairnessFigures: earlier schedules (1.34.0)", () => {
  // The schedule starts Monday 2026-11-23; 11-14 and 11-21 are the Saturdays before.
  const history = {
    before: "2026-11-23",
    from: "2026-05-25",
    schedules: [{ name: "October", unit: "ICU", posted: true }],
  };
  const staff = new Map([["a", person()]]);
  const outside = [
    { staffId: "a", date: "2026-11-14" },
    { staffId: "a", date: "2026-11-21" },
  ];
  const measure = (rows: FigureRow[], out = outside) =>
    fairnessFigures(rows, staff, {
      maxConsecutiveWeekends: 2,
      outside: out,
      history,
    });

  it("carries which schedules were read, and says when a run over the maximum holds an earlier weekend", () => {
    const f = measure([row("a", SATURDAY)]);
    expect(f.history).toEqual(history);
    expect(f.weekendRuns).toEqual({
      max: 2,
      longest: worst(3, "a"),
      over: ["a"],
      countsEarlier: true,
    });
  });

  it("does not say so for a run inside the schedule, nor when nobody is over", () => {
    const inside = [SATURDAY, "2026-12-05", "2026-12-12"].map((d) =>
      row("a", d),
    );
    expect(measure(inside, []).weekendRuns!.countsEarlier).toBeUndefined();
    expect(measure([row("a", SATURDAY)], outside.slice(1)).weekendRuns).toEqual(
      { max: 2, longest: worst(2, "a"), over: [] },
    );
  });

  it("which schedules were read is not a step of the order", () => {
    const f = measure([row("a", SATURDAY)]);
    const { history: _, ...without } = f;
    expect(compareFairness(f, without)).toBe(0);
    expect(decidingStep(f, without)).toBeNull();
  });
});

describe("compareFairness: weekends in a row", () => {
  it("lets runs over the maximum decide between builds equal on overtime and preferences", () => {
    // a: nobody over 2, but more weekend shifts; b: one run of 3.
    const a = figures({
      weekendRuns: runs(2, worst(2, "x")),
      mostWeekendShifts: worst(6, "x"),
      regularWeekendShifts: 60,
    });
    const b = figures({
      weekendRuns: runs(2, worst(3, "y"), ["y"]),
      mostWeekendShifts: worst(4, "y"),
      regularWeekendShifts: 50,
    });
    expect(compareFairness(a, b)).toBeLessThan(0);
    expect(decidingStep(a, b)).toBe("longestWeekendRunOver");
    // The same longest run: the number of staff over decides.
    const c = figures({ weekendRuns: runs(2, worst(3, "y"), ["y", "z"]) });
    expect(compareFairness(b, c)).toBeLessThan(0);
    expect(decidingStep(b, c)).toBe("staffOverWeekendRuns");
  });

  it("never puts runs ahead of preferences", () => {
    const a = figures({
      mostUnmetPreferences: worst(3, "x"),
      unmetPreferences: 10,
      weekendRuns: runs(2, worst(5, "x"), ["x", "y", "z"]),
    });
    const b = figures({
      mostUnmetPreferences: worst(3, "x"),
      unmetPreferences: 11,
      weekendRuns: runs(2, worst(2, "x")),
    });
    expect(compareFairness(a, b)).toBeLessThan(0);
    expect(decidingStep(a, b)).toBe("unmetPreferences");
  });

  it("counts only the part of a run over the maximum: 1 and 2 in a row with a maximum of 2 are equal", () => {
    const a = figures({
      weekendRuns: runs(2, worst(1, "x")),
      weekendLimit: limitFigures({ totalOver: 2, mostOver: 1 }),
    });
    const b = figures({
      weekendRuns: runs(2, worst(2, "x")),
      weekendLimit: limitFigures({ totalOver: 1, mostOver: 1 }),
    });
    expect(decidingStep(a, b)).toBe("weekendsOverLimit");
  });

  it("reads figures stored before 1.24.0 (no run figures) as nobody over", () => {
    expect(
      compareFairness(
        figures(),
        figures({ weekendRuns: runs(2, worst(2, "x")) }),
      ),
    ).toBe(0);
  });
});

describe("compareFairness", () => {
  it("lets one staff overtime shift outweigh any number of unmet preferences", () => {
    const fewerOvertime = figures({
      staffOvertime: 1,
      mostOvertime: worst(1, "A"),
      unmetPreferences: 500,
      mostUnmetPreferences: worst(50, "A"),
    });
    const moreOvertime = figures({
      staffOvertime: 2,
      mostOvertime: worst(1, "A"),
    });
    expect(compareFairness(fewerOvertime, moreOvertime)).toBeLessThan(0);
    expect(compareFairness(moreOvertime, fewerOvertime)).toBeGreaterThan(0);
  });

  it("decides by the most on one nurse before the total, within overtime and within preferences", () => {
    const spreadOut = figures({
      staffOvertime: 6,
      mostOvertime: worst(1, "A", "B"),
    });
    const piledUp = figures({
      staffOvertime: 4,
      mostOvertime: worst(4, "A"),
    });
    // Same staff overtime is needed for the step-2 test: equalise step 1.
    const piledUpSameTotal = { ...piledUp, staffOvertime: 6 };
    expect(compareFairness(spreadOut, piledUpSameTotal)).toBeLessThan(0);
    // With step 1 different, the lower total still wins.
    expect(compareFairness(piledUp, spreadOut)).toBeLessThan(0);

    const fewTotal = figures({
      unmetPreferences: 3,
      mostUnmetPreferences: worst(3, "A"),
    });
    const manyTotal = figures({
      unmetPreferences: 9,
      mostUnmetPreferences: worst(1, "A"),
    });
    expect(compareFairness(manyTotal, fewTotal)).toBeLessThan(0);
    const sameMost = figures({
      unmetPreferences: 9,
      mostUnmetPreferences: worst(3, "B"),
    });
    expect(compareFairness(fewTotal, sameMost)).toBeLessThan(0);
  });

  it("puts weekends after preferences", () => {
    // The Angela Torres case: most weekend 9 vs 6, most unmet 4 vs 5.
    const a = figures({
      mostUnmetPreferences: worst(4, "angela"),
      unmetPreferences: 4,
      mostWeekendShifts: worst(9, "angela"),
      regularWeekendShifts: 9,
    });
    const b = figures({
      mostUnmetPreferences: worst(5, "angela"),
      unmetPreferences: 5,
      mostWeekendShifts: worst(6, "angela"),
      regularWeekendShifts: 6,
    });
    expect(compareFairness(a, b)).toBeLessThan(0);
    expect(decidingStep(a, b)).toBe("mostUnmetPreferences");
  });

  it("is 0 for equal figures whoever is named", () => {
    const a = figures({
      staffOvertime: 3,
      mostOvertime: worst(2, "A"),
      mostWeekendShifts: worst(4, "A", "B"),
    });
    const b = figures({
      staffOvertime: 3,
      mostOvertime: worst(2, "Q"),
      mostWeekendShifts: worst(4, "C"),
    });
    expect(compareFairness(a, b)).toBe(0);
    expect(decidingStep(a, b)).toBeNull();
  });

  it("is antisymmetric and transitive over 200 random figure sets", () => {
    // mulberry32: a small seeded generator, so the test is deterministic.
    let seed = 12345;
    const next = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const int = (max: number) => Math.floor(next() * (max + 1));
    const random = (): FairnessFigures =>
      figures({
        staffOvertime: int(2),
        mostOvertime: worst(int(2)),
        mostUnmetPreferences: worst(int(2)),
        unmetPreferences: int(2),
        mostWeekendShifts: worst(int(2)),
        regularWeekendShifts: int(2),
        ...(int(1) === 1
          ? {
              weekendRuns: runs(
                2,
                worst(int(4)),
                Array.from({ length: int(2) }, (_, i) => `n${i}`),
              ),
            }
          : {}),
      });
    const sets = Array.from({ length: 200 }, random);
    // + 0 turns -0 into 0, so a tie reads the same both ways round.
    const sign = (n: number) => Math.sign(n) + 0;
    for (let i = 0; i < sets.length; i++) {
      const a = sets[i];
      const b = sets[(i * 7 + 3) % sets.length];
      const c = sets[(i * 13 + 5) % sets.length];
      expect(sign(compareFairness(a, b))).toBe(sign(-compareFairness(b, a)));
      if (compareFairness(a, b) <= 0 && compareFairness(b, c) <= 0)
        expect(compareFairness(a, c)).toBeLessThanOrEqual(0);
    }
    // Exhaustive over a small grid as well, so transitivity is really tested.
    const grid = sets.slice(0, 40);
    for (const a of grid)
      for (const b of grid)
        for (const c of grid)
          if (compareFairness(a, b) < 0 && compareFairness(b, c) < 0)
            expect(compareFairness(a, c)).toBeLessThan(0);
  });
});

describe("figures stored before 1.26.0 (no weekend-limit figures)", () => {
  it("are compared on the weekend shifts, the order they were stored under", () => {
    const old = figures({ mostWeekendShifts: worst(6, "A") });
    const older = figures({ mostWeekendShifts: worst(7, "A") });
    expect(stepsFor(old, older)).toEqual(LEGACY_FAIRNESS_STEPS);
    expect(decidingStep(old, older)).toBe("mostWeekendShifts");
    expect(compareFairness(old, older)).toBeLessThan(0);
    // One side new, one side old: the older order, on what both have.
    const now = figures({
      mostWeekendShifts: worst(7, "A"),
      weekendLimit: limitFigures({ mostOver: 3, totalOver: 3 }),
    });
    expect(decidingStep(old, now)).toBe("mostWeekendShifts");
    // Both new: weekend shifts no longer decide.
    const a = figures({
      mostWeekendShifts: worst(9, "A"),
      weekendLimit: limitFigures(),
    });
    const b = figures({
      mostWeekendShifts: worst(2, "A"),
      weekendLimit: limitFigures({ mostOver: 1, totalOver: 1 }),
    });
    // Without the six-month gap (1.35.0): its step is left out.
    expect(stepsFor(a, b)).toEqual(
      FAIRNESS_STEPS.filter((s) => s !== "widestWeekendGap"),
    );
    expect(decidingStep(a, b)).toBe("mostWeekendsOverLimit");
    expect(compareFairness(a, b)).toBeLessThan(0);
  });
});

/** Weekend figures with a six-month gap (1.35.0). */
const gap = (widestGap: number): Partial<FairnessFigures> => ({
  weekendLimit: limitFigures(),
  weekendShare: {
    weekends: 4,
    fewest: 1,
    most: 2,
    low: [],
    sixMonths: { fewest: 3, most: 7, widestGap },
  },
});

describe("the widest gap in weekends over six months (1.35.0)", () => {
  it("comes after weekends over the limit and before single-day weekends", () => {
    const wide = figures(gap(3));
    const narrow = figures({
      ...gap(2),
      weekendLimit: limitFigures({ singleDays: 9 }),
    });
    expect(decidingStep(narrow, wide)).toBe("widestWeekendGap");
    expect(compareFairness(narrow, wide)).toBeLessThan(0);
    const overLimit = figures({
      ...gap(0),
      weekendLimit: limitFigures({ mostOver: 1, totalOver: 1 }),
    });
    expect(compareFairness(wide, overLimit)).toBeLessThan(0);
  });

  it("is not compared unless both options have it: options stored before keep their steps", () => {
    const stored = figures({ weekendLimit: limitFigures({ singleDays: 1 }) });
    const now = figures(gap(4));
    expect(stepsFor(stored, now)).not.toContain("widestWeekendGap");
    expect(decidingStep(stored, now)).toBe("singleDayWeekends");
  });
});

describe("decidingStep", () => {
  it("returns the first differing step, and null when all are equal", () => {
    expect(decidingStep(figures(), figures())).toBeNull();
    // For each step, two figure sets that differ on that step by 1 and on no
    // earlier one.
    const pairs: Record<
      (typeof FAIRNESS_STEPS)[number],
      [Partial<FairnessFigures>, Partial<FairnessFigures>]
    > = {
      staffOvertime: [{}, { staffOvertime: 1 }],
      mostOvertime: [{}, { mostOvertime: worst(1, "A") }],
      mostUnmetPreferences: [{}, { mostUnmetPreferences: worst(1, "A") }],
      unmetPreferences: [{}, { unmetPreferences: 1 }],
      longestWeekendRunOver: [
        { weekendRuns: runs(2, worst(2, "A")) },
        { weekendRuns: runs(2, worst(3, "A"), ["A"]) },
      ],
      staffOverWeekendRuns: [
        { weekendRuns: runs(2, worst(3, "A"), ["A"]) },
        { weekendRuns: runs(2, worst(3, "A"), ["A", "B"]) },
      ],
      mostWeekendsOverLimit: [
        { weekendLimit: limitFigures() },
        { weekendLimit: limitFigures({ mostOver: 1, totalOver: 1 }) },
      ],
      weekendsOverLimit: [
        { weekendLimit: limitFigures({ mostOver: 1, totalOver: 1 }) },
        { weekendLimit: limitFigures({ mostOver: 1, totalOver: 2 }) },
      ],
      widestWeekendGap: [gap(1), gap(2)],
      singleDayWeekends: [
        { weekendLimit: limitFigures() },
        { weekendLimit: limitFigures({ singleDays: 1 }) },
      ],
      weekendDaysOffNotMet: [
        { weekendLimit: limitFigures() },
        {
          weekendLimit: limitFigures({
            weekendDaysOff: { misses: 1, staffIds: ["A"] },
          }),
        },
      ],
    };
    FAIRNESS_STEPS.forEach((step, i) => {
      const from = figures(pairs[step][0]);
      const changed = figures(pairs[step][1]);
      expect(stepValue(changed, step) - stepValue(from, step)).toBe(1);
      expect(decidingStep(from, changed)).toBe(step);
      // A later step differing as well does not change the answer.
      if (i < FAIRNESS_STEPS.length - 1)
        expect(
          decidingStep(from, {
            ...changed,
            weekendLimit: {
              ...(changed.weekendLimit ?? limitFigures()),
              weekendDaysOff: { misses: 5, staffIds: ["Z"] },
            },
          }),
        ).toBe(step);
    });
  });
});
