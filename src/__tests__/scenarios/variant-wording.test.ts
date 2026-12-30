/**
 * The words on the two cards: the lines of the fairness figures,
 * the agency line, the "Less fair because" line, the Cost check line and the
 * legacy sentence. Pure; the card only prints them.
 */
import { afterAll, beforeAll, describe, it, expect, vi } from "vitest";
import {
  COST_CHECK_PREFIX,
  GONE_NURSE_NAME,
  LEGACY_SENTENCE,
  agencyLine,
  costCheckLine,
  costCheckNote,
  finalFillFolded,
  weekendDaysOffFolded,
  weekendDaysOffLine,
  weekendHandOffFolded,
  isLegacySchedule,
  alsoWorseLine,
  lessFairLine,
  withoutDaysOffReason,
  notOfferedSentence,
  overtimeLine,
  preferencesLine,
  showsAsCostCheck,
  statusBadge,
  variantGridClass,
  visibleCards,
  weekendHandOffLine,
  LOW_WEEKENDS_SHOWN,
  weekendLimitLine,
  weekendLine,
  weekendRunsLine,
  weekendsInARow,
  historyLine,
  laterSchedulesLine,
  weekendShareWords,
  weekendKeptWithAgencyLine,
  finalFillLine,
  CONTRACT_CUTS_SHOWN,
  contractCutLine,
  contractCutsWarning,
  costDescription,
  costIntro,
  sortedContractCuts,
} from "@/lib/scenarios/variant-wording";
import type { NotOfferedReason } from "@/lib/scenarios/variants";
import type {
  VariantComparison,
  VariantFacts,
} from "@/lib/scenarios/variant-facts";
import type {
  FairnessFigures,
  FairnessStep,
  LowWeekendNurse,
  WeekendShareFigures,
  WorstOff,
} from "@/lib/scenarios/fairness-order";

const facts = (over: Partial<VariantFacts> = {}): VariantFacts => ({
  overtimeShifts: 10,
  agencyShifts: 2,
  floatShifts: 0,
  weekendSpread: { fewest: 2, most: 5 },
  weekendByStaff: {},
  preferencesNotMet: null,
  ...over,
});

const NAMES = {
  marcus: "Marcus Reyes",
  carol: "Carol Ramirez",
  angela: "Angela Torres",
};

const worst = (count: number, staffIds: string[] = []): WorstOff => ({
  count,
  staffIds: count > 0 ? staffIds : [],
});

/** The figures; each part can be overridden. */
const figures = (over: Partial<FairnessFigures> = {}): FairnessFigures => ({
  staffOvertime: 0,
  mostOvertime: worst(0),
  mostUnmetPreferences: worst(0),
  unmetPreferences: 0,
  mostWeekendShifts: worst(0),
  regularWeekendShifts: 0,
  ...over,
});

// The hire dates below have passed; the words differ for one still ahead.
const TODAY = "2027-06-01T18:00:00Z";
beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(TODAY);
});
afterAll(() => {
  vi.useRealTimers();
});

describe("overtimeLine", () => {
  it("none", () => {
    expect(overtimeLine(figures(), NAMES)).toBe("Staff overtime: none");
  });
  it("shifts, and the nurse who has the most", () => {
    expect(
      overtimeLine(
        figures({
          staffOvertime: 18,
          mostOvertime: worst(6, ["marcus"]),
        }),
        NAMES,
      ),
    ).toBe("Staff overtime: 18 shifts · most for one nurse 6 (Marcus Reyes)");
  });
  it("one shift is singular", () => {
    expect(
      overtimeLine(
        figures({ staffOvertime: 1, mostOvertime: worst(1, ["marcus"]) }),
        NAMES,
      ),
    ).toBe("Staff overtime: 1 shift · most for one nurse 1 (Marcus Reyes)");
  });
  it("a tie says how many nurses, not who", () => {
    expect(
      overtimeLine(
        figures({
          staffOvertime: 12,
          mostOvertime: worst(6, ["marcus", "carol"]),
        }),
        NAMES,
      ),
    ).toBe("Staff overtime: 12 shifts · most for one nurse 6 (2 nurses)");
    expect(
      overtimeLine(
        figures({
          staffOvertime: 18,
          mostOvertime: worst(6, ["marcus", "carol", "angela"]),
        }),
        NAMES,
      ),
    ).toBe("Staff overtime: 18 shifts · most for one nurse 6 (3 nurses)");
  });
  it("a nurse the names do not know reads as no longer on the roster", () => {
    expect(
      overtimeLine(
        figures({ staffOvertime: 3, mostOvertime: worst(3, ["gone"]) }),
        {},
      ),
    ).toBe(
      `Staff overtime: 3 shifts · most for one nurse 3 (${GONE_NURSE_NAME})`,
    );
    expect(GONE_NURSE_NAME).toBe("A nurse no longer on the roster");
  });
});

describe("preferencesLine", () => {
  it("none", () => {
    expect(preferencesLine(figures(), NAMES)).toBe("Unmet preferences: none");
  });
  it("the total, and the nurse who has the most", () => {
    expect(
      preferencesLine(
        figures({
          unmetPreferences: 134,
          mostUnmetPreferences: worst(27, ["carol"]),
        }),
        NAMES,
      ),
    ).toBe(
      "Unmet preferences: 134 in total · most for one nurse 27 (Carol Ramirez)",
    );
  });
  it("a tie says how many nurses", () => {
    expect(
      preferencesLine(
        figures({
          unmetPreferences: 52,
          mostUnmetPreferences: worst(26, ["carol", "angela"]),
        }),
        NAMES,
      ),
    ).toBe("Unmet preferences: 52 in total · most for one nurse 26 (2 nurses)");
  });
});

describe("weekend days off that gave way are never unmet preferences (1.38.2)", () => {
  const f = (misses: number, nurses: number, unmet = 0) =>
    figures({
      unmetPreferences: unmet,
      mostUnmetPreferences: worst(unmet && 1, unmet ? ["marcus"] : []),
      weekendLimit: {
        limit: 2,
        weekends: 4,
        most: worst(0),
        over: [],
        mostOver: 0,
        totalOver: 0,
        singleDays: 0,
        weekendDaysOff: {
          misses,
          staffIds: Array.from({ length: nurses }, (_, i) => `n${i}`),
        },
      },
    });
  it("the line is the number the fairness order compares, whatever gave way", () => {
    expect(preferencesLine(f(10, 7), NAMES)).toBe(
      "Unmet preferences: none besides weekend days off",
    );
    expect(preferencesLine(f(10, 7, 1), NAMES)).toBe(
      "Unmet preferences: 1 (Marcus Reyes), besides weekend days off",
    );
    expect(preferencesLine(f(0, 0), NAMES)).toBe("Unmet preferences: none");
  });
  it("the days off have a line of their own, whose answer stands alone", () => {
    expect(weekendDaysOffFolded(f(10, 7, 1))).toEqual({
      short: "Weekend days off that gave way: 10 shifts, 7 nurses",
      ask: "Why do days off give way?",
      why: expect.stringMatching(
        /^a regular nurse's Saturday or Sunday day off gives way when keeping it would /,
      ),
    });
    expect(weekendDaysOffFolded(f(1, 1))!.short).toBe(
      "Weekend days off that gave way: 1 shift, 1 nurse",
    );
    expect(weekendDaysOffFolded(f(0, 0))).toBeNull();
    expect(weekendDaysOffFolded(figures())).toBeNull();
  });
  const lessFair = (fairness: FairnessFigures, cost: FairnessFigures) =>
    lessFairLine({
      dollars: -90,
      agencyShifts: 0,
      floatShifts: null,
      decidingStep: "unmetPreferences",
      figures: { fairness, cost },
    } as VariantComparison);
  it("the comparison names those days off only when Cost has more of them", () => {
    expect(lessFair(f(10, 7), f(4, 3, 1))).toBe(
      "Less fair because: one nurse has 1 unmet preference where Fairness Optimized has none.",
    );
    expect(lessFair(f(4, 3), f(10, 7, 1))).toContain(
      "10 weekend days off that gave way where Fairness Optimized has 4.",
    );
  });
  it("the dashboard's form leaves the reason out, of old entries too", () => {
    const now = `252 assignments. ${weekendDaysOffLine(f(10, 7))}. Next sentence`;
    expect(now).toContain("gives way when");
    expect(withoutDaysOffReason(now)).toBe(
      "252 assignments. Weekend days off that gave way: 10 shifts, 7 nurses. Next sentence",
    );
    expect(
      withoutDaysOffReason(
        "Weekend days off: 2 nurses worked a preferred Saturday or Sunday off (3 shifts); such a day off gives way when keeping it would put another nurse over the weekend limit or the most weekends in a row, or leave another nurse a single-day weekend. Next",
      ),
    ).toBe(
      "Weekend days off: 2 nurses worked a preferred Saturday or Sunday off (3 shifts). Next",
    );
  });
});

describe("short lines with the reason behind 'Why?' (1.38.0)", () => {
  const f = figures({
    weekendLimit: {
      limit: 2,
      weekends: 4,
      most: worst(0),
      over: [],
      mostOver: 0,
      totalOver: 0,
      singleDays: 0,
      weekendDaysOff: { misses: 8, staffIds: ["marcus", "carol"] },
      handedOff: { perDiem: 2, staff: 0, agency: 2, traded: 2 },
    },
    finalFill: { gaveUpPlace: 2, keptExtra: 1 },
  });
  it.each([
    [
      weekendDaysOffFolded,
      weekendDaysOffLine,
      "Weekend days off that gave way: 8 shifts, 2 nurses",
    ],
    [
      weekendHandOffFolded,
      weekendHandOffLine,
      "Weekend shifts handed off: 4 shifts to per-diem (2) and agency (2), 2 of them traded for the taker's weekday shifts of the same week",
    ],
    [
      finalFillFolded,
      finalFillLine,
      "Charge nurse or supervisor added in the final check: 2 nurses gave up their shift; 1 shift keeps one extra nurse",
    ],
  ])("%o", (fold, whole, short) => {
    const line = fold(f)!;
    expect(line.short).toBe(short);
    // Every word of the audit entry's line is in one of the two halves.
    const said = `${line.short} ${line.why}`;
    for (const word of whole(f)!.match(/[\w'-]+/g)!)
      expect(said).toContain(word);
    expect(fold(figures())).toBeNull();
  });

  it("a nurse who is still low: her count and fair number at once, the rest under Why", () => {
    const n: LowWeekendNurse = {
      staffId: "marcus",
      worked: 3,
      fairNumber: 6,
      leaveWeekends: 4,
      ofWeekends: 30,
      weekendDaysOff: [],
    };
    const line = weekendShareWords(
      {
        weekends: 4,
        fewest: 1,
        most: 2,
        sixMonths: { fewest: 3, most: 7, widestGap: 3 },
        low: [n, { ...n, staffId: "carol" }, { ...n, staffId: "angela" }, n],
      },
      NAMES,
      "generated",
    )!.low!;
    expect(line.brief).toBe(
      "Still low over six months: Marcus Reyes, 3 weekends (fair number 6); Carol Ramirez, 3 weekends (fair number 6); Angela Torres, 3 weekends (fair number 6); and 1 more.",
    );
    expect(line.reasons).toHaveLength(4);
    expect(line.reasons![0]).toBe(
      "Marcus Reyes, 3 weekends (fair number 6; on leave for 4 of the 30; no trade was possible)",
    );
  });
});

describe("costCheckNote (1.38.0)", () => {
  const row = {
    name: "Cost Optimized",
    offered: false,
    notOfferedReason: "cost_none_cheaper" as const,
  };
  it("a heading a viewer sees, over the reason as before", () => {
    expect(costCheckNote(row)).toEqual({
      heading: "No cheaper schedule found",
      line: costCheckLine(row),
    });
  });
  it("claims no price when none was compared; nothing beside an offered card", () => {
    expect(costCheckNote({ ...row, staffWithoutRate: 2 })!.heading).toBe(
      "No second option found",
    );
    expect(
      costCheckNote({ ...row, offered: true, notOfferedReason: null }),
    ).toBeNull();
  });
});

describe("weekendLine", () => {
  const f = (over: Partial<FairnessFigures> = {}) =>
    figures({
      mostWeekendShifts: worst(12, ["carol"]),
      regularWeekendShifts: 157,
      ...over,
    });
  it("the range per nurse, the nurse who has the most and the total by regular staff", () => {
    expect(
      weekendLine(
        facts({ weekendSpread: { fewest: 5, most: 12 } }),
        f(),
        NAMES,
      ),
    ).toBe(
      "Weekend shifts: 5 to 12 per regular nurse (most: Carol Ramirez) · 157 by regular staff",
    );
  });
  it("one number when the fewest equals the most", () => {
    expect(
      weekendLine(
        facts({ weekendSpread: { fewest: 12, most: 12 } }),
        f({ regularWeekendShifts: 96 }),
        NAMES,
      ),
    ).toBe(
      "Weekend shifts: 12 per regular nurse (most: Carol Ramirez) · 96 by regular staff",
    );
  });
  it("a tie says how many nurses, not who", () => {
    expect(
      weekendLine(
        facts({ weekendSpread: { fewest: 5, most: 12 } }),
        f({ mostWeekendShifts: worst(12, ["carol", "angela"]) }),
        NAMES,
      ),
    ).toBe(
      "Weekend shifts: 5 to 12 per regular nurse (most: 2 nurses) · 157 by regular staff",
    );
  });
  it("a nurse the names do not know reads as no longer on the roster", () => {
    expect(
      weekendLine(facts({ weekendSpread: { fewest: 5, most: 12 } }), f(), {}),
    ).toBe(
      `Weekend shifts: 5 to 12 per regular nurse (most: ${GONE_NURSE_NAME}) · 157 by regular staff`,
    );
  });
  it("no name when the most is 0", () => {
    expect(
      weekendLine(
        facts({ weekendSpread: { fewest: 0, most: 0 } }),
        f({ mostWeekendShifts: worst(0), regularWeekendShifts: 0 }),
        NAMES,
      ),
    ).toBe("Weekend shifts: 0 per regular nurse · 0 by regular staff");
  });
  it("the most is the stored figure, and the fewest never exceeds it", () => {
    // The facts, read from the snapshot, say 3 to 9; the stored most is 6.
    expect(
      weekendLine(
        facts({ weekendSpread: { fewest: 3, most: 9 } }),
        f({ mostWeekendShifts: worst(6, ["carol"]) }),
        NAMES,
      ),
    ).toBe(
      "Weekend shifts: 3 to 6 per regular nurse (most: Carol Ramirez) · 157 by regular staff",
    );
    expect(
      weekendLine(
        facts({ weekendSpread: { fewest: 8, most: 9 } }),
        f({ mostWeekendShifts: worst(6, ["carol"]) }),
        NAMES,
      ),
    ).toBe(
      "Weekend shifts: 6 per regular nurse (most: Carol Ramirez) · 157 by regular staff",
    );
  });
  it("is null when there is no regular staff", () => {
    expect(weekendLine(facts({ weekendSpread: null }), f(), NAMES)).toBeNull();
  });
});

describe("weekendRunsLine", () => {
  const runs = (
    max: number,
    longest: WorstOff,
    over: string[] = [],
  ): FairnessFigures["weekendRuns"] => ({ max, longest, over });

  it("says none over the unit's maximum when nobody is", () => {
    expect(
      weekendRunsLine(
        figures({ weekendRuns: runs(2, worst(2, ["marcus"])) }),
        NAMES,
      ),
    ).toBe("Weekends in a row: no regular nurse over 2");
    expect(
      weekendRunsLine(figures({ weekendRuns: runs(3, worst(0)) }), NAMES),
    ).toBe("Weekends in a row: no regular nurse over 3");
  });

  it("counts the nurses over and names the one with the longest run", () => {
    expect(
      weekendRunsLine(
        figures({ weekendRuns: runs(2, worst(3, ["marcus"]), ["marcus"]) }),
        NAMES,
      ),
    ).toBe(
      "Weekends in a row: 1 regular nurse over 2 (longest 3: Marcus Reyes)",
    );
    expect(
      weekendRunsLine(
        figures({
          weekendRuns: runs(2, worst(4, ["carol"]), ["angela", "carol"]),
        }),
        NAMES,
      ),
    ).toBe(
      "Weekends in a row: 2 regular nurses over 2 (longest 4: Carol Ramirez)",
    );
  });

  it("follows the weekend line's privacy rule: a tie reads how many, a nurse who is gone reads so", () => {
    expect(
      weekendRunsLine(
        figures({
          weekendRuns: runs(2, worst(3, ["angela", "carol"]), [
            "angela",
            "carol",
          ]),
        }),
        NAMES,
      ),
    ).toBe("Weekends in a row: 2 regular nurses over 2 (longest 3: 2 nurses)");
    expect(
      weekendRunsLine(
        figures({ weekendRuns: runs(2, worst(3, ["x"]), ["x"]) }),
        NAMES,
      ),
    ).toBe(
      `Weekends in a row: 1 regular nurse over 2 (longest 3: ${GONE_NURSE_NAME})`,
    );
  });

  it("is null for options stored before 1.24.0 (no run figures)", () => {
    expect(weekendRunsLine(figures(), NAMES)).toBeNull();
  });
});

describe("earlier schedules on the cards and pages (1.34.0)", () => {
  const read = (name: string, unit = "Med-Surg", posted = false) => ({
    name,
    unit,
    posted,
  });

  it("the weekends-in-a-row line says when a run over the limit counts earlier weekends", () => {
    expect(
      weekendRunsLine(
        figures({
          weekendRuns: {
            max: 2,
            longest: worst(3, ["marcus"]),
            over: ["marcus"],
            countsEarlier: true,
          },
        }),
        NAMES,
      ),
    ).toBe(
      "Weekends in a row: 1 regular nurse over 2 (longest 3: Marcus Reyes), counting the weekends before this schedule",
    );
  });

  it("names the schedules read, the newest first, with their state", () => {
    expect(
      historyLine({
        schedules: [
          read("ICU Dec 2026", "ICU", true),
          read("Med-Surg Jan 2027"),
        ],
      }),
    ).toBe(
      "Looked back at: Med-Surg Jan 2027 (draft), ICU Dec 2026 (published)",
    );
  });

  it("adds the unit when the name does not say it", () => {
    expect(historyLine({ schedules: [read("January", "ICU", true)] })).toBe(
      "Looked back at: January (ICU, published)",
    );
  });

  it("shortens a long list", () => {
    const line = historyLine({
      schedules: [1, 2, 3, 4, 5, 6, 7, 8].map((n) => read(`Med-Surg ${n}`)),
    })!;
    expect(line).toContain("Looked back at: Med-Surg 8 (draft), ");
    expect(line).toContain("Med-Surg 3 (draft) and 2 more");
    expect(line).not.toContain("Med-Surg 2");
  });

  it("nothing read; and nothing at all for options stored before", () => {
    expect(historyLine({ schedules: [] })).toBe(
      "No earlier schedule found: everyone starts level.",
    );
    expect(historyLine(figures().history)).toBeNull();
  });
});

describe("a later schedule that was there already (1.41.1)", () => {
  const read = (name: string, posted = false, unit = "Med-Surg") => ({
    name,
    unit,
    posted,
  });

  it("is named, and that the options were compared with its weekends counted", () => {
    expect(laterSchedulesLine({ later: [read("Med-Surg Jan25")] })).toBe(
      "Made with a later schedule in view: Med-Surg Jan25 (draft). The options were compared with its weekends counted, so the result can differ from a run without it.",
    );
    expect(
      laterSchedulesLine({
        later: [read("Med-Surg Jan25"), read("January", true, "ICU")],
      }),
    ).toBe(
      "Made with later schedules in view: Med-Surg Jan25 (draft), January (ICU, published). The options were compared with their weekends counted, so the result can differ from a run without them.",
    );
  });

  it("nothing when there was none, and for options stored before", () => {
    expect(laterSchedulesLine({})).toBeNull();
    expect(laterSchedulesLine({ later: [] })).toBeNull();
    expect(laterSchedulesLine(undefined)).toBeNull();
  });
});

describe("single-day weekends on the weekend line say what they count (1.33.2)", () => {
  const line = (singleDays: number, singleDaysOwnWish?: number) =>
    weekendLimitLine(
      figures({
        weekendLimit: {
          limit: 2,
          weekends: 4,
          most: worst(2, ["carol"]),
          over: [],
          mostOver: 0,
          totalOver: 0,
          singleDays,
          ...(singleDaysOwnWish === undefined ? {} : { singleDaysOwnWish }),
          weekendDaysOff: { misses: 0, staffIds: [] },
        },
      }),
      NAMES,
    );
  const start = "Weekends worked: no regular nurse over 2 of 4";
  it("those not asked for, and those that follow a nurse's own day off", () => {
    expect(line(1, 9)).toBe(
      `${start} · 1 single-day weekend not asked for; 9 more follow a nurse's own day off`,
    );
    expect(line(3, 1)).toBe(
      `${start} · 3 single-day weekends not asked for; 1 more follows a nurse's own day off`,
    );
    expect(line(0, 9)).toBe(
      `${start} · 9 single-day weekends, each after a nurse's own day off`,
    );
    expect(line(0, 1)).toBe(
      `${start} · 1 single-day weekend, after a nurse's own day off`,
    );
    expect(line(2, 0)).toBe(`${start} · 2 single-day weekends not asked for`);
    expect(line(0, 0)).toBe(start);
  });
  it("options stored before have only the first number", () => {
    expect(line(4)).toBe(`${start} · 4 single-day weekends not asked for`);
    expect(line(0)).toBe(start);
  });
});

describe("weekendHandOffLine (1.27.0)", () => {
  const limit = (handedOff?: {
    perDiem: number;
    staff: number;
    agency: number;
    traded: number;
  }) =>
    figures({
      weekendLimit: {
        limit: 2,
        weekends: 4,
        most: worst(2, ["carol"]),
        over: [],
        mostOver: 0,
        totalOver: 0,
        singleDays: 0,
        weekendDaysOff: { misses: 0, staffIds: [] },
        ...(handedOff ? { handedOff } : {}),
      },
    });
  it("no line when nothing was handed off, or for figures stored before", () => {
    expect(weekendHandOffLine(figures())).toBeNull();
    expect(weekendHandOffLine(limit())).toBeNull();
    expect(
      weekendHandOffLine(limit({ perDiem: 0, staff: 0, agency: 0, traded: 0 })),
    ).toBeNull();
  });
  it("names who took them, and how many were trades", () => {
    expect(
      weekendHandOffLine(limit({ perDiem: 2, staff: 0, agency: 2, traded: 0 })),
    ).toBe(
      "Weekend shifts handed off so that no regular nurse works more than 2 of 4 weekends: 4 shifts to per-diem (2) and agency (2)",
    );
    expect(
      weekendHandOffLine(limit({ perDiem: 2, staff: 1, agency: 2, traded: 2 })),
    ).toBe(
      "Weekend shifts handed off so that no regular nurse works more than 2 of 4 weekends: 5 shifts to per-diem (2), other staff (1) and agency (2), 2 of them traded for the taker's weekday shifts of the same week",
    );
    expect(
      weekendHandOffLine(limit({ perDiem: 0, staff: 0, agency: 1, traded: 1 })),
    ).toBe(
      "Weekend shifts handed off so that no regular nurse works more than 2 of 4 weekends: 1 shift to agency, traded for the taker's weekday shift of the same week",
    );
    expect(
      weekendHandOffLine(limit({ perDiem: 0, staff: 0, agency: 4, traded: 0 })),
    ).toBe(
      "Weekend shifts handed off so that no regular nurse works more than 2 of 4 weekends: 4 shifts to agency",
    );
  });
});

describe("weekendKeptWithAgencyLine (1.27.0)", () => {
  const kept = (keptWithAgency?: { limit: number; run: number }) =>
    figures({
      weekendRuns: { max: 2, longest: worst(2, ["carol"]), over: [] },
      weekendLimit: {
        limit: 2,
        weekends: 4,
        most: worst(2, ["carol"]),
        over: [],
        mostOver: 0,
        totalOver: 0,
        singleDays: 0,
        weekendDaysOff: { misses: 0, staffIds: [] },
        ...(keptWithAgency ? { keptWithAgency } : {}),
      },
    });
  it("no line when none stayed, or for figures stored before", () => {
    expect(weekendKeptWithAgencyLine(figures())).toBeNull();
    expect(weekendKeptWithAgencyLine(kept())).toBeNull();
    expect(weekendKeptWithAgencyLine(kept({ limit: 0, run: 0 }))).toBeNull();
  });
  it("says how many and which limit", () => {
    expect(weekendKeptWithAgencyLine(kept({ limit: 3, run: 0 }))).toBe(
      "3 weekend shifts stay with agency so that no regular nurse works more than 2 of 4 weekends",
    );
    expect(weekendKeptWithAgencyLine(kept({ limit: 0, run: 1 }))).toBe(
      "1 weekend shift stays with agency so that no regular nurse works more than 2 weekends in a row",
    );
    expect(weekendKeptWithAgencyLine(kept({ limit: 2, run: 1 }))).toBe(
      "3 weekend shifts stay with agency so that no regular nurse works more than 2 of 4 weekends or more than 2 weekends in a row",
    );
  });
});

describe("finalFillLine (1.27.1)", () => {
  const filled = (gaveUpPlace: number, keptExtra: number) =>
    figures({ finalFill: { gaveUpPlace, keptExtra } });
  it("no line when nothing happened, or for figures stored before", () => {
    expect(finalFillLine(figures())).toBeNull();
    expect(finalFillLine(filled(0, 0))).toBeNull();
  });
  it("says how many nurses gave up a place and how many shifts keep one extra nurse", () => {
    expect(finalFillLine(filled(1, 0))).toBe(
      "Charge nurse or supervisor added in the final check: 1 nurse gave up their shift (agency, per-diem, on overtime that week, or still at contract hours)",
    );
    expect(finalFillLine(filled(0, 2))).toBe(
      "Charge nurse or supervisor added in the final check: 2 shifts keep one extra nurse, because the charge nurse or supervisor had to join and nobody on the shift could give up a place",
    );
    expect(finalFillLine(filled(2, 1))).toBe(
      "Charge nurse or supervisor added in the final check: 2 nurses gave up their shift (agency, per-diem, on overtime that week, or still at contract hours); 1 shift keeps one extra nurse, because the charge nurse or supervisor had to join and nobody on the shift could give up a place",
    );
  });
  it("uses plain words: no em dash, no code names", () => {
    const line = finalFillLine(filled(2, 1))!;
    expect(line).not.toMatch(/\u2014|fillOpenGaps|pickLeaver|finalFill/);
  });
});

describe("statusBadge", () => {
  it("the applied option reads active, in the strong style", () => {
    expect(statusBadge("selected")).toEqual({ text: "active", tone: "active" });
  });
  it("an option not applied reads 'not applied', in the neutral style a draft has", () => {
    expect(statusBadge("rejected")).toEqual({
      text: "not applied",
      tone: "neutral",
    });
    expect(statusBadge("draft")).toEqual({ text: "draft", tone: "neutral" });
  });
  it("never reads 'rejected'", () => {
    for (const status of ["selected", "rejected", "draft"])
      expect(statusBadge(status).text).not.toMatch(/reject/i);
  });
});

describe("agencyLine", () => {
  it("none, one shift, shifts", () => {
    expect(agencyLine(facts({ agencyShifts: 0, floatShifts: null }))).toBe(
      "Agency: none",
    );
    expect(agencyLine(facts({ agencyShifts: 1, floatShifts: null }))).toBe(
      "Agency: 1 shift",
    );
    expect(agencyLine(facts({ agencyShifts: 20, floatShifts: null }))).toBe(
      "Agency: 20 shifts",
    );
  });
  it("adds the float shifts only when there are some", () => {
    expect(agencyLine(facts({ agencyShifts: 20, floatShifts: 3 }))).toBe(
      "Agency: 20 shifts · Float: 3 shifts",
    );
    expect(agencyLine(facts({ agencyShifts: 0, floatShifts: 1 }))).toBe(
      "Agency: none · Float: 1 shift",
    );
    expect(agencyLine(facts({ agencyShifts: 2, floatShifts: 0 }))).toBe(
      "Agency: 2 shifts",
    );
    expect(agencyLine(facts({ agencyShifts: 2, floatShifts: null }))).toBe(
      "Agency: 2 shifts",
    );
  });
});

describe("lessFairLine", () => {
  const comparison = (
    step: FairnessStep | null,
    fairness: FairnessFigures,
    cost: FairnessFigures,
  ): VariantComparison => ({
    dollars: -8475,
    agencyShifts: 0,
    floatShifts: null,
    decidingStep: step,
    figures: { fairness, cost },
  });

  it("is null when no step decides (or no figures were stored)", () => {
    expect(lessFairLine(comparison(null, figures(), figures()))).toBeNull();
    expect(
      lessFairLine({
        ...comparison(null, figures(), figures()),
        figures: null,
      }),
    ).toBeNull();
  });

  it("staffOvertime: Cost has overtime where Fairness has none", () => {
    expect(
      lessFairLine(
        comparison(
          "staffOvertime",
          figures(),
          figures({ staffOvertime: 18, mostOvertime: worst(6, ["marcus"]) }),
        ),
      ),
    ).toBe(
      "Less fair because: 18 staff overtime shifts where Fairness Optimized has none; one nurse works 6 overtime shifts where Fairness Optimized has none.",
    );
  });

  it("names every step on which Cost is worse, in the order's order, and none on which it is not (1.33.2)", () => {
    const side = (over: Partial<FairnessFigures>, singleDays: number) =>
      figures({
        weekendLimit: {
          limit: 4,
          weekends: 8,
          most: worst(4, ["carol"]),
          over: [],
          mostOver: 0,
          totalOver: 0,
          singleDays,
          weekendDaysOff: { misses: 3, staffIds: ["carol"] },
        },
        ...over,
      });
    expect(
      lessFairLine(
        comparison(
          "staffOvertime",
          side(
            {
              staffOvertime: 4,
              unmetPreferences: 5,
              weekendRuns: {
                max: 2,
                longest: worst(3, ["carol"]),
                over: ["carol"],
              },
            },
            3,
          ),
          side(
            {
              staffOvertime: 9,
              unmetPreferences: 4,
              weekendRuns: {
                max: 2,
                longest: worst(6, ["angela"]),
                over: ["angela"],
              },
            },
            19,
          ),
        ),
      ),
    ).toBe(
      "Less fair because: 9 staff overtime shifts where Fairness Optimized has 4; " +
        "one regular nurse works 6 weekends in a row (the unit allows 2) where the longest in Fairness Optimized is 3; " +
        "19 single-day weekends not asked for where Fairness Optimized has 3.",
    );
  });

  it("staffOvertime: Fairness has some too, and one shift is singular", () => {
    expect(
      lessFairLine(
        comparison(
          "staffOvertime",
          figures({ staffOvertime: 4 }),
          figures({ staffOvertime: 18 }),
        ),
      ),
    ).toBe(
      "Less fair because: 18 staff overtime shifts where Fairness Optimized has 4.",
    );
    expect(
      lessFairLine(
        comparison("staffOvertime", figures(), figures({ staffOvertime: 1 })),
      ),
    ).toBe(
      "Less fair because: 1 staff overtime shift where Fairness Optimized has none.",
    );
  });

  it("mostOvertime", () => {
    expect(
      lessFairLine(
        comparison(
          "mostOvertime",
          figures({ staffOvertime: 12, mostOvertime: worst(5, ["marcus"]) }),
          figures({ staffOvertime: 12, mostOvertime: worst(7, ["carol"]) }),
        ),
      ),
    ).toBe(
      "Less fair because: one nurse works 7 overtime shifts where the most in Fairness Optimized is 5.",
    );
    // The Fairness figure is a plain count (singular needs no change), and
    // the Cost figure reads singular only when it is 1; with equal overtime
    // totals the Cost most is above the Fairness most, so 2 over 1 is the
    // smallest state the generator can store.
    expect(
      lessFairLine(
        comparison(
          "mostOvertime",
          figures({ staffOvertime: 2, mostOvertime: worst(1, ["marcus"]) }),
          figures({ staffOvertime: 2, mostOvertime: worst(2, ["carol"]) }),
        ),
      ),
    ).toBe(
      "Less fair because: one nurse works 2 overtime shifts where the most in Fairness Optimized is 1.",
    );
  });

  it("mostUnmetPreferences", () => {
    expect(
      lessFairLine(
        comparison(
          "mostUnmetPreferences",
          figures({ mostUnmetPreferences: worst(4, ["carol"]) }),
          figures({ mostUnmetPreferences: worst(11, ["angela"]) }),
        ),
      ),
    ).toBe(
      "Less fair because: one nurse has 11 unmet preferences where the most in Fairness Optimized is 4.",
    );
    expect(
      lessFairLine(
        comparison(
          "mostUnmetPreferences",
          figures({ mostUnmetPreferences: worst(0) }),
          figures({ mostUnmetPreferences: worst(1, ["angela"]) }),
        ),
      ),
    ).toBe(
      "Less fair because: one nurse has 1 unmet preference where Fairness Optimized has none.",
    );
  });

  it("unmetPreferences", () => {
    expect(
      lessFairLine(
        comparison(
          "unmetPreferences",
          figures({ unmetPreferences: 27 }),
          figures({ unmetPreferences: 49 }),
        ),
      ),
    ).toBe(
      "Less fair because: 49 unmet preferences where Fairness Optimized has 27.",
    );
    expect(
      lessFairLine(
        comparison(
          "unmetPreferences",
          figures(),
          figures({ unmetPreferences: 1 }),
        ),
      ),
    ).toBe(
      "Less fair because: 1 unmet preference where Fairness Optimized has none.",
    );
  });

  it("mostWeekendShifts", () => {
    expect(
      lessFairLine(
        comparison(
          "mostWeekendShifts",
          figures({ mostWeekendShifts: worst(6, ["carol"]) }),
          figures({ mostWeekendShifts: worst(9, ["angela"]) }),
        ),
      ),
    ).toBe(
      "Less fair because: one regular nurse works 9 weekend shifts where the most in Fairness Optimized is 6.",
    );
    expect(
      lessFairLine(
        comparison(
          "mostWeekendShifts",
          figures({ mostWeekendShifts: worst(0) }),
          figures({ mostWeekendShifts: worst(1, ["angela"]) }),
        ),
      ),
    ).toBe(
      "Less fair because: one regular nurse works 1 weekend shift where Fairness Optimized has none.",
    );
  });

  it("longestWeekendRunOver", () => {
    expect(
      lessFairLine(
        comparison(
          "longestWeekendRunOver",
          figures({
            weekendRuns: { max: 2, longest: worst(2, ["carol"]), over: [] },
          }),
          figures({
            weekendRuns: {
              max: 2,
              longest: worst(4, ["angela"]),
              over: ["angela"],
            },
          }),
        ),
      ),
    ).toBe(
      "Less fair because: one regular nurse works 4 weekends in a row (the unit allows 2) where the longest in Fairness Optimized is 2; 1 regular nurse works more weekends in a row than the unit allows where Fairness Optimized has none.",
    );
  });

  it("staffOverWeekendRuns", () => {
    expect(
      lessFairLine(
        comparison(
          "staffOverWeekendRuns",
          figures({
            weekendRuns: { max: 2, longest: worst(2, ["carol"]), over: [] },
          }),
          figures({
            weekendRuns: {
              max: 2,
              longest: worst(3, ["angela"]),
              over: ["angela"],
            },
          }),
        ),
      ),
    ).toBe(
      "Less fair because: one regular nurse works 3 weekends in a row (the unit allows 2) where the longest in Fairness Optimized is 2; 1 regular nurse works more weekends in a row than the unit allows where Fairness Optimized has none.",
    );
    expect(
      lessFairLine(
        comparison(
          "staffOverWeekendRuns",
          figures({
            weekendRuns: {
              max: 2,
              longest: worst(3, ["carol"]),
              over: ["carol"],
            },
          }),
          figures({
            weekendRuns: {
              max: 2,
              longest: worst(3, ["angela"]),
              over: ["angela", "carol"],
            },
          }),
        ),
      ),
    ).toBe(
      "Less fair because: 2 regular nurses work more weekends in a row than the unit allows where Fairness Optimized has 1.",
    );
  });

  it("regularWeekendShifts", () => {
    expect(
      lessFairLine(
        comparison(
          "regularWeekendShifts",
          figures({ regularWeekendShifts: 101 }),
          figures({ regularWeekendShifts: 107 }),
        ),
      ),
    ).toBe(
      "Less fair because: regular staff work 107 weekend shifts where Fairness Optimized has 101.",
    );
    expect(
      lessFairLine(
        comparison(
          "regularWeekendShifts",
          figures(),
          figures({ regularWeekendShifts: 1 }),
        ),
      ),
    ).toBe(
      "Less fair because: regular staff work 1 weekend shift where Fairness Optimized has none.",
    );
  });
});

describe("notOfferedSentence", () => {
  const cases: [NotOfferedReason, string][] = [
    [
      "cost_no_premium",
      "No overtime or agency to remove, and no schedule at least $50 cheaper was found.",
    ],
    [
      "cost_forced_overtime",
      "The only overtime left is on charge shifts, and no schedule at least $50 cheaper was found.",
    ],
    ["cost_none_cheaper", "No schedule at least $50 cheaper was found."],
    // The Fairness reason of rows stored before the two-card design is no
    // longer a reason of its own: such a row reads as no cheaper schedule.
    [
      "fairness_nothing_kinder" as NotOfferedReason,
      "No schedule at least $50 cheaper was found.",
    ],
  ];
  it.each(cases)("%s", (reason, sentence) => {
    expect(notOfferedSentence(reason)).toBe(sentence);
  });
});

describe("the Cost check line and the page's layout decisions", () => {
  const row = (
    name: string,
    offered: boolean | null,
    notOfferedReason: NotOfferedReason | null = null,
    legacy = false,
  ) => ({ name, offered, notOfferedReason, legacy });
  const fair = row("Fairness Optimized", null);
  const costOff = row("Cost Optimized", false, "cost_no_premium");
  const costOn = row("Cost Optimized", true);
  const costOld = row("Cost Optimized", null);
  // The rows of a schedule generated before the two-card design.
  const legacyBalanced = row("Balanced", null, null, true);
  const legacyFair = row("Fairness Optimized", null, null, true);
  const legacyCostOff = row("Cost Optimized", false, "cost_none_cheaper", true);

  it("the constants", () => {
    expect(COST_CHECK_PREFIX).toBe("Cost check:");
    expect(LEGACY_SENTENCE).toBe(
      "These options were generated by an earlier version. Generate again to compare Fairness Optimized and Cost Optimized.",
    );
  });

  it("showsAsCostCheck: only a Cost row that was judged not offered", () => {
    expect(showsAsCostCheck(costOff)).toBe(true);
    expect(showsAsCostCheck(costOn)).toBe(false);
    expect(showsAsCostCheck(fair)).toBe(false);
    expect(
      showsAsCostCheck(row("Fairness Optimized", false, "cost_none_cheaper")),
    ).toBe(false);
  });

  it("a Cost row stored before the verdict (offered null) is never a Cost check and stays a card", () => {
    expect(showsAsCostCheck(costOld)).toBe(false);
    expect(visibleCards([fair, costOld])).toEqual([fair, costOld]);
  });

  it("costCheckLine is 'Cost check: ' + the reason sentence, capital letter kept; null when not a Cost check", () => {
    expect(costCheckLine(costOff)).toBe(
      "Cost check: No overtime or agency to remove, and no schedule at least $50 cheaper was found.",
    );
    expect(
      costCheckLine(row("Cost Optimized", false, "cost_none_cheaper")),
    ).toBe("Cost check: No schedule at least $50 cheaper was found.");
    expect(costCheckLine(costOn)).toBeNull();
    expect(costCheckLine(fair)).toBeNull();
    expect(costCheckLine(costOld)).toBeNull();
  });

  it("a Cost row not offered without a reason is not hidden (nothing to say in its place)", () => {
    expect(showsAsCostCheck(row("Cost Optimized", false, null))).toBe(false);
  });

  it("visibleCards leaves out a Cost row that is not offered, and keeps order", () => {
    expect(visibleCards([fair, costOff])).toEqual([fair]);
    expect(visibleCards([fair, costOn])).toEqual([fair, costOn]);
    expect(visibleCards([costOn, fair])).toEqual([costOn, fair]);
  });

  it("a legacy row is never a card and never has a check line: the schedule shows the legacy sentence alone", () => {
    expect(visibleCards([legacyBalanced, legacyFair, legacyCostOff])).toEqual(
      [],
    );
    expect(showsAsCostCheck(legacyCostOff)).toBe(false);
    expect(costCheckLine(legacyCostOff)).toBeNull();
  });

  it("isLegacySchedule: true only when there are rows and every row is legacy", () => {
    expect(isLegacySchedule([legacyBalanced, legacyFair, legacyCostOff])).toBe(
      true,
    );
    expect(isLegacySchedule([legacyFair])).toBe(true);
    expect(isLegacySchedule([fair, costOn])).toBe(false);
    expect(isLegacySchedule([fair, costOff])).toBe(false);
    // No rows at all is the empty state, not a legacy schedule.
    expect(isLegacySchedule([])).toBe(false);
    // Mixed rows never come from one schedule, but never hide a real card.
    expect(isLegacySchedule([legacyFair, costOn])).toBe(false);
  });

  it("the grid has two columns for two cards, and one card takes the first of them", () => {
    expect(variantGridClass(2)).toBe("grid gap-4 md:grid-cols-2");
    expect(variantGridClass(1)).toBe("grid gap-4 md:grid-cols-2");
    expect(variantGridClass(0)).toBe("grid gap-4");
  });
});

describe("the contract-cut warning of a Cost option (1.28.0)", () => {
  const cut = (staffId: string, fairnessHours: number, costHours: number) => ({
    staffId,
    targetHours: 288,
    fairnessHours,
    costHours,
  });
  const names = {
    y: "Yolanda Long",
    a: "Ann Bell",
    b: "Bo Chan",
    c: "Cy Dunn",
    d: "Di Eng",
    e: "Ed Fox",
    f: "Fay Gill",
  };

  it("one nurse: the heading, her line, the reason line", () => {
    expect(
      contractCutsWarning(
        figures({ contractCuts: [cut("y", 252, 240)] }),
        names,
      ),
    ).toEqual({
      heading:
        "This schedule gives fewer hours to 1 nurse who is already under their contract hours.",
      lines: [
        "Yolanda Long: 240 hours here, 252 in Fairness Optimized (contract 288)",
      ],
      more: null,
      reason: "Applying it needs a reason.",
    });
  });

  it("at contract in Fairness Optimized: it is this schedule that takes the nurse below", () => {
    const heading = (...cuts: ReturnType<typeof cut>[]) =>
      contractCutsWarning(figures({ contractCuts: cuts }), names)!.heading;
    expect(heading(cut("y", 288, 276))).toBe(
      "This schedule takes 1 nurse below contract hours.",
    );
    expect(heading(cut("y", 288, 276), cut("a", 300, 276))).toBe(
      "This schedule takes 2 nurses below contract hours.",
    );
  });

  it("both kinds: says both, each with its own count", () => {
    expect(
      contractCutsWarning(
        figures({
          contractCuts: [
            cut("y", 288, 276),
            cut("a", 252, 240),
            cut("b", 276, 264),
          ],
        }),
        names,
      )!.heading,
    ).toBe(
      "This schedule takes 1 nurse below contract hours. It also gives fewer hours to 2 nurses who are already under their contract hours.",
    );
  });

  it("several nurses: plural, most hours lost first, then by name", () => {
    const w = contractCutsWarning(
      figures({
        contractCuts: [
          cut("y", 252, 240),
          cut("b", 264, 240),
          cut("a", 252, 240),
        ],
      }),
      names,
    )!;
    expect(w.heading).toBe(
      "This schedule gives fewer hours to 3 nurses who are already under their contract hours.",
    );
    expect(w.lines).toEqual([
      "Bo Chan: 240 hours here, 264 in Fairness Optimized (contract 288)",
      "Ann Bell: 240 hours here, 252 in Fairness Optimized (contract 288)",
      "Yolanda Long: 240 hours here, 252 in Fairness Optimized (contract 288)",
    ]);
    expect(w.more).toBeNull();
  });

  it("more than 5 nurses: 5 lines and 'and N more'", () => {
    expect(CONTRACT_CUTS_SHOWN).toBe(5);
    const cuts = ["y", "a", "b", "c", "d", "e", "f"].map((id) =>
      cut(id, 252, 240),
    );
    const w = contractCutsWarning(figures({ contractCuts: cuts }), names)!;
    expect(w.lines).toHaveLength(5);
    expect(w.lines[0]).toMatch(/^Ann Bell:/);
    expect(w.more).toBe("and 2 more");
    expect(w.heading).toMatch(/to 7 nurses/);
    // Exactly 5: no "more".
    expect(
      contractCutsWarning(figures({ contractCuts: cuts.slice(0, 5) }), names)!
        .more,
    ).toBeNull();
    // The full list, sorted, for the apply dialog.
    expect(sortedContractCuts(cuts, names).map((c) => c.staffId)).toEqual([
      "a",
      "b",
      "c",
      "d",
      "e",
      "f",
      "y",
    ]);
  });

  it("hours that are not whole keep their decimals; a nurse not on the roster", () => {
    expect(
      contractCutLine(
        {
          staffId: "x",
          targetHours: 202.5,
          fairnessHours: 187.5,
          costHours: 180,
        },
        {},
      ),
    ).toBe(
      `${GONE_NURSE_NAME}: 180 hours here, 187.5 in Fairness Optimized (contract 202.5)`,
    );
  });

  it("no warning for an option without the field, with an empty list, or without figures", () => {
    expect(contractCutsWarning(figures(), names)).toBeNull();
    expect(
      contractCutsWarning(figures({ contractCuts: [] }), names),
    ).toBeNull();
    expect(contractCutsWarning(null, names)).toBeNull();
  });

  it("uses no em dash and no rule names", () => {
    const w = contractCutsWarning(
      figures({ contractCuts: [cut("y", 252, 240)] }),
      names,
    )!;
    for (const line of [w.heading, ...w.lines, w.reason])
      expect(line).not.toMatch(/\u2014|cost_below_contract|cutBelowContract/);
  });
});

describe("when pay rates are missing, no dollars are claimed", () => {
  const DOLLARS = /\$|cheap|less than \d/i;
  const stored = "The cheapest of the schedules built. Full coverage achieved.";
  const fairness = facts({ overtimeShifts: 6, agencyShifts: 2 });

  it("an offered Cost card says what it was measured on, and for how many staff rates are missing", () => {
    expect(
      costDescription(stored, 3, facts({ overtimeShifts: 4 }), fairness),
    ).toBe(
      "Fewer overtime and agency shifts. Savings unknown: pay rates are missing for 3 staff. Full coverage achieved.",
    );
    expect(
      costDescription(stored, 1, facts({ overtimeShifts: 6 }), fairness),
    ).toBe(
      "Savings unknown: pay rates are missing for 1 staff member. Full coverage achieved.",
    );
    // An option from an older version, with other words before the coverage.
    expect(costDescription("Older words.", 3, fairness, fairness)).toBe(
      "Savings unknown: pay rates are missing for 3 staff. Older words.",
    );
  });

  it("with every rate on file the card and the page keep their words", () => {
    expect(costDescription(stored, 0, fairness, fairness)).toBe(stored);
    expect(costDescription(null, 0, fairness, fairness)).toBeNull();
    expect(costIntro(0)).toContain("at least $50 cheaper");
  });

  // Rates filled in after the options were made: what the run stored decides.
  const cheaperOnCounts = facts({ overtimeShifts: 4 });
  it("an option picked on shift counts is never called the cheapest, with every rate on file since", () => {
    const at = (difference: number | null) =>
      costDescription(stored, 0, cheaperOnCounts, fairness, {
        pickedOn: "counts",
        difference,
      });
    expect(at(-900)).toBe(
      "Fewer overtime and agency shifts. Picked on shift counts, not on price: pay rates were missing when the options were generated. Generate again to compare prices. Full coverage achieved.",
    );
    // The line about its cost today says to generate again.
    expect(at(250)).toBe(
      "Fewer overtime and agency shifts. Picked on shift counts, not on price: pay rates were missing when the options were generated. Full coverage achieved.",
    );
    expect(costIntro(0, "counts")).toContain("Dollars were not compared");
    expect(
      costCheckLine({
        name: "Cost Optimized",
        offered: false,
        notOfferedReason: "cost_none_cheaper",
        staffWithoutRate: 0,
        fairnessFigures: { pickedOn: "counts" },
      }),
    ).toBe(
      "Cost check: No schedule with less overtime and agency was found that covers the shifts as well. Dollars were not compared: pay rates were missing when the options were generated. Generate again to compare them.",
    );
  });

  it("an option picked on price keeps its words when a rate goes missing later", () => {
    const picked = { pickedOn: "price" as const, difference: null };
    expect(costDescription(stored, 2, cheaperOnCounts, fairness, picked)).toBe(
      stored,
    );
    expect(costIntro(2, "price")).toContain("at least $50 cheaper");
  });

  it("an older option, dearer today, is not called the cheapest", () => {
    const today = (difference: number) =>
      costDescription(stored, 0, cheaperOnCounts, fairness, { difference });
    expect(today(250)).toBe("Full coverage achieved.");
    expect(today(-250)).toBe(stored);
  });

  it("the page's sentence names the missing rates instead of $50", () => {
    expect(costIntro(4)).not.toMatch(DOLLARS);
    expect(costIntro(4)).toContain("pay rates are missing for 4 staff");
  });

  it.each([
    "cost_no_premium",
    "cost_forced_overtime",
    "cost_none_cheaper",
    "cost_less_coverage",
    "cost_below_contract",
  ] as NotOfferedReason[])("the Cost check line, %s", (reason) => {
    const row = {
      name: "Cost Optimized",
      offered: false,
      notOfferedReason: reason,
    };
    const line = costCheckLine({ ...row, staffWithoutRate: 2 })!;
    expect(line).not.toContain("$");
    expect(line).toContain(
      "Dollars cannot be compared: pay rates are missing for 2 staff.",
    );
    expect(costCheckLine({ ...row, staffWithoutRate: 0 })).toBe(
      `${COST_CHECK_PREFIX} ${notOfferedSentence(reason)}`,
    );
  });
});

describe("weekends per nurse (1.33.0)", () => {
  const low = (
    staffId: string,
    over: Partial<LowWeekendNurse> = {},
  ): LowWeekendNurse => ({
    staffId,
    worked: 0,
    fairNumber: 2,
    leaveWeekends: 0,
    weekendDaysOff: [],
    ...over,
  });
  const share = (
    list: LowWeekendNurse[],
    over: Partial<WeekendShareFigures> = {},
  ): WeekendShareFigures => ({
    weekends: 6,
    fewest: 0,
    most: 3,
    low: list,
    ...over,
  });
  const lowLine = (
    n: LowWeekendNurse,
    where: "generated" | "now" = "generated",
    over: Partial<WeekendShareFigures> = {},
  ) => weekendShareWords(share([n], over), NAMES, where)!.low!.shown;

  it("options stored before have no such figures: nothing is said", () => {
    expect(weekendShareWords(undefined, NAMES, "generated")).toBeNull();
    expect(weekendShareWords(null, NAMES, "now")).toBeNull();
  });

  it("nobody low: the range only", () => {
    expect(
      weekendShareWords(share([], { fewest: 1 }), NAMES, "generated"),
    ).toEqual({
      range: "Weekends worked per regular nurse: 1 to 3.",
      low: null,
      high: null,
      outside: null,
    });
    expect(
      weekendShareWords(share([], { fewest: 2, most: 2 }), NAMES, "now")!.range,
    ).toBe("Weekends worked per regular nurse: 2.");
  });

  it("names a low nurse with each reason known", () => {
    expect(
      lowLine(
        low("marcus", { leaveWeekends: 2, weekendDaysOff: ["Saturday"] }),
      ),
    ).toBe(
      "Still low: Marcus Reyes, 0 weekends (on leave for 2 of the 6; prefers Saturdays off; no trade was possible).",
    );
    expect(
      lowLine(low("marcus", { weekendDaysOff: ["Saturday", "Sunday"] }), "now"),
    ).toBe(
      "Still low: Marcus Reyes, 0 weekends (prefers Saturdays and Sundays off).",
    );
    expect(
      lowLine(low("marcus", { worked: 1, startedOn: "2027-01-17" }), "now"),
    ).toBe("Still low: Marcus Reyes, 1 weekend (started on Jan 17, 2027).");
  });

  it("a hire date still ahead is a start to come, by the hospital's day (1.37.0)", () => {
    const words = () => {
      const line = lowLine(low("marcus", { startedOn: "2027-02-04" }), "now");
      return /\((.*)\)/.exec(line ?? "")?.[1];
    };
    vi.setSystemTime("2027-02-03T20:00:00Z");
    expect(words()).toBe("starts on Feb 4, 2027");
    vi.setSystemTime("2027-02-04T20:00:00Z");
    expect(words()).toBe("started on Feb 4, 2027");
    vi.setSystemTime(TODAY);
  });

  it("the schedule as it stands now says nothing about trades, and nothing when no reason is known", () => {
    expect(lowLine(low("marcus"), "now")).toBe(
      "Still low: Marcus Reyes, 0 weekends.",
    );
    expect(
      lowLine(low("marcus", { tradeWorse: "unmetPreferences" }), "now"),
    ).toBe("Still low: Marcus Reyes, 0 weekends.");
  });

  it("says in which way trading would have made the schedule worse, only for a nurse it would have helped", () => {
    const words = weekendShareWords(
      share([
        low("marcus", { tradeWorse: "unmetPreferences" }),
        low("carol", { tradeWorse: "night before leave", leaveWeekends: 1 }),
        low("angela"),
      ]),
      NAMES,
      "generated",
    )!;
    expect(words.low!.shown).toBe(
      "Still low: Marcus Reyes, 0 weekends (trading weekends would have made the schedule worse in another way: more unmet preferences); " +
        "Carol Ramirez, 0 weekends (on leave for 1 of the 6; trading weekends would have made the schedule worse in another way: another night shift just before a nurse's leave); " +
        "Angela Torres, 0 weekends (no trade was possible).",
    );
  });

  it("a trade refused for contract hours is said as that (1.37.5)", () => {
    expect(lowLine(low("marcus", { tradeWorse: "below contract" }))).toBe(
      "Still low: Marcus Reyes, 0 weekends (a trade would have left a nurse short of contract hours in a week).",
    );
  });

  it("nurses outside the share have their own line, with why", () => {
    const words = weekendShareWords(
      share([], {
        outside: [
          { staffId: "marcus", why: "exempt" },
          { staffId: "carol", why: "avoids weekends" },
        ],
      }),
      NAMES,
      "now",
    )!;
    expect(words.low).toBeNull();
    expect(words.outside).toEqual({
      shown:
        "Not in the weekend share: Marcus Reyes (weekend-exempt), Carol Ramirez (asked to avoid weekends).",
      more: null,
      rest: [],
    });
    const four = weekendShareWords(
      share([], {
        fewest: null,
        most: null,
        outside: [
          { staffId: "marcus", why: "on leave" },
          { staffId: "carol", why: "not started", startedOn: "2027-03-01" },
          { staffId: "angela", why: "exempt" },
          { staffId: "y", why: "exempt" },
        ],
      }),
      { ...NAMES, y: "Yolanda Long" },
      "generated",
    )!;
    expect(four.range).toBeNull();
    expect(four.outside).toEqual({
      shown:
        "Not in the weekend share: Marcus Reyes (on leave every weekend), Carol Ramirez (started on Mar 1, 2027), Angela Torres (weekend-exempt),",
      more: "and 1 more",
      rest: ["Yolanda Long (weekend-exempt)"],
    });
  });

  it("options stored by 1.33.0: an exempt nurse is not low, and a refusal without its reason claims nothing", () => {
    const words = weekendShareWords(
      share(
        [
          low("marcus", { weekendExempt: true }),
          low("carol", { avoidsWeekends: true }),
          low("angela"),
        ],
        { tradeRefused: true },
      ),
      NAMES,
      "generated",
    )!;
    expect(words.low!.shown).toBe("Still low: Angela Torres, 0 weekends.");
    expect(words.outside!.shown).toBe(
      "Not in the weekend share: Marcus Reyes (weekend-exempt), Carol Ramirez (asked to avoid weekends).",
    );
  });

  it("started within the schedule and on leave for every weekend after", () => {
    expect(
      weekendShareWords(
        share([], {
          outside: [
            { staffId: "marcus", why: "on leave", startedOn: "2027-01-17" },
          ],
        }),
        NAMES,
        "now",
      )!.outside!.shown,
    ).toBe(
      "Not in the weekend share: Marcus Reyes (started on Jan 17, 2027; on leave every weekend after).",
    );
  });

  it("more than three: three names, the rest behind 'and N more'", () => {
    const words = weekendShareWords(
      share([low("marcus"), low("carol"), low("angela"), low("x"), low("y")]),
      { ...NAMES, y: "Yolanda Long" },
      "now",
    )!;
    expect(LOW_WEEKENDS_SHOWN).toBe(3);
    expect(words.low).toEqual({
      shown:
        "Still low: Marcus Reyes, 0 weekends; Carol Ramirez, 0 weekends; Angela Torres, 0 weekends;",
      more: "and 2 more",
      rest: [`${GONE_NURSE_NAME}, 0 weekends`, "Yolanda Long, 0 weekends"],
    });
  });
});

describe("weekends in a row and the schedule that follows are one statement (1.40.2)", () => {
  const NEXT =
    'With the schedule that follows ("Jan25"), 1 regular nurse works more than 2 weekends in a row: Angela Torres.';
  const runs = (over: string[]) =>
    figures({
      weekendRuns: { max: 2, longest: worst(over.length ? 3 : 2, over), over },
    });
  it("none inside this schedule, one with the next", () => {
    expect(weekendsInARow(weekendRunsLine(runs([]), NAMES), NEXT)).toBe(
      `Weekends in a row: no regular nurse over 2 inside this schedule. ${NEXT}`,
    );
  });
  it("some inside it too, no next schedule, and options without run figures", () => {
    expect(weekendsInARow(weekendRunsLine(runs(["carol"]), NAMES), NEXT)).toBe(
      `Weekends in a row: 1 regular nurse over 2 (longest 3: Carol Ramirez). ${NEXT}`,
    );
    expect(weekendsInARow(weekendRunsLine(runs([]), NAMES), null)).toBe(
      "Weekends in a row: no regular nurse over 2",
    );
    expect(weekendsInARow(null, NEXT)).toBe(NEXT);
    expect(weekendsInARow(null, null)).toBeNull();
  });

  const compared = (
    cost: number,
    fairness: number,
    step: null | "staffOvertime",
  ) =>
    lessFairLine({
      dollars: -90,
      agencyShifts: 0,
      floatShifts: null,
      decidingStep: step,
      figures: {
        fairness: figures(),
        cost: figures(step ? { staffOvertime: 1 } : {}),
      },
      runsIntoNext: { cost, fairness, limit: 2 },
    });
  it("Less fair because lists it when Cost has more of them, and only then", () => {
    expect(compared(1, 0, "staffOvertime")).toBe(
      "Less fair because: 1 staff overtime shift where Fairness Optimized has none; with the schedule that follows, 1 regular nurse works more than 2 weekends in a row where Fairness Optimized has none.",
    );
    expect(compared(2, 1, null)).toBe(
      "Less fair because: with the schedule that follows, 2 regular nurses work more than 2 weekends in a row where Fairness Optimized has 1.",
    );
    expect(compared(1, 1, null)).toBeNull();
    expect(compared(0, 1, null)).toBeNull();
  });
});

describe("the gap in weekends over six months, in plain words (1.40.2)", () => {
  const gap = (widestGap: number) =>
    figures({
      weekendLimit: {
        mostOver: 0,
        totalOver: 0,
        singleDays: 0,
        weekendDaysOff: { misses: 0 },
      } as unknown as FairnessFigures["weekendLimit"],
      weekendShare: {
        sixMonths: { widestGap },
      } as unknown as FairnessFigures["weekendShare"],
    });
  const line = (cost: number, fairness: number) =>
    lessFairLine({
      dollars: -90,
      agencyShifts: 0,
      floatShifts: null,
      decidingStep: "widestWeekendGap",
      figures: { fairness: gap(fairness), cost: gap(cost) },
    });
  it("says who is compared and by how much", () => {
    expect(line(2, 1)).toBe(
      "Less fair because: over six months, the regular nurse with the most weekends for their hours and the one with the fewest are 2 weekends apart, where in Fairness Optimized they are 1 apart.",
    );
    expect(line(1, 0)).toContain(
      "are 1 weekend apart, where in Fairness Optimized they are level.",
    );
  });
});

describe("said once (1.38.1)", () => {
  const compared = (fairness: FairnessFigures, cost: FairnessFigures) =>
    lessFairLine({
      dollars: -90,
      agencyShifts: 0,
      floatShifts: null,
      decidingStep: "staffOvertime",
      figures: { fairness, cost },
    });
  const limit = (mostOver: number, totalOver: number) =>
    ({
      limit: 2,
      weekends: 4,
      most: worst(2, []),
      over: [],
      mostOver,
      totalOver,
      singleDays: 0,
      weekendDaysOff: { misses: 0, staffIds: [] },
    }) as unknown as FairnessFigures["weekendLimit"];

  it("one nurse has all of it and Fairness none: the total does not say it again", () => {
    expect(
      compared(
        figures({ weekendLimit: limit(0, 0) }),
        figures({ weekendLimit: limit(1, 1) }),
      ),
    ).toBe(
      "Less fair because: one regular nurse works 1 weekend over the unit's weekend limit where Fairness Optimized has none.",
    );
    expect(
      compared(
        figures(),
        figures({ staffOvertime: 1, mostOvertime: worst(1, ["ann"]) }),
      ),
    ).toBe(
      "Less fair because: one nurse works 1 overtime shift where Fairness Optimized has none.",
    );
  });

  it("two facts stay two, and the total says that it is one", () => {
    expect(
      compared(
        figures({ weekendLimit: limit(0, 0) }),
        figures({ weekendLimit: limit(1, 3) }),
      ),
    ).toBe(
      "Less fair because: one regular nurse works 1 weekend over the unit's weekend limit where Fairness Optimized has none; regular nurses work 3 weekends over the unit's weekend limit in all where Fairness Optimized has none.",
    );
    expect(
      compared(
        figures({ weekendLimit: limit(1, 1) }),
        figures({ weekendLimit: limit(2, 2) }),
      ),
    ).toContain("2 weekends over the unit's weekend limit in all");
  });
});

describe("alsoWorseLine (1.38.1)", () => {
  const f = (extraHours: number, holidays: number) => ({
    extraHours,
    holidays,
  });
  it("names only the flags Cost has more of", () => {
    expect(alsoWorseLine(f(9, 6), f(5, 4))).toBe(
      "Also: 9 shifts past a nurse's contract hours for a single week where Fairness Optimized has 5; 6 holiday flags where Fairness Optimized has 4.",
    );
    expect(alsoWorseLine(f(1, 2), f(0, 4))).toBe(
      "Also: 1 shift past a nurse's contract hours for a single week where Fairness Optimized has none.",
    );
    expect(alsoWorseLine(f(5, 3), f(5, 4))).toBeNull();
  });
  it("says it is counted today once the other figures are older (1.38.2)", () => {
    expect(alsoWorseLine(f(9, 4), f(5, 4), true)).toBe(
      "Also, counted today: 9 shifts past a nurse's contract hours for a single week where Fairness Optimized has 5.",
    );
  });
});
