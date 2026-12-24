import { expect, it } from "vitest";
import type { HolidayFlag } from "@/lib/engine/rules/types";
import { holidayFlagWords } from "@/lib/schedules/holiday-flags";

const NEW_YEAR = { name: "New Year's Day", days: ["2026-01-01"] };
const THANKS = { name: "Thanksgiving", days: ["2026-11-26"] };
const XMAS = { name: "Christmas", days: ["2026-12-24", "2026-12-25"] };
const flag = (over: Partial<HolidayFlag>): HolidayFlag => ({
  worked: 0,
  possible: 3,
  above: false,
  fairNumber: 1.3,
  named: [NEW_YEAR, THANKS, XMAS],
  ...over,
});

it("says the holidays and their days once, and per nurse how many of how many", () => {
  const none = flag({});
  const onLeave = flag({ possible: 2, fairNumber: 1, named: [THANKS, XMAS] });
  const many = flag({
    worked: 2,
    above: true,
    fairNumber: 0.9,
    named: [THANKS, { name: "Christmas", days: ["2026-12-25"] }],
  });
  const words = holidayFlagWords([many, none, onLeave]);
  expect(words.heading).toBe(
    "Holidays below are over the twelve months that end with this schedule: New Year's Day (Thu, Jan 1), Thanksgiving (Thu, Nov 26) and Christmas (Thu, Dec 24 and Fri, Dec 25).",
  );
  expect(words.line(none)).toBe(
    "Holidays: none of 3 possible; below a fair number of 1.3",
  );
  // What tells her apart stays: the holidays that were possible, the day worked.
  expect(words.line(onLeave)).toBe(
    "Holidays: none of 2 possible (Thanksgiving and Christmas); below a fair number of 1.0",
  );
  expect(words.line(many)).toBe(
    "Holidays: 2 of 3 possible (Thanksgiving and Christmas (Fri, Dec 25)); above a fair number of 0.9",
  );
});

it("says nothing without a flag", () => {
  expect(holidayFlagWords([]).heading).toBeNull();
});
