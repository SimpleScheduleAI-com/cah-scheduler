import { describe, it, expect } from "vitest";
import { shouldWarnDataReset } from "@/lib/import/reset-warning";

describe("shouldWarnDataReset", () => {
  it("no staff in the database: no warning, import on one click", () => {
    expect(shouldWarnDataReset(0)).toBe(false);
  });

  it("staff present: warning and confirmation stay", () => {
    expect(shouldWarnDataReset(1)).toBe(true);
    expect(shouldWarnDataReset(40)).toBe(true);
  });

  it("unknown (still loading or the fetch failed): warning stays", () => {
    expect(shouldWarnDataReset(null)).toBe(true);
  });
});
