/** The flags in a nurse manager's words, on the card, in the grid and in the shift window. */
import { expect, it } from "vitest";
import { flagName, flagSentence } from "@/lib/schedules/flag-names";

it("names two rules in plain words and leaves the others", () => {
  expect(flagName("Extra Hours Above FTE")).toBe(
    "Hours above contract in a single week",
  );
  expect(flagName("Minimize Float Assignments")).toBe(
    "Shifts outside the home unit",
  );
  expect(flagName("Holiday Fairness")).toBe("Holiday Fairness");
});

it("says a week's contract hours without FTE", () => {
  expect(
    flagSentence("Ann Test (0.9 FTE, 36h/week) reaches 48.0h in week of Jan 4"),
  ).toBe("Ann Test (36h/week) reaches 48.0h in week of Jan 4");
  expect(flagSentence("Ann Test prefers Friday off")).toBe(
    "Ann Test prefers Friday off",
  );
});
