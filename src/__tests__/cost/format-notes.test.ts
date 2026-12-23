import { describe, it, expect } from "vitest";
import { ESTIMATE_LINE, missingRateNote } from "@/lib/cost/format";

describe("cost copy", () => {
  it("the estimate line is exact", () => {
    expect(ESTIMATE_LINE).toBe(
      "Estimate: base pay, with overtime at 1.5× over 40 hours in a Monday–Sunday week. Shift differentials and benefits are not included.",
    );
  });
  it("the missing-rate note, singular", () => {
    expect(missingRateNote(1, 24)).toBe(
      "1 staff member has no hourly rate: 24 h not costed.",
    );
  });
  it("the missing-rate note, plural", () => {
    expect(missingRateNote(3, 108)).toBe(
      "3 staff have no hourly rate: 108 h not costed.",
    );
  });
});
