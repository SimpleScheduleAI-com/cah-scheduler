import { describe, expect, it } from "vitest";
import { exampleScheduleName } from "@/lib/schedules/example-name";

describe("the example in the name field of a new schedule", () => {
  it.each([
    ["no dates: the coming month", "Med-Surg", "", "", "Med-Surg Jan 2027"],
    ["the first day only", "ICU", "2027-02-01", "", "ICU Feb 2027"],
    ["one month", "ICU", "2027-02-01", "2027-02-28", "ICU Feb 2027"],
    ["two months", "ICU", "2027-02-01", "2027-03-14", "ICU Feb/Mar 2027"],
    ["New Year", "ER", "2026-12-21", "2027-01-17", "ER Dec 2026/Jan 2027"],
    ["all units: no unit", null, "2027-02-01", "", "Feb 2027"],
  ])("%s", (_, unit, start, end, name) => {
    expect(exampleScheduleName(unit, start, end, "2026-12-27")).toBe(name);
  });
});
