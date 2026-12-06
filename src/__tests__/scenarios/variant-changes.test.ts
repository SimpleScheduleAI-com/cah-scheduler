/**
 * Which assignments an offered variant changes compared with Balanced: pure
 * `variantChanges` and `changeSentence`. The joins must total the number the
 * card already prints (`comparePairs(...).changed`).
 */
import { describe, it, expect } from "vitest";
import {
  CHANGES_SHOWN,
  changeSentence,
  changeShiftLabel,
  changesSummary,
  moreChangesLine,
  variantChanges,
  type ShiftChange,
} from "@/lib/scenarios/variant-changes";
import { comparePairs } from "@/lib/scenarios/variants";

const NAMES: Record<string, string> = {
  a: "Angela Torres",
  b: "Brian Sanders",
  c: "Carol Ramirez",
  l: "Laura Peterson",
  m: "Marcus Reyes",
};
const name = (id: string) => NAMES[id] ?? id;
const p = (shiftId: string, staffId: string) => ({ shiftId, staffId });

const info = new Map([
  ["s1", { date: "2027-02-08", shiftType: "night", shiftName: "Night 7p-7a" }],
  ["s2", { date: "2027-02-08", shiftType: "day", shiftName: "Day 7a-7p" }],
  ["s3", { date: "2027-02-05", shiftType: "night" }],
  ["s4", { date: "2027-02-09", shiftType: "day", shiftName: "Day 7a-7p" }],
]);

describe("variantChanges", () => {
  it("is empty when the two are the same", () => {
    const rows = [p("s1", "a"), p("s2", "b")];
    expect(variantChanges(rows, [...rows], info, name)).toEqual([]);
  });

  it("lists one entry per shift that differs, with the names that join and leave", () => {
    const balanced = [p("s1", "a"), p("s1", "b"), p("s2", "m")];
    const variant = [p("s1", "c"), p("s1", "b"), p("s2", "m")];
    expect(variantChanges(balanced, variant, info, name)).toEqual([
      {
        shiftId: "s1",
        date: "2027-02-08",
        shiftType: "night",
        shiftName: "Night 7p-7a",
        joins: ["Carol Ramirez"],
        leaves: ["Angela Torres"],
      },
    ]);
  });

  it("sorts by date, then day before night, then alphabetical; names sorted", () => {
    const balanced = [p("s1", "a"), p("s2", "l"), p("s3", "m"), p("s4", "a")];
    const variant = [
      p("s1", "c"),
      p("s1", "b"),
      p("s2", "c"),
      p("s3", "c"),
      p("s4", "c"),
    ];
    const out = variantChanges(balanced, variant, info, name);
    expect(out.map((c) => c.shiftId)).toEqual(["s3", "s2", "s1", "s4"]);
    expect(out[2].joins).toEqual(["Brian Sanders", "Carol Ramirez"]);
    expect(out[3].shiftName).toBe("Day 7a-7p");
    expect(out[0].shiftName).toBe("");
  });

  it("orders shift types alphabetically, so day comes before night", () => {
    const i = new Map([
      ["x", { date: "2027-02-08", shiftType: "on_call" }],
      ["y", { date: "2027-02-08", shiftType: "evening" }],
      ["z", { date: "2027-02-08", shiftType: "night" }],
      ["w", { date: "2027-02-08", shiftType: "day" }],
    ]);
    const out = variantChanges(
      [],
      [p("x", "a"), p("y", "a"), p("z", "a"), p("w", "a")],
      i,
      name,
    );
    expect(out.map((c) => c.shiftType)).toEqual([
      "day",
      "evening",
      "night",
      "on_call",
    ]);
  });

  it("leaves out a shift that is not in shiftInfo", () => {
    expect(
      variantChanges([p("gone", "a")], [p("gone", "b")], info, name),
    ).toEqual([]);
  });

  it("a person who is added with nobody taken off has joins only", () => {
    const out = variantChanges(
      [p("s1", "a")],
      [p("s1", "a"), p("s1", "b")],
      info,
      name,
    );
    expect(out[0].joins).toEqual(["Brian Sanders"]);
    expect(out[0].leaves).toEqual([]);
  });

  it("the joins total the number the card prints (comparePairs changed)", () => {
    const balanced = [
      p("s1", "a"),
      p("s1", "b"),
      p("s2", "m"),
      p("s3", "l"),
      p("s4", "a"),
    ];
    const variant = [
      p("s1", "c"),
      p("s1", "b"),
      p("s2", "m"),
      p("s2", "a"),
      p("s3", "c"),
      p("s4", "a"),
    ];
    const changes = variantChanges(balanced, variant, info, name);
    const total = changes.reduce((n, c) => n + c.joins.length, 0);
    expect(total).toBe(comparePairs(balanced, variant).changed);
    expect(total).toBe(3);
  });
});

describe("changeSentence", () => {
  const c = (joins: string[], leaves: string[]): ShiftChange => ({
    shiftId: "s",
    date: "2027-02-08",
    shiftType: "night",
    shiftName: "",
    joins,
    leaves,
  });

  it("one for one", () => {
    expect(changeSentence(c(["Carol Ramirez"], ["Angela Torres"]))).toBe(
      "Carol Ramirez instead of Angela Torres",
    );
  });
  it("two for two", () => {
    expect(
      changeSentence(
        c(
          ["Brian Sanders", "Carol Ramirez"],
          ["Laura Peterson", "Marcus Reyes"],
        ),
      ),
    ).toBe(
      "Brian Sanders and Carol Ramirez instead of Laura Peterson and Marcus Reyes",
    );
  });
  it("three names use commas and a final and", () => {
    expect(
      changeSentence(
        c(
          ["Angela Torres", "Brian Sanders", "Carol Ramirez"],
          ["Marcus Reyes"],
        ),
      ),
    ).toBe(
      "Angela Torres, Brian Sanders and Carol Ramirez instead of Marcus Reyes",
    );
  });
  it("joins only", () => {
    expect(changeSentence(c(["Carol Ramirez"], []))).toBe(
      "Carol Ramirez added",
    );
  });
  it("leaves only", () => {
    expect(changeSentence(c([], ["Angela Torres"]))).toBe(
      "Angela Torres taken off",
    );
  });
});

describe("the card's wording around the list", () => {
  const c = (shiftType: string, date = "2027-02-08"): ShiftChange => ({
    shiftId: "s",
    date,
    shiftType,
    shiftName: "",
    joins: ["Carol Ramirez"],
    leaves: [],
  });

  it("labels a shift with the weekday, date and shift type", () => {
    expect(changeShiftLabel(c("night"))).toBe("Mon, Feb 8 · Night");
    expect(changeShiftLabel(c("day", "2027-02-09"))).toBe("Tue, Feb 9 · Day");
    expect(changeShiftLabel(c("on_call"))).toBe("Mon, Feb 8 · On call");
  });

  it("summarises the count, singular and plural", () => {
    expect(changesSummary(1, 1)).toBe("See the 1 change");
    expect(changesSummary(6, 6)).toBe("See the 6 changes");
    // The number is the card's own ("Changes 6 of 378 assignments"): when two
    // people change on one shift there are fewer rows than changes, and the
    // summary says so.
    expect(changesSummary(6, 5)).toBe("See the 6 changes, on 5 shifts");
    expect(changesSummary(2, 1)).toBe("See the 2 changes, on 1 shift");
  });

  it("shows the first 40 and says how many shifts more", () => {
    expect(CHANGES_SHOWN).toBe(40);
    expect(moreChangesLine(40)).toBeNull();
    expect(moreChangesLine(3)).toBeNull();
    expect(moreChangesLine(41)).toBe("and 1 more shift");
    expect(moreChangesLine(52)).toBe("and 12 more shifts");
  });
});
