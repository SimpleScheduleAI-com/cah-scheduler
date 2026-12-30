/**
 * The option cards in two parts: at most six short lines that are always read,
 * and "More detail" with headings and one nurse per row. Nothing a card said
 * before may be lost: every figure is in one of the two.
 */
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ScenariosPage from "@/app/scenarios/page";
import {
  DETAIL_ROWS_SHOWN,
  DetailRows,
  OptionDetail,
} from "@/components/scenarios/option-detail";
import { Card } from "@/components/ui/card";
import { estimatedCostLine } from "@/lib/cost/format";
import type { FairnessFigures } from "@/lib/scenarios/fairness-order";
import type {
  VariantComparison,
  VariantFacts,
} from "@/lib/scenarios/variant-facts";
import { PREFERENCES } from "@/lib/schedules/preference-flags";
import {
  WHY_NO_PER_DIEM_SHIFT,
  agencyLine,
  alsoWorseRows,
  finalFillFolded,
  historyLine,
  holidayShareWords,
  laterSchedulesLine,
  lessFairLine,
  lessFairRows,
  optionDetail,
  overtimeLine,
  perDiemLine,
  preferencesLine,
  weekendDaysOffFolded,
  weekendHandOffFolded,
  weekendKeptWithAgencyLine,
  weekendLimitLine,
  weekendShareWords,
  weekendSummaryLine,
  weekendsInARow,
  weekendRunsLine,
} from "@/lib/scenarios/variant-wording";
import { act, elementsIn, mount, open, textOf } from "../helpers/page-harness";

vi.mock("@/components/ui/toast", () => ({
  useToast: () => ({ addToast: () => {} }),
}));
vi.mock("@/lib/onboarding/use-onboarding", () => ({
  useOnboarding: () => ({ practice: null, guide: null }),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  usePathname: () => "/scenarios",
  useSearchParams: () => new URLSearchParams("scheduleId=ms"),
}));

const NAMES: Record<string, string> = {
  marcus: "Marcus Reyes",
  angela: "Angela Torres",
  laura: "Laura Peterson",
  sofia: "Sofia Bennett",
  brian: "Brian Sanders",
  emily: "Emily Cooper",
  james: "James Wilson",
  denise: "Denise Walker",
  kevin: "Kevin Turner",
  tiffany: "Tiffany Ross",
};

type Limit = NonNullable<FairnessFigures["weekendLimit"]>;
type Runs = NonNullable<FairnessFigures["weekendRuns"]>;
const limit = (over: Partial<Limit> = {}): Limit => ({
  limit: 4,
  weekends: 8,
  most: { count: 4, staffIds: ["marcus"] },
  over: [],
  mostOver: 0,
  totalOver: 0,
  singleDays: 3,
  singleDaysOwnWish: 10,
  weekendDaysOff: {
    misses: 16,
    staffIds: ["a", "b", "c", "d", "e", "f", "g"],
  },
  ...over,
});
const runs = (over: Partial<Runs> = {}): Runs => ({
  max: 2,
  longest: { count: 2, staffIds: ["marcus"] },
  over: [],
  ...over,
});

const low = (staffId: string, worked: number, leaveWeekends = 0) => ({
  staffId,
  worked,
  fairNumber: 6,
  leaveWeekends,
  ofWeekends: 26,
  weekendDaysOff: [],
});
const lowHoliday = (staffId: string) => ({
  staffId,
  worked: 0,
  fairNumber: 0.8,
  onLeave: [],
});
const seen = (name: string, unit: string, posted = false) => ({
  id: name,
  name,
  unit,
  posted,
});

const RICH = {
  staffOvertime: 4,
  mostOvertime: { count: 2, staffIds: ["marcus", "angela"] },
  mostUnmetPreferences: { count: 0, staffIds: [] },
  unmetPreferences: 0,
  mostWeekendShifts: { count: 8, staffIds: ["marcus"] },
  regularWeekendShifts: 90,
  weekendRuns: runs(),
  weekendLimit: limit({
    handedOff: { perDiem: 2, staff: 0, agency: 5, traded: 1 },
    keptWithAgency: { limit: 9, run: 0 },
  }),
  weekendShare: {
    weekends: 8,
    fewest: 2,
    most: 4,
    low: [
      low("marcus", 4, 12),
      low("angela", 5),
      low("laura", 5),
      low("sofia", 5),
    ],
    outside: [{ staffId: "emily", why: "exempt" }],
    sixMonths: { fewest: 3, most: 6, widestGap: 2 },
    high: [{ staffId: "brian", worked: 6, fairNumber: 3.7, here: 0 }],
  },
  holidayShare: {
    fewest: 0,
    most: 2,
    low: ["james", "denise", "kevin"].map(lowHoliday),
    high: [{ staffId: "tiffany", worked: 2, fairNumber: 0.8, here: 0 }],
  },
  finalFill: { gaveUpPlace: 11, keptExtra: 13 },
  history: {
    before: "2027-02-01",
    from: "2026-08-03",
    schedules: [
      seen("ICU- Jan '27", "ICU"),
      seen("MedSurg- Jan '27", "Med-Surg", true),
    ],
    later: [seen("Apr '27", "Med-Surg")],
  },
} as unknown as FairnessFigures;

const FACTS: VariantFacts = {
  overtimeShifts: 4,
  agencyShifts: 6,
  floatShifts: 0,
  weekendSpread: { fewest: 2, most: 8 },
  weekendByStaff: {},
  preferencesNotMet: 0,
};
const PER_DIEM_WEEKENDS =
  "Natalie Price (per diem) works 5 weekends in a row, Jan 23 to Feb 21. These are days the nurse offered; the app does not limit a per-diem nurse's weekends.";
const INTO_NEXT =
  'With the schedule that follows ("Apr"), 1 regular nurse works more than 2 weekends in a row: Angela Torres.';

/** What is read on the screen, tags as breaks. */
const words = (node: ReactNode) =>
  renderToStaticMarkup(node)
    .replace(/<[^>]+>/g, "\n")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\n+/g, "\n")
    .trim();

describe("the one line on weekends", () => {
  const line = (l: Partial<Limit>, r: Partial<Runs>, goesOn = false) =>
    weekendSummaryLine(
      { weekendLimit: limit(l), weekendRuns: runs(r) },
      NAMES,
      goesOn,
    );
  const denise = { count: 5, staffIds: ["denise"] };

  it("nobody over either", () => {
    expect(line({}, {})).toBe(
      "Weekends: no regular nurse over 4 of 8, none over 2 in a row",
    );
  });

  it("a run that goes on into the next schedule: only this one is claimed", () => {
    expect(line({}, {}, true)).toBe(
      "Weekends: no regular nurse over 4 of 8, none over 2 in a row inside this schedule",
    );
  });

  it("one over the limit, two with a run", () => {
    expect(
      line(
        { over: ["denise"], most: denise },
        { over: ["denise", "marcus"], longest: denise },
      ),
    ).toBe(
      "Weekends: 1 regular nurse over 4 of 8 (Denise Walker, 5) · 2 over 2 in a row (longest 5: Denise Walker)",
    );
  });

  it("only one of the two", () => {
    expect(line({ over: ["denise"], most: denise }, {})).toBe(
      "Weekends: 1 regular nurse over 4 of 8 (Denise Walker, 5) · none over 2 in a row",
    );
    expect(line({}, { over: ["denise"], longest: denise })).toBe(
      "Weekends: no regular nurse over 4 of 8 · 1 over 2 in a row (longest 5: Denise Walker)",
    );
  });

  it("several over: the most is said as such, a tie as how many, a nurse who is gone as gone", () => {
    const over = ["a", "b", "c"];
    expect(line({ over, most: denise }, {})).toContain(
      "3 regular nurses over 4 of 8 (most: 5, Denise Walker)",
    );
    expect(
      line({ over, most: { count: 5, staffIds: ["a", "b"] } }, {}),
    ).toContain("(most: 5, 2 nurses)");
    expect(
      line({ over: ["x"], most: { count: 5, staffIds: ["x"] } }, {}),
    ).toContain("(A nurse no longer on the roster, 5)");
  });

  it("older options: what is known; nothing known: no line", () => {
    expect(weekendSummaryLine({ weekendRuns: runs() }, NAMES)).toBe(
      "Weekends: no regular nurse over 2 in a row",
    );
    expect(weekendSummaryLine({ weekendLimit: limit() }, NAMES)).toBe(
      "Weekends: no regular nurse over 4 of 8",
    );
    expect(weekendSummaryLine({}, NAMES)).toBeNull();
  });
});

describe("the per-diem line", () => {
  it.each([
    [
      0,
      300,
      "Per-diem: none used. Regular nurses are 300 hours under contract in all.",
    ],
    [0, 0, "Per-diem: none used."],
    [0, 0.2, "Per-diem: none used."],
    [1, 0, "Per-diem: 1 shift"],
    [12, 300, "Per-diem: 12 shifts"],
  ])("%i shifts, %i hours under: %s", (shifts, hoursUnderContract, said) => {
    expect(perDiemLine({ shifts, hoursUnderContract })).toBe(said);
  });
});

describe("the detail", () => {
  const sections = (figures: FairnessFigures = RICH) =>
    optionDetail({
      figures,
      names: NAMES,
      facts: FACTS,
      runsIntoNextLine: INTO_NEXT,
      perDiemWeekendsLine: PER_DIEM_WEEKENDS,
    });

  it("is grouped under headings", () => {
    expect(sections().map((s) => s.heading)).toEqual([
      "Weekends in this schedule",
      "Weekends over six months",
      "Holidays over twelve months",
      "What was looked back at",
      "Other",
    ]);
  });

  it("without an earlier schedule nothing claims six months, nor a fair number", () => {
    const share = {
      ...RICH.weekendShare!,
      sixMonths: undefined,
      high: undefined,
    };
    const made = sections({ ...RICH, weekendShare: share });
    expect(made.map((s) => s.heading)).not.toContain(
      "Weekends over six months",
    );
    expect(made[0].items).toContainEqual(
      expect.objectContaining({
        heading: "Below their fair number",
        rows: expect.arrayContaining([
          { name: "Marcus Reyes", figure: "4 weekends" },
        ]),
      }),
    );
  });

  it("an option without the figures has no detail", () => {
    expect(
      optionDetail({
        figures: {
          staffOvertime: 0,
          mostOvertime: { count: 0, staffIds: [] },
          mostUnmetPreferences: { count: 0, staffIds: [] },
          unmetPreferences: 0,
          mostWeekendShifts: { count: 0, staffIds: [] },
          regularWeekendShifts: 0,
        },
        names: {},
        facts: { ...FACTS, weekendSpread: null },
      }),
    ).toEqual([]);
    expect(
      renderToStaticMarkup(createElement(OptionDetail, { sections: [] })),
    ).toBe("");
  });

  it("a list longer than eight shows eight, then all", async () => {
    const rows = Array.from({ length: 10 }, (_, i) => ({
      name: `Nurse ${i + 1}`,
      figure: "1 weekend",
    }));
    const list = mount(DetailRows, { rows });
    const shown = () => list.all().filter((e) => e.type === "li").length;
    expect(shown()).toBe(DETAIL_ROWS_SHOWN);
    act(list.get("button", "Show all (10)"), "onClick");
    await list.settle();
    expect(shown()).toBe(10);
    expect(textOf(list.get("button"))).toBe("Show fewer");
    expect(mount(DetailRows, { rows: rows.slice(0, 8) }).has("button")).toBe(
      false,
    );
  });
});

const side = (n: number, over: object = {}): FairnessFigures => ({
  staffOvertime: n === 1 ? 9 : 4,
  mostOvertime: { count: n === 1 ? 4 : 2, staffIds: ["marcus"] },
  mostUnmetPreferences: { count: n, staffIds: n ? ["marcus"] : [] },
  unmetPreferences: 2 * n,
  mostWeekendShifts: { count: 5 + n, staffIds: ["marcus"] },
  regularWeekendShifts: 90 + n,
  weekendRuns: runs({
    longest: { count: 2 + 2 * n, staffIds: ["marcus"] },
    over: n ? ["a", "b", "c", "d"] : [],
  }),
  weekendLimit: limit({
    mostOver: n,
    totalOver: 3 * n,
    singleDays: n ? 12 : 1,
    weekendDaysOff: { misses: n ? 20 : 8, staffIds: ["a"] },
  }),
  weekendShare: {
    ...RICH.weekendShare!,
    sixMonths: { fewest: 3, most: 6, widestGap: n ? 2.5 : 1 },
  },
  ...over,
});
const comparison = (over: object = {}): VariantComparison => ({
  dollars: -2128,
  agencyShifts: 0,
  floatShifts: null,
  decidingStep: "staffOvertime",
  figures: { cost: side(1, over), fairness: side(0, over) },
});
const worseOnEverything: VariantComparison = {
  ...comparison(),
  runsIntoNext: { cost: 3, fairness: 0, limit: 2 },
};

describe("where Cost Optimized is less fair, as rows", () => {
  const said = (c: VariantComparison) =>
    lessFairRows(c).map((r) => `${r.label}: ${r.cost} / ${r.fairness}`);

  it("every reason of the sentence has a row, in the sentence's order", () => {
    expect(said(worseOnEverything)).toEqual([
      "Staff overtime shifts: 9 / 4",
      "Most overtime for one nurse: 4 / 2",
      "Most unmet preferences, one nurse: 1 / none",
      "Unmet preferences: 2 / none",
      "Longest run of weekends (limit 2): 4 / 2",
      "Nurses over 2 weekends in a row: 4 / none",
      "Most weekends over limit, one nurse: 1 / none",
      "Weekends over the limit, in all: 3 / none",
      "Widest weekend gap, six months: 2.5 / 1",
      "Single-day weekends not asked for: 12 / 1",
      "Weekend days off that gave way: 20 / 8",
      "Over 2 in a row, with next schedule: 3 / none",
    ]);
    // Options stored before 1.26.0 are compared on two other steps.
    const old = comparison({ weekendLimit: undefined });
    expect(said(old).slice(-2)).toEqual([
      "Most weekend shifts, one nurse: 6 / 5",
      "Weekend shifts by regular staff: 91 / 90",
    ]);
    for (const c of [worseOnEverything, old]) {
      expect(lessFairLine(c)!.split("; ")).toHaveLength(lessFairRows(c).length);
      for (const { label } of lessFairRows(c))
        expect(label.length, label).toBeLessThanOrEqual(35);
    }
  });

  it("no row when nothing is worse; what the order leaves out has rows of its own", () => {
    expect(lessFairRows({ ...comparison(), decidingStep: null })).toEqual([]);
    const flags = (extraHours: number, holidays: number) => ({
      extraHours,
      holidays,
    });
    expect(alsoWorseRows(flags(9, 6), flags(5, 0))).toEqual([
      { label: "Shifts past a week's contract", cost: "9", fairness: "5" },
      { label: "Holiday flags", cost: "6", fairness: "none" },
    ]);
    expect(alsoWorseRows(flags(5, 5), flags(5, 4), true)).toEqual([
      { label: "Holiday flags, today", cost: "5", fairness: "4" },
    ]);
  });
});

describe("a figure never breaks", () => {
  const html = (...figures: string[]) =>
    renderToStaticMarkup(
      createElement(DetailRows, {
        rows: figures.map((figure) => ({ name: "Who", figure })),
      }),
    );
  it("short: beside the label, on one line", () => {
    expect(html("4 to 7")).toContain(
      '<span class="shrink-0 text-right whitespace-nowrap">4 to 7</span>',
    );
    expect(html("16 shifts, 7 nurses")).toContain("justify-between");
  });
  it("one long figure: the whole list has them under the label", () => {
    const list = html("5 weekends, fair number 6", "4 weekends");
    expect(list).not.toContain("justify-between");
    expect(list.match(/block pl-3 [^"]*whitespace-nowrap/g)).toHaveLength(2);
  });
  it("only a reason in words too long for the narrowest card may wrap", () => {
    expect(
      html("started on Jan 5, 2027; on leave every weekend after"),
    ).not.toContain("whitespace-nowrap");
  });
});

describe("per-diem nurses in the detail", () => {
  const section = (...nurses: [string, number, number][]) =>
    optionDetail({
      figures: RICH,
      names: NAMES,
      facts: FACTS,
      perDiemNurses: nurses.map(([name, shifts, daysOffered]) => ({
        name,
        shifts,
        daysOffered,
      })),
    }).filter((s) => s.heading === "Per-diem nurses");

  it("a row each, and why when one has no shift", () => {
    expect(
      words(
        createElement(OptionDetail, {
          sections: section(
            ["Natalie Price", 3, 14],
            ["Pat Hill", 0, 12],
            ["Quinn Fox", 0, 0],
            ["Robin Day", 1, 1],
          ),
        }),
      ),
    ).toBe(
      [
        "More detail",
        "Per-diem nurses",
        "Natalie Price",
        "3 shifts, offered 14 days",
        "Pat Hill",
        "0 shifts, offered 12 days",
        "Quinn Fox",
        "0 shifts, offered no days",
        "Robin Day",
        "1 shift, offered 1 day",
        WHY_NO_PER_DIEM_SHIFT,
      ].join("\n"),
    );
  });
  it("no sentence when everyone works; no heading without per-diem nurses", () => {
    expect(section(["Natalie Price", 3, 14])[0].items).toHaveLength(1);
    expect(section()).toEqual([]);
  });
});

describe("the cards on the page", () => {
  const option = (name: string, over: object = {}) => ({
    id: name,
    scheduleId: "ms",
    name,
    description: null,
    status: "draft",
    offered: null,
    notOffered: false,
    legacy: false,
    notOfferedReason: null,
    changedAssignments: null,
    fairnessAssignments: null,
    staffWithoutRate: null,
    costDifferenceFromFairness: null,
    comparison: null,
    coverageScore: null,
    costScore: null,
    preferenceScore: null,
    skillMixScore: null,
    estimatedCost: {
      total: 186696,
      overtimePremium: 0,
      uncosted: { staffCount: 0, hours: 0 },
    },
    figureNames: NAMES,
    facts: FACTS,
    perDiemLine: perDiemLine({ shifts: 0, hoursUnderContract: 300 }),
    perDiemWeekendsLine: PER_DIEM_WEEKENDS,
    runsIntoNextLine: INTO_NEXT,
    fairnessFigures: RICH,
    ...over,
  });
  let options: object[];
  beforeEach(() => {
    vi.stubGlobal("window", { dispatchEvent: () => true });
    vi.stubGlobal("fetch", async (url: string) =>
      url === "/api/schedules"
        ? Response.json([
            { id: "ms", name: "January", status: "draft", unit: "Med-Surg" },
          ])
        : url.startsWith("/api/scenarios?")
          ? Response.json(options)
          : Response.json({}, { status: 404 }),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  async function cards() {
    const shell = mount(ScenariosPage);
    const page = open(shell.all().find((e) => typeof e.type === "function")!);
    await page.settle();
    return page.all().filter((e) => e.type === Card);
  }
  /** The lines always read, from the cost on. */
  const topOf = (card: ReactNode) =>
    elementsIn(
      elementsIn(card).find(
        (e) =>
          e.type === "div" && /^Estimated cost/.test(textOf(e.props.children)),
      )!,
    )
      .filter((e) => e.type === "p")
      .map(textOf);

  it("six lines are always read; the same on both cards, in the same order", async () => {
    options = [
      option("Fairness Optimized"),
      option("Cost Optimized", {
        offered: true,
        costDifferenceFromFairness: -2108,
      }),
    ];
    const [fair, cost] = await cards();
    expect(topOf(fair)).toEqual([
      "Estimated cost as generated $186,696",
      "Staff overtime: 4 shifts · most for one nurse 2 (2 nurses)",
      "Unmet preferences: none besides weekend days off",
      "Weekends: no regular nurse over 4 of 8, none over 2 in a row inside this schedule",
      "Agency: 6 shifts",
      "Per-diem: none used. Regular nurses are 300 hours under contract in all.",
    ]);
    expect(topOf(cost)).toEqual(topOf(fair));
    const all = words(cost);
    expect(all.indexOf("$2,108 less than Fairness Optimized")).toBeGreaterThan(
      all.indexOf("Per-diem: none used"),
    );
    expect(all.indexOf("$2,108 less than Fairness Optimized")).toBeLessThan(
      all.indexOf("More detail"),
    );
  });

  it("More detail is closed, and has the headings and a row for every nurse", async () => {
    options = [option("Fairness Optimized")];
    const [card] = await cards();
    const html = renderToStaticMarkup(card);
    expect(html.match(/<details[^>]*><summary[^>]*>More detail/g)).toHaveLength(
      1,
    );
    expect(html).not.toMatch(/<details[^>]*\sopen/);
    const text = words(card);
    for (const heading of [
      "Weekends in this schedule",
      "Weekends over six months",
      "Below their fair number",
      "Above their fair number",
      "Not in the weekend share",
      "Holidays over twelve months",
      "Few holidays",
      "Many holidays",
      "What was looked back at",
    ])
      expect(text.split("\n")).toContain(heading);
    for (const row of [
      "Marcus Reyes\n4 weekends, fair number 6",
      "Angela Torres\n5 weekends, fair number 6",
      "Laura Peterson\n5 weekends, fair number 6",
      "Sofia Bennett\n5 weekends, fair number 6",
      "Brian Sanders\n6 weekends, fair number 3.7",
      "Emily Cooper\nweekend-exempt",
      "Kevin Turner\n0 holidays, fair number 0.8",
      "Tiffany Ross\n2 holidays, fair number 0.8",
      "MedSurg- Jan '27\nMed-Surg, published",
      "ICU- Jan '27\ndraft",
      "Marcus Reyes: on leave for 12 of the 26; no trade was possible",
    ])
      expect(text).toContain(row);
    expect(text).not.toMatch(/and \d+ more/);
    expect(text.indexOf("Score details")).toBeGreaterThan(
      text.indexOf("What was looked back at"),
    );
  });

  it("no figure and no name the card had before is lost", async () => {
    options = [option("Fairness Optimized")];
    const [card] = await cards();
    const text = words(card);
    const share = weekendShareWords(RICH.weekendShare, NAMES, "generated")!;
    const holidays = holidayShareWords(RICH.holidayShare, NAMES, "generated")!;
    const folds = [
      weekendDaysOffFolded(RICH)!,
      weekendHandOffFolded(RICH)!,
      finalFillFolded(RICH)!,
    ];
    const before = [
      estimatedCostLine({
        total: 186696,
        uncosted: { staffCount: 0, hours: 0 },
      }),
      overtimeLine(RICH, NAMES),
      preferencesLine(RICH, NAMES),
      weekendsInARow(weekendRunsLine(RICH, NAMES), INTO_NEXT)!,
      weekendLimitLine(RICH, NAMES)!,
      PER_DIEM_WEEKENDS,
      share.range!,
      ...[share.low, share.high, holidays.low, holidays.high].flatMap(
        (l) => l!.reasons!,
      ),
      share.outside!.shown,
      holidays.range,
      weekendKeptWithAgencyLine(RICH)!,
      ...folds.flatMap((f) => [f.short, f.ask, f.why]),
      historyLine(RICH.history)!,
      laterSchedulesLine(RICH.history)!,
      agencyLine(FACTS),
    ];
    const token = /\$?\d[\d,]*(?:\.\d+)?/g;
    const has = new Set(text.match(token));
    for (const line of before) {
      for (const n of line.match(token) ?? [])
        expect(has, `${n} of "${line}"`).toContain(n);
      for (const name of [...Object.values(NAMES), "Natalie Price"])
        if (line.includes(name)) expect(text).toContain(name);
    }
    // The counts of a few lines, with what they count.
    for (const said of [
      "Weekend days off that gave way\n16 shifts, 7 nurses\nWhy do days off give way?",
      "Weekends worked per regular nurse\n2 to 4",
      "Weekends worked per regular nurse, this schedule included\n3 to 6",
      "Single-day weekends not asked for\n3",
      "Single-day weekends after a nurse's own day off\n10",
      "Holidays worked per regular nurse\n0 to 2",
      INTO_NEXT,
      ...folds.slice(1).map((f) => f.short),
      weekendKeptWithAgencyLine(RICH)!,
      laterSchedulesLine(RICH.history)!,
      PER_DIEM_WEEKENDS,
    ])
      expect(text).toContain(said);
  });

  it("what a manager must not miss stays outside the detail", async () => {
    options = [
      option("Fairness Optimized", {
        fairnessFigures: {
          ...RICH,
          pastContract: [
            {
              staffId: "tiffany",
              contractHours: 96,
              hours: 144,
              elsewhereHours: 0,
            },
          ],
        },
      }),
      option("Cost Optimized", {
        offered: true,
        alsoWorseRows: alsoWorseRows(
          { extraHours: 0, holidays: 2 },
          { extraHours: 0, holidays: 1 },
        ),
        fairnessFigures: {
          ...RICH,
          contractCuts: [
            {
              staffId: "kevin",
              targetHours: 288,
              fairnessHours: 252,
              costHours: 240,
            },
          ],
        },
      }),
    ];
    const [fair, cost] = (await cards()).map(
      (c) => words(c).split("More detail")[0],
    );
    expect(fair).toContain("Tiffany Ross: 144 hours (contract 96)");
    expect(cost).toContain("Kevin Turner: 240 hours here, 252 in");
    expect(cost).toContain("Holiday flags\n2\n1");
    // Who is past contract is read; the nine reasons are behind a question.
    expect(fair).toContain(
      "1 nurse works past contract hours.\nTiffany Ross: 144 hours (contract 96)\nWhy could no per-diem nurse take those shifts?",
    );
  });

  it("why it is less fair is a table with both figures, not a paragraph", async () => {
    options = [
      option("Fairness Optimized"),
      option("Cost Optimized", {
        offered: true,
        comparison: worseOnEverything,
        changedAssignments: 255,
        fairnessAssignments: 504,
      }),
    ];
    const [fair, cost] = await cards();
    expect(words(fair)).not.toContain("Less fair");
    const top = words(cost).split("More detail")[0];
    expect(top).toContain(
      "Less fair than Fairness Optimized\nThis option\nFairness Optimized\nStaff overtime shifts\n9\n4\n",
    );
    expect(top).not.toContain("Less fair because");
    expect(top).not.toContain("where Fairness Optimized has");
    expect(top.indexOf("Changes 255 of 504")).toBeGreaterThan(
      top.indexOf("Over 2 in a row, with next schedule"),
    );
    const html = renderToStaticMarkup(cost);
    expect(html.match(/<tr>/g)).toHaveLength(12);
  });

  it("per-diem nurses are listed, and the three preference figures say what they count", async () => {
    options = [
      option("Fairness Optimized", {
        perDiemNurses: [{ name: "Pat Hill", shifts: 0, daysOffered: 12 }],
        preferenceScore: 0.01,
      }),
    ];
    const text = words((await cards())[0]);
    expect(text).toContain(
      "Per-diem nurses\nPat Hill\n0 shifts, offered 12 days",
    );
    expect(text).toContain("Unmet preferences: none besides weekend days off");
    expect(text).toContain("All wishes met\n99%");
    expect(text).toContain("weekend days off included");
    expect(text).not.toContain("Preferences met");
    expect(PREFERENCES).toBe("Preferences, days off or leave");
  });
});
