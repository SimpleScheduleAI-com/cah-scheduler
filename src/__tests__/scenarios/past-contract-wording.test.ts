/**
 * What the two cards say of nurses past contract hours (1.41.0): Cost Optimized
 * names whom it gives more of them than Fairness Optimized does; Fairness
 * Optimized names who is still past contract, and why.
 */
import { describe, expect, it } from "vitest";
import type {
  ExtraContractHours,
  FairnessFigures,
  PastContractHours,
} from "@/lib/scenarios/fairness-order";
import {
  extraHoursNote,
  noteText,
  pastContractNote,
} from "@/lib/scenarios/variant-wording";

const figures = (over: Partial<FairnessFigures> = {}): FairnessFigures => ({
  staffOvertime: 0,
  mostOvertime: { count: 0, staffIds: [] },
  mostUnmetPreferences: { count: 0, staffIds: [] },
  unmetPreferences: 0,
  mostWeekendShifts: { count: 0, staffIds: [] },
  regularWeekendShifts: 0,
  ...over,
});
const names = { t: "Tiffany Ross", b: "Brian Sanders" };
const past = (over: Partial<PastContractHours> = {}): PastContractHours => ({
  staffId: "t",
  contractHours: 96,
  hours: 108,
  elsewhereHours: 0,
  ...over,
});
const extra = (
  over: Partial<ExtraContractHours["nurses"][number]> = {},
): ExtraContractHours["nurses"][number] => ({
  staffId: "t",
  contractHours: 96,
  costHours: 144,
  fairnessHours: 96,
  elsewhereHours: 0,
  ...over,
});

const WHY =
  "No per-diem nurse of the same role could take those shifts without breaking a rule, adding overtime, making the schedule less fair or leaving a nurse short of contract hours.";

describe("the lines on nurses past contract hours", () => {
  it("nobody past contract: neither card says anything", () => {
    expect(pastContractNote(figures(), names)).toBeNull();
    expect(extraHoursNote(figures(), names)).toBeNull();
    expect(pastContractNote(null, names)).toBeNull();
    expect(extraHoursNote(null, names)).toBeNull();
  });

  it("only Cost: the nurse with both numbers, and that per-diem nurses cover them in Fairness Optimized", () => {
    const f = figures({
      extraHours: { nurses: [extra()], perDiemInFairness: true },
    });
    expect(extraHoursNote(f, names)).toEqual({
      heading:
        "Gives 1 nurse hours past contract that per-diem nurses cover in Fairness Optimized.",
      lines: [
        "Tiffany Ross: 144 hours here, 96 in Fairness Optimized (contract 96)",
      ],
    });
    expect(noteText(extraHoursNote(f, names)!)).toBe(
      "Gives 1 nurse hours past contract that per-diem nurses cover in Fairness Optimized. Tiffany Ross: 144 hours here, 96 in Fairness Optimized (contract 96)",
    );
  });

  it("only Cost, where others than per-diem nurses work them in Fairness Optimized: it does not say per-diem; most hours first, then by name; other units named", () => {
    const f = figures({
      extraHours: {
        nurses: [
          extra({ costHours: 108, elsewhereHours: 12, fairnessHours: 84 }),
          extra({ staffId: "b", costHours: 144 }),
          extra({ staffId: "gone", costHours: 120 }),
        ],
        perDiemInFairness: false,
      },
    });
    expect(extraHoursNote(f, names)).toEqual({
      heading:
        "Gives 3 nurses more hours past contract than Fairness Optimized does.",
      lines: [
        "Brian Sanders: 144 hours here, 96 in Fairness Optimized (contract 96)",
        "A nurse no longer on the roster: 120 hours here, 96 in Fairness Optimized (contract 96)",
        "Tiffany Ross: 108 hours here, 84 in Fairness Optimized, and 12 in other units (contract 96)",
      ],
    });
  });

  it("Fairness only: who is past contract, and that no per-diem nurse could take the shifts", () => {
    expect(
      pastContractNote(figures({ pastContract: [past()] }), names),
    ).toEqual({
      heading: `1 nurse works past contract hours. ${WHY}`,
      lines: ["Tiffany Ross: 108 hours (contract 96)"],
    });
  });

  it("both: each card says its own", () => {
    const fair = figures({
      pastContract: [
        past(),
        past({ staffId: "b", hours: 132, elsewhereHours: 12 }),
      ],
    });
    expect(pastContractNote(fair, names)).toEqual({
      heading: `2 nurses work past contract hours. ${WHY}`,
      lines: [
        "Brian Sanders: 132 hours, and 12 in other units (contract 96)",
        "Tiffany Ross: 108 hours (contract 96)",
      ],
    });
    const cost = figures({
      extraHours: {
        nurses: [extra({ fairnessHours: 108 })],
        perDiemInFairness: true,
      },
    });
    expect(extraHoursNote(cost, names)!.lines).toEqual([
      "Tiffany Ross: 144 hours here, 108 in Fairness Optimized (contract 96)",
    ]);
  });

  it("no word for a nurse's sex", () => {
    const said = [
      pastContractNote(figures({ pastContract: [past()] }), names)!,
      extraHoursNote(
        figures({ extraHours: { nurses: [extra()], perDiemInFairness: true } }),
        names,
      )!,
    ].map(noteText);
    for (const text of said)
      expect(text).not.toMatch(/\b(s?he|her|his|him)\b/i);
  });
});
