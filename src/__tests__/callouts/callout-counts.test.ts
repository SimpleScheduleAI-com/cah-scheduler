import { describe, it, expect } from "vitest";
import { calloutCounts, calloutOutcome } from "@/lib/callout/callout-counts";
import { withCloseReason } from "@/lib/callout/close-callout";

const c = (
  status: string,
  coveredBy: { agency: boolean } | null = null,
  reason?: string,
  lapsed = false,
) => ({
  status,
  coveredBy,
  lapsed,
  escalationStepsTaken: reason ? withCloseReason([], reason) : null,
});

describe("what became of a callout", () => {
  it("has one answer each, and a withdrawn one was no callout", () => {
    const all = [
      c("open"),
      c("filled", { agency: false }),
      c("filled", { agency: true }),
      // Whoever was chosen is off the shift again: the place is needed or not.
      c("filled", null, undefined, true),
      c("filled"),
      c("unfilled_approved"),
      c("unfilled_approved", null, "The shift runs short"),
      // The nurse did call out; somebody else came back into the place.
      c("unfilled_approved", null, "Ann Lee was put back on the shift"),
      c("unfilled_approved", null, "logged by mistake."),
      c("unfilled_approved", null, "Ann Lee's leave was cancelled"),
    ];
    expect(all.map(calloutOutcome)).toEqual([
      "stillOpen",
      "byStaff",
      "byAgency",
      "stillOpen",
      "notFilled",
      "notFilled",
      "notFilled",
      "notFilled",
      "withdrawn",
      "withdrawn",
    ]);
    const { total, withdrawn, ...parts } = calloutCounts(all);
    expect([total, withdrawn]).toEqual([8, 2]);
    expect(Object.values(parts).reduce((a, b) => a + b, 0)).toBe(total);
  });
});
