/** Every broken rule of a schedule is one line that says the day, the shift and the person (1.39.2). */
import { describe, expect, it } from "vitest";
import { mustFix, mustFixSummary } from "@/lib/schedules/must-fix";
import { publishGate } from "@/lib/schedules/publish-gate";
import { publishWording } from "@/lib/schedules/publish-wording";

const shift = (
  id: string,
  date: string,
  shiftType: string,
  short: Partial<Record<"rn" | "lvn" | "cna", number>> = {},
) => {
  const all = { rn: 0, lvn: 0, cna: 0, anyRole: 0, ...short };
  return {
    id,
    date,
    shiftType,
    coverage: { short: all, shortTotal: all.rn + all.lvn + all.cna },
    assignments: [
      { staffId: "n1", staffFirstName: "Naomi", staffLastName: "Whitaker" },
    ],
  };
};
const shifts = [
  shift("n16", "2027-01-16", "night", { rn: 1 }),
  shift("d16", "2027-01-16", "day", { lvn: 1 }),
  shift("d13", "2027-01-13", "day"),
];
const broken = [
  { ruleId: "min-staff", shiftId: "n16", description: "short 1 RN" },
  { ruleId: "charge-nurse", shiftId: "n16", description: "requires a charge" },
  { ruleId: "min-staff", shiftId: "d16", description: "short 1 LVN" },
  {
    ruleId: "unit-qualification",
    shiftId: "d13",
    staffId: "n1",
    description: "Naomi Whitaker is not trained for Med-Surg (home unit: ICU)",
  },
];

describe("mustFix", () => {
  it("has a line for each, what blocks publishing first, then by day and shift", () => {
    const { blocking, gaps } = mustFix(broken, shifts);
    expect(blocking.map((l) => [l.shift?.id, l.text])).toEqual([
      [
        "d13",
        "Wed, Jan 13, day: Naomi Whitaker is not trained for Med-Surg (home unit: ICU)",
      ],
    ]);
    expect(gaps.map((l) => [l.shift?.id, l.text])).toEqual([
      ["d16", "Sat, Jan 16, day: short 1 LVN"],
      ["n16", "Sat, Jan 16, night: short 1 RN"],
      ["n16", "Sat, Jan 16, night: no charge nurse"],
    ]);
  });

  it("has as many lines as the red count and the Publish button say", () => {
    const gate = publishGate(broken);
    const { blocking, gaps } = mustFix(broken, shifts);
    expect(blocking.length + gaps.length).toBe(broken.length);
    expect(publishWording({ assignmentCount: 1, gate }).helper).toBe(
      `${blocking.length} issue must be fixed first: see "Still to fix" under the grid`,
    );
    const open = broken.filter((v) => v.ruleId !== "unit-qualification");
    expect(
      publishWording({ assignmentCount: 1, gate: publishGate(open) }).label,
    ).toBe(`Publish with ${mustFix(open, shifts).gaps.length} open gaps`);
  });

  it("names the person when the rule's sentence does not", () => {
    const line = (v: { staffId?: string; shiftId: string }) =>
      mustFix(
        [{ ruleId: "max-hours-60", description: "72 hours in 7 days", ...v }],
        shifts,
      ).blocking[0];
    expect(line({ shiftId: "d13", staffId: "n1" }).text).toBe(
      "Wed, Jan 13, day: Naomi Whitaker, 72 hours in 7 days",
    );
    // About the whole schedule: said, with no shift to open.
    expect(line({ shiftId: "", staffId: "n1" })).toMatchObject({
      shift: null,
      text: "Naomi Whitaker, 72 hours in 7 days",
    });
  });
});

describe("mustFixSummary", () => {
  it("names two in one line and counts the rest", () => {
    expect(mustFixSummary(mustFix(broken, shifts))).toEqual({
      named:
        "1 to fix before publishing, 3 open gaps: Wed, Jan 13, day: Naomi Whitaker is not trained for Med-Surg (home unit: ICU); Sat, Jan 16, day: short 1 LVN",
      more: "and 2 more",
    });
    expect(mustFixSummary(mustFix([broken[2]], shifts))).toEqual({
      named: "1 open gap: Sat, Jan 16, day: short 1 LVN",
      more: null,
    });
    expect(mustFixSummary(mustFix([broken[3]], shifts))?.named).toMatch(
      /^1 to fix before publishing: Wed, Jan 13/,
    );
    expect(mustFixSummary(mustFix([], shifts))).toBeNull();
  });
  it("splits the count as the red tile does; published, nothing waits for publishing", () => {
    const { subline } = publishWording({
      assignmentCount: 1,
      gate: publishGate(broken),
    }).card;
    const fix = mustFix(broken, shifts);
    expect(mustFixSummary(fix)!.named.startsWith(`${subline}: `)).toBe(true);
    expect(mustFixSummary(fix, true)!.named).toMatch(/^4 to fix: Wed/);
  });
});
