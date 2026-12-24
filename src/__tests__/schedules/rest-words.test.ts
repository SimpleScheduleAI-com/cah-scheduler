import { describe, expect, it } from "vitest";
import { plainRestReasons } from "@/lib/schedules/rest-words";

const before = "insufficient rest (0.0h, need 10h)";
const after = "next shift starts too soon after this one (0.0h gap, need 10h)";

describe("rest reasons in plain words", () => {
  it("a nurse between two shifts gets one reason, with both sides", () => {
    expect(plainRestReasons(["on approved leave", before, after])).toEqual([
      "on approved leave",
      "not enough rest: 0 h before this shift and 0 h after it, 10 h needed",
    ]);
  });
  it("one side only says which", () => {
    expect(plainRestReasons([before])).toEqual([
      "not enough rest: 0 h before this shift, 10 h needed",
    ]);
    expect(plainRestReasons([after.replace("0.0h", "7.5h")])).toEqual([
      "not enough rest: 7.5 h after this shift, 10 h needed",
    ]);
  });
  it("a shift in another unit's schedule keeps its name", () => {
    const night = 'ICU Night Shift on Mon, Feb 9, in "icu"';
    expect(
      plainRestReasons([`${before} after working ${night}`, after]),
    ).toEqual([
      `not enough rest: 0 h after working ${night}, 10 h needed`,
      "not enough rest: 0 h after this shift, 10 h needed",
    ]);
    expect(plainRestReasons([`${after}: working ${night}`])).toEqual([
      `not enough rest: 0 h before working ${night}, 10 h needed`,
    ]);
  });
});
