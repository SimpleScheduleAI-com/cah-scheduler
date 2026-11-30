import { describe, it, expect } from "vitest";
import {
  SHORT_STAFFED_SAMPLE_URL,
  shouldOfferShortStaffedSample,
} from "@/lib/import/sample-links";

describe("shouldOfferShortStaffedSample", () => {
  it("no staff in the database: the short-staffed sample is offered", () => {
    expect(shouldOfferShortStaffedSample(0)).toBe(true);
  });

  it("staff present: not offered (the route would export the current data)", () => {
    expect(shouldOfferShortStaffedSample(1)).toBe(false);
    expect(shouldOfferShortStaffedSample(40)).toBe(false);
  });

  it("unknown (still loading or the fetch failed): not offered", () => {
    expect(shouldOfferShortStaffedSample(null)).toBe(false);
  });

  it("links to the import route's short-staffed sample", () => {
    expect(SHORT_STAFFED_SAMPLE_URL).toBe("/api/import?sample=short-staffed");
  });
});
